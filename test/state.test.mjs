import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  cherryPickDecision,
  formatCleanBrief,
  initState,
  readState,
  resetState,
  setMode,
  updateState,
} from "../src/state.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chatlint-state-"));
}

test("state lifecycle isolates core state and deduplicates constraints/decisions", () => {
  const dir = makeTempDir();
  try {
    const initial = initState(dir, { conversationId: "conv-1", mode: "fast" });
    assert.equal(initial.mode, "fast");
    assert.equal(initial.revision, 0);

    // Idempotent re-init keeps existing fields
    updateState(dir, {
      coreGoal: "实现 chatlint v1 运行时架构",
      currentMilestone: "先完成运行时门禁闭环",
      addConstraints: ["主要使用本地 Agent", "通过架构限制而非堆积上下文"],
      addNonGoals: ["暂不开发离线进化管线"],
      mode: "strict",
    });

    const afterReinit = initState(dir, { conversationId: "conv-1", mode: "fast" });
    assert.equal(afterReinit.mode, "strict");
    assert.equal(afterReinit.coreGoal, "实现 chatlint v1 运行时架构");

    // Cherry-pick a single concise decision from a side branch
    const afterPick = cherryPickDecision(dir, "采用全局 Plugin（薄 AGENTS.md + hooks.json + skills）");
    assert.equal(afterPick.lockedDecisions.length, 1);

    // Duplicate cherry-pick is deduplicated
    const afterDup = cherryPickDecision(dir, "采用全局 Plugin（薄 AGENTS.md + hooks.json + skills）");
    assert.equal(afterDup.lockedDecisions.length, 1);

    const brief = formatCleanBrief(readState(dir));
    assert.match(brief, /Core Goal \(P0\): 实现 chatlint v1 运行时架构/);
    assert.match(brief, /Locked Decisions:/);
    assert.match(brief, /Non-Goals/);

    // Mode toggle & reset
    const fastState = setMode(dir, "fast");
    assert.equal(fastState.mode, "fast");

    const reset = resetState(dir);
    assert.equal(reset.coreGoal, "");
    assert.equal(reset.lockedDecisions.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
