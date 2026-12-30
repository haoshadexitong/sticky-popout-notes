/**
 * 对 Obsidian MarkdownRenderer 输出的 HTML 片段执行严格白名单安全清洗：
 * - 浏览器 / Obsidian 环境优先基于原生 DOM 解析树（DOMParser / <template>）执行标签与属性白名单清洗；
 * - 纯 Node 单元测试环境提供多轮迭代直至收敛的强状态机白名单清洗兜底；
 * - 完整解码 HTML 数值与命名实体后再做精确协议校验，彻底阻断 XSS 绕过，同时 100% 保留合法相对链接与任务复选框。
 */

const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  "p",
  "div",
  "span",
  "br",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "code",
  "strong",
  "b",
  "em",
  "i",
  "del",
  "s",
  "mark",
  "sup",
  "sub",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "input",
  "details",
  "summary",
  "kbd"
]);

const VOID_ALLOWED_TAGS: ReadonlySet<string> = new Set([
  "br",
  "hr",
  "img",
  "input"
]);

/**
 * 需连同整个子树内容一并丢弃的高危或非正文标签。
 */
const DROP_CONTENT_TAGS: ReadonlySet<string> = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "applet",
  "foreignobject",
  "noscript",
  "template",
  "svg",
  "math",
  "meta",
  "base",
  "link",
  "textarea",
  "title",
  "xmp",
  "noembed",
  "noframes",
  "head"
]);

/**
 * 纯 Node 兜底模式下，若此类原始文本标签未闭合，按 HTML5 语义吞并至文本末尾。
 */
const RAW_CONSUME_TO_EOF_TAGS: ReadonlySet<string> = new Set([
  "script",
  "style",
  "xmp",
  "noembed",
  "noframes"
]);

const ALLOWED_ATTRS: ReadonlySet<string> = new Set([
  "class",
  "href",
  "src",
  "alt",
  "title",
  "type",
  "checked",
  "target",
  "rel",
  "colspan",
  "rowspan",
  "open",
  "data-task",
  "data-href",
  "data-sticky-task-index"
]);

const BOOLEAN_ATTRS: ReadonlySet<string> = new Set(["checked", "open"]);

const URL_ATTRS: ReadonlySet<string> = new Set(["href", "src", "data-href"]);

const DANGEROUS_URL_REGEX = /^\s*(?:javascript|vbscript|file)\s*:/i;

const SAFE_DATA_IMAGE_REGEX =
  /^\s*data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,/i;

const NAMED_URL_ENTITIES: Readonly<Record<string, string>> = {
  colon: ":",
  tab: "\t",
  newline: "\n",
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  sol: "/",
  bsol: "\\",
  lpar: "(",
  rpar: ")"
};

const MAX_PURE_NODE_SANITIZE_PASSES = 10;

interface ParsedAttr {
  name: string;
  value: string;
  hasValue: boolean;
}

function decodeCodePoint(codePoint: number): string {
  if (!Number.isFinite(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
    return "";
  }
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return "";
  }
}

function decodeHtmlEntitiesOnce(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) =>
      decodeCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);?/g, (_, dec: string) =>
      decodeCodePoint(Number.parseInt(dec, 10))
    )
    .replace(/&([a-z]+);/gi, (full, name: string) => {
      const mapped = NAMED_URL_ENTITIES[name.toLowerCase()];
      return mapped !== undefined ? mapped : full;
    });
}

function hasCssClass(classListValue: string, targetClass: string): boolean {
  if (!classListValue) {
    return false;
  }
  return classListValue
    .split(/\s+/)
    .some((token) => token.toLowerCase() === targetClass);
}

/**
 * 校验 URL 协议安全性：完整解码数值/命名 HTML 实体并剥离 ASCII 控制字符后再做协议判定，
 * 拦截 `javascript:` / `vbscript:` / `file:` 及非白名单图片 `data:`，
 * 同时完整保留 `file-spec.md`、`files/diagram.png`、`javascript-notes.md` 等合法相对链接。
 */
export function isSafeUrl(url: string): boolean {
  let decoded = String(url ?? "");
  for (let i = 0; i < 3; i += 1) {
    const next = decodeHtmlEntitiesOnce(decoded);
    if (next === decoded) {
      break;
    }
    decoded = next;
  }

  if (DANGEROUS_URL_REGEX.test(decoded)) {
    return false;
  }

  const compacted = decoded.replace(/[\u0000-\u0020\u007f]+/g, "");

  if (SAFE_DATA_IMAGE_REGEX.test(compacted)) {
    return true;
  }

  if (/^data:/i.test(compacted)) {
    return false;
  }

  return !DANGEROUS_URL_REGEX.test(compacted);
}

// =========================================================================
// 方案一：原生 DOM 解析树严格白名单清洗（Obsidian / 浏览器环境优先）
// =========================================================================

function findValidTaskListItemInDom(
  inputEl: Element,
  assignedTaskLis: Set<Element>
): Element | null {
  let current: Element | null = inputEl.parentElement;
  while (current) {
    if (current.tagName.toLowerCase() === "li") {
      if (assignedTaskLis.has(current)) {
        return null;
      }
      const liClass = current.getAttribute("class") ?? "";
      const inputClass = inputEl.getAttribute("class") ?? "";
      if (
        hasCssClass(liClass, "task-list-item") ||
        current.hasAttribute("data-task") ||
        hasCssClass(inputClass, "task-list-item-checkbox")
      ) {
        return current;
      }
      return null;
    }
    current = current.parentElement;
  }
  return null;
}

function sanitizeDomElementAttributes(el: Element, tag: string): void {
  const attrs = Array.from(el.attributes);
  for (const attr of attrs) {
    const name = attr.name.toLowerCase();

    if (
      name.startsWith("on") ||
      !ALLOWED_ATTRS.has(name) ||
      name === "data-sticky-task-index"
    ) {
      el.removeAttribute(attr.name);
      continue;
    }

    if ((name === "type" || name === "checked") && tag !== "input") {
      el.removeAttribute(attr.name);
      continue;
    }

    if ((name === "colspan" || name === "rowspan") && tag !== "td" && tag !== "th") {
      el.removeAttribute(attr.name);
      continue;
    }

    if (name === "open" && tag !== "details") {
      el.removeAttribute(attr.name);
      continue;
    }

    if (URL_ATTRS.has(name) && !isSafeUrl(attr.value)) {
      el.setAttribute(name, "#");
    }
  }
}

function sanitizeDomChildren(
  parent: Node,
  assignedTaskLis: Set<Element>,
  counter: { nextIndex: number }
): void {
  const children = Array.from(parent.childNodes);
  for (const child of children) {
    if (child.nodeType === 3) {
      continue;
    }

    if (child.nodeType !== 1) {
      parent.removeChild(child);
      continue;
    }

    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (DROP_CONTENT_TAGS.has(tag)) {
      parent.removeChild(el);
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      sanitizeDomChildren(el, assignedTaskLis, counter);
      while (el.firstChild) {
        parent.insertBefore(el.firstChild, el);
      }
      parent.removeChild(el);
      continue;
    }

    if (tag === "input") {
      const typeAttr = (el.getAttribute("type") ?? "").trim().toLowerCase();
      const taskLi = findValidTaskListItemInDom(el, assignedTaskLis);
      if (typeAttr !== "checkbox" || !taskLi) {
        parent.removeChild(el);
        continue;
      }
      assignedTaskLis.add(taskLi);
      sanitizeDomElementAttributes(el, tag);
      el.setAttribute("data-sticky-task-index", String(counter.nextIndex));
      counter.nextIndex += 1;
      continue;
    }

    sanitizeDomElementAttributes(el, tag);
    sanitizeDomChildren(el, assignedTaskLis, counter);
  }
}

function trySanitizeWithDom(rawHtml: string): string | null {
  try {
    if (typeof DOMParser === "function") {
      const parser = new DOMParser();
      const doc = parser.parseFromString(rawHtml, "text/html");
      if (
        doc &&
        doc.body &&
        typeof doc.body.removeChild === "function" &&
        typeof doc.body.innerHTML === "string"
      ) {
        sanitizeDomChildren(doc.body, new Set<Element>(), { nextIndex: 0 });
        return doc.body.innerHTML;
      }
    }
  } catch {
    // 回退至 template 或纯 Node 兜底
  }

  try {
    if (
      typeof document !== "undefined" &&
      document !== null &&
      typeof document.createElement === "function"
    ) {
      const template = document.createElement("template");
      if (
        template &&
        "content" in template &&
        template.content &&
        typeof template.content.removeChild === "function"
      ) {
        template.innerHTML = rawHtml;
        sanitizeDomChildren(template.content, new Set<Element>(), {
          nextIndex: 0
        });
        return template.innerHTML;
      }
    }
  } catch {
    // 回退至纯 Node 兜底
  }

  return null;
}

// =========================================================================
// 方案二：纯 Node 状态机 + 多轮迭代收敛严格白名单清洗兜底
// =========================================================================

function isAsciiWhitespace(ch: string): boolean {
  return (
    ch === " " ||
    ch === "\t" ||
    ch === "\n" ||
    ch === "\r" ||
    ch === "\f"
  );
}

function isAsciiLetter(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    ch === "-" ||
    ch === ":"
  );
}

/**
 * 判断无引号属性值内遇到的 `/` 后方是否紧跟属性赋值（如 `<img/src=x/onerror=alert(1)>`），
 * 同时避免误伤普通路径 `files/diagram.png` 或带查询参数的 URL `https://example.com/a?b=1`。
 */
function isSlashBeforeAttribute(
  html: string,
  afterSlashPos: number,
  currentValuePrefix: string
): boolean {
  if (currentValuePrefix.includes("?")) {
    return false;
  }
  const remainder = html.slice(afterSlashPos);
  return /^[a-zA-Z_:][a-zA-Z0-9_:-]*[ \t\r\n\f]*=/.test(remainder);
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function scanOpeningTag(
  html: string,
  tagEnd: number
):
  | { status: "ok"; gtIndex: number; selfClosing: boolean; attrs: ParsedAttr[] }
  | { status: "nested_lt"; ltIndex: number }
  | { status: "unclosed" } {
  const len = html.length;
  let pos = tagEnd;
  const attrs: ParsedAttr[] = [];
  let lastSlashBeforeGt = false;

  while (pos < len) {
    lastSlashBeforeGt = false;
    while (pos < len && (isAsciiWhitespace(html[pos]) || html[pos] === "/")) {
      if (html[pos] === "/") {
        lastSlashBeforeGt = true;
      } else {
        lastSlashBeforeGt = false;
      }
      pos += 1;
    }

    if (pos >= len) {
      return { status: "unclosed" };
    }

    if (html[pos] === ">") {
      return {
        status: "ok",
        gtIndex: pos,
        selfClosing: lastSlashBeforeGt,
        attrs
      };
    }

    if (html[pos] === "<") {
      return { status: "nested_lt", ltIndex: pos };
    }

    const nameStart = pos;
    while (
      pos < len &&
      !isAsciiWhitespace(html[pos]) &&
      html[pos] !== "=" &&
      html[pos] !== ">" &&
      html[pos] !== "/" &&
      html[pos] !== "<" &&
      html[pos] !== '"' &&
      html[pos] !== "'"
    ) {
      pos += 1;
    }

    if (pos === nameStart) {
      // 跳过孤立的引号或等号等非法字符，避免死循环
      pos += 1;
      continue;
    }

    const name = html.slice(nameStart, pos).toLowerCase();

    while (pos < len && isAsciiWhitespace(html[pos])) {
      pos += 1;
    }

    let hasValue = false;
    let value = "";

    if (pos < len && html[pos] === "=") {
      hasValue = true;
      pos += 1;
      while (pos < len && isAsciiWhitespace(html[pos])) {
        pos += 1;
      }

      if (pos < len && (html[pos] === '"' || html[pos] === "'")) {
        const quote = html[pos];
        pos += 1;
        const valStart = pos;
        while (pos < len && html[pos] !== quote) {
          pos += 1;
        }
        value = html.slice(valStart, pos);
        if (pos < len && html[pos] === quote) {
          pos += 1;
        } else {
          return { status: "unclosed" };
        }
      } else {
        const valStart = pos;
        while (pos < len) {
          const ch = html[pos];
          if (isAsciiWhitespace(ch) || ch === ">" || ch === "<") {
            break;
          }
          if (ch === "/") {
            const nextCh = pos + 1 < len ? html[pos + 1] : "";
            if (
              nextCh === ">" ||
              isSlashBeforeAttribute(html, pos + 1, html.slice(valStart, pos))
            ) {
              break;
            }
          }
          pos += 1;
        }
        value = html.slice(valStart, pos);
      }
    }

    attrs.push({ name, value, hasValue });
  }

  return { status: "unclosed" };
}

function serializeAllowedTag(tag: string, attrs: ParsedAttr[]): string {
  const seenNames = new Set<string>();
  const parts: string[] = [];
  let isInputCheckbox = false;

  for (const attr of attrs) {
    const name = attr.name;
    if (seenNames.has(name)) {
      continue;
    }
    seenNames.add(name);

    if (
      name.startsWith("on") ||
      !ALLOWED_ATTRS.has(name) ||
      name === "data-sticky-task-index"
    ) {
      continue;
    }

    if ((name === "type" || name === "checked") && tag !== "input") {
      continue;
    }

    if ((name === "colspan" || name === "rowspan") && tag !== "td" && tag !== "th") {
      continue;
    }

    if (name === "open" && tag !== "details") {
      continue;
    }

    if (tag === "input" && name === "type") {
      if (attr.value.trim().toLowerCase() === "checkbox") {
        isInputCheckbox = true;
        parts.push('type="checkbox"');
      }
      continue;
    }

    if (BOOLEAN_ATTRS.has(name)) {
      parts.push(name);
      continue;
    }

    if (URL_ATTRS.has(name)) {
      const safeVal = isSafeUrl(attr.value) ? attr.value : "#";
      parts.push(`${name}="${escapeAttrValue(safeVal)}"`);
      continue;
    }

    if (!attr.hasValue) {
      parts.push(name);
    } else {
      parts.push(`${name}="${escapeAttrValue(attr.value)}"`);
    }
  }

  if (tag === "input" && !isInputCheckbox) {
    return "";
  }

  return parts.length > 0 ? `<${tag} ${parts.join(" ")}>` : `<${tag}>`;
}

function findMatchingClosingTagEnd(
  html: string,
  searchStart: number,
  tag: string
): number {
  const closeRegex = new RegExp(`<\\/${tag}(?=[\\s/>])[^>]*>`, "gi");
  closeRegex.lastIndex = searchStart;
  const match = closeRegex.exec(html);
  return match ? match.index + match[0].length : -1;
}

function sanitizeHtmlNodePass(rawHtml: string): string {
  // 清除全部 HTML 注释（含未闭合注释），防注释拼接绕过
  const html = rawHtml.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const len = html.length;
  let out = "";
  let i = 0;

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }

    if (lt > i) {
      out += html.slice(i, lt);
    }

    if (lt + 1 >= len) {
      out += "<";
      break;
    }

    const nextCh = html[lt + 1];

    // 处理声明 / CDATA / 伪注释（<!...> / <?...>）
    if (nextCh === "!" || nextCh === "?") {
      const gt = html.indexOf(">", lt + 2);
      if (gt === -1) {
        break;
      }
      i = gt + 1;
      continue;
    }

    // 处理闭合标签 </tag>
    if (nextCh === "/") {
      let namePos = lt + 2;
      if (namePos < len && isAsciiLetter(html[namePos])) {
        while (namePos < len && isTagNameChar(html[namePos])) {
          namePos += 1;
        }
        const closeTag = html.slice(lt + 2, namePos).toLowerCase();
        let scanPos = namePos;
        let nestedLt = -1;
        while (scanPos < len && html[scanPos] !== ">") {
          if (html[scanPos] === "<") {
            nestedLt = scanPos;
            break;
          }
          scanPos += 1;
        }

        if (nestedLt !== -1) {
          out += html.slice(lt, nestedLt);
          i = nestedLt;
          continue;
        }

        if (scanPos >= len) {
          break;
        }

        if (ALLOWED_TAGS.has(closeTag) && !VOID_ALLOWED_TAGS.has(closeTag)) {
          out += `</${closeTag}>`;
        }
        i = scanPos + 1;
        continue;
      }

      const gt = html.indexOf(">", lt + 2);
      if (gt === -1) {
        break;
      }
      i = gt + 1;
      continue;
    }

    // 非标签起始 `<`（如数学表达式 `a < b`）原样保留
    if (!isAsciiLetter(nextCh)) {
      out += "<";
      i = lt + 1;
      continue;
    }

    // 解析起始标签名
    let tagEnd = lt + 1;
    while (tagEnd < len && isTagNameChar(html[tagEnd])) {
      tagEnd += 1;
    }
    const tag = html.slice(lt + 1, tagEnd).toLowerCase();

    if (tagEnd < len && html[tagEnd] === "<") {
      out += html.slice(lt, tagEnd);
      i = tagEnd;
      continue;
    }

    const scanned = scanOpeningTag(html, tagEnd);
    if (scanned.status === "nested_lt") {
      out += html.slice(lt, scanned.ltIndex);
      i = scanned.ltIndex;
      continue;
    }

    if (scanned.status === "unclosed") {
      // 未闭合残缺标签直接丢弃至末尾，阻断跨片段拼接注入
      break;
    }

    if (DROP_CONTENT_TAGS.has(tag)) {
      if (scanned.selfClosing) {
        i = scanned.gtIndex + 1;
        continue;
      }
      const closeEnd = findMatchingClosingTagEnd(html, scanned.gtIndex + 1, tag);
      if (closeEnd !== -1) {
        i = closeEnd;
      } else if (RAW_CONSUME_TO_EOF_TAGS.has(tag)) {
        i = len;
      } else {
        i = scanned.gtIndex + 1;
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      i = scanned.gtIndex + 1;
      continue;
    }

    out += serializeAllowedTag(tag, scanned.attrs);
    i = scanned.gtIndex + 1;
  }

  return out;
}

/**
 * 仅对位于任务列表项 `<li>` 中的首个合法复选框写入 `data-sticky-task-index`，
 * 剥离正文原始 HTML 中散落的 `<input>`，防止任务索引错位。
 */
function indexTaskCheckboxesInSanitizedHtml(html: string): string {
  const len = html.length;
  const liStack: Array<{ isTaskLi: boolean; hasCheckbox: boolean }> = [];
  let taskCheckboxIndex = 0;
  let out = "";
  let i = 0;

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }

    if (lt > i) {
      out += html.slice(i, lt);
    }

    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) {
      out += html.slice(lt);
      break;
    }

    const token = html.slice(lt, gt + 1);
    const lowerToken = token.toLowerCase();

    if (lowerToken === "</li>") {
      if (liStack.length > 0) {
        liStack.pop();
      }
      out += token;
      i = gt + 1;
      continue;
    }

    if (lowerToken === "<li>" || lowerToken.startsWith("<li ")) {
      const scanned = scanOpeningTag(html, lt + 3);
      let isTaskLi = false;
      if (scanned.status === "ok") {
        isTaskLi = scanned.attrs.some(
          (attr) =>
            attr.name === "data-task" ||
            (attr.name === "class" && hasCssClass(attr.value, "task-list-item"))
        );
      }
      liStack.push({ isTaskLi, hasCheckbox: false });
      out += token;
      i = gt + 1;
      continue;
    }

    if (lowerToken.startsWith("<input ") || lowerToken === "<input>") {
      const scanned = scanOpeningTag(html, lt + 6);
      if (scanned.status === "ok") {
        const currentLi =
          liStack.length > 0 ? liStack[liStack.length - 1] : null;
        const isCheckbox = scanned.attrs.some(
          (attr) =>
            attr.name === "type" && attr.value.trim().toLowerCase() === "checkbox"
        );
        const hasTaskCheckboxClass = scanned.attrs.some(
          (attr) =>
            attr.name === "class" &&
            hasCssClass(attr.value, "task-list-item-checkbox")
        );

        if (
          isCheckbox &&
          currentLi !== null &&
          !currentLi.hasCheckbox &&
          (currentLi.isTaskLi || hasTaskCheckboxClass)
        ) {
          currentLi.hasCheckbox = true;
          const idx = taskCheckboxIndex;
          taskCheckboxIndex += 1;
          const rest = token.slice("<input".length);
          out += `<input data-sticky-task-index="${idx}"${rest}`;
        }
      }
      i = gt + 1;
      continue;
    }

    out += token;
    i = gt + 1;
  }

  return out;
}

function sanitizeHtmlPureNode(rawHtml: string): string {
  let current = rawHtml;
  let converged = false;

  for (let pass = 0; pass < MAX_PURE_NODE_SANITIZE_PASSES; pass += 1) {
    const next = sanitizeHtmlNodePass(current);
    if (next === current) {
      converged = true;
      break;
    }
    current = next;
  }

  if (!converged) {
    return current.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  return indexTaskCheckboxesInSanitizedHtml(current);
}

export function sanitizeRenderedMarkdownHtml(rawHtml: string): string {
  if (!rawHtml) {
    return "";
  }

  const domCleaned = trySanitizeWithDom(rawHtml);
  if (domCleaned !== null) {
    return domCleaned;
  }

  return sanitizeHtmlPureNode(rawHtml);
}
