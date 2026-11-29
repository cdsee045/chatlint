#!/usr/bin/env node
import fs from "node:fs";
import { getRuntimeFiles, loadRulesConfig, resolveStateDir } from "../../src/paths.mjs";
import { evaluateStopHook } from "../../src/stop-evaluator.mjs";
import { extractLatestAssistantText } from "../../src/transcript.mjs";

async function main() {
  const raw = fs.readFileSync(0, "utf8").trim();
  const payload = raw ? JSON.parse(raw) : {};

  const stateDir = resolveStateDir({
    artifactDirectoryPath: payload.artifactDirectoryPath,
    conversationId: payload.conversationId,
    cwd: payload.cwd,
  });

  const assistantText =
    typeof payload.assistantText === "string"
      ? payload.assistantText
      : extractLatestAssistantText(payload.transcriptPath);

  const result = evaluateStopHook({
    stateDir,
    assistantText,
    lastUserInput: payload.lastUserInput || "",
    terminationReason: payload.terminationReason || "NO_TOOL_CALL",
    continuationActive: Boolean(payload.continuationActive),
    rulesConfig: loadRulesConfig(),
  });

  process.stdout.write(`${JSON.stringify(result.hookOutput)}\n`);
}

main().catch((err) => {
  try {
    const files = getRuntimeFiles(resolveStateDir());
    fs.appendFileSync(files.errorLogPath, `[Stop] ${new Date().toISOString()} ${err.message}\n`);
  } catch {
    // Fail open silently
  }
  process.stdout.write("{}\n");
});
