# `@artisan/presence-web` 前端 SDK

> **核心定位：** 零运行时依赖、框架无关的浏览器实时语音 SDK，与配套 Python 后端库 `presence`（独立仓库 `presence-be`）通过统一的 WebSocket 线协议配合工作。

`@artisan/presence-web` 将浏览器端的麦克风 16kHz 采集与重采样、扬声器 24kHz 播音与 5ms 无爆音淡出打断、统一帧序号、断线 10 秒离线缓冲、20 秒 `ticket` 自动重连以及精确播报回执封装为可直接引入的 ESM 包。宿主前端只需传入受控 `wsUrl` 与业务回调即可接入任意 Vue、React 或原生 HTML 应用。

---

## 硬边界

- **零运行时依赖**：`package.json` 不包含第三方 `dependencies`，无需编译构建即可被现代前端打包器或浏览器直接加载。
- **零业务硬编码**：不绑定特定宿主应用名称、文案、形象、域名或界面样式；`appName` 与 `language` 均由调用方传入。
- **零鉴权接管与重定向**：不读取 URL fragment 跳转参数，不执行跨站重定向；鉴权由宿主在同源 `wsUrl` 或 Cookie 上完成。
- **零内容日志**：不打印、持久化或上报用户音频 PCM、转写文本或回复正文。

---

## 目录总览

| 路径 | 职责 |
| --- | --- |
| `package.json` | `@artisan/presence-web` 包清单、`exports`（`.` 与 `./worklet`）、类型入口与发布白名单 |
| `presence-client.js` | `createPresenceClient(...)`：WebSocket 会话、统一序号、离线缓冲、重连与回执 |
| `presence-client.d.ts` | 主客户端完整 TypeScript 类型声明 |
| `presence-sound.worklet.js` | `AudioWorkletProcessor`（`presence-ear` 采音 / `presence-mouth` 播音），并导出 `Between`、`Ear`、`Mouth` |
| `presence-sound.worklet.d.ts` | `AudioWorklet` 导出类的 TypeScript 类型声明 |
| `tests/` | Node 内置离线单元测试（`client.test.mjs`、`sound.test.mjs`） |
| `description/` | 正式文档体系（架构协议、接入指南与安全规范） |

---

## 与后端仓库协作关系

```mermaid
flowchart LR
    HOST["宿主前端 (Vue / React / HTML)"] --> CLIENT["createPresenceClient (presence-client.js)"]
    CLIENT <--> WORKLET["AudioWorklet (presence-ear / presence-mouth)"]
    CLIENT <--> WS["WebSocket (二进制 PCM + JSON 控制帧)"]
    WS <--> BE["presence 后端核心库 (presence-be / session.py)"]
```

---

## 下一步阅读

- 了解 `AudioWorklet` 采播音、离线缓冲、重连与双端 WebSocket 线协议，见[音频引擎与 WebSocket 线协议](architecture/protocol.md)。
- 了解安装方式、框架接入与全部 API 参数，见[前端宿主接入指南](capability/integration.md)。
- 查看安全、隐私、无耦合检查与发包前校验要求，见[安全、隐私与测试规范](standard/sdk-safety.md)。
