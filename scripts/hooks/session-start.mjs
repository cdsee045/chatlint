#!/usr/bin/env node
import fs from "node:fs";
import { initGate } from "../../src/gate.mjs";
import { getRuntimeFiles, loadRulesConfig, resolveStateDir } from "../../src/paths.mjs";
import { initState } from "../../src/state.mjs";

async function main() {
  const raw = fs.readFileSync(0, "utf8").trim();
  const payload = raw ? JSON.parse(raw) : {};
  const rulesConfig = loadRulesConfig();

  const stateDir = resolveStateDir({
    artifactDirectoryPath: payload.artifactDirectoryPath,
    conversationId: payload.conversationId,
    cwd: payload.cwd,
  });

  initState(stateDir, {
    conversationId: payload.conversationId || "default",
    mode: rulesConfig.defaultMode || "fast",
  });
  initGate(stateDir);

  process.stdout.write("{}\n");
}

main().catch((err) => {
  try {
    const files = getRuntimeFiles(resolveStateDir());
    fs.appendFileSync(files.errorLogPath, `[SessionStart] ${new Date().toISOString()} ${err.message}\n`);
  } catch {
    // Fail open silently
  }
  process.stdout.write("{}\n");
});
