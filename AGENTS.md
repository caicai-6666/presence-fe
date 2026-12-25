# 项目开发规范

> 本文件适用于 `presence-fe`（`@artisan/presence-web` 浏览器前端 SDK）中的所有代码开发、修改和功能扩展（配套 Python 后端核心库位于独立仓库 `presence-be`）。

---

## 开发前必读

> **强制要求：** 在开始任何正式开发工作前，必须先阅读 [`description/project.md`](description/project.md) 以及 [`description/readme.md`](description/readme.md)。

`@artisan/presence-web` 的核心定位是**零运行时依赖、框架无关**的轻量浏览器语音 SDK，具有以下硬边界：

- **零运行时依赖**：`package.json` 不引入 `dependencies`，保持纯 ESM、可直接被 Vue / React / Vite / 原生 HTML 引入。
- **零业务硬编码**：不绑定任何具体宿主应用名称、文案、形象、域名或路由鉴权方式；显示名称（`appName`）、语言提示（`language`）与连接地址（`wsUrl`）均在调用时传入。
- **零鉴权接管与重定向**：不读取 URL fragment 跳转参数，不执行跨站重定向，不植入私有令牌字段；鉴权完全由宿主在 `wsUrl` 所在同源 Cookie 或受控参数中完成。
- **零内容日志**：禁止打印或上报用户录音 PCM、转写字幕、助手回复正文或 `wsUrl` 查询令牌。

---

## 架构与目录结构

```text
presence-fe/
├── package.json                  # @artisan/presence-web 包清单与导出映射
├── presence-client.js            # WebSocket 客户端、统一帧序号、10s 缓冲、20s 重连与回执
├── presence-client.d.ts          # 主客户端 TypeScript 类型声明
├── presence-sound.worklet.js     # AudioWorklet（presence-ear 16k 采音 / presence-mouth 24k 播音）
├── presence-sound.worklet.d.ts   # AudioWorklet 导出类 TypeScript 类型声明
├── description/                  # 正式文档体系
└── tests/                        # Node 内置测试（client.test.mjs / sound.test.mjs）
```

开发约束：

1. **线协议双向一致**：修改 `presence-client.js` 的 WebSocket 二进制帧头（上行 `<I` + 16kHz PCM，下行 `<If` + 24kHz PCM）或 JSON 控制消息（`hello`、`welcome`、`begin`、`again`、`got`、`state`、`caption`、`speech`、`read`、`cut`、`volume`、`notice`、`warn`、`paused`、`over`、`played`、`stopped`、`turned`、`known`、`seen`、`mute`、`press`、`pace`、`gap`、`stop`）时，必须与配套后端仓库 `presence-be`（`src/presence/session.py`）同步更新并执行双端协议测试。
2. **音频线程零分配与低延迟**：`presence-sound.worklet.js` 运行在浏览器音频线程，不得执行异步 I/O、网络请求或无界内存分配；停止播音必须保持 5ms 内淡出无爆音。
3. **类型声明同步**：新增或变更公开函数、选项、回调签名、返回值或 Worklet 导出类时，必须同步更新 `presence-client.d.ts` / `presence-sound.worklet.d.ts`。
4. **无宿主污染**：单元测试须持续校验源码不包含遗留业务名称或耦合标识符。
5. **任务完成后说明改动**：完成任务后，必须在最终回复中列出本次新增、修改或删除的文件路径，并说明各文件中改动的具体位置、改动内容及目的；同时说明实际执行的验证命令与结果（包含通过数、失败数与错误数），未执行验证时明确注明。

---

## 功能文档要求

> **同步维护：** 每完成一个公开 API、协议字段、导出映射或安全边界变更，必须同步更新 `description/` 下对应的文档与 [`description/readme.md`](description/readme.md) 导航。

文档命名、分层、排版和链接维护必须遵循 [`description/documentation.md`](description/documentation.md)。

- `description/project.md`：项目定位、硬边界、目录总览与协作图。
- `description/architecture/protocol.md`：AudioWorklet 双端处理、可靠性机制与 WebSocket 线协议。
- `description/capability/integration.md`：安装分发方式、框架接入与完整 API 参考。
- `description/standard/sdk-safety.md`：零依赖、鉴权、隐私与测试发布校验规范。

---

## 校验与测试命令

在 `presence-fe/` 目录下执行：

```bash
# 运行前端 SDK 单元测试（Node 内置测试运行器，离线）
npm test

# 预览打包产物白名单（确认仅包含发布必需文件）
npm pack --dry-run
```
