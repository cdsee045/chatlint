import crypto from "node:crypto";
import { ensureDir, getRuntimeFiles, readJsonSafe, writeJsonAtomic } from "./paths.mjs";

const TICKET_TTL_MS = 15 * 60 * 1000;
const MAX_HISTORY = 10;

export function hashContent(text) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").trim();
  return crypto.createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
}

export function createEmptyGate() {
  return {
    schemaVersion: 1,
    lastDeterministicPass: null,
    lastSemanticPass: null,
    turnRetries: {
      turnFingerprint: "",
      count: 0,
      lastBlockedAt: null,
      lastReasons: [],
    },
    history: [],
    updatedAt: new Date().toISOString(),
  };
}

export function initGate(stateDir) {
  const files = getRuntimeFiles(stateDir);
  ensureDir(files.stateDir);
  const existing = readJsonSafe(files.gatePath);
  if (existing && typeof existing === "object") {
    return normalizeGate(existing);
  }
  const fresh = createEmptyGate();
  writeJsonAtomic(files.gatePath, fresh);
  return fresh;
}

export function readGate(stateDir) {
  const files = getRuntimeFiles(stateDir);
  const existing = readJsonSafe(files.gatePath);
  if (!existing) return createEmptyGate();
  return normalizeGate(existing);
}

export function saveGate(stateDir, gate) {
  const files = getRuntimeFiles(stateDir);
  const updated = {
    ...normalizeGate(gate),
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(files.gatePath, updated);
  return updated;
}

export function recordDeterministicResult(stateDir, { text, filePath = "", mode = "fast", report }) {
  const gate = initGate(stateDir);
  const draftHash = hashContent(text);
  const now = new Date().toISOString();

  if (report.passed) {
    gate.lastDeterministicPass = {
      draftHash,
      mode,
      filePath,
      passedAt: now,
      rulesExecuted: report.rulesExecuted,
    };
  }

  appendHistory(gate, {
    type: "deterministic",
    mode,
    passed: report.passed,
    draftHash,
    errorCount: report.errors.length,
    timestamp: now,
  });

  return saveGate(stateDir, gate);
}

export function recordSemanticResult(
  stateDir,
  { text, filePath = "", verdict, judgeMode = "subagent" }
) {
  const gate = initGate(stateDir);
  const draftHash = hashContent(text);
  const now = new Date().toISOString();

  if (verdict.passed) {
    gate.lastSemanticPass = {
      draftHash,
      filePath,
      passedAt: now,
      p0Passed: verdict.p0Passed,
      judgeMode,
      summary: verdict.summary || "",
    };
  }

  appendHistory(gate, {
    type: "semantic",
    judgeMode,
    passed: verdict.passed,
    p0Passed: verdict.p0Passed,
    draftHash,
    failedIds: verdict.failedCriteria.map((c) => c.id),
    timestamp: now,
  });

  return saveGate(stateDir, gate);
}

export function isTicketFresh(ticket, nowMs = Date.now(), ttlMs = TICKET_TTL_MS) {
  if (!ticket || !ticket.passedAt) return false;
  const parsed = Date.parse(ticket.passedAt);
  if (Number.isNaN(parsed)) return false;
  return nowMs - parsed <= ttlMs;
}

export function incrementTurnRetry(stateDir, turnFingerprint, reasons) {
  const gate = initGate(stateDir);
  const sameTurn = gate.turnRetries.turnFingerprint === turnFingerprint;
  const nextCount = sameTurn ? gate.turnRetries.count + 1 : 1;

  gate.turnRetries = {
    turnFingerprint,
    count: nextCount,
    lastBlockedAt: new Date().toISOString(),
    lastReasons: reasons.slice(0, 6),
  };

  appendHistory(gate, {
    type: "stop_block",
    turnFingerprint,
    retryCount: nextCount,
    reasonCount: reasons.length,
    timestamp: gate.turnRetries.lastBlockedAt,
  });

  saveGate(stateDir, gate);
  return nextCount;
}

export function clearTurnRetry(stateDir, turnFingerprint) {
  const gate = initGate(stateDir);
  if (gate.turnRetries.turnFingerprint === turnFingerprint && gate.turnRetries.count > 0) {
    gate.turnRetries = {
      turnFingerprint,
      count: 0,
      lastBlockedAt: null,
      lastReasons: [],
    };
    saveGate(stateDir, gate);
  }
}

function appendHistory(gate, entry) {
  gate.history.push(entry);
  if (gate.history.length > MAX_HISTORY) {
    gate.history = gate.history.slice(gate.history.length - MAX_HISTORY);
  }
}

function normalizeGate(raw) {
  return {
    schemaVersion: 1,
    lastDeterministicPass: raw.lastDeterministicPass || null,
    lastSemanticPass: raw.lastSemanticPass || null,
    turnRetries: {
      turnFingerprint: raw.turnRetries?.turnFingerprint || "",
      count: Number.isInteger(raw.turnRetries?.count) ? raw.turnRetries.count : 0,
      lastBlockedAt: raw.turnRetries?.lastBlockedAt || null,
      lastReasons: Array.isArray(raw.turnRetries?.lastReasons) ? raw.turnRetries.lastReasons : [],
    },
    history: Array.isArray(raw.history) ? raw.history.slice(-MAX_HISTORY) : [],
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}
