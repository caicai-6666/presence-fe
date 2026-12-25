# 音频引擎与 WebSocket 线协议

> **适用范围：** 本文说明 `presence-sound.worklet.js`、`presence-client.js` 的核心运行机制，以及与配套后端仓库 `presence-be`（`src/presence/session.py`）对齐的 WebSocket 线协议。

---

## 1. AudioWorklet 双端音频处理

`presence-sound.worklet.js` 在浏览器独立音频线程注册两个处理器，并导出纯类供 Node 离线单元测试：

| 处理器 / 类 | 方向与采样率 | 关键行为 |
| --- | --- | --- |
| `presence-ear` / `Ear` | 上行：任意输入采样率 → `16kHz` | 基于预计算多相 sinc 滤波器 `Between` 重采样，按每 `20ms`（320 采样 / 640 字节）s16le PCM 输出；静音门控 `shut(on)` 清空滤波历史防止残留泄露 |
| `presence-mouth` / `Mouth` | 下行：`24kHz` → 任意输出采样率 | 接收带帧号 `number` 与音量系数 `gain` 的 24kHz PCM，在 `stop(before)` 时于 `5ms` 内淡出静音且无爆音；丢弃已过时帧；播放完成即回报 `played` |

`Between`、`Ear`、`Mouth` 在构造时预计算多相滤波器表和固定长度环形缓冲（`Ear` 4096 样本，`Mouth` 131072 样本），避免实时音频线程发生垃圾回收抖动。

---

## 2. 可靠性与回执机制

1. **统一递增序号**：上行 20ms 音频帧与 `mute`、`press`、`pace`、`gap`、`stop`、`seen` 控制消息共享单一递增序号 `n`。
2. **10 秒离线缓冲与 `gap` 标记**：内存队列最多保留 `500` 帧未确认麦克风 PCM（约 10 秒）；超出上限时将最早音频帧替换为 `{ n, type: "gap" }` 控制消息，提示后端该段语音丢失。
3. **20 秒 `ticket` 断线重连**：连接中断后在 `reconnect_grace_ms`（默认 `20000ms`）窗口内以指数退避（80ms 起，上限 1000ms）重连，发送 `{ type: "again", ticket, reached }`，并在收到服务端 `again(next)` 后从确认序号继续补发。
4. **心跳与死链检测**：后端每 2 秒发送 `got` 心跳；客户端超过 `5000ms` 未收到任何下行消息时主动断开并进入重连流程。
5. **真实播放回执**：
   - `played(number)`：仅在考虑 `outputLatency` / `baseLatency` 后的音频预计抵达扬声器时刻回报。
   - `stopped(before, number)`：被 `cut` 打断时立即回报停播界限及当时正在发声的帧号，并更新重连 `reached`。
   - `turned(part)`：音量系数 `volume` 变更实际生效后回报。
   - `placed`（Worklet 内部）：为嘴型时间轴 `speech` 提供帧真正入队时刻，并在播放漂移超过 40ms 时修正。
   - `read` 兜底：无声句按服务端给定 `ms` 展示字幕与 `silent` 提示，计时结束跳过对应帧并上报 `played`。

---

## 3. WebSocket 线协议

二进制帧统一采用小端序（Little-Endian）：

| 方向 | 头部格式 | 载荷 | 说明 |
| --- | --- | --- | --- |
| 客户端 → 服务端 | `<I`（uint32 `n`） | 16kHz 单声道 s16le PCM | 与带序号控制消息共用递增序列号 `n` |
| 服务端 → 客户端 | `<If`（uint32 `number`，float32 `gain`） | 24kHz 单声道 s16le PCM | `number` 为播报帧号，`gain` 为当前音量系数 |

JSON 控制消息（核心集合）：

| 方向 | `type` | 关键字段与用途 |
| --- | --- | --- |
| 服务端 → 客户端 | `hello` | `audio`（麦克风约束）、`reconnect_grace_ms`（重连宽限毫秒数） |
| 服务端 → 客户端 | `welcome` | `ticket`、`name`、`language` |
| 服务端 → 客户端 | `again` | `next`（重连确认，通知客户端从该序号继续补发） |
| 服务端 → 客户端 | `got` | `next`（批量确认与 2s 心跳） |
| 服务端 → 客户端 | `state` | `name`（`connecting`、`ready`、`listening`、`hearing`、`waiting`、`thinking`、`murmur`、`speaking`、`interrupted`、`muted`、`ended`） |
| 服务端 → 客户端 | `caption` | `side`（`mine` / `theirs`）、`text`、`final` |
| 服务端 → 客户端 | `speech` | `line`、`frame`、`skip`、`language`、`shapes` |
| 服务端 → 客户端 | `read` | `number`、`text`、`ms`（无声句文字兜底展示） |
| 服务端 → 客户端 | `cut` / `volume` | 立即清空 `before` 之前未播帧 / 调整音量系数 `part` |
| 服务端 → 客户端 | `notice` / `warn` | 房间提示（`noisy` / `unheard` / `null`）与需确认警告（`number`、`kind`） |
| 服务端 → 客户端 | `paused` / `over` | 暂停状态与结束原因（`left`、`gone`、`full`、`limit`、`deaf`、`stopped`、`fault`） |
| 客户端 → 服务端 | `begin` / `again` | 新建会话或携带 `{ ticket, reached }` 断线重连 |
| 客户端 → 服务端 | `mute` / `press` / `pace` / `gap` / `stop` / `seen` | 带 `n` 的控制指令（`pace.name` 为 `slow` / `normal` / `fast`） |
| 客户端 → 服务端 | `played` / `stopped` / `turned` / `known` | 不带 `n` 的实时播放回执与结束确认 |

> **双向同步约束：** 任何二进制帧头或 JSON 字段变更，必须同步更新本仓库（`presence-client.js`、`presence-client.d.ts`）与后端仓库 `presence-be`（`src/presence/session.py`），并执行双端测试。
