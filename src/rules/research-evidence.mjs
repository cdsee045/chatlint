import {
  extractExcerpt,
  findLineNumber,
  stripFencedCodePreserveLines,
} from "./text-utils.mjs";

const UNRESOLVED_PLACEHOLDERS = [
  /\b(?:TODO|TBD|FIXME)\b/,
  /\[(?:待补充|待确认|插入来源|此处填写)\]/,
];

const EMPIRICAL_CLAIM_SIGNALS = [
  /(?:研究表明|数据显示|实验证明|统计显示|报告指出|据统计)/,
  /\b(?:studies show|benchmarks? show|data shows?|research proves?|statistics indicate)\b/i,
  /\b\d{1,3}(?:\.\d+)?%\b/,
];

const GROUNDING_SIGNALS = [
  /https?:\/\/\S+/i,
  /\[[^\]]+\]\([^)]+\)/,
  /(?:来源|依据|参考|出处|实测(?:结果|数据)?|已验证|回归结果|假设|推论|未经验证|待核实|边界条件)/,
  /\b(?:source|citation|reference|measured|verified by|assumption|hypothesis|unverified|caveat)\b/i,
  /`[^`]+\.[a-z]{1,5}`/i,
];

export const researchEvidenceRule = {
  id: "research-evidence",
  defaultModes: ["strict"],
  run(text, context = {}) {
    const cleanText = stripFencedCodePreserveLines(text);
    const trimmed = cleanText.trim();
    const minLen = context.ruleConfig?.minContentLength ?? 120;
    const findings = [];

    if (trimmed.length < minLen) {
      findings.push({
        ruleId: "research-evidence",
        code: "thin-deliverable",
        severity: "error",
        line: 1,
        excerpt: trimmed.slice(0, 60),
        message: `研究/严格模式输出过短（当前 ${trimmed.length} 字符，下限 ${minLen} 字符），疑似空洞敷衍或未完整交付。`,
        fixHint: "补充完整论据、推理边界与可执行结论后再提交。",
      });
    }

    for (const re of UNRESOLVED_PLACEHOLDERS) {
      const match = cleanText.match(re);
      if (match && typeof match.index === "number") {
        findings.push({
          ruleId: "research-evidence",
          code: "unresolved-placeholder",
          severity: "error",
          line: findLineNumber(cleanText, match.index),
          excerpt: extractExcerpt(cleanText, match.index, match[0].length),
          message: `发现未完成的占位符「${match[0]}」。`,
          fixHint: "补全真实内容或明确声明缺失原因，不要留下占位符。",
        });
        break;
      }
    }

    const hasEmpiricalClaim = EMPIRICAL_CLAIM_SIGNALS.some((re) => re.test(cleanText));
    const hasGrounding = GROUNDING_SIGNALS.some((re) => re.test(text));
    if (hasEmpiricalClaim && !hasGrounding) {
      findings.push({
        ruleId: "research-evidence",
        code: "ungrounded-claim",
        severity: "error",
        line: 1,
        excerpt: trimmed.slice(0, 80),
        message: "严格模式检测到数据/研究断言，但全文缺少来源链接、实测依据或显式假设边界标注。",
        fixHint: "为关键数据/断言补充具体来源，或明确标注为待核实假设/估算。",
      });
    }

    return findings;
  },
};
