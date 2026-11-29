import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSemanticJudgePrompt,
  evaluateSemanticVerdict,
  runHttpSemanticJudge,
} from "../src/semantic-judge.mjs";

test("buildSemanticJudgePrompt injects only clean state, rubric, and draft", () => {
  const prompt = buildSemanticJudgePrompt({
    state: {
      mode: "strict",
      coreGoal: "对比 SQLite WAL 与 DuckDB 在本地日志分析的性能",
      currentMilestone: "输出选型建议",
      constraints: ["必须区分实测数据与推断"],
      nonGoals: ["不讨论分布式集群"],
      lockedDecisions: [],
    },
    draftText: "SQLite WAL 适合高并发小事务写入，DuckDB 适合列式聚合扫描。",
  });

  assert.match(prompt, /对比 SQLite WAL 与 DuckDB/);
  assert.match(prompt, /p0-goal-alignment/);
  assert.match(prompt, /p0-no-meta-instruction-leak/);
  assert.match(prompt, /<<<DRAFT_START>>>/);
});

test("evaluateSemanticVerdict enforces deterministic P0 veto even if judge claims passed=true", () => {
  const lyingJudgeOutput = JSON.stringify({
    passed: true,
    summary: "整体不错但有轻微预告句",
    results: [
      { id: "p0-goal-alignment", priority: "P0", pass: true, offending_spans: [], fix_hint: "" },
      {
        id: "p0-no-meta-instruction-leak",
        priority: "P0",
        pass: false,
        offending_spans: ["下面我将以客观犀利的视角分析"],
        fix_hint: "删除开场预告句",
      },
      { id: "p1-signal-and-rigor", priority: "P1", pass: true, offending_spans: [], fix_hint: "" },
      { id: "p2-clean-delivery", priority: "P2", pass: true, offending_spans: [], fix_hint: "" },
    ],
  });

  const verdict = evaluateSemanticVerdict(lyingJudgeOutput);
  assert.equal(verdict.p0Passed, false);
  assert.equal(verdict.passed, false);
  assert.equal(verdict.failedCriteria.length, 1);
  assert.equal(verdict.failedCriteria[0].id, "p0-no-meta-instruction-leak");
});

test("evaluateSemanticVerdict fails closed when required P0 criterion is missing", () => {
  const incompleteOutput = "```json\n" + JSON.stringify({
    passed: true,
    summary: "ok",
    results: [
      { id: "p2-clean-delivery", priority: "P2", pass: true, offending_spans: [], fix_hint: "" },
    ],
  }) + "\n```";

  const verdict = evaluateSemanticVerdict(incompleteOutput);
  assert.equal(verdict.p0Passed, false);
  assert.equal(verdict.passed, false);
  assert.ok(verdict.failedCriteria.some((c) => c.id === "p0-goal-alignment"));
});

test("runHttpSemanticJudge calls OpenAI-compatible endpoint and parses clean pass", async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        choices: [
          {
            message: {
              content: JSON.stringify({
                passed: true,
                summary: "目标对齐且无元泄露",
                results: [
                  { id: "p0-goal-alignment", priority: "P0", pass: true, offending_spans: [], fix_hint: "" },
                  { id: "p0-no-meta-instruction-leak", priority: "P0", pass: true, offending_spans: [], fix_hint: "" },
                  { id: "p1-signal-and-rigor", priority: "P1", pass: true, offending_spans: [], fix_hint: "" },
                  { id: "p2-clean-delivery", priority: "P2", pass: true, offending_spans: [], fix_hint: "" },
                ],
              }),
            },
          },
        ],
      };
    },
  });

  const verdict = await runHttpSemanticJudge({
    state: { mode: "strict", coreGoal: "测试目标", currentMilestone: "", constraints: [], nonGoals: [], lockedDecisions: [] },
    draftText: "干净的正文内容。",
    apiUrl: "https://example.invalid/v1/chat/completions",
    apiKey: "test-key",
    fetchImpl: mockFetch,
  });

  assert.equal(verdict.passed, true);
  assert.equal(verdict.p0Passed, true);
});
