# Big Fat Fish Remote Whip (BFF-RW)

Big Fat Fish Remote Whip (BFF-RW) adds a **BFF远程设置** section to Settings and a matching entry on the plugin's page. It runs a Feishu self-built application over the official long-connection transport and mirrors selected DSH sessions to a bound owner's private chat.

## Setup

1. Create a Feishu enterprise self-built app with the bot capability.
2. Enable event subscription with **Connect via long connection** and subscribe to `im.message.receive_v1`.
3. Grant the bot permission to receive private messages and send messages as the app (`im:message:send_as_bot`, `im:message.p2p_msg:readonly`, or equivalent scopes available in the current Feishu console).
4. Publish a version of the app and make it available **only to your own Feishu account** (an important restriction before the allowlist is bound).
5. Open **Settings → BFF远程设置**, enter the App ID and App Secret, save and enable the bot, then generate a one-time binding code (eight digits, ten-minute lifetime) and send `/bind <code>` to the bot in a private chat.

Credentials are stored through DSH's credential store. The App Secret is never sent back to the settings page.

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

This first version supports text input and synchronizes the assistant text, tool summaries, turn status, and reasoning when enabled. It does not yet upload images/files, render interactive approval cards, or create a Feishu app from a QR code. Feishu's cloud processes every prompt and mirrored message.
