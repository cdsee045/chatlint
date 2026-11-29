import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PLUGIN_ROOT = path.resolve(__dirname, "..");

export function resolveStateDir({
  stateDir,
  artifactDirectoryPath,
  conversationId,
  cwd,
} = {}) {
  if (stateDir) {
    return path.resolve(stateDir);
  }
  if (artifactDirectoryPath) {
    return path.join(path.resolve(artifactDirectoryPath), "chatlint");
  }
  if (process.env.CHATLINT_STATE_DIR) {
    return path.resolve(process.env.CHATLINT_STATE_DIR);
  }
  const baseCwd = cwd ? path.resolve(cwd) : process.cwd();
  const safeId = sanitizeSegment(conversationId || "default");
  return path.join(baseCwd, ".chatlint", safeId);
}

export function sanitizeSegment(value) {
  const cleaned = String(value || "default").replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned.length > 0 ? cleaned.slice(0, 80) : "default";
}

export function getRuntimeFiles(stateDir) {
  const dir = path.resolve(stateDir);
  return {
    stateDir: dir,
    statePath: path.join(dir, "state.json"),
    gatePath: path.join(dir, "gate.json"),
    draftsDir: path.join(dir, "drafts"),
    errorLogPath: path.join(dir, "hook-errors.log"),
  };
}

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, filePath);
}

export function loadRulesConfig(customPath) {
  const configPath = customPath
    ? path.resolve(customPath)
    : path.join(PLUGIN_ROOT, "config", "default-rules.json");
  return readJsonSafe(configPath, {
    maxStopRetries: 2,
    defaultMode: "fast",
    requireSemanticInStrictMode: true,
    rules: {},
  });
}

export function loadRubricConfig(customPath) {
  const configPath = customPath
    ? path.resolve(customPath)
    : path.join(PLUGIN_ROOT, "config", "rubric.json");
  return readJsonSafe(configPath, {
    version: "1.0",
    ruleBudget: 8,
    priorityOrder: ["P0", "P1", "P2"],
    criteria: [],
  });
}
