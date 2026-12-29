window.__ModuleLoader__.load({
  id: '@local/dsh-feishu-remote',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;

    const STYLE = `
.fr-root {
  box-sizing: border-box;
  max-width: 920px;
  margin: 0 auto;
  padding: 4px 0 40px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.55;
}
.fr-root *, .fr-root *::before, .fr-root *::after { box-sizing: border-box; }
.fr-head { margin-bottom: 18px; }
.fr-title { margin: 0 0 4px; font-size: 20px; line-height: 1.3; font-weight: 600; }
.fr-subtitle { margin: 0; color: var(--dsw-alias-label-secondary); }
.fr-tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  margin-bottom: 18px;
}
.fr-tab {
  appearance: none;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  padding: 8px 12px;
  margin-bottom: -1px;
  font: inherit;
  cursor: pointer;
}
.fr-tab:hover { color: var(--dsw-alias-label-primary); }
.fr-tab[aria-selected="true"] {
  color: var(--dsw-alias-label-primary);
  border-bottom-color: var(--dsw-alias-brand-primary);
  font-weight: 600;
}
.fr-card {
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 14px;
}
.fr-card-title { margin: 0 0 12px; font-size: 14px; line-height: 1.4; font-weight: 600; }
.fr-between { display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap; }
.fr-row { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
.fr-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fr-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.fr-button {
  appearance: none;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  padding: 5px 11px;
  min-height: 30px;
  font: inherit;
  cursor: pointer;
}
.fr-button:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.fr-button:disabled { opacity: 0.48; cursor: default; }
.fr-button-primary {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
  font-weight: 600;
}
.fr-button-danger { color: var(--dsw-alias-state-error-primary); }
.fr-button:focus-visible, .fr-tab:focus-visible, .fr-input:focus, .fr-select:focus, .fr-check input:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.fr-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 22px; }
.fr-status-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px 20px; }
.fr-triple-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px 16px; }
.fr-field { display: grid; gap: 4px; min-width: 0; }
.fr-field-label { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.fr-input, .fr-select {
  display: block;
  width: 100%;
  min-height: 32px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 7px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  padding: 5px 8px;
  font: inherit;
}
.fr-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 0.72; }
.fr-form-row { margin-bottom: 12px; }
.fr-hint { margin: 8px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.55; }
.fr-muted { color: var(--dsw-alias-label-secondary); }
.fr-info-label { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.fr-info-value { margin-top: 2px; word-break: break-word; }
.fr-code-value {
  display: inline-block;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  border-radius: 6px;
  padding: 3px 7px;
  word-break: break-all;
}
.fr-bind-code {
  margin: 8px 0 2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 26px;
  line-height: 1.25;
  font-weight: 600;
  letter-spacing: 4px;
}
.fr-qr-wrap { display: flex; justify-content: center; padding: 10px 0 6px; }
.fr-qr {
  display: block;
  width: min(240px, 100%);
  height: auto;
  aspect-ratio: 1;
  padding: 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: #fff;
}
.fr-qr-pending {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 240px;
  max-width: 100%;
  aspect-ratio: 1;
  margin: 10px auto 6px;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 12px;
  color: var(--dsw-alias-label-secondary);
}
.fr-banner {
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2);
  padding: 8px 11px;
  margin-bottom: 14px;
  color: var(--dsw-alias-label-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}
.fr-banner.fr-error { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.fr-banner.fr-success { color: var(--dsw-alias-state-success-primary); }
.fr-banner.fr-warning { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.fr-check { display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; cursor: pointer; }
.fr-check input { margin: 3px 0 0; accent-color: var(--dsw-alias-brand-primary); }
.fr-command-row {
  display: grid;
  grid-template-columns: minmax(180px, 42%) minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  padding: 7px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.fr-command-row:last-of-type { border-bottom: 0; }
.fr-command {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  border-radius: 6px;
  padding: 2px 6px;
  justify-self: start;
  overflow-wrap: break-word;
  word-break: normal;
}
.fr-command-desc { color: var(--dsw-alias-label-secondary); }
.fr-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
@media (max-width: 700px) {
  .fr-grid { grid-template-columns: 1fr; }
  .fr-command-row { grid-template-columns: 1fr; gap: 4px; }
}
@media (max-width: 440px) {
  .fr-root { padding-bottom: 28px; }
  .fr-card { padding: 14px; }
}
.fr-loading { color: var(--dsw-alias-label-secondary); padding: 20px 0; }
`;

    const COMMANDS = [
      ['/ws', '查看工作区；/ws <编号或名称> 切换当前工作区'],
      ['/sessions', '列出当前工作区最近的对话'],
      ['/use <编号|ID 前缀>', '切换当前对话'],
      ['/new', '在当前工作区新建一个对话'],
      ['/status', '查看当前工作区、对话、运行状态、模型和权限'],
      ['/model [编号|provider model]', '查看或切换当前会话模型'],
      ['/reasoning [编号|档位|default]', '查看或设置当前模型的思考强度'],
      ['/permission [编号|名称]', '查看或设置当前会话的权限预设'],
      ['/stop', '停止当前轮次'],
      ['/sync [on|off]', '开启或关闭同步 PC 端发起的本地对话活动（默认开启）'],
      ['/queue <文字>', '以排队方式发送消息'],
      ['/steer <文字>', '以 steer 方式发送消息'],
      ['/bind <绑定码>', '首次绑定控制用户'],
      ['/help', '显示完整命令列表'],
    ];

    function errorText(error) {
      if (!error) return '未知错误';
      if (typeof error === 'string') return error;
      return error.message || error.code || String(error);
    }

    function formatTimeLeft(expiresAt) {
      if (!expiresAt) return '';
      const remaining = Math.max(0, expiresAt - Date.now());
      if (remaining === 0) return '已过期';
      const seconds = Math.ceil(remaining / 1000);
      return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
    }

    function makePanel(ctx) {
      const REQUEST_METHODS = new Set([
        'saveCredentials',
        'setEnabled',
        'selectWorkspace',
        'selectSession',
        'setModel',
        'setReasoning',
        'setPermission',
        'setOptions',
      ]);

      async function call(method, args = {}) {
        const connection = ctx.get('connection');
        if (!connection || typeof connection.rpc?.call !== 'function') {
          throw new Error('DSH 连接尚未就绪，请稍后重试');
        }
        const wireArgs = REQUEST_METHODS.has(method) ? { request: args } : args;
        const result = await connection.rpc.call('/api', `feishuRemote/${method}`, { args: wireArgs });
        if (!result?.ok) {
          const failure = result?.error;
          throw new Error(failure?.message || failure?.code || '调用 Host 失败');
        }
        const value = result.value;
        if (value && typeof value === 'object' && value.ok === false) {
          throw new Error(value.error || '操作失败');
        }
        return value;
      }

      function Button({ kind = '', children, onClick, disabled = false, title }) {
        return h('button', {
          type: 'button',
          className: `fr-button${kind === 'primary' ? ' fr-button-primary' : ''}${kind === 'danger' ? ' fr-button-danger' : ''}`,
          disabled,
          onClick,
          title,
        }, children);
      }

      function Card({ title, children }) {
        return h('section', { className: 'fr-card' },
          title ? h('h3', { className: 'fr-card-title' }, title) : null,
          children,
        );
      }

      function Info({ label, value }) {
        return h('div', { className: 'fr-info' },
          h('div', { className: 'fr-info-label' }, label),
          h('div', { className: 'fr-info-value' }, value),
        );
      }

      function Field({ label, hint, children }) {
        return h('label', { className: 'fr-field' },
          h('span', { className: 'fr-field-label' }, label),
          children,
          hint ? h('span', { className: 'fr-hint' }, hint) : null,
        );
      }

      function FeishuRemotePanel() {
        const [tab, setTab] = useState('connection');
        const [snap, setSnap] = useState(null);
        const [error, setError] = useState('');
        const [loadError, setLoadError] = useState('');
        const [notice, setNotice] = useState('');
        const [busy, setBusy] = useState('');
        const [editing, setEditing] = useState(false);
        const [appIdDraft, setAppIdDraft] = useState('');
        const [appSecretDraft, setAppSecretDraft] = useState('');
        const alive = useRef(true);
        const snapRef = useRef(null);
        const draftsInitialized = useRef(false);
        const errorRef = useRef(null);
        const loadInFlight = useRef(false);
        const loadSequence = useRef(0);

        async function load(force = false) {
          if (loadInFlight.current && !force) return;
          const sequence = ++loadSequence.current;
          loadInFlight.current = true;
          try {
            const value = await call('status');
            if (!alive.current || sequence !== loadSequence.current) return;
            snapRef.current = value;
            setSnap(value);
            setLoadError('');
            if (!draftsInitialized.current && value?.bot) {
              draftsInitialized.current = true;
              setAppIdDraft(value.bot.appId || '');
            }
          } catch (caught) {
            if (!alive.current || sequence !== loadSequence.current) return;
            setLoadError(errorText(caught));
          } finally {
            if (sequence === loadSequence.current) loadInFlight.current = false;
          }
        }

        useEffect(() => {
          alive.current = true;
          let cancelled = false;
          void load(true);
          const timer = setInterval(() => {
            if (!cancelled) void load(false);
          }, 2000);
          return () => {
            cancelled = true;
            alive.current = false;
            clearInterval(timer);
          };
        }, []);

        useEffect(() => {
          if ((error || loadError) && errorRef.current) {
            errorRef.current.scrollIntoView({ block: 'nearest' });
          }
        }, [error, loadError]);

        useEffect(() => {
          if (!notice) return undefined;
          const timer = setTimeout(() => {
            if (alive.current) setNotice('');
          }, 6000);
          return () => clearTimeout(timer);
        }, [notice]);

        async function act(key, operation, successText) {
          setBusy(key);
          setError('');
          setNotice('');
          try {
            const result = await operation();
            if (successText) setNotice(successText);
            await load(true);
            return result ?? { ok: true };
          } catch (actionError) {
            if (alive.current) setError(errorText(actionError));
            return undefined;
          } finally {
            if (alive.current) setBusy('');
          }
        }

        if (!snap) {
          return h('div', { className: 'fr-root' },
            h('style', null, STYLE),
            h('div', { className: 'fr-head' },
              h('h2', { className: 'fr-title' }, '大肥鱼远程鞭打'),
              h('p', { className: 'fr-subtitle' }, '通过飞书实时鞭打本地的大肥鱼，不让大肥鱼吃白饭'),
            ),
            error || loadError
              ? h('div', { className: 'fr-banner fr-error', role: 'alert', ref: errorRef }, error || loadError)
              : h('div', { className: 'fr-loading' }, '正在读取本地 DSH 状态…'),
          );
        }

        const bot = snap.bot;
        const workspace = snap.workspace;
        const current = snap.currentSession;
        const workspaces = snap.workspaces || [];
        const sessions = snap.sessions || [];
        const configured = bot.configured;
        const isBusy = busy !== '';
        const qrSession = snap.qr || null;
        const setupIssue = snap.setupIssue || null;
        const modelChoices = [];
        for (const group of snap.models?.groups ?? []) {
          for (const model of group.models ?? []) {
            modelChoices.push({
              key: `${group.id}::${model.id}`,
              label: `${group.name ?? group.id} / ${model.name ?? model.id}`,
              provider: group.id,
              model: model.id,
              reasoning: model.reasoning ?? null,
            });
          }
        }
        const selectedModelKey = current?.selection
          ? `${current.selection.provider}::${current.selection.model}`
          : '';
        if (selectedModelKey && !modelChoices.some(item => item.key === selectedModelKey)) {
          modelChoices.push({
            key: selectedModelKey,
            label: `${current.selection.provider} / ${current.selection.model}（不在当前目录）`,
            provider: current.selection.provider,
            model: current.selection.model,
            reasoning: null,
          });
        }
        const selectedModelChoice = modelChoices.find(item => item.key === selectedModelKey) ?? null;
        const reasoningEfforts = Array.isArray(selectedModelChoice?.reasoning?.efforts)
          ? selectedModelChoice.reasoning.efforts
          : [];
        const reasoningValue = current?.explicitEffort
          && reasoningEfforts.some(effort => effort.id === current.explicitEffort)
          ? current.explicitEffort
          : '';
        const defaultEffortId = selectedModelChoice?.reasoning?.defaultEffort;
        const defaultEffortName = reasoningEfforts.find(effort => effort.id === defaultEffortId)?.name ?? defaultEffortId;
        const permissionChoices = (snap.permissionCatalog?.options ?? [])
          .filter(option => option.value !== 'custom')
          .map(option => ({ ...option }));
        if (current?.permission && !permissionChoices.some(option => option.value === current.permission)) {
          permissionChoices.push({ value: current.permission, name: `${current.permission}（当前）` });
        }

        const toggleBot = async () => {
          const next = !bot.enabled;
          await act('toggle', () => call('setEnabled', { enabled: next }),
            next ? '正在连接飞书机器人…' : '飞书机器人已关闭');
        };

        const testConnection = async () => {
          setBusy('test');
          setError('');
          setNotice('');
          try {
            const result = await call('testConnection');
            if (alive.current) setNotice(result?.message || '连接成功');
            await load(true);
          } catch (testError) {
            if (alive.current) setError(errorText(testError));
          } finally {
            if (alive.current) setBusy('');
          }
        };

        const saveCredentials = async (enable) => {
          if (!appIdDraft.trim() || !appSecretDraft.trim()) {
            setError('请填写 App ID 和 App Secret');
            setNotice('');
            return;
          }
          const saved = await act(enable ? 'save-enable' : 'save', async () => {
            await call('saveCredentials', {
              appId: appIdDraft.trim(),
              appSecret: appSecretDraft.trim(),
            });
            if (enable) await call('setEnabled', { enabled: true });
          }, enable ? '凭据已保存，正在连接飞书机器人…' : '凭据已保存');
          if (saved !== undefined) {
            setEditing(false);
            setAppSecretDraft('');
          }
        };

        const clearCredentials = async () => {
          if (!window.confirm('清除本机保存的飞书 App ID 和 App Secret、关闭机器人并解除控制用户绑定？')) return;
          const result = await act('clear', () => call('clearCredentials'), '已清除本机凭据');
          if (result !== undefined) {
            setEditing(false);
            setAppIdDraft('');
            setAppSecretDraft('');
            draftsInitialized.current = false;
          }
        };

        const beginBinding = async () => {
          const result = await act('bind', () => call('beginBinding'));
          if (result?.ok) setNotice(`绑定码已生成，请在飞书私聊中发送 /bind ${result.code}`);
        };

        const startQrSetup = async () => {
          await act('qr-start', () => call('startQrSetup'));
        };

        const cancelQrSetup = async () => {
          await act('qr-cancel', () => call('cancelQrSetup'), '已取消扫码');
        };

        const changeWorkspace = async (workspaceId) => {
          if (!workspaceId) return;
          await act('workspace', () => call('selectWorkspace', { workspaceId }));
        };

        const changeSession = async (sessionId) => {
          if (!sessionId) return;
          await act('session', () => call('selectSession', { sessionId }));
        };

        const createSession = async () => {
          await act('create', () => call('createSession'), '已在当前工作区新建并选中对话');
        };

        const stopSession = async () => {
          await act('stop', () => call('stopSession'), '已请求停止当前轮次');
        };

        const changeOption = async (field, value) => {
          await act('options', () => call('setOptions', { [field]: value }));
        };

        const changeModel = async (key) => {
          if (!key) return;
          const separator = key.indexOf('::');
          if (separator < 0) return;
          const provider = key.slice(0, separator);
          const model = key.slice(separator + 2);
          await act('model', () => call('setModel', { provider, model }));
        };

        const changeReasoning = async (value) => {
          await act('reasoning', () => call('setReasoning', { effort: value || 'default' }));
        };

        const changePermission = async (preset) => {
          if (!preset) return;
          await act('permission', () => call('setPermission', { preset }));
        };

        let dotColor = 'var(--dsw-alias-state-idle-primary)';
        let statusText = '已关闭';
        if (bot.online) {
          dotColor = 'var(--dsw-alias-state-success-primary)';
          statusText = '在线';
        } else if (bot.enabled) {
          dotColor = bot.lastError ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-state-warn-primary)';
          statusText = bot.connecting ? '正在连接' : '未连接';
        }

        const qrActive = Boolean(qrSession && (qrSession.status === 'starting' || qrSession.status === 'waiting'));
        const showQrCard = qrActive || (!setupIssue && (
          !configured || Boolean(qrSession && (qrSession.status === 'success' || qrSession.status === 'error'))
        ));
        let qrCard = null;
        if (showQrCard) {
          let qrBody;
          if (qrActive) {
            qrBody = h(React.Fragment, null,
              qrSession.image
                ? h('div', { className: 'fr-qr-wrap' },
                    h('img', { className: 'fr-qr', src: qrSession.image, alt: '飞书扫码创建机器人' }))
                : h('div', { className: 'fr-qr-pending' },
                    qrSession.status === 'starting' ? '正在生成二维码…' : '正在准备二维码…'),
              h('p', { className: 'fr-hint', style: { textAlign: 'center' } },
                qrSession.expiresAt
                  ? `请用飞书扫描二维码并在手机上确认创建。二维码剩余：${formatTimeLeft(qrSession.expiresAt)}`
                  : '请用飞书扫描二维码，在手机上确认创建机器人。'),
              h('div', { className: 'fr-actions', style: { justifyContent: 'center' } },
                h(Button, { disabled: isBusy, onClick: cancelQrSetup },
                  busy === 'qr-cancel' ? '取消中…' : '取消扫码')),
            );
          } else if (qrSession && qrSession.status === 'success') {
            qrBody = h(React.Fragment, null,
              h('p', { className: 'fr-hint', style: { marginTop: 0 } },
                bot.enabled
                  ? '扫码创建成功，机器人已自动保存并启用。打开飞书找到「大肥鱼远程鞭打」私聊，发送 /status 或直接发消息。'
                  : '扫码创建成功，应用凭据已保存。'),
              qrSession.warning
                ? h('div', { className: 'fr-banner fr-warning', role: 'status' }, qrSession.warning)
                : null,
              qrSession.warning && !bot.enabled
                ? h('p', { className: 'fr-hint' }, '在飞书开发者后台完成长连接和权限配置后，回到这里点击「启用机器人」。')
                : null,
            );
          } else if (qrSession && qrSession.status === 'error') {
            qrBody = h(React.Fragment, null,
              h('div', { className: 'fr-banner fr-error', role: 'alert' }, qrSession.error || '扫码创建失败'),
              h('div', { className: 'fr-actions' },
                h(Button, { kind: 'primary', disabled: isBusy, onClick: startQrSetup },
                  busy === 'qr-start' ? '正在生成…' : '重新扫码')),
            );
          } else {
            qrBody = h(React.Fragment, null,
              h('p', { className: 'fr-hint', style: { marginTop: 0 } },
                '使用飞书官方设备授权流程创建机器人。手机扫码确认后，会自动保存 App ID / App Secret、绑定你的飞书账号，并尝试开启长连接。'),
              h('div', { className: 'fr-actions', style: { marginTop: '12px' } },
                h(Button, { kind: 'primary', disabled: isBusy, onClick: startQrSetup },
                  busy === 'qr-start' ? '正在生成…' : '扫码创建机器人')),
              h('p', { className: 'fr-hint' }, '需要在飞书里确认应用权限；若自动配置失败，面板会提示到开发者后台手动开启长连接。'),
            );
          }
          qrCard = h(Card, { title: '扫码创建机器人' }, qrBody);
        }

        let issueCard = null;
        if (setupIssue && !qrActive) {
          const issueTitle = setupIssue.kind === 'policy'
            ? '飞书账号受限，无法运行机器人'
            : setupIssue.kind === 'config'
              ? '长连接尚未配置完成'
              : '需要绑定控制用户';
          issueCard = h(Card, { title: issueTitle },
            h('div', { className: 'fr-banner fr-warning', role: 'alert' }, setupIssue.message),
            setupIssue.kind === 'policy'
              ? h(React.Fragment, null,
                  h('p', { className: 'fr-hint' },
                    '请改用手机号注册的个人版飞书或公司的飞书账号重新扫码；如果当前已经是个人版或公司账号，请先在飞书开放平台确认应用未停用、API 访问未被管理员限制。也可以清除本机凭据后，手动填写一个可用应用的 App ID / App Secret。'),
                  h('div', { className: 'fr-actions', style: { marginTop: '12px' } },
                    h(Button, { kind: 'primary', disabled: isBusy, onClick: startQrSetup },
                      busy === 'qr-start' ? '正在生成…' : '换账号重新扫码')),
                )
              : setupIssue.kind === 'config'
                ? h('p', { className: 'fr-hint' },
                    '按上面的提示在飞书开发者后台完成长连接和权限配置后，点击「启用机器人」；连接成功后面板会自动清除此提示。')
                : h('p', { className: 'fr-hint' },
                    '在下方生成绑定码，并在与机器人的私聊中发送 /bind <绑定码> 完成绑定。'),
          );
        }

        const connectionTab = h(React.Fragment, null,
          h(Card, { title: '机器人状态' },
            h('div', { className: 'fr-between' },
              h('div', null,
                h('div', { className: 'fr-row' },
                  h('span', { className: 'fr-dot', style: { background: dotColor } }),
                  h('strong', null, statusText),
                  bot.botName ? h('span', { className: 'fr-muted' }, bot.botName) : null,
                ),
                bot.lastError
                  ? h('p', { className: 'fr-hint' }, bot.lastError)
                  : h('p', { className: 'fr-hint' }, bot.enabled
                    ? '机器人通过飞书官方长连接运行，不需要公网地址。'
                    : '启用后机器人会连接飞书并接收绑定用户的私聊消息。'),
              ),
              h('div', { className: 'fr-actions' },
                configured
                  ? h(Button, { kind: 'primary', disabled: isBusy, onClick: toggleBot },
                      busy === 'toggle' ? '处理中…' : bot.enabled ? '关闭机器人' : '启用机器人')
                  : null,
                configured
                  ? h(Button, { disabled: isBusy, onClick: testConnection },
                      busy === 'test' ? '测试中…' : '测试连接')
                  : null,
              ),
            ),
          ),
          issueCard,
          qrCard,
          h(Card, { title: '连接凭据' },
            configured && !editing
              ? h(React.Fragment, null,
                  h('div', { className: 'fr-field' },
                    h('span', { className: 'fr-field-label' }, 'App ID'),
                    h('div', null, h('code', { className: 'fr-code-value' }, bot.appId || '—')),
                  ),
                  h('p', { className: 'fr-hint' }, 'App Secret 已保存在 DSH 凭据存储中，不会回显。'),
                  h('div', { className: 'fr-actions', style: { marginTop: '12px' } },
                    h(Button, { onClick: () => {
                      setAppIdDraft(bot.appId || '');
                      setAppSecretDraft('');
                      setEditing(true);
                      setError('');
                      setNotice('');
                    } }, '更换凭据'),
                    h(Button, { kind: 'danger', disabled: isBusy, onClick: clearCredentials },
                      busy === 'clear' ? '清除中…' : '清除本机凭据'),
                  ),
                )
              : h(React.Fragment, null,
                  h('div', { className: 'fr-form-row' },
                    h(Field, { label: 'App ID' },
                      h('input', {
                        className: 'fr-input',
                        value: appIdDraft,
                        onChange: event => setAppIdDraft(event.target.value),
                        placeholder: 'cli_...',
                        autoComplete: 'off',
                        spellCheck: false,
                        disabled: isBusy,
                      }),
                    ),
                  ),
                  h('div', { className: 'fr-form-row' },
                    h(Field, { label: 'App Secret' },
                      h('input', {
                        className: 'fr-input',
                        type: 'password',
                        value: appSecretDraft,
                        onChange: event => setAppSecretDraft(event.target.value),
                        placeholder: '飞书应用的 App Secret',
                        autoComplete: 'off',
                        spellCheck: false,
                        disabled: isBusy,
                      }),
                    ),
                  ),
                  configured
                    ? h('p', { className: 'fr-hint' }, '更换为不同的 App ID 会解除现有的控制用户绑定，保存后需要重新绑定。')
                    : null,
                  h('div', { className: 'fr-actions' },
                    h(Button, { kind: 'primary', disabled: isBusy, onClick: () => saveCredentials(true) },
                      busy === 'save-enable' ? '正在启用…' : '保存并启用'),
                    h(Button, { disabled: isBusy, onClick: () => saveCredentials(false) },
                      busy === 'save' ? '保存中…' : '仅保存凭据'),
                    configured
                      ? h(Button, { onClick: () => { setEditing(false); setAppSecretDraft(''); setError(''); setNotice(''); } }, '取消')
                      : null,
                    configured
                      ? h(Button, { kind: 'danger', disabled: isBusy, onClick: clearCredentials }, '清除本机凭据')
                      : null,
                  ),
                  h('p', { className: 'fr-hint' },
                    '在飞书开放平台创建带机器人能力的企业自建应用，并把应用可用范围只设为你本人；事件订阅选择「使用长连接接收事件」并订阅 im.message.receive_v1，授予读取私聊消息和以应用身份发消息的权限。发布版本后填入 App ID 与 App Secret。「测试连接」验证凭据和长连接握手，不代发测试消息。'),
                ),
          ),
          h(Card, { title: '控制用户' },
            bot.ownerBound
              ? h(React.Fragment, null,
                  h('div', { className: 'fr-row' },
                    h('span', { className: 'fr-dot', style: { background: 'var(--dsw-alias-state-success-primary)' } }),
                    h('strong', null, '已绑定控制用户'),
                    h('code', { className: 'fr-code-value' }, bot.ownerOpenIdMasked),
                  ),
                  h('p', { className: 'fr-hint' }, '只处理该用户在机器人私聊中发送的文字消息。'),
                  h('div', { className: 'fr-actions', style: { marginTop: '12px' } },
                    h(Button, { disabled: isBusy, onClick: () => {
                      if (!window.confirm('解除当前飞书控制用户的绑定？')) return;
                      void act('unbind', () => call('unbindOwner'), '已解除控制用户绑定');
                    } }, busy === 'unbind' ? '解除中…' : '解除绑定'),
                  ),
                )
              : bot.bindCode
                ? h(React.Fragment, null,
                    h('div', { className: 'fr-muted' }, '请在已添加机器人的飞书私聊中发送：'),
                    h('div', { className: 'fr-bind-code' }, `/bind ${bot.bindCode}`),
                    h('p', { className: 'fr-hint' }, `有效期内首个发送该码的飞书用户会成为控制用户。剩余时间：${formatTimeLeft(bot.bindExpiresAt)}`),
                    h('div', { className: 'fr-actions', style: { marginTop: '12px' } },
                      h(Button, { disabled: isBusy, onClick: () => void act('bind', () => call('cancelBinding'), '已取消绑定') }, '取消绑定码'),
                    ),
                  )
                : h(React.Fragment, null,
                    h('p', { className: 'fr-hint' }, bot.online
                      ? '生成一次性绑定码后，在与机器人的私聊中发送 /bind <绑定码>。'
                      : '先启用机器人并等待在线，然后才能生成绑定码。'),
                    h('div', { className: 'fr-actions', style: { marginTop: '12px' } },
                      h(Button, { kind: 'primary', disabled: isBusy || !bot.online, onClick: beginBinding },
                        busy === 'bind' ? '生成中…' : '生成绑定码'),
                    ),
                  ),
          ),
          h(Card, { title: '当前会话' },
            h('div', { className: 'fr-grid' },
              h(Field, { label: '工作区' },
                h('select', {
                  className: 'fr-select',
                  value: workspace?.id || '',
                  disabled: isBusy || workspaces.length === 0,
                  onChange: event => void changeWorkspace(event.target.value),
                },
                  workspaces.length === 0
                    ? h('option', { value: '' }, '暂无工作区')
                    : h('option', { value: '', disabled: true }, '— 选择工作区 —'),
                  ...workspaces.map(item => h('option', { key: item.id, value: item.id },
                    `${item.title}${item.directory ? ` — ${item.directory}` : ''}`)),
                ),
              ),
              h(Field, { label: '对话' },
                h('select', {
                  className: 'fr-select',
                  value: current?.sessionId || '',
                  disabled: isBusy || !workspace || sessions.length === 0,
                  onChange: event => void changeSession(event.target.value),
                },
                  sessions.length === 0
                    ? h('option', { value: '' }, workspace ? '当前工作区没有对话' : '请先选择工作区')
                    : h('option', { value: '' }, '— 选择对话 —'),
                  ...sessions.map(item => h('option', { key: item.sessionId, value: item.sessionId },
                    `${item.running ? '● ' : ''}${item.title || '未命名对话'} · ${item.sessionId.slice(0, 8)}`)),
                ),
              ),
            ),
            h('div', { className: 'fr-actions', style: { marginTop: '12px' } },
              h(Button, { disabled: isBusy || !workspace, onClick: createSession },
                busy === 'create' ? '创建中…' : '新建对话'),
              current
                ? h(Button, { disabled: isBusy || !current.running, onClick: stopSession },
                    busy === 'stop' ? '停止中…' : '停止当前轮次')
                : null,
            ),
            current
              ? h(React.Fragment, null,
                  h('div', { className: 'fr-status-grid', style: { marginTop: '16px' } },
                    h(Info, { label: '运行状态', value: `${current.running ? '运行中' : '空闲'}${current.queueCount > 0 ? ` · 排队 ${current.queueCount}` : ''}` }),
                    h(Info, { label: '模型', value: current.modelLabel || '—' }),
                    h(Info, { label: '思考强度', value: `${current.effortLabel || '—'}${current.explicitEffort ? '' : '（默认）'}` }),
                    h(Info, { label: '权限', value: current.permission || '—' }),
                    current.pendingInput?.length
                      ? h(Info, { label: '等待输入', value: current.pendingInput.map(item => item === 'approval' ? '审批' : item === 'question' ? '追问' : '其他输入').join('、') })
                      : null,
                    current.cwd ? h(Info, { label: '工作目录', value: current.cwd }) : null,
                  ),
                  h('p', { className: 'fr-hint' },
                    `会话 ID：${current.sessionId}${current.title ? ` · ${current.title}` : ''}`),
                )
              : h('p', { className: 'fr-hint' }, workspace
                  ? '尚未选中对话。选择一个已有对话，或点击「新建对话」。'
                  : workspaces.length > 0
                    ? '尚未选择工作区。请选择一个工作区，然后选择或新建对话。'
                    : '还没有工作区。请先在 DSH 桌面端添加工作区。'),
          ),
          h('p', { className: 'fr-hint' },
            '提示词、最终结论、工具名称和思考摘要（若开启）会经过飞书服务器；机器人只处理绑定用户的私聊消息。'),
        );

        const settingsTab = h(React.Fragment, null,
          h(Card, { title: '当前会话设置' },
            current
              ? h(React.Fragment, null,
                  h('div', { className: 'fr-triple-grid' },
                    h(Field, { label: '模型' },
                      h('select', {
                        className: 'fr-select',
                        value: selectedModelKey,
                        disabled: isBusy || modelChoices.length === 0,
                        onChange: event => void changeModel(event.target.value),
                      },
                        modelChoices.length === 0
                          ? h('option', { value: '' }, '暂无可用模型')
                          : (!selectedModelKey ? h('option', { value: '', disabled: true }, '— 选择模型 —') : null),
                        ...modelChoices.map(item => h('option', { key: item.key, value: item.key }, item.label)),
                      ),
                    ),
                    h(Field, {
                      label: '思考强度',
                      hint: reasoningEfforts.length === 0 ? '当前模型没有可配置的思考强度' : null,
                    },
                      h('select', {
                        className: 'fr-select',
                        value: reasoningValue,
                        disabled: isBusy || reasoningEfforts.length === 0,
                        onChange: event => void changeReasoning(event.target.value),
                      },
                        h('option', { value: '' },
                          defaultEffortName ? `模型默认（${defaultEffortName}）` : '模型默认'),
                        ...reasoningEfforts.map(effort => h('option', { key: effort.id, value: effort.id },
                          effort.name ?? effort.id)),
                      ),
                    ),
                    h(Field, { label: '权限预设' },
                      h('select', {
                        className: 'fr-select',
                        value: current.permission || '',
                        disabled: isBusy || permissionChoices.length === 0,
                        onChange: event => void changePermission(event.target.value),
                      },
                        permissionChoices.length === 0
                          ? h('option', { value: '' }, '暂无权限预设')
                          : (!current.permission ? h('option', { value: '', disabled: true }, '— 选择权限 —') : null),
                        ...permissionChoices.map(option => h('option', { key: option.value, value: option.value },
                          option.name ?? option.value)),
                      ),
                    ),
                  ),
                  h('p', { className: 'fr-hint' },
                    '这些选择直接写入当前 DSH 会话；在桌面端打开同一个对话，也会看到更新后的模型和权限。新对话沿用 DSH 自身的新会话默认值。飞书里也可以用 /model、/reasoning、/permission 切换。'),
                )
              : h('p', { className: 'fr-hint', style: { marginTop: 0 } },
                  '请先在「连接设置」选择工作区与对话，或发送 /new 新建对话。'),
          ),
          h(Card, { title: '消息与进度' },
            h('div', { className: 'fr-form-row' },
              h(Field, {
                label: '繁忙时普通消息的默认投递方式',
                hint: 'queue 会等当前轮次结束后执行；steer 会在当前轮次中插入消息。临时可用 /queue 或 /steer 覆盖。',
              },
                h('select', {
                  className: 'fr-select',
                  value: snap.options.promptMode,
                  disabled: isBusy,
                  onChange: event => void changeOption('promptMode', event.target.value),
                },
                  h('option', { value: 'queue' }, '排队（queue）'),
                  h('option', { value: 'steer' }, '插入当前轮次（steer）'),
                ),
              ),
            ),
            h('label', { className: 'fr-check' },
              h('input', {
                type: 'checkbox',
                checked: snap.options.showTools,
                disabled: isBusy,
                onChange: event => void changeOption('showTools', event.target.checked),
              }),
              h('span', null, '在进度卡中显示工具名称'),
            ),
            h('label', { className: 'fr-check' },
              h('input', {
                type: 'checkbox',
                checked: snap.options.showReasoning,
                disabled: isBusy,
                onChange: event => void changeOption('showReasoning', event.target.checked),
              }),
              h('span', null, '在进度卡中显示思考摘要'),
            ),
            h('label', { className: 'fr-check' },
              h('input', {
                type: 'checkbox',
                checked: snap.options.syncLocal !== false,
                disabled: isBusy,
                onChange: event => void changeOption('syncLocal', event.target.checked),
              }),
              h('span', null, '同步本地 PC 端发起的对话活动（默认开启）'),
            ),
            h('p', { className: 'fr-hint' }, '关闭后不再同步 PC 端轮次和排队消息，但飞书发来的消息仍会正常回复；也可以发送 /sync off 或 /sync on 切换。'),
          ),
        );

        const commandsTab = h(Card, { title: '手机命令' },
          ...COMMANDS.map(([command, description]) => h('div', { className: 'fr-command-row', key: command },
            h('code', { className: 'fr-command' }, command),
            h('span', { className: 'fr-command-desc' }, description),
          )),
          h('p', { className: 'fr-hint' }, '普通文字消息会直接发送给当前选中的对话。首次绑定请在设置面板生成绑定码后发送 /bind <绑定码>。'),
        );

        const tabs = [
          ['connection', '连接设置'],
          ['settings', '运行设置'],
          ['commands', '手机命令'],
        ];

        return h('div', { className: 'fr-root' },
          h('style', null, STYLE),
          h('div', { className: 'fr-head' },
            h('h2', { className: 'fr-title' }, '大肥鱼远程鞭打'),
            h('p', { className: 'fr-subtitle' }, '通过飞书实时鞭打本地的大肥鱼，不让大肥鱼吃白饭'),
          ),
          h('div', { className: 'fr-tabs', role: 'tablist', 'aria-label': '大肥鱼远程鞭打设置' },
            ...tabs.map(([id, label]) => h('button', {
              key: id,
              type: 'button',
              role: 'tab',
              className: 'fr-tab',
              'aria-selected': tab === id,
              onClick: () => setTab(id),
            }, label)),
          ),
          (error || loadError)
            ? h('div', { className: 'fr-banner fr-error', role: 'alert', ref: errorRef }, error || loadError)
            : null,
          notice ? h('div', { className: 'fr-banner fr-success', role: 'status' }, notice) : null,
          tab === 'connection' ? connectionTab : tab === 'settings' ? settingsTab : commandsTab,
        );
      }

      return FeishuRemotePanel;
    }

    const inject = ['slots', 'connection'];

    function apply(ctx) {
      const Panel = makePanel(ctx);
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'feishu-remote',
        order: 40,
        label: () => 'BFF远程设置',
      }, Panel));
      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: 'feishu-remote',
      }, function FeishuRemoteIcon({ size = 18 }) {
        return h('svg', {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          fill: 'none',
          'aria-hidden': true,
        },
          h('path', {
            d: 'M7 10.5C7 8.567 8.567 7 10.5 7H18C19.933 7 21.5 8.567 21.5 10.5V18C21.5 19.933 19.933 21.5 18 21.5H13.2L8.2 25V20.6C7.47 20.02 7 19.1 7 18.1V10.5Z',
            fill: 'currentColor',
          }),
          h('path', {
            d: 'M26 15.5C27.933 15.5 29.5 17.067 29.5 19V25.5C29.5 26.5 29.03 27.42 28.3 28L23.3 32.5V28.5H20.5C18.567 28.5 17 26.933 17 25V24.5H18.5C21.26 24.5 23.5 22.26 23.5 19.5V15.5H26Z',
            fill: 'currentColor',
            fillOpacity: 0.45,
          }),
        );
      }));
    }

    return { inject, apply };
  },
});
