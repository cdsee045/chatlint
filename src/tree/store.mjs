import crypto from "node:crypto";
import path from "node:path";
import { ensureDir, readJsonSafe, writeJsonAtomic } from "../paths.mjs";

const MAIN_ADVANCE_HINTS = [
  "回到主线",
  "回主线",
  "继续主线",
  "下一步",
  "推进",
  "最终方案",
  "最终结论",
  "总结方案",
  "给出结论",
  "开始实现",
  "进入下一阶段",
  "明白了，",
  "明白了,",
  "ok，继续",
  "好的，继续",
];

const UNRELATED_HINTS = [
  "顺便问下",
  "顺便问一下",
  "题外话",
  "无关问题",
  "换个话题",
  "中午吃",
  "吃什么",
  "今天天气",
  "查个天气",
  "买机票",
  "电影推荐",
];

const DETAIL_HINTS = [
  "具体是",
  "具体怎么",
  "具体原因",
  "什么意思",
  "为什么会",
  "怎么理解",
  "举个例子",
  "展开说说",
  "细节",
  "原理是",
  "会不会",
  "多久",
  "参数怎么",
  "补充问下",
  "追问",
];

function makeId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString("hex")}`;
}

export function shortLabel(text, maxLen = 14) {
  const cleaned = String(text || "").replace(/\s+/g, " ").replace(/[？?！!。，,]+$/g, "").trim();
  if (!cleaned) return "未命名";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

export function createStarterSession() {
  const now = new Date().toISOString();
  const sId = makeId("s");
  return {
    id: sId,
    title: "新对话",
    coreGoal: "",
    pickedNotes: [],
    createdAt: now,
    updatedAt: now,
    mainNodes: [],
  };
}

export function getStorePath(dataDir) {
  return path.join(path.resolve(dataDir), "tree-store.json");
}

export function loadTreeStore(dataDir) {
  ensureDir(dataDir);
  const storePath = getStorePath(dataDir);
  const existing = readJsonSafe(storePath);
  if (existing && Array.isArray(existing.sessions) && existing.sessions.length > 0) {
    if (!existing.sessions.some((s) => s.id === existing.activeSessionId)) {
      existing.activeSessionId = existing.sessions[0].id;
    }
    return existing;
  }

  const starter = createStarterSession();
  const fresh = {
    schemaVersion: 1,
    activeSessionId: starter.id,
    sessions: [starter],
  };
  writeJsonAtomic(storePath, fresh);
  return fresh;
}

export function saveTreeStore(dataDir, store) {
  const storePath = getStorePath(dataDir);
  writeJsonAtomic(storePath, store);
  return store;
}

export function getActiveSession(store, sessionId) {
  const targetId = sessionId || store.activeSessionId;
  const found = store.sessions.find((s) => s.id === targetId);
  return found || store.sessions[0];
}

export function createSession(dataDir, { title = "", coreGoal = "" } = {}) {
  const store = loadTreeStore(dataDir);
  const s = createStarterSession();
  if (coreGoal.trim()) {
    s.coreGoal = coreGoal.trim().slice(0, 300);
    s.title = title.trim() || shortLabel(s.coreGoal, 16);
  } else if (title.trim()) {
    s.title = title.trim().slice(0, 40);
  }
  store.sessions.unshift(s);
  store.activeSessionId = s.id;
  saveTreeStore(dataDir, store);
  return { store, session: s };
}

/**
 * Classifies where a message should attach:
 * - "main": appends downward to the left vertical mainline
 * - "extend": appends rightward on the currently focused horizontal branch
 * - "newBranch": creates a new horizontal branch protruding rightward from the anchor main node
 */
export function classifyMessageRoute({
  text,
  routeMode = "auto",
  session,
  currentView = { scope: "main" },
}) {
  const trimmed = String(text || "").trim();
  const lower = trimmed.toLowerCase();
  const hasMainNodes = Array.isArray(session?.mainNodes) && session.mainNodes.length > 0;

  if (!hasMainNodes) {
    return { action: "main", kind: "main", reason: "first_turn_establishes_mainline" };
  }

  const anchorMain = resolveAnchorMain(session, currentView);
  const currentChain = resolveCurrentChain(session, currentView);

  if (routeMode === "main") {
    return { action: "main", kind: "main", reason: "manual_main" };
  }

  if (routeMode === "extend") {
    if (currentChain) {
      return {
        action: "extend",
        kind: currentChain.chain.kind,
        mainId: currentChain.main.id,
        chainId: currentChain.chain.id,
        reason: "manual_extend",
      };
    }
    return {
      action: "newBranch",
      kind: "detail",
      mainId: anchorMain.id,
      reason: "manual_extend_from_main",
    };
  }

  if (routeMode === "newBranch") {
    const isUnrelated = UNRELATED_HINTS.some((h) => lower.includes(h));
    return {
      action: "newBranch",
      kind: isUnrelated ? "unrelated" : "detail",
      mainId: anchorMain.id,
      reason: "manual_new_branch",
    };
  }

  // Auto routing
  if (UNRELATED_HINTS.some((h) => lower.includes(h))) {
    return {
      action: "newBranch",
      kind: "unrelated",
      mainId: anchorMain.id,
      reason: "auto_unrelated_signal",
    };
  }

  if (MAIN_ADVANCE_HINTS.some((h) => lower.includes(h))) {
    return { action: "main", kind: "main", reason: "auto_main_advance" };
  }

  if (currentChain) {
    // Stay on current rightward chain for follow-up questions unless the user clearly shifts topic
    const looksLikeFollowup =
      DETAIL_HINTS.some((h) => lower.includes(h)) ||
      trimmed.endsWith("？") ||
      trimmed.endsWith("?") ||
      hasKeywordOverlap(trimmed, currentChain.chain);

    if (looksLikeFollowup) {
      return {
        action: "extend",
        kind: currentChain.chain.kind,
        mainId: currentChain.main.id,
        chainId: currentChain.chain.id,
        reason: "auto_extend_chain",
      };
    }
    // Check overlap with mainline goal: if strongly aligned with mainline, snap back to vertical mainline
    if (hasMainlineOverlap(trimmed, session)) {
      return { action: "main", kind: "main", reason: "auto_snap_back_to_main" };
    }
    // Otherwise stay on the active chain rather than scattering fragments
    return {
      action: "extend",
      kind: currentChain.chain.kind,
      mainId: currentChain.main.id,
      chainId: currentChain.chain.id,
      reason: "auto_continue_active_chain",
    };
  }

  // Focused on mainline: route detail clarifications rightward, default safely to mainline
  if (DETAIL_HINTS.some((h) => lower.includes(h))) {
    return {
      action: "newBranch",
      kind: "detail",
      mainId: anchorMain.id,
      reason: "auto_detail_branch",
    };
  }

  return { action: "main", kind: "main", reason: "auto_default_main" };
}

/**
 * Builds the physically isolated message array sent to the AI backend.
 * - Mainline NEVER sees any horizontal branch messages.
 * - Detail branch sees mainline up to its fork point + prior turns on THIS branch only.
 * - Unrelated branch sees ONLY turns on THIS unrelated branch (zero mainline baggage).
 */
export function buildIsolatedContext({ session, route, userText }) {
  const goalLine = session.coreGoal ? `核心正事目标：${session.coreGoal}` : "";
  const pickedBlock =
    session.pickedNotes && session.pickedNotes.length > 0
      ? `已确认摘录进主线的关键结论：\n${session.pickedNotes.map((n) => `- ${n}`).join("\n")}`
      : "";

  const cleanStyleRule =
    "输出要求：直奔主题，用清晰自然的中文作答，禁止客套寒暄（如“这是一个好问题”）、禁止复述或自我表白遵守了什么指令、禁止堆砌空洞套话。";

  if (route.action === "main") {
    const messages = [];
    for (const m of session.mainNodes) {
      messages.push({ role: "user", content: m.user });
      messages.push({ role: "assistant", content: m.ai });
    }
    messages.push({ role: "user", content: userText });

    const systemParts = [
      "你正在推进用户的核心主线任务。",
      goalLine,
      pickedBlock,
      cleanStyleRule,
    ].filter(Boolean);

    return {
      systemPrompt: systemParts.join("\n\n"),
      messages,
      isolationScope: "mainline-only",
      visibleMainCount: session.mainNodes.length,
      visibleBranchCount: 0,
    };
  }

  // Branch execution (detail or unrelated)
  const mainIdx = Math.max(
    0,
    session.mainNodes.findIndex((m) => m.id === route.mainId)
  );
  const mainNode = session.mainNodes[mainIdx];
  const chain =
    route.action === "extend" && mainNode
      ? mainNode.branchChains.find((c) => c.id === route.chainId)
      : null;

  const isDetail = route.kind === "detail";
  const messages = [];

  if (isDetail && mainNode) {
    // Inherit ONLY mainline up to the fork point (no sibling branches, no later main nodes)
    for (let i = 0; i <= mainIdx; i += 1) {
      messages.push({ role: "user", content: session.mainNodes[i].user });
      messages.push({ role: "assistant", content: session.mainNodes[i].ai });
    }
  }

  if (chain) {
    for (const bn of chain.nodes) {
      messages.push({ role: "user", content: bn.user });
      messages.push({ role: "assistant", content: bn.ai });
    }
  }

  messages.push({ role: "user", content: userText });

  const systemParts = isDetail
    ? [
        "你正在回答用户针对当前任务细节的分支追问。请围绕该细节清晰拆解，不要擅自改写或跳过主线进度。",
        goalLine,
        cleanStyleRule,
      ].filter(Boolean)
    : [
        "你正在一条完全独立的临时旁路里回答用户的插曲问题，与主线任务无关，请简洁直接作答。",
        cleanStyleRule,
      ];

  return {
    systemPrompt: systemParts.join("\n\n"),
    messages,
    isolationScope: isDetail ? "fork-prefix-plus-chain" : "isolated-unrelated-chain",
    visibleMainCount: isDetail && mainNode ? mainIdx + 1 : 0,
    visibleBranchCount: chain ? chain.nodes.length : 0,
  };
}

export function appendTurnToStore(
  dataDir,
  { sessionId, route, userText, aiText, lintRepaired = false, provider = "demo" }
) {
  const store = loadTreeStore(dataDir);
  const session = getActiveSession(store, sessionId);
  const now = new Date().toISOString();

  let newView;
  if (route.action === "main") {
    const id = makeId("m");
    session.mainNodes.push({
      id,
      user: userText,
      ai: aiText,
      lintRepaired,
      provider,
      createdAt: now,
      branchChains: [],
    });
    if (!session.coreGoal) {
      session.coreGoal = shortLabel(userText, 60);
      if (session.title === "新对话") {
        session.title = shortLabel(userText, 16);
      }
    }
    newView = { scope: "main", focusId: id };
  } else if (route.action === "extend") {
    const main = session.mainNodes.find((m) => m.id === route.mainId) || session.mainNodes.at(-1);
    const chain = main?.branchChains.find((c) => c.id === route.chainId);
    if (!main || !chain) {
      return appendTurnToStore(dataDir, {
        sessionId: session.id,
        route: { action: "newBranch", kind: route.kind || "detail", mainId: main?.id },
        userText,
        aiText,
        lintRepaired,
        provider,
      });
    }
    const nodeId = makeId("b");
    chain.nodes.push({
      id: nodeId,
      user: userText,
      ai: aiText,
      summary: summarizeForCherryPick(userText, aiText),
      promoted: false,
      lintRepaired,
      provider,
      createdAt: now,
    });
    newView = { scope: "branch", mainId: main.id, chainId: chain.id, focusId: nodeId };
  } else {
    const main = session.mainNodes.find((m) => m.id === route.mainId) || session.mainNodes.at(-1);
    const chainId = makeId("c");
    const nodeId = makeId("b");
    main.branchChains.push({
      id: chainId,
      kind: route.kind === "unrelated" ? "unrelated" : "detail",
      label: shortLabel(userText, 10),
      createdAt: now,
      nodes: [
        {
          id: nodeId,
          user: userText,
          ai: aiText,
          summary: summarizeForCherryPick(userText, aiText),
          promoted: false,
          lintRepaired,
          provider,
          createdAt: now,
        },
      ],
    });
    newView = { scope: "branch", mainId: main.id, chainId, focusId: nodeId };
  }

  session.updatedAt = now;
  saveTreeStore(dataDir, store);
  return { store, session, view: newView };
}

export function mutateTree(dataDir, payload = {}) {
  const store = loadTreeStore(dataDir);
  const session = getActiveSession(store, payload.sessionId);
  const now = new Date().toISOString();
  let view = null;

  switch (payload.op) {
    case "set_goal": {
      session.coreGoal = String(payload.coreGoal || "").trim().slice(0, 300);
      if (session.coreGoal && session.title === "新对话") {
        session.title = shortLabel(session.coreGoal, 16);
      }
      session.updatedAt = now;
      break;
    }

    case "select_session": {
      if (store.sessions.some((s) => s.id === payload.sessionId)) {
        store.activeSessionId = payload.sessionId;
      }
      const next = getActiveSession(store, store.activeSessionId);
      const lastMain = next.mainNodes.at(-1);
      view = lastMain ? { scope: "main", focusId: lastMain.id } : { scope: "main", focusId: null };
      break;
    }

    case "new_session": {
      const created = createStarterSession();
      if (payload.coreGoal) {
        created.coreGoal = String(payload.coreGoal).trim().slice(0, 300);
        created.title = shortLabel(created.coreGoal, 16);
      }
      store.sessions.unshift(created);
      store.activeSessionId = created.id;
      saveTreeStore(dataDir, store);
      return { store, session: created, view: { scope: "main", focusId: null } };
    }

    case "delete_session": {
      store.sessions = store.sessions.filter((s) => s.id !== payload.sessionId);
      if (store.sessions.length === 0) {
        const fresh = createStarterSession();
        store.sessions.push(fresh);
      }
      store.activeSessionId = store.sessions[0].id;
      const active = store.sessions[0];
      const lastMain = active.mainNodes.at(-1);
      view = lastMain ? { scope: "main", focusId: lastMain.id } : { scope: "main", focusId: null };
      saveTreeStore(dataDir, store);
      return { store, session: active, view };
    }

    case "pull_to_main": {
      const main = session.mainNodes.find((m) => m.id === payload.mainId);
      const chain = main?.branchChains.find((c) => c.id === payload.chainId);
      if (!chain) throw new Error("Branch chain not found.");
      const idx = chain.nodes.findIndex((n) => n.id === payload.nodeId);
      if (idx === -1) throw new Error("Branch node not found.");
      const [node] = chain.nodes.splice(idx, 1);
      if (chain.nodes.length === 0) {
        main.branchChains = main.branchChains.filter((c) => c.id !== chain.id);
      }
      const newMainId = makeId("m");
      session.mainNodes.push({
        id: newMainId,
        user: node.user,
        ai: node.ai,
        lintRepaired: Boolean(node.lintRepaired),
        provider: node.provider || "pulled",
        createdAt: now,
        branchChains: [],
      });
      session.updatedAt = now;
      view = { scope: "main", focusId: newMainId };
      break;
    }

    case "move_to_branch": {
      const idx = session.mainNodes.findIndex((m) => m.id === payload.mainId);
      if (idx <= 0) {
        throw new Error("Cannot move the root main node to a side branch.");
      }
      const [node] = session.mainNodes.splice(idx, 1);
      const prevMain = session.mainNodes[idx - 1];
      const chainId = makeId("c");
      const nodeId = makeId("b");
      prevMain.branchChains.push({
        id: chainId,
        kind: "detail",
        label: shortLabel(node.user, 10),
        createdAt: now,
        nodes: [
          {
            id: nodeId,
            user: node.user,
            ai: node.ai,
            summary: summarizeForCherryPick(node.user, node.ai),
            promoted: false,
            lintRepaired: Boolean(node.lintRepaired),
            provider: node.provider || "moved",
            createdAt: now,
          },
        ],
      });
      if (Array.isArray(node.branchChains) && node.branchChains.length > 0) {
        prevMain.branchChains.push(...node.branchChains);
      }
      session.updatedAt = now;
      view = { scope: "branch", mainId: prevMain.id, chainId, focusId: nodeId };
      break;
    }

    case "promote_conclusion": {
      const main = session.mainNodes.find((m) => m.id === payload.mainId);
      const chain = main?.branchChains.find((c) => c.id === payload.chainId);
      const node = chain?.nodes.find((n) => n.id === payload.nodeId);
      if (!node) throw new Error("Branch node not found.");
      const noteText = String(payload.summary || node.summary || shortLabel(node.ai, 48)).trim();
      if (noteText && !session.pickedNotes.includes(noteText)) {
        session.pickedNotes.push(noteText);
      }
      node.promoted = true;
      session.updatedAt = now;
      view = { scope: "branch", mainId: main.id, chainId: chain.id, focusId: node.id };
      break;
    }

    case "delete_branch": {
      const main = session.mainNodes.find((m) => m.id === payload.mainId);
      if (!main) throw new Error("Main node not found.");
      main.branchChains = main.branchChains.filter((c) => c.id !== payload.chainId);
      session.updatedAt = now;
      view = { scope: "main", focusId: main.id };
      break;
    }

    default:
      throw new Error(`Unsupported tree mutation op: "${payload.op}"`);
  }

  saveTreeStore(dataDir, store);
  return { store, session, view };
}

function resolveAnchorMain(session, currentView) {
  if (currentView?.scope === "main" && currentView.focusId) {
    const found = session.mainNodes.find((m) => m.id === currentView.focusId);
    if (found) return found;
  }
  if (currentView?.scope === "branch" && currentView.mainId) {
    const found = session.mainNodes.find((m) => m.id === currentView.mainId);
    if (found) return found;
  }
  return session.mainNodes.at(-1);
}

function resolveCurrentChain(session, currentView) {
  if (currentView?.scope !== "branch" || !currentView.chainId) return null;
  const main = session.mainNodes.find((m) => m.id === currentView.mainId);
  const chain = main?.branchChains.find((c) => c.id === currentView.chainId);
  return chain ? { main, chain } : null;
}

function extractTokens(text) {
  const words = String(text || "")
    .toLowerCase()
    .match(/[a-z0-9_]{2,}|[\u4e00-\u9fa5]{2,}/g);
  return new Set(words || []);
}

function hasKeywordOverlap(text, chain) {
  const queryTokens = extractTokens(text);
  if (queryTokens.size === 0) return false;
  const chainText = `${chain.label} ${chain.nodes.map((n) => `${n.user} ${n.ai}`).join(" ")}`;
  const chainTokens = extractTokens(chainText);
  for (const token of queryTokens) {
    if (chainTokens.has(token)) return true;
  }
  return false;
}

function hasMainlineOverlap(text, session) {
  const queryTokens = extractTokens(text);
  if (queryTokens.size === 0) return false;
  const mainText = `${session.coreGoal} ${session.mainNodes.map((m) => m.user).join(" ")}`;
  const mainTokens = extractTokens(mainText);
  let hits = 0;
  for (const token of queryTokens) {
    if (mainTokens.has(token)) hits += 1;
  }
  return hits >= 2;
}

function summarizeForCherryPick(userText, aiText) {
  const firstLine = String(aiText || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*#\d.\s]+/, "").trim())
    .find((l) => l.length >= 6);
  if (firstLine) {
    return firstLine.length > 56 ? `${firstLine.slice(0, 56)}…` : firstLine;
  }
  return shortLabel(userText, 40);
}
