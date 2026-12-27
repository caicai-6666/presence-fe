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
| `protocols` | `PresenceWebSocketProtocols` | 否 | 可选 WebSocket 子协议（`Sec-WebSocket-Protocol`），支持非空字符串、非空字符串数组，或同步/异步工厂函数 |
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

### WebSocket 子协议与异步重连票据（`protocols`）

宿主可将短时票据或协议版本通过 `protocols` 经 `Sec-WebSocket-Protocol` 传入，避免把凭据放进 `wsUrl` 查询参数：

```javascript
// 方式一：静态字符串或字符串数组（SDK 会做拷贝隔离）
const staticClient = createPresenceClient({
  wsUrl: "wss://your-host.example/ws/voice",
  protocols: ["voice.v1"],
});

// 方式二：同步 / 异步票据工厂（首次连接与每次自动重连均重新调用）
const ticketClient = createPresenceClient({
  wsUrl: "wss://your-host.example/ws/voice",
  protocols: async () => {
    const res = await fetch("/api/voice/ticket", { method: "POST", credentials: "same-origin" });
    if (!res.ok) throw new Error("ticket request failed");
    const { ticket } = await res.json();
    return ["voice.v1", `ticket.${ticket}`];
  },
});
```

- **向后兼容**：未传入 `protocols` 时仍以单参数调用 `new WebSocket(wsUrl)`。
- **输入校验与拷贝**：静态字符串须非空（去除空白后长度大于 0），静态数组须非空且每项为非空字符串；非法静态值在创建客户端时立即抛出脱敏 `TypeError`，合法数组在构造与每次建连时拷贝传递。
- **宽限期计时与超时放弃**：等待异步 `protocols()` 工厂的耗时计入重连宽限期 `reconnect_grace_ms`（首次连接计入 `4000ms` 首连窗口）。超时后立即执行放弃收尾（释放麦克风、延时关闭 `AudioContext`、清理定时器、回调 `onEnded` 并置 `busy = false`），后续迟到的 resolve / reject 均被丢弃且不会再建连或重试。
- **连接代际与 `stop()` 离线收尾策略**：调用 `stop()` 时会立即递增内部代际号，废弃停止前所有未决的 `protocols()` Promise（无论后续 resolve 或 reject 均直接丢弃，不复用旧票据建连也不触发额外重试）。若会话尚未开始（`!begun`）或无会话票据（`!ws && !ticket`），立即结束；若会话已开始、持票据且当前断线并仍在剩余宽限期内，会另起一次新代际的受控收尾连接重新调用 `protocols()` 取新票据补发 `again` 与 `stop`（受剩余宽限期与收尾超时双重约束）；若已超宽限期或收尾超时则直接放弃，不再新建连接。
- **异常脱敏与隐私边界**：工厂抛错、reject 或返回非法值时不会产生未捕获 Promise Rejection，在剩余宽限期内按退避进入既有重试/放弃状态机；SDK 严禁将 `protocols` 或票据写入 `console`、`localStorage` 或警告文案。

---

## 4. 客户端方法（`PresenceClient`）

| 成员 | 说明 |
| --- | --- |
| `busy`（只读） | 会话与底层连接/定时器尚未完全销毁时为 `true` |
| `start()` | 初始化 `AudioContext`、加载 Worklet 并建立 WebSocket 连接 |
| `stop()` | 幂等停止采播音并废弃未决旧取票；若已开始且持票据离线并仍在宽限期内，则另起新代际受控收尾连接重新取票补发 `again` 与 `stop`，否则立即结束或放弃 |
| `mute(on)` | 静音或恢复麦克风上行（静音同时清空采音门控缓冲） |
| `hold(on)` | 静音状态下的按键说话（Push-to-Talk）临时开麦 |
| `pace(name)` | 设置播报语速偏好（`"slow"` / `"normal"` / `"fast"`） |
| `ackWarning(number)` | 确认指定编号的服务端警告并发送 `seen` |
