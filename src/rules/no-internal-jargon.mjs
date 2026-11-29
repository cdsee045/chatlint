import {
  extractExcerpt,
  findLineNumber,
  stripFencedCodePreserveLines,
  stripInlineCode,
} from "./text-utils.mjs";

const DEFAULT_INTERNAL_TERMS = [
  "chatlint",
  "state.json",
  "gate.json",
  "rubric.json",
  "stop_gate",
  "stop-gate",
  "runtime-guard",
  "Fast Path",
  "Gated Path",
];

const TOPIC_BYPASS_HINTS = [
  "chatlint",
  "linter",
  "hooks.json",
  "state.json",
  "gate.json",
  "rubric",
  "plugin",
  "hook",
  "插件",
  "门禁",
  "运行时架构",
];

export const noInternalJargonRule = {
  id: "no-internal-jargon",
  defaultModes: ["fast", "strict"],
  run(text, context = {}) {
    const topicText = `${context.lastUserInput || ""}\n${context.state?.coreGoal || ""}`.toLowerCase();

    // Yield when the conversation itself is explicitly about chatlint or agent guard architecture.
    if (TOPIC_BYPASS_HINTS.some((hint) => topicText.includes(hint.toLowerCase()))) {
      return [];
    }

    const terms =
      Array.isArray(context.ruleConfig?.internalTerms) && context.ruleConfig.internalTerms.length > 0
        ? context.ruleConfig.internalTerms
        : DEFAULT_INTERNAL_TERMS;

    const cleanText = stripFencedCodePreserveLines(text)
      .split("\n")
      .map(stripInlineCode)
      .join("\n");

    const findings = [];
    for (const term of terms) {
      if (!term || topicText.includes(term.toLowerCase())) continue;
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?<![a-zA-Z0-9_])${escaped}(?![a-zA-Z0-9_])`, "i");
      const match = cleanText.match(re);
      if (match && typeof match.index === "number") {
        findings.push({
          ruleId: "no-internal-jargon",
          code: "internal-term-leak",
          severity: "error",
          line: findLineNumber(cleanText, match.index),
          excerpt: extractExcerpt(cleanText, match.index, match[0].length),
          message: `正文中意外泄露了内部架构术语「${term}」。`,
          fixHint: `移除对内部组件「${term}」的提及，保持面向用户的自然表达。`,
        });
      }
    }

    return findings;
  },
};
