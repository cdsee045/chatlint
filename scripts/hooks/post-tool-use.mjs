#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { recordDeterministicResult } from "../../src/gate.mjs";
import { lintText } from "../../src/linter.mjs";
import { getRuntimeFiles, loadRulesConfig, resolveStateDir } from "../../src/paths.mjs";
import { readState } from "../../src/state.mjs";

async function main() {
  const raw = fs.readFileSync(0, "utf8").trim();
  const payload = raw ? JSON.parse(raw) : {};
  if (payload.error) {
    process.stdout.write("{}\n");
    return;
  }

  const targetPath =
    payload.toolCall?.args?.Path ||
    payload.toolCall?.args?.path ||
    payload.toolCall?.args?.TargetFile ||
    "";

  if (!targetPath || !fs.existsSync(targetPath)) {
    process.stdout.write("{}\n");
    return;
  }

  const stateDir = resolveStateDir({
    artifactDirectoryPath: payload.artifactDirectoryPath,
    conversationId: payload.conversationId,
    cwd: payload.cwd,
  });
  const files = getRuntimeFiles(stateDir);
  const resolvedTarget = path.resolve(targetPath);
  const isDraftFile =
    resolvedTarget.startsWith(path.resolve(files.draftsDir)) ||
    resolvedTarget.toLowerCase().endsWith(".draft.md");

  if (isDraftFile) {
    const draftText = fs.readFileSync(resolvedTarget, "utf8");
    const state = readState(stateDir);
    const rulesConfig = loadRulesConfig();
    const report = lintText(draftText, {
      mode: state.mode || "fast",
      state,
      lastUserInput: payload.lastUserInput || "",
      rulesConfig,
    });
    recordDeterministicResult(stateDir, {
      text: draftText,
      filePath: resolvedTarget,
      mode: state.mode || "fast",
      report,
    });
  }

  process.stdout.write("{}\n");
}

main().catch((err) => {
  try {
    const files = getRuntimeFiles(resolveStateDir());
    fs.appendFileSync(files.errorLogPath, `[PostToolUse] ${new Date().toISOString()} ${err.message}\n`);
  } catch {
    // Fail open silently
  }
  process.stdout.write("{}\n");
});
