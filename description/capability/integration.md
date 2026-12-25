# 前端宿主接入指南

> **前置阅读：** 请先阅读[项目目标与边界](../project.md)与[音频引擎与 WebSocket 线协议](../architecture/protocol.md)。

---

## 1. 安装与分发方式

| 场景 | 命令 / 方式 | 说明 |
| --- | --- | --- |
| 本地平级目录联调 | `npm install file:../presence-fe` | 修改 SDK 后立即生效，适合前后端分离本地联调 |
| 离线 / 内网 tarball | 在 `presence-fe/` 执行 `npm pack`，宿主安装 `.tgz` | 零制品库依赖，版本可锁定 |
| 私有 npm 仓库 | 移除 `package.json` 的 `"private": true` 后发布安装 | 适合多团队正式分发 |

---

## 2. 不同前端框架加载 `workletUrl`

浏览器 `audioWorklet.addModule(workletUrl)` 需要一个独立可访问的脚本 URL，不能内联进主 bundle：

- **Vue 3 / React + Vite**：

```javascript
import { createPresenceClient } from "@artisan/presence-web";
import workletUrl from "@artisan/presence-web/worklet?url";

const client = createPresenceClient({
  wsUrl: "wss://your-host.example/ws/voice",
  workletUrl,
  appName: "你的应用名称",
  language: "zh",
  onState: (state) => console.log(state),
  onCaption: (side, text, isFinal) => console.log(side, text, isFinal),
  onSpeechLips: (speech) => console.log(speech),
  onLevel: (micLevel, speakerLevel) => console.log(micLevel, speakerLevel),
  onNotice: (kind) => console.log(kind),
  onWarning: ({ kind, number, message, quiet, dismiss }) => {
    // 交由宿主 UI 渲染；确认时调用 dismiss() 或 client.ackWarning(number)
  },
  onPaused: (on) => console.log(on),
  onEnded: (why) => console.log(why),
});
```

- **原生 HTML / 非打包环境**：将 `presence-sound.worklet.js` 托管到静态目录（如 `/static/presence-sound.worklet.js`），并在创建客户端时显式传入 `workletUrl: "/static/presence-sound.worklet.js"`。

---

## 3. 配置项与回调（`PresenceClientOptions`）

完整 TypeScript 类型见 [`presence-client.d.ts`](../../presence-client.d.ts)：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `wsUrl` | `string` | 是 | 宿主后端 WebSocket 地址；缺失时抛出 `TypeError` |
| `workletUrl` | `string \| URL` | 否 | `presence-sound.worklet.js` 访问地址，默认相对模块路径解析 |
| `appName` | `string` | 否 | 用于提示文案中的宿主应用名称 |
| `language` | `"zh" \| "en"` | 否 | 初始提示语言；未传时自动依据 `document`/`navigator` 推断 |
| `onState` | `(state) => void` | 否 | 会话状态变化回调 |
| `onCaption` | `(side, text, final) => void` | 否 | 字幕更新（`side` 为 `"mine"` 或 `"theirs"`） |
| `onSpeechLips` | `(speech \| null) => void` | 否 | 嘴型时间轴数据；收到 `cut` 打断时回调 `null` |
| `onLevel` | `(micLevel, speakerLevel) => void` | 否 | 归一化响度 `[0, 1]`（按动画帧频率回调） |
| `onNotice` | `(kind \| null) => void` | 否 | 房间与连接提示（如 `noisy`、`unheard`、`blocked`、`lost`、`back`） |
| `onWarning` | `(warning) => void` | 否 | 需关注或确认的警告；提供 `kind`、`number`、`message`、`quiet`、`dismiss()` |
| `onPaused` | `(on) => void` | 否 | 会话暂停状态变化 |
| `onEnded` | `(why) => void` | 否 | 会话结束回调及结束原因 |

> **兜底提示：** 若未传入 `onWarning` 且存在浏览器 `document.body`，SDK 会渲染一个极简内置 DOM 提示条；传入 `onWarning` 时完全交由宿主 UI 渲染。

---

## 4. 客户端方法（`PresenceClient`）

| 成员 | 说明 |
| --- | --- |
| `busy`（只读） | 会话与底层连接/定时器尚未完全销毁时为 `true` |
| `start()` | 初始化 `AudioContext`、加载 Worklet 并建立 WebSocket 连接 |
| `stop()` | 停止采播音，向后端发送 `stop` 并等待未发送数据完成确认 |
| `mute(on)` | 静音或恢复麦克风上行（静音同时清空采音门控缓冲） |
| `hold(on)` | 静音状态下的按键说话（Push-to-Talk）临时开麦 |
| `pace(name)` | 设置播报语速偏好（`"slow"` / `"normal"` / `"fast"`） |
| `ackWarning(number)` | 确认指定编号的服务端警告并发送 `seen` |
