import { ensureDir, getRuntimeFiles, readJsonSafe, writeJsonAtomic } from "./paths.mjs";

const VALID_MODES = new Set(["fast", "strict"]);

export function createEmptyState({ conversationId = "default", mode = "fast" } = {}) {
  const normalizedMode = VALID_MODES.has(mode) ? mode : "fast";
  return {
    schemaVersion: 1,
    conversationId,
    mode: normalizedMode,
    coreGoal: "",
    currentMilestone: "",
    constraints: [],
    nonGoals: [],
    lockedDecisions: [],
    revision: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function initState(stateDir, options = {}) {
  const files = getRuntimeFiles(stateDir);
  ensureDir(files.stateDir);
  ensureDir(files.draftsDir);

  const existing = readJsonSafe(files.statePath);
  if (existing && typeof existing === "object") {
    return normalizeState(existing, options.conversationId);
  }

  const fresh = createEmptyState(options);
  writeJsonAtomic(files.statePath, fresh);
  return fresh;
}

export function readState(stateDir, options = {}) {
  const files = getRuntimeFiles(stateDir);
  const existing = readJsonSafe(files.statePath);
  if (!existing) {
    return createEmptyState(options);
  }
  return normalizeState(existing, options.conversationId);
}

export function updateState(stateDir, patch = {}) {
  const files = getRuntimeFiles(stateDir);
  const current = initState(stateDir, {
    conversationId: patch.conversationId || "default",
  });

  const next = {
    ...current,
    revision: (current.revision || 0) + 1,
    updatedAt: new Date().toISOString(),
  };

  if (typeof patch.mode === "string") {
    if (!VALID_MODES.has(patch.mode)) {
      throw new Error(`Invalid mode "${patch.mode}". Expected "fast" or "strict".`);
    }
    next.mode = patch.mode;
  }

  if (typeof patch.coreGoal === "string") {
    next.coreGoal = sanitizeSingleLine(patch.coreGoal, 400);
  }

  if (typeof patch.currentMilestone === "string") {
    next.currentMilestone = sanitizeSingleLine(patch.currentMilestone, 300);
  }

  if (Array.isArray(patch.addConstraints)) {
    next.constraints = mergeUniqueStrings(next.constraints, patch.addConstraints, 200);
  }
  if (Array.isArray(patch.replaceConstraints)) {
    next.constraints = mergeUniqueStrings([], patch.replaceConstraints, 200);
  }

  if (Array.isArray(patch.addNonGoals)) {
    next.nonGoals = mergeUniqueStrings(next.nonGoals, patch.addNonGoals, 200);
  }
  if (Array.isArray(patch.replaceNonGoals)) {
    next.nonGoals = mergeUniqueStrings([], patch.replaceNonGoals, 200);
  }

  if (Array.isArray(patch.addDecisions)) {
    next.lockedDecisions = mergeUniqueStrings(next.lockedDecisions, patch.addDecisions, 240);
  }
  if (Array.isArray(patch.replaceDecisions)) {
    next.lockedDecisions = mergeUniqueStrings([], patch.replaceDecisions, 240);
  }

  writeJsonAtomic(files.statePath, next);
  return next;
}

/**
 * Explicitly cherry-pick a single concise decision from a side branch into the clean core state.
 * Pure side-question chatter must NEVER be written here.
 */
export function cherryPickDecision(stateDir, decisionText) {
  const cleaned = sanitizeSingleLine(decisionText, 240);
  if (!cleaned) {
    throw new Error("Decision text cannot be empty.");
  }
  return updateState(stateDir, { addDecisions: [cleaned] });
}

export function setMode(stateDir, mode) {
  return updateState(stateDir, { mode });
}

export function resetState(stateDir, options = {}) {
  const files = getRuntimeFiles(stateDir);
  const current = readState(stateDir, options);
  const fresh = createEmptyState({
    conversationId: options.conversationId || current.conversationId,
    mode: options.mode || "fast",
  });
  writeJsonAtomic(files.statePath, fresh);
  return fresh;
}

/**
 * Formats an ultra-clean context brief strictly from state.json for Clean Worker Subagents.
 * Contains ZERO UI side-question history or failed draft trails.
 */
export function formatCleanBrief(state) {
  const lines = [
    "# Clean Core Task Anchor (state.json)",
    `- Mode: ${state.mode}`,
    `- Core Goal (P0): ${state.coreGoal || "(not set)"}`,
    `- Current Milestone: ${state.currentMilestone || "(not set)"}`,
  ];

  if (state.constraints.length > 0) {
    lines.push("- Hard Constraints:");
    for (const c of state.constraints) {
      lines.push(`  - ${c}`);
    }
  }

  if (state.nonGoals.length > 0) {
    lines.push("- Non-Goals (Out of Scope):");
    for (const ng of state.nonGoals) {
      lines.push(`  - ${ng}`);
    }
  }

  if (state.lockedDecisions.length > 0) {
    lines.push("- Locked Decisions:");
    for (const d of state.lockedDecisions) {
      lines.push(`  - ${d}`);
    }
  }

  return lines.join("\n");
}

function normalizeState(raw, fallbackConversationId) {
  return {
    schemaVersion: 1,
    conversationId: raw.conversationId || fallbackConversationId || "default",
    mode: VALID_MODES.has(raw.mode) ? raw.mode : "fast",
    coreGoal: typeof raw.coreGoal === "string" ? raw.coreGoal : "",
    currentMilestone: typeof raw.currentMilestone === "string" ? raw.currentMilestone : "",
    constraints: Array.isArray(raw.constraints) ? raw.constraints.filter((x) => typeof x === "string") : [],
    nonGoals: Array.isArray(raw.nonGoals) ? raw.nonGoals.filter((x) => typeof x === "string") : [],
    lockedDecisions: Array.isArray(raw.lockedDecisions)
      ? raw.lockedDecisions.filter((x) => typeof x === "string")
      : [],
    revision: Number.isInteger(raw.revision) ? raw.revision : 0,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

function sanitizeSingleLine(value, maxLen) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function mergeUniqueStrings(existing, additions, maxLen) {
  const result = [...existing];
  const seen = new Set(existing.map((s) => s.toLowerCase()));
  for (const item of additions) {
    const cleaned = sanitizeSingleLine(item, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}
