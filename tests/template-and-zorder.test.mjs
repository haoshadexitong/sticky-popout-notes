import test from "node:test";
import assert from "node:assert/strict";
import * as path from "path";
import * as vm from "node:vm";
import { loadTsModule, ROOT_DIR } from "./load-src.mjs";

const controls = await loadTsModule("src/sticky-controls.ts");
const template = await loadTsModule("src/transparent-template.ts");
const preload = await loadTsModule("src/transparent-preload.ts");
const zorder = await loadTsModule("src/windows-zorder.ts");
const fm = await loadTsModule("src/frontmatter.ts");
const icons = await loadTsModule("src/icons.ts");
const types = await loadTsModule("src/types.ts");
const syncCoord = await loadTsModule("src/sync-coordinator.ts");
const mdTasks = await loadTsModule("src/markdown-tasks.ts");
const launcher = await loadTsModule("src/standalone-launcher.ts");

function buildSampleHtmlData(overrides = {}) {
  const appearance = fm.buildStickyNoteAppearance(
    "#FFF3A3",
    90,
    100,
    100,
    true,
    "desktop",
    true,
    {
      fontSize: 14,
      lineHeight: 1.6,
      completedTaskMode: "keep",
      autoPreviewOnBlur: true,
      collapsed: false,
      expandedHeight: 280
    }
  );
  return {
    absoluteFilePath: "c:/notes/work-sticky.md",
    appearance,
    alwaysOnTop: false,
    pinMode: "desktop",
    previewMode: true,
    collapsed: false,
    expandedHeight: 280,
    alwaysOnTopIpcChannel: "sticky-popout-notes:transparent-always-on-top",
    pinModeIpcChannel: "sticky-popout-notes:transparent-pin-mode",
    closeCurrentWindowIpcChannel: "sticky-popout-notes:close-current-transparent-window",
    defaultFrontmatter: "---\nsticky: true\n---\n\n",
    dragStartIpcChannel: "sticky-popout-notes:transparent-window-drag-start",
    dragStopIpcChannel: "sticky-popout-notes:transparent-window-drag-stop",
    externalSyncIpcChannel: "sticky-popout-notes:transparent-external-sync",
    saveBodyIpcChannel: "sticky-popout-notes:transparent-save-body",
    toggleTaskIpcChannel: "sticky-popout-notes:transparent-toggle-task",
    addTaskIpcChannel: "sticky-popout-notes:transparent-add-task",
    previewModeIpcChannel: "sticky-popout-notes:transparent-preview-mode",
    collapseIpcChannel: "sticky-popout-notes:transparent-collapse",
    resizeIpcChannel: "sticky-popout-notes:transparent-resize",
    updateBoundsIpcChannel: "sticky-popout-notes:transparent-update-bounds",
    launchStandaloneIpcChannel: "sticky-popout-notes:transparent-launch-standalone",
    fileKey: "c:/notes/work-sticky.md",
    filePath: "work-sticky.md",
    frontmatter: "---\nsticky: true\n---\n\n",
    hiddenStickyControlsBlocks: [],
    ipcChannel: "sticky-popout-notes:transparent-appearance",
    renderMarkdownIpcChannel: "sticky-popout-notes:transparent-render-markdown",
    renderMarkdownResultIpcChannel: "sticky-popout-notes:transparent-render-markdown-result",
    title: "工作便签",
    visibleBody: "- [ ] 检查测试\n- [x] 已完成事项",
    windowTitle: "sticky-popout-transparent::c:/notes/work-sticky.md",
    supportsDesktopLayer: true,
    supportsStandalone: true,
    ...overrides
  };
}

/**
 * 构建轻量无依赖 DOM 运行沙箱，用于在 Node 测试中真实执行透明窗内联脚本并断言全套交互行为。
 */
function createStickyTemplateDomHarness(htmlOverrides = {}, ipcHandlerMap = {}) {
  const html = template.buildTransparentStickyHtml(buildSampleHtmlData(htmlOverrides));
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1].length > 200, "内联脚本必须存在");

  class MockClassList {
    constructor(owner, initial = "") {
      this.owner = owner;
      this.set = new Set(String(initial || "").split(/\s+/).filter(Boolean));
    }
    add(...names) {
      for (const n of names) if (n) this.set.add(n);
    }
    remove(...names) {
      for (const n of names) this.set.delete(n);
    }
    toggle(name, force) {
      const next = typeof force === "boolean" ? force : !this.set.has(name);
      if (next) this.set.add(name);
      else this.set.delete(name);
      return next;
    }
    contains(name) {
      return this.set.has(name);
    }
    toString() {
      return Array.from(this.set).join(" ");
    }
  }

  class MockElement {
    constructor(tagName = "DIV", initialClass = "", attrs = {}) {
      this.tagName = tagName.toUpperCase();
      this.classList = new MockClassList(this, initialClass);
      this.attributes = new Map();
      this.dataset = {};
      this.style = {
        props: new Map(),
        setProperty(k, v) {
          this.props.set(k, String(v));
        },
        getPropertyValue(k) {
          return this.props.get(k) || "";
        }
      };
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.textContent = "";
      this._innerHTML = "";
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.title = "";
      this.type = attrs.type || "";
      this.selectionStart = 0;
      this.selectionEnd = 0;
      this.scrollTop = 0;
      this.scrollHeight = 200;
      this.clientHeight = 160;

      for (const [k, v] of Object.entries(attrs)) {
        this.setAttribute(k, v);
      }
    }

    get className() {
      return this.classList.toString();
    }
    set className(val) {
      this.classList = new MockClassList(this, val);
    }

    get innerHTML() {
      return this._innerHTML;
    }
    set innerHTML(val) {
      this._innerHTML = String(val ?? "");
      this.children = [];
      // 简易解析常见渲染出的 <ul><li><input type="checkbox">...</li></ul>（含嵌套子任务）与普通段落标签
      if (this._innerHTML.includes("<li")) {
        const tokenRe = /<(\/?)(ul|ol|li|input|a)\b([^>]*)>|([^<]+)/gi;
        const stack = [this];
        let match;
        while ((match = tokenRe.exec(this._innerHTML)) !== null) {
          const isClose = match[1] === "/";
          const tag = match[2] ? match[2].toUpperCase() : "";
          const attrsRaw = match[3] || "";
          const textRaw = match[4];
          const parent = stack[stack.length - 1];
          if (textRaw !== undefined) {
            const trimmed = textRaw.trim();
            if (trimmed && parent.tagName === "LI") {
              const span = new MockElement("SPAN", "task-text");
              span.textContent = trimmed;
              parent.appendChild(span);
            }
            continue;
          }
          if (isClose) {
            if ((tag === "UL" || tag === "OL" || tag === "LI") && stack.length > 1 && stack[stack.length - 1].tagName === tag) {
              stack.pop();
            }
            continue;
          }
          const clsMatch = attrsRaw.match(/class="([^"]*)"/i);
          const cls = clsMatch ? clsMatch[1] : "";
          if (tag === "UL" || tag === "OL") {
            const listEl = new MockElement(tag, cls || "contains-task-list");
            parent.appendChild(listEl);
            stack.push(listEl);
          } else if (tag === "LI") {
            const liEl = new MockElement("LI", cls);
            parent.appendChild(liEl);
            stack.push(liEl);
          } else if (tag === "INPUT" && /type="checkbox"/i.test(attrsRaw)) {
            const box = new MockInputElement("checkbox");
            if (/\bchecked\b/i.test(attrsRaw)) box.checked = true;
            const idxMatch = attrsRaw.match(/data-sticky-task-index="(\d+)"/);
            if (idxMatch) box.setAttribute("data-sticky-task-index", idxMatch[1]);
            parent.appendChild(box);
          } else if (tag === "A") {
            const link = new MockElement("A", cls);
            link.textContent = "链接";
            parent.appendChild(link);
          }
        }
      } else if (this._innerHTML.includes("<p>")) {
        const p = new MockElement("P");
        p.textContent = this._innerHTML.replace(/<[^>]+>/g, "").trim();
        this.appendChild(p);
      } else {
        this.textContent = this._innerHTML.replace(/<[^>]+>/g, "");
      }
    }

    setAttribute(name, val) {
      const str = String(val);
      this.attributes.set(name, str);
      if (name === "title") this.title = str;
      if (name === "type") this.type = str;
      if (name.startsWith("data-")) {
        const camel = name
          .slice(5)
          .replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = str;
      }
    }
    getAttribute(name) {
      if (name.startsWith("data-")) {
        const camel = name
          .slice(5)
          .replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (camel in this.dataset) return this.dataset[camel];
      }
      if (name === "title" && this.title) return this.title;
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
    hasAttribute(name) {
      return this.getAttribute(name) !== null;
    }
    appendChild(child) {
      if (child.parentElement) {
        const idx = child.parentElement.children.indexOf(child);
        if (idx !== -1) child.parentElement.children.splice(idx, 1);
      }
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx !== -1) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      event.target = event.target || this;
      event.currentTarget = this;
      event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
      event.stopPropagation = event.stopPropagation || (() => { event._stopped = true; });
      const list = this.listeners.get(event.type) || [];
      for (const fn of list) fn(event);
      if (!event._stopped && this.parentElement) {
        this.parentElement.dispatchEvent(event);
      }
    }
    click() {
      this.dispatchEvent({ type: "click", button: 0, clientX: 40, clientY: 40 });
    }
    focus() {
      mockDocument.activeElement = this;
    }
    blur() {
      if (mockDocument.activeElement === this) {
        mockDocument.activeElement = mockDocument.body;
      }
      this.dispatchEvent({ type: "blur" });
    }
    setSelectionRange(s, e) {
      this.selectionStart = s;
      this.selectionEnd = e;
    }
    getBoundingClientRect() {
      return { left: 180, top: 8, right: 204, bottom: 30, width: 24, height: 22 };
    }
    matches(selector) {
      return selector
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .some((sel) => matchSingleSelector(this, sel));
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const results = [];
      const visit = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) results.push(child);
          visit(child);
        }
      };
      visit(this);
      return results;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  class MockInputElement extends MockElement {
    constructor(type = "text", cls = "", attrs = {}) {
      super("INPUT", cls, { ...attrs, type });
    }
  }

  function matchSingleSelector(el, sel) {
    // 支持 tag.class1.class2[attr="val"]:not(...) 组合选择器
    let rest = sel;
    const notMatches = [];
    rest = rest.replace(/:not\(([^)]+)\)/g, (_, innerSel) => {
      notMatches.push(innerSel.trim());
      return "";
    });
    const attrMatches = [];
    rest = rest.replace(/\[([^=\]]+)(?:="([^"]*)")?\]/g, (_, k, v) => {
      attrMatches.push([k, v]);
      return "";
    });
    const parts = rest.split(".");
    const tagPart = parts[0];
    const classes = parts.slice(1);
    if (tagPart && tagPart !== "*" && el.tagName !== tagPart.toUpperCase()) {
      return false;
    }
    for (const c of classes) {
      if (!el.classList.contains(c)) return false;
    }
    for (const [k, v] of attrMatches) {
      const actual = el.getAttribute(k);
      if (v === undefined) {
        if (actual === null) return false;
      } else if (actual !== v) {
        return false;
      }
    }
    for (const neg of notMatches) {
      if (matchSingleSelector(el, neg)) return false;
    }
    return true;
  }

  const rootEl = new MockElement("HTML");
  const bodyMatch = html.match(/<body class="([^"]*)">/);
  const bodyEl = new MockElement("BODY", bodyMatch ? bodyMatch[1] : "");
  rootEl.appendChild(bodyEl);

  const cardRoot = bodyEl.appendChild(new MockElement("DIV", "sticky-transparent-root"));
  const header = cardRoot.appendChild(new MockElement("HEADER", "sticky-transparent-header sticky-transparent-navbar"));
  const dragRegion = header.appendChild(new MockElement("DIV", "sticky-transparent-nav-drag-region"));
  dragRegion.appendChild(new MockElement("DIV", "sticky-transparent-file-title"));
  dragRegion.appendChild(new MockElement("SPAN", "sticky-transparent-progress-badge"));
  dragRegion.appendChild(new MockElement("SPAN", "sticky-transparent-mode-badge"));

  const navActions = header.appendChild(new MockElement("DIV", "sticky-transparent-nav-actions"));
  navActions.appendChild(new MockElement("BUTTON", "sticky-transparent-nav-button", { "data-action": "appearance", "data-tooltip": "外观与排版" }));
  navActions.appendChild(new MockElement("BUTTON", "sticky-transparent-nav-button sticky-transparent-nav-pin-button", { "data-action": "pin" }));
  navActions.appendChild(new MockElement("BUTTON", "sticky-transparent-nav-button sticky-transparent-nav-collapse-button", { "data-action": "collapse" }));
  navActions.appendChild(new MockElement("BUTTON", "sticky-transparent-nav-button sticky-transparent-nav-preview-button", { "data-action": "preview" }));
  navActions.appendChild(new MockElement("BUTTON", "sticky-transparent-nav-button", { "data-action": "standalone" }));
  navActions.appendChild(new MockElement("BUTTON", "sticky-transparent-nav-button sticky-transparent-nav-close-button", { "data-action": "close" }));

  const syncBanner = cardRoot.appendChild(new MockElement("DIV", "sticky-sync-banner"));
  const syncMain = syncBanner.appendChild(new MockElement("DIV", "sticky-sync-banner-main"));
  const syncActions = syncMain.appendChild(new MockElement("DIV", "sticky-sync-banner-actions"));
  syncActions.appendChild(new MockElement("BUTTON", "", { "data-sync-action": "reload" }));
  syncActions.appendChild(new MockElement("BUTTON", "", { "data-sync-action": "keep" }));
  syncActions.appendChild(new MockElement("BUTTON", "", { "data-sync-action": "diff" }));
  syncBanner.appendChild(new MockElement("DIV", "sticky-sync-diff-panel"));

  cardRoot.appendChild(new MockElement("DIV", "sticky-smart-merge-toast"));

  const stage = cardRoot.appendChild(new MockElement("DIV", "sticky-content-stage"));
  stage.appendChild(new MockElement("TEXTAREA", "sticky-transparent-body"));
  stage.appendChild(new MockElement("DIV", "sticky-transparent-preview markdown-rendered"));

  const dock = cardRoot.appendChild(new MockElement("DIV", "sticky-bottom-dock"));
  dock.appendChild(new MockElement("DIV", "sticky-bottom-hotzone"));
  const idleBar = dock.appendChild(new MockElement("DIV", "sticky-dock-idle-bar"));
  idleBar.appendChild(new MockElement("BUTTON", "sticky-quick-add-trigger"));
  idleBar.appendChild(new MockElement("SPAN", "sticky-transparent-status"));
  const quickAdd = dock.appendChild(new MockElement("DIV", "sticky-quick-add"));
  quickAdd.appendChild(new MockInputElement("text", "sticky-quick-add-input"));
  quickAdd.appendChild(new MockElement("BUTTON", "sticky-quick-add-button"));

  bodyEl.appendChild(new MockElement("DIV", "sticky-resize-grip"));

  const overlay = bodyEl.appendChild(new MockElement("DIV", "sticky-transparent-appearance-overlay"));
  const panel = overlay.appendChild(new MockElement("DIV", "sticky-transparent-appearance-panel"));
  panel.appendChild(new MockElement("BUTTON", "sticky-transparent-appearance-close"));
  const content = panel.appendChild(new MockElement("DIV", "sticky-transparent-appearance-content"));
  content.appendChild(new MockElement("SPAN", "sticky-transparent-color-hex"));
  content.appendChild(new MockInputElement("color", "sticky-transparent-appearance-color"));
  content.appendChild(new MockElement("DIV", "sticky-transparent-swatch-row"));
  content.appendChild(new MockElement("SPAN", "sticky-transparent-background-value"));
  content.appendChild(new MockInputElement("range", "sticky-transparent-background-opacity"));
  content.appendChild(new MockElement("SPAN", "sticky-transparent-text-tone-value"));
  content.appendChild(new MockInputElement("range", "sticky-transparent-text-tone"));
  content.appendChild(new MockElement("SPAN", "sticky-transparent-font-size-value"));
  content.appendChild(new MockInputElement("range", "sticky-transparent-font-size"));
  content.appendChild(new MockElement("SPAN", "sticky-transparent-line-height-value"));
  content.appendChild(new MockInputElement("range", "sticky-transparent-line-height"));
  content.appendChild(new MockElement("SELECT", "sticky-transparent-completed-mode"));
  content.appendChild(new MockElement("SELECT", "sticky-transparent-pin-select"));
  content.appendChild(new MockInputElement("checkbox", "sticky-transparent-auto-preview-blur"));
  content.appendChild(new MockInputElement("checkbox", "sticky-transparent-use-transparent"));
  const appActions = panel.appendChild(new MockElement("DIV", "sticky-transparent-appearance-actions"));
  appActions.appendChild(new MockElement("BUTTON", "sticky-transparent-appearance-undo", { "data-appearance-action": "undo" }));
  appActions.appendChild(new MockElement("BUTTON", "sticky-transparent-appearance-reset", { "data-appearance-action": "reset" }));

  bodyEl.appendChild(new MockElement("DIV", "sticky-tooltip-capsule"));

  const ipcListeners = new Map();
  const invokedCalls = [];
  let currentBounds = { x: 100, y: 120, width: 340, height: 280 };
  let selectionString = "";

  const emitIpc = (channel, payload) => {
    const list = ipcListeners.get(channel) || [];
    for (const fn of list) fn(payload);
  };

  const stickyBridge = {
    isIsolatedBridge: true,
    on(channel, fn) {
      if (!ipcListeners.has(channel)) ipcListeners.set(channel, []);
      ipcListeners.get(channel).push(fn);
      return () => {
        const arr = ipcListeners.get(channel) || [];
        const i = arr.indexOf(fn);
        if (i !== -1) arr.splice(i, 1);
      };
    },
    async invoke(channel, payload) {
      invokedCalls.push({ channel, payload });
      if (ipcHandlerMap[channel]) {
        return await ipcHandlerMap[channel](payload, { emitIpc, getBounds: () => currentBounds });
      }
      if (channel === "sticky-popout-notes:transparent-render-markdown") {
        setTimeout(() => {
          emitIpc("sticky-popout-notes:transparent-render-markdown-result", {
            requestId: payload.requestId,
            ok: true,
            html: '<ul><li class="task-list-item"><input type="checkbox"> 检查测试</li><li class="task-list-item is-checked"><input type="checkbox" checked> 已完成事项</li></ul>'
          });
        }, 5);
        return { ok: true, accepted: true };
      }
      if (channel === "sticky-popout-notes:transparent-save-body") {
        return { ok: true, savedAt: Date.now() };
      }
      if (channel === "sticky-popout-notes:transparent-appearance") {
        return { ok: true, appearance: payload.appearance };
      }
      if (channel === "sticky-popout-notes:transparent-pin-mode") {
        return { ok: true, pinMode: payload.pinMode };
      }
      if (channel === "sticky-popout-notes:transparent-collapse") {
        currentBounds = {
          ...currentBounds,
          height: payload.collapsed ? 42 : payload.expandedHeight
        };
        return {
          ok: true,
          collapsed: payload.collapsed,
          height: currentBounds.height,
          expandedHeight: payload.expandedHeight
        };
      }
      if (channel === "sticky-popout-notes:transparent-resize") {
        currentBounds = {
          ...currentBounds,
          width: payload.width,
          height: payload.height
        };
        return { ok: true, bounds: currentBounds };
      }
      if (channel === "sticky-popout-notes:transparent-preview-mode") {
        return { ok: true, previewMode: payload.previewMode };
      }
      return { ok: true };
    },
    requestResize(channel, payload) {
      return this.invoke(channel, payload);
    },
    readBounds() {
      return { ...currentBounds };
    },
    setPosition(x, y) {
      currentBounds.x = x;
      currentBounds.y = y;
      return true;
    },
    setBounds(b) {
      currentBounds = {
        x: b.x ?? currentBounds.x,
        y: b.y ?? currentBounds.y,
        width: Math.max(220, b.width ?? currentBounds.width),
        height: Math.max(36, b.height ?? currentBounds.height)
      };
      return true;
    },
    setSize(w, h) {
      currentBounds.width = Math.max(220, w);
      currentBounds.height = Math.max(36, h);
      return true;
    },
    closeFallback() {
      return true;
    }
  };

  const docListeners = new Map();
  const mockDocument = {
    documentElement: rootEl,
    body: bodyEl,
    activeElement: bodyEl,
    createElement(tag) {
      return new MockElement(tag);
    },
    querySelector(sel) {
      return rootEl.querySelector(sel);
    },
    querySelectorAll(sel) {
      return rootEl.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const list = docListeners.get(event.type) || [];
      for (const fn of list) fn(event);
    }
  };

  const winListeners = new Map();
  const mockWindow = {
    stickyBridge,
    innerWidth: 240,
    innerHeight: 220,
    outerWidth: 240,
    outerHeight: 220,
    screenX: 100,
    screenY: 120,
    document: mockDocument,
    Element: MockElement,
    HTMLInputElement: MockInputElement,
    getSelection() {
      return {
        toString() {
          return selectionString;
        }
      };
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const list = winListeners.get(event.type) || [];
      for (const fn of list) fn(event);
    },
    requestAnimationFrame(cb) {
      cb();
      return 1;
    },
    cancelAnimationFrame() {},
    close() {}
  };

  const unrefSetTimeout = (fn, ms, ...args) => {
    const handle = setTimeout(fn, ms, ...args);
    if (handle && typeof handle.unref === "function") handle.unref();
    return handle;
  };

  const context = vm.createContext({
    window: mockWindow,
    document: mockDocument,
    Element: MockElement,
    HTMLInputElement: MockInputElement,
    setTimeout: unrefSetTimeout,
    clearTimeout,
    requestAnimationFrame: mockWindow.requestAnimationFrame,
    cancelAnimationFrame: mockWindow.cancelAnimationFrame,
    console,
    Promise,
    Number,
    Math,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Int32Array,
    Date,
    Error
  });

  vm.runInContext(scriptMatch[1], context);

  return {
    html,
    window: mockWindow,
    document: mockDocument,
    rootEl,
    bodyEl,
    invokedCalls,
    emitIpc,
    getBounds: () => ({ ...currentBounds }),
    setSelectionText: (val) => {
      selectionString = val;
    }
  };
}

test("sticky-controls 控制块抽取与无损还原不影响普通代码块", () => {
  const body = [
    "```sticky-controls",
    "open",
    "```",
    "",
    "- [ ] 待办 1",
    "```ts",
    "console.log('keep me');",
    "```"
  ].join("\n");

  const extracted = controls.extractStickyControlsBlocks(body);
  assert.equal(extracted.hiddenBlocks.length, 1);
  assert.ok(!extracted.visibleBody.includes("sticky-controls"));
  assert.ok(extracted.visibleBody.includes("console.log('keep me')"));

  const restored = controls.restoreStickyControlsBlocks(
    extracted.visibleBody,
    extracted.hiddenBlocks
  );
  assert.ok(restored.includes("```sticky-controls"));
  assert.ok(restored.includes("- [ ] 待办 1"));
  assert.ok(restored.includes("console.log('keep me')"));
});

test("透明窗口模板升级：15px 线性 SVG 顶栏图标、三态层级图钉、卡片高光描边、细滚动条与 240x220 紧凑响应式", () => {
  const html = template.buildTransparentStickyHtml(buildSampleHtmlData({ pinMode: "desktop" }));

  // 确认不再包含旧版残留调试文字或顶栏纯汉字按钮
  assert.ok(!html.includes("v0.5 transparent window"));
  assert.ok(!html.includes(">Transparent Sticky<"));

  const navActionsMatch = html.match(
    /<div class="sticky-transparent-nav-actions">([\s\S]*?)<\/div>/
  );
  assert.ok(navActionsMatch, "必须包含顶栏图标操作区");
  const navActionsHtml = navActionsMatch[1];

  // 顶栏 6 个操作按钮均使用 15px SVG 线性图标并配齐 title / aria-label / data-tooltip，无残留纯汉字按钮文本
  for (const action of ["appearance", "pin", "collapse", "preview", "standalone", "close"]) {
    assert.ok(navActionsHtml.includes(`data-action="${action}"`), `缺少 ${action} 按钮`);
  }
  assert.ok(navActionsHtml.includes('class="sticky-svg-icon"'));
  assert.ok(navActionsHtml.includes('width="15" height="15"'));
  const strippedButtonsText = navActionsHtml.replace(/<[^>]+>/g, "").trim();
  assert.equal(strippedButtonsText, "", "顶栏按钮内不应残留任何纯汉字标签挤占标题空间");

  // 三态图钉高辨识度状态选择器与 SVG 差异校验
  assert.ok(html.includes('data-pin-mode="desktop"'));
  assert.ok(html.includes('.sticky-transparent-nav-pin-button[data-pin-mode="top"]'));
  assert.ok(html.includes('.sticky-transparent-nav-pin-button[data-pin-mode="desktop"]'));
  assert.notEqual(icons.getPinModeIconSvg("floating"), icons.getPinModeIconSvg("top"));
  assert.notEqual(icons.getPinModeIconSvg("top"), icons.getPinModeIconSvg("desktop"));

  // 卡片双层高光描边、12px 圆角、低透明度发光边界与 5px 胶囊细滚动条
  assert.ok(html.includes("border-radius: 12px"));
  assert.ok(html.includes("inset 0 1px 0 rgba(255, 255, 255, 0.45)"));
  assert.ok(html.includes("body.is-low-opacity .sticky-transparent-root"));
  assert.ok(html.includes("*::-webkit-scrollbar"));
  assert.ok(html.includes("width: 5px"));
  assert.ok(html.includes("@media (max-width: 256px)"));
  assert.ok(html.includes("--sticky-font-size: 14px"));
  assert.ok(html.includes("--sticky-line-height: 1.6"));

  // 验证模板内联脚本无任何 JavaScript 语法错误且正则反斜杠转义无遗漏
  assert.ok(!html.includes("|d+[.)]"), "模板字符串内 \\d+ 必须双转义为 \\\\d+");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1].length > 100);
  assert.ok(scriptMatch[1].includes("\\d+[.)]"), "生成脚本内必须保留 \\d+[.)] 数字列表正则");
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
});

test("Preload 隔离脚本严格限制仅放行 sticky-popout-notes: 频道，安全支持 setBounds / requestResize 且不暴露 fs", async () => {
  const src = preload.buildTransparentPreloadSource();
  assert.ok(src.includes("contextBridge.exposeInMainWorld"));
  assert.ok(src.includes("sticky-popout-notes:"));
  assert.ok(!src.includes('require("fs")'));
  assert.ok(!src.includes("child_process"));

  let exposedApi = null;
  let lastSetBounds = null;
  const sandbox = vm.createContext({
    require(mod) {
      assert.equal(mod, "electron");
      return {
        contextBridge: {
          exposeInMainWorld(name, api) {
            assert.equal(name, "stickyBridge");
            exposedApi = api;
          }
        },
        ipcRenderer: {
          invoke(channel, payload) {
            return Promise.resolve({ channel, payload });
          },
          on() {},
          removeListener() {}
        },
        remote: {
          getCurrentWindow() {
            return {
              getBounds: () => ({ x: 50, y: 60, width: 340, height: 280 }),
              setBounds: (b) => {
                lastSetBounds = b;
              }
            };
          }
        }
      };
    }
  });

  vm.runInContext(src, sandbox);
  assert.ok(exposedApi && exposedApi.isIsolatedBridge === true);

  // 非白名单频道必须硬阻断
  assert.throws(
    () => exposedApi.invoke("evil-channel:read-secrets", {}),
    /Blocked unauthorized IPC channel/
  );
  assert.throws(
    () => exposedApi.requestResize("arbitrary:resize", {}),
    /Blocked unauthorized IPC channel/
  );

  // 白名单 resize IPC 正常放行
  const resizeRes = await exposedApi.requestResize(
    "sticky-popout-notes:transparent-resize",
    { width: 300, height: 240 }
  );
  assert.equal(resizeRes.channel, "sticky-popout-notes:transparent-resize");

  // setBounds 最小宽度安全钳制 (>= 220)
  assert.equal(exposedApi.setBounds({ x: 50, y: 60, width: 120, height: 180 }), true);
  assert.deepEqual({ ...lastSetBounds }, { x: 50, y: 60, width: 220, height: 180 });
});

test("实时所见即所得外观弹层：24 色预设色卡、字号/行距变量实时生效、防抖自动保存与撤销/重置", async () => {
  const harness = createStickyTemplateDomHarness({ previewMode: false });
  const { document, rootEl, bodyEl, invokedCalls } = harness;

  // 确认 24 色预设色卡完整渲染（无旧版 16 色截断）
  const swatches = document.querySelectorAll(".sticky-transparent-swatch");
  assert.equal(swatches.length, types.STICKY_APPEARANCE_PRESET_COLORS.length);
  assert.equal(swatches.length, 24);

  // 打开外观弹层并记录快照
  const appearanceBtn = document.querySelector('[data-action="appearance"]');
  appearanceBtn.click();
  const overlay = document.querySelector(".sticky-transparent-appearance-overlay");
  assert.ok(overlay.classList.contains("is-open"));

  // 调节透明度 < 45%、字号 18px、行距 1.85 并点选第 10 个色卡 -> 无需点“应用”立即更新 CSS 变量并触发防抖自动保存
  const opacityInput = document.querySelector(".sticky-transparent-background-opacity");
  opacityInput.value = "32";
  opacityInput.dispatchEvent({ type: "input" });
  assert.ok(bodyEl.classList.contains("is-low-opacity"), "透明度低于 45% 应自动开启高对比边界提示");

  const fontSizeInput = document.querySelector(".sticky-transparent-font-size");
  fontSizeInput.value = "18";
  fontSizeInput.dispatchEvent({ type: "input" });
  assert.equal(rootEl.style.getPropertyValue("--sticky-font-size"), "18px");
  assert.equal(
    document.querySelector(".sticky-transparent-font-size-value").textContent,
    "18 像素"
  );

  const lineHeightInput = document.querySelector(".sticky-transparent-line-height");
  lineHeightInput.value = "1.85";
  lineHeightInput.dispatchEvent({ type: "input" });
  assert.equal(rootEl.style.getPropertyValue("--sticky-line-height"), "1.85");
  assert.equal(
    document.querySelector(".sticky-transparent-line-height-value").textContent,
    "1.85 倍"
  );

  swatches[9].click();

  // 等待 ~280ms 防抖自动保存落盘
  await new Promise((r) => setTimeout(r, 340));
  const autoSaveCalls = invokedCalls.filter(
    (c) => c.channel === "sticky-popout-notes:transparent-appearance"
  );
  assert.ok(autoSaveCalls.length >= 1, "拖动滑块/选色卡后应防抖自动保存外观");
  assert.equal(autoSaveCalls.at(-1).payload.appearance.fontSize, 18);
  assert.equal(autoSaveCalls.at(-1).payload.appearance.lineHeight, 1.85);
  assert.equal(autoSaveCalls.at(-1).payload.appearance.backgroundOpacity, 32);

  // 点击「撤销修改」应回滚到本次打开弹层前的初始快照 (90%, 14px, 1.6)
  document.querySelector('[data-appearance-action="undo"]').click();
  assert.equal(rootEl.style.getPropertyValue("--sticky-font-size"), "14px");
  assert.equal(rootEl.style.getPropertyValue("--sticky-line-height"), "1.6");
  assert.ok(!bodyEl.classList.contains("is-low-opacity"));

  // 再次改乱后点击「重置默认」应恢复全局默认 (92%, #FFF3A3, 14px, 1.6)
  fontSizeInput.value = "20";
  fontSizeInput.dispatchEvent({ type: "input" });
  document.querySelector('[data-appearance-action="reset"]').click();
  assert.equal(rootEl.style.getPropertyValue("--sticky-font-size"), "14px");
  assert.equal(document.querySelector(".sticky-transparent-background-value").textContent, "92%");
  assert.equal(document.querySelector(".sticky-transparent-font-size-value").textContent, "14 像素");
  assert.equal(document.querySelector(".sticky-transparent-line-height-value").textContent, "1.6 倍");
  assert.equal(document.querySelector(".sticky-transparent-color-hex").title, "当前色值：#FFF3A3");
  assert.equal(swatches[0].getAttribute("data-tooltip"), "预设色卡 #FFF3A3");
});

test("透明窗口模板全量简体中文细节核查：快加框占位符、自定义取色/撤销/重置提示、快捷键胶囊与零英文报错残留", () => {
  const previewHtml = template.buildTransparentStickyHtml(
    buildSampleHtmlData({ previewMode: true })
  );
  const editHtml = template.buildTransparentStickyHtml(
    buildSampleHtmlData({ previewMode: false })
  );

  // 快加框占位符已升级为纯正简体中文，无英文 Enter 混排
  assert.ok(previewHtml.includes('placeholder="输入新待办，按回车添加..."'));
  assert.ok(!previewHtml.includes("Enter 确认"));

  // 顶栏预览/编辑切换快捷键提示清晰自然
  assert.ok(previewHtml.includes('data-tooltip="编辑 (Ctrl+E)"'));
  assert.ok(editHtml.includes('data-tooltip="预览 (Ctrl+E)"'));

  // 外观面板自定义取色提示、撤销与重置提示完整汉化
  assert.ok(previewHtml.includes('data-tooltip="点击打开自定义取色器"'));
  assert.ok(previewHtml.includes('data-tooltip="回退到打开面板前的外观"'));
  assert.ok(previewHtml.includes('data-tooltip="恢复默认黄便签配色与字号"'));

  // 确认无残留未汉化英文错误提示
  assert.ok(!previewHtml.includes("Electron IPC is unavailable"));
  assert.ok(!previewHtml.includes('"Save failed"'));
  assert.ok(!previewHtml.includes("Failed to save appearance"));
  assert.ok(!previewHtml.includes("Failed to save transparent sticky note"));
  assert.ok(!previewHtml.includes("Failed to switch pin mode"));
  assert.ok(!previewHtml.includes("Failed to quick-add task"));
});

test("静止极简收起底栏与快加栏、卷帘折叠 42px 模式及右下角缩放手柄交互", async () => {
  const harness = createStickyTemplateDomHarness({ previewMode: false });
  const { document, window, bodyEl, invokedCalls, getBounds } = harness;

  // 1. 快加栏默认静止收起，点击 + 展开并聚焦，失焦且为空时自动收起
  assert.ok(!bodyEl.classList.contains("is-quick-add-open"));
  const quickTrigger = document.querySelector(".sticky-quick-add-trigger");
  quickTrigger.click();
  assert.ok(bodyEl.classList.contains("is-quick-add-open"));

  const quickInput = document.querySelector(".sticky-quick-add-input");
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(document.activeElement, quickInput);
  quickInput.value = "";
  quickInput.blur();
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!bodyEl.classList.contains("is-quick-add-open"), "失焦且输入为空时应自动优雅收起");

  // 2. 右下角拖拽缩放手柄最小尺寸约束 (220×160)
  const resizeGrip = document.querySelector(".sticky-resize-grip");
  resizeGrip.dispatchEvent({
    type: "pointerdown",
    button: 0,
    pointerId: 1,
    screenX: 400,
    screenY: 400
  });
  window.dispatchEvent({
    type: "pointermove",
    screenX: 120,
    screenY: 120,
    preventDefault() {}
  });
  window.dispatchEvent({ type: "pointerup" });
  assert.deepEqual(getBounds(), { x: 100, y: 120, width: 220, height: 160 });
  assert.ok(
    invokedCalls.some(
      (c) =>
        c.channel === "sticky-popout-notes:transparent-resize" &&
        c.payload.width === 220 &&
        c.payload.height === 160
    )
  );

  // 3. 卷帘模式：双击顶栏标题空白区折叠为 42px 胶囊，点击顶栏展开按钮恢复原高度
  const headerBar = document.querySelector(".sticky-transparent-header");
  headerBar.dispatchEvent({ type: "dblclick" });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(bodyEl.classList.contains("is-collapsed"));
  assert.equal(getBounds().height, 42);
  assert.ok(
    document.querySelector('[data-action="collapse"]').getAttribute("aria-label").includes("展开")
  );

  document.querySelector('[data-action="collapse"]').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!bodyEl.classList.contains("is-collapsed"));
  assert.equal(getBounds().height, 160);
});

test("已完成待办折叠抽屉 (collapse) / 沉底 (sink) 与预览态单击正文无感切换编辑", async () => {
  let toggledPayload = null;
  const harness = createStickyTemplateDomHarness(
    { previewMode: true },
    {
      "sticky-popout-notes:transparent-toggle-task": async (payload) => {
        toggledPayload = payload;
        return {
          ok: true,
          visibleBody: "- [ ] 检查测试\n- [ ] 已完成事项",
          html: '<ul><li class="task-list-item"><input type="checkbox"> 检查测试</li><li class="task-list-item"><input type="checkbox"> 已完成事项</li></ul>'
        };
      }
    }
  );
  const { document, window, bodyEl, setSelectionText } = harness;
  await new Promise((r) => setTimeout(r, 30));

  // 默认进入预览态
  assert.ok(bodyEl.classList.contains("is-preview-mode"));

  // 切换 completedTaskMode = "collapse" -> 已完成项收纳进底部折叠抽屉且展开后仍可取消勾选
  const completedSelect = document.querySelector(".sticky-transparent-completed-mode");
  completedSelect.value = "collapse";
  completedSelect.dispatchEvent({ type: "change" });

  const drawer = document.querySelector(".sticky-completed-drawer");
  assert.ok(drawer, "折叠模式下必须渲染已完成待办抽屉");
  const toggleBtn = drawer.querySelector(".completed-collapse-toggle");
  assert.ok(toggleBtn.innerHTML.includes("已完成 1 项"));
  assert.equal(drawer.dataset.expanded, "false");

  // 点击折叠抽屉按钮仅展开抽屉，不应误触发切入编辑态
  toggleBtn.click();
  assert.equal(drawer.dataset.expanded, "true");
  assert.ok(bodyEl.classList.contains("is-preview-mode"));

  // 在展开抽屉中直接取消勾选已完成项，索引保持原始 taskIndex = 1
  const drawerCheckbox = drawer.querySelector('input[type="checkbox"]');
  assert.equal(drawerCheckbox.getAttribute("data-sticky-task-index"), "1");
  drawerCheckbox.checked = false;
  drawerCheckbox.dispatchEvent({ type: "change" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(toggledPayload.taskIndex, 1);
  assert.equal(toggledPayload.checked, false);

  // 预览态拖拽选中文本时单击不误切编辑态
  const previewEl = document.querySelector(".sticky-transparent-preview");
  const taskSpan = previewEl.querySelector(".task-text");
  setSelectionText("检查测试");
  taskSpan.click();
  assert.ok(bodyEl.classList.contains("is-preview-mode"), "选中文本时不应切入编辑态");

  // 无选区单击正文非交互区域 -> 立即无感切入编辑态并聚焦 textarea
  setSelectionText("");
  taskSpan.click();
  assert.ok(!bodyEl.classList.contains("is-preview-mode"), "单击正文应无感切入编辑态");
  assert.equal(document.activeElement, document.querySelector(".sticky-transparent-body"));

  // 编辑态按 Esc 无感切回预览态
  document.dispatchEvent({
    type: "keydown",
    key: "Escape",
    preventDefault() {}
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(bodyEl.classList.contains("is-preview-mode"), "按 Esc 应切回预览态");

  // 校验内联沉底算法与 core-model sinkCompletedMarkdownTasks 行为一致
  const sampleMd = "- [x] 完成1\n  - 子说明\n- [ ] 未完成2\n```md\n- [x] 代码块不变\n```";
  const inlineSunk = window.stickyTransparentApi.sinkCompletedTasksInline(sampleMd);
  const coreSunk = mdTasks.sinkCompletedMarkdownTasks(sampleMd);
  assert.equal(inlineSunk.body, coreSunk.body);
});

test("三路行级智能合并 UI：外部工具并发追加静默合并轻提示（不弹黄条） vs 同行真冲突改动摘要", async () => {
  const harness = createStickyTemplateDomHarness({
    previewMode: false,
    visibleBody: "- [ ] 初始任务 1\n- [ ] 初始任务 2"
  });
  const { document, window } = harness;
  const textarea = document.querySelector(".sticky-transparent-body");
  const syncBanner = document.querySelector(".sticky-sync-banner");
  const mergeToast = document.querySelector(".sticky-smart-merge-toast");

  // 场景 A：本地用户在末尾输入新待办，同时外部工具追加另一条待办 -> auto_merged，静默合并 + 2s 轻提示，绝不弹黄条
  textarea.value = "- [ ] 初始任务 1\n- [ ] 初始任务 2\n- [ ] 本地新输入待办";
  textarea.dispatchEvent({ type: "input" });

  const incomingAppend = "- [ ] 初始任务 1\n- [ ] 初始任务 2\n- [ ] 外部 MCP 追加待办";
  const coreMergeA = syncCoord.mergeExternalMarkdownUpdate({
    baseBody: "- [ ] 初始任务 1\n- [ ] 初始任务 2",
    currentEditorBody: textarea.value,
    incomingBody: incomingAppend,
    hasPendingLocalSave: true
  });
  assert.equal(coreMergeA.status, "auto_merged");

  window.stickyTransparentApi.applyExternalSyncPayload({
    fileKey: "c:/notes/work-sticky.md",
    filePath: "work-sticky.md",
    visibleBody: incomingAppend,
    frontmatter: "---\nsticky: true\n---\n\n",
    hiddenStickyControlsBlocks: [],
    revision: 2
  });

  assert.ok(!syncBanner.classList.contains("is-visible"), "并发无冲突追加绝不能误弹冲突黄条");
  assert.ok(mergeToast.classList.contains("is-visible"), "应浮现『已智能合并外部更新』轻提示");
  assert.ok(textarea.value.includes("- [ ] 本地新输入待办"));
  assert.ok(textarea.value.includes("- [ ] 外部 MCP 追加待办"));

  await new Promise((r) => setTimeout(r, 30));

  // 场景 B：同一基准行被双端修改为不同文本 -> conflict，弹出黄条并支持展开改动摘要对比
  const syncedBase = textarea.value;
  textarea.value = syncedBase.replace("- [ ] 初始任务 1", "- [ ] 初始任务 1（本地改下午4点）");
  textarea.dispatchEvent({ type: "input" });

  const incomingConflict = syncedBase.replace(
    "- [ ] 初始任务 1",
    "- [ ] 初始任务 1（外部改下午6点）"
  );
  window.stickyTransparentApi.applyExternalSyncPayload({
    fileKey: "c:/notes/work-sticky.md",
    filePath: "work-sticky.md",
    visibleBody: incomingConflict,
    frontmatter: "---\nsticky: true\n---\n\n",
    hiddenStickyControlsBlocks: [],
    revision: 3
  });

  assert.ok(syncBanner.classList.contains("is-visible"), "同行真冲突应展示非破坏性冲突黄条");
  const diffBtn = document.querySelector('[data-sync-action="diff"]');
  const diffPanel = document.querySelector(".sticky-sync-diff-panel");
  assert.ok(!diffPanel.classList.contains("is-open"));

  diffBtn.click();
  assert.ok(diffPanel.classList.contains("is-open"), "点击查看改动摘要应展开对比面板");
  const diffTexts = diffPanel.children.map((c) => c.textContent).join("\n");
  assert.ok(diffTexts.includes("外部改下午6点"));
  assert.ok(diffTexts.includes("本地改下午4点"));

  // 场景 C：空白初始笔记（baseBody === ""）双端并发写入编号待办（如 1. [ ] 任务） -> auto_merged
  const numberedMerge = window.stickyTransparentApi.mergeExternalMarkdownUpdateInline({
    baseBody: "",
    currentEditorBody: "1. [ ] 本地编号待办",
    incomingBody: "2. [ ] 外部编号待办",
    hasPendingLocalSave: true
  });
  assert.equal(numberedMerge.status, "auto_merged");
  assert.ok(numberedMerge.mergedBody.includes("1. [ ] 本地编号待办"));
  assert.ok(numberedMerge.mergedBody.includes("2. [ ] 外部编号待办"));

  // 点击「载入最新」采纳外部版本并关闭黄条
  document.querySelector('[data-sync-action="reload"]').click();
  assert.ok(!syncBanner.classList.contains("is-visible"));
  assert.equal(textarea.value, incomingConflict);
});

test("Win32 HWND Buffer 解码与 Z-Order 协议命令校验", () => {
  const buf64 = Buffer.alloc(8);
  buf64.writeBigUInt64LE(BigInt(0x123456), 0);
  assert.equal(zorder.parseNativeHwndBuffer(buf64), BigInt(0x123456));

  const buf32 = Buffer.alloc(4);
  buf32.writeUInt32LE(0x7788, 0);
  assert.equal(zorder.parseNativeHwndBuffer(buf32), BigInt(0x7788));

  assert.equal(zorder.parseNativeHwndBuffer(Buffer.alloc(8)), null);

  assert.equal(
    zorder.buildZOrderProtocolCommand({
      hwnd: BigInt(998877),
      mode: "desktop",
      skipTaskbar: true
    }),
    "SET 998877 desktop 1"
  );
  assert.equal(zorder.buildBottomProtocolCommand(BigInt(998877)), "BOTTOM 998877");
});

test("standalone-launcher 能自动定位仓库内 sticky-desktop.ps1 并构造 STA 启动参数", () => {
  const found = launcher.resolveStandaloneScriptPath({ pluginDir: ROOT_DIR });
  assert.equal(found, path.join(ROOT_DIR, "standalone", "sticky-desktop.ps1"));

  const args = launcher.buildStandaloneLaunchArgs(found, [
    "C:\\Notes\\work-sticky.md"
  ]);
  assert.ok(args.includes("-STA"));
  assert.ok(args.includes("-WindowStyle"));
  assert.ok(args.includes("Hidden"));
  assert.ok(args.includes("C:\\Notes\\work-sticky.md"));
});

test("P1-6 渲染层待办正则防误伤链接 (- [A](url)) 与 Ctrl+Enter 普通列表不误拼 (- [ ] - foo)", () => {
  const harness = createStickyTemplateDomHarness({
    previewMode: false,
    visibleBody: "- [A](https://example.com)\n- [x](https://example.com)\n- [ ] 真实待办"
  });
  const { document, window } = harness;
  const textarea = document.querySelector(".sticky-transparent-body");
  const badge = document.querySelector(".sticky-transparent-progress-badge");

  // 1. 进度统计徽章绝不能把 - [A](url) 或 - [x](url) 误判为待办复选框
  assert.equal(badge.textContent, "0/1");

  // 2. sinkCompletedTasksInline 绝不能把 - [x](https://example.com) 误判为已完成待办并沉底
  const linkNotTaskBody = "- [x](https://example.com)\n- [ ] 真实待办";
  const sunkLink = window.stickyTransparentApi.sinkCompletedTasksInline(linkNotTaskBody);
  assert.equal(sunkLink.changed, false);
  assert.equal(sunkLink.body, linkNotTaskBody);

  // 3. Ctrl+Enter 针对普通列表项转换为标准待办（绝不误拼为 - [ ] - 买牛奶）
  const runCtrlEnter = (initialText, cursorPos = initialText.length) => {
    textarea.value = initialText;
    textarea.setSelectionRange(cursorPos, cursorPos);
    textarea.dispatchEvent({
      type: "keydown",
      key: "Enter",
      ctrlKey: true
    });
    return textarea.value;
  };

  assert.equal(runCtrlEnter("- 买牛奶"), "- [ ] 买牛奶");
  assert.equal(runCtrlEnter("* 看书"), "* [ ] 看书");
  assert.equal(runCtrlEnter("1. 写周报"), "1. [ ] 写周报");
  assert.equal(runCtrlEnter("  - 缩进子项"), "  - [ ] 缩进子项");
  assert.equal(runCtrlEnter("普通文本"), "- [ ] 普通文本");
  assert.equal(runCtrlEnter("- [ ] 待办任务"), "- [x] 待办任务");
  assert.equal(runCtrlEnter("- [x] 待办任务"), "- [ ] 待办任务");

  // 4. 对 - [A](https://example.com) 按 Ctrl+Enter 不得破坏链接文字 [A]，应转为普通列表加复选框
  assert.equal(
    runCtrlEnter("- [A](https://example.com)"),
    "- [ ] [A](https://example.com)"
  );

  // 5. 在 - [A](https://example.com) 行尾按 Enter 不应触发待办续行
  textarea.value = "- [A](https://example.com)";
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  const enterEvt = { type: "keydown", key: "Enter" };
  textarea.dispatchEvent(enterEvt);
  assert.equal(Boolean(enterEvt.defaultPrevented), false);
  assert.equal(textarea.value, "- [A](https://example.com)");
});

test("渲染层 CRLF 换行符保留、saveChain 串行保存防乱序写盘与 pendingPreviewRerender 防丢最新预览", async () => {
  // 1. CRLF 保留：原始正文使用 CRLF，模拟浏览器 <textarea> 将值规范为 LF 后保存，写盘必须自动还原 CRLF
  const savedBodies = [];
  let releaseFirstSave = null;
  let saveCallCount = 0;

  const crlfHarness = createStickyTemplateDomHarness(
    {
      previewMode: false,
      visibleBody: "- [ ] 第一项\r\n- [ ] 第二项"
    },
    {
      "sticky-popout-notes:transparent-save-body": async (payload) => {
        saveCallCount += 1;
        const callIndex = saveCallCount;
        savedBodies.push({ stage: "start", callIndex, body: payload.visibleBody });
        if (callIndex === 1) {
          await new Promise((resolve) => {
            releaseFirstSave = resolve;
          });
        }
        savedBodies.push({ stage: "end", callIndex, body: payload.visibleBody });
        return { ok: true, savedAt: Date.now() };
      }
    }
  );
  const crlfTextarea = crlfHarness.document.querySelector(".sticky-transparent-body");

  // 模拟浏览器 <textarea> 内部 LF 规范化并连续发起两次并发保存
  crlfTextarea.value = "- [ ] 第一项\n- [ ] 第二项\n- [ ] 版本 1";
  crlfTextarea.dispatchEvent({ type: "input" });
  const firstSavePromise = crlfHarness.window.stickyTransparentApi.flushPendingSave();
  await Promise.resolve();

  // 第 1 次保存尚未返回时，继续编辑并触发第 2 次保存 -> 必须排在 saveChain 队列中，严禁并发抢跑
  crlfTextarea.value = "- [ ] 第一项\n- [ ] 第二项\n- [ ] 版本 2";
  crlfTextarea.dispatchEvent({ type: "input" });
  const secondSavePromise = crlfHarness.window.stickyTransparentApi.flushPendingSave();
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(saveCallCount, 1, "第 1 次写盘未结束前，saveChain 必须串行阻塞第 2 次写盘");
  releaseFirstSave();
  await Promise.all([firstSavePromise, secondSavePromise]);

  assert.equal(saveCallCount, 2);
  assert.deepEqual(
    savedBodies.map((s) => `${s.stage}#${s.callIndex}`),
    ["start#1", "end#1", "start#2", "end#2"],
    "saveChain 必须保证严格 FIFO 串行落盘顺序"
  );
  assert.equal(
    savedBodies[0].body,
    "- [ ] 第一项\r\n- [ ] 第二项\r\n- [ ] 版本 1",
    "CRLF 原文保存时必须将 <textarea> 的 LF 还原为 CRLF"
  );
  assert.equal(
    savedBodies[2].body,
    "- [ ] 第一项\r\n- [ ] 第二项\r\n- [ ] 版本 2",
    "后续串行保存同样必须保留 CRLF"
  );

  // 2. pendingPreviewRerender：预览渲染进行中收到新渲染请求时，结束后必须自动补渲一次最新内容
  const previewRequests = [];
  const previewHarness = createStickyTemplateDomHarness(
    { previewMode: false, visibleBody: "- [ ] 预览测试" },
    {
      "sticky-popout-notes:transparent-render-markdown": async (payload, ctx) => {
        previewRequests.push({ requestId: payload.requestId, emitIpc: ctx.emitIpc });
        return { ok: true, accepted: true };
      }
    }
  );
  const previewBtn = previewHarness.document.querySelector('[data-action="preview"]');
  const previewEl = previewHarness.document.querySelector(".sticky-transparent-preview");

  // 发起第 1 次预览渲染（挂起未返回）
  previewBtn.click();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(previewRequests.length, 1);

  // 在第 1 次渲染未完成期间，收到外部同步触发新预览渲染请求 -> 置位 pendingPreviewRerender
  previewHarness.window.stickyTransparentApi.applyExternalSyncPayload({
    fileKey: "c:/notes/work-sticky.md",
    filePath: "work-sticky.md",
    visibleBody: "- [ ] 最新外部内容",
    frontmatter: "---\nsticky: true\n---\n\n",
    hiddenStickyControlsBlocks: [],
    revision: 2
  });
  // 同时模拟渲染按钮或外部触发再次渲染
  previewHarness.document.dispatchEvent({
    type: "keydown",
    key: "Escape",
    preventDefault() {}
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(previewRequests.length, 1, "首次渲染进行中不应并发发出第二个渲染请求");

  // 完成第 1 次渲染 -> finally 必须立即自动补渲第 2 次
  previewRequests[0].emitIpc("sticky-popout-notes:transparent-render-markdown-result", {
    requestId: previewRequests[0].requestId,
    ok: true,
    html: "<p>旧预览</p>"
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(previewRequests.length, 2, "pendingPreviewRerender 必须在首次渲染结束后补渲一次");

  previewRequests[1].emitIpc("sticky-popout-notes:transparent-render-markdown-result", {
    requestId: previewRequests[1].requestId,
    ok: true,
    html: "<p>最新预览</p>"
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(previewEl.innerHTML.includes("最新预览"));
});

test("sink 勾选消除冗余二次写盘、collapse 抽屉保护未完成子任务、冲突摘要补齐 localRemoved/conflictLines 与三路合并对齐", async () => {
  // 1. sink 模式勾选复选框后直接使用服务端已沉底的 result.visibleBody / result.html，0 次冗余 save-body 写盘
  const sinkHarness = createStickyTemplateDomHarness(
    {
      previewMode: true,
      visibleBody: "- [ ] 任务 A\n- [ ] 任务 B",
      appearance: fm.buildStickyNoteAppearance(
        "#FFF3A3",
        90,
        100,
        100,
        true,
        "floating",
        true,
        { completedTaskMode: "sink" }
      )
    },
    {
      "sticky-popout-notes:transparent-render-markdown": async (payload, ctx) => {
        setTimeout(() => {
          ctx.emitIpc("sticky-popout-notes:transparent-render-markdown-result", {
            requestId: payload.requestId,
            ok: true,
            html: '<ul><li class="task-list-item"><input type="checkbox" data-sticky-task-index="0"> 任务 A</li><li class="task-list-item"><input type="checkbox" data-sticky-task-index="1"> 任务 B</li></ul>'
          });
        }, 5);
        return { ok: true, accepted: true };
      },
      "sticky-popout-notes:transparent-toggle-task": async () => ({
        ok: true,
        checked: true,
        visibleBody: "- [ ] 任务 B\n- [x] 任务 A",
        html: '<ul><li class="task-list-item"><input type="checkbox" data-sticky-task-index="0"> 任务 B</li><li class="task-list-item is-checked"><input type="checkbox" checked data-sticky-task-index="1"> 任务 A</li></ul>'
      })
    }
  );
  await new Promise((r) => setTimeout(r, 30));
  const initialRenderCount = sinkHarness.invokedCalls.filter(
    (c) => c.channel === "sticky-popout-notes:transparent-render-markdown"
  ).length;
  const firstBox = sinkHarness.document
    .querySelector(".sticky-transparent-preview")
    .querySelector('input[type="checkbox"]');
  firstBox.checked = true;
  firstBox.dispatchEvent({ type: "change" });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(
    sinkHarness.invokedCalls.filter((c) => c.channel === "sticky-popout-notes:transparent-save-body").length,
    0,
    "sink 模式复选框勾选完成后严禁冗余调用 save-body 二次写盘"
  );
  assert.equal(
    sinkHarness.invokedCalls.filter((c) => c.channel === "sticky-popout-notes:transparent-render-markdown").length,
    initialRenderCount,
    "服务端已返回最新 html 时不应冗余二次渲染预览"
  );
  assert.equal(
    sinkHarness.document.querySelector(".sticky-transparent-body").value,
    "- [ ] 任务 B\n- [x] 任务 A"
  );

  // 2. collapse 折叠抽屉跳过包含未完成子任务的已完成父项，避免把未完成子任务藏起来
  const nestedHarness = createStickyTemplateDomHarness(
    {
      previewMode: true,
      appearance: fm.buildStickyNoteAppearance(
        "#FFF3A3",
        90,
        100,
        100,
        true,
        "floating",
        true,
        { completedTaskMode: "collapse" }
      )
    },
    {
      "sticky-popout-notes:transparent-render-markdown": async (payload, ctx) => {
        setTimeout(() => {
          ctx.emitIpc("sticky-popout-notes:transparent-render-markdown-result", {
            requestId: payload.requestId,
            ok: true,
            html:
              '<ul>' +
              '<li class="task-list-item is-checked"><input type="checkbox" checked> 已完成父任务' +
              '<ul><li class="task-list-item"><input type="checkbox"> 未完成子任务</li></ul></li>' +
              '<li class="task-list-item is-checked"><input type="checkbox" checked> 独立已完成任务</li>' +
              '</ul>'
          });
        }, 5);
        return { ok: true, accepted: true };
      }
    }
  );
  await new Promise((r) => setTimeout(r, 30));
  const nestedDrawer = nestedHarness.document.querySelector(".sticky-completed-drawer");
  assert.ok(nestedDrawer, "独立已完成项仍应进入折叠抽屉");
  assert.ok(
    nestedDrawer.querySelector(".completed-collapse-toggle").innerHTML.includes("已完成 1 项"),
    "仅独立已完成项计入折叠抽屉，含未完成子任务的父项必须跳过"
  );
  const drawerText = nestedDrawer.querySelectorAll(".task-text").map((n) => n.textContent).join("|");
  assert.ok(drawerText.includes("独立已完成任务"));
  assert.ok(!drawerText.includes("未完成子任务"), "未完成子任务绝不能被隐藏进折叠抽屉");
  assert.ok(!drawerText.includes("已完成父任务"), "包含未完成子任务的父项必须保留在主视图");

  // 3. 对齐三路合并器：双端同改一行（同时勾选同一待办）+ 各自在末尾追加不同新行 -> auto_merged
  const mergeBase = "- [ ] 任务 1";
  const mergeLocal = "- [x] 任务 1\n- [ ] 本地追加新任务";
  const mergeIncoming = "- [x] 任务 1\n- [ ] 外部追加新任务";
  const coreDualMerge = syncCoord.mergeExternalMarkdownUpdate({
    baseBody: mergeBase,
    currentEditorBody: mergeLocal,
    incomingBody: mergeIncoming,
    hasPendingLocalSave: true
  });
  const inlineDualMerge = sinkHarness.window.stickyTransparentApi.mergeExternalMarkdownUpdateInline({
    baseBody: mergeBase,
    currentEditorBody: mergeLocal,
    incomingBody: mergeIncoming,
    hasPendingLocalSave: true
  });
  assert.equal(coreDualMerge.status, "auto_merged");
  assert.equal(inlineDualMerge.status, "auto_merged", "双端同改一行并各自追加新行应与 sync-coordinator 一致判定 auto_merged");
  assert.equal(inlineDualMerge.mergedBody, coreDualMerge.mergedBody);

  // 4. 冲突改动摘要面板补充展示 localRemoved 与 conflictLines
  const conflictHarness = createStickyTemplateDomHarness({
    previewMode: false,
    visibleBody: "- [ ] 共享任务 A\n- [ ] 保留行 B"
  });
  const cTextarea = conflictHarness.document.querySelector(".sticky-transparent-body");
  cTextarea.value = "- [ ] 本地改写任务 A\n- [ ] 保留行 B";
  cTextarea.dispatchEvent({ type: "input" });

  conflictHarness.window.stickyTransparentApi.applyExternalSyncPayload({
    fileKey: "c:/notes/work-sticky.md",
    filePath: "work-sticky.md",
    visibleBody: "- [ ] 外部改写任务 A\n- [ ] 保留行 B",
    frontmatter: "---\nsticky: true\n---\n\n",
    hiddenStickyControlsBlocks: [],
    revision: 4
  });

  const cDiffPanel = conflictHarness.document.querySelector(".sticky-sync-diff-panel");
  const cDiffBtn = conflictHarness.document.querySelector('[data-sync-action="diff"]');
  cDiffBtn.click();
  const renderedRows = cDiffPanel.children.map((el) => ({
    cls: el.className,
    text: el.textContent
  }));
  assert.ok(
    renderedRows.some((r) => r.text.includes("同位置冲突行")),
    "冲突摘要面板必须展示 conflictLines 分组"
  );
  assert.ok(
    renderedRows.some((r) => r.text.includes("本地删除 / 原文")),
    "冲突摘要面板必须展示 localRemoved 分组"
  );
  assert.ok(
    renderedRows.some((r) => r.cls.includes("is-conflict") && r.text.includes("本地改写任务 A")),
    "冲突行内容应高亮展示"
  );
});

test("P1-7 Win32 后台助手：空闲不锁 1ms 时钟（仅拖拽期间获取释放）、单行异常清洗与简体中文 warning 校验", async () => {
  const csharp = zorder.WIN32_HELPER_CSHARP_SOURCE;
  const psScript = zorder.WIN32_HELPER_SCRIPT;

  // 1. 笔记本续航：DisableBackgroundProcessThrottling / WarmupEngine 严禁调用 timeBeginPeriod(1)
  const disableBlock = csharp.match(/private static void DisableBackgroundProcessThrottling\(\)\s*\{[\s\S]*?\n    \}/);
  assert.ok(disableBlock, "应存在 DisableBackgroundProcessThrottling 方法");
  assert.equal(
    /timeBeginPeriod\s*\(/.test(disableBlock[0]),
    false,
    "空闲启动预热阶段严禁永久调用 timeBeginPeriod(1)"
  );

  // 2. 活跃拖拽期间 RunDragSession 必须在 try/finally 内成对调用 timeBeginPeriod(1) 与 timeEndPeriod(1)
  const dragBlock = csharp.match(/private static void RunDragSession\(DragSessionConfig cfg\)\s*\{[\s\S]*?\n    \}/);
  assert.ok(dragBlock, "应存在 RunDragSession 方法");
  assert.ok(dragBlock[0].includes("timeBeginPeriod(1)"));
  assert.ok(dragBlock[0].includes("finally"));
  assert.ok(dragBlock[0].includes("timeEndPeriod(1)"));

  // 3. 多行异常单行清洗（防 FIFO 协议帧错位）
  assert.ok(csharp.includes("SanitizeProtocolLine"));
  assert.ok(psScript.includes('-replace "[\\r\\n]+", " "'));

  // 4. 简体中文 warning 文案校验（无残留英文提示，覆盖 Windows 缺失句柄与非 Windows 桌面层提示）
  const bridge = new zorder.WindowsDesktopZOrderBridge();
  const invalidRes = await bridge.applyWindowPinMode(null, "desktop", false);
  assert.equal(invalidRes.ok, false);
  assert.ok(invalidRes.warning && /[\u4e00-\u9fa5]/.test(invalidRes.warning));
  assert.ok(!invalidRes.warning.includes("is unavailable"));
  assert.ok(!invalidRes.warning.includes("did not respond"));
  assert.ok(!invalidRes.warning.includes("is currently supported on Windows"));
  bridge.dispose();
});
