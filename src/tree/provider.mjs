import { spawnSync } from "node:child_process";
import path from "node:path";
import { formatLintDiagnostics, lintText } from "../linter.mjs";
import { ensureDir, loadRulesConfig, readJsonSafe, writeJsonAtomic } from "../paths.mjs";

const DEFAULT_SETTINGS = {
  provider: "auto", // auto | claude-cli | codex-cli | openai-compatible | demo
  apiUrl: "",
  apiKey: "",
  model: "gpt-4o-mini",
  strictMainline: false,
};

export function getProviderConfigPath(dataDir) {
  return path.join(path.resolve(dataDir), "provider.json");
}

export function loadProviderSettings(dataDir) {
  ensureDir(dataDir);
  const raw = readJsonSafe(getProviderConfigPath(dataDir), {});
  return {
    ...DEFAULT_SETTINGS,
    ...(raw && typeof raw === "object" ? raw : {}),
  };
}

export function saveProviderSettings(dataDir, patch = {}) {
  const current = loadProviderSettings(dataDir);
  const next = { ...current };

  if (typeof patch.provider === "string") {
    const allowed = new Set(["auto", "claude-cli", "codex-cli", "openai-compatible", "demo"]);
    if (allowed.has(patch.provider)) next.provider = patch.provider;
  }
  if (typeof patch.apiUrl === "string") next.apiUrl = patch.apiUrl.trim();
  if (typeof patch.apiKey === "string" && patch.apiKey !== "__KEEP__") {
    next.apiKey = patch.apiKey.trim();
  }
  if (typeof patch.model === "string" && patch.model.trim()) {
    next.model = patch.model.trim();
  }
  if (typeof patch.strictMainline === "boolean") {
    next.strictMainline = patch.strictMainline;
  }

  writeJsonAtomic(getProviderConfigPath(dataDir), next);
  return sanitizeSettingsForUi(next);
}

export function sanitizeSettingsForUi(settings) {
  const detected = detectAvailableClis();
  const effective = resolveEffectiveProvider(settings, detected);
  return {
    provider: settings.provider,
    effectiveProvider: effective,
    apiUrl: settings.apiUrl || process.env.CHATLINT_LLM_API_URL || "",
    hasApiKey: Boolean(settings.apiKey || process.env.CHATLINT_LLM_API_KEY),
    model: settings.model || process.env.CHATLINT_LLM_MODEL || "gpt-4o-mini",
    strictMainline: Boolean(settings.strictMainline),
    availableClis: detected,
  };
}

export function detectAvailableClis() {
  const checkCmd = process.platform === "win32" ? "where" : "which";
  const has = (bin) => {
    const res = spawnSync(checkCmd, [bin], { encoding: "utf8", windowsHide: true });
    return res.status === 0 && Boolean((res.stdout || "").trim());
  };
  return {
    claude: has("claude"),
    codex: has("codex"),
  };
}

export function resolveEffectiveProvider(settings, detected = detectAvailableClis()) {
  const apiUrl = settings.apiUrl || process.env.CHATLINT_LLM_API_URL || "";
  const apiKey = settings.apiKey || process.env.CHATLINT_LLM_API_KEY || "";

  if (settings.provider && settings.provider !== "auto") {
    return settings.provider;
  }
  if (apiUrl && apiKey) return "openai-compatible";
  if (detected.claude) return "claude-cli";
  if (detected.codex) return "codex-cli";
  return "demo";
}

/**
 * Generates an AI reply strictly from the isolated context, runs ChatLint Layer 1
 * deterministic checks before returning, and auto-rewrites once if violations occur.
 */
export async function generateIsolatedReply({
  dataDir,
  isolatedContext,
  route,
  session,
  userText,
  fetchImpl = globalThis.fetch,
}) {
  const settings = loadProviderSettings(dataDir);
  const activeProvider = resolveEffectiveProvider(settings);
  const rulesConfig = loadRulesConfig();
  const lintMode = route.action === "main" && settings.strictMainline ? "strict" : "fast";

  let reply = await invokeProvider({
    provider: activeProvider,
    settings,
    systemPrompt: isolatedContext.systemPrompt,
    messages: isolatedContext.messages,
    route,
    session,
    userText,
    fetchImpl,
  });

  const lintState = { coreGoal: session.coreGoal || "", mode: lintMode };
  const report = lintText(reply, {
    mode: lintMode,
    state: lintState,
    lastUserInput: userText,
    rulesConfig,
  });

  if (report.passed || activeProvider === "demo") {
    return {
      text: reply,
      provider: activeProvider,
      lintRepaired: false,
      lintMode,
    };
  }

  // Silent single isolated rewrite pass so raw slop/meta-leaks never reach the tree UI
  const repairPrompt = [
    ...isolatedContext.messages,
    { role: "assistant", content: reply },
    {
      role: "user",
      content: [
        "上述草稿未通过质量检查，请直接输出修复后的最终干净版本（不要提及本次检查或道歉）：",
        formatLintDiagnostics(report),
      ].join("\n"),
    },
  ];

  const repaired = await invokeProvider({
    provider: activeProvider,
    settings,
    systemPrompt: isolatedContext.systemPrompt,
    messages: repairPrompt,
    route,
    session,
    userText,
    fetchImpl,
  });

  return {
    text: repaired || reply,
    provider: activeProvider,
    lintRepaired: true,
    lintMode,
  };
}

async function invokeProvider({
  provider,
  settings,
  systemPrompt,
  messages,
  route,
  session,
  userText,
  fetchImpl,
}) {
  if (provider === "openai-compatible") {
    return callOpenAiCompatible({ settings, systemPrompt, messages, fetchImpl });
  }
  if (provider === "claude-cli") {
    return callClaudeCli({ systemPrompt, messages });
  }
  if (provider === "codex-cli") {
    return callCodexCli({ systemPrompt, messages });
  }
  return buildDemoReply({ route, session, userText });
}

async function callOpenAiCompatible({ settings, systemPrompt, messages, fetchImpl }) {
  const rawUrl = (settings.apiUrl || process.env.CHATLINT_LLM_API_URL || "").trim();
  const apiKey = (settings.apiKey || process.env.CHATLINT_LLM_API_KEY || "").trim();
  const model = (settings.model || process.env.CHATLINT_LLM_MODEL || "gpt-4o-mini").trim();

  if (!rawUrl || !apiKey) {
    throw new Error("未配置模型接口地址或 API Key，请在右上角「设置」中补全，或切换到本机 CLI / 体验模式。");
  }

  const endpoint = rawUrl.endsWith("/chat/completions")
    ? rawUrl
    : `${rawUrl.replace(/\/+$/, "")}/chat/completions`;

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "system", content: systemPrompt }, ...messages],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`模型接口请求失败（HTTP ${response.status}）：${errText.slice(0, 160)}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("模型接口返回为空。");
  }
  return content.trim();
}

function formatConversationPrompt(systemPrompt, messages) {
  const transcript = messages
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}:\n${m.content}`)
    .join("\n\n---\n\n");
  return `${systemPrompt}\n\n=== 以下是严格隔离后的对话上下文 ===\n\n${transcript}\n\n请直接输出下一轮 Assistant 回复正文：`;
}

function callClaudeCli({ systemPrompt, messages }) {
  const prompt = formatConversationPrompt(systemPrompt, messages);
  const res = spawnSync(
    "claude",
    ["-p", "--no-session-persistence", "--output-format", "text"],
    {
      input: prompt,
      encoding: "utf8",
      timeout: 120_000,
      windowsHide: true,
    }
  );
  if (res.error) {
    throw new Error(`调用本机 claude 失败：${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`本机 claude 退出异常（code ${res.status}）：${(res.stderr || res.stdout || "").trim().slice(0, 200)}`);
  }
  const out = (res.stdout || "").trim();
  if (!out) throw new Error("本机 claude 返回了空内容。");
  return out;
}

function callCodexCli({ systemPrompt, messages }) {
  const prompt = formatConversationPrompt(systemPrompt, messages);
  const cmd = process.platform === "win32" ? "codex.cmd" : "codex";
  const res = spawnSync(cmd, ["exec", "--skip-git-repo-check", "-"], {
    input: prompt,
    encoding: "utf8",
    timeout: 120_000,
    windowsHide: true,
    shell: process.platform === "win32",
  });
  if (res.error) {
    throw new Error(`调用本机 codex 失败：${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`本机 codex 退出异常（code ${res.status}）：${(res.stderr || res.stdout || "").trim().slice(0, 200)}`);
  }
  const out = (res.stdout || "").trim();
  if (!out) throw new Error("本机 codex 返回了空内容。");
  return out;
}

function buildDemoReply({ route, session, userText }) {
  if (route.action === "main") {
    return `（本地体验模式）已将本条作为主线正事推进。\n\n核心目标：${session.coreGoal || userText}\n当前上下文仅包含左侧竖向主线与已摘录结论，右侧分支内容已完全隔离。如需接入真实大模型，点击右上角「设置」选择本机 Claude / Codex 或填写模型接口即可。`;
  }
  if (route.kind === "unrelated") {
    return `（本地体验模式）这条无关问题已单独放在右侧旁路分支中处理，不会污染左侧主线。你可以在右上角「设置」中切换真实模型后端。`;
  }
  return `（本地体验模式）已沿当前细节分支向右延展回答「${userText.slice(0, 32)}」。此处继承了分叉点之前的主线背景与本分支前文，但不会反向污染左侧主线。`;
}
