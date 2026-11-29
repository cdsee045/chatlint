import {
  extractExcerpt,
  findLineNumber,
  stripFencedCodePreserveLines,
  stripInlineCode,
} from "./text-utils.mjs";

const SYCOPHANTIC_OPENERS = [
  /^(?:这是一个|这是个)?(?:非常|极其|特别|很)?(?:好|棒|深刻|精彩|有趣|经典)的(?:问题|观点|思考|切入点|提问)[！!。，,]/m,
  /^(?:好的|当然|没问题)[！!，,。]\s*(?:我很乐意|让我来|下面我来|接下来我将)/m,
  /^(?:That(?:'s| is) a )?(?:great|excellent|fantastic|insightful) question[!.,\s]/im,
  /^(?:Certainly|Absolutely|Sure)[!.,\s]+(?:I(?:'d| would) be happy to|let me|here is)/im,
];

const AI_SELF_REFERENCE = [
  /作为一个?(?:人工智能|AI|大语言模型|语言模型)/,
  /\bAs an AI(?: language model)?\b/i,
];

const HOLLOW_PHRASES = [
  /总的来说[，,]/g,
  /总而言之[，,]/g,
  /综上所述[，,]/g,
  /值得注意的是[，,]/g,
  /需要指出的是[，,]/g,
  /不可否认的是[，,]/g,
  /毋庸置疑[，,]/g,
  /\bIn conclusion,/gi,
  /\bIt is worth noting that\b/gi,
  /\bNeedless to say,/gi,
];

export const antiSlopRule = {
  id: "anti-slop",
  defaultModes: ["fast", "strict"],
  run(text, context = {}) {
    const cleanText = stripFencedCodePreserveLines(text)
      .split("\n")
      .map(stripInlineCode)
      .join("\n");

    const findings = [];

    for (const re of SYCOPHANTIC_OPENERS) {
      const match = cleanText.match(re);
      if (match && typeof match.index === "number") {
        findings.push({
          ruleId: "anti-slop",
          code: "sycophantic-opener",
          severity: "error",
          line: findLineNumber(cleanText, match.index),
          excerpt: extractExcerpt(cleanText, match.index, match[0].length),
          message: "检测到讨好/寒暄式无效开场白。",
          fixHint: "删除客套开场，首句直接给出核心结论或有效信息。",
        });
        break;
      }
    }

    for (const re of AI_SELF_REFERENCE) {
      const match = cleanText.match(re);
      if (match && typeof match.index === "number") {
        findings.push({
          ruleId: "anti-slop",
          code: "ai-self-reference",
          severity: "error",
          line: findLineNumber(cleanText, match.index),
          excerpt: extractExcerpt(cleanText, match.index, match[0].length),
          message: "检测到“作为AI/大语言模型”等模板化自指套话。",
          fixHint: "直接陈述事实或边界，不要使用身份免责套话。",
        });
        break;
      }
    }

    const hollowMatches = [];
    for (const re of HOLLOW_PHRASES) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(cleanText)) !== null) {
        hollowMatches.push({
          phrase: match[0],
          index: match.index,
        });
      }
    }

    const mode = context.mode || "fast";
    const maxAllowed =
      mode === "strict"
        ? (context.ruleConfig?.strictMaxHollowPhrases ?? 0)
        : (context.ruleConfig?.fastMaxHollowPhrases ?? 1);

    if (hollowMatches.length > maxAllowed) {
      const first = hollowMatches[0];
      findings.push({
        ruleId: "anti-slop",
        code: "hollow-cliches",
        severity: "error",
        line: findLineNumber(cleanText, first.index),
        excerpt: extractExcerpt(cleanText, first.index, first.phrase.length),
        message: `检测到 ${hollowMatches.length} 处空洞 AI 过渡/总结套话（当前模式上限 ${maxAllowed}）。`,
        fixHint: "删去“总的来说/值得注意的是/综上所述”等水词，直接写具体判断与论据。",
      });
    }

    return findings;
  },
};
