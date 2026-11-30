# Changelog

All notable changes to this project will be documented in this file.

## [0.2.0] - 2026-11-30

### Added
- Minimalist 2D branching conversation MCP App (`mcp_config.json`, `scripts/mcp-app-server.mjs`, `src/mcp-server.mjs`, `ui/dist/branch-chat.html`) with both side-pane (`aux_pane`) and full-page sidebar (`global`) entrypoints.
- Left minimalist dot-rail graph showing vertical mainline nodes, rightward continuous detail-branch chains, and independent unrelated side branches without text clutter.
- Physical context isolation engine (`src/tree/store.mjs`): mainline turns receive zero branch messages, detail chains inherit only up to their fork point plus prior turns in that chain, and unrelated branches stay completely isolated.
- Four explicit composer route controls (`自动判断`, `回到主线`, `向右分支`, `新增一条分支`) plus bidirectional user corrections (`拉回主线`, `挪去旁路`, `只摘 1 句结论回主线`, `删分支`).
- Pluggable AI backend (`src/tree/provider.mjs`) supporting local `claude-cli`, `codex-cli`, OpenAI-compatible HTTP APIs, and offline demo mode, paired with silent pre-delivery ChatLint auto-rewrite.
- Feature specification (`docs/BRANCH_CHAT_SPEC.md`) and full unit + MCP stdio integration test coverage (`test/tree-store.test.mjs`, `test/mcp-app.test.mjs`).

## [0.1.0] - 2026-11-29

### Added
- Native Antigravity plugin bundle (`plugin.json`, `hooks.json`, thin `rules/AGENTS.md`, `skills/chatlint/SKILL.md`).
- Isolated external core-task state machine (`src/state.mjs`, `state.json`) supporting `Fork & Drop` side-question separation and explicit `cherry-pick` decision promotion.
- Layer 1 deterministic linter (`src/linter.mjs`) with pluggable rules: `no-meta-leak`, `no-internal-jargon`, `anti-slop`, and `research-evidence`.
- Layer 2 stateless semantic verifier (`src/semantic-judge.mjs`, `config/rubric.json`) with code-enforced P0 veto supporting both zero-key Subagent judging and optional OpenAI-compatible HTTP endpoints.
- Lifecycle hook scripts (`SessionStart`, `PostToolUse`, `Stop`) with anti-infinite-loop retry budget protection (`src/stop-evaluator.mjs`, `src/gate.mjs`).
- Unified CLI (`scripts/cli.mjs`), global plugin installer (`scripts/install-global.mjs`), and automated unit + end-to-end hook test suite (`test/*.test.mjs`).
