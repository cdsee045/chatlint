import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PLUGIN_ROOT } from "../src/paths.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chatlint-hooks-"));
}

function runNodeScript(relScript, { args = [], stdinObj = null } = {}) {
  const scriptPath = path.join(PLUGIN_ROOT, relScript);
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: PLUGIN_ROOT,
    input: stdinObj !== null ? JSON.stringify(stdinObj) : undefined,
    encoding: "utf8",
  });
  return res;
}

function writeTranscript(filePath, assistantText) {
  const entry = {
    plannerResponse: {
      response: assistantText,
    },
  };
  fs.writeFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");
}

test("SessionStart -> fast Stop hook blocks meta-leak and respects anti-infinite-loop retry cap", () => {
  const tempRoot = makeTempDir();
  const artifactDir = path.join(tempRoot, "artifacts");
  const transcriptPath = path.join(tempRoot, "transcript.jsonl");
  fs.mkdirSync(artifactDir, { recursive: true });

  try {
    // 1. SessionStart initializes state.json & gate.json
    const startRes = runNodeScript("scripts/hooks/session-start.mjs", {
      stdinObj: {
        conversationId: "test-conv-fast",
        artifactDirectoryPath: artifactDir,
        cwd: tempRoot,
      },
    });
    assert.equal(startRes.status, 0);
    assert.deepEqual(JSON.parse(startRes.stdout), {});
    assert.ok(fs.existsSync(path.join(artifactDir, "chatlint", "state.json")));
    assert.ok(fs.existsSync(path.join(artifactDir, "chatlint", "gate.json")));

    // 2. Bad reply with meta-instruction echo -> Stop hook returns decision: "continue"
    writeTranscript(transcriptPath, "好的，按照你的要求，以下内容直接回答：方案 A 更合适。");
    const block1 = runNodeScript("scripts/hooks/stop-gate.mjs", {
      stdinObj: {
        conversationId: "test-conv-fast",
        artifactDirectoryPath: artifactDir,
        transcriptPath,
        lastUserInput: "方案 A 和 B 哪个更合适？",
        terminationReason: "NO_TOOL_CALL",
        continuationActive: false,
      },
    });
    assert.equal(block1.status, 0);
    const out1 = JSON.parse(block1.stdout);
    assert.equal(out1.decision, "continue");
    assert.match(out1.reason, /no-meta-leak/);

    // 3. Second failed attempt still blocks (retry 2/2)
    const block2 = runNodeScript("scripts/hooks/stop-gate.mjs", {
      stdinObj: {
        conversationId: "test-conv-fast",
        artifactDirectoryPath: artifactDir,
        transcriptPath,
        lastUserInput: "方案 A 和 B 哪个更合适？",
        terminationReason: "NO_TOOL_CALL",
        continuationActive: true,
      },
    });
    assert.equal(JSON.parse(block2.stdout).decision, "continue");

    // 4. Third attempt hits maxStopRetries=2 circuit breaker -> allows stop cleanly
    const allowAfterCap = runNodeScript("scripts/hooks/stop-gate.mjs", {
      stdinObj: {
        conversationId: "test-conv-fast",
        artifactDirectoryPath: artifactDir,
        transcriptPath,
        lastUserInput: "方案 A 和 B 哪个更合适？",
        terminationReason: "NO_TOOL_CALL",
        continuationActive: true,
      },
    });
    assert.deepEqual(JSON.parse(allowAfterCap.stdout), {});

    // 5. USER_CANCELED always passes open immediately
    const canceled = runNodeScript("scripts/hooks/stop-gate.mjs", {
      stdinObj: {
        conversationId: "test-conv-fast",
        artifactDirectoryPath: artifactDir,
        transcriptPath,
        lastUserInput: "新问题",
        terminationReason: "USER_CANCELED",
        continuationActive: false,
      },
    });
    assert.deepEqual(JSON.parse(canceled.stdout), {});
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("strict mode full loop: unverified bare reply blocked -> PostToolUse + semantic verdict -> Stop passes", () => {
  const tempRoot = makeTempDir();
  const artifactDir = path.join(tempRoot, "artifacts");
  const transcriptPath = path.join(tempRoot, "transcript.jsonl");
  fs.mkdirSync(artifactDir, { recursive: true });

  try {
    runNodeScript("scripts/hooks/session-start.mjs", {
      stdinObj: {
        conversationId: "test-conv-strict",
        artifactDirectoryPath: artifactDir,
        cwd: tempRoot,
      },
    });

    // Switch core state to strict mode via CLI
    const updateRes = runNodeScript("scripts/cli.mjs", {
      args: [
        "state",
        "update",
        "--goal",
        "评估 SQLite WAL 在本地分析场景下的适用边界",
        "--milestone",
        "输出有实测依据的结论",
        "--mode",
        "strict",
        "--artifact-dir",
        artifactDir,
      ],
    });
    assert.equal(updateRes.status, 0);

    const goodResearchDraft = [
      "SQLite WAL 模式适合单机高频并发读与中小吞吐写入场景，但不适合多进程跨网络文件系统共享。",
      "",
      "依据与边界条件：",
      "1. 官方文档（https://www.sqlite.org/wal.html）明确指出 WAL 依赖共享内存 `-shm` 文件，因此不支持 NFS/SMB 等网络挂载盘。",
      "2. 推断与待核实边界：在单机 NVMe 环境下，读事务几乎不阻塞写事务，但若存在长时间未提交的读快照，会导致 WAL 文件持续膨胀并拖慢后续查询，需要在工程中显式控制长读事务并定期执行 checkpoint。",
    ].join("\n");

    // 1. Bare reply without passing sandbox check & semantic verdict -> Stop hook blocks!
    writeTranscript(transcriptPath, goodResearchDraft);
    const blockedBare = runNodeScript("scripts/hooks/stop-gate.mjs", {
      stdinObj: {
        conversationId: "test-conv-strict",
        artifactDirectoryPath: artifactDir,
        transcriptPath,
        lastUserInput: "给我一份 SQLite WAL 的严格评估",
        terminationReason: "NO_TOOL_CALL",
        continuationActive: false,
      },
    });
    const bareOut = JSON.parse(blockedBare.stdout);
    assert.equal(bareOut.decision, "continue");
    assert.match(bareOut.reason, /gate-missing/);
    assert.match(bareOut.reason, /semantic-gate-missing/);

    // 2. Write draft into sandbox drafts dir -> PostToolUse hook auto-lints & issues deterministic PASS
    const draftPath = path.join(artifactDir, "chatlint", "drafts", "current.draft.md");
    fs.writeFileSync(draftPath, goodResearchDraft, "utf8");
    const postToolRes = runNodeScript("scripts/hooks/post-tool-use.mjs", {
      stdinObj: {
        conversationId: "test-conv-strict",
        artifactDirectoryPath: artifactDir,
        lastUserInput: "给我一份 SQLite WAL 的严格评估",
        toolCall: {
          name: "write_file",
          args: { Path: draftPath },
        },
      },
    });
    assert.equal(postToolRes.status, 0);

    // 3. Record stateless semantic judge PASS verdict via CLI
    const verdictPath = path.join(artifactDir, "chatlint", "drafts", "verdict.json");
    fs.writeFileSync(
      verdictPath,
      JSON.stringify({
        passed: true,
        summary: "紧扣核心评估目标，来源与边界清晰，无元指令泄露。",
        results: [
          { id: "p0-goal-alignment", priority: "P0", pass: true, offending_spans: [], fix_hint: "" },
          { id: "p0-no-meta-instruction-leak", priority: "P0", pass: true, offending_spans: [], fix_hint: "" },
          { id: "p1-signal-and-rigor", priority: "P1", pass: true, offending_spans: [], fix_hint: "" },
          { id: "p2-clean-delivery", priority: "P2", pass: true, offending_spans: [], fix_hint: "" },
        ],
      }),
      "utf8"
    );

    const semRes = runNodeScript("scripts/cli.mjs", {
      args: [
        "verify-semantic",
        "--file",
        draftPath,
        "--verdict-file",
        verdictPath,
        "--artifact-dir",
        artifactDir,
      ],
    });
    assert.equal(semRes.status, 0);

    // 4. Now Stop hook sees valid Layer 1 + Layer 2 tickets + clean reply -> ALLOWS STOP!
    const allowed = runNodeScript("scripts/hooks/stop-gate.mjs", {
      stdinObj: {
        conversationId: "test-conv-strict",
        artifactDirectoryPath: artifactDir,
        transcriptPath,
        lastUserInput: "给我一份 SQLite WAL 的严格评估",
        terminationReason: "NO_TOOL_CALL",
        continuationActive: true,
      },
    });
    assert.equal(allowed.status, 0);
    assert.deepEqual(JSON.parse(allowed.stdout), {});
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
