import test from "node:test";
import assert from "node:assert/strict";
import { loadTsModule } from "./load-src.mjs";

const tasks = await loadTsModule("src/markdown-tasks.ts");

test("解析并按索引勾选待办时自动跳过围栏代码块并保留 CRLF 与缩进", () => {
  const body = [
    "# 今日工作",
    "- [ ] 第一条待办",
    "```markdown",
    "- [ ] 代码块里的示例待办不该被计入",
    "```",
    "  * [x] 缩进子待办",
    "~~~txt",
    "- [ ] 波浪线代码块内也不计入",
    "~~~",
    "1. [ ] 编号待办"
  ].join("\r\n");

  const parsed = tasks.parseMarkdownTasks(body);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].text, "第一条待办");
  assert.equal(parsed[0].checked, false);
  assert.equal(parsed[1].text, "缩进子待办");
  assert.equal(parsed[1].checked, true);
  assert.equal(parsed[2].text, "编号待办");

  // 勾选第 3 条（索引 2）
  const res1 = tasks.toggleMarkdownTaskAtIndex(body, 2, true);
  assert.equal(res1.changed, true);
  assert.equal(res1.checked, true);
  assert.ok(res1.body.includes("1. [x] 编号待办"));
  assert.ok(res1.body.includes("- [ ] 代码块里的示例待办不该被计入"));
  assert.ok(res1.body.includes("\r\n"));

  // 取消勾选第 2 条缩进子待办（索引 1）
  const res2 = tasks.toggleMarkdownTaskAtIndex(res1.body, 1, false);
  assert.equal(res2.changed, true);
  assert.ok(res2.body.includes("  * [ ] 缩进子待办"));
});

test("越界索引不修改文本且安全返回 changed=false", () => {
  const body = "- [ ] 只有一条";
  const res = tasks.toggleMarkdownTaskAtIndex(body, 5, true);
  assert.equal(res.changed, false);
  assert.equal(res.body, body);
});

test("编辑模式 Enter 自动续行并在空待办上退出列表", () => {
  const text1 = "  - [ ] 写单测";
  const enter1 = tasks.handleTaskEditorEnter(text1, text1.length, text1.length);
  assert.equal(enter1.handled, true);
  assert.equal(enter1.text, "  - [ ] 写单测\n  - [ ] ");

  const text2 = "  - [ ] ";
  const enter2 = tasks.handleTaskEditorEnter(text2, text2.length, text2.length);
  assert.equal(enter2.handled, true);
  assert.equal(enter2.text, "  ");
});

test("编辑模式 Ctrl+Enter 可将普通行转待办并在完成/未完成间切换", () => {
  const plain = "买咖啡";
  const step1 = tasks.toggleTaskAtCursorLine(plain, 2, 2);
  assert.equal(step1.text, "- [ ] 买咖啡");

  const step2 = tasks.toggleTaskAtCursorLine(step1.text, 8, 8);
  assert.equal(step2.text, "- [x] 买咖啡");

  const step3 = tasks.toggleTaskAtCursorLine(step2.text, 8, 8);
  assert.equal(step3.text, "- [ ] 买咖啡");
});

test("summarizeMarkdownTasks 精确统计待办进度且忽略代码块内的伪待办", () => {
  const body = [
    "- [x] 已完成",
    "- [ ] 进行中",
    "```md",
    "- [x] 代码块内不算",
    "```",
    "  - [X] 子项已完成"
  ].join("\n");
  const summary = tasks.summarizeMarkdownTasks(body);
  assert.deepEqual(summary, { total: 3, completed: 2 });
});

test("appendMarkdownTask 追加待办时保留 CRLF/LF 换行风格并忽略空白输入", () => {
  const emptyRes = tasks.appendMarkdownTask("- [ ] 原任务", "   ");
  assert.equal(emptyRes.changed, false);

  const crlfRes = tasks.appendMarkdownTask("- [ ] 任务 1\r\n", "任务 2");
  assert.equal(crlfRes.changed, true);
  assert.equal(crlfRes.body, "- [ ] 任务 1\r\n- [ ] 任务 2");

  const blankNote = tasks.appendMarkdownTask("", "第一条");
  assert.equal(blankNote.changed, true);
  assert.equal(blankNote.body, "- [ ] 第一条");
});

test("sinkCompletedMarkdownTasks 按连续待办块沉底已完成项，保留子缩进块、CRLF 与围栏代码块", () => {
  const body = [
    "# 工作任务",
    "- [x] 已完成主任务 A",
    "  - [x] 子任务 A1",
    "  - 补充说明 A2",
    "- [ ] 未完成主任务 B",
    "  - [x] 子任务 B1",
    "  - [ ] 子任务 B2",
    "- [ ] 未完成主任务 C",
    "",
    "```markdown",
    "- [x] 代码块内已完成",
    "- [ ] 代码块内未完成",
    "```",
    "",
    "## 生活清单",
    "- [X] 买牛奶",
    "- [ ] 取快递"
  ].join("\r\n");

  const sunk = tasks.sinkCompletedMarkdownTasks(body);
  assert.equal(sunk.changed, true);

  const expected = [
    "# 工作任务",
    "- [ ] 未完成主任务 B",
    "  - [ ] 子任务 B2",
    "  - [x] 子任务 B1",
    "- [ ] 未完成主任务 C",
    "- [x] 已完成主任务 A",
    "  - [x] 子任务 A1",
    "  - 补充说明 A2",
    "",
    "```markdown",
    "- [x] 代码块内已完成",
    "- [ ] 代码块内未完成",
    "```",
    "",
    "## 生活清单",
    "- [ ] 取快递",
    "- [X] 买牛奶"
  ].join("\r\n");

  assert.equal(sunk.body, expected);

  // 已处于沉底状态的文本再次调用应返回 changed=false
  const secondPass = tasks.sinkCompletedMarkdownTasks(sunk.body);
  assert.equal(secondPass.changed, false);
  assert.equal(secondPass.body, expected);
});

test("partitionCompletedTasks 拆分未完成正文与已完成待办列表并保留原始 taskIndex", () => {
  const body = [
    "# 便签",
    "- [x] 已完成第一项",
    "  - 附注说明",
    "- [ ] 进行中第二项",
    "```md",
    "- [x] 代码块伪已完成",
    "```",
    "- [X] 已完成第三项",
    "- [ ] 进行中第四项"
  ].join("\n");

  const part = tasks.partitionCompletedTasks(body);
  assert.deepEqual(part.activeLines, [
    "# 便签",
    "- [ ] 进行中第二项",
    "```md",
    "- [x] 代码块伪已完成",
    "```",
    "- [ ] 进行中第四项"
  ]);
  assert.equal(part.completedTasks.length, 2);
  assert.equal(part.completedTasks[0].text, "已完成第一项");
  assert.equal(part.completedTasks[0].taskIndex, 0);
  assert.equal(part.completedTasks[1].text, "已完成第三项");
  assert.equal(part.completedTasks[1].taskIndex, 2);
  assert.deepEqual(part.activeTaskIndices, [1, 3]);
});

test("P1-6 回归：列表链接 - [A](url) 绝不被误判为待办或被勾选篡改", () => {
  const body = [
    "- [A](https://example.com)",
    "- [1](https://example.com/guide) 参考链接",
    "- [x](https://example.com/done) 已归档链接",
    "- [A][ref-link]",
    "- [ ] 真正待办一",
    "- [ ] [B](https://example.com/task) 带链接的真实待办",
    "1. [x] 编号已完成待办"
  ].join("\n");

  const parsed = tasks.parseMarkdownTasks(body);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].text, "真正待办一");
  assert.equal(parsed[1].text, "[B](https://example.com/task) 带链接的真实待办");
  assert.equal(parsed[2].text, "编号已完成待办");

  assert.deepEqual(tasks.summarizeMarkdownTasks(body), {
    total: 3,
    completed: 1
  });

  // 勾选索引 0 只修改『真正待办一』，绝不篡改 `- [A](https://example.com)`
  const toggled = tasks.toggleMarkdownTaskAtIndex(body, 0, true);
  assert.equal(toggled.changed, true);
  assert.ok(toggled.body.includes("- [A](https://example.com)"));
  assert.ok(toggled.body.includes("- [1](https://example.com/guide) 参考链接"));
  assert.ok(toggled.body.includes("- [x] 真正待办一"));

  // 自动沉底与折叠拆分同样不把链接误判为待办
  const sunk = tasks.sinkCompletedMarkdownTasks(body);
  assert.equal(sunk.changed, false);
  const part = tasks.partitionCompletedTasks(body);
  assert.equal(part.completedTasks.length, 1);
  assert.equal(part.completedTasks[0].text, "编号已完成待办");
  assert.ok(part.activeLines.includes("- [x](https://example.com/done) 已归档链接"));

  // Ctrl+Enter 在 `- [A](https://example.com)` 上应转为待办前缀而非篡改 [A]
  const linkLine = "- [A](https://example.com)";
  const ctrlEnter = tasks.toggleTaskAtCursorLine(linkLine, 5, 5);
  assert.equal(ctrlEnter.text, "- [ ] [A](https://example.com)");

  // Enter 在 `- [A](https://example.com)` 上不触发待办续行
  const enterOnLink = tasks.handleTaskEditorEnter(
    linkLine,
    linkLine.length,
    linkLine.length
  );
  assert.equal(enterOnLink.handled, false);
});

test("handleTaskEditorEnter 支持编号待办 1. [ ] 递增续行及空项退出", () => {
  const ordered = "1. [ ] 核对发布清单";
  const enter1 = tasks.handleTaskEditorEnter(
    ordered,
    ordered.length,
    ordered.length
  );
  assert.equal(enter1.handled, true);
  assert.equal(enter1.text, "1. [ ] 核对发布清单\n2. [ ] ");

  const parenOrdered = "  3) [x] 归档构建产物";
  const enter2 = tasks.handleTaskEditorEnter(
    parenOrdered,
    parenOrdered.length,
    parenOrdered.length
  );
  assert.equal(enter2.handled, true);
  assert.equal(enter2.text, "  3) [x] 归档构建产物\n  4) [ ] ");

  const emptyOrdered = "  2. [ ] ";
  const enter3 = tasks.handleTaskEditorEnter(
    emptyOrdered,
    emptyOrdered.length,
    emptyOrdered.length
  );
  assert.equal(enter3.handled, true);
  assert.equal(enter3.text, "  ");
});
