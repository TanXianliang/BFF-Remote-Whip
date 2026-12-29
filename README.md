# 大肥鱼远程鞭打

**Big Fat Fish Remote Whip · BFF-RW**

一个运行在 DSH Desktop 里的飞书远程控制插件：把绑定的飞书私聊接入本地 DSH，实时查看并控制当前会话。

## 功能

- 通过飞书机器人私聊选择工作区、已有对话，或新建对话
- 向当前对话发送消息（queue / steer），停止当前轮次
- 实时同步助手输出、工具摘要、思考内容和轮次结果
- 查询状态，切换当前会话的模型、思考强度和权限预设
- 设置页「BFF远程设置」提供连接配置、控制用户绑定、当前会话和可用的模型/权限选择器
- 只处理绑定用户的私聊；App Secret 存于 DSH 凭据存储，不进入仓库或界面回显

## 安装

需要 DSH Desktop `^0.4.0-rc.1`（当前按 `0.4.0-rc.1` 开发）。

```powershell
git clone https://github.com/TanXianliang/BFF-Remote-Whip.git
cd BFF-Remote-Whip
npm install --omit=dev
```

然后在 DSH 的 **插件 → 添加插件 → 从本地目录安装** 选择本目录，或者由 Agent 使用 `plugin_manager` 安装该绝对路径。安装后打开 **设置 → BFF远程设置**。

## 飞书应用准备

1. 在飞书开放平台创建带机器人能力的**企业自建应用**，可用范围只设为你本人。
2. 事件订阅选择「使用长连接接收事件」，订阅 `im.message.receive_v1`。
3. 授予读取私聊消息、以应用身份发送消息的权限（例如 `im:message.p2p_msg:readonly`、`im:message:send_as_bot`，以当前控制台等价权限为准）。
4. 发布应用版本。
5. 在 DSH 的 **设置 → BFF远程设置** 填入 App ID / App Secret，保存并启用，生成 8 位绑定码，在与机器人的私聊中发送 `/bind <绑定码>`。

详细说明见 [中文文档](docs/DETAIL.zh.md) / [English docs](docs/DETAIL.md)。

## 手机命令

```text
/ws [编号|名称]             选择工作区
/sessions                  查看当前工作区对话
/use <编号|ID 前缀>         选择当前对话
/new                       新建对话
/status                    查看当前状态
/model [编号|provider model] 选择模型
/reasoning [编号|档位|default] 设置思考强度
/permission [编号|名称]      设置权限预设
/stop                      停止当前轮次
/queue <文字>               排队发送
/steer <文字>               steer 发送
/help                      显示帮助
```

普通文字消息会直接发送给当前选中的对话。

## 已知限制

- 第一版只处理文字消息，尚未支持图片/文件上传和可交互的审批/追问卡片。
- 真实飞书网络连接、凭据保存与消息收发需要配置真实 App 凭据后验证；本地测试见 `test/smoke.mjs`。
- 提示词和镜像内容会经过飞书服务器。

## 开发与测试

- `index.js`：Host 服务、飞书长连接、会话桥接
- `format.js`：文本和流式事件投影
- `client.js`：DSH 设置页
- `docs/DETAIL.zh.md`：配置与命令说明

```powershell
npm run check
npm test
```
