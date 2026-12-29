# Big Fat Fish Remote Whip (BFF-RW)

Big Fat Fish Remote Whip (BFF-RW) adds a **BFF远程设置** section to Settings and a matching entry on the plugin's page. It runs a Feishu self-built application over the official long-connection transport and mirrors selected DSH sessions to a bound owner's private chat. It can also create such an app from a Feishu QR code.

## Setup

### QR setup (recommended)

**Account requirement:** the Feishu account used for scanning or manual credentials must be allowed to obtain app access tokens. Since October 2026, Feishu returns `21001` (Access denied due to platform policy) for apps created under a Feishu account signed in with a Doubao account, some restricted personal accounts, or accounts under a restrictive company policy. Such an app can be created and even published, but it cannot obtain a `tenant_access_token`, so the bot cannot come online or send messages. Use a personal Feishu account registered with a phone number or a company Feishu account instead; if that still fails, check the app status and API access restrictions in the Feishu developer console.

1. Open **Settings → BFF远程设置** and click **扫码创建机器人** in the QR card.
2. Scan the QR code with mobile Feishu and approve the creation and permissions on the confirmation page. The plugin uses Feishu's official `registerApp` device-authorization flow to prefill the app name「大肥鱼远程鞭打」, its description, the `im:message:send_as_bot` / `im:message:p2p_msg:readonly` scopes, and the `im.message.receive_v1` event.
3. After you confirm, the plugin saves the returned App ID / App Secret, binds the scanning user's `open_id` as the only owner, and tries to enable **Connect via long connection** through the Feishu OpenAPI.
4. Once the panel reports success and the bot is online, open the bot's private chat in Feishu and send `/status` or a normal message. No `/bind` code is needed.

On `21001`, the plugin does not save credentials for the unusable app or bind its scanner as owner, and keeps a persistent「飞书账号受限」card in the panel; click **换账号重新扫码** to scan with another account. The created app can be deleted in the Feishu developer console.

If the panel reports「未能自动开启事件长连接」, Feishu refused the automatic configuration. The credentials and owner binding are already saved and the bot stays disabled. Follow steps 1–4 of the manual setup below in the developer console (enable long connection, subscribe to the event, confirm permissions), then click **启用机器人** again in the panel. The warning clears automatically after a successful connection.

### Manual setup

1. Create a Feishu enterprise self-built app with the bot capability.
2. Enable event subscription with **Connect via long connection** and subscribe to `im.message.receive_v1`.
3. Grant the bot permission to receive private messages and send messages as the app (`im:message:send_as_bot`, `im:message.p2p_msg:readonly`, or equivalent scopes available in the current Feishu console).
4. Publish a version of the app and make it available **only to your own Feishu account** (an important restriction before the allowlist is bound).
5. Open **Settings → BFF远程设置**, enter the App ID and App Secret, save and enable the bot, then generate a one-time binding code (eight digits, ten-minute lifetime) and send `/bind <code>` to the bot in a private chat.

Credentials are stored through DSH's credential store. The App Secret is never sent back to the settings page.

Clearing the local credentials also cancels any pending QR setup, stops the bot, and removes the owner binding so a new app can be bound cleanly.

## Message rendering

- Each turn starts with a compact interactive progress card showing the workspace, conversation, elapsed time, current model, reasoning effort, permission, and stages (received → analyzing → running tools → preparing the conclusion).
- The card does not stream the assistant text, full reasoning, or raw tool output. Tool names and a brief reasoning summary can be toggled under Runtime settings.
- On completion the card turns green and says「最终结果见下一条消息」, then the final conclusion arrives as a separate message. Cancellation, errors, and output-limit endings recolor the card and send a result note as the next message.
- If Feishu rejects the interactive card, the plugin falls back to a plain-text progress message while still sending the final conclusion separately.
- **Local conversation sync (on by default):** the currently selected conversation is watched continuously. Even turns started on the local PC are mirrored as progress cards, showing the「PC 输入」prompt line and any newly queued「PC 排队消息」, and their final conclusion is sent separately. Only the conversation selected in Feishu is followed; use `/use` to switch.
- Send `/sync off` to stop mirroring local PC activity: in-flight local cards are frozen and no further local turns are pushed, while messages initiated from Feishu still receive normal replies. `/sync on` re-enables it; the same switch is in Runtime settings.

## Commands

- `/ws` — list workspaces; `/ws <number|name>` switch.
- `/sessions` — list recent conversations in the current workspace.
- `/use <number|id prefix>` — select a conversation.
- `/new` — create a conversation in the current workspace.
- `/status` — show current conversation, running state, model, reasoning effort and permission.
- `/model` — list available models; `/model <number>` or `/model <provider> <model>` switch.
- `/reasoning` — list reasoning efforts for the current model; `/reasoning <number|id|default>` set.
- `/permission` — list permission presets; `/permission <number|name>` set.
- `/stop` — cancel the active turn.
- `/sync` — show local-sync status; `/sync off` disables it and `/sync on` enables it.
- `/queue <text>` or `/steer <text>` — send with an explicit delivery mode.
- `/help` — show this list.

Plain text is sent to the current conversation. Only private messages from the bound user are processed.

## Limits

This version supports text input and reports execution as a compact progress card plus a separate final-conclusion message. Only the conversation selected in Feishu is synced; locally queued PC inputs appear as「PC 排队消息」while a turn runs, and the active prompt appears as「PC 输入」when that turn starts. It does not yet upload images/files or render interactive approval cards. QR creation needs local access to Feishu's accounts service; if Feishu rejects the automatic event-subscription update, the long connection must be enabled manually in the developer console. If Feishu returns `21001` for the account (for example a Doubao-account login), the account cannot run bots and must be replaced with a permitted Feishu account or company app. Feishu's cloud processes every prompt and mirrored message.
