---
name: chatlint
description: >-
  Runtime architecture workflow for clean, goal-anchored daily and research
  conversations. Use when executing strict core-task deliverables, isolating
  side questions from core state, or running pre-delivery deterministic and
  stateless semantic verification gates.
---

# ChatLint Runtime Workflow

ChatLint enforces output quality through **architecture and isolation** rather than piling prose corrections into conversation history.

> **CLI Script**: [cli.mjs](../../scripts/cli.mjs) — when installed globally, invoke from any workspace as:
> `CHATLINT_CLI="$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs"` (PowerShell / Bash / Zsh: `node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs" ...`).

## 1. Intake Triage: Separate Side-Questions from Core State

For each incoming user message:

- **Side-Question (`Fork & Drop`)**:
  - Answer directly and concisely.
  - If external lookup/file reading is required, delegate to an ephemeral `research` subagent so intermediate search logs never enter the main conversation.
  - Write **zero bytes** to `state.json`. Only if a side answer changes a core decision, promote a single concise sentence with:
    ```bash
    node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs" state cherry-pick --decision "<one-line locked decision>" --artifact-dir "<artifactDir>"
    ```
- **Core-Task Update (`Main State`)**:
  - Persist goal, milestone, constraints, and non-goals into `state.json`:
    ```bash
    node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs" state update \
      --goal "<P0 core goal>" \
      --milestone "<current milestone>" \
      --add-constraint "<hard constraint>" \
      --mode strict \
      --artifact-dir "<artifactDir>"
    ```

## 2. Clean Core Execution (`Clean Fork from state.json`)

For research reports, architectural plans, or any `strict` core deliverable:

1. Generate the clean task brief strictly from `state.json` (excluding UI chat history):
   ```bash
   node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs" state read --brief --artifact-dir "<artifactDir>"
   ```
2. Delegate drafting to a fresh Worker subagent receiving **only**:
   - The `state.json` brief
   - The exact deliverable scope for this turn
   - Required source files/references
3. Have the Worker write its output to `<artifactDir>/chatlint/drafts/current.draft.md` rather than replying directly.

## 3. Dual-Layer Pre-Delivery Gate

Before delivering the draft to the user:

### Layer 1 — Deterministic Linter (0 Token, Hard Check)
```bash
node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs" check \
  --file "<artifactDir>/chatlint/drafts/current.draft.md" \
  --mode strict \
  --artifact-dir "<artifactDir>"
```
- Fails deterministically on explicit meta-instruction leaks, internal jargon leakage, AI slop clichés, unresolved placeholders, or ungrounded research claims.
- Passing automatically issues a hashed `PASS` ticket into `gate.json`.
- If it fails, revise the draft inside the sandbox and re-run until `PASS`.

### Layer 2 — Stateless Semantic Verifier (`P0 > P1 > P2`)
1. Generate the zero-history judge prompt (contains only `state.json` + `config/rubric.json` + `draft`):
   ```bash
   node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs" judge-prompt \
     --file "<artifactDir>/chatlint/drafts/current.draft.md" \
     --artifact-dir "<artifactDir>"
   ```
2. Run a fresh, stateless Subagent with that exact prompt (or call `node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs" judge` if `CHATLINT_JUDGE_API_URL` & `CHATLINT_JUDGE_API_KEY` are configured).
3. Record and validate the judge's JSON verdict (P0 criteria enforce hard veto in code):
   ```bash
   node "$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs" verify-semantic \
     --file "<artifactDir>/chatlint/drafts/current.draft.md" \
     --verdict-file "<artifactDir>/chatlint/drafts/verdict.json" \
     --artifact-dir "<artifactDir>"
   ```
4. If semantic verification fails, fix only the cited spans inside the sandbox and re-run Layer 1 + Layer 2.

## 4. Squash Merge to Main Thread

Once both Layer 1 and Layer 2 pass, return **only** the clean final content to the user. Failed drafts and judge critiques remain discarded in the sandbox.

## 5. Circuit-Breaker Hooks (`hooks.json`)

- `SessionStart`: Automatically initializes `<artifactDir>/chatlint/state.json` and `gate.json`.
- `PostToolUse`: Automatically lints drafts written under `<artifactDir>/chatlint/drafts/`.
- `Stop`: Acts as a non-bypassable circuit breaker — checks outgoing replies in `fast` mode and enforces valid Layer 1 + Layer 2 gate tickets in `strict` mode (capped at `maxStopRetries` to prevent infinite loops).
