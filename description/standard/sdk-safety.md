# 安全、隐私与测试规范

> **适用范围：** 本规范约束 `presence-fe`（`@artisan/presence-web`）的依赖控制、鉴权边界、隐私保护、测试范围与发包前校验。

---

## 1. 零依赖与无宿主耦合红线

- **零运行时依赖**：`package.json` 严禁添加运行时 `dependencies`，避免污染宿主构建产物或引入供应链风险。
- **无业务硬编码**：源码（`presence-client.js`、`presence-sound.worklet.js`）不得出现特定宿主应用名称、遗留标识或业务文案。
- **不读取秘密或页面跳转参数**：禁止读取 `.env*`、URL fragment 令牌参数或执行跨站重定向。

---

## 2. 鉴权与隐私边界

- **同源受控连接**：客户端仅连接调用方显式传入的 `wsUrl`，由宿主应用通过同源 Cookie、会话或受控网关完成鉴权。
- **不记录语音与文本**：SDK 不向 `console`、`localStorage` 或第三方上报用户录音 PCM、转写字幕、助手回复正文或完整 `wsUrl`。
- **硬件及时释放**：调用 `stop()` 或会话结束时立即停止 `MediaStream` 音轨、淡出扬声器并延时关闭 `AudioContext`。

---

## 3. 测试覆盖与发包校验

`tests/` 目录下的离线测试使用 Node 内置测试运行器（`node --test`），无需浏览器或真实后端：

| 测试文件 | 验证重点 |
| --- | --- |
| `tests/sound.test.mjs` | `Ear` 44.1/48/96kHz → 16kHz 重采样滤波与静音门控、`Mouth` 播放精度、5ms 无爆音淡出、`stop` 丢帧保护 |
| `tests/client.test.mjs` | 直接连接 `wsUrl`、统一帧序号、500 帧离线缓冲与 `gap` 标记、`ticket` 重连、`played`/`turned`/`stopped`/`placed` 回执、无声句 `read` 兜底、缺失 `wsUrl` 校验以及无宿主耦合检查 |

每次提交或打包分发前，在 `presence-fe/` 目录下执行：

```bash
npm test
npm pack --dry-run
```

确认 `npm test` 全部通过（0 failed），且 `npm pack --dry-run` 仅包含 `package.json`、`presence-client.js`、`presence-client.d.ts`、`presence-sound.worklet.js`、`presence-sound.worklet.d.ts` 与 `README.md`。
