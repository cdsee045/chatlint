import test from "node:test";
import assert from "node:assert/strict";
import { lintText } from "../src/linter.mjs";

test("no-meta-leak blocks explicit instruction echoes and preview performances", () => {
  const bad1 = "好的，按照你的要求，我没有使用总分结构，直接给出结论：方案 A 延迟更低。";
  const r1 = lintText(bad1, { mode: "fast" });
  assert.equal(r1.passed, false);
  assert.ok(r1.errors.some((e) => e.ruleId === "no-meta-leak"));

  const bad2 = "下面我将抛开主观情绪，以极其犀利且客观的视角为你剖析数据库选型。";
  const r2 = lintText(bad2, { mode: "fast" });
  assert.equal(r2.passed, false);
  assert.ok(r2.errors.some((e) => e.code === "tone-performance-preview"));

  const bad3 = "这里给出简要结论。（注：按要求未展开背景说明）";
  const r3 = lintText(bad3, { mode: "fast" });
  assert.equal(r3.passed, false);
  assert.ok(r3.errors.some((e) => e.code === "meta-parenthetical-note"));

  const badEn = "As requested, I avoided bullet points and kept the tone concise.";
  const rEn = lintText(badEn, { mode: "fast" });
  assert.equal(rEn.passed, false);
  assert.ok(rEn.errors.some((e) => e.code === "opening-instruction-echo-en"));
});

test("no-meta-leak ignores examples inside fenced code blocks and passes clean answers", () => {
  const cleanWithCode = [
    "直接对比两套方案：方案 A 内存占用低 40%，但冷启动慢 120ms。",
    "",
    "```text",
    "好的，按照你的要求，这里展示一个被规则拦截的反例。",
    "```",
  ].join("\n");

  const report = lintText(cleanWithCode, { mode: "fast" });
  assert.equal(report.passed, true);
});

test("no-internal-jargon blocks leaks in normal chats but yields when topic is chatlint", () => {
  const leaked = "我已经把你的核心目标写入 state.json，后续通过 gate.json 做校验。";

  const normalChat = lintText(leaked, {
    mode: "fast",
    lastUserInput: "帮我调研一下 PostgreSQL 和 SQLite 的并发差异",
  });
  assert.equal(normalChat.passed, false);
  assert.ok(normalChat.errors.some((e) => e.ruleId === "no-internal-jargon"));

  const metaChat = lintText(leaked, {
    mode: "fast",
    lastUserInput: "帮我解释一下 chatlint 的 state.json 和 hooks.json 怎么配合",
  });
  assert.equal(metaChat.passed, true);
});

test("anti-slop catches sycophantic openers, AI self-references, and hollow cliches", () => {
  const sycophant = "这是一个非常深刻的问题！让我们一步步来探讨分布式锁。";
  const r1 = lintText(sycophant, { mode: "fast" });
  assert.equal(r1.passed, false);
  assert.ok(r1.errors.some((e) => e.code === "sycophantic-opener"));

  const aiSelf = "作为一个大语言模型，我无法预测明天的股价。";
  const r2 = lintText(aiSelf, { mode: "fast" });
  assert.equal(r2.passed, false);
  assert.ok(r2.errors.some((e) => e.code === "ai-self-reference"));

  const oneHollow = "值得注意的是，WAL 模式显著提升了 SQLite 读并发能力。";
  assert.equal(lintText(oneHollow, { mode: "fast" }).passed, true);
  assert.equal(lintText(oneHollow, { mode: "strict" }).passed, false);
});

test("research-evidence runs in strict mode and requires grounding for empirical claims", () => {
  const ungrounded =
    "研究表明，微调后的小模型在代码审核任务上准确率高达 94.5%，并且吞吐量比大模型提升显著。因此我们建议直接全面切换到本地小模型部署，无需额外验证环节，这样可以省下大量计算开销并简化整体流水线架构。";
  const rFail = lintText(ungrounded, { mode: "strict" });
  assert.equal(rFail.passed, false);
  assert.ok(rFail.errors.some((e) => e.code === "ungrounded-claim"));

  const grounded =
    "实测数据显示，在本地 20 条回归样本上，规则引擎拦截了 75% 的显性泄露（依据：`test/linter.test.mjs` 回归结果；边界条件：尚未覆盖长篇英文散文场景）。剩余隐性违规需交由独立语义评委兜底，两者组合能在低延迟下保持高召回。";
  const rPass = lintText(grounded, { mode: "strict" });
  assert.equal(rPass.passed, true);

  const todoDraft =
    "本报告分析本地 Agent 审核架构的核心权衡与实施步骤，包括状态外置、隔离沙盒、双层审核机制与防死循环兜底策略。后续性能基准测试数据见 [待补充]，完整对比表将在下一阶段补齐。";
  const rTodo = lintText(todoDraft, { mode: "strict" });
  assert.equal(rTodo.passed, false);
  assert.ok(rTodo.errors.some((e) => e.code === "unresolved-placeholder"));
});
