import { loadRulesConfig } from "./paths.mjs";
import { selectRules } from "./rules/index.mjs";

export function lintText(
  text,
  { mode = "fast", state = null, lastUserInput = "", rulesConfig = null } = {}
) {
  const config = rulesConfig || loadRulesConfig();
  const activeRules = selectRules(config, mode);
  const findings = [];

  for (const rule of activeRules) {
    const ruleConfig = config.rules?.[rule.id] || {};
    const ruleFindings = rule.run(String(text || ""), {
      mode,
      state,
      lastUserInput,
      ruleConfig,
    });
    for (const finding of ruleFindings) {
      findings.push({
        ...finding,
        severity: ruleConfig.severity || finding.severity || "error",
      });
    }
  }

  const errors = findings.filter((f) => f.severity === "error");
  const warnings = findings.filter((f) => f.severity !== "error");

  return {
    passed: errors.length === 0,
    mode,
    rulesExecuted: activeRules.map((r) => r.id),
    errors,
    warnings,
    findings,
  };
}

export function formatLintDiagnostics(report) {
  if (report.passed) {
    return `[chatlint PASS] mode=${report.mode}, rules=${report.rulesExecuted.join(",")}`;
  }

  const lines = [
    `[chatlint FAIL] mode=${report.mode}, ${report.errors.length} error(s):`,
  ];
  for (const err of report.errors) {
    lines.push(
      `- [${err.ruleId}/${err.code}] L${err.line}: ${err.message} | 命中: "${err.excerpt}" | 修复建议: ${err.fixHint}`
    );
  }
  return lines.join("\n");
}
