# ChatLint

> Architecture-driven runtime linter, clean-context state isolator, and lifecycle hook gate for local AI agents.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18.0-green.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#)

**ChatLint** 把“AI 防错与审核”从易失的对话上下文中抽离出来，通过 **外部纯净状态机 + 双层输出门禁（确定性 Linter + 无状态语义评委）+ 宿主生命周期 Hook 保险丝**，解决日常对话与研究对话中常见的上下文污染、细节劫持核心目标、指令元泄露和 AI 套话（Slop）问题。

---

## 核心设计理念

1. **架构约束替代上下文堆砌**：不在 `AGENTS.md` 或聊天历史里无限追加“不要 xxx”，而是通过脚本规则、隔离沙盒和 Hook 强门禁实现机械防错。
2. **双分支隔离模型**：
   - **旁路问题（`Fork & Drop`）**：与主线无关的问答不写入核心状态主线，0 字节残留。
   - **核心任务（`Clean Fork + Squash Merge`）**：核心状态外置到 `state.json`，重度研究/产出在干净子上下文里完成草稿与多轮过检，仅将最终成品合回主对话。
3. **双层 Linter 分工**：
   - **Layer 1 确定性规则引擎（0 Token）**：拦截显性指令元泄露、内部术语泄露、AI 寒暄/水词、研究模式占位符与无依据断言。
   - **Layer 2 无状态语义评委（`P0 > P1 > P2`）**：仅接收 `state.json + rubric.json + draft`，按代码级 P0 一票否决校验核心目标对齐与隐性元说明。
4. **生命周期 Hook 兜底防绕过**：通过 `hooks.json` 在 `SessionStart`、`PostToolUse`、`Stop` 节点由宿主引擎硬触发，内置最大重试上限（默认 2 次）防死循环。

---

## 运行时架构

```text
[聊天界面 UI]       ── 旁路提问+简答 ── 闲聊 ── 核心指令 ── 最终成品（仅交互面板）
                                                  │              ▲
[状态主线 state.json] ════════════════════════════▼══════════════│══（纯净主干，零旁路污染）
                                   (必要时仅 cherry-pick 1 句锁定决策)
                                                  │              │
[沙盒 Worker 分支]                                └─► draft.md ──► Layer 1 确定性 Linter
                                                                        │ (PASS 写入 gate.json)
                                                                        ▼
                                                                   Layer 2 无状态语义评委 (P0 否决)
                                                                        │ (PASS)
                                                                        ▼
[hooks.json Stop 保险丝] ◀─────────────────────────── 核验凭证并 Squash 成品回主线
```

---

## 目录结构

```text
chatlint/
├── plugin.json                  # Antigravity 原生插件清单
├── hooks.json                   # SessionStart / PostToolUse / Stop 生命周期钩子
├── rules/
│   └── AGENTS.md                # 极薄常驻路由协议（不堆砌细则）
├── skills/
│   └── chatlint/SKILL.md        # 核心任务沙盒与双层过检操作手册
├── config/
│   ├── default-rules.json       # Layer 1 确定性规则配置与重试上限
│   └── rubric.json              # Layer 2 语义审核标准（P0/P1/P2，预算上限 8 条）
├── src/
│   ├── paths.mjs                # 会话状态目录与配置加载
│   ├── state.mjs                # 外部核心状态机（state.json）
│   ├── gate.mjs                 # 门禁凭证与重试计数（gate.json）
│   ├── linter.mjs               # Layer 1 确定性检查器编排
│   ├── semantic-judge.mjs       # Layer 2 无状态语义评委与 P0 硬否决
│   ├── stop-evaluator.mjs       # Stop Hook 裁决引擎
│   ├── transcript.mjs           # 多格式 transcript.jsonl 容错解析
│   └── rules/                   # 可插拔确定性规则模块
├── scripts/
│   ├── cli.mjs                  # 统一命令行工具
│   ├── install-global.mjs       # 一键安装到全局插件目录
│   └── hooks/                   # SessionStart / PostToolUse / Stop 执行脚本
└── test/                        # Node 原生单元测试与 Hook 端到端闭环测试
```

---

## 快速开始

### 环境要求

- Node.js `>= 18.0.0`（零第三方依赖，跨 Windows / macOS / Linux 运行）

### 1. 运行环境自检与测试

```bash
npm run doctor
npm test
```

### 2. 安装为本地 Agent 全局插件（所有对话自动生效）

```bash
npm run install:global
```

该命令会将 `chatlint` 安装至 `~/.gemini/config/plugins/chatlint/`，新开会话即可自动挂载：
- `hooks.json` 自动初始化会话状态并启用输出门禁；
- `rules/AGENTS.md` 自动激活极薄路由协议；
- `skills/chatlint/SKILL.md` 在进入严格研究/核心任务时按需加载。

如需卸载全局安装：

```bash
npm run uninstall:global
```

---

## CLI 使用示例

```bash
# 1. 初始化并更新外部核心状态（仅写核心任务，不写旁路问答）
node scripts/cli.mjs state update \
  --goal "评估 SQLite WAL 与 DuckDB 的本地分析性能边界" \
  --milestone "输出带实测依据的选型结论" \
  --add-constraint "区分实测事实与合理推断" \
  --mode strict

# 2. 若旁路问题产生了改变核心方向的结论，仅 cherry-pick 1 句进入主线
node scripts/cli.mjs state cherry-pick --decision "仅面向单机场景，不考虑分布式集群"

# 3. 为干净 Worker 导出纯净任务简报（不含聊天杂草）
node scripts/cli.mjs state read --brief

# 4. 对草稿执行 Layer 1 确定性检查（通过自动写入 gate.json 凭证）
node scripts/cli.mjs check --file draft.md --mode strict

# 5. 生成无状态 Layer 2 语义评委提示词（Subagent 模式，无需额外 API Key）
node scripts/cli.mjs judge-prompt --file draft.md

# 6. 校验并记录语义评委 JSON 裁决（代码层强制执行 P0 一票否决）
node scripts/cli.mjs verify-semantic --file draft.md --verdict-file verdict.json

# 可选：若配置了 OpenAI 兼容评委 API，可直接一键调用 Layer 2
# CHATLINT_JUDGE_API_URL=... CHATLINT_JUDGE_API_KEY=... CHATLINT_JUDGE_MODEL=...
node scripts/cli.mjs judge --file draft.md
```

---

## 内置规则说明

### Layer 1（确定性规则，`config/default-rules.json`）

| 规则 ID | 生效模式 | 拦截目标 |
| :--- | :--- | :--- |
| `no-meta-leak` | `fast`, `strict` | “按照你的要求…”、自我汇报式合规说明、元注脚、预告表演式开场（自动跳过代码块） |
| `no-internal-jargon` | `fast`, `strict` | 意外泄露 `state.json`、`gate.json`、`chatlint` 等内部组件名（当用户明确讨论该主题时自动放行） |
| `anti-slop` | `fast`, `strict` | 讨好式开场白、“作为AI”自指套话、空洞过渡水词（`strict` 模式零容忍） |
| `research-evidence` | `strict` | 过短敷衍回复、未完成占位符（`TODO`/`[待补充]`）、缺少来源或假设边界标注的数据/研究断言 |

### Layer 2（语义 Rubric，`config/rubric.json`）

| 条款 ID | 优先级 | 说明 |
| :--- | :--- | :--- |
| `p0-goal-alignment` | `P0 [VETO]` | 是否紧扣 `state.json` 核心目标，防止次要细节劫持主线 |
| `p0-no-meta-instruction-leak` | `P0 [VETO]` | 兜底拦截词面正则之外的隐性指令复述与预告表演 |
| `p1-signal-and-rigor` | `P1` | 信息增量、事实与推论分离、边界条件完整度 |
| `p2-clean-delivery` | `P2` | 结构清晰克制，与 P0 冲突时无条件服从 P0 |

---

## 路线图

- **v0.1.0**：完成运行时架构核心闭环（外部状态机、双层 Linter、无状态语义评委、`hooks.json` 物理门禁与完整单测）。
- **v0.2.0（当前版本）**：新增极简原生风格 **二维树状分支对话 MCP App 面板**（支持右侧边栏与左侧全屏打开；左侧纯圆点脉络、竖向主线、向右连续延展细节分支、物理级上下文隔离、四大落点开关与多模型后端）。
- **v0.3.0（规划中）**：离线痛点驯化管道（`painpoint-tuner`）、Golden Eval 回归测试集（防误杀正例）与规则库自动除草。

---

## 贡献与开源协议

欢迎参考 [CONTRIBUTING.md](./CONTRIBUTING.md) 提交新规则与改进建议。本项目基于 [MIT License](./LICENSE) 开源。
