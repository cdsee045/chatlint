import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  appendTurnToStore,
  buildIsolatedContext,
  classifyMessageRoute,
  loadTreeStore,
  mutateTree,
} from "../src/tree/store.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chatlint-tree-"));
}

test("2D tree routing supports vertical mainline, rightward detail extension, unrelated branch, and snap-back", () => {
  const dir = makeTempDir();
  try {
    let store = loadTreeStore(dir);
    let session = store.sessions[0];

    // Turn 1: always establishes mainline
    const r1 = classifyMessageRoute({
      text: "调研 SQLite 和 DuckDB 在本地日志分析里的选型",
      routeMode: "auto",
      session,
      currentView: { scope: "main" },
    });
    assert.equal(r1.action, "main");
    let saved = appendTurnToStore(dir, {
      sessionId: session.id,
      route: r1,
      userText: "调研 SQLite 和 DuckDB 在本地日志分析里的选型",
      aiText: "SQLite 适合小事务写入，DuckDB 适合千万行聚合。",
    });

    // Turn 2: detail clarification opens a rightward detail chain
    const r2 = classifyMessageRoute({
      text: "刚才说的 WAL 膨胀具体是什么原因？",
      routeMode: "auto",
      session: saved.session,
      currentView: saved.view,
    });
    assert.equal(r2.action, "newBranch");
    assert.equal(r2.kind, "detail");
    saved = appendTurnToStore(dir, {
      sessionId: session.id,
      route: r2,
      userText: "刚才说的 WAL 膨胀具体是什么原因？",
      aiText: "长读事务不关闭会阻断旧页回收，导致 WAL 膨胀。",
    });
    const detailChainId = saved.view.chainId;

    // Turn 3: follow-up on same detail extends SAME chain rightward (does NOT spawn a new chain)
    const r3 = classifyMessageRoute({
      text: "那定时清理时会不会卡住查询？",
      routeMode: "auto",
      session: saved.session,
      currentView: saved.view,
    });
    assert.equal(r3.action, "extend");
    assert.equal(r3.chainId, detailChainId);
    saved = appendTurnToStore(dir, {
      sessionId: session.id,
      route: r3,
      userText: "那定时清理时会不会卡住查询？",
      aiText: "PASSIVE 模式不会卡住正在执行的读查询。",
    });
    assert.equal(saved.session.mainNodes[0].branchChains.length, 1);
    assert.equal(saved.session.mainNodes[0].branchChains[0].nodes.length, 2);

    // Turn 4: unrelated tangent spawns a SECOND independent branch chain
    const r4 = classifyMessageRoute({
      text: "顺便问下，中午吃什么好？",
      routeMode: "auto",
      session: saved.session,
      currentView: saved.view,
    });
    assert.equal(r4.action, "newBranch");
    assert.equal(r4.kind, "unrelated");
    saved = appendTurnToStore(dir, {
      sessionId: session.id,
      route: r4,
      userText: "顺便问下，中午吃什么好？",
      aiText: "下午还要高强度思考建议吃盖浇饭配青菜。",
    });
    assert.equal(saved.session.mainNodes[0].branchChains.length, 2);

    // Turn 5: mainline advance from inside side branch automatically snaps back to vertical mainline
    const r5 = classifyMessageRoute({
      text: "明白了，回到主线继续下一步：给出最终单机架构选型",
      routeMode: "auto",
      session: saved.session,
      currentView: saved.view,
    });
    assert.equal(r5.action, "main");

    // Verify physical context isolation for Turn 5 (mainline)
    const mainCtx = buildIsolatedContext({
      session: saved.session,
      route: r5,
      userText: "明白了，回到主线继续下一步：给出最终单机架构选型",
    });
    const serializedMain = `${mainCtx.systemPrompt}\n${JSON.stringify(mainCtx.messages)}`;
    assert.equal(mainCtx.isolationScope, "mainline-only");
    assert.equal(mainCtx.visibleBranchCount, 0);
    assert.doesNotMatch(serializedMain, /WAL 膨胀/);
    assert.doesNotMatch(serializedMain, /盖浇饭/);
    assert.match(serializedMain, /SQLite/);

    // Verify detail branch inherits fork prefix + current chain ONLY (zero unrelated branch leakage)
    const detailCtx = buildIsolatedContext({
      session: saved.session,
      route: {
        action: "extend",
        kind: "detail",
        mainId: saved.session.mainNodes[0].id,
        chainId: detailChainId,
      },
      userText: "那断电会丢数据吗？",
    });
    const serializedDetail = `${detailCtx.systemPrompt}\n${JSON.stringify(detailCtx.messages)}`;
    assert.equal(detailCtx.isolationScope, "fork-prefix-plus-chain");
    assert.match(serializedDetail, /SQLite/);
    assert.match(serializedDetail, /WAL 膨胀/);
    assert.doesNotMatch(serializedDetail, /盖浇饭/);

    // Verify unrelated branch has ZERO mainline leakage
    const unrelatedCtx = buildIsolatedContext({
      session: saved.session,
      route: {
        action: "newBranch",
        kind: "unrelated",
        mainId: saved.session.mainNodes[0].id,
      },
      userText: "顺便问下今天天气",
    });
    const serializedUnrelated = `${unrelatedCtx.systemPrompt}\n${JSON.stringify(unrelatedCtx.messages)}`;
    assert.equal(unrelatedCtx.visibleMainCount, 0);
    assert.doesNotMatch(serializedUnrelated, /SQLite/);
    assert.doesNotMatch(serializedUnrelated, /DuckDB/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("tree mutations: promote conclusion, pull branch to main, move main to branch, delete branch", () => {
  const dir = makeTempDir();
  try {
    const initStore = loadTreeStore(dir);
    const sid = initStore.activeSessionId;

    let res = appendTurnToStore(dir, {
      sessionId: sid,
      route: { action: "main", kind: "main" },
      userText: "制定发布计划",
      aiText: "分三阶段上线。",
    });
    const m1 = res.session.mainNodes[0].id;

    res = appendTurnToStore(dir, {
      sessionId: sid,
      route: { action: "newBranch", kind: "detail", mainId: m1 },
      userText: "灰度比例具体怎么设？",
      aiText: "先 5% 观察 24 小时，再放量到 50%。",
    });
    const c1 = res.view.chainId;
    const b1 = res.view.focusId;

    // 1. Cherry-pick 1-line conclusion into mainline without pulling full branch
    let mut = mutateTree(dir, {
      op: "promote_conclusion",
      sessionId: sid,
      mainId: m1,
      chainId: c1,
      nodeId: b1,
      summary: "灰度策略：5% 观察 24h 后放量 50%",
    });
    assert.equal(mut.session.pickedNotes.length, 1);
    assert.equal(mut.session.mainNodes.length, 1);

    // 2. Pull branch node into vertical mainline
    mut = mutateTree(dir, {
      op: "pull_to_main",
      sessionId: sid,
      mainId: m1,
      chainId: c1,
      nodeId: b1,
    });
    assert.equal(mut.session.mainNodes.length, 2);
    assert.equal(mut.session.mainNodes[0].branchChains.length, 0);

    // 3. Move that main node back out to a branch
    const m2 = mut.session.mainNodes[1].id;
    mut = mutateTree(dir, {
      op: "move_to_branch",
      sessionId: sid,
      mainId: m2,
    });
    assert.equal(mut.session.mainNodes.length, 1);
    assert.equal(mut.session.mainNodes[0].branchChains.length, 1);

    // 4. Delete the branch chain cleanly
    const newChainId = mut.session.mainNodes[0].branchChains[0].id;
    mut = mutateTree(dir, {
      op: "delete_branch",
      sessionId: sid,
      mainId: m1,
      chainId: newChainId,
    });
    assert.equal(mut.session.mainNodes[0].branchChains.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
