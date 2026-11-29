import { loadRubricConfig } from "./paths.mjs";
import { formatCleanBrief } from "./state.mjs";

/**
 * Builds a completely stateless Layer 2 Judge prompt.
 * Input is strictly bounded to: [Clean Core State] + [Rubric] + [Draft].
 * Main conversation history and prior side questions are NEVER included.
 */
export function buildSemanticJudgePrompt({ state, draftText, rubric = null }) {
  const activeRubric = rubric || loadRubricConfig();
  const criteria = Array.isArray(activeRubric.criteria) ? activeRubric.criteria : [];
  const cleanBrief = state ? formatCleanBrief(state) : "# Clean Core Task Anchor\n- (no explicit state)";

  const criteriaLines = criteria.map((c, idx) => {
    const vetoTag = c.veto ? " [VETO]" : "";
    return [
      `${idx + 1}. id="${c.id}" (${c.priority}${vetoTag}) — ${c.title}`,
      `   - 判定标准: ${c.check}`,
      `   - 正例参考: ${c.goodExample}`,
      `   - 反例参考: ${c.badExample}`,
    ].join("\n");
  });

  return [
    "你是一个完全无状态的独立语义审核器（Semantic Verifier）。你看不到对话历史，只依据下方提供的「核心任务锚点」「评审标准」与「待审草稿」做二元裁决。",
    "",
    "优先级铁律：P0 > P1 > P2。任意带 [VETO] 的 P0 项不通过，整体必须判 passed=false。",
    "",
    cleanBrief,
    "",
    "# 评审标准（Rubric）",
    ...criteriaLines,
    "",
    "# 待审草稿（Draft）",
    "<<<DRAFT_START>>>",
    String(draftText || "").trim(),
    "<<<DRAFT_END>>>",
    "",
    "# 强制输出格式（仅输出合法 JSON，不要附带任何解释或多余文字）",
    JSON.stringify(
      {
        passed: true,
        summary: "一句话概括审核结果",
        results: criteria.map((c) => ({
          id: c.id,
          priority: c.priority,
          pass: true,
          offending_spans: [],
          fix_hint: "",
        })),
      },
      null,
      2
    ),
  ].join("\n");
}

/**
 * Parses and strictly validates a JSON verdict emitted by either a Subagent Judge
 * or an OpenAI-compatible HTTP judge endpoint.
 * Enforces P0 veto deterministically in code (never blindly trusting the judge's top-level `passed` flag).
 */
export function evaluateSemanticVerdict(rawOutput, rubric = null) {
  const activeRubric = rubric || loadRubricConfig();
  const criteriaMap = new Map(
    (activeRubric.criteria || []).map((c) => [c.id, c])
  );

  const parsed = extractJsonObject(rawOutput);
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.results)) {
    throw new Error("Invalid semantic verdict JSON: missing `results` array.");
  }

  const normalizedResults = [];
  const seenIds = new Set();

  for (const item of parsed.results) {
    if (!item || typeof item.id !== "string") continue;
    const spec = criteriaMap.get(item.id);
    const priority = spec?.priority || item.priority || "P2";
    const veto = Boolean(spec?.veto || priority === "P0");
    seenIds.add(item.id);
    normalizedResults.push({
      id: item.id,
      priority,
      veto,
      pass: item.pass === true,
      offendingSpans: Array.isArray(item.offending_spans)
        ? item.offending_spans.filter((s) => typeof s === "string" && s.trim().length > 0)
        : [],
      fixHint: typeof item.fix_hint === "string" ? item.fix_hint.trim() : "",
    });
  }

  // Missing required P0 criteria must fail closed.
  for (const [id, spec] of criteriaMap.entries()) {
    if (!seenIds.has(id) && (spec.veto || spec.priority === "P0")) {
      normalizedResults.push({
        id,
        priority: spec.priority,
        veto: true,
        pass: false,
        offendingSpans: [],
        fixHint: `审核结果缺少必需的 P0 检查项「${id}」，请重新完整审核。`,
      });
    }
  }

  const failedCriteria = normalizedResults.filter((r) => !r.pass);
  const p0Failures = failedCriteria.filter((r) => r.priority === "P0" || r.veto);
  const p0Passed = p0Failures.length === 0;
  const passed = p0Passed && failedCriteria.length === 0;

  return {
    passed,
    p0Passed,
    summary: typeof parsed.summary === "string" ? parsed.summary.trim() : "",
    results: normalizedResults,
    failedCriteria,
  };
}

/**
 * Optional standalone HTTP judge caller (OpenAI-compatible /v1/chat/completions).
 * Activated only when CHATLINT_JUDGE_API_URL and CHATLINT_JUDGE_API_KEY are configured.
 */
export async function runHttpSemanticJudge({
  state,
  draftText,
  rubric = null,
  apiUrl = process.env.CHATLINT_JUDGE_API_URL,
  apiKey = process.env.CHATLINT_JUDGE_API_KEY,
  model = process.env.CHATLINT_JUDGE_MODEL || "gpt-4o-mini",
  fetchImpl = globalThis.fetch,
}) {
  if (!apiUrl || !apiKey) {
    throw new Error(
      "Missing CHATLINT_JUDGE_API_URL or CHATLINT_JUDGE_API_KEY. Use Subagent mode (`judge-prompt` + `verify-semantic`) when running without external API credentials."
    );
  }

  const prompt = buildSemanticJudgePrompt({ state, draftText, rubric });
  const response = await fetchImpl(apiUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        { role: "system", content: "Return strictly valid JSON only." },
        { role: "user", content: prompt },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Judge API request failed with HTTP ${response.status}`);
  }

  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw new Error("Judge API response missing choices[0].message.content");
  }

  return evaluateSemanticVerdict(content, rubric);
}

export function extractJsonObject(raw) {
  if (raw && typeof raw === "object") return raw;
  const text = String(raw || "").trim();
  if (!text) return null;

  // Try direct parse first
  try {
    return JSON.parse(text);
  } catch {
    // Strip markdown json fences if present
  }

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // fall through
    }
  }

  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }

  return null;
}
