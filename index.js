/**
 * Big Fat Fish Remote Whip (BFF-RW) host plugin for DeepSeek Harness Desktop.
 *
 * The plugin runs inside the DSH Host process. It is both:
 *  - a small owner-only Remote surface (`feishuRemote/*`) used by the
 *    settings panel in client.js; and
 *  - a Feishu long-connection client that mirrors the selected Session.
 *
 * Session input/control uses the same DSH SessionController that the Desktop
 * and Web clients use. Feishu is therefore another client of the same Agent,
 * not a second executor and not a separate transcript.
 */

import { Service } from '@deepseek-ai/cordis';
import * as lark from '@larksuiteoapi/node-sdk';
import QRCode from 'qrcode';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomInt, randomUUID } from 'node:crypto';
import {
  clipLine,
  decodeStreamRecords,
  errorMessage,
  helpText,
  maskIdentifier,
  pendingInputLabel,
  formatDuration,
  reasoningOfMessage,
  shortId,
  textOfContent,
  textOfMessage,
  turnEndText,
} from './format.js';

const FEISHU_REMOTE_METHODS = [
  'status',
  'saveCredentials',
  'testConnection',
  'setEnabled',
  'startQrSetup',
  'cancelQrSetup',
  'clearCredentials',
  'beginBinding',
  'cancelBinding',
  'unbindOwner',
  'selectWorkspace',
  'selectSession',
  'createSession',
  'setModel',
  'setReasoning',
  'setPermission',
  'setOptions',
  'stopSession',
];

const CREDENTIAL_KEY = 'feishu-remote/credentials';
const BIND_TTL_MS = 10 * 60 * 1000;
const LIVE_UPDATE_MS = 1100;
const RECONNECT_MIN_MS = 5000;
const RECONNECT_MAX_MS = 60000;
const RECONNECT_WATCHDOG_MS = 60000;
const GROUP_DISABLED_MARKER = '@dsh-feishu-remote/no-group';

function defaultState() {
  return {
    enabled: false,
    ownerOpenId: null,
    ownerChatId: null,
    currentWorkspaceId: null,
    currentSessionId: null,
    promptMode: 'queue',
    showTools: true,
    showReasoning: false,
    syncLocal: true,
    setupIssue: null,
  };
}

function resolveDshHome() {
  const configured = process.env.DSH_HOME?.trim();
  return configured ? path.resolve(configured) : path.join(os.homedir(), '.dsh');
}

function localTimeZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone.length > 0 ? zone : undefined;
  } catch {
    return undefined;
  }
}

function cleanState(value) {
  const next = defaultState();
  if (!value || typeof value !== 'object') return next;
  next.enabled = value.enabled === true;
  next.ownerOpenId = typeof value.ownerOpenId === 'string' && value.ownerOpenId ? value.ownerOpenId : null;
  next.ownerChatId = typeof value.ownerChatId === 'string' && value.ownerChatId ? value.ownerChatId : null;
  next.currentWorkspaceId = typeof value.currentWorkspaceId === 'string' && value.currentWorkspaceId ? value.currentWorkspaceId : null;
  next.currentSessionId = typeof value.currentSessionId === 'string' && value.currentSessionId ? value.currentSessionId : null;
  next.promptMode = value.promptMode === 'steer' ? 'steer' : 'queue';
  next.showTools = value.showTools !== false;
  next.showReasoning = value.showReasoning === true;
  next.syncLocal = value.syncLocal !== false;
  next.setupIssue = cleanSetupIssue(value.setupIssue);
  return next;
}

function cleanSetupIssue(value) {
  if (!value || typeof value !== 'object') return null;
  const kind = value.kind === 'policy' || value.kind === 'config' || value.kind === 'bind'
    ? value.kind
    : null;
  const message = typeof value.message === 'string' ? value.message.trim() : '';
  if (!kind || !message) return null;
  return {
    kind,
    message,
    appId: typeof value.appId === 'string' && value.appId ? value.appId : null,
    at: Number.isFinite(value.at) ? value.at : null,
  };
}

function installRemoteMarkers(prototype) {
  const methods = FEISHU_REMOTE_METHODS.map(method => Object.freeze({
    method,
    invocation: Object.freeze({ kind: 'direct' }),
  }));
  Object.defineProperty(prototype, '@deepseek-ai/dsh-typert-protocol/remote-methods', {
    configurable: true,
    value: Object.freeze({ version: 1, methods: Object.freeze(methods) }),
  });
}

function selectionOfProjection(values) {
  const projected = values?.modelSelection;
  if (!projected || typeof projected !== 'object') return null;
  const selection = projected.next ?? projected.lastUsed ?? null;
  if (!selection || typeof selection.provider !== 'string' || typeof selection.model !== 'string') return null;
  return {
    provider: selection.provider,
    model: selection.model,
    ...(typeof selection.reasoningEffort === 'string' && selection.reasoningEffort
      ? { reasoningEffort: selection.reasoningEffort }
      : {}),
  };
}

function titleOfSummary(row) {
  const title = row?.projections?.values?.title;
  if (typeof title === 'string' && title.trim()) return title.trim();
  if (typeof row?.title === 'string' && row.title.trim()) return row.title.trim();
  return '';
}

function isOrdinarySessionRow(row) {
  const origin = row?.origin;
  return origin !== 'subagent' && origin !== 'side';
}

/**
 * One live turn rendered as a compact Feishu progress card while it runs.
 * When the turn ends the card switches to its completion state and the final
 * answer is delivered as a separate message, mirroring a simple
 * progress-card-plus-conclusion chat experience.
 */
class LiveTurn {
  constructor(service, {
    sessionId, turn, chatId, workspaceTitle, sessionTitle, modelName, effortLabel, permissionLabel,
  }) {
    this.service = service;
    this.sessionId = sessionId;
    this.turn = turn;
    this.chatId = chatId;
    this.workspaceTitle = workspaceTitle || '—';
    this.sessionTitle = sessionTitle || shortId(sessionId);
    this.modelName = modelName || '—';
    this.effortLabel = effortLabel || '—';
    this.permissionLabel = permissionLabel || '—';
    this.startedAt = Date.now();
    this.finishedAt = null;
    this.origin = null;
    this.promptText = '';
    this.promptRpcId = '';
    this.queuedMessages = new Map();
    this.tools = [];
    this.finalSteps = new Map();
    this.reasoningByStep = new Map();
    this.liveAttempts = new Map();
    this.messageId = null;
    this.mode = 'card';
    this.lastSent = '';
    this.lastCard = '';
    this.timer = null;
    this.chain = Promise.resolve();
    this.ready = Promise.resolve();
    this.started = false;
    this.closed = false;
    this.endReason = null;
  }

  async start() {
    if (this.started || this.closed) return;
    if (!this.service._canDeliver()) return;
    this.started = true;
    this.ready = (async () => {
      const card = this._renderProgressCard();
      try {
        const result = await this.service._sendCardTo(this.chatId, card);
        this.mode = 'card';
        this.messageId = result?.messageId ?? null;
        this.lastCard = JSON.stringify(card);
        return;
      } catch (error) {
        this.service._log('warn', `feishu-remote: could not send progress card, falling back to text: ${errorMessage(error)}`);
      }
      const text = this._renderProgressText();
      try {
        const result = await this.service._sendTextTo(this.chatId, text);
        this.mode = 'text';
        this.messageId = result?.messageId ?? null;
        this.lastSent = text;
      } catch (error) {
        this.service._log('warn', `feishu-remote: could not send progress message: ${errorMessage(error)}`);
      }
    })();
    await this.ready;
  }

  _shouldMirror() {
    if (this.origin === 'feishu') return true;
    return this.service.state.syncLocal !== false;
  }

  async startIfNeeded() {
    if (this.started || this.closed || !this._shouldMirror()) return;
    await this.start();
  }

  onStreamFrame(frame) {
    if (frame.type === 'start') {
      for (const [attemptId, attempt] of this.liveAttempts) {
        if (attempt.turn === frame.turn && attempt.step === frame.step) this.liveAttempts.delete(attemptId);
      }
      this.liveAttempts.set(frame.attemptId, {
        turn: frame.turn,
        step: frame.step,
        text: '',
        reasoning: '',
      });
      this._schedule();
      return;
    }
    if (frame.type === 'chunk') {
      let attempt = this.liveAttempts.get(frame.attemptId);
      if (attempt === undefined) {
        attempt = { turn: this.turn, step: 0, text: '', reasoning: '' };
        this.liveAttempts.set(frame.attemptId, attempt);
      }
      const chunk = frame.chunk;
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') attempt.text += chunk.text;
      if (chunk?.type === 'reasoning-delta' && typeof chunk.text === 'string') attempt.reasoning += chunk.text;
      this._schedule();
      return;
    }
    if (frame.type === 'end') {
      if (frame.outcome?.kind !== 'committed' || frame.outcome?.eventType !== 'assistant/message') {
        this.liveAttempts.delete(frame.attemptId);
        this._schedule();
      }
      else this._schedule();
    }
  }

  onEvent(event) {
    const data = event?.data ?? {};
    switch (event?.type) {
      case 'user/message': {
        this._handleUserMessage(data);
        return;
      }
      case 'agent/inbox/spliced': {
        this._handleInboxSpliced(data);
        return;
      }
      case 'assistant/message': {
        if (typeof data.turn === 'number' && data.turn !== this.turn) return;
        const step = Number.isFinite(data.step) ? data.step : 0;
        const text = textOfMessage(data.message).trim();
        if (text) this.finalSteps.set(step, text);
        const reasoning = reasoningOfMessage(data.message).trim();
        if (reasoning) this.reasoningByStep.set(step, reasoning);
        for (const [attemptId, attempt] of this.liveAttempts) {
          if (attempt.step === step && attempt.turn === (data.turn ?? this.turn)) this.liveAttempts.delete(attemptId);
        }
        this._schedule();
        return;
      }
      case 'assistant/attempt': {
        if (typeof data.turn === 'number' && data.turn !== this.turn) return;
        const step = Number.isFinite(data.step) ? data.step : 0;
        for (const [attemptId, attempt] of this.liveAttempts) {
          if (attempt.step === step && attempt.turn === (data.turn ?? this.turn)) this.liveAttempts.delete(attemptId);
        }
        this._schedule();
        return;
      }
      case 'tool/call': {
        if (typeof data.turn === 'number' && data.turn !== this.turn) return;
        this.tools.push({
          callId: String(data.callId ?? ''),
          name: String(data.name ?? 'tool'),
          args: String(data.arguments ?? ''),
          status: 'running',
          result: '',
          error: '',
        });
        this._schedule();
        return;
      }
      case 'tool/result': {
        if (typeof data.turn === 'number' && data.turn !== this.turn) return;
        const callId = String(data.message?.source?.callId ?? data.callId ?? '');
        let tool = callId ? this.tools.find(item => item.callId === callId) : undefined;
        if (tool === undefined) tool = [...this.tools].reverse().find(item => item.status === 'running');
        if (tool === undefined) return;
        tool.status = data.error || data.message?.isError ? 'error' : 'done';
        tool.result = textOfMessage(data.message);
        if (data.error) tool.error = data.error.reason ?? data.error.message ?? errorMessage(data.error);
        this._schedule();
        return;
      }
      default:
        return;
    }
  }

  _handleUserMessage(data) {
    if (data?.source?.kind !== 'user') return;
    const text = textOfMessage(data).trim();
    const rpcId = typeof data.source.rpcId === 'string' ? data.source.rpcId : '';
    const origin = rpcId.startsWith('feishu-') ? 'feishu' : 'local';
    if (this.origin === null) this.origin = origin;
    if (!this.promptText && text) {
      this.promptText = text;
      this.promptRpcId = rpcId;
    } else if (text && !rpcId.startsWith('feishu-') && this.service.state.syncLocal !== false) {
      const key = rpcId || text;
      if (!this.queuedMessages.has(key)) {
        this.queuedMessages.set(key, { label: 'PC 追加消息', text });
      }
    }
    if (this.promptRpcId && this.queuedMessages.has(this.promptRpcId)) {
      this.queuedMessages.delete(this.promptRpcId);
    }
    if (!this.started) {
      if (this._shouldMirror()) void this.startIfNeeded();
      return;
    }
    if (!this._shouldMirror()) {
      if (!this.closed) void this.abandon('已关闭本地对话同步。');
      return;
    }
    this._schedule();
  }

  _handleInboxSpliced(data) {
    if (this.service.state.syncLocal === false) return;
    const inserted = Array.isArray(data?.inserted) ? data.inserted : [];
    let changed = false;
    for (const item of inserted) {
      const source = item?.source;
      if (source?.kind !== 'user') continue;
      const rpcId = typeof source.rpcId === 'string' ? source.rpcId : '';
      if (rpcId.startsWith('feishu-')) continue;
      const text = textOfContent(item.content).trim();
      if (!text) continue;
      const key = rpcId || text;
      if (this.queuedMessages.has(key) || key === this.promptRpcId) continue;
      this.queuedMessages.set(key, {
        label: data?.target === 'next-step' ? 'PC 追加消息' : 'PC 排队消息',
        text,
      });
      changed = true;
    }
    if (changed && this.started) this._schedule();
  }

  seedFromSnapshot(records, activeAttempt) {
    for (const record of records ?? []) {
      const event = record?.type === 'event' ? record.event : undefined;
      if (event) this.onEvent(event);
    }
    if (activeAttempt?.stream !== undefined) {
      const decoded = decodeStreamRecords(activeAttempt.stream);
      this.liveAttempts.set(activeAttempt.attemptId, {
        turn: activeAttempt.turn ?? this.turn,
        step: activeAttempt.step ?? 0,
        text: decoded.text,
        reasoning: decoded.reasoning,
      });
    }
  }

  _finalAnswer() {
    const steps = [...this.finalSteps.entries()]
      .filter(([, text]) => text.trim())
      .sort(([left], [right]) => left - right);
    if (steps.length > 0) return steps[steps.length - 1][1].trim();
    const live = [...this.liveAttempts.values()]
      .map(attempt => attempt.text.trim())
      .filter(Boolean);
    return live[live.length - 1] ?? '';
  }

  _currentReasoning() {
    const live = [...this.liveAttempts.values()]
      .map(attempt => attempt.reasoning.trim())
      .filter(Boolean);
    if (live.length > 0) return live[live.length - 1];
    const settled = [...this.reasoningByStep.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, text]) => text.trim())
      .filter(Boolean);
    return settled[settled.length - 1] ?? '';
  }

  _toolStats() {
    const total = this.tools.length;
    const running = [...this.tools].reverse().find(tool => tool.status === 'running') ?? null;
    const failed = this.tools.filter(tool => tool.status === 'error').length;
    const names = [];
    for (let index = this.tools.length - 1; index >= 0 && names.length < 4; index -= 1) {
      const name = clipLine(this.tools[index].name, 24);
      if (name && !names.includes(name)) names.unshift(name);
    }
    return { total, running, failed, names };
  }

  _progressHeader(final, abandonedNote) {
    const name = String(this.service.botName || '大肥鱼').trim() || '大肥鱼';
    if (abandonedNote) return { template: 'orange', title: `⏹ ${name} 任务已中止` };
    if (!final) return { template: 'blue', title: `⏳ ${name} 正在执行` };
    const kind = this.endReason?.kind ?? 'completed';
    if (kind === 'completed') return { template: 'green', title: `✅ ${name} 任务已完成` };
    if (kind === 'aborted') return { template: 'orange', title: `⏹ ${name} 任务已取消` };
    if (kind === 'blocked') return { template: 'red', title: `⛔ ${name} 任务已阻止` };
    if (kind === 'error') return { template: 'red', title: `❌ ${name} 任务出错` };
    if (kind === 'max-tokens') return { template: 'yellow', title: `⚠️ ${name} 任务达到输出上限` };
    if (kind === 'interrupted') return { template: 'orange', title: `⚠️ ${name} 任务已中断` };
    if (kind === 'forked') return { template: 'grey', title: `🔀 ${name} 任务已分叉` };
    return { template: 'grey', title: `ℹ️ ${name} 任务已结束` };
  }

  _progressSteps(final) {
    const lines = ['✓ 已接收任务'];
    const hasOutput = this._finalAnswer().length > 0;
    const stats = this._toolStats();
    if (!final && stats.total === 0 && !hasOutput) {
      lines.push('… 正在分析任务');
      return lines;
    }
    lines.push('✓ 分析任务');
    if (stats.total > 0) {
      if (final) {
        lines.push(stats.failed > 0
          ? `⚠ 执行工具（${stats.total} 个，${stats.failed} 个失败）`
          : `✓ 执行工具（${stats.total} 个）`);
      } else if (stats.running) {
        lines.push(`… 正在执行工具（${stats.total} 个）`);
      } else {
        lines.push(`✓ 执行工具（${stats.total} 个）`);
      }
    }
    if (final) {
      if (hasOutput) {
        lines.push(this.endReason?.kind === 'completed' || !this.endReason
          ? '✓ 整理结论'
          : '⚠ 已生成部分内容');
      }
    } else if ((hasOutput || stats.total > 0) && !stats.running) {
      lines.push('… 正在整理结论');
    }
    return lines;
  }

  _progressFooter(final, abandonedNote) {
    if (abandonedNote) return `本轮已中止：${clipLine(abandonedNote, 180)}`;
    if (!final) return '最终结果完成后单独发送';
    return this.endReason?.kind === 'completed' || !this.endReason
      ? '最终结果见下一条消息'
      : '结束说明见下一条消息';
  }

  _progressBody(final, abandonedNote) {
    const elapsed = Math.max(0, (this.finishedAt ?? Date.now()) - this.startedAt);
    const meta = [
      `工作区：${this.workspaceTitle}`,
      `对话：${this.sessionTitle}`,
      `耗时：${formatDuration(elapsed) || '0 秒'}`,
      `模型：${this.modelName}`,
      `思考强度：${this.effortLabel}`,
      `权限：${this.permissionLabel}`,
    ];
    const stats = this._toolStats();
    const inputLines = [];
    if (this.origin === 'local' && this.promptText) {
      inputLines.push(`PC 输入：${clipLine(this.promptText, 140)}`);
    }
    const queued = [...this.queuedMessages.values()];
    for (const item of queued.slice(-2)) {
      inputLines.push(`${item.label}：${clipLine(item.text, 140)}`);
    }
    if (queued.length > 2) inputLines.push(`另有 ${queued.length - 2} 条排队/追加消息`);

    const sections = [meta.join('\n')];
    if (inputLines.length > 0) sections.push(inputLines.join('\n'));
    sections.push(this._progressSteps(final).join('\n'));
    if (this.service.state.showTools && stats.names.length > 0) {
      sections.push(`工具：${stats.names.join('、')}`);
    }
    if (this.service.state.showReasoning) {
      const reasoning = clipLine(this._currentReasoning(), 180);
      if (reasoning) sections.push(`思考摘要：${reasoning}`);
    }
    sections.push(this._progressFooter(final, abandonedNote));
    return sections.join('\n\n');
  }

  _renderProgressCard({ final = false, abandonedNote = null } = {}) {
    const header = this._progressHeader(final, abandonedNote);
    return {
      config: { wide_screen_mode: true },
      header: {
        template: header.template,
        title: { tag: 'plain_text', content: header.title },
      },
      elements: [
        { tag: 'markdown', content: this._progressBody(final, abandonedNote) },
      ],
    };
  }

  _renderProgressText({ final = false, abandonedNote = null } = {}) {
    const header = this._progressHeader(final, abandonedNote);
    return `${header.title}\n\n${this._progressBody(final, abandonedNote)}`;
  }

  _finalMessageText() {
    const ended = turnEndText(this.endReason);
    const answer = this._finalAnswer();
    const kind = this.endReason?.kind ?? 'completed';
    if (kind === 'completed') return answer || '本轮任务已完成，但没有生成文本结论。';
    const detail = ended.detail ? `${ended.title}：${ended.detail}` : ended.title;
    return answer ? `${answer}\n\n（${detail}）` : detail;
  }

  _schedule() {
    if (this.closed || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this._enqueueEdit();
    }, LIVE_UPDATE_MS);
  }

  async _updateProgressMessage({ final = false, abandonedNote = null } = {}) {
    const channel = this.service.channel;
    if (!channel) return false;
    const card = this._renderProgressCard({ final, abandonedNote });
    const text = this._renderProgressText({ final, abandonedNote });
    if (this.messageId && this.mode === 'card' && typeof channel.updateCard === 'function') {
      try {
        await channel.updateCard(this.messageId, card);
        this.lastCard = JSON.stringify(card);
        return true;
      } catch (error) {
        this.service._log('warn', `feishu-remote: progress card update failed: ${errorMessage(error)}`);
      }
    } else if (this.messageId && this.mode === 'text') {
      try {
        await channel.editMessage(this.messageId, text);
        this.lastSent = text;
        return true;
      } catch (error) {
        this.service._log('warn', `feishu-remote: progress message update failed: ${errorMessage(error)}`);
      }
    }
    try {
      await this.service._sendTextTo(this.chatId, text);
      return true;
    } catch (error) {
      this.service._log('warn', `feishu-remote: progress fallback message failed: ${errorMessage(error)}`);
      return false;
    }
  }

  _enqueueEdit() {
    if (this.closed) return;
    const card = this._renderProgressCard();
    const cardJson = JSON.stringify(card);
    const text = this._renderProgressText();
    const unchanged = this.mode === 'text' ? text === this.lastSent : cardJson === this.lastCard;
    if (unchanged) return;
    this.chain = this.chain.then(async () => {
      if (this.closed) return;
      await this.ready;
      const channel = this.service.channel;
      if (!this.messageId || !channel) return;
      try {
        if (this.mode === 'text') {
          if (text === this.lastSent) return;
          await channel.editMessage(this.messageId, text);
          this.lastSent = text;
        } else {
          if (cardJson === this.lastCard || typeof channel.updateCard !== 'function') return;
          await channel.updateCard(this.messageId, card);
          this.lastCard = cardJson;
        }
      } catch (error) {
        this.service._log('warn', `feishu-remote: progress update failed: ${errorMessage(error)}`);
      }
    }).catch(() => {});
  }

  async finish(reason) {
    if (this.closed) return;
    this.endReason = reason;
    this.finishedAt = Date.now();
    this.closed = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.started) return;
    await this.ready;
    await this.chain;
    if (!this.service.channel) return;
    await this._updateProgressMessage({ final: true });
    const finalText = this._finalMessageText();
    try {
      await this.service._sendTextTo(this.chatId, finalText);
    } catch (error) {
      this.service._log('warn', `feishu-remote: final conclusion message failed: ${errorMessage(error)}`);
    }
  }

  async abandon(note) {
    if (this.closed) return;
    this.closed = true;
    this.finishedAt = Date.now();
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.started) return;
    await this.ready;
    await this.chain;
    if (!this.service.channel) return;
    await this._updateProgressMessage({ final: true, abandonedNote: note });
  }
}

class FeishuRemoteService extends Service {
  static inject = ['credentials', 'sessionController', 'workspaceRegistry', 'permissionPresets', 'modelController'];

  constructor(ctx) {
    super(ctx, 'feishuRemote');
    this.typertRemote = Object.freeze({
      service: this,
      serviceKey: 'feishuRemote',
      namespace: 'feishuRemote',
    });
    this.state = defaultState();
    this.statePath = path.join(resolveDshHome(), 'state', 'feishu-remote', 'state.json');
    this.appId = '';
    this.appSecret = '';
    this.channel = null;
    this.botOnline = false;
    this.botConnecting = false;
    this.botName = '';
    this.lastError = null;
    this.channelPolicyAppliedFor = null;
    this.reconnectTimer = null;
    this.reconnectWatchdog = null;
    this.reconnectAttempt = 0;
    this.bindInvitation = null;
    this.bindFailures = new Map();
    this.bindFailureTimes = [];
    this.qrSession = null;
    this.qrTask = null;
    this.watcherAbort = null;
    this.watcherGeneration = 0;
    this.watcherRetryTimer = null;
    this.liveTurns = new Map();
    this.messageQueue = Promise.resolve();
    this.modelCatalogCache = { at: 0, value: null, error: null };
    this.warned = new Set();
    this.disposed = false;
    this._writeQueue = Promise.resolve();
  }

  async [Service.init]() {
    installRemoteMarkers(Object.getPrototypeOf(this));
    this.disposed = false;
    await this._loadState();
    await this._loadCredentials();
    await this._ensureWorkspaceDefault();
    this.ctx.effect(() => () => this._shutdown(), 'feishu-remote: lifecycle');
    if (this.state.enabled) {
      if (this.appId && this.appSecret) void this._connectBot();
      else this.lastError = '请填写并保存飞书应用的 App ID 与 App Secret。';
    } else if (this.appId && this.appSecret && !this.state.setupIssue) {
      // A disabled app may still be unusable (for example a QR-created app on
      // an account that Feishu refuses to issue tokens to). Diagnose once in
      // the background so reopening the panel explains why it is disabled.
      void this._diagnoseSetupIssue();
    }
  }

  _log(level, message) {
    try {
      const logger = this.ctx.logger;
      if (logger && typeof logger[level] === 'function') logger[level](message);
    } catch {
      // Logging must never break the bridge.
    }
  }

  _warnOnce(key, message) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this._log('warn', message);
  }

  _signal(ms = 15000) {
    try {
      return AbortSignal.timeout(ms);
    } catch {
      return new AbortController().signal;
    }
  }

  _canDeliver() {
    return this.botOnline && this.channel !== null && Boolean(this.state.ownerChatId || this.state.ownerOpenId);
  }

  _deliveryTarget() {
    return this.state.ownerChatId ?? this.state.ownerOpenId ?? null;
  }

  async _loadState() {
    try {
      const raw = await readFile(this.statePath, 'utf8');
      this.state = cleanState(JSON.parse(raw));
    } catch (error) {
      if (error?.code !== 'ENOENT') this._log('warn', `feishu-remote: state file could not be read: ${errorMessage(error)}`);
      this.state = defaultState();
    }
  }

  async _saveState() {
    const snapshot = JSON.stringify(this.state, null, 2);
    this._writeQueue = this._writeQueue.then(async () => {
      await mkdir(path.dirname(this.statePath), { recursive: true });
      const temp = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(temp, snapshot, 'utf8');
      await rename(temp, this.statePath);
    }).catch((error) => {
      this._log('warn', `feishu-remote: state file could not be saved: ${errorMessage(error)}`);
    });
    await this._writeQueue;
  }

  async _loadCredentials() {
    try {
      const record = await this.ctx.credentials.readRecord(CREDENTIAL_KEY);
      const payload = record?.kind === 'grant' ? record.payload : undefined;
      if (payload && typeof payload.appId === 'string' && typeof payload.appSecret === 'string'
        && payload.appId.length > 0 && payload.appSecret.length > 0) {
        this.appId = payload.appId;
        this.appSecret = payload.appSecret;
      }
    } catch (error) {
      this._log('warn', `feishu-remote: credentials could not be read: ${errorMessage(error)}`);
    }
  }

  async _saveCredentials(appId, appSecret) {
    await this.ctx.credentials.modifyRecord(CREDENTIAL_KEY, async () => ({
      kind: 'grant',
      payload: { appId, appSecret },
    }));
    this.appId = appId;
    this.appSecret = appSecret;
  }

  async _deleteCredentials() {
    try {
      await this.ctx.credentials.deleteRecord(CREDENTIAL_KEY);
    } catch (error) {
      this._log('warn', `feishu-remote: credentials could not be removed: ${errorMessage(error)}`);
    }
    this.appId = '';
    this.appSecret = '';
  }

  _listWorkspaces() {
    try {
      return this.ctx.workspaceRegistry.list().map((workspace) => {
        let directory = '';
        let resources = [];
        try {
          const environment = this.ctx.workspaceRegistry.environments.get(workspace.defaultEnvironmentId);
          resources = environment?.resources?.map(resource => resource.path) ?? [];
          directory = this.ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId);
        } catch {
          // A stale saved directory is shown without blocking the workspace list.
        }
        return {
          id: String(workspace.id),
          title: workspace.title,
          directory,
          resources,
          sessionIds: workspace.sessionIds.map(String),
        };
      });
    } catch (error) {
      this._warnOnce('workspaces', `feishu-remote: workspace list failed: ${errorMessage(error)}`);
      return [];
    }
  }

  async _ensureWorkspaceDefault() {
    const workspaces = this._listWorkspaces();
    const ids = new Set(workspaces.map(workspace => workspace.id));
    let changed = false;
    if (this.state.currentWorkspaceId && !ids.has(this.state.currentWorkspaceId)) {
      this.state.currentWorkspaceId = null;
      this.state.currentSessionId = null;
      changed = true;
    }
    if (changed) await this._saveState();
  }

  async _normalSessions() {
    try {
      const result = await this.ctx.sessionController.list({}, this._signal(15000));
      const archived = new Set((this.ctx.workspaceRegistry.archivedSessionIds ?? []).map(String));
      const rows = [];
      for (const item of result?.items ?? []) {
        if (!isOrdinarySessionRow(item)) continue;
        const sessionId = String(item.sessionId);
        if (archived.has(sessionId)) continue;
        let workspaceId = null;
        try {
          workspaceId = this.ctx.workspaceRegistry.resolveBySession(item.sessionId)?.id ?? null;
        } catch {
          workspaceId = null;
        }
        rows.push({
          sessionId,
          title: titleOfSummary(item),
          workspaceId: workspaceId === null ? null : String(workspaceId),
          running: item.running === true,
          blank: item.blank === true,
          updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : 0,
          cwd: typeof item.cwd === 'string' ? item.cwd : '',
        });
      }
      rows.sort((left, right) => right.updatedAt - left.updatedAt);
      return rows;
    } catch (error) {
      this._warnOnce('sessions', `feishu-remote: session list failed: ${errorMessage(error)}`);
      return [];
    }
  }

  _sessionsInWorkspace(rows, workspaceId) {
    if (!workspaceId) return [];
    return rows.filter(row => row.workspaceId === workspaceId);
  }

  async _getCatalog(force = false) {
    const now = Date.now();
    if (!force && this.modelCatalogCache.value && now - this.modelCatalogCache.at < 15000) {
      return this.modelCatalogCache.value;
    }
    try {
      const value = await this.ctx.modelController.catalog();
      this.modelCatalogCache = { at: now, value, error: null };
      return value;
    } catch (error) {
      const message = errorMessage(error);
      this.modelCatalogCache = { at: now, value: this.modelCatalogCache.value, error: message };
      this._warnOnce('catalog', `feishu-remote: model catalog failed: ${message}`);
      return this.modelCatalogCache.value;
    }
  }

  _flattenModels(catalog) {
    const result = [];
    for (const group of catalog?.groups ?? []) {
      for (const model of group.models ?? []) {
        result.push({
          provider: group.id,
          providerName: group.name ?? group.id,
          providerId: group.id,
          model: model.id,
          modelName: model.name ?? model.id,
          reasoning: model.reasoning ?? null,
        });
      }
    }
    return result;
  }

  _modelFor(catalog, provider, modelId) {
    return this._flattenModels(catalog).find(item => item.provider === provider && item.model === modelId) ?? null;
  }

  _selectionLabel(selection, catalog) {
    if (!selection) {
      return { modelLabel: '未选择', providerLabel: '', effort: null, effortLabel: '—' };
    }
    const model = this._modelFor(catalog, selection.provider, selection.model);
    const providerLabel = model?.providerName ?? selection.provider;
    const modelLabel = model?.modelName ?? selection.model;
    const reasoning = model?.reasoning ?? null;
    const effort = selection.reasoningEffort ?? reasoning?.defaultEffort ?? null;
    const effortName = effort === null
      ? null
      : reasoning?.efforts?.find?.(item => item.id === effort)?.name ?? effort;
    return {
      modelLabel: `${providerLabel} / ${modelLabel}`,
      providerLabel,
      modelName: modelLabel,
      effort,
      effortLabel: effortName ?? '—',
      explicitEffort: selection.reasoningEffort ?? null,
    };
  }

  _permissionCatalog() {
    try {
      const catalog = this.ctx.permissionPresets.catalog();
      return {
        options: (catalog.options ?? []).map(option => ({ ...option })),
        defaultPreset: catalog.defaultPreset,
      };
    } catch (error) {
      this._warnOnce('permissions', `feishu-remote: permission catalog failed: ${errorMessage(error)}`);
      return null;
    }
  }

  async _sessionDetails(sessionId, rows, catalog) {
    if (!sessionId) return null;
    const row = rows.find(item => item.sessionId === sessionId) ?? null;
    let state = null;
    let projections = null;
    try {
      state = await this.ctx.sessionController.state({ sessionId }, this._signal(8000));
    } catch (error) {
      this._warnOnce(`state:${sessionId}`, `feishu-remote: session state failed: ${errorMessage(error)}`);
    }
    try {
      projections = await this.ctx.sessionController.projections({ sessionId }, this._signal(8000));
    } catch (error) {
      this._warnOnce(`projections:${sessionId}`, `feishu-remote: session projections failed: ${errorMessage(error)}`);
    }
    if (row === null && state === null && projections === null) return null;
    const values = projections?.values ?? {};
    let selection = selectionOfProjection(values);
    if (selection === null) {
      try {
        const current = this.ctx.get('agents')?.get?.(sessionId)?.model?.current?.();
        if (current && typeof current.provider === 'string' && typeof current.model === 'string') {
          selection = {
            provider: current.provider,
            model: current.model,
            ...(typeof current.reasoningEffort === 'string' ? { reasoningEffort: current.reasoningEffort } : {}),
          };
        }
      } catch {
        // The live Agent may not expose model(); projections remain authoritative.
      }
    }
    const effectiveSelection = selection ?? (catalog?.default
      ? { provider: catalog.default.provider, model: catalog.default.model, ...(catalog.default.reasoningEffort ? { reasoningEffort: catalog.default.reasoningEffort } : {}) }
      : null);
    const labels = this._selectionLabel(effectiveSelection, catalog);
    const title = typeof values.title === 'string' && values.title.trim()
      ? values.title.trim()
      : row?.title ?? '';
    const permission = typeof values.permissions?.currentValue === 'string' ? values.permissions.currentValue : null;
    return {
      sessionId,
      title,
      running: state?.running ?? row?.running ?? false,
      active: state?.active ?? false,
      queueCount: Array.isArray(state?.queue) ? state.queue.length : 0,
      pendingInput: Array.isArray(state?.pendingInput) ? [...state.pendingInput] : [],
      blank: row?.blank ?? false,
      updatedAt: row?.updatedAt ?? 0,
      cwd: row?.cwd ?? '',
      workspaceId: row?.workspaceId ?? null,
      selection: effectiveSelection,
      modelLabel: labels.modelLabel,
      effort: labels.effort,
      effortLabel: labels.effortLabel,
      explicitEffort: labels.explicitEffort ?? null,
      permission,
    };
  }

  async _buildStatusPayload() {
    const workspaces = this._listWorkspaces();
    const catalog = await this._getCatalog();
    const permissionCatalog = this._permissionCatalog();
    let rows = await this._normalSessions();
    let currentWorkspaceId = this.state.currentWorkspaceId;
    if (currentWorkspaceId && !workspaces.some(workspace => workspace.id === currentWorkspaceId)) {
      currentWorkspaceId = null;
    }
    const currentWorkspace = workspaces.find(workspace => workspace.id === currentWorkspaceId) ?? null;
    const currentSessionId = this.state.currentSessionId;
    let currentSession = await this._sessionDetails(currentSessionId, rows, catalog);
    if (currentSessionId && currentSession === null) {
      // The saved conversation no longer exists or was archived.
      currentSession = null;
    }
    const sessions = this._sessionsInWorkspace(rows, currentWorkspaceId).slice(0, 50).map(row => ({
      sessionId: row.sessionId,
      title: row.title,
      running: row.running,
      blank: row.blank,
      updatedAt: row.updatedAt,
    }));
    const invitation = this.bindInvitation && this.bindInvitation.expiresAt > Date.now()
      ? this.bindInvitation
      : null;
    const modelPayload = catalog
      ? {
          default: catalog.default,
          groups: catalog.groups,
          failures: catalog.failures,
        }
      : null;
    return {
      ok: true,
      generatedAt: Date.now(),
      bot: {
        enabled: this.state.enabled,
        configured: Boolean(this.appId && this.appSecret),
        online: this.botOnline,
        connecting: this.botConnecting,
        appId: this.appId,
        botName: this.botName,
        ownerBound: Boolean(this.state.ownerOpenId),
        ownerOpenIdMasked: maskIdentifier(this.state.ownerOpenId),
        bindCode: invitation?.code ?? null,
        bindExpiresAt: invitation?.expiresAt ?? null,
        lastError: this.lastError,
      },
      qr: this._qrStatus(),
      setupIssue: this.state.setupIssue ?? null,
      options: {
        promptMode: this.state.promptMode,
        showTools: this.state.showTools,
        showReasoning: this.state.showReasoning,
        syncLocal: this.state.syncLocal !== false,
      },
      workspaces: workspaces.map(workspace => ({
        id: workspace.id,
        title: workspace.title,
        directory: workspace.directory,
      })),
      workspace: currentWorkspace
        ? { id: currentWorkspace.id, title: currentWorkspace.title, directory: currentWorkspace.directory }
        : null,
      sessions,
      currentSession,
      models: modelPayload,
      permissionCatalog,
    };
  }

  _createChannel() {
    return lark.createLarkChannel({
      appId: this.appId,
      appSecret: this.appSecret,
      transport: 'websocket',
      loggerLevel: lark.LoggerLevel?.error,
      policy: {
        dmMode: 'open',
        groupAllowlist: [GROUP_DISABLED_MARKER],
        requireMention: true,
      },
      outbound: {
        textChunkLimit: 3500,
        ssrfGuard: true,
      },
      safety: {
        dedup: { ttl: 24 * 60 * 60 * 1000, maxEntries: 2000 },
      },
    });
  }

  _applyChannelPolicy(channel = this.channel) {
    if (!channel) return;
    if (this.state.ownerOpenId) {
      channel.updatePolicy({
        dmMode: 'allowlist',
        dmAllowlist: [this.state.ownerOpenId],
        groupAllowlist: [GROUP_DISABLED_MARKER],
      });
    } else {
      channel.updatePolicy({
        dmMode: 'open',
        dmAllowlist: [],
        groupAllowlist: [GROUP_DISABLED_MARKER],
      });
    }
  }

  async _connectBot() {
    if (this.disposed) return;
    if (this.channel !== null || this.botConnecting) return;
    if (!this.state.enabled) return;
    if (!this.appId || !this.appSecret) {
      this.lastError = '请先保存飞书 App ID 与 App Secret。';
      return;
    }
    this._clearReconnectTimer();
    this._clearReconnectWatchdog();
    this.botConnecting = true;
    this.lastError = null;
    const channel = this._createChannel();
    this.channel = channel;
    this.channelPolicyAppliedFor = this.state.ownerOpenId ?? null;
    this._applyChannelPolicy(channel);
    channel.on('message', (message) => {
      void this._enqueueIncoming(message);
    });
    channel.on('reject', () => {});
    channel.on('error', (error) => {
      if (this.channel !== channel) return;
      this._log('warn', `feishu-remote: Feishu channel error: ${errorMessage(error)}`);
      if (!this.botOnline) this.lastError = errorMessage(error);
    });
    channel.on('reconnecting', () => {
      if (this.channel !== channel) return;
      this.botOnline = false;
      this.lastError = '飞书连接暂时中断，正在重连…';
      this._stopWatcher();
      void this._abandonAllLiveTurns('飞书连接暂时中断，正在重连。');
      this._startReconnectWatchdog(channel);
    });
    channel.on('reconnected', () => {
      if (this.channel !== channel) return;
      this._clearReconnectWatchdog();
      this.botOnline = true;
      this.botConnecting = false;
      this.lastError = null;
      this.reconnectAttempt = 0;
      this._applyChannelPolicy(channel);
      this._refreshWatcher();
    });
    try {
      await channel.connect();
      if (this.channel !== channel || this.disposed || !this.state.enabled) {
        await this._disposeChannel(channel);
        return;
      }
      this.botOnline = true;
      this.botConnecting = false;
      this._clearReconnectWatchdog();
      this.botName = channel.botIdentity?.name ?? this.botName;
      this.lastError = null;
      this.reconnectAttempt = 0;
      if (this.state.ownerOpenId) this._applyChannelPolicy(channel);
      if (this.state.setupIssue && this.state.setupIssue.kind !== 'bind' && this.state.ownerOpenId) {
        this.state.setupIssue = null;
        await this._saveState();
      }
      this._refreshWatcher();
      this._log('info', `feishu-remote: connected to Feishu as ${this.botName || this.appId}`);
    } catch (error) {
      if (this.channel === channel) this.channel = null;
      this._clearReconnectWatchdog();
      this.botOnline = false;
      this.botConnecting = false;
      this.lastError = errorMessage(error);
      this._log('warn', `feishu-remote: Feishu connection failed: ${this.lastError}`);
      await this._disposeChannel(channel);
      this._refreshWatcher();
      this._scheduleReconnect();
    } finally {
      if (this.channel !== channel) this.botConnecting = false;
    }
  }

  async _disposeChannel(channel) {
    if (!channel) return;
    try {
      channel.rawWsClient?.close?.({});
    } catch {
      // The SDK may already have closed its socket.
    }
    try {
      await channel.disconnect();
    } catch {
      // Best effort cleanup.
    }
  }

  async _stopBot() {
    this._clearReconnectTimer();
    this._clearReconnectWatchdog();
    this.botConnecting = false;
    const channel = this.channel;
    this.botOnline = false;
    this._stopWatcher();
    await this._abandonAllLiveTurns('机器人已关闭。');
    this.channel = null;
    if (channel) await this._disposeChannel(channel);
  }

  _clearReconnectTimer() {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _clearReconnectWatchdog() {
    if (this.reconnectWatchdog !== null) {
      clearTimeout(this.reconnectWatchdog);
      this.reconnectWatchdog = null;
    }
  }

  _startReconnectWatchdog(channel) {
    this._clearReconnectWatchdog();
    this.reconnectWatchdog = setTimeout(() => {
      this.reconnectWatchdog = null;
      if (this.channel !== channel || this.botOnline || !this.state.enabled || this.disposed) return;
      this._log('warn', 'feishu-remote: Feishu reconnect took too long; rebuilding the connection.');
      this._forceReconnect(channel);
    }, RECONNECT_WATCHDOG_MS);
  }

  _forceReconnect(channel) {
    this._clearReconnectWatchdog();
    if (this.channel !== channel) {
      void this._disposeChannel(channel);
      return;
    }
    this.channel = null;
    this.botOnline = false;
    this.botConnecting = false;
    this._stopWatcher();
    void this._abandonAllLiveTurns('飞书连接中断，正在重新连接。');
    void (async () => {
      await this._disposeChannel(channel);
      if (this.disposed || !this.state.enabled || this.channel !== null) return;
      this.reconnectAttempt = 0;
      void this._connectBot();
    })();
  }

  _scheduleReconnect() {
    if (this.disposed || !this.state.enabled || !this.appId || !this.appSecret) return;
    if (this.reconnectTimer !== null) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * (2 ** Math.min(this.reconnectAttempt, 4)));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this._connectBot();
    }, delay);
  }

  async _shutdown() {
    this.disposed = true;
    this._cancelQrRegistration();
    this._clearReconnectTimer();
    this._clearReconnectWatchdog();
    if (this.watcherRetryTimer !== null) {
      clearTimeout(this.watcherRetryTimer);
      this.watcherRetryTimer = null;
    }
    this._stopWatcher();
    await this._abandonAllLiveTurns('插件已卸载。');
    const channel = this.channel;
    this.channel = null;
    this.botOnline = false;
    if (channel) await this._disposeChannel(channel);
  }

  _refreshWatcher() {
    if (this.disposed) return;
    const shouldWatch = Boolean(
      this.state.enabled
      && this.state.currentSessionId
      && this.channel !== null
      && this.state.ownerOpenId
      && this._canDeliver(),
    );
    if (!shouldWatch) {
      this._stopWatcher();
      return;
    }
    if (this.watcherAbort !== null) return;
    this._startWatcher();
  }

  _stopWatcher() {
    if (this.watcherRetryTimer !== null) {
      clearTimeout(this.watcherRetryTimer);
      this.watcherRetryTimer = null;
    }
    if (this.watcherAbort !== null) {
      this.watcherAbort.abort();
      this.watcherAbort = null;
    }
    this.watcherGeneration += 1;
  }

  _startWatcher() {
    const sessionId = this.state.currentSessionId;
    if (!sessionId) return;
    if (this.watcherRetryTimer !== null) {
      clearTimeout(this.watcherRetryTimer);
      this.watcherRetryTimer = null;
    }
    if (this.watcherAbort !== null) this.watcherAbort.abort();
    const generation = ++this.watcherGeneration;
    const abort = new AbortController();
    this.watcherAbort = abort;
    void this._runWatcher(sessionId, generation, abort.signal);
  }

  async _runWatcher(sessionId, generation, signal) {
    let retry = true;
    try {
      const stream = this.ctx.sessionController.follow({
        address: { kind: 'session', sessionId },
        assistantStream: true,
        maxMessages: 500,
        turnWindow: { minMessages: 50, minTurns: 2 },
      }, signal);
      for await (const frame of stream) {
        if (signal.aborted || generation !== this.watcherGeneration) break;
        if (frame.type === 'snapshot') {
          await this._onFollowSnapshot(sessionId, frame, generation, signal);
        } else if (frame.type === 'event') {
          await this._onSessionEvent(sessionId, frame.event, generation);
        } else if (frame.type === 'assistant-stream') {
          this._onAssistantStream(frame.frame, generation);
        }
      }
    } catch (error) {
      if (signal.aborted || generation !== this.watcherGeneration) return;
      const message = errorMessage(error);
      if (String(error?.code ?? '').includes('not-found')) {
        this._warnOnce(`follow:${sessionId}`, `feishu-remote: current session is no longer available: ${message}`);
        retry = false;
      } else {
        this._warnOnce(`follow:${sessionId}:${message}`, `feishu-remote: session follower stopped: ${message}`);
      }
    } finally {
      if (generation === this.watcherGeneration) {
        this.watcherAbort = null;
        if (!signal.aborted && retry) this._scheduleWatcherRetry();
      }
    }
  }

  _scheduleWatcherRetry() {
    if (this.disposed || this.watcherRetryTimer !== null) return;
    this.watcherRetryTimer = setTimeout(() => {
      this.watcherRetryTimer = null;
      this.watcherAbort = null;
      this._refreshWatcher();
    }, 3000);
  }

  async _liveMetaForSession(sessionId) {
    let selection = null;
    let permission = null;
    let sessionTitle = '';
    try {
      const projections = await this.ctx.sessionController.projections({ sessionId }, this._signal(5000));
      const values = projections?.values ?? {};
      selection = selectionOfProjection(values);
      if (typeof values.permissions?.currentValue === 'string' && values.permissions.currentValue) {
        permission = values.permissions.currentValue;
      }
      if (typeof values.title === 'string' && values.title.trim()) {
        sessionTitle = values.title.trim();
      }
    } catch {
      // Fall back to the catalog default and raw permission label.
    }
    let workspaceId = '';
    let workspaceTitle = '';
    try {
      const workspace = this.ctx.workspaceRegistry.resolveBySession?.(sessionId);
      if (workspace?.id) workspaceId = String(workspace.id);
      if (typeof workspace?.title === 'string' && workspace.title.trim()) {
        workspaceTitle = workspace.title.trim();
      }
    } catch {
      // Fall through to the session list.
    }
    if (!workspaceId || !sessionTitle) {
      try {
        const rows = await this._normalSessions();
        const row = rows.find(item => item.sessionId === sessionId);
        if (!sessionTitle && row?.title) sessionTitle = row.title;
        if (!workspaceId && row?.workspaceId) workspaceId = row.workspaceId;
      } catch {
        // Leave the labels as unknown below.
      }
    }
    if (!workspaceTitle && workspaceId) {
      const workspace = this._listWorkspaces().find(item => item.id === workspaceId);
      if (workspace?.title) workspaceTitle = workspace.title;
    }
    if (!workspaceTitle && this.state.currentSessionId === sessionId && this.state.currentWorkspaceId) {
      const workspace = this._listWorkspaces().find(item => item.id === this.state.currentWorkspaceId);
      if (workspace?.title) workspaceTitle = workspace.title;
    }
    const catalog = await this._getCatalog();
    if (selection === null && catalog?.default) {
      selection = {
        provider: catalog.default.provider,
        model: catalog.default.model,
        ...(typeof catalog.default.reasoningEffort === 'string'
          ? { reasoningEffort: catalog.default.reasoningEffort }
          : {}),
      };
    }
    const labels = this._selectionLabel(selection, catalog);
    const permissionCatalog = this._permissionCatalog();
    const option = permission
      ? permissionCatalog?.options?.find(item => item.value === permission)
      : null;
    return {
      workspaceTitle: workspaceTitle || workspaceId || '—',
      sessionTitle: sessionTitle || shortId(sessionId),
      modelName: labels.modelName ?? labels.modelLabel ?? '未选择',
      effortLabel: labels.effortLabel ?? '—',
      permissionLabel: permission ? (option?.name ?? permission) : '—',
    };
  }

  async _onFollowSnapshot(sessionId, frame, generation, signal) {
    if (generation !== this.watcherGeneration || signal.aborted) return;
    if (this.liveTurns.size > 0) {
      await this._abandonAllLiveTurns('已重新连接会话，等待下一轮运行。');
    }
    let state = null;
    try {
      state = await this.ctx.sessionController.state({ sessionId }, this._signal(5000));
    } catch {
      state = null;
    }
    const records = Array.isArray(frame.records) ? frame.records : [];
    let openTurn = null;
    let openStart = -1;
    for (let index = 0; index < records.length; index += 1) {
      const event = records[index]?.type === 'event' ? records[index].event : undefined;
      if (!event) continue;
      if (event.type === 'turn/start') {
        openTurn = event.data?.turn ?? 0;
        openStart = index;
      } else if (event.type === 'turn/end' && openTurn !== null && event.data?.turn === openTurn) {
        openTurn = null;
        openStart = -1;
      }
    }
    const activeAttempt = frame.assistantStream?.activeAttempt;
    const running = state?.running === true || activeAttempt !== undefined;
    if (!running || !this._canDeliver()) return;
    let observedMaxTurn = null;
    for (const record of records) {
      const event = record?.type === 'event' ? record.event : undefined;
      const value = typeof event?.data?.turn === 'number' ? event.data.turn : null;
      if (value !== null && (observedMaxTurn === null || value > observedMaxTurn)) observedMaxTurn = value;
    }
    let turn = openTurn;
    if (turn === null) {
      turn = activeAttempt?.turn ?? observedMaxTurn ?? null;
    }
    if (turn === null) turn = 0;
    const meta = await this._liveMetaForSession(sessionId);
    const tracker = new LiveTurn(this, {
      sessionId,
      turn,
      chatId: this._deliveryTarget(),
      ...meta,
    });
    this.liveTurns.set(String(turn), tracker);
    if (openStart >= 0) {
      tracker.seedFromSnapshot(records.slice(openStart + 1), activeAttempt);
    } else {
      const sameTurn = records.filter((record) => {
        const event = record?.type === 'event' ? record.event : undefined;
        return typeof event?.data?.turn === 'number' && event.data.turn === turn;
      });
      tracker.seedFromSnapshot(sameTurn, activeAttempt);
    }
    await tracker.startIfNeeded();
  }

  async _onSessionEvent(sessionId, event, generation) {
    if (generation !== this.watcherGeneration || !event) return;
    if (event.type === 'turn/start') {
      const turn = event.data?.turn ?? 0;
      if (this.liveTurns.has(String(turn))) return;
      if (!this._canDeliver()) return;
      const meta = await this._liveMetaForSession(sessionId);
      const tracker = new LiveTurn(this, {
        sessionId,
        turn,
        chatId: this._deliveryTarget(),
        ...meta,
      });
      this.liveTurns.set(String(turn), tracker);
      await tracker.startIfNeeded();
      return;
    }
    if (event.type === 'turn/end') {
      const turn = event.data?.turn;
      const tracker = this.liveTurns.get(String(turn));
      if (tracker) {
        this.liveTurns.delete(String(turn));
        await tracker.finish(event.data?.reason);
      }
    }
    const turn = typeof event.data?.turn === 'number' ? event.data.turn : null;
    if (turn !== null) {
      for (const tracker of this.liveTurns.values()) {
        if (tracker.turn === turn) tracker.onEvent(event);
      }
    } else if (event.type === 'user/message' || event.type === 'agent/inbox/spliced') {
      for (const tracker of this.liveTurns.values()) tracker.onEvent(event);
    }
  }

  _onAssistantStream(frame, generation) {
    if (generation !== this.watcherGeneration || !frame) return;
    if (frame.type === 'start') {
      const tracker = this.liveTurns.get(String(frame.turn));
      if (tracker) tracker.onStreamFrame(frame);
      return;
    }
    for (const tracker of this.liveTurns.values()) {
      if (tracker.liveAttempts.has(frame.attemptId)) {
        tracker.onStreamFrame(frame);
        return;
      }
    }
    // A chunk can arrive before the turn/start handler finished creating the tracker.
    if (frame.type === 'chunk' && this.liveTurns.size === 0 && this._canDeliver()) {
      return;
    }
  }

  async _abandonAllLiveTurns(note) {
    const trackers = [...this.liveTurns.values()];
    this.liveTurns.clear();
    for (const tracker of trackers) {
      try {
        await tracker.abandon(note);
      } catch {
        // Best-effort cleanup on session switch or disconnect.
      }
    }
  }

  async _abandonLocalLiveTurns(note) {
    for (const tracker of [...this.liveTurns.values()]) {
      if (tracker.origin !== 'local' || tracker.closed) continue;
      try {
        await tracker.abandon(note);
      } catch {
        // Best-effort cleanup when local sync is switched off.
      }
    }
  }

  async _enqueueIncoming(message) {
    this.messageQueue = this.messageQueue.then(() => this._processMessage(message)).catch((error) => {
      this._log('warn', `feishu-remote: message processing failed: ${errorMessage(error)}`);
    });
    await this.messageQueue;
  }

  async _processMessage(message) {
    if (!message || message.chatType !== 'p2p' || message.rawContentType !== 'text') return;
    const text = String(message.content ?? '').trim();
    if (!text) return;
    if (!this.state.ownerOpenId) {
      const match = /^\/bind\s+(\d{8})$/i.exec(text);
      if (match) {
        await this._tryBind(message, match[1]);
      } else {
        await this._trySendTo(message.chatId, `机器人尚未绑定控制用户。请在 DSH 的「设置 → BFF远程设置」生成绑定码，然后发送 /bind <绑定码>。`);
      }
      return;
    }
    if (message.senderId !== this.state.ownerOpenId) return;
    if (!message.messageId) return;
    if (this.state.ownerChatId !== message.chatId) {
      this.state.ownerChatId = message.chatId;
      await this._saveState();
    }
    if (text.startsWith('/')) {
      await this._handleCommand(message, text);
    } else {
      await this._sendPlainPrompt(message.chatId, text, this.state.promptMode);
    }
  }

  async _tryBind(message, code) {
    const invitation = this.bindInvitation;
    const now = Date.now();
    const recent = (this.bindFailures.get(message.senderId) ?? []).filter(time => now - time < 5 * 60 * 1000);
    if (recent.length >= 5) {
      this.bindFailures.set(message.senderId, recent);
      return;
    }
    this.bindFailureTimes = this.bindFailureTimes.filter(time => now - time < 5 * 60 * 1000);
    if (this.bindFailureTimes.length >= 20) return;
    if (this.bindFailures.size > 100) {
      for (const [sender, times] of this.bindFailures) {
        const fresh = times.filter(time => now - time < 5 * 60 * 1000);
        if (fresh.length > 0) this.bindFailures.set(sender, fresh);
        else this.bindFailures.delete(sender);
      }
    }
    if (!invitation || invitation.expiresAt <= now || invitation.code !== code) {
      recent.push(now);
      this.bindFailures.set(message.senderId, recent);
      this.bindFailureTimes.push(now);
      await this._trySendTo(message.chatId, '绑定码无效或已过期。请在 DSH 的「设置 → BFF远程设置」重新生成绑定码。');
      return;
    }
    this.bindInvitation = null;
    this.state.ownerOpenId = message.senderId;
    this.state.ownerChatId = message.chatId;
    if (this.state.setupIssue?.kind === 'bind') this.state.setupIssue = null;
    await this._saveState();
    this._applyChannelPolicy();
    this._refreshWatcher();
    await this._trySendTo(message.chatId, [
      '✅ 已绑定为控制用户。',
      '',
      '发送 /help 查看命令；直接发送普通文字会发给当前选中的 DSH 对话。',
    ].join('\n'));
  }

  async _sendTextTo(target, text) {
    if (!this.channel) throw new Error('飞书机器人未连接');
    if (!target) throw new Error('尚未绑定控制用户');
    return this.channel.send(target, { text }, undefined);
  }

  async _sendCardTo(target, card) {
    if (!this.channel) throw new Error('飞书机器人未连接');
    if (!target) throw new Error('尚未绑定控制用户');
    return this.channel.send(target, { card }, undefined);
  }

  async _trySendTo(target, text) {
    try {
      return await this._sendTextTo(target, text);
    } catch (error) {
      this._log('warn', `feishu-remote: send failed: ${errorMessage(error)}`);
      return undefined;
    }
  }

  async _reply(message, text) {
    return this._trySendTo(message.chatId, text);
  }

  async _handleCommand(message, text) {
    const match = /^\/([A-Za-z]+)(?:\s+([\s\S]*))?$/.exec(text);
    if (!match) {
      await this._reply(message, helpText());
      return;
    }
    const command = match[1].toLowerCase();
    const argument = (match[2] ?? '').trim();
    try {
      switch (command) {
        case 'help':
        case '帮助':
          await this._reply(message, helpText());
          return;
        case 'status':
          await this._reply(message, await this._formatStatusText());
          return;
        case 'ws':
        case 'workspace':
          await this._commandWorkspace(message, argument);
          return;
        case 'sessions':
        case 'ls':
          await this._reply(message, this._formatSessionList(await this._normalSessions(), argument.toLowerCase() === 'all'));
          return;
        case 'use':
          await this._commandUse(message, argument);
          return;
        case 'new':
          await this._commandNew(message);
          return;
        case 'stop':
        case 'cancel':
          await this._commandStop(message);
          return;
        case 'model':
          await this._commandModel(message, argument);
          return;
        case 'reasoning':
        case 'think':
          await this._commandReasoning(message, argument);
          return;
        case 'permission':
        case 'perm':
          await this._commandPermission(message, argument);
          return;
        case 'queue':
          if (!argument) {
            await this._reply(message, '用法：/queue <文字>');
            return;
          }
          await this._sendPlainPrompt(message.chatId, argument, 'queue', true);
          return;
        case 'steer':
          if (!argument) {
            await this._reply(message, '用法：/steer <文字>');
            return;
          }
          await this._sendPlainPrompt(message.chatId, argument, 'steer', true);
          return;
        case 'sync':
          await this._commandSync(message, argument);
          return;
        default:
          await this._reply(message, `未知命令：/${command}\n\n${helpText()}`);
          return;
      }
    } catch (error) {
      await this._reply(message, `❌ ${errorMessage(error)}`);
    }
  }

  _parseWorkspaceChoice(argument, workspaces) {
    if (/^\d+$/.test(argument)) return workspaces[Number(argument) - 1] ?? null;
    const lower = argument.toLowerCase();
    return workspaces.find(workspace => workspace.id === argument)
      ?? workspaces.find(workspace => workspace.title.toLowerCase() === lower)
      ?? workspaces.find(workspace => workspace.title.toLowerCase().includes(lower))
      ?? workspaces.find(workspace => workspace.id.startsWith(argument))
      ?? null;
  }

  _parseSessionChoice(argument, sessions) {
    if (/^\d+$/.test(argument)) return sessions[Number(argument) - 1] ?? null;
    const lower = argument.toLowerCase();
    return sessions.find(row => row.sessionId === argument)
      ?? sessions.find(row => row.sessionId.startsWith(argument))
      ?? sessions.find(row => (row.title ?? '').toLowerCase().includes(lower))
      ?? null;
  }

  _formatWorkspaceList(workspaces) {
    if (workspaces.length === 0) return '当前没有可用工作区。请先在 DSH 桌面端添加工作区。';
    const lines = ['工作区：'];
    for (let index = 0; index < workspaces.length; index += 1) {
      const workspace = workspaces[index];
      const current = workspace.id === this.state.currentWorkspaceId ? '（当前）' : '';
      const directory = workspace.directory ? ` — ${workspace.directory}` : '';
      lines.push(`${index + 1}. ${workspace.title}${directory}${current}`);
    }
    lines.push('', '/ws <编号或名称> 切换工作区。切换后会自动选中该工作区最近的对话。');
    return lines.join('\n');
  }

  _formatSessionList(rows, all = false) {
    const workspaceId = this.state.currentWorkspaceId;
    const filtered = all ? rows : rows.filter(row => row.workspaceId === workspaceId);
    if (filtered.length === 0) {
      return all ? '当前没有可用对话。' : '当前工作区没有普通对话。发送 /new 新建一个。';
    }
    const lines = [];
    if (!all) {
      const workspace = this._listWorkspaces().find(item => item.id === workspaceId);
      lines.push(`工作区：${workspace?.title ?? '未选择'}`);
    } else {
      lines.push('全部工作区中的对话：');
    }
    const limited = filtered.slice(0, 20);
    for (let index = 0; index < limited.length; index += 1) {
      const row = limited[index];
      const title = row.title ? clipLine(row.title, 42) : '未命名对话';
      const status = row.running ? '● 运行中' : '○ 空闲';
      const current = row.sessionId === this.state.currentSessionId ? '（当前）' : '';
      lines.push(`${index + 1}. ${status} ${title} · ${shortId(row.sessionId)}${current}`);
    }
    if (filtered.length > limited.length) lines.push(`… 还有 ${filtered.length - limited.length} 个对话，可继续用 /use 指定 ID 前缀。`);
    lines.push('', all
      ? '跨工作区列表请用 /use <ID 前缀> 选择；编号只对当前工作区有效。'
      : '/use <编号或 ID 前缀> 选择对话；/new 新建对话。');
    return lines.join('\n');
  }

  async _commandWorkspace(message, argument) {
    const workspaces = this._listWorkspaces();
    if (!argument) {
      await this._reply(message, this._formatWorkspaceList(workspaces));
      return;
    }
    const choice = this._parseWorkspaceChoice(argument, workspaces);
    if (!choice) {
      await this._reply(message, `找不到工作区：${argument}\n\n${this._formatWorkspaceList(workspaces)}`);
      return;
    }
    await this._doSelectWorkspace(choice.id);
    const current = this.state.currentSessionId
      ? await this._sessionDetails(this.state.currentSessionId, await this._normalSessions(), await this._getCatalog())
      : null;
    await this._reply(message, [
      `✅ 当前工作区：${choice.title}`,
      current ? `当前对话：${current.title || shortId(current.sessionId)}` : '当前对话：未选择（发送 /sessions 或 /new）',
    ].join('\n'));
  }

  async _commandUse(message, argument) {
    if (!argument) {
      await this._reply(message, '用法：/use <编号或 ID 前缀>。先发送 /sessions 查看列表。');
      return;
    }
    const rows = await this._normalSessions();
    const sessions = rows.filter(row => row.workspaceId === this.state.currentWorkspaceId);
    const choice = /^\d+$/.test(argument)
      ? this._parseSessionChoice(argument, sessions)
      : this._parseSessionChoice(argument, rows);
    if (!choice) {
      await this._reply(message, `找不到对话：${argument}\n\n${this._formatSessionList(rows)}`);
      return;
    }
    await this._doSelectSession(choice.sessionId);
    await this._reply(message, `✅ 当前对话：${choice.title || '未命名对话'} · ${shortId(choice.sessionId)}\n\n现在直接发消息即可，也可以发送 /status 查看状态。`);
  }

  async _commandNew(message) {
    const created = await this._doCreateSession();
    await this._reply(message, `✅ 已在当前工作区新建并选中对话 · ${shortId(created.sessionId)}\n\n现在直接发消息即可开始。`);
  }

  async _commandStop(message) {
    await this._doStop();
    await this._reply(message, '✅ 已请求停止当前轮次。');
  }

  async _commandSync(message, argument) {
    const value = argument.trim().toLowerCase();
    if (!value) {
      await this._reply(message, this._syncStatusText());
      return;
    }
    if (!['on', 'off', '开启', '关闭'].includes(value)) {
      await this._reply(message, '用法：/sync [on|off]');
      return;
    }
    const enabled = value === 'on' || value === '开启';
    const previous = this.state.syncLocal !== false;
    this.state.syncLocal = enabled;
    await this._saveState();
    if (enabled) {
      this._refreshWatcher();
      await this._reply(message, '✅ 已开启本地对话同步。之后在飞书选中的对话中，PC 端发起的轮次、排队消息和最终结论都会同步过来；飞书发起的消息不受影响。');
      return;
    }
    if (previous) await this._abandonLocalLiveTurns('已关闭本地对话同步。');
    await this._reply(message, '⏹ 已关闭本地对话同步。正在进行的 PC 端轮次会停止镜像，后续 PC 端活动不会推送；飞书发起的消息仍会正常回复。用 /sync on 重新开启。');
  }

  _syncStatusText() {
    const on = this.state.syncLocal !== false;
    return [
      `本地对话同步：${on ? '已开启' : '已关闭'}`,
      '',
      on
        ? '在飞书选中的对话中，PC 端发起的轮次、排队消息和最终结论也会同步到飞书。'
        : 'PC 端发起的活动和排队消息不会推送到飞书；飞书发起的消息仍会正常回复。',
      '用法：/sync on 开启，/sync off 关闭。',
    ].join('\n');
  }

  async _formatStatusText() {
    const payload = await this._buildStatusPayload();
    const lines = [];
    const botStatus = payload.bot.online
      ? `在线${payload.bot.botName ? `（${payload.bot.botName}）` : ''}`
      : payload.bot.enabled
        ? (payload.bot.connecting ? '连接中' : '离线')
        : '已关闭';
    lines.push(`BFF-RW：${botStatus}`);
    lines.push(`本地对话同步：${this.state.syncLocal !== false ? '已开启' : '已关闭'}`);
    lines.push(`当前工作区：${payload.workspace?.title ?? '未选择'}`);
    if (payload.currentSession) {
      const session = payload.currentSession;
      lines.push(`当前对话：${session.title || '未命名对话'} · ${shortId(session.sessionId)}`);
      lines.push(`运行状态：${session.running ? '运行中' : '空闲'}`);
      if (session.queueCount > 0) lines.push(`排队消息：${session.queueCount}`);
      const pending = pendingInputLabel(session.pendingInput);
      if (pending) lines.push(`等待输入：${pending}`);
      lines.push(`模型：${session.modelLabel}`);
      lines.push(`思考强度：${session.effortLabel}${session.explicitEffort ? '' : '（默认）'}`);
      lines.push(`权限：${session.permission ?? '未知'}`);
    } else {
      lines.push('当前对话：未选择（发送 /sessions 查看列表，或 /new 新建对话）');
      if (payload.models?.default) {
        const labels = this._selectionLabel(payload.models.default, payload.models);
        lines.push(`新会话默认模型：${labels.modelLabel}`);
      }
    }
    return lines.join('\n');
  }

  async _commandModel(message, argument) {
    const catalog = await this._getCatalog(true);
    const models = this._flattenModels(catalog);
    if (!catalog || models.length === 0) {
      await this._reply(message, '当前没有可用模型。请先在 DSH 设置里配置模型提供方。');
      return;
    }
    const details = await this._normalSessions();
    const current = await this._sessionDetails(this.state.currentSessionId, details, catalog);
    if (!argument) {
      const lines = ['可用模型：'];
      for (let index = 0; index < models.length; index += 1) {
        const model = models[index];
        const currentMark = current?.selection?.provider === model.provider && current?.selection?.model === model.model ? '（当前）' : '';
        const effort = model.reasoning?.defaultEffort
          ? `，默认思考强度 ${model.reasoning.efforts?.find?.(item => item.id === model.reasoning.defaultEffort)?.name ?? model.reasoning.defaultEffort}`
          : '';
        lines.push(`${index + 1}. ${model.providerName} / ${model.modelName}${effort}${currentMark}`);
      }
      lines.push('', '/model <编号> 切换；也可用 /model <provider> <model>。');
      await this._reply(message, lines.join('\n'));
      return;
    }
    let choice = null;
    if (/^\d+$/.test(argument)) {
      choice = models[Number(argument) - 1] ?? null;
    } else {
      const tokens = argument.split(/\s+/);
      if (tokens.length >= 2) {
        const provider = tokens[0];
        const modelId = tokens.slice(1).join(' ');
        choice = models.find(item => item.provider === provider && (item.model === modelId || item.modelName === modelId)) ?? null;
      } else if (argument.includes('/')) {
        const slash = argument.indexOf('/');
        const provider = argument.slice(0, slash);
        const modelId = argument.slice(slash + 1);
        choice = models.find(item => item.provider === provider && (item.model === modelId || item.modelName === modelId)) ?? null;
      } else {
        const found = models.filter(item => item.model === argument || item.modelName === argument);
        if (found.length === 1) choice = found[0];
      }
    }
    if (!choice) {
      await this._reply(message, `找不到模型：${argument}\n\n发送 /model 查看编号列表。`);
      return;
    }
    await this._doSetModel(choice.provider, choice.model, choice.reasoning ?? null);
    const updatedCatalog = await this._getCatalog(true);
    const updated = await this._sessionDetails(this.state.currentSessionId, await this._normalSessions(), updatedCatalog);
    await this._reply(message, `✅ 当前会话模型：${updated?.modelLabel ?? `${choice.providerName} / ${choice.modelName}`}`);
  }

  async _commandReasoning(message, argument) {
    if (!this.state.currentSessionId) {
      await this._reply(message, '当前没有选中对话。先用 /use 选择对话，或 /new 新建。');
      return;
    }
    const catalog = await this._getCatalog(true);
    const current = await this._sessionDetails(this.state.currentSessionId, await this._normalSessions(), catalog);
    const selection = current?.selection;
    if (!selection) {
      await this._reply(message, '当前对话还没有可用模型选择，请先用 /model 选择模型。');
      return;
    }
    const model = this._modelFor(catalog, selection.provider, selection.model);
    const reasoning = model?.reasoning ?? null;
    if (!reasoning || !Array.isArray(reasoning.efforts) || reasoning.efforts.length === 0) {
      await this._reply(message, '当前模型没有可配置的思考强度。');
      return;
    }
    if (!argument) {
      const effective = selection.reasoningEffort ?? reasoning.defaultEffort ?? null;
      const lines = ['当前模型支持的思考强度：'];
      for (let index = 0; index < reasoning.efforts.length; index += 1) {
        const effort = reasoning.efforts[index];
        const mark = effort.id === effective ? '（当前）' : '';
        lines.push(`${index + 1}. ${effort.name ?? effort.id} · ${effort.id}${mark}`);
      }
      lines.push('', '用 /reasoning <编号|档位> 设置；/reasoning default 恢复模型默认档位。');
      await this._reply(message, lines.join('\n'));
      return;
    }
    let effortId;
    if (argument === 'default' || argument === 'auto') {
      effortId = undefined;
    } else if (/^\d+$/.test(argument)) {
      effortId = reasoning.efforts[Number(argument) - 1]?.id;
    } else {
      effortId = reasoning.efforts.find(effort => effort.id === argument)?.id
        ?? reasoning.efforts.find(effort => (effort.name ?? '').toLowerCase() === argument.toLowerCase())?.id;
    }
    if (argument !== 'default' && argument !== 'auto' && !effortId) {
      await this._reply(message, `该模型不支持思考强度：${argument}\n\n${(await this._formatReasoningOptions(selection, catalog))}`);
      return;
    }
    await this._doSetReasoning(selection.provider, selection.model, effortId);
    const updated = await this._sessionDetails(this.state.currentSessionId, await this._normalSessions(), await this._getCatalog(true));
    const defaultLabel = effortId === undefined ? '模型默认' : (reasoning.efforts.find(effort => effort.id === effortId)?.name ?? effortId);
    await this._reply(message, `✅ 思考强度已设置为：${defaultLabel}`);
  }

  _formatReasoningOptions(selection, catalog) {
    const model = this._modelFor(catalog, selection.provider, selection.model);
    const reasoning = model?.reasoning;
    if (!reasoning?.efforts?.length) return '当前模型没有可配置的思考强度。';
    return reasoning.efforts.map((effort, index) => `${index + 1}. ${effort.name ?? effort.id} · ${effort.id}`).join('\n');
  }

  async _commandPermission(message, argument) {
    const catalog = this._permissionCatalog();
    const options = (catalog?.options ?? []).filter(option => option.value !== 'custom');
    if (options.length === 0) {
      await this._reply(message, '当前没有可用权限预设。');
      return;
    }
    const current = await this._sessionDetails(this.state.currentSessionId, await this._normalSessions(), await this._getCatalog());
    const currentValue = current?.permission ?? null;
    if (!argument) {
      const lines = ['权限预设：'];
      for (let index = 0; index < options.length; index += 1) {
        const option = options[index];
        const mark = option.value === currentValue ? '（当前）' : '';
        lines.push(`${index + 1}. ${option.name ?? option.value}${option.description ? ` — ${option.description}` : ''}${mark}`);
      }
      if (currentValue && !options.some(option => option.value === currentValue)) {
        lines.push('', `当前会话使用的是自定义组合：${currentValue}`);
      }
      lines.push('', '/permission <编号或名称> 设置当前会话权限。');
      await this._reply(message, lines.join('\n'));
      return;
    }
    let choice = null;
    if (/^\d+$/.test(argument)) choice = options[Number(argument) - 1] ?? null;
    else {
      choice = options.find(option => option.value === argument)
        ?? options.find(option => (option.name ?? '').toLowerCase() === argument.toLowerCase())
        ?? options.find(option => option.value.startsWith(argument))
        ?? null;
    }
    if (!choice) {
      await this._reply(message, `找不到权限预设：${argument}\n\n先发送 /permission 查看可选编号和名称。`);
      return;
    }
    if (!this.state.currentSessionId) {
      await this._reply(message, '当前没有选中对话。先用 /use 选择对话，或 /new 新建。');
      return;
    }
    const selection = await this._doSetPermission(choice.value);
    await this._reply(message, `✅ 当前会话权限：${selection.currentValue}`);
  }

  async _sendPlainPrompt(chatId, text, mode, explicit = false) {
    try {
      await this._doPrompt(text, mode);
      if (explicit) await this._trySendTo(chatId, `已接收（${mode === 'steer' ? 'steer' : '排队'}），正在发送给当前对话。`);
    } catch (error) {
      await this._trySendTo(chatId, `❌ ${errorMessage(error)}`);
    }
  }

  async _doSelectWorkspace(workspaceId) {
    const workspaces = this._listWorkspaces();
    const workspace = workspaces.find(item => item.id === workspaceId);
    if (!workspace) throw new Error('工作区不存在');
    this.state.currentWorkspaceId = workspace.id;
    const rows = await this._normalSessions();
    const inWorkspace = this._sessionsInWorkspace(rows, workspace.id);
    const existing = inWorkspace.find(row => row.sessionId === this.state.currentSessionId);
    if (!existing) this.state.currentSessionId = inWorkspace[0]?.sessionId ?? null;
    await this._saveState();
    this.watcherAbort?.abort();
    this.watcherAbort = null;
    this.watcherGeneration += 1;
    await this._abandonAllLiveTurns('已切换工作区。');
    this._refreshWatcher();
  }

  async _doSelectSession(sessionId) {
    const rows = await this._normalSessions();
    const row = rows.find(item => item.sessionId === sessionId);
    if (!row) throw new Error('对话不存在或已归档');
    this.state.currentSessionId = row.sessionId;
    if (row.workspaceId) this.state.currentWorkspaceId = row.workspaceId;
    await this._saveState();
    this.watcherAbort?.abort();
    this.watcherAbort = null;
    this.watcherGeneration += 1;
    await this._abandonAllLiveTurns('已切换对话。');
    this._refreshWatcher();
  }

  async _doCreateSession() {
    const workspaceId = this.state.currentWorkspaceId;
    if (!workspaceId) throw new Error('还没有选择工作区，请先用 /ws 选择或先在桌面端添加工作区');
    const created = await this.ctx.sessionController.create({ workspaceId });
    this.state.currentSessionId = String(created.sessionId);
    await this._saveState();
    this.watcherAbort?.abort();
    this.watcherAbort = null;
    this.watcherGeneration += 1;
    await this._abandonAllLiveTurns('已新建对话。');
    this._refreshWatcher();
    return created;
  }

  async _doPrompt(text, mode = 'queue') {
    const sessionId = this.state.currentSessionId;
    if (!sessionId) throw new Error('当前没有选中对话，请先用 /use 或 /new');
    const requestId = `feishu-${randomUUID()}`;
    const request = {
      requestId,
      sessionId,
      mode: mode === 'steer' ? 'steer' : 'queue',
      content: [{ type: 'text', text }],
      ...(localTimeZone() === undefined ? {} : { clientTimeZone: localTimeZone() }),
    };
    await this.ctx.sessionController.prompt(request, new AbortController().signal);
    return requestId;
  }

  async _doStop() {
    const sessionId = this.state.currentSessionId;
    if (!sessionId) throw new Error('当前没有选中对话');
    await this.ctx.sessionController.cancel({ sessionId });
  }

  async _doSetModel(provider, model, reasoning) {
    const sessionId = this.state.currentSessionId;
    if (!sessionId) throw new Error('当前没有选中对话');
    const current = await this._sessionDetails(sessionId, await this._normalSessions(), await this._getCatalog());
    const previous = current?.selection ?? null;
    const sameRoute = previous?.provider === provider && previous?.model === model;
    let effort;
    if (sameRoute) {
      if (typeof previous?.reasoningEffort === 'string') effort = previous.reasoningEffort;
    } else if (reasoning?.defaultEffort) {
      effort = reasoning.defaultEffort;
    }
    const request = {
      sessionId,
      provider,
      model,
      ...(effort === undefined ? {} : { reasoningEffort: effort }),
    };
    return this.ctx.sessionController.selectModel(request);
  }

  async _doSetReasoning(provider, model, effortId) {
    const sessionId = this.state.currentSessionId;
    if (!sessionId) throw new Error('当前没有选中对话');
    const request = {
      sessionId,
      provider,
      model,
      ...(effortId === undefined ? {} : { reasoningEffort: effortId }),
    };
    return this.ctx.sessionController.selectModel(request);
  }

  async _doSetPermission(preset) {
    const sessionId = this.state.currentSessionId;
    if (!sessionId) throw new Error('当前没有选中对话');
    let resolved;
    try {
      resolved = await this.ctx.sessionController.resolveAgent(sessionId);
    } catch (error) {
      throw new Error(`无法恢复当前对话：${errorMessage(error)}`);
    }
    if (resolved?.error) throw new Error(`无法恢复当前对话：${errorMessage(resolved.error)}`);
    const selection = this.ctx.permissionPresets.setPreset({ sessionId, preset });
    return selection;
  }

  async _doSetOptions(patch) {
    let disabledLocalSync = false;
    let enabledLocalSync = false;
    if (patch?.promptMode === 'queue' || patch?.promptMode === 'steer') this.state.promptMode = patch.promptMode;
    if (typeof patch?.showTools === 'boolean') this.state.showTools = patch.showTools;
    if (typeof patch?.showReasoning === 'boolean') this.state.showReasoning = patch.showReasoning;
    if (typeof patch?.syncLocal === 'boolean') {
      disabledLocalSync = patch.syncLocal === false && this.state.syncLocal !== false;
      enabledLocalSync = patch.syncLocal === true && this.state.syncLocal === false;
      this.state.syncLocal = patch.syncLocal;
    }
    await this._saveState();
    if (disabledLocalSync) await this._abandonLocalLiveTurns('已关闭本地对话同步。');
    if (enabledLocalSync) this._refreshWatcher();
  }

  // ── Feishu one-click app creation (OAuth device authorization) ────────────

  _cancelQrRegistration() {
    const session = this.qrSession;
    this.qrSession = null;
    if (session?.controller) {
      try {
        session.controller.abort();
      } catch {
        // The registration task observes the aborted signal.
      }
    }
  }

  _qrStatus() {
    const session = this.qrSession;
    if (!session) return null;
    if (session.status === 'success' && session.completedAt
      && Date.now() - session.completedAt > 60000) {
      if (this.qrSession === session) this.qrSession = null;
      return null;
    }
    return {
      status: session.status,
      active: session.status === 'starting' || session.status === 'waiting',
      image: session.status === 'waiting' && session.image ? session.image : null,
      expiresAt: session.expiresAt ?? null,
      error: session.error ?? null,
      warning: session.warning ?? null,
      completedAt: session.completedAt ?? null,
    };
  }

  _qrErrorMessage(error) {
    const code = error?.code;
    if (code === 'access_denied') return '你已取消飞书授权。';
    if (code === 'expired_token') return '二维码已过期，请重新生成。';
    if (code === 'abort') return '已取消扫码。';
    const description = error?.description ?? error?.message ?? errorMessage(error);
    return code && description ? `${code}: ${description}` : String(description);
  }

  _isTenantPolicyError(error) {
    if (Number(error?.code) === 21001) return true;
    const candidates = [
      error?.message,
      error?.msg,
      error?.description,
      error?.response?.data?.msg,
      error?.response?.data?.code,
    ];
    return candidates.some((value) => typeof value === 'string'
      && (/\b21001\b/.test(value) || /access denied due to platform policy/i.test(value)));
  }

  _policyRefusedMessage(appId) {
    const appLabel = appId ? `应用 ${appId} ` : '该应用';
    return [
      `飞书拒绝给${appLabel}发放访问凭证（错误码 21001，Access denied due to platform policy）。`,
      '当前飞书账号无法运行机器人：常见于用豆包账号登录的飞书，或受企业安全策略限制的账号。',
      '请改用手机号注册的个人版飞书或公司的飞书账号重新扫码；如果已经是个人版或公司账号，请在飞书开放平台检查应用状态并让管理员放行 API 访问。',
      appId ? '这个应用已创建但无法运行，可在飞书开放平台删除。' : '',
    ].filter(Boolean).join('');
  }

  async _probeTenantToken(appId, appSecret) {
    const response = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
      signal: this._signal(15000),
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      // Fall through to the HTTP error below.
    }
    if (!response.ok || payload?.code !== 0 || !payload?.tenant_access_token) {
      const error = new Error(payload?.msg || `tenant_access_token request failed (HTTP ${response.status})`);
      if (payload?.code !== undefined) error.code = payload.code;
      throw error;
    }
    return payload.tenant_access_token;
  }

  async _diagnoseSetupIssue() {
    const appId = this.appId;
    const appSecret = this.appSecret;
    if (!appId || !appSecret || this.disposed || this.state.setupIssue || this.state.enabled) return;
    try {
      await this._probeTenantToken(appId, appSecret);
    } catch (error) {
      if (!this._isTenantPolicyError(error)) return;
      if (this.disposed || this.appId !== appId || this.appSecret !== appSecret
        || this.state.setupIssue || this.state.enabled) return;
      this.state.setupIssue = {
        kind: 'policy',
        message: this._policyRefusedMessage(appId),
        appId,
        at: Date.now(),
      };
      await this._saveState();
      this._log('warn', `feishu-remote: stored app ${appId} cannot obtain a tenant token: ${errorMessage(error)}`);
    }
  }

  _registerApp(options) {
    return lark.registerApp(options);
  }

  _qrDataUrl(text) {
    return QRCode.toDataURL(text, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: { dark: '#000000ff', light: '#ffffffff' },
    });
  }

  async _configureQrApp(appId, appSecret) {
    const client = new lark.Client({
      appId,
      appSecret,
      loggerLevel: lark.LoggerLevel?.error,
    });
    const response = await client.application.v7.applicationConfig.patch({
      path: { app_id: appId },
      data: {
        event: {
          subscription_type: 'websocket',
          add_events: ['im.message.receive_v1'],
        },
      },
    });
    const code = response?.code;
    if (code !== undefined && code !== 0) {
      throw new Error(response?.msg || `飞书接口返回错误码 ${code}`);
    }
  }

  async _runQrRegistration(session) {
    const signal = session.controller.signal;
    let result;
    try {
      result = await this._registerApp({
        signal,
        source: 'bff-remote-whip',
        createOnly: true,
        appPreset: {
          name: '大肥鱼远程鞭打',
          desc: '通过飞书实时鞭打本地的大肥鱼，不让大肥鱼吃白饭',
        },
        addons: {
          scopes: {
            tenant: ['im:message:send_as_bot', 'im:message:p2p_msg:readonly'],
          },
          events: {
            items: { tenant: ['im.message.receive_v1'] },
          },
        },
        onQRCodeReady: (info) => {
          if (this.qrSession !== session || signal.aborted) return;
          session.status = 'waiting';
          session.expiresAt = Date.now() + Math.max(1, Number(info?.expireIn) || 600) * 1000;
          const url = String(info?.url ?? '');
          void this._qrDataUrl(url).then((image) => {
            if (this.qrSession === session && !signal.aborted) session.image = image;
          }).catch((error) => {
            if (this.qrSession !== session) return;
            session.status = 'error';
            session.error = `二维码生成失败：${errorMessage(error)}`;
            session.image = null;
            session.controller?.abort();
          });
        },
      });
    } catch (error) {
      if (this.qrSession !== session) return;
      if (signal.aborted) {
        if (session.status !== 'error') this.qrSession = null;
        return;
      }
      session.status = 'error';
      session.error = this._qrErrorMessage(error);
      session.image = null;
      session.expiresAt = null;
      session.controller = null;
      return;
    }
    if (this.qrSession !== session || signal.aborted) return;
    session.controller = null;
    await this._completeQrRegistration(session, result);
  }

  async _completeQrRegistration(session, result) {
    const appId = typeof result?.client_id === 'string' ? result.client_id.trim() : '';
    const appSecret = typeof result?.client_secret === 'string' ? result.client_secret.trim() : '';
    if (!appId || !appSecret) {
      session.status = 'error';
      session.error = '飞书没有返回应用凭据，请重新扫码。';
      return;
    }
    // Configure before replacing the saved app. If the platform refuses to
    // issue this app any token (21001), the app cannot run at all: do not
    // overwrite working credentials or bind its scanner as the owner.
    let configurationError = null;
    try {
      await this._configureQrApp(appId, appSecret);
    } catch (error) {
      if (this._isTenantPolicyError(error)) {
        const message = this._policyRefusedMessage(appId);
        session.status = 'error';
        session.error = message;
        session.warning = null;
        session.image = null;
        session.expiresAt = null;
        session.completedAt = null;
        session.controller = null;
        this.state.setupIssue = { kind: 'policy', message, appId, at: Date.now() };
        await this._saveState();
        this._log('warn', `feishu-remote: QR-created app ${appId} cannot obtain a tenant token: ${errorMessage(error)}`);
        return;
      }
      configurationError = error;
    }
    if (this.channel !== null) await this._stopBot();
    await this._saveCredentials(appId, appSecret);
    let warning = null;
    let issueKind = null;
    const openId = result?.user_info?.open_id;
    // A QR-created app is a new Feishu app, so every open_id / chat_id from
    // the previous app is invalid. Always reset the binding before recording
    // the scanner, otherwise a missing user_info would leave a stale owner.
    this.state.ownerOpenId = null;
    this.state.ownerChatId = null;
    this.bindInvitation = null;
    if (typeof openId === 'string' && openId.length > 0) {
      this.state.ownerOpenId = openId;
    } else {
      warning = '飞书没有返回扫码用户的 open_id，请在下方生成绑定码并发送 /bind <绑定码>。';
      issueKind = 'bind';
    }
    if (configurationError) {
      warning = [
        warning,
        `应用已创建并保存凭据，但未能自动开启事件长连接：${errorMessage(configurationError)}。请到飞书开发者后台为该应用开启「使用长连接接收事件」并订阅 im.message.receive_v1，确认私聊消息发送权限后再点击启用机器人。`,
      ].filter(Boolean).join('\n');
      if (!issueKind) issueKind = 'config';
    }
    this.state.enabled = configurationError === null;
    this.state.setupIssue = warning
      ? { kind: issueKind ?? 'config', message: warning, appId, at: Date.now() }
      : null;
    await this._saveState();
    session.status = 'success';
    session.warning = warning;
    session.error = null;
    session.image = null;
    session.expiresAt = null;
    session.completedAt = Date.now();
    this.bindFailureTimes = [];
    if (this.state.enabled) {
      this._applyChannelPolicy();
      void this._connectBot();
    }
  }

  // ── Owner-only Remote methods used by client.js ───────────────────────────

  _remoteOwnerOnly() {
    const invocation = this.ctx.invocation;
    // In-process calls (Feishu handlers, tests, direct Host code) carry no
    // invocation and are treated as the local owner. Wire calls carry a Peer
    // principal, which must be the owner.
    return invocation === undefined || invocation.peer?.principal?.kind === 'owner';
  }

  async status() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      return await this._buildStatusPayload();
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async startQrSetup() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      if (this.qrSession && (this.qrSession.status === 'starting' || this.qrSession.status === 'waiting')) {
        return { ok: true };
      }
      this._cancelQrRegistration();
      const controller = new AbortController();
      const session = {
        status: 'starting',
        image: null,
        expiresAt: null,
        error: null,
        warning: null,
        completedAt: null,
        controller,
      };
      this.qrSession = session;
      this.qrTask = this._runQrRegistration(session).catch((error) => {
        if (this.qrSession === session) {
          session.status = 'error';
          session.error = this._qrErrorMessage(error);
          session.controller = null;
        }
        this._log('warn', `feishu-remote: QR setup failed: ${errorMessage(error)}`);
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async cancelQrSetup() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    this._cancelQrRegistration();
    return { ok: true };
  }

  async saveCredentials(request) {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      const appId = String(request?.appId ?? '').trim();
      const appSecret = String(request?.appSecret ?? '').trim();
      if (!appId || !appSecret) throw new Error('App ID 和 App Secret 都不能为空');
      const previousAppId = this.appId;
      this._cancelQrRegistration();
      await this._saveCredentials(appId, appSecret);
      let stateChanged = false;
      if (previousAppId && previousAppId !== appId) {
        // open_id values are scoped to a single Feishu app. Switching to a
        // different app invalidates the previous owner binding and chat.
        this.state.ownerOpenId = null;
        this.state.ownerChatId = null;
        this.bindInvitation = null;
        this.bindFailureTimes = [];
        stateChanged = true;
      }
      if (this.state.setupIssue) {
        this.state.setupIssue = null;
        stateChanged = true;
      }
      if (stateChanged) await this._saveState();
      if (this.state.enabled) {
        if (this.channel !== null) await this._stopBot();
        void this._connectBot();
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async testConnection() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      if (!this.appId || !this.appSecret) throw new Error('请先保存 App ID 和 App Secret');
      if (this.botOnline && this.channel) {
        return { ok: true, message: `机器人已在线${this.botName || this.channel.botIdentity?.name ? `：${this.botName || this.channel.botIdentity?.name}` : ''}` };
      }
      try {
        await this._probeTenantToken(this.appId, this.appSecret);
      } catch (error) {
        if (this._isTenantPolicyError(error)) {
          const message = this._policyRefusedMessage(this.appId);
          this.state.setupIssue = { kind: 'policy', message, appId: this.appId, at: Date.now() };
          await this._saveState();
          return { ok: false, error: message };
        }
        return { ok: false, error: `无法获取飞书访问凭证：${errorMessage(error)}` };
      }
      const probe = this._createChannel();
      try {
        await probe.connect();
        const name = probe.botIdentity?.name;
        this.botName = name ?? this.botName;
        return { ok: true, message: `连接成功${name ? `：${name}` : ''}` };
      } finally {
        await this._disposeChannel(probe);
      }
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async setEnabled(request) {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      const enabled = request?.enabled === true;
      if (enabled && (!this.appId || !this.appSecret)) throw new Error('请先保存 App ID 和 App Secret');
      if (enabled) {
        try {
          await this._probeTenantToken(this.appId, this.appSecret);
        } catch (error) {
          if (this._isTenantPolicyError(error)) {
            const message = this._policyRefusedMessage(this.appId);
            this.state.enabled = false;
            this.state.setupIssue = { kind: 'policy', message, appId: this.appId, at: Date.now() };
            this.lastError = '飞书拒绝发放访问凭证（错误码 21001），机器人无法启用。';
            await this._saveState();
            this._log('warn', `feishu-remote: cannot enable app ${this.appId}: ${errorMessage(error)}`);
            return { ok: false, error: message };
          }
          throw new Error(`无法获取飞书访问凭证：${errorMessage(error)}`);
        }
      }
      this.state.enabled = enabled;
      await this._saveState();
      if (enabled) {
        if (this.channel === null) void this._connectBot();
        else if (this.botOnline) this._refreshWatcher();
        else {
          await this._stopBot();
          void this._connectBot();
        }
      } else {
        this.lastError = null;
        await this._stopBot();
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async clearCredentials() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      this._cancelQrRegistration();
      this.state.enabled = false;
      // open_id is scoped to one Feishu app. Dropping the credentials makes
      // the old owner binding meaningless, and keeping it would prevent the
      // next app (for example one created by scanning again) from binding.
      this.state.ownerOpenId = null;
      this.state.ownerChatId = null;
      this.state.setupIssue = null;
      this.bindInvitation = null;
      this.bindFailureTimes = [];
      await this._saveState();
      await this._stopBot();
      await this._deleteCredentials();
      this.botName = '';
      this.lastError = null;
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async beginBinding() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      if (!this.state.enabled || !this.channel || !this.botOnline) throw new Error('请先启用机器人并等待在线');
      if (this.state.ownerOpenId) throw new Error('已经绑定控制用户；如需更换，请先解除绑定');
      const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
      this.bindInvitation = { code, expiresAt: Date.now() + BIND_TTL_MS };
      return { ok: true, code, expiresAt: this.bindInvitation.expiresAt };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async cancelBinding() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    this.bindInvitation = null;
    return { ok: true };
  }

  async unbindOwner() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      this.state.ownerOpenId = null;
      this.state.ownerChatId = null;
      this.bindInvitation = null;
      await this._saveState();
      this._applyChannelPolicy();
      this._stopWatcher();
      await this._abandonAllLiveTurns('控制用户已解除绑定。');
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async selectWorkspace(request) {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      await this._doSelectWorkspace(String(request?.workspaceId ?? ''));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async selectSession(request) {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      await this._doSelectSession(String(request?.sessionId ?? ''));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async createSession() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      await this._doCreateSession();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async setModel(request) {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      const catalog = await this._getCatalog(true);
      const provider = String(request?.provider ?? '');
      const model = String(request?.model ?? '');
      if (!provider || !model) throw new Error('必须提供 provider 和 model');
      const info = this._modelFor(catalog, provider, model);
      if (!info) throw new Error('模型不在当前可用目录中');
      await this._doSetModel(provider, model, info.reasoning);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async setReasoning(request) {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      const catalog = await this._getCatalog(true);
      const current = await this._sessionDetails(this.state.currentSessionId, await this._normalSessions(), catalog);
      const selection = current?.selection;
      if (!selection) throw new Error('当前没有可用模型选择');
      const model = this._modelFor(catalog, selection.provider, selection.model);
      const effort = String(request?.effort ?? '').trim();
      let effortId;
      if (effort === '' || effort === 'default' || effort === 'auto') effortId = undefined;
      else effortId = model?.reasoning?.efforts?.find?.(item => item.id === effort)?.id;
      if (effort !== '' && effort !== 'default' && effort !== 'auto' && !effortId) throw new Error('该模型不支持这个思考强度');
      await this._doSetReasoning(selection.provider, selection.model, effortId);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async setPermission(request) {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      const preset = String(request?.preset ?? '');
      if (!preset) throw new Error('必须提供 preset');
      const selection = await this._doSetPermission(preset);
      return { ok: true, currentValue: selection.currentValue };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async setOptions(request) {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      await this._doSetOptions(request ?? {});
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }

  async stopSession() {
    if (!this._remoteOwnerOnly()) return { ok: false, error: '仅允许 DSH 本机 owner 调用' };
    try {
      await this._doStop();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  }
}

export default FeishuRemoteService;
