import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { PLUGIN_ROOT } from "./paths.mjs";
import { generateIsolatedReply, loadProviderSettings, sanitizeSettingsForUi, saveProviderSettings } from "./tree/provider.mjs";
import {
  appendTurnToStore,
  buildIsolatedContext,
  classifyMessageRoute,
  getActiveSession,
  loadTreeStore,
  mutateTree,
} from "./tree/store.mjs";

export const UI_RESOURCE_URI = "ui://chatlint/branch-chat.html";
const PROTOCOL_VERSION = "2025-03-26";

export function createMcpAppHandler({ dataDir, uiHtmlPath, fetchImpl } = {}) {
  const resolvedDataDir = path.resolve(dataDir || path.join(PLUGIN_ROOT, ".chatlint-data"));
  const resolvedUiPath = path.resolve(
    uiHtmlPath || path.join(PLUGIN_ROOT, "ui", "dist", "branch-chat.html")
  );

  function buildUiStatePayload(store, session, extra = {}) {
    const settings = sanitizeSettingsForUi(loadProviderSettings(resolvedDataDir));
    return {
      activeSessionId: store.activeSessionId,
      sessions: store.sessions.map((s) => ({
        id: s.id,
        title: s.title,
        coreGoal: s.coreGoal,
        mainCount: s.mainNodes.length,
        updatedAt: s.updatedAt,
      })),
      session,
      settings,
      ...extra,
    };
  }

  function listTools() {
    return [
      {
        name: "open_branch_chat",
        title: "ChatLint 分支对话",
        description:
          "Open the minimalist 2D branching conversation panel (vertical mainline + rightward detail/side branches with physical context isolation).",
        inputSchema: {
          type: "object",
          properties: {
            coreGoal: {
              type: "string",
              description: "Optional core goal to seed a fresh mainline session.",
            },
          },
          additionalProperties: false,
        },
        _meta: {
          ui: { resourceUri: UI_RESOURCE_URI },
          "ui/resourceUri": UI_RESOURCE_URI,
          "com.google.antigravity/ui": {
            entrypoints: [
              { type: "aux_pane", title: "ChatLint 分支对话" },
              { type: "global", title: "ChatLint 分支对话" },
            ],
          },
        },
      },
      {
        name: "chatlint_tree_get",
        title: "Read ChatLint conversation tree",
        description: "Fetch the active 2D conversation tree, sessions list, and provider settings.",
        inputSchema: {
          type: "object",
          properties: {
            sessionId: { type: "string" },
          },
          additionalProperties: false,
        },
        _meta: { ui: { visibility: ["app"] } },
      },
      {
        name: "chatlint_tree_send",
        title: "Send isolated turn in ChatLint tree",
        description:
          "Route a user message (auto / main / extend / newBranch), construct physically isolated context, run pre-delivery lint, and persist the reply.",
        inputSchema: {
          type: "object",
          properties: {
            sessionId: { type: "string" },
            text: { type: "string" },
            routeMode: {
              type: "string",
              enum: ["auto", "main", "extend", "newBranch"],
            },
            currentView: {
              type: "object",
              properties: {
                scope: { type: "string", enum: ["main", "branch"] },
                mainId: { type: "string" },
                chainId: { type: "string" },
                focusId: { type: ["string", "null"] },
              },
            },
          },
          required: ["text"],
          additionalProperties: false,
        },
        _meta: { ui: { visibility: ["app"] } },
      },
      {
        name: "chatlint_tree_mutate",
        title: "Mutate ChatLint conversation tree",
        description:
          "Perform user-driven corrections or session actions (pull_to_main, move_to_branch, promote_conclusion, delete_branch, set_goal, new_session, select_session, delete_session).",
        inputSchema: {
          type: "object",
          properties: {
            op: { type: "string" },
            sessionId: { type: "string" },
            mainId: { type: "string" },
            chainId: { type: "string" },
            nodeId: { type: "string" },
            coreGoal: { type: "string" },
            summary: { type: "string" },
          },
          required: ["op"],
          additionalProperties: false,
        },
        _meta: { ui: { visibility: ["app"] } },
      },
      {
        name: "chatlint_tree_settings",
        title: "Read or update ChatLint provider settings",
        description: "Configure AI provider (auto, claude-cli, codex-cli, openai-compatible, demo) and strict mainline linting.",
        inputSchema: {
          type: "object",
          properties: {
            provider: { type: "string" },
            apiUrl: { type: "string" },
            apiKey: { type: "string" },
            model: { type: "string" },
            strictMainline: { type: "boolean" },
          },
          additionalProperties: false,
        },
        _meta: { ui: { visibility: ["app"] } },
      },
    ];
  }

  function listResources() {
    return [
      {
        uri: UI_RESOURCE_URI,
        name: "ChatLint 分支对话",
        description: "Minimalist 2D branching chat UI with vertical mainline and rightward branches.",
        mimeType: "text/html;profile=mcp-app",
        _meta: { ui: { prefersBorder: false } },
      },
    ];
  }

  function readResource(uri) {
    if (uri !== UI_RESOURCE_URI) {
      throw Object.assign(new Error(`Unknown resource URI: ${uri}`), { code: -32002 });
    }
    if (!fs.existsSync(resolvedUiPath)) {
      throw Object.assign(
        new Error(`Bundled UI HTML not found at ${resolvedUiPath}. Run \`npm run build:ui\`.`),
        { code: -32603 }
      );
    }
    const html = fs.readFileSync(resolvedUiPath, "utf8");
    return {
      contents: [
        {
          uri: UI_RESOURCE_URI,
          mimeType: "text/html;profile=mcp-app",
          text: html,
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    };
  }

  async function callTool(name, args = {}) {
    if (name === "open_branch_chat") {
      let store = loadTreeStore(resolvedDataDir);
      let session = getActiveSession(store);
      if (typeof args.coreGoal === "string" && args.coreGoal.trim()) {
        const res = mutateTree(resolvedDataDir, { op: "new_session", coreGoal: args.coreGoal });
        store = res.store;
        session = res.session;
      }
      const payload = buildUiStatePayload(store, session);
      return {
        content: [
          {
            type: "text",
            text: `已打开 ChatLint 分支对话面板（当前会话：${session.title}，主线 ${session.mainNodes.length} 步）。`,
          },
        ],
        structuredContent: payload,
      };
    }

    if (name === "chatlint_tree_get") {
      const store = loadTreeStore(resolvedDataDir);
      const session = getActiveSession(store, args.sessionId);
      const payload = buildUiStatePayload(store, session);
      return {
        content: [{ type: "text", text: `Session "${session.title}" loaded.` }],
        structuredContent: payload,
      };
    }

    if (name === "chatlint_tree_send") {
      const text = String(args.text || "").trim();
      if (!text) {
        return {
          isError: true,
          content: [{ type: "text", text: "消息内容不能为空。" }],
        };
      }

      const store = loadTreeStore(resolvedDataDir);
      const session = getActiveSession(store, args.sessionId);
      const route = classifyMessageRoute({
        text,
        routeMode: args.routeMode || "auto",
        session,
        currentView: args.currentView || { scope: "main" },
      });
      const isolatedContext = buildIsolatedContext({ session, route, userText: text });

      const result = await generateIsolatedReply({
        dataDir: resolvedDataDir,
        isolatedContext,
        route,
        session,
        userText: text,
        fetchImpl,
      });

      const saved = appendTurnToStore(resolvedDataDir, {
        sessionId: session.id,
        route,
        userText: text,
        aiText: result.text,
        lintRepaired: result.lintRepaired,
        provider: result.provider,
      });

      const payload = buildUiStatePayload(saved.store, saved.session, {
        view: saved.view,
        lastRoute: route,
        isolationScope: isolatedContext.isolationScope,
      });
      return {
        content: [{ type: "text", text: result.text }],
        structuredContent: payload,
      };
    }

    if (name === "chatlint_tree_mutate") {
      const res = mutateTree(resolvedDataDir, args);
      const payload = buildUiStatePayload(res.store, res.session, {
        view: res.view,
      });
      return {
        content: [{ type: "text", text: `Tree mutation "${args.op}" applied.` }],
        structuredContent: payload,
      };
    }

    if (name === "chatlint_tree_settings") {
      const updated =
        Object.keys(args || {}).length > 0
          ? saveProviderSettings(resolvedDataDir, args)
          : sanitizeSettingsForUi(loadProviderSettings(resolvedDataDir));
      return {
        content: [{ type: "text", text: `Provider active: ${updated.effectiveProvider}` }],
        structuredContent: { settings: updated },
      };
    }

    throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32601 });
  }

  async function handleJsonRpc(message) {
    if (!message || typeof message !== "object") return null;
    const { id, method, params } = message;

    // Notifications (no id) require no response
    if (id === undefined || id === null) {
      return null;
    }

    try {
      let result;
      if (method === "initialize") {
        result = {
          protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: "chatlint-ui",
            version: "0.2.0",
          },
        };
      } else if (method === "ping") {
        result = {};
      } else if (method === "tools/list") {
        result = { tools: listTools() };
      } else if (method === "tools/call") {
        result = await callTool(params?.name, params?.arguments || {});
      } else if (method === "resources/list") {
        result = { resources: listResources() };
      } else if (method === "resources/read") {
        result = readResource(params?.uri);
      } else {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        };
      }

      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      if (method === "tools/call" && err.code !== -32601) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: err.message || String(err) }],
          },
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: typeof err.code === "number" ? err.code : -32603,
          message: err.message || String(err),
        },
      };
    }
  }

  return { handleJsonRpc, listTools, listResources, readResource, callTool };
}

export function startStdioMcpServer(options = {}) {
  const handler = createMcpAppHandler(options);
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        })}\n`
      );
      return;
    }

    const resp = await handler.handleJsonRpc(msg);
    if (resp) {
      process.stdout.write(`${JSON.stringify(resp)}\n`);
    }
  });
}
