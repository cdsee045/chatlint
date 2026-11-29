import { noMetaLeakRule } from "./no-meta-leak.mjs";
import { noInternalJargonRule } from "./no-internal-jargon.mjs";
import { antiSlopRule } from "./anti-slop.mjs";
import { researchEvidenceRule } from "./research-evidence.mjs";

export const BUILTIN_RULES = [
  noMetaLeakRule,
  noInternalJargonRule,
  antiSlopRule,
  researchEvidenceRule,
];

export function selectRules(rulesConfig, mode = "fast") {
  const configuredRules = rulesConfig?.rules || {};
  return BUILTIN_RULES.filter((rule) => {
    const cfg = configuredRules[rule.id];
    if (cfg && cfg.enabled === false) return false;
    const modes = Array.isArray(cfg?.modes) ? cfg.modes : rule.defaultModes;
    return modes.includes(mode);
  });
}
