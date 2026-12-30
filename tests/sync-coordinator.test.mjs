import test from "node:test";
import assert from "node:assert/strict";
import { loadTsModule } from "./load-src.mjs";

const sync = await loadTsModule("src/sync-coordinator.ts");

test("自身刚写入的相同内容在冷却窗内被抑制，但外部紧接着写入的不同内容绝不漏同步", () => {
  const coord = new sync.ExternalSyncCoordinator(2000);
  const key = "vault/work-sticky.md";

  const selfSaved = "---\nsticky: true\n---\n\n- [ ] 旧任务\n";
  coord.recordSelfWrite(key, selfSaved, 1000);

  // 100ms 后 Obsidian 触发自身保存回调 -> 忽略
  assert.equal(coord.evaluateExternalModify(key, selfSaved, 1100), "ignore_self");

  // 紧接着 50ms 后外部同步工具追加了新待办 -> 内容指纹不同，立刻触发热同步
  const externalUpdated = "---\nsticky: true\n---\n\n- [ ] 旧任务\n- [ ] 外部同步新增待办\n";
  assert.equal(
    coord.evaluateExternalModify(key, externalUpdated, 1150),
    "external_change"
  );
});

test("自写记录超过冷却窗后过期，不再错误吞掉后续相同内容变更", () => {
  const coord = new sync.ExternalSyncCoordinator(1000);
  const key = "vault/note.md";
  coord.recordSelfWrite(key, "hello", 1000);
  assert.equal(coord.evaluateExternalModify(key, "hello", 2500), "external_change");
});

test("窗口收到外部同步时的无冲突自动刷新与未保存编辑保护（向后兼容 resolveWindowSyncAction）", () => {
  // 内容完全相同 -> noop
  assert.equal(
    sync.resolveWindowSyncAction({
      currentEditorBody: "A",
      lastSyncedBody: "A",
      incomingBody: "A",
      hasPendingLocalSave: false
    }),
    "noop"
  );

  // 本地无未保存编辑 -> 自动静默热刷新
  assert.equal(
    sync.resolveWindowSyncAction({
      currentEditorBody: "- [ ] A",
      lastSyncedBody: "- [ ] A",
      incomingBody: "- [ ] A\n- [ ] B",
      hasPendingLocalSave: false
    }),
    "auto_apply"
  );

  // 用户正在输入未保存内容 -> 触发冲突横幅，绝不覆写用户输入
  assert.equal(
    sync.resolveWindowSyncAction({
      currentEditorBody: "- [ ] A 正在输入中",
      lastSyncedBody: "- [ ] A",
      incomingBody: "- [ ] A\n- [ ] 外部新增",
      hasPendingLocalSave: true
    }),
    "conflict"
  );
});

test("mergeExternalMarkdownUpdate：外部工具末尾追加待办且用户同时追加/勾选不同行时自动无损合并（auto_merged）", () => {
  const baseBody = "- [ ] 任务 1\r\n- [ ] 任务 2\r\n";
  // textarea 中浏览器常将换行转为 \n，用户在勾选第 1 项并追加本地新待办
  const currentEditorBody = "- [x] 任务 1\n- [ ] 任务 2\n- [ ] 用户新增待办";
  // 磁盘上外部同步追加了新待办（保持 CRLF）
  const incomingBody = "- [ ] 任务 1\r\n- [ ] 任务 2\r\n- [ ] 外部同步新增待办\r\n";

  const res = sync.mergeExternalMarkdownUpdate({
    baseBody,
    currentEditorBody,
    incomingBody,
    hasPendingLocalSave: true
  });

  assert.equal(res.status, "auto_merged");
  assert.equal(
    res.mergedBody,
    "- [x] 任务 1\r\n- [ ] 任务 2\r\n- [ ] 用户新增待办\r\n- [ ] 外部同步新增待办\r\n"
  );
  assert.deepEqual(res.summary.conflictLines, []);
  assert.deepEqual(res.summary.externalAdded, ["- [ ] 外部同步新增待办"]);
});

test("mergeExternalMarkdownUpdate：双端并发追加完全相同的待办行时自动去重，相邻不同行独立勾选不误报冲突", () => {
  const baseBody = "- [ ] 第一项\n- [ ] 第二项";
  const currentEditorBody = "- [x] 第一项\n- [ ] 第二项\n- [ ] 买牛奶\n- [ ] 本地独有";
  const incomingBody = "- [ ] 第一项\n- [x] 第二项\n- [ ] 买牛奶\n- [ ] 外部独有";

  const res = sync.mergeExternalMarkdownUpdate({
    baseBody,
    currentEditorBody,
    incomingBody,
    hasPendingLocalSave: true
  });

  assert.equal(res.status, "auto_merged");
  assert.equal(
    res.mergedBody,
    "- [x] 第一项\n- [x] 第二项\n- [ ] 买牛奶\n- [ ] 本地独有\n- [ ] 外部独有"
  );
});

test("mergeExternalMarkdownUpdate：本地无改动时返回 auto_apply，双端无差异时返回 noop", () => {
  const noopRes = sync.mergeExternalMarkdownUpdate({
    baseBody: "- [ ] A\r\n",
    currentEditorBody: "- [ ] A\n",
    incomingBody: "- [ ] A\r\n"
  });
  assert.equal(noopRes.status, "noop");

  const applyRes = sync.mergeExternalMarkdownUpdate({
    baseBody: "- [ ] A\n",
    currentEditorBody: "- [ ] A\n",
    incomingBody: "- [ ] A\n- [ ] B\n",
    hasPendingLocalSave: false
  });
  assert.equal(applyRes.status, "auto_apply");
  assert.equal(applyRes.mergedBody, "- [ ] A\n- [ ] B\n");
  assert.deepEqual(applyRes.summary.externalAdded, ["- [ ] B"]);
});

test("mergeExternalMarkdownUpdate：同一基准行被双端改成不同内容或删除与修改交叉时返回 conflict 与清晰摘要", () => {
  // 同一行双端不同修改
  const sameLineRes = sync.mergeExternalMarkdownUpdate({
    baseBody: "- [ ] 下午 3 点开会\n- [ ] 写周报",
    currentEditorBody: "- [ ] 下午 4 点开会\n- [ ] 写周报",
    incomingBody: "- [ ] 下午 5 点线上开会\n- [ ] 写周报",
    hasPendingLocalSave: true
  });

  assert.equal(sameLineRes.status, "conflict");
  assert.equal(sameLineRes.mergedBody, "- [ ] 下午 4 点开会\n- [ ] 写周报");
  assert.deepEqual(sameLineRes.summary.localAdded, ["- [ ] 下午 4 点开会"]);
  assert.deepEqual(sameLineRes.summary.externalAdded, ["- [ ] 下午 5 点线上开会"]);
  assert.ok(sameLineRes.summary.conflictLines.includes("- [ ] 下午 4 点开会"));
  assert.ok(sameLineRes.summary.conflictLines.includes("- [ ] 下午 5 点线上开会"));

  // 删除区间与修改交叉冲突
  const deleteModifyRes = sync.mergeExternalMarkdownUpdate({
    baseBody: "- [ ] 任务 A\n- [ ] 任务 B\n- [ ] 任务 C",
    currentEditorBody: "- [ ] 任务 C",
    incomingBody: "- [ ] 任务 A\n- [ ] 任务 B（外部已补充细节）\n- [ ] 任务 C",
    hasPendingLocalSave: true
  });

  assert.equal(deleteModifyRes.status, "conflict");
  assert.ok(deleteModifyRes.summary.localRemoved.includes("- [ ] 任务 B"));
  assert.ok(
    deleteModifyRes.summary.externalAdded.includes("- [ ] 任务 B（外部已补充细节）")
  );
});

test("mergeExternalMarkdownUpdate：超大文件超出 LCS DP 矩阵上限（250000）时安全降级为块级冲突，杜绝内存暴涨", () => {
  assert.equal(sync.MAX_LCS_DP_CELLS, 250000);

  const lineCount = 600;
  const baseLines = Array.from({ length: lineCount }, (_, idx) => `- [ ] 条目 ${idx}`);
  const localLines = [...baseLines];
  localLines[0] = "- [x] 条目 0（本地修改）";
  localLines[lineCount - 1] = `- [x] 条目 ${lineCount - 1}（本地修改）`;

  const remoteLines = [...baseLines];
  remoteLines[1] = "- [x] 条目 1（外部修改）";
  remoteLines[lineCount - 2] = `- [x] 条目 ${lineCount - 2}（外部修改）`;

  const baseBody = baseLines.join("\n");
  const currentEditorBody = localLines.join("\n");
  const incomingBody = remoteLines.join("\n");

  const startMs = Date.now();
  const res = sync.mergeExternalMarkdownUpdate({
    baseBody,
    currentEditorBody,
    incomingBody,
    hasPendingLocalSave: true
  });
  const elapsedMs = Date.now() - startMs;

  assert.equal(res.status, "conflict");
  assert.equal(res.mergedBody, currentEditorBody);
  assert.ok(res.summary.conflictLines.length > 0);
  assert.ok(elapsedMs < 1000, `降级处理耗时过长：${elapsedMs}ms`);

  // 当本地未改动时，即便超大文件有跨首尾的外部修改仍可安全 auto_apply
  const applyRes = sync.mergeExternalMarkdownUpdate({
    baseBody,
    currentEditorBody: baseBody,
    incomingBody
  });
  assert.equal(applyRes.status, "auto_apply");
  assert.equal(applyRes.mergedBody, incomingBody);
});
