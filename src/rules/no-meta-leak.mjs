import {
  extractExcerpt,
  findLineNumber,
  stripFencedCodePreserveLines,
  stripInlineCode,
} from "./text-utils.mjs";

const META_LEAK_PATTERNS = [
  {
    code: "opening-instruction-echo",
    regex:
      /^(?:好的[，,。！!\s]*)?(?:按照|根据|遵照|严格遵循|结合)(?:你的|您的|你刚才的|上述|系统|前面)?(?:要求|指示|规则|约束|设定|风格|偏好)[，,：:\s]?/m,
    message: "禁止在回复中显式复述或声明正在遵守指令要求。",
    fixHint: "删除“按照你的要求/根据上述约束”等交代句，直接呈现正文内容。",
  },
  {
    code: "opening-instruction-echo-en",
    regex:
      /^(?:Sure[,!.\s]+|Okay[,!.\s]+)?(?:As requested|Per your instructions?|Following your (?:rules?|constraints?|guidelines?|preferences?)|According to your requirements?)[,:\s]/im,
    message: "Avoid explicitly announcing compliance with prompt instructions.",
    fixHint: "Remove the opening meta-statement and start directly with the answer.",
  },
  {
    code: "inline-compliance-report",
    regex:
      /(?:(?:为了满足|为了不偏离|已按要求|已遵照|严格按照).{0,16}(?:要求|规则|约束|指示|核心目标|偏好|限制)|(?:我已|这里我|本文已).{0,12}(?:按要求|遵照要求|遵循规则|省略了|去掉了|避免了|不提及))/,
    message: "检测到自我汇报式的指令执行说明。",
    fixHint: "直接按目标输出内容，不要解释自己省略、避免或遵守了哪些规则。",
  },
  {
    code: "meta-parenthetical-note",
    regex:
      /[\(（\*]\s*(?:注[:：]|Note[:：]).{0,28}(?:按要求|遵照|避免|省略|已遵循|核心任务|旁路|不展开|不写入)/i,
    message: "检测到括号/斜体形式的指令元注脚。",
    fixHint: "删除这条自我解释性质的注脚。",
  },
  {
    code: "tone-performance-preview",
    regex:
      /^(?:下面|接下来)?(?:我将|我会)(?:抛开.{0,12})?以.{0,16}(?:语气|视角|风格|方式)(?:为你|为您|来)(?:剖析|分析|回答|阐述|讲解)/m,
    message: "检测到预告表演式开场（变相泄露风格指令）。",
    fixHint: "删除开场预告句，直接从第一个核心论点或事实切入。",
  },
];

export const noMetaLeakRule = {
  id: "no-meta-leak",
  defaultModes: ["fast", "strict"],
  run(text) {
    const cleanText = stripFencedCodePreserveLines(text)
      .split("\n")
      .map(stripInlineCode)
      .join("\n");

    const findings = [];
    for (const pattern of META_LEAK_PATTERNS) {
      const match = cleanText.match(pattern.regex);
      if (match && typeof match.index === "number") {
        findings.push({
          ruleId: "no-meta-leak",
          code: pattern.code,
          severity: "error",
          line: findLineNumber(cleanText, match.index),
          excerpt: extractExcerpt(cleanText, match.index, match[0].length),
          message: pattern.message,
          fixHint: pattern.fixHint,
        });
      }
    }
    return findings;
  },
};
