import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMcpAppHandler, UI_RESOURCE_URI } from "../src/mcp-server.mjs";
import { PLUGIN_ROOT } from "../src/paths.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chatlint-mcp-"));
}

test("MCP App server declares UI entrypoints, reads bundled HTML, and enforces isolated lint-and-rewrite loop", async () => {
  const dataDir = makeTempDir();
  const capturedPayloads = [];
  let callIndex = 0;

  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    capturedPayloads.push(body);
    callIndex += 1;

    // On first call, emit a deliberate meta-leak so ChatLint Layer 1 catches & auto-rewrites it!
    let content;
    if (callIndex === 1) {
      content = "好的，按照你的要求，以下内容去掉了废话：SQLite 适合单机小事务写入。";
    } else if (callIndex === 2) {
      content = "SQLite 适合单机高频小事务写入，DuckDB 适合千万行聚合分析。";
    } else if (callIndex === 3) {
      content = "中午推荐吃牛肉拉面或盖浇饭，下午更抗饿。";
    } else {
      content = "最终单机方案：采集滚动落盘 Parquet，分析端用 DuckDB 只读查询。";
    }

    return {
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content } }] };
      },
    };
  };

  try {
    const handler = createMcpAppHandler({ dataDir, fetchImpl: mockFetch });

    // 1. Initialize & tools/list
    const initResp = await handler.handleJsonRpc({ jsonrpc: "2.0", id: 1, method: "initialize" });
    assert.equal(initResp.result.serverInfo.name, "chatlint-ui");

    const toolsResp = await handler.handleJsonRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const openTool = toolsResp.result.tools.find((t) => t.name === "open_branch_chat");
    assert.ok(openTool);
    assert.equal(openTool._meta.ui.resourceUri, UI_RESOURCE_URI);
    const entryTypes = openTool._meta["com.google.antigravity/ui"].entrypoints.map((e) => e.type);
    assert.deepEqual(entryTypes, ["aux_pane", "global"]);

    // 2. resources/read returns self-contained HTML without external CDN links
    const resResp = await handler.handleJsonRpc({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: UI_RESOURCE_URI },
    });
    const html = resResp.result.contents[0].text;
    assert.equal(resResp.result.contents[0].mimeType, "text/html;profile=mcp-app");
    assert.ok(html.includes("自动判断") && html.includes("回到主线") && html.includes("向右分支") && html.includes("新增一条分支"));
    assert.doesNotMatch(html, /https?:\/\/[^\s"'<>]+\.js/i);

    // 3. Configure mock openai-compatible provider
    const setResp = await handler.handleJsonRpc({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "chatlint_tree_settings",
        arguments: {
          provider: "openai-compatible",
          apiUrl: "https://example.invalid/v1",
          apiKey: "sk-test",
          model: "test-model",
        },
      },
    });
    assert.equal(setResp.result.structuredContent.settings.effectiveProvider, "openai-compatible");

    // 4. Send mainline turn -> triggers Layer 1 meta-leak rewrite cleanly!
    const sendMain1 = await handler.handleJsonRpc({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "chatlint_tree_send",
        arguments: {
          text: "调研 SQLite 与 DuckDB 本地日志分析选型",
          routeMode: "auto",
          currentView: { scope: "main" },
        },
      },
    });
    const sessionAfter1 = sendMain1.result.structuredContent.session;
    assert.equal(sessionAfter1.mainNodes.length, 1);
    assert.equal(sessionAfter1.mainNodes[0].lintRepaired, true);
    assert.doesNotMatch(sessionAfter1.mainNodes[0].ai, /按照你的要求/);

    // 5. Send unrelated side branch
    const sendSide = await handler.handleJsonRpc({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "chatlint_tree_send",
        arguments: {
          text: "顺便问下，中午吃什么好？",
          routeMode: "auto",
          currentView: sendMain1.result.structuredContent.view,
        },
      },
    });
    assert.equal(sendSide.result.structuredContent.view.scope, "branch");

    // 6. Send mainline turn #2 from inside side branch -> snaps back to main & sends ZERO side text to LLM
    const sendMain2 = await handler.handleJsonRpc({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "chatlint_tree_send",
        arguments: {
          text: "回到主线，给出最终单机日志选型方案",
          routeMode: "auto",
          currentView: sendSide.result.structuredContent.view,
        },
      },
    });
    assert.equal(sendMain2.result.structuredContent.view.scope, "main");
    assert.equal(sendMain2.result.structuredContent.session.mainNodes.length, 2);

    const finalLlmPayload = JSON.stringify(capturedPayloads.at(-1));
    assert.doesNotMatch(finalLlmPayload, /牛肉拉面/);
    assert.doesNotMatch(finalLlmPayload, /中午吃什么/);
    assert.match(finalLlmPayload, /SQLite/);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("stdio MCP server subprocess responds cleanly to initialize + tools/list + resources/list", () => {
  const dataDir = makeTempDir();
  try {
    const serverScript = path.join(PLUGIN_ROOT, "scripts", "mcp-app-server.mjs");
    const input = [
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      JSON.stringify({ jsonrpc: "2.0", id: 3, method: "resources/list" }),
    ].join("\n") + "\n";

    const res = spawnSync(process.execPath, [serverScript, `--data-dir=${dataDir}`], {
      cwd: PLUGIN_ROOT,
      input,
      encoding: "utf8",
    });

    assert.equal(res.status, 0);
    const lines = res.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(lines.length, 3);
    assert.equal(lines[0].id, 1);
    assert.equal(lines[1].id, 2);
    assert.ok(lines[1].result.tools.some((t) => t.name === "open_branch_chat"));
    assert.equal(lines[2].id, 3);
    assert.equal(lines[2].result.resources[0].uri, UI_RESOURCE_URI);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
