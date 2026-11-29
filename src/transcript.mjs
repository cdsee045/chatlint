import fs from "node:fs";

/**
 * Extracts the latest assistant/model reply text from a JSONL transcript file.
 * Tolerates multiple transcript schemas (Antigravity, Claude Code, OpenAI-like)
 * and skips malformed lines defensively so hooks never crash.
 */
export function extractLatestAssistantText(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return "";
  }

  let raw = "";
  try {
    raw = fs.readFileSync(transcriptPath, "utf8");
  } catch {
    return "";
  }

  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      continue;
    }

    const extracted = extractAssistantTextFromEntry(entry);
    if (extracted && extracted.trim().length > 0) {
      return extracted.trim();
    }
  }

  return "";
}

export function extractAssistantTextFromEntry(entry) {
  if (!entry || typeof entry !== "object") return "";

  // Antigravity plannerResponse step shape
  if (typeof entry.plannerResponse?.response === "string") {
    return entry.plannerResponse.response;
  }
  if (typeof entry.plannerResponse?.modifiedResponse === "string") {
    return entry.plannerResponse.modifiedResponse;
  }

  // Generic assistant / model message shapes
  const role = String(entry.role || entry.author || entry.type || "").toLowerCase();
  const isAssistantRole =
    role === "assistant" ||
    role === "model" ||
    role === "planner_response" ||
    role === "assistant_message";

  if (isAssistantRole) {
    const text = coerceContentToString(entry.content ?? entry.text ?? entry.response ?? entry.message);
    if (text) return text;
  }

  if (entry.message && typeof entry.message === "object") {
    const msgRole = String(entry.message.role || "").toLowerCase();
    if (msgRole === "assistant" || msgRole === "model") {
      const text = coerceContentToString(entry.message.content ?? entry.message.text);
      if (text) return text;
    }
  }

  if (typeof entry.assistantMessage === "string") {
    return entry.assistantMessage;
  }

  return "";
}

function coerceContentToString(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts = [];
    for (const part of content) {
      if (typeof part === "string") {
        parts.push(part);
      } else if (part && typeof part === "object") {
        if (typeof part.text === "string" && part.type !== "thinking" && part.type !== "thought") {
          parts.push(part.text);
        }
      }
    }
    return parts.join("\n").trim();
  }
  return "";
}
