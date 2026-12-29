# Big Fat Fish Remote Whip (BFF-RW)

Big Fat Fish Remote Whip (BFF-RW) adds a **BFF远程设置** section to Settings and a matching entry on the plugin's page. It runs a Feishu self-built application over the official long-connection transport and mirrors selected DSH sessions to a bound owner's private chat. It can also create such an app from a Feishu QR code.

## Setup

### QR setup (recommended)

1. Open **Settings → BFF远程设置** and click **扫码创建机器人** in the QR card.
2. Scan the QR code with mobile Feishu and approve the creation and permissions on the confirmation page. The plugin uses Feishu's official `registerApp` device-authorization flow to prefill the app name「大肥鱼远程鞭打」, its description, the `im:message:send_as_bot` / `im:message:p2p_msg:readonly` scopes, and the `im.message.receive_v1` event.
3. After you confirm, the plugin saves the returned App ID / App Secret, binds the scanning user's `open_id` as the only owner, and tries to enable **Connect via long connection** through the Feishu OpenAPI.
4. Once the panel reports success and the bot is online, open the bot's private chat in Feishu and send `/status` or a normal message. No `/bind` code is needed.

If the panel reports「未能自动开启事件长连接」, Feishu refused the automatic configuration. The credentials and owner binding are already saved and the bot stays disabled. Follow steps 1–4 of the manual setup below in the developer console (enable long connection, subscribe to the event, confirm permissions), then click **启用机器人** again in the panel.

### Manual setup

1. Create a Feishu enterprise self-built app with the bot capability.
2. Enable event subscription with **Connect via long connection** and subscribe to `im.message.receive_v1`.
3. Grant the bot permission to receive private messages and send messages as the app (`im:message:send_as_bot`, `im:message.p2p_msg:readonly`, or equivalent scopes available in the current Feishu console).
4. Publish a version of the app and make it available **only to your own Feishu account** (an important restriction before the allowlist is bound).
5. Open **Settings → BFF远程设置**, enter the App ID and App Secret, save and enable the bot, then generate a one-time binding code (eight digits, ten-minute lifetime) and send `/bind <code>` to the bot in a private chat.

Credentials are stored through DSH's credential store. The App Secret is never sent back to the settings page.

Clearing the local credentials also cancels any pending QR setup, stops the bot, and removes the owner binding so a new app can be bound cleanly.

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
- `/queue <text>` or `/steer <text>` — send with an explicit delivery mode.
- `/help` — show this list.

Plain text is sent to the current conversation. Only private messages from the bound user are processed.

## Limits

This version supports text input and synchronizes the assistant text, tool summaries, turn status, and reasoning when enabled. It does not yet upload images/files or render interactive approval cards. QR creation needs local access to Feishu's accounts service; if Feishu rejects the automatic event-subscription update, the long connection must be enabled manually in the developer console. Feishu's cloud processes every prompt and mirrored message.
