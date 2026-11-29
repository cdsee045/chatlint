# Changelog

All notable changes to this project will be documented in this file.

## [0.1.0] - 2026-11-29

### Added
- Native Antigravity plugin bundle (`plugin.json`, `hooks.json`, thin `rules/AGENTS.md`, `skills/chatlint/SKILL.md`).
- Isolated external core-task state machine (`src/state.mjs`, `state.json`) supporting `Fork & Drop` side-question separation and explicit `cherry-pick` decision promotion.
- Layer 1 deterministic linter (`src/linter.mjs`) with pluggable rules: `no-meta-leak`, `no-internal-jargon`, `anti-slop`, and `research-evidence`.
- Layer 2 stateless semantic verifier (`src/semantic-judge.mjs`, `config/rubric.json`) with code-enforced P0 veto supporting both zero-key Subagent judging and optional OpenAI-compatible HTTP endpoints.
- Lifecycle hook scripts (`SessionStart`, `PostToolUse`, `Stop`) with anti-infinite-loop retry budget protection (`src/stop-evaluator.mjs`, `src/gate.mjs`).
- Unified CLI (`scripts/cli.mjs`), global plugin installer (`scripts/install-global.mjs`), and automated unit + end-to-end hook test suite (`test/*.test.mjs`).
