import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "ChatLint Branch Chat", version: "0.2.0" }, {});

const uiState = {
  sessions: [],
  activeSessionId: null,
  session: null,
  settings: null,
  view: { scope: "main", focusId: null },
  routeMode: "auto", // auto | main | extend | newBranch
  busy: false,
  settingsOpen: false,
  error: "",
};

const els = {
  sessionSelect: document.getElementById("sessionSelect"),
  newSessionBtn: document.getElementById("newSessionBtn"),
  dotTree: document.getElementById("dotTree"),
  statusDot: document.getElementById("statusDot"),
  contextTitle: document.getElementById("contextTitle"),
  goalInline: document.getElementById("goalInline"),
  topbarActions: document.getElementById("topbarActions"),
  settingsBtn: document.getElementById("settingsBtn"),
  settingsPopover: document.getElementById("settingsPopover"),
  providerSelect: document.getElementById("providerSelect"),
  apiFields: document.getElementById("apiFields"),
  apiUrlInput: document.getElementById("apiUrlInput"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  modelInput: document.getElementById("modelInput"),
  strictToggle: document.getElementById("strictToggle"),
  providerStatus: document.getElementById("providerStatus"),
  saveSettingsBtn: document.getElementById("saveSettingsBtn"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),
  chatStream: document.getElementById("chatStream"),
  errorBanner: document.getElementById("errorBanner"),
  chatForm: document.getElementById("chatForm"),
  chatInput: document.getElementById("chatInput"),
  hintText: document.getElementById("hintText"),
  sendBtn: document.getElementById("sendBtn"),
};

function applyHostContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

app.onhostcontextchanged = applyHostContext;

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    hydrateFromPayload(result.structuredContent, false);
  }
};

function hydrateFromPayload(payload, scroll = false) {
  if (!payload || typeof payload !== "object") return;
  if (Array.isArray(payload.sessions)) uiState.sessions = payload.sessions;
  if (payload.activeSessionId) uiState.activeSessionId = payload.activeSessionId;
  if (payload.session) uiState.session = payload.session;
  if (payload.settings) uiState.settings = payload.settings;
  if (payload.view) {
    uiState.view = payload.view;
  } else if (uiState.session) {
    ensureValidView();
  }
  uiState.error = "";
  render(scroll);
}

function ensureValidView() {
  const s = uiState.session;
  if (!s) return;
  if (uiState.view.scope === "branch") {
    const main = s.mainNodes.find((m) => m.id === uiState.view.mainId);
    const chain = main?.branchChains.find((c) => c.id === uiState.view.chainId);
    if (chain && chain.nodes.length > 0) return;
  }
  const lastMain = s.mainNodes[s.mainNodes.length - 1];
  uiState.view = { scope: "main", focusId: lastMain ? lastMain.id : null };
}

function getCurrentChainRef() {
  if (uiState.view.scope !== "branch" || !uiState.session) return null;
  const main = uiState.session.mainNodes.find((m) => m.id === uiState.view.mainId);
  const chain = main?.branchChains.find((c) => c.id === uiState.view.chainId);
  return chain ? { main, chain } : null;
}

async function callTool(name, args = {}) {
  const result = await app.callServerTool({ name, arguments: args });
  if (result?.isError) {
    const errText = result?.content?.[0]?.text || "请求失败";
    throw new Error(errText);
  }
  return result?.structuredContent || {};
}

function showError(msg) {
  uiState.error = String(msg || "");
  els.errorBanner.textContent = uiState.error;
  els.errorBanner.classList.toggle("visible", Boolean(uiState.error));
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMarkdown(text) {
  const raw = String(text || "");
  const parts = raw.split(/(```[\s\S]*?```)/g);
  return parts
    .map((part) => {
      if (part.startsWith("```") && part.endsWith("```")) {
        const inner = part.replace(/^```[^\n]*\n?/, "").replace(/```$/, "");
        return `<pre><code>${escapeHtml(inner)}</code></pre>`;
      }
      return escapeHtml(part)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .replace(/\n/g, "<br>");
    })
    .join("");
}

function shortTip(text, len = 16) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  return s.length > len ? `${s.slice(0, len)}…` : s;
}

function renderSessions() {
  els.sessionSelect.innerHTML = "";
  for (const s of uiState.sessions) {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = s.title || "新对话";
    opt.selected = s.id === uiState.activeSessionId;
    els.sessionSelect.appendChild(opt);
  }
}

function renderDotTree() {
  els.dotTree.innerHTML = "";
  const session = uiState.session;
  if (!session || session.mainNodes.length === 0) {
    const startDot = document.createElement("div");
    startDot.className = "dot-next";
    startDot.title = "发送第一条消息开始主线";
    els.dotTree.appendChild(startDot);
    return;
  }

  session.mainNodes.forEach((m, idx) => {
    const isLast = idx === session.mainNodes.length - 1;
    const isActiveMain = uiState.view.scope === "main" && uiState.view.focusId === m.id;
    const onMainScope = uiState.view.scope === "main";

    const row = document.createElement("div");
    row.className = "tree-row";

    const leftCol = document.createElement("div");
    leftCol.className = "tree-left-col";

    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = `dot-btn dot-main ${isActiveMain ? "active" : ""} ${!onMainScope ? "dim" : ""}`;
    dot.title = `主线 #${idx + 1}：${shortTip(m.user)}`;
    dot.onclick = () => {
      uiState.view = { scope: "main", focusId: m.id };
      if (uiState.routeMode === "extend") uiState.routeMode = "auto";
      render(true);
    };
    leftCol.appendChild(dot);

    const line = document.createElement("div");
    if (!isLast) {
      line.className = "v-line";
      line.style.minHeight = `${Math.max(24, m.branchChains.length * 24 + 12)}px`;
    } else {
      line.className = "v-line-tail";
    }
    leftCol.appendChild(line);
    row.appendChild(leftCol);

    if (m.branchChains.length > 0) {
      const branchCol = document.createElement("div");
      branchCol.className = "branch-col";

      m.branchChains.forEach((chain) => {
        const isDetail = chain.kind === "detail";
        const segColor = isDetail
          ? "var(--color-text-success, #16a34a)"
          : "var(--color-text-warning, #d97706)";

        const lane = document.createElement("div");
        lane.className = "branch-lane";

        chain.nodes.forEach((bn, bnIdx) => {
          const isBnActive =
            uiState.view.scope === "branch" &&
            uiState.view.chainId === chain.id &&
            uiState.view.focusId === bn.id;

          const seg = document.createElement("span");
          seg.className = "h-seg";
          seg.style.width = bnIdx === 0 ? "16px" : "12px";
          seg.style.borderColor = segColor;
          lane.appendChild(seg);

          const bDot = document.createElement("button");
          bDot.type = "button";
          bDot.className = `dot-btn ${isDetail ? "dot-detail" : "dot-unrelated"} ${isBnActive ? "active" : ""}`;
          bDot.title = `${isDetail ? "细节" : "旁路"} ${bnIdx + 1}：${shortTip(bn.user)}`;
          bDot.onclick = () => {
            uiState.view = {
              scope: "branch",
              mainId: m.id,
              chainId: chain.id,
              focusId: bn.id,
            };
            render(true);
          };
          lane.appendChild(bDot);
        });

        branchCol.appendChild(lane);
      });

      row.appendChild(branchCol);
    }

    els.dotTree.appendChild(row);
  });

  const nextDot = document.createElement("div");
  nextDot.className = "dot-next";
  nextDot.title = "下一条主线正事";
  els.dotTree.appendChild(nextDot);
}

function renderTopbarAndStream(scroll) {
  const session = uiState.session;
  els.topbarActions.innerHTML = "";
  els.chatStream.innerHTML = "";

  if (!session) return;

  if (uiState.view.scope === "main") {
    els.statusDot.style.background = "var(--color-text-info, #2563eb)";
    els.contextTitle.textContent = "主线";
    els.goalInline.textContent = session.coreGoal ? `· ${session.coreGoal}` : "· 点击设置主线目标";

    if (session.pickedNotes?.length > 0) {
      const meta = document.createElement("div");
      meta.className = "stream-meta";
      meta.innerHTML = session.pickedNotes
        .map((n) => `<div>✓ 摘录结论：${escapeHtml(n)}</div>`)
        .join("");
      els.chatStream.appendChild(meta);
    }

    if (session.mainNodes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.innerHTML =
        "<strong>竖向聊正事，向右开分支</strong>发出第一条消息开始主线；中途追问细节或问无关问题会自动向右分叉，主线保持零污染。";
      els.chatStream.appendChild(empty);
      return;
    }

    session.mainNodes.forEach((m, idx) => {
      const block = document.createElement("div");
      block.id = `msg-${m.id}`;
      block.className = `turn-block ${uiState.view.focusId === m.id ? "focused" : ""}`;

      const branchLinks = m.branchChains
        .map(
          (c) =>
            `<button type="button" class="link-action ${c.kind === "detail" ? "detail" : "unrelated"}" data-jump-main="${m.id}" data-jump-chain="${c.id}">↗ ${escapeHtml(c.label)}（${c.nodes.length}轮）</button>`
        )
        .join("");

      block.innerHTML = `
        <div class="user-row"><div class="user-bubble">${escapeHtml(m.user)}</div></div>
        <div class="ai-body">${renderMarkdown(m.ai)}</div>
        <div class="turn-actions">
          ${m.lintRepaired ? '<span class="repaired-tag">✓ 已自动过滤套话重写</span>' : ""}
          ${idx > 0 ? `<button type="button" class="link-action" data-move="${m.id}">挪去旁路 →</button>` : ""}
          ${branchLinks}
        </div>
      `;
      els.chatStream.appendChild(block);
    });

    els.chatStream.querySelectorAll("[data-move]").forEach((btn) => {
      btn.onclick = () => runMutation({ op: "move_to_branch", mainId: btn.dataset.move });
    });
    els.chatStream.querySelectorAll("[data-jump-chain]").forEach((btn) => {
      btn.onclick = () => {
        const m = session.mainNodes.find((x) => x.id === btn.dataset.jumpMain);
        const c = m?.branchChains.find((x) => x.id === btn.dataset.jumpChain);
        if (!c) return;
        uiState.view = {
          scope: "branch",
          mainId: m.id,
          chainId: c.id,
          focusId: c.nodes[c.nodes.length - 1].id,
        };
        render(true);
      };
    });
  } else {
    const ref = getCurrentChainRef();
    if (!ref) {
      ensureValidView();
      renderTopbarAndStream(false);
      return;
    }
    const mIdx = session.mainNodes.findIndex((m) => m.id === ref.main.id);
    const isDetail = ref.chain.kind === "detail";

    els.statusDot.style.background = isDetail
      ? "var(--color-text-success, #16a34a)"
      : "var(--color-text-warning, #d97706)";
    els.contextTitle.textContent = `${isDetail ? "细节分支" : "无关旁路"} · ${ref.chain.label}`;
    els.goalInline.textContent = `· 主线 #${mIdx + 1} 分出（不污染主线）`;

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "subtle-btn";
    backBtn.textContent = "回主线";
    backBtn.onclick = () => {
      uiState.view = {
        scope: "main",
        focusId: session.mainNodes[session.mainNodes.length - 1]?.id || null,
      };
      if (uiState.routeMode === "extend") uiState.routeMode = "auto";
      render(true);
    };
    els.topbarActions.appendChild(backBtn);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "subtle-btn danger";
    delBtn.textContent = "删分支";
    delBtn.onclick = () =>
      runMutation({ op: "delete_branch", mainId: ref.main.id, chainId: ref.chain.id });
    els.topbarActions.appendChild(delBtn);

    const origin = document.createElement("div");
    origin.className = "stream-meta";
    origin.textContent = isDetail
      ? `承接自主线 #${mIdx + 1}（「${shortTip(ref.main.user, 24)}」），此分支不会写回主线`
      : "独立旁路对话，与左侧主线完全隔离";
    els.chatStream.appendChild(origin);

    ref.chain.nodes.forEach((bn) => {
      const block = document.createElement("div");
      block.id = `msg-${bn.id}`;
      block.className = `turn-block ${uiState.view.focusId === bn.id ? "focused" : ""}`;
      block.innerHTML = `
        <div class="user-row"><div class="user-bubble">${escapeHtml(bn.user)}</div></div>
        <div class="ai-body">${renderMarkdown(bn.ai)}</div>
        <div class="turn-actions">
          ${bn.lintRepaired ? '<span class="repaired-tag">✓ 已自动过滤套话重写</span>' : ""}
          <button type="button" class="link-action" data-pull="${bn.id}">拉回主线 ↓</button>
          ${bn.promoted
            ? '<span class="repaired-tag">✓ 已摘 1 句回主线</span>'
            : `<button type="button" class="link-action" data-pick="${bn.id}">只摘 1 句结论回主线</button>`}
        </div>
      `;
      els.chatStream.appendChild(block);
    });

    els.chatStream.querySelectorAll("[data-pull]").forEach((btn) => {
      btn.onclick = () =>
        runMutation({
          op: "pull_to_main",
          mainId: ref.main.id,
          chainId: ref.chain.id,
          nodeId: btn.dataset.pull,
        });
    });
    els.chatStream.querySelectorAll("[data-pick]").forEach((btn) => {
      btn.onclick = () =>
        runMutation({
          op: "promote_conclusion",
          mainId: ref.main.id,
          chainId: ref.chain.id,
          nodeId: btn.dataset.pick,
        });
    });
  }

  if (scroll && uiState.view.focusId) {
    requestAnimationFrame(() => {
      const el = document.getElementById(`msg-${uiState.view.focusId}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }
}

function renderComposer() {
  document.querySelectorAll(".route-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.route === uiState.routeMode);
  });

  const hintMap = {
    auto: uiState.view.scope === "branch" ? "自动：追问向右 / 正事回主线" : "自动：正事向下 / 旁路向右",
    main: "将加入主线 ↓",
    extend: uiState.view.scope === "branch" ? "将向右延续 →" : "将向右开启分支 →",
    newBranch: "将新增一条分支 ↗",
  };
  els.hintText.textContent = uiState.busy ? "思考与审稿中…" : hintMap[uiState.routeMode];
  els.sendBtn.disabled = uiState.busy;
  els.sendBtn.textContent = uiState.busy ? "发送中" : "发送";
}

function renderSettingsPopover() {
  els.settingsPopover.classList.toggle("open", uiState.settingsOpen);
  const st = uiState.settings;
  if (!st) return;

  els.providerSelect.value = st.provider || "auto";
  els.apiUrlInput.value = st.apiUrl || "";
  els.apiKeyInput.placeholder = st.hasApiKey ? "已保存（留空则保持不变）" : "sk-...";
  els.modelInput.value = st.model || "gpt-4o-mini";
  els.strictToggle.checked = Boolean(st.strictMainline);

  const showApi = els.providerSelect.value === "openai-compatible";
  els.apiFields.style.display = showApi ? "flex" : "none";
  els.providerStatus.textContent = `当前生效：${st.effectiveProvider}`;
}

function render(scroll = false) {
  renderSessions();
  renderDotTree();
  renderTopbarAndStream(scroll);
  renderComposer();
  renderSettingsPopover();
}

async function runMutation(args) {
  if (uiState.busy) return;
  try {
    showError("");
    const data = await callTool("chatlint_tree_mutate", {
      sessionId: uiState.activeSessionId,
      ...args,
    });
    hydrateFromPayload(data, true);
  } catch (err) {
    showError(err.message);
  }
}

async function handleSend() {
  if (uiState.busy) return;
  const text = els.chatInput.value.trim();
  if (!text) return;

  uiState.busy = true;
  els.chatInput.value = "";
  showError("");
  renderComposer();

  try {
    const data = await callTool("chatlint_tree_send", {
      sessionId: uiState.activeSessionId,
      text,
      routeMode: uiState.routeMode,
      currentView: uiState.view,
    });
    uiState.routeMode = "auto";
    hydrateFromPayload(data, true);
  } catch (err) {
    els.chatInput.value = text;
    showError(err.message);
  } finally {
    uiState.busy = false;
    renderComposer();
  }
}

// UI event listeners
els.chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  handleSend();
});

els.chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    handleSend();
  }
});

document.querySelectorAll(".route-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    uiState.routeMode = btn.dataset.route;
    renderComposer();
  });
});

els.sessionSelect.addEventListener("change", () => {
  runMutation({ op: "select_session", sessionId: els.sessionSelect.value });
});

els.newSessionBtn.addEventListener("click", () => {
  runMutation({ op: "new_session" });
});

els.goalInline.addEventListener("click", () => {
  if (uiState.view.scope !== "main" || !uiState.session) return;
  const next = window.prompt("设置当前主线核心目标：", uiState.session.coreGoal || "");
  if (next !== null) {
    runMutation({ op: "set_goal", coreGoal: next });
  }
});

els.settingsBtn.addEventListener("click", () => {
  uiState.settingsOpen = !uiState.settingsOpen;
  renderSettingsPopover();
});

els.closeSettingsBtn.addEventListener("click", () => {
  uiState.settingsOpen = false;
  renderSettingsPopover();
});

els.providerSelect.addEventListener("change", () => {
  els.apiFields.style.display = els.providerSelect.value === "openai-compatible" ? "flex" : "none";
});

els.saveSettingsBtn.addEventListener("click", async () => {
  try {
    showError("");
    const apiKeyVal = els.apiKeyInput.value.trim();
    const res = await callTool("chatlint_tree_settings", {
      provider: els.providerSelect.value,
      apiUrl: els.apiUrlInput.value.trim(),
      apiKey: apiKeyVal || "__KEEP__",
      model: els.modelInput.value.trim() || "gpt-4o-mini",
      strictMainline: els.strictToggle.checked,
    });
    if (res.settings) uiState.settings = res.settings;
    els.apiKeyInput.value = "";
    uiState.settingsOpen = false;
    renderSettingsPopover();
  } catch (err) {
    showError(err.message);
  }
});

// Connect MCP App SDK and fetch initial tree state
async function init() {
  await app.connect();
  applyHostContext(app.getHostContext());

  if (!uiState.session) {
    try {
      const data = await callTool("chatlint_tree_get", {});
      hydrateFromPayload(data, false);
    } catch (err) {
      showError(err.message);
    }
  }
}

init().catch((err) => showError(err.message));
