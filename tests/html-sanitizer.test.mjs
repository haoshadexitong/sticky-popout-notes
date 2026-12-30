import test from "node:test";
import assert from "node:assert/strict";
import { loadTsModule } from "./load-src.mjs";

const sanitizer = await loadTsModule("src/html-sanitizer.ts");

test("清洗预览 HTML 中的 script/iframe/on* 事件及危险协议", () => {
  const malicious = [
    '<p>正常内容</p>',
    '<script>require("child_process").execSync("calc")</script>',
    '<img src="x" onerror="alert(1)">',
    '<a href="javascript:alert(2)" onclick="evil()">点我</a>',
    '<iframe src="https://evil.example"></iframe>',
    '<div style="background:url(javascript:alert(3))">样式攻击</div>',
    '<input type="text" value="should be stripped">'
  ].join("");

  const clean = sanitizer.sanitizeRenderedMarkdownHtml(malicious);

  assert.ok(clean.includes("<p>正常内容</p>"));
  assert.ok(!/<script/i.test(clean));
  assert.ok(!/child_process/i.test(clean));
  assert.ok(!/onerror/i.test(clean));
  assert.ok(!/onclick/i.test(clean));
  assert.ok(!/javascript:/i.test(clean));
  assert.ok(!/<iframe/i.test(clean));
  assert.ok(!/type="text"/i.test(clean));
  assert.ok(!/\bstyle=/i.test(clean));
});

test("保留合法 Markdown 任务复选框、去除 disabled 并按顺序写入索引", () => {
  const rendered = [
    '<ul>',
    '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled>任务一</li>',
    '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked disabled>任务二</li>',
    '</ul>',
    '<a href="https://example.com">安全链接</a>',
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="ok">'
  ].join("");

  const clean = sanitizer.sanitizeRenderedMarkdownHtml(rendered);

  assert.ok(clean.includes('data-sticky-task-index="0"'));
  assert.ok(clean.includes('data-sticky-task-index="1"'));
  assert.ok(!/\bdisabled\b/i.test(clean));
  assert.ok(clean.includes('href="https://example.com"'));
  assert.ok(clean.includes("data:image/png;base64,iVBORw0KGgo="));
});

test("对抗 XSS 1：阻断斜杠分隔属性 <img/src=x/onerror=alert(1)>", () => {
  const clean = sanitizer.sanitizeRenderedMarkdownHtml(
    "<img/src=x/onerror=alert(1)>"
  );
  assert.ok(!/onerror/i.test(clean));
  assert.ok(!/alert\(/i.test(clean));
  assert.ok(clean.includes('src="x"'));
});

test("对抗 XSS 2：阻断 <svg/onload=alert(1)> 与嵌套 <svg><script> 载荷", () => {
  const clean1 = sanitizer.sanitizeRenderedMarkdownHtml(
    "<svg/onload=alert(1)><p>正常段落</p>"
  );
  assert.ok(!/<svg/i.test(clean1));
  assert.ok(!/onload/i.test(clean1));
  assert.ok(clean1.includes("<p>正常段落</p>"));

  const clean2 = sanitizer.sanitizeRenderedMarkdownHtml(
    '<svg><script>alert(1)</script><animate onbegin="alert(2)"></svg><p>保留文本</p>'
  );
  assert.ok(!/<svg/i.test(clean2));
  assert.ok(!/alert\(/i.test(clean2));
  assert.ok(clean2.includes("<p>保留文本</p>"));
});

test("对抗 XSS 3：阻断无空格粘连属性 <img src=\"x\"onerror=\"alert(1)\">", () => {
  const clean = sanitizer.sanitizeRenderedMarkdownHtml(
    '<img src="x"onerror="alert(1)"onload=\'alert(2)\'>'
  );
  assert.ok(!/onerror/i.test(clean));
  assert.ok(!/onload/i.test(clean));
  assert.ok(!/alert\(/i.test(clean));
  assert.ok(clean.includes('src="x"'));
});

test("对抗 XSS 4：阻断引号内包含 > 逃逸属性 <a title=\">\" onmouseover=alert(1)>", () => {
  const clean = sanitizer.sanitizeRenderedMarkdownHtml(
    '<a title=">" onmouseover=alert(1) href="https://example.com">安全文本</a>'
  );
  assert.ok(!/onmouseover/i.test(clean));
  assert.ok(!/alert\(/i.test(clean));
  assert.ok(clean.includes('href="https://example.com"'));
  assert.ok(clean.includes("安全文本"));
});

test("对抗 XSS 5：多轮迭代收敛阻断嵌套标签拼接活脚本 <scr<form>ipt> 与注释拼接", () => {
  const nestedTagPayload = "<scr<form>ipt>alert(1)</scr<form>ipt><p>安全</p>";
  const clean1 = sanitizer.sanitizeRenderedMarkdownHtml(nestedTagPayload);
  assert.ok(!/<script/i.test(clean1));
  assert.ok(!/alert\(1\)/i.test(clean1));
  assert.ok(clean1.includes("<p>安全</p>"));

  const commentSplitPayload = "<scr<!--x-->ipt>alert(2)</scr<!--x-->ipt><p>正常</p>";
  const clean2 = sanitizer.sanitizeRenderedMarkdownHtml(commentSplitPayload);
  assert.ok(!/<script/i.test(clean2));
  assert.ok(!/alert\(2\)/i.test(clean2));
  assert.ok(clean2.includes("<p>正常</p>"));
});

test("对抗 XSS 6：阻断未闭合 <style> 与未闭合 <script> 吞并页面样式或脚本", () => {
  const cleanStyle = sanitizer.sanitizeRenderedMarkdownHtml(
    "<p>前文</p><style>body{display:none}"
  );
  assert.equal(cleanStyle, "<p>前文</p>");
  assert.ok(!/display:none/i.test(cleanStyle));

  const cleanScript = sanitizer.sanitizeRenderedMarkdownHtml(
    "<p>前文</p><script>alert(1)"
  );
  assert.equal(cleanScript, "<p>前文</p>");
  assert.ok(!/alert\(/i.test(cleanScript));
});

test("对抗 XSS 7：彻底剥离全部内联 style 与高危属性（srcdoc/formaction/contenteditable/xlink:href）", () => {
  const payload = [
    '<div style="position:fixed;inset:0;z-index:99999;background:#000" contenteditable="true">界面劫持</div>',
    '<a href="https://example.com" formaction="javascript:alert(1)" xlink:href="javascript:alert(2)" srcdoc="<script>alert(3)</script>">按钮</a>'
  ].join("");

  const clean = sanitizer.sanitizeRenderedMarkdownHtml(payload);
  assert.ok(!/\bstyle\s*=/i.test(clean));
  assert.ok(!/\bcontenteditable\b/i.test(clean));
  assert.ok(!/\bformaction\b/i.test(clean));
  assert.ok(!/\bxlink:href\b/i.test(clean));
  assert.ok(!/\bsrcdoc\b/i.test(clean));
  assert.ok(!/javascript:/i.test(clean));
  assert.ok(clean.includes("<div>界面劫持</div>"));
  assert.ok(clean.includes('href="https://example.com"'));
});

test("对抗 XSS 8：完整 HTML 命名/十六进制/十进制实体解码拦截危险协议", () => {
  const payloads = [
    '<a href="javascript:alert(1)">p1</a>',
    '<a href="javascript&colon;alert(1)">p2</a>',
    '<a href="java&tab;script&newline;&colon;alert(1)">p3</a>',
    '<a href="&#x6a;&#x61;&#x76;&#x61;script&#58;alert(1)">p4</a>',
    '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#x3a;alert(1)">p5</a>',
    '<a href="vbscript:msgbox(1)">p6</a>',
    '<a href="file:///C:/Windows/win.ini">p7</a>',
    '<a href="file&colon;///etc/passwd">p8</a>',
    '<a href="data:text/html,<script>alert(1)</script>">p9</a>',
    '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+">'
  ];

  for (const html of payloads) {
    const clean = sanitizer.sanitizeRenderedMarkdownHtml(html);
    assert.ok(
      clean.includes('href="#"') || clean.includes('src="#"'),
      `危险协议应被替换为 #，实际输出：${clean}`
    );
    assert.ok(!/alert\(|msgbox\(|win\.ini|passwd|svg\+xml/i.test(clean));
  }
});

test("合法链接 100% 原样保留：绝不误杀 file-spec.md / files/diagram.png / javascript-notes.md", () => {
  const rendered = [
    '<a href="file-spec.md">规范文档</a>',
    '<img src="files/diagram.png" alt="架构图">',
    '<a href="javascript-notes.md">JS 笔记</a>',
    '<a href="vbscript-archive.md">旧档案</a>',
    '<a href="data-report.md">数据报告</a>',
    '<a href="https://example.com/docs?file=1&tab=2" target="_blank" rel="noopener">外部文档</a>',
    '<a href="#section-1">锚点跳转</a>',
    '<a href="mailto:team@example.com">联系邮件</a>'
  ].join("");

  const clean = sanitizer.sanitizeRenderedMarkdownHtml(rendered);
  assert.ok(clean.includes('href="file-spec.md"'));
  assert.ok(clean.includes('src="files/diagram.png"'));
  assert.ok(clean.includes('href="javascript-notes.md"'));
  assert.ok(clean.includes('href="vbscript-archive.md"'));
  assert.ok(clean.includes('href="data-report.md"'));
  assert.ok(clean.includes('href="https://example.com/docs?file=1&tab=2"'));
  assert.ok(clean.includes('href="#section-1"'));
  assert.ok(clean.includes('href="mailto:team@example.com"'));
});

test("isSafeUrl 直接校验：实体混淆协议拦截与合法路径放行", () => {
  assert.equal(sanitizer.isSafeUrl("file-spec.md"), true);
  assert.equal(sanitizer.isSafeUrl("files/diagram.png"), true);
  assert.equal(sanitizer.isSafeUrl("javascript-notes.md"), true);
  assert.equal(sanitizer.isSafeUrl("data:image/webp;base64,UklGRg=="), true);
  assert.equal(sanitizer.isSafeUrl("javascript:alert(1)"), false);
  assert.equal(sanitizer.isSafeUrl("javascript&colon;alert(1)"), false);
  assert.equal(sanitizer.isSafeUrl("java&tab;script&newline;&colon;alert(1)"), false);
  assert.equal(sanitizer.isSafeUrl("file:///tmp/secret.txt"), false);
  assert.equal(sanitizer.isSafeUrl("data:image/svg+xml;base64,PHN2Zz4="), false);
  assert.equal(sanitizer.isSafeUrl("data:text/html,<h1>x</h1>"), false);
});

test("仅给位于任务列表项中的合法复选框打标 data-sticky-task-index，防止散落 <input> 造成索引错位", () => {
  const rendered = [
    '<p>正文散落复选框：<input type="checkbox"> 不应参与索引</p>',
    '<ul>',
    '<li>普通列表中的原始复选框 <input type="checkbox"> 也不应参与索引</li>',
    '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled>真实待办 A <input type="checkbox"> 同行冗余框</li>',
    '<li data-task="x"><input type="checkbox" checked disabled>真实待办 B</li>',
    '</ul>'
  ].join("");

  const clean = sanitizer.sanitizeRenderedMarkdownHtml(rendered);
  const indexMatches = Array.from(
    clean.matchAll(/data-sticky-task-index="(\d+)"/g),
    (m) => m[1]
  );

  assert.deepEqual(indexMatches, ["0", "1"]);
  assert.ok(clean.includes("真实待办 A"));
  assert.ok(clean.includes("真实待办 B"));
  // 确认非任务项的散落 <input> 已被剥离，仅剩 2 个合法任务复选框
  const inputCount = (clean.match(/<input\b/gi) ?? []).length;
  assert.equal(inputCount, 2);
});

test("支持嵌套任务列表复选框按文档顺序精准编号", () => {
  const nested = [
    '<ul>',
    '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox">父任务',
    '<ul><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked>子任务</li></ul>',
    '</li>',
    '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox">第二主任务</li>',
    '</ul>'
  ].join("");

  const clean = sanitizer.sanitizeRenderedMarkdownHtml(nested);
  const indexMatches = Array.from(
    clean.matchAll(/data-sticky-task-index="(\d+)"/g),
    (m) => m[1]
  );
  assert.deepEqual(indexMatches, ["0", "1", "2"]);
});

test("白名单排版标签与属性完整保留，同时移除高危非白名单标签", () => {
  const richHtml = [
    '<h2>标题</h2>',
    '<details open><summary>折叠详情</summary><p>快捷键：<kbd>Ctrl</kbd>+<kbd>Enter</kbd></p></details>',
    '<table><thead><tr><th colspan="2">表头</th></tr></thead><tbody><tr><td rowspan="2">单元格</td><td><mark>高亮</mark></td></tr></tbody></table>',
    '<object data="evil.swf"></object><embed src="evil.swf"><meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example">'
  ].join("");

  const clean = sanitizer.sanitizeRenderedMarkdownHtml(richHtml);
  assert.ok(clean.includes("<h2>标题</h2>"));
  assert.ok(clean.includes("<details open>"));
  assert.ok(clean.includes("<summary>折叠详情</summary>"));
  assert.ok(clean.includes("<kbd>Ctrl</kbd>"));
  assert.ok(clean.includes('colspan="2"'));
  assert.ok(clean.includes('rowspan="2"'));
  assert.ok(clean.includes("<mark>高亮</mark>"));
  assert.ok(!/<(?:object|embed|meta|base)\b/i.test(clean));
});

test("剥离伪造的 data-sticky-task-index 与非输入标签上的 type/checked/open 属性", () => {
  const forged = '<span data-sticky-task-index="99" open checked type="checkbox">伪造节点</span>';
  const clean = sanitizer.sanitizeRenderedMarkdownHtml(forged);
  assert.equal(clean, "<span>伪造节点</span>");
});
