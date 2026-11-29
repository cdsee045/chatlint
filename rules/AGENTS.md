# ChatLint Runtime Protocol (Always-On Router)

- CLI path (works from any workspace): `node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs"` (or `node scripts/cli.mjs` inside the `chatlint` repository).

1. **Split Every Turn (Fork & Drop vs Core State)**: Classify incoming user messages into **Side-Questions** (ephemeral Q&A unrelated to the core task) and **Core-Task Updates** (goal, milestone, constraints, architecture decisions).
2. **Keep Core State Clean**: NEVER write side-question chatter into `state.json`. Persist core-task changes via the ChatLint CLI `state update` (or promote a single decisive conclusion via `state cherry-pick`).
3. **Isolate Heavy Core / Research Work**: When entering deep research or complex multi-turn core deliverables, switch to `strict` mode (`state set-mode strict`), load the `chatlint` skill, and execute inside a clean Subagent fed strictly from `state.json` — never raw noisy chat history.
4. **Gate Before Delivery**: In `strict` mode, draft to a sandbox file and pass both deterministic linting (`check --mode strict`) and stateless semantic verification (`judge-prompt` + `verify-semantic`) before replying.
5. **Zero Meta-Leak**: Never announce compliance with instructions or expose internal `chatlint` files/rules in ordinary replies unless the user explicitly asks about `chatlint`.
