import {
  clearTurnRetry,
  hashContent,
  incrementTurnRetry,
  isTicketFresh,
  readGate,
} from "./gate.mjs";
import { formatLintDiagnostics, lintText } from "./linter.mjs";
import { loadRulesConfig } from "./paths.mjs";
import { readState } from "./state.mjs";

export function evaluateStopHook({
  stateDir,
  assistantText,
  lastUserInput = "",
  terminationReason = "NO_TOOL_CALL",
  continuationActive = false,
  rulesConfig = null,
  nowMs = Date.now(),
}) {
  // Never block user cancellations, errors, or budget terminations.
  if (terminationReason && terminationReason !== "NO_TOOL_CALL") {
    return { allow: true, hookOutput: {}, reasonCode: "non_normal_termination" };
  }

  const text = String(assistantText || "").trim();
  if (!text) {
    return { allow: true, hookOutput: {}, reasonCode: "empty_output" };
  }

  const config = rulesConfig || loadRulesConfig();
  const state = readState(stateDir);
  const gate = readGate(stateDir);
  const maxRetries = Number.isInteger(config.maxStopRetries) ? config.maxStopRetries : 2;
  const turnFingerprint = hashContent(lastUserInput || "default-turn");

  // Hard anti-infinite-loop circuit breaker.
  if (
    continuationActive &&
    gate.turnRetries.turnFingerprint === turnFingerprint &&
    gate.turnRetries.count >= maxRetries
  ) {
    return { allow: true, hookOutput: {}, reasonCode: "retry_budget_exhausted" };
  }

  const mode = state.mode === "strict" ? "strict" : "fast";
  const lintReport = lintText(text, {
    mode,
    state,
    lastUserInput,
    rulesConfig: config,
  });

  const blockReasons = [];
  if (!lintReport.passed) {
    blockReasons.push(formatLintDiagnostics(lintReport));
  }

  if (mode === "strict") {
    const detTicket = gate.lastDeterministicPass;
    const hasFreshStrictDet =
      detTicket && detTicket.mode === "strict" && isTicketFresh(detTicket, nowMs);

    if (!hasFreshStrictDet) {
      blockReasons.push(
        "[gate-missing] 当前会话处于 strict 核心任务模式，未检测到本轮有效的确定性 Linter 过检凭证。请将草稿写入沙盒并执行 `node \"$HOME/.gemini/config/plugins/chatlint/scripts/cli.mjs\" check --file <draft> --mode strict`。"
      );
    }

    const requireSemantic = config.requireSemanticInStrictMode !== false;
    if (requireSemantic) {
      const semTicket = gate.lastSemanticPass;
      const hasFreshSem =
        semTicket &&
        semTicket.p0Passed === true &&
        isTicketFresh(semTicket, nowMs) &&
        (!hasFreshStrictDet || semTicket.draftHash === detTicket.draftHash);

      if (!hasFreshSem) {
        blockReasons.push(
          "[semantic-gate-missing] 当前会话处于 strict 核心任务模式，未检测到匹配当前草稿的独立语义审核（P0 目标对齐 + 无元指令泄露）通过凭证。请通过无状态独立审核并记录 `verify-semantic`。"
        );
      }
    }
  }

  if (blockReasons.length > 0) {
    const attempt = incrementTurnRetry(stateDir, turnFingerprint, blockReasons);
    const reason = [
      `ChatLint 运行时门禁拦截（第 ${attempt}/${maxRetries} 次自动修正机会）：`,
      ...blockReasons,
      "修复后直接输出干净的最终内容，不要在正文中提及本次拦截或任何内部审核流程。",
    ].join("\n");

    return {
      allow: false,
      reasonCode: "blocked",
      attempt,
      hookOutput: {
        decision: "continue",
        reason,
      },
    };
  }

  clearTurnRetry(stateDir, turnFingerprint);
  return { allow: true, hookOutput: {}, reasonCode: "passed" };
}
