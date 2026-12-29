/**
 * Pure text helpers shared by the Feishu bridge. No DSH or Feishu services are
 * touched here, which keeps session-event projection and message formatting
 * easy to inspect and test.
 */

export function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
  }
  return parts.join('\n');
}

export function textOfMessage(message) {
  if (!message || typeof message !== 'object') return '';
  return textOfContent(message.content);
}

export function reasoningOfMessage(message) {
  if (!message || !Array.isArray(message.content)) return '';
  const parts = [];
  for (const block of message.content) {
    if (block && block.type === 'reasoning' && typeof block.text === 'string') parts.push(block.text);
  }
  return parts.join('\n');
}

export function shortId(id, length = 8) {
  const value = String(id ?? '');
  if (value.length <= length) return value;
  return value.slice(0, length);
}

export function maskIdentifier(id) {
  const value = String(id ?? '');
  if (value.length <= 10) return value ? `${value.slice(0, 2)}…${value.slice(-2)}` : '';
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export function clipLine(text, max = 160) {
  const cleaned = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, Math.max(0, max - 1))}…`;
}

export function tailPreview(text, max = 2600) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  return `…${value.slice(value.length - max)}`;
}

export function headPreview(text, max = 2600) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

export function errorMessage(error) {
  if (error === null || error === undefined) return '未知错误';
  if (typeof error === 'string') return error;
  if (typeof error.message === 'string' && error.message.length > 0) return error.message;
  if (typeof error.code === 'string') return error.code;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * Decode the compact assistant-stream records in a follow opening snapshot.
 * The live frames deliver ordinary StreamChunk objects, while durable records
 * can group text or reasoning chunks into `texts` arrays.
 */
export function decodeStreamRecords(records) {
  const textByIndex = new Map();
  const reasoningByIndex = new Map();
  const append = (bucket, index, value) => {
    const key = Number.isInteger(index) ? index : 0;
    bucket.set(key, (bucket.get(key) ?? '') + value);
  };
  if (!Array.isArray(records)) return { text: '', reasoning: '' };
  for (const record of records) {
    if (!record || typeof record !== 'object') continue;
    if (record.type === 'text-chunks' && Array.isArray(record.texts)) {
      append(textByIndex, record.index, record.texts.join(''));
    } else if (record.type === 'reasoning-chunks' && Array.isArray(record.texts)) {
      append(reasoningByIndex, record.index, record.texts.join(''));
    } else if (record.type === 'chunk') {
      const chunk = record.chunk;
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        append(textByIndex, chunk.index, chunk.text);
      }
      if (chunk?.type === 'reasoning-delta' && typeof chunk.text === 'string') {
        append(reasoningByIndex, chunk.index, chunk.text);
      }
    }
  }
  const join = bucket => [...bucket.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, value]) => value)
    .join('\n');
  return { text: join(textByIndex), reasoning: join(reasoningByIndex) };
}

export function turnEndText(reason) {
  const kind = reason?.kind;
  if (kind === 'completed') return { title: '✅ 已完成', detail: '' };
  if (kind === 'aborted') {
    const cause = reason?.reason?.kind;
    if (cause === 'user') return { title: '⏹ 已取消', detail: '用户停止了本轮运行。' };
    return { title: '⏹ 已取消', detail: '本轮运行被中止。' };
  }
  if (kind === 'blocked') return { title: '⛔ 已阻止', detail: '本轮被 DSH 策略阻止。' };
  if (kind === 'error') {
    const message = errorMessage(reason?.error?.message ?? reason?.error);
    return { title: '❌ 出错', detail: message };
  }
  if (kind === 'max-tokens') return { title: '⚠️ 达到输出上限', detail: '模型达到最大输出长度，回答可能不完整。' };
  if (kind === 'interrupted') return { title: '⚠️ 已中断', detail: '本轮运行被中断。' };
  if (kind === 'forked') return { title: '🔀 已分叉', detail: '本轮已结束并产生分叉。' };
  return { title: 'ℹ️ 已结束', detail: kind ? `结束原因：${kind}` : '本轮已结束。' };
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest === 0 ? `${minutes} 分钟` : `${minutes} 分 ${rest} 秒`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

export function helpText() {
  return [
    '可用命令：',
    '/ws — 查看工作区；/ws <编号或名称> 切换',
    '/sessions — 查看当前工作区的对话',
    '/use <编号或 ID 前缀> — 切换当前对话',
    '/new — 在当前工作区新建对话',
    '/status — 查看当前状态',
    '/model — 查看模型；/model <编号> 切换',
    '/reasoning — 查看思考强度；/reasoning <编号|档位|default> 设置',
    '/permission — 查看权限预设；/permission <编号|名称> 设置',
    '/stop — 停止当前轮次',
    '/sync [on|off] — 开启/关闭同步 PC 端发起的本地对话活动（默认开启）',
    '/queue <文字>、/steer <文字> — 指定投递方式',
    '/help — 显示本帮助',
    '',
    '直接发送普通文字，就会发送给当前选中的 DSH 对话。',
  ].join('\n');
}

export function pendingInputLabel(values) {
  if (!Array.isArray(values) || values.length === 0) return '';
  const labels = [];
  for (const value of values) {
    if (value === 'approval') labels.push('审批');
    else if (value === 'question') labels.push('追问');
    else labels.push('其他输入');
  }
  return [...new Set(labels)].join('、');
}
