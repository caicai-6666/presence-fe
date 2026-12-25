# 文档撰写风格手册

> **适用范围：** 本手册适用于 `presence-fe/description/` 下的项目总览、协议说明、接入指南与规范文档。
>
> **目标：** 让关键边界、线协议契约与前端接入方式易于扫描、易于追溯，避免与源码及配套后端仓库 `presence-be` 漂移。

---

## 1. 命名与目录职责

| 位置 | 命名规则 | 职责 |
| --- | --- | --- |
| `description/` 顶层 | 固定三个文件 | `project.md`（定位与边界）、`documentation.md`（文档规范）、`readme.md`（统一导航） |
| `description/architecture/` | 小写 kebab-case | AudioWorklet 处理流水线、可靠性状态机与双端 WebSocket 线协议 |
| `description/capability/` | 小写 kebab-case | 包安装分发、Vue/React/HTML 接入与完整 API 参考 |
| `description/standard/` | 小写 kebab-case | 零依赖、鉴权、隐私与测试发包规范 |

- 所有 `description/` 下的文档文件名均为小写 kebab-case，不使用大写字母或下划线。
- 新增文档须按阅读目的归入对应子目录，并同步更新[文档导航](readme.md)。
- 同一规则或契约只保留一个权威主文档，其他文档通过相对链接引用。

---

## 2. 页面结构与表达约定

- 每个文件仅有一个一级标题（`#`）；主章节使用二级标题（`##`），独立大主题之间使用 `---` 分隔。
- 标题、正文、列表、表格、引用块和代码块之间保留一个空行。
- 强制要求、设计边界与风险提示使用引用块突出。
- 平行规则使用列表，对比信息使用表格，跨模块流程使用 `mermaid`（`flowchart LR` / `flowchart TD`），代码示例显式标注语言。
- 必须明确区分已实现行为、设计决策与待扩展能力。

---

## 3. 链接与审查清单

提交文档前确认：

- [ ] 文件位置与命名符合本手册。
- [ ] 所有相对链接与代码示例路径在仓库内部真实有效。
- [ ] `README.md`、`AGENTS.md` 与 `description/readme.md` 入口保持同步。
- [ ] 公开 API、回调签名、协议帧与默认参数与源码（`presence-client.js`、`presence-sound.worklet.js`）及 `.d.ts` 类型声明完全一致。
- [ ] 不包含任何真实凭据、真实用户语音/文本或宿主业务硬编码。
