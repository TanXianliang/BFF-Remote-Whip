import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { rm, mkdtemp } from 'node:fs/promises';
import FeishuRemoteService from '../index.js';

const tempDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-feishu-remote-test-'));

const workspaces = [
  {
    id: 'ws-1',
    title: 'Test workspace',
    defaultEnvironmentId: 'env-1',
    sessionIds: ['sess-1', 'sess-2'],
  },
];

const sessions = [
  { sessionId: 'sess-1', title: 'Existing conversation', workspaceId: 'ws-1', running: false, updatedAt: 10, blank: false },
  { sessionId: 'sess-2', title: 'New conversation', workspaceId: 'ws-1', running: false, updatedAt: 20, blank: false },
];

const catalog = {
  default: { provider: 'p', model: 'm1', reasoningEffort: 'max' },
  groups: [
    {
      id: 'p',
      name: 'Provider',
      models: [
        {
          id: 'm1',
          name: 'Model One',
          reasoning: {
            defaultEffort: 'max',
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'max', name: 'Max' },
            ],
          },
        },
        { id: 'm2', name: 'Model Two', reasoning: { defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }] } },
      ],
    },
  ],
  failures: [],
};

const calls = {
  prompt: [],
  selectModel: [],
  setPreset: [],
  create: [],
  follow: [],
};

const ctx = {
  reflect: { provide() {} },
  logger: { info() {}, warn() {}, error() {} },
  credentials: {
    async readRecord() { return undefined; },
    async modifyRecord(_key, mutate) { return mutate(undefined); },
    async deleteRecord() {},
  },
  workspaceRegistry: {
    archivedSessionIds: [],
    environments: {
      get(id) { return id === 'env-1' ? { resources: [{ path: 'C:\\workspace' }] } : undefined; },
      mainDirectory(id) { assert.equal(id, 'env-1'); return 'C:\\workspace'; },
    },
    list() { return workspaces; },
    resolveBySession(id) { return id === 'sess-1' || id === 'sess-2' ? workspaces[0] : undefined; },
  },
  sessionController: {
    async list() {
      return {
        items: sessions.map(item => ({
          ...item,
          projections: { values: { title: item.title } },
        })),
      };
    },
    async state({ sessionId }) {
      return { sessionId, running: false, active: false, queue: [], pendingInput: [] };
    },
    async projections({ sessionId }) {
      return {
        kind: 'sequenced',
        asOfSeq: 5,
        values: {
          title: sessionId === 'sess-2' ? 'New conversation' : 'Existing conversation',
          modelSelection: { next: { provider: 'p', model: 'm1', reasoningEffort: 'max' }, lastUsed: null },
          permissions: { currentValue: 'danger-full-access' },
        },
      };
    },
    async prompt(request) {
      calls.prompt.push(request);
      return { accepted: true };
    },
    async create(request) {
      calls.create.push(request);
      return { sessionId: 'sess-2' };
    },
    async cancel() { return { accepted: true }; },
    async selectModel(request) {
      calls.selectModel.push(request);
      return { selected: { provider: request.provider, model: request.model, ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}) } };
    },
    async resolveAgent(sessionId) { return { agent: { id: sessionId } }; },
    async *follow(request, signal) {
      calls.follow.push(request);
      yield {
        type: 'snapshot',
        header: { id: request.address.sessionId },
        cursor: 0,
        records: [],
        hasMore: false,
        projections: { asOfSeq: 0, values: {} },
        assistantStream: { revision: 0 },
      };
      yield { type: 'event', event: { type: 'turn/start', data: { turn: 2 } } };
      yield {
        type: 'assistant-stream',
        frame: { type: 'start', attemptId: 'attempt-2', revision: 1, startedAfterSeq: 0, turn: 2, step: 0 },
      };
      yield {
        type: 'assistant-stream',
        frame: {
          type: 'chunk', attemptId: 'attempt-2', revision: 1, index: 0, time: Date.now(),
          chunk: { type: 'text-delta', index: 0, text: 'watcher output' },
        },
      };
      yield {
        type: 'event',
        event: {
          type: 'assistant/message',
          data: { turn: 2, step: 0, message: { content: [{ type: 'text', text: 'watcher final' }] } },
        },
      };
      yield { type: 'event', event: { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } } };
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    },
  },
  modelController: {
    async catalog() { return catalog; },
  },
  permissionPresets: {
    catalog() {
      return {
        options: [
          { value: 'workspace-write', name: 'workspace-write' },
          { value: 'danger-full-access', name: 'danger-full-access' },
        ],
        defaultOptions: [],
        defaultPreset: 'workspace-write',
      };
    },
    setPreset(request) {
      calls.setPreset.push(request);
      return { currentValue: request.preset };
    },
  },
};

class FakeChannel {
  constructor() {
    this.sent = [];
    this.nextId = 0;
  }
  async send(target, input) {
    const id = `message-${++this.nextId}`;
    const message = input.card
      ? { id, target, kind: 'card', card: structuredClone(input.card) }
      : { id, target, kind: 'text', text: input.text };
    this.sent.push(message);
    return { messageId: id };
  }
  async editMessage(id, text) {
    const message = this.sent.find(item => item.id === id);
    if (!message) throw new Error(`unknown message ${id}`);
    if (message.kind === 'card') throw new Error(`cannot edit card as text ${id}`);
    message.text = text;
  }
  async updateCard(id, card) {
    const message = this.sent.find(item => item.id === id);
    if (!message) throw new Error(`unknown message ${id}`);
    if (message.kind !== 'card') throw new Error(`not a card message ${id}`);
    message.card = structuredClone(card);
  }
  updatePolicy(policy) {
    this.policy = policy;
  }
}

function cardText(card) {
  if (!card) return '';
  const title = card.header?.title?.content ?? '';
  const body = (card.elements ?? [])
    .map(element => element.content ?? '')
    .join('\n');
  return `${title}\n${body}`;
}

const service = new FeishuRemoteService(ctx);
service.statePath = path.join(tempDir, 'state.json');
service.state = {
  enabled: false,
  ownerOpenId: null,
  ownerChatId: null,
  currentWorkspaceId: null,
  currentSessionId: null,
  promptMode: 'queue',
  showTools: true,
  showReasoning: true,
  syncLocal: true,
};
const channel = new FakeChannel();
service.channel = channel;
service.botOnline = true;
service.botName = 'Test bot';
service.bindInvitation = { code: '12345678', expiresAt: Date.now() + 60_000 };

const ownerMessage = (text, extra = {}) => ({
  chatType: 'p2p',
  rawContentType: 'text',
  senderId: 'ou_owner',
  chatId: 'oc_chat',
  messageId: `incoming-${Math.random().toString(36).slice(2)}`,
  content: text,
  ...extra,
});

// Binding: only the one-time code admits the owner.
await service._processMessage(ownerMessage('/bind 00000000'));
assert.equal(service.state.ownerOpenId, null);
await service._processMessage(ownerMessage('/bind 12345678'));
assert.equal(service.state.ownerOpenId, 'ou_owner');
assert.equal(service.state.ownerChatId, 'oc_chat');
assert.equal(channel.policy.dmMode, 'allowlist');
assert.match(channel.sent.at(-1).text, /已绑定/);

// Workspace selection auto-selects the newest conversation in that workspace.
await service._doSelectWorkspace('ws-1');
assert.equal(service.state.currentSessionId, 'sess-2');

// Status lists model, effort, and permission from DSH projections.
const status = await service.status();
assert.equal(status.ok, true);
assert.equal(status.currentSession.modelLabel, 'Provider / Model One');
assert.equal(status.currentSession.effortLabel, 'Max');
assert.equal(status.currentSession.permission, 'danger-full-access');
assert.equal(status.sessions.length, 2);

// Plain text becomes a DSH prompt with a generated request id.
await service._processMessage(ownerMessage('请检查项目状态'));
assert.equal(calls.prompt.length, 1);
assert.equal(calls.prompt[0].sessionId, 'sess-2');
assert.equal(calls.prompt[0].mode, 'queue');
assert.match(calls.prompt[0].content[0].text, /请检查项目状态/);
assert.match(calls.prompt[0].requestId, /^feishu-/);

// A command reply works while the owner is bound.
await service._handleCommand(ownerMessage('/help'), '/help');
assert.match(channel.sent.at(-1).text, /\/permission/);
assert.match(channel.sent.at(-1).text, /\/sync/);

async function commandReply(command) {
  const before = channel.sent.length;
  await service._handleCommand(ownerMessage(command), command);
  assert.ok(channel.sent.length > before, `no reply for ${command}`);
  return channel.sent.at(-1).text;
}

assert.match(await commandReply('/ws'), /Test workspace/);
assert.match(await commandReply('/sessions'), /New conversation/);
assert.match(await commandReply('/status'), /danger-full-access/);
assert.match(await commandReply('/model'), /Model One/);
assert.match(await commandReply('/reasoning'), /Low/);
assert.match(await commandReply('/permission'), /workspace-write/);
await commandReply('/use 1');
await commandReply('/model 1');
await commandReply('/reasoning 1');
await commandReply('/permission 2');
await commandReply('/queue hello from smoke');
assert.equal(calls.prompt.at(-1).mode, 'queue');
await commandReply('/steer hello from smoke');
assert.equal(calls.prompt.at(-1).mode, 'steer');
await commandReply('/new');
assert.equal(calls.create.at(-1).workspaceId, 'ws-1');
assert.match(await commandReply('/stop'), /停止/);
assert.match(await commandReply('/bogus'), /未知命令/);
assert.match(await commandReply('/sync'), /已开启/);
assert.match(await commandReply('/sync off'), /已关闭/);
assert.equal(service.state.syncLocal, false);
assert.match(await commandReply('/sync on'), /已开启/);
assert.equal(service.state.syncLocal, true);
assert.equal((await service.status()).options.syncLocal, true);

// Model / effort / permission commands call the native setters.
await service._doSetModel('p', 'm2', catalog.groups[0].models[1].reasoning);
assert.equal(calls.selectModel.at(-1).reasoningEffort, 'high');
await service._doSetReasoning('p', 'm1', 'low');
assert.equal(calls.selectModel.at(-1).reasoningEffort, 'low');
await service._doSetPermission('workspace-write');
assert.equal(calls.setPreset.at(-1).preset, 'workspace-write');

// Live turn: a compact progress card carries model, effort, permission and
// steps; after completion the conclusion is sent as a separate message.
const before = channel.sent.length;
const generation = service.watcherGeneration;
await service._onSessionEvent('sess-2', { type: 'turn/start', data: { turn: 1 } }, generation);
assert.equal(channel.sent.length, before + 1);
const liveId = channel.sent.at(-1).id;
assert.equal(channel.sent.at(-1).kind, 'card');
const liveIntro = cardText(channel.sent.at(-1).card);
assert.match(liveIntro, /Test bot 正在执行/);
assert.match(liveIntro, /工作区：Test workspace/);
assert.match(liveIntro, /对话：New conversation/);
assert.match(liveIntro, /模型：Model One/);
assert.match(liveIntro, /思考强度：Max/);
assert.match(liveIntro, /权限：danger-full-access/);
assert.match(liveIntro, /… 正在分析任务/);
assert.match(liveIntro, /最终结果完成后单独发送/);
await service._onSessionEvent('sess-2', {
  type: 'user/message', data: { content: [{ type: 'text', text: '隐藏上下文' }], source: { kind: 'runner' } },
}, generation);
await service._onSessionEvent('sess-2', {
  type: 'user/message', data: { content: [{ type: 'text', text: '真实用户输入' }], source: { kind: 'user' } },
}, generation);
service._onAssistantStream({
  type: 'start', attemptId: 'attempt-1', revision: 1, startedAfterSeq: 0, turn: 1, step: 0,
}, generation);
service._onAssistantStream({
  type: 'chunk', attemptId: 'attempt-1', revision: 1, index: 0, time: Date.now(),
  chunk: { type: 'text-delta', index: 0, text: '临时输出' },
}, generation);
await service._onSessionEvent('sess-2', {
  type: 'tool/call', data: { turn: 1, step: 0, callId: 'call-1', name: 'bash', arguments: '{"cmd":"git status"}' },
}, generation);
await service._onSessionEvent('sess-2', {
  type: 'tool/result', data: { turn: 1, step: 0, message: { content: [{ type: 'text', text: 'clean' }], source: { callId: 'call-1' } } },
}, generation);
await service._onSessionEvent('sess-2', {
  type: 'assistant/message', data: { turn: 1, step: 0, message: { content: [{ type: 'text', text: '最终回答' }] } },
}, generation);
await service._onSessionEvent('sess-2', { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }, generation);
const finalCardMessage = channel.sent.find(item => item.id === liveId);
assert.equal(finalCardMessage.kind, 'card');
const finalCard = cardText(finalCardMessage.card);
assert.match(finalCard, /Test bot 任务已完成/);
assert.match(finalCard, /最终结果见下一条消息/);
assert.match(finalCard, /工作区：Test workspace/);
assert.match(finalCard, /对话：New conversation/);
assert.match(finalCard, /模型：Model One/);
assert.match(finalCard, /思考强度：Max/);
assert.match(finalCard, /权限：danger-full-access/);
assert.match(finalCard, /✓ 执行工具（1 个）/);
assert.match(finalCard, /✓ 整理结论/);
assert.match(finalCard, /工具：bash/);
assert.match(finalCard, /PC 输入：真实用户输入/);
assert.doesNotMatch(finalCard, /最终回答|临时输出|隐藏上下文/);
const firstConclusion = channel.sent.at(-1);
assert.equal(firstConclusion.kind, 'text');
assert.equal(firstConclusion.text, '最终回答');

// A failed assistant attempt is removed before retry; its text never becomes final.
const beforeRetry = channel.sent.length;
await service._onSessionEvent('sess-2', { type: 'turn/start', data: { turn: 2 } }, generation);
assert.equal(channel.sent.length, beforeRetry + 1);
const retryId = channel.sent.at(-1).id;
service._onAssistantStream({
  type: 'start', attemptId: 'attempt-bad', revision: 1, startedAfterSeq: 0, turn: 2, step: 0,
}, generation);
service._onAssistantStream({
  type: 'chunk', attemptId: 'attempt-bad', revision: 1, index: 0, time: Date.now(),
  chunk: { type: 'text-delta', index: 0, text: '失败前缀' },
}, generation);
service._onAssistantStream({
  type: 'end', attemptId: 'attempt-bad', revision: 1, index: 1,
  outcome: { kind: 'committed', eventType: 'assistant/attempt', seq: 1 },
}, generation);
await service._onSessionEvent('sess-2', {
  type: 'assistant/attempt', data: { turn: 2, step: 0 },
}, generation);
service._onAssistantStream({
  type: 'start', attemptId: 'attempt-good', revision: 2, startedAfterSeq: 0, turn: 2, step: 0,
}, generation);
service._onAssistantStream({
  type: 'chunk', attemptId: 'attempt-good', revision: 2, index: 0, time: Date.now(),
  chunk: { type: 'text-delta', index: 0, text: '重试输出' },
}, generation);
await service._onSessionEvent('sess-2', {
  type: 'assistant/message', data: { turn: 2, step: 0, message: { content: [{ type: 'text', text: '重试后回答' }] } },
}, generation);
await service._onSessionEvent('sess-2', { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } }, generation);
const retryCardMessage = channel.sent.find(item => item.id === retryId);
const retryCard = cardText(retryCardMessage.card);
assert.match(retryCard, /Test bot 任务已完成/);
assert.doesNotMatch(retryCard, /重试后回答|失败前缀|重试输出/);
const retryConclusion = channel.sent.at(-1);
assert.equal(retryConclusion.kind, 'text');
assert.equal(retryConclusion.text, '重试后回答');

// Switching workspace/conversation persists the bound state.
await service._doSelectSession('sess-1');
assert.equal(service.state.currentSessionId, 'sess-1');
const saved = JSON.parse(await import('node:fs/promises').then(fs => fs.readFile(service.statePath, 'utf8')));
assert.equal(saved.currentSessionId, 'sess-1');

// The real Feishu SDK can construct its long-connection client with our options.
service.appId = 'cli_smoke_test';
service.appSecret = 'smoke-secret';
const realChannel = service._createChannel();
assert.equal(typeof realChannel.connect, 'function');
assert.equal(typeof realChannel.send, 'function');
assert.equal(typeof realChannel.editMessage, 'function');
assert.equal(typeof realChannel.updateCard, 'function');
service._applyChannelPolicy(realChannel);
assert.equal(realChannel.getPolicy().dmMode, 'allowlist');

// The full watcher wiring consumes follow frames and finalizes a Feishu card.
service.state.enabled = true;
service.state.ownerOpenId = 'ou_owner';
service.state.ownerChatId = 'oc_chat';
const watchedBefore = channel.sent.length;
const watcherAbort = new AbortController();
service.watcherAbort = watcherAbort;
const watcherGeneration = ++service.watcherGeneration;
const watcher = service._runWatcher('sess-2', watcherGeneration, watcherAbort.signal);
await new Promise(resolve => setTimeout(resolve, 200));
assert.ok(calls.follow.length > 0);
assert.equal(calls.follow.at(-1).maxMessages, 500);
assert.deepEqual(calls.follow.at(-1).turnWindow, { minMessages: 50, minTurns: 2 });
const watchedMessages = channel.sent.slice(watchedBefore);
const watchedCardMessage = watchedMessages.find(item => item.kind === 'card');
assert.ok(watchedCardMessage, 'watcher should send a progress card');
assert.match(cardText(watchedCardMessage.card), /Test bot 任务已完成/);
const watchedConclusion = watchedMessages.find(item => item.kind === 'text' && /watcher final/.test(item.text || ''));
assert.ok(watchedConclusion, 'watcher should send the final conclusion');
service._stopWatcher();
service.state.enabled = false;
await watcher;

// If the interactive card is rejected, a plain-text progress message is used
// and the final conclusion is still delivered as a separate message.
const fallbackChannel = new FakeChannel();
const rawFallbackSend = fallbackChannel.send.bind(fallbackChannel);
fallbackChannel.send = async (target, input) => {
  if (input.card) throw new Error('card not supported');
  return rawFallbackSend(target, input);
};
const fallbackService = new FeishuRemoteService(ctx);
fallbackService.statePath = path.join(tempDir, 'fallback-state.json');
fallbackService.channel = fallbackChannel;
fallbackService.botOnline = true;
fallbackService.botName = 'Test bot';
fallbackService.state.enabled = true;
fallbackService.state.ownerOpenId = 'ou_owner';
fallbackService.state.ownerChatId = 'oc_chat';
const fallbackGeneration = fallbackService.watcherGeneration;
await fallbackService._onSessionEvent('sess-2', { type: 'turn/start', data: { turn: 1 } }, fallbackGeneration);
assert.equal(fallbackChannel.sent.length, 1);
assert.equal(fallbackChannel.sent[0].kind, 'text');
assert.match(fallbackChannel.sent[0].text, /Test bot 正在执行/);
assert.match(fallbackChannel.sent[0].text, /模型：Model One/);
assert.match(fallbackChannel.sent[0].text, /… 正在分析任务/);
await fallbackService._onSessionEvent('sess-2', {
  type: 'assistant/message',
  data: { turn: 1, step: 0, message: { content: [{ type: 'text', text: '回退模式结论' }] } },
}, fallbackGeneration);
await fallbackService._onSessionEvent('sess-2', {
  type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } },
}, fallbackGeneration);
assert.equal(fallbackChannel.sent.length, 2);
assert.equal(fallbackChannel.sent[0].kind, 'text');
assert.match(fallbackChannel.sent[0].text, /Test bot 任务已完成/);
assert.match(fallbackChannel.sent[0].text, /最终结果见下一条消息/);
assert.doesNotMatch(fallbackChannel.sent[0].text, /回退模式结论/);
assert.equal(fallbackChannel.sent[1].kind, 'text');
assert.equal(fallbackChannel.sent[1].text, '回退模式结论');

// Local sync is on by default but can be switched off. With it off, PC turns
// are silent while Feishu-originated prompts still receive cards and answers.
// While it is on, a local turn shows the PC prompt and any queued PC inputs,
// and turning it off abandons an in-flight local card without a conclusion.
const syncChannel = new FakeChannel();
const syncService = new FeishuRemoteService(ctx);
syncService.statePath = path.join(tempDir, 'sync-state.json');
syncService.channel = syncChannel;
syncService.botOnline = true;
syncService.botName = 'Test bot';
syncService.state.enabled = true;
syncService.state.ownerOpenId = 'ou_owner';
syncService.state.ownerChatId = 'oc_chat';
syncService.state.syncLocal = false;
const syncGeneration = syncService.watcherGeneration;

await syncService._onSessionEvent('sess-2', { type: 'turn/start', data: { turn: 1 } }, syncGeneration);
await syncService._onSessionEvent('sess-2', {
  type: 'user/message',
  data: { source: { kind: 'user', rpcId: 'pc-uuid-1' }, content: [{ type: 'text', text: 'PC 端消息' }] },
}, syncGeneration);
await syncService._onSessionEvent('sess-2', {
  type: 'assistant/message', data: { turn: 1, step: 0, message: { content: [{ type: 'text', text: 'PC 端回答' }] } },
}, syncGeneration);
await syncService._onSessionEvent('sess-2', { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }, syncGeneration);
assert.equal(syncChannel.sent.length, 0, 'local PC turns must be silent while syncLocal is off');

await syncService._onSessionEvent('sess-2', { type: 'turn/start', data: { turn: 2 } }, syncGeneration);
assert.equal(syncChannel.sent.length, 0);
await syncService._onSessionEvent('sess-2', {
  type: 'user/message',
  data: { source: { kind: 'user', rpcId: 'feishu-uuid-2' }, content: [{ type: 'text', text: '来自飞书的消息' }] },
}, syncGeneration);
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(syncChannel.sent.length, 1);
assert.equal(syncChannel.sent[0].kind, 'card');
assert.match(cardText(syncChannel.sent[0].card), /Test bot 正在执行/);
assert.match(cardText(syncChannel.sent[0].card), /工作区：Test workspace/);
assert.match(cardText(syncChannel.sent[0].card), /对话：New conversation/);
assert.doesNotMatch(cardText(syncChannel.sent[0].card), /来自飞书的消息|PC 输入/);
await syncService._onSessionEvent('sess-2', {
  type: 'assistant/message', data: { turn: 2, step: 0, message: { content: [{ type: 'text', text: '飞书回答' }] } },
}, syncGeneration);
await syncService._onSessionEvent('sess-2', { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } }, syncGeneration);
assert.equal(syncChannel.sent.length, 2);
assert.match(cardText(syncChannel.sent[0].card), /Test bot 任务已完成/);
assert.equal(syncChannel.sent[1].kind, 'text');
assert.equal(syncChannel.sent[1].text, '飞书回答');

syncService.state.syncLocal = true;
await syncService._onSessionEvent('sess-2', { type: 'turn/start', data: { turn: 3 } }, syncGeneration);
assert.equal(syncChannel.sent.length, 3);
const localCardId = syncChannel.sent.at(-1).id;
await syncService._onSessionEvent('sess-2', {
  type: 'user/message',
  data: { source: { kind: 'user', rpcId: 'pc-uuid-3' }, content: [{ type: 'text', text: 'PC 新任务' }] },
}, syncGeneration);
await syncService._onSessionEvent('sess-2', {
  type: 'agent/inbox/spliced',
  data: {
    target: 'next-turn', start: 0,
    inserted: [{
      source: { kind: 'user', rpcId: 'pc-uuid-4' },
      content: [{ type: 'text', text: 'PC 排队任务' }],
    }],
  },
}, syncGeneration);
await syncService._onSessionEvent('sess-2', {
  type: 'agent/inbox/spliced',
  data: {
    target: 'next-turn', start: 0,
    inserted: [{
      source: { kind: 'user', rpcId: 'feishu-queued-4' },
      content: [{ type: 'text', text: '来自飞书的排队消息' }],
    }],
  },
}, syncGeneration);
await new Promise(resolve => setTimeout(resolve, 1300));
const localCard = () => cardText(syncChannel.sent.find(item => item.id === localCardId).card);
assert.match(localCard(), /PC 输入：PC 新任务/);
assert.match(localCard(), /PC 排队消息：PC 排队任务/);
assert.doesNotMatch(localCard(), /来自飞书的排队消息/);

await syncService._doSetOptions({ syncLocal: false });
assert.equal(syncService.state.syncLocal, false);
assert.match(localCard(), /Test bot 任务已中止/);
assert.match(localCard(), /已关闭本地对话同步/);
const afterDisableCount = syncChannel.sent.length;
await syncService._onSessionEvent('sess-2', {
  type: 'assistant/message', data: { turn: 3, step: 0, message: { content: [{ type: 'text', text: '不应发送的本地结论' }] } },
}, syncGeneration);
await syncService._onSessionEvent('sess-2', { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } }, syncGeneration);
assert.equal(syncChannel.sent.length, afterDisableCount);
assert.doesNotMatch(localCard(), /任务已完成|不应发送的本地结论/);

// Wire calls from a non-owner principal are refused by the plugin guard.
ctx.invocation = { peer: { principal: { kind: 'guest' } } };
const denied = await service.status();
assert.equal(denied.ok, false);
delete ctx.invocation;

// QR setup: the official device-authorization flow yields a scannable image,
// and a successful scan stores the app, binds the scanner, and connects.
const rawQrImage = await service._qrDataUrl('https://accounts.feishu.cn/?code=smoke');
assert.match(rawQrImage, /^data:image\/png;base64,/);
assert.ok(rawQrImage.length > 1000);

const qrService = new FeishuRemoteService(ctx);
qrService.statePath = path.join(tempDir, 'qr-state.json');
let releaseQrRegistration;
let qrOptions;
const qrConfigureCalls = [];
let qrConnectCalls = 0;
qrService._qrDataUrl = async () => 'data:image/png;base64,qr-smoke';
qrService._registerApp = async (options) => {
  qrOptions = options;
  options.onQRCodeReady({ url: 'https://accounts.feishu.cn/?code=qr-smoke', expireIn: 300 });
  await new Promise(resolve => { releaseQrRegistration = resolve; });
  return {
    client_id: 'cli_qr_smoke',
    client_secret: 'qr-secret-smoke',
    user_info: { open_id: 'ou_qr_owner' },
  };
};
qrService._configureQrApp = async (appId, appSecret) => {
  qrConfigureCalls.push({ appId, appSecret });
};
qrService._connectBot = async () => { qrConnectCalls += 1; };

assert.equal((await qrService.startQrSetup()).ok, true);
await new Promise(resolve => setTimeout(resolve, 20));
const qrWaiting = await qrService.status();
assert.equal(qrWaiting.qr.status, 'waiting');
assert.equal(qrWaiting.qr.active, true);
assert.equal(qrWaiting.qr.image, 'data:image/png;base64,qr-smoke');
assert.ok(qrWaiting.qr.expiresAt > Date.now());
assert.equal(qrOptions.createOnly, true);
assert.equal(qrOptions.source, 'bff-remote-whip');
assert.equal(qrOptions.appPreset.name, '大肥鱼远程鞭打');
assert.deepEqual(qrOptions.addons.scopes.tenant, ['im:message:send_as_bot', 'im:message:p2p_msg:readonly']);
assert.deepEqual(qrOptions.addons.events.items.tenant, ['im.message.receive_v1']);

releaseQrRegistration();
await qrService.qrTask;
const qrDone = await qrService.status();
assert.equal(qrDone.qr.status, 'success');
assert.equal(qrDone.qr.active, false);
assert.equal(qrDone.qr.image, null);
assert.equal(qrDone.qr.warning, null);
assert.equal(qrDone.bot.configured, true);
assert.equal(qrDone.bot.enabled, true);
assert.equal(qrDone.bot.ownerBound, true);
assert.equal(qrDone.setupIssue, null);
assert.equal(qrService.appId, 'cli_qr_smoke');
assert.equal(qrService.appSecret, 'qr-secret-smoke');
assert.equal(qrService.state.ownerOpenId, 'ou_qr_owner');
assert.equal(qrService.state.ownerChatId, null);
assert.deepEqual(qrConfigureCalls, [{ appId: 'cli_qr_smoke', appSecret: 'qr-secret-smoke' }]);
assert.equal(qrConnectCalls, 1);

// Clearing the local app credentials must drop the app-scoped owner binding.
await qrService.clearCredentials();
assert.equal(qrService.appId, '');
assert.equal(qrService.state.ownerOpenId, null);
assert.equal(qrService.state.ownerChatId, null);
assert.equal(qrService.state.enabled, false);
assert.equal(qrService.state.setupIssue, null);

// If Feishu refuses automatic subscription configuration, the credentials and
// scanner binding stay saved, but the bot remains disabled with a warning.
const qrWarnService = new FeishuRemoteService(ctx);
qrWarnService.statePath = path.join(tempDir, 'qr-warn-state.json');
let qrWarnConnectCalls = 0;
qrWarnService._qrDataUrl = async () => 'data:image/png;base64,qr-warn';
qrWarnService._registerApp = async (options) => {
  options.onQRCodeReady({ url: 'https://accounts.feishu.cn/?code=qr-warn', expireIn: 300 });
  return {
    client_id: 'cli_qr_warn',
    client_secret: 'qr-warn-secret',
    user_info: { open_id: 'ou_qr_warn' },
  };
};
qrWarnService._configureQrApp = async () => { throw new Error('subscription patch denied'); };
qrWarnService._connectBot = async () => { qrWarnConnectCalls += 1; };
assert.equal((await qrWarnService.startQrSetup()).ok, true);
await qrWarnService.qrTask;
const qrWarnStatus = await qrWarnService.status();
assert.equal(qrWarnStatus.qr.status, 'success');
assert.match(qrWarnStatus.qr.warning, /未能自动开启事件长连接/);
assert.match(qrWarnStatus.qr.warning, /subscription patch denied/);
assert.equal(qrWarnStatus.bot.configured, true);
assert.equal(qrWarnStatus.bot.enabled, false);
assert.equal(qrWarnStatus.bot.ownerBound, true);
assert.equal(qrWarnStatus.setupIssue.kind, 'config');
assert.match(qrWarnStatus.setupIssue.message, /未能自动开启事件长连接/);
assert.equal(qrWarnStatus.setupIssue.appId, 'cli_qr_warn');
assert.equal(qrWarnService.state.ownerOpenId, 'ou_qr_warn');
assert.equal(qrWarnService.state.enabled, false);
assert.equal(qrWarnConnectCalls, 0);

// Feishu policy refusal (21001): the app can be created but cannot obtain
// credentials. Do not replace a working app, save unusable credentials, or
// bind the scanner; keep the reason visible for a re-scan with another account.
const qrPolicyService = new FeishuRemoteService(ctx);
qrPolicyService.statePath = path.join(tempDir, 'qr-policy-state.json');
let qrPolicyConnectCalls = 0;
const policyError = () => Object.assign(
  new Error('failed to get tenant_access_token, code: 21001, msg: Access denied due to platform policy. If you have questions, contact customer support for help.'),
  { code: 21001 },
);
qrPolicyService._qrDataUrl = async () => 'data:image/png;base64,qr-policy';
qrPolicyService._registerApp = async (options) => {
  options.onQRCodeReady({ url: 'https://accounts.feishu.cn/?code=qr-policy', expireIn: 300 });
  return {
    client_id: 'cli_qr_policy',
    client_secret: 'qr-policy-secret',
    user_info: { open_id: 'ou_qr_policy' },
  };
};
qrPolicyService._configureQrApp = async () => { throw policyError(); };
qrPolicyService._connectBot = async () => { qrPolicyConnectCalls += 1; };
assert.equal((await qrPolicyService.startQrSetup()).ok, true);
await qrPolicyService.qrTask;
const qrPolicyStatus = await qrPolicyService.status();
assert.equal(qrPolicyStatus.qr.status, 'error');
assert.match(qrPolicyStatus.qr.error, /21001/);
assert.match(qrPolicyStatus.qr.error, /豆包/);
assert.equal(qrPolicyStatus.setupIssue.kind, 'policy');
assert.match(qrPolicyStatus.setupIssue.message, /21001/);
assert.equal(qrPolicyStatus.setupIssue.appId, 'cli_qr_policy');
assert.equal(qrPolicyStatus.bot.configured, false);
assert.equal(qrPolicyStatus.bot.enabled, false);
assert.equal(qrPolicyStatus.bot.ownerBound, false);
assert.equal(qrPolicyService.appId, '');
assert.equal(qrPolicyService.appSecret, '');
assert.equal(qrPolicyService.state.ownerOpenId, null);
assert.equal(qrPolicyService.state.enabled, false);
assert.equal(qrPolicyConnectCalls, 0);

// A later scan with a working account replaces the policy issue and connects.
qrPolicyService._configureQrApp = async () => {};
qrPolicyService._registerApp = async (options) => {
  options.onQRCodeReady({ url: 'https://accounts.feishu.cn/?code=qr-policy-retry', expireIn: 300 });
  return {
    client_id: 'cli_qr_policy_retry',
    client_secret: 'qr-policy-retry-secret',
    user_info: { open_id: 'ou_qr_policy_retry' },
  };
};
assert.equal((await qrPolicyService.startQrSetup()).ok, true);
await qrPolicyService.qrTask;
const qrPolicyRetry = await qrPolicyService.status();
assert.equal(qrPolicyRetry.qr.status, 'success');
assert.equal(qrPolicyRetry.setupIssue, null);
assert.equal(qrPolicyRetry.bot.configured, true);
assert.equal(qrPolicyRetry.bot.enabled, true);
assert.equal(qrPolicyRetry.bot.ownerBound, true);
assert.equal(qrPolicyService.appId, 'cli_qr_policy_retry');
assert.equal(qrPolicyService.state.ownerOpenId, 'ou_qr_policy_retry');
assert.equal(qrPolicyConnectCalls, 1);

// Existing stored credentials are diagnosed once so the cause survives a
// plugin reload or reopening the settings panel.
const diagService = new FeishuRemoteService(ctx);
diagService.statePath = path.join(tempDir, 'diag-state.json');
diagService.appId = 'cli_diag_policy';
diagService.appSecret = 'diag-secret';
diagService._probeTenantToken = async () => { throw policyError(); };
await diagService._diagnoseSetupIssue();
assert.equal(diagService.state.setupIssue.kind, 'policy');
assert.equal(diagService.state.setupIssue.appId, 'cli_diag_policy');
const diagPersisted = JSON.parse(await import('node:fs/promises').then(fs => fs.readFile(diagService.statePath, 'utf8')));
assert.equal(diagPersisted.setupIssue.kind, 'policy');

// Enabling a policy-blocked app does not spin in reconnect; it reports 21001.
const enablePolicyService = new FeishuRemoteService(ctx);
enablePolicyService.statePath = path.join(tempDir, 'enable-policy-state.json');
enablePolicyService.appId = 'cli_enable_policy';
enablePolicyService.appSecret = 'enable-policy-secret';
enablePolicyService._probeTenantToken = async () => { throw policyError(); };
const enablePolicyResult = await enablePolicyService.setEnabled({ enabled: true });
assert.equal(enablePolicyResult.ok, false);
assert.match(enablePolicyResult.error, /21001/);
assert.equal(enablePolicyService.state.enabled, false);
assert.equal(enablePolicyService.state.setupIssue.kind, 'policy');

// Manual credential replacement clears the warning and unbinds only when the
// App ID actually changes.
await diagService.saveCredentials({ appId: 'cli_manual_new', appSecret: 'manual-secret' });
assert.equal(diagService.state.setupIssue, null);
assert.equal(diagService.appId, 'cli_manual_new');
diagService.state.ownerOpenId = 'ou_old_app_owner';
await diagService.saveCredentials({ appId: 'cli_manual_new', appSecret: 'manual-secret-2' });
assert.equal(diagService.state.ownerOpenId, 'ou_old_app_owner');
await diagService.saveCredentials({ appId: 'cli_manual_other', appSecret: 'manual-secret-3' });
assert.equal(diagService.state.ownerOpenId, null);
assert.equal(diagService.state.ownerChatId, null);

// Cancelling aborts the SDK polling and clears the pending QR session.
const qrCancelService = new FeishuRemoteService(ctx);
qrCancelService.statePath = path.join(tempDir, 'qr-cancel-state.json');
qrCancelService._qrDataUrl = async () => 'data:image/png;base64,qr-cancel';
qrCancelService._registerApp = async (options) => {
  options.onQRCodeReady({ url: 'https://accounts.feishu.cn/?code=qr-cancel', expireIn: 300 });
  return new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      reject(Object.assign(new Error('aborted'), { code: 'abort' }));
    }, { once: true });
  });
};
assert.equal((await qrCancelService.startQrSetup()).ok, true);
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal((await qrCancelService.status()).qr.status, 'waiting');
assert.equal((await qrCancelService.cancelQrSetup()).ok, true);
await qrCancelService.qrTask;
assert.equal((await qrCancelService.status()).qr, null);
assert.equal(qrCancelService.state.ownerOpenId, null);
assert.equal(qrCancelService.appId, '');

await rm(tempDir, { recursive: true, force: true });
console.log('smoke OK');
