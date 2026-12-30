import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vm from "node:vm";
import { spawn } from "node:child_process";
import { loadTsModule } from "./load-src.mjs";

const geomMod = await loadTsModule("src/window-geometry-controller.ts");
const electronUtils = await loadTsModule("src/electron-utils.ts");
const zorder = await loadTsModule("src/windows-zorder.ts");
const template = await loadTsModule("src/transparent-template.ts");
const preload = await loadTsModule("src/transparent-preload.ts");
const fm = await loadTsModule("src/frontmatter.ts");
const stateStore = await loadTsModule("src/sticky-state-store.ts");

const { StickyWindowGeometryController } = geomMod;

function buildSampleHtmlData(overrides = {}) {
  const appearance = fm.buildStickyNoteAppearance(
    "#FFF3A3",
    90,
    100,
    100,
    true,
    "floating",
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
    absoluteFilePath: "c:/notes/dpi-sticky.md",
    appearance,
    alwaysOnTop: false,
    pinMode: "floating",
    previewMode: true,
    collapsed: false,
    expandedHeight: 280,
    alwaysOnTopIpcChannel: "sticky-popout-notes:transparent-always-on-top",
    pinModeIpcChannel: "sticky-popout-notes:transparent-pin-mode",
    closeCurrentWindowIpcChannel: "sticky-popout-notes:close-current-transparent-window",
    defaultFrontmatter: "",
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
    fileKey: "c:/notes/dpi-sticky.md",
    filePath: "dpi-sticky.md",
    frontmatter: "",
    hiddenStickyControlsBlocks: [],
    ipcChannel: "sticky-popout-notes:transparent-appearance",
    renderMarkdownIpcChannel: "sticky-popout-notes:transparent-render-markdown",
    renderMarkdownResultIpcChannel: "sticky-popout-notes:transparent-render-markdown-result",
    title: "高分屏防膨胀便签",
    visibleBody: "- [ ] 测试多屏 4K 拖拽零膨胀",
    windowTitle: "sticky-popout-transparent::c:/notes/dpi-sticky.md",
    supportsDesktopLayer: true,
    supportsStandalone: true,
    ...overrides
  };
}

test("StickyWindowGeometryController：500 帧高分屏/跨屏 DPI 污染拖动与折叠全周期压力测试（宽高零漂移）", () => {
  const ctrl = new StickyWindowGeometryController({
    x: 300,
    y: 200,
    width: 340,
    expandedHeight: 280,
    collapsed: false
  });

  assert.deepEqual(ctrl.getSnapshot(), { x: 300, y: 200, width: 340, height: 280 });
  assert.equal(ctrl.isDragging(), false);
  assert.equal(ctrl.isSuppressedForAutoPersist(), false);

  // 开始拖动后必须抑制自动持久化与半途边缘吸附
  ctrl.beginDrag();
  assert.equal(ctrl.isDragging(), true);
  assert.equal(ctrl.isSuppressedForAutoPersist(), true);

  // 模拟从 100% 屏幕跨入 125% / 150% / 175% / 200% (4K) 多显示器负坐标区，连续 500 帧传入被 Chromium ScaleToEnclosingRect 污染的宽高
  const scales = [1.25, 1.5, 1.75, 2.0];
  for (let frame = 1; frame <= 500; frame += 1) {
    const scale = scales[frame % scales.length];
    const nextX = 300 - frame * 4; // 一直拖入左侧副屏负坐标 (如 -1700)
    const nextY = 200 + (frame % 37);
    // 模拟旧架构每次漂移累加后的恶劣观测宽高
    const pollutedObserved = {
      x: nextX,
      y: nextY,
      width: Math.round(340 * scale) + frame,
      height: Math.round(280 * scale) + frame
    };
    const resolved = ctrl.resolveMoveBounds(pollutedObserved);
    assert.equal(resolved.x, nextX);
    assert.equal(resolved.y, nextY);
    assert.equal(resolved.width, 340, `第 ${frame} 帧宽度绝不能膨胀`);
    assert.equal(resolved.height, 280, `第 ${frame} 帧高度绝不能膨胀`);
  }

  ctrl.endDrag();
  assert.equal(ctrl.isDragging(), false);
  assert.equal(ctrl.getExpandedHeight(), 280);
  assert.equal(ctrl.getLockedWidth(), 340);

  // 切换至 42px 卷帘折叠态后再次跨屏拖动，既不能把 42px 污染进 expandedHeight，也不能改变宽度
  const collapsedSnap = ctrl.applyCollapseChange(true);
  assert.equal(collapsedSnap.height, 42);
  assert.equal(collapsedSnap.width, 340);
  assert.equal(ctrl.getExpandedHeight(), 280);

  const movedWhileCollapsed = ctrl.resolveMoveBounds({
    x: -2560,
    y: 64,
    width: 520,
    height: 96
  });
  assert.deepEqual(movedWhileCollapsed, {
    x: -2560,
    y: 64,
    width: 340,
    height: 42
  });
  assert.equal(ctrl.getExpandedHeight(), 280);

  // 展开后精确恢复 340×280
  const expandedSnap = ctrl.applyCollapseChange(false);
  assert.deepEqual(expandedSnap, {
    x: -2560,
    y: 64,
    width: 340,
    height: 280
  });

  // 仅当用户主动拖拽右下角缩放手柄 (applyExplicitResize) 时才允许更新权威宽高，且严格执行最小尺寸与非法值边界保护
  const resized = ctrl.applyExplicitResize(460.4, 355.6);
  assert.deepEqual(resized, {
    x: -2560,
    y: 64,
    width: 460,
    height: 356
  });

  const clampedMin = ctrl.applyExplicitResize(40, -10);
  assert.deepEqual(clampedMin, {
    x: -2560,
    y: 64,
    width: 220,
    height: 160
  });

  const nanSafe = ctrl.resolveMoveBounds({
    x: Number.NaN,
    y: Number.POSITIVE_INFINITY,
    width: Number.NaN,
    height: Number.NaN
  });
  assert.deepEqual(nanSafe, {
    x: -2560,
    y: 64,
    width: 220,
    height: 160
  });
});

test("setBrowserWindowPositionLocked 与 setBrowserWindowSizeAuthoritative：彻底绕过 setPosition 高分屏膨胀并兼容 resizable:false 瞬时解锁", () => {
  // 复刻 Chromium/Electron Windows 下 ScaleToEnclosingRect (125% / 175% DPI) + WS_THICKFRAME 膨胀模型
  const scale = 1.25;
  let physRect = {
    left: Math.floor(100 * scale),
    top: Math.floor(120 * scale),
    right: Math.ceil((100 + 340) * scale),
    bottom: Math.ceil((120 + 280) * scale)
  };
  let isResizable = false;
  let setPositionCallCount = 0;
  const resizableTransitions = [];

  const hostileDpiBrowserWindow = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false },
    setResizable(flag) {
      isResizable = Boolean(flag);
      resizableTransitions.push(isResizable);
    },
    setMinimumSize() {},
    getBounds() {
      const dipX = Math.floor(physRect.left / scale);
      const dipY = Math.floor(physRect.top / scale);
      const dipW = Math.ceil((physRect.right - physRect.left) / scale);
      const dipH = Math.ceil((physRect.bottom - physRect.top) / scale);
      return { x: dipX, y: dipY, width: dipW, height: dipH };
    },
    setPosition(x, y) {
      // 旧版罪魁祸首：每次读取当前已舍入膨胀的 getBounds() 再做 ScaleToEnclosingRect，导致逐帧不断扩大
      setPositionCallCount += 1;
      const cur = this.getBounds();
      this.setBounds({ x, y, width: cur.width + 2, height: cur.height + 2 }, true);
    },
    setBounds(rect, bypassResizableLock = false) {
      const left = Math.floor(rect.x * scale);
      const top = Math.floor(rect.y * scale);
      if (!isResizable && !bypassResizableLock) {
        // 模拟部分 Windows Electron 版本在 resizable: false 下拒绝修改尺寸、仅移动位置的行为
        const curPhysW = physRect.right - physRect.left;
        const curPhysH = physRect.bottom - physRect.top;
        physRect = {
          left,
          top,
          right: left + curPhysW,
          bottom: top + curPhysH
        };
        return;
      }
      physRect = {
        left,
        top,
        right: Math.ceil((rect.x + rect.width) * scale),
        bottom: Math.ceil((rect.y + rect.height) * scale)
      };
    }
  };

  // 1. 连续 300 帧调用 setBrowserWindowPositionLocked 移动窗口：绝不调用 setPosition，且宽高零累积增长
  for (let i = 1; i <= 300; i += 1) {
    const ok = electronUtils.setBrowserWindowPositionLocked(
      hostileDpiBrowserWindow,
      100 + i,
      120 + i,
      340,
      280
    );
    assert.equal(ok, true);
  }
  assert.equal(setPositionCallCount, 0, "严禁调用会导致高分屏膨胀的 setPosition");
  const after300Moves = hostileDpiBrowserWindow.getBounds();
  assert.ok(
    Math.abs(after300Moves.width - 340) <= 1,
    `300 帧移动后宽度不允许累积增长，实际: ${after300Moves.width}`
  );
  assert.ok(
    Math.abs(after300Moves.height - 280) <= 1,
    `300 帧移动后高度不允许累积增长，实际: ${after300Moves.height}`
  );

  // 2. 在 resizable: false 锁定状态下调用 setBrowserWindowSizeAuthoritative（模拟右下角缩放手柄与 42px 卷帘折叠）：
  // 应自动检测尺寸未生效 -> 瞬时 setResizable(true) -> 写入目标尺寸 -> 立即恢复 setResizable(false)
  const resizeOk = electronUtils.setBrowserWindowSizeAuthoritative(
    hostileDpiBrowserWindow,
    { x: 400, y: 420, width: 480, height: 360 },
    220,
    160
  );
  assert.equal(resizeOk, true);
  assert.equal(isResizable, false, "缩放完成后必须立即重新锁定 resizable = false");
  assert.deepEqual(resizableTransitions, [true, false]);
  assert.equal(hostileDpiBrowserWindow.getBounds().width, 480);
  assert.equal(hostileDpiBrowserWindow.getBounds().height, 360);

  // 卷帘折叠为 42px 同样可顺畅突破 resizable: false 并在结束后保持锁定（125% DPI 下 42*1.25=52.5px 允许 <=1px 物理量化误差且不累积）
  const collapseOk = electronUtils.setBrowserWindowSizeAuthoritative(
    hostileDpiBrowserWindow,
    { x: 400, y: 420, width: 480, height: 42 },
    220,
    36
  );
  assert.equal(collapseOk, true);
  assert.equal(isResizable, false);
  assert.ok(Math.abs(hostileDpiBrowserWindow.getBounds().height - 42) <= 1);
});

test("透明便签渲染层模板：彻底废除 window.moveTo、具备 2px 拖拽防抖死区、时序保序与被动 resize 免疫", async () => {
  const html = template.buildTransparentStickyHtml(buildSampleHtmlData({ previewMode: false }));
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1]);

  // 静态源码审计：生成的内联脚本中绝不允许再出现任何 window.moveTo(...) 调用语句
  assert.equal(
    /\bwindow\.moveTo\s*\(/.test(scriptMatch[1]),
    false,
    "渲染层内联脚本必须彻底移除会导致高分屏窗口持续扩大的 window.moveTo(...) 调用"
  );

  // Preload 审计：即使外部调用 stickyBridge.setPosition，也必须优先走锁定宽高的 setBounds
  const preloadSrc = preload.buildTransparentPreloadSource();
  assert.ok(preloadSrc.includes("win.setBounds({"));

  // 构建带延迟 dragStart 与恶意 window.moveTo 探针的 DOM 沙箱验证完整拖拽时序
  let windowMoveToCalled = 0;
  let bridgeSetPositionCalled = 0;
  const eventTimeline = [];
  let resolveSlowDragStart = null;

  class MinimalEl {
    constructor(tag = "DIV", cls = "", attrs = {}) {
      this.tagName = tag;
      this.classes = new Set(cls.split(/\s+/).filter(Boolean));
      this.classList = {
        add: (...ns) => ns.forEach((n) => n && this.classes.add(n)),
        remove: (...ns) => ns.forEach((n) => this.classes.delete(n)),
        toggle: (n, f) => {
          const next = typeof f === "boolean" ? f : !this.classes.has(n);
          if (next) this.classes.add(n);
          else this.classes.delete(n);
          return next;
        },
        contains: (n) => this.classes.has(n)
      };
      this.attrs = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      this.dataset = {};
      this.style = { setProperty() {}, getPropertyValue: () => "" };
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.textContent = "";
      this.innerHTML = "";
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    addEventListener(t, fn) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push(fn);
    }
    dispatchEvent(e) {
      e.target = e.target || this;
      e.currentTarget = this;
      e.preventDefault = e.preventDefault || (() => {});
      e.stopPropagation = e.stopPropagation || (() => { e._stop = true; });
      for (const fn of this.listeners.get(e.type) || []) fn(e);
      if (!e._stop && this.parentElement) this.parentElement.dispatchEvent(e);
    }
    setPointerCapture() {}
    releasePointerCapture() {}
    matches(sel) {
      return sel.split(",").map((s) => s.trim()).filter(Boolean).some((part) => {
        if (part.startsWith(".")) return this.classes.has(part.slice(1));
        const attrMatch = part.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        if (attrMatch) {
          return this.getAttribute(attrMatch[1]) === attrMatch[2];
        }
        return this.tagName === part.toUpperCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children) {
          if (ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const root = new MinimalEl("HTML");
  const body = root.appendChild(new MinimalEl("BODY"));
  const card = body.appendChild(new MinimalEl("DIV", "sticky-transparent-root"));
  const header = card.appendChild(new MinimalEl("HEADER", "sticky-transparent-header sticky-transparent-navbar"));
  header.appendChild(new MinimalEl("DIV", "sticky-transparent-nav-drag-region"));
  header.appendChild(new MinimalEl("SPAN", "sticky-transparent-progress-badge"));
  const actions = header.appendChild(new MinimalEl("DIV", "sticky-transparent-nav-actions"));
  for (const act of ["appearance", "pin", "collapse", "preview", "standalone", "close"]) {
    actions.appendChild(new MinimalEl("BUTTON", "sticky-transparent-nav-button", { "data-action": act }));
  }
  const banner = card.appendChild(new MinimalEl("DIV", "sticky-sync-banner"));
  banner.appendChild(new MinimalEl("BUTTON", "", { "data-sync-action": "reload" }));
  banner.appendChild(new MinimalEl("BUTTON", "", { "data-sync-action": "keep" }));
  banner.appendChild(new MinimalEl("BUTTON", "", { "data-sync-action": "diff" }));
  banner.appendChild(new MinimalEl("DIV", "sticky-sync-diff-panel"));
  card.appendChild(new MinimalEl("DIV", "sticky-smart-merge-toast"));
  const stage = card.appendChild(new MinimalEl("DIV", "sticky-content-stage"));
  stage.appendChild(new MinimalEl("TEXTAREA", "sticky-transparent-body"));
  stage.appendChild(new MinimalEl("DIV", "sticky-transparent-preview"));
  const dock = card.appendChild(new MinimalEl("DIV", "sticky-bottom-dock"));
  dock.appendChild(new MinimalEl("DIV", "sticky-bottom-hotzone"));
  dock.appendChild(new MinimalEl("BUTTON", "sticky-quick-add-trigger"));
  dock.appendChild(new MinimalEl("SPAN", "sticky-transparent-status"));
  dock.appendChild(new MinimalEl("DIV", "sticky-quick-add"));
  dock.appendChild(new MinimalEl("INPUT", "sticky-quick-add-input"));
  dock.appendChild(new MinimalEl("BUTTON", "sticky-quick-add-button"));
  body.appendChild(new MinimalEl("DIV", "sticky-resize-grip"));
  const overlay = body.appendChild(new MinimalEl("DIV", "sticky-transparent-appearance-overlay"));
  for (const cls of [
    "sticky-transparent-appearance-close",
    "sticky-transparent-appearance-color",
    "sticky-transparent-color-hex",
    "sticky-transparent-swatch-row",
    "sticky-transparent-background-opacity",
    "sticky-transparent-background-value",
    "sticky-transparent-text-tone",
    "sticky-transparent-text-tone-value",
    "sticky-transparent-font-size",
    "sticky-transparent-font-size-value",
    "sticky-transparent-line-height",
    "sticky-transparent-line-height-value",
    "sticky-transparent-completed-mode",
    "sticky-transparent-pin-select",
    "sticky-transparent-auto-preview-blur",
    "sticky-transparent-use-transparent",
    "sticky-transparent-appearance-undo",
    "sticky-transparent-appearance-reset"
  ]) {
    overlay.appendChild(new MinimalEl("INPUT", cls));
  }
  body.appendChild(new MinimalEl("DIV", "sticky-tooltip-capsule"));

  const winListeners = new Map();
  const docListeners = new Map();
  const mockDoc = {
    documentElement: root,
    body,
    activeElement: body,
    createElement: (t) => new MinimalEl(t),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener(t, fn) {
      if (!docListeners.has(t)) docListeners.set(t, []);
      docListeners.get(t).push(fn);
    }
  };

  const mockWin = {
    document: mockDoc,
    Element: MinimalEl,
    HTMLInputElement: MinimalEl,
    outerWidth: 999, // 故意注入失真的 outerWidth/outerHeight 验证绝不会被写回
    outerHeight: 888,
    innerWidth: 340,
    innerHeight: 280,
    screenX: 100,
    screenY: 100,
    moveTo() {
      windowMoveToCalled += 1;
    },
    stickyBridge: {
      isIsolatedBridge: true,
      on: () => () => {},
      readBounds: () => ({ x: 100, y: 100, width: 340, height: 280 }),
      setPosition() {
        bridgeSetPositionCalled += 1;
        return true;
      },
      setBounds: () => true,
      invoke(channel, payload) {
        eventTimeline.push({ channel, payload });
        if (channel === "sticky-popout-notes:transparent-window-drag-start") {
          return new Promise((resolve) => {
            resolveSlowDragStart = () => {
              eventTimeline.push({ channel: "drag-start-resolved" });
              resolve({ ok: true, engine: "win32-native" });
            };
          });
        }
        return Promise.resolve({ ok: true });
      }
    },
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    dispatchEvent(e) {
      for (const fn of winListeners.get(e.type) || []) fn(e);
    },
    requestAnimationFrame(cb) { cb(); return 1; },
    cancelAnimationFrame() {}
  };

  vm.runInNewContext(scriptMatch[1], {
    window: mockWin,
    document: mockDoc,
    Element: MinimalEl,
    HTMLInputElement: MinimalEl,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: mockWin.requestAnimationFrame,
    cancelAnimationFrame: mockWin.cancelAnimationFrame,
    console,
    Promise,
    Number,
    Math,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Date,
    Error
  });

  // 1. 触发被动 window resize（模拟跨 4K 显示器 WM_DPICHANGED）：绝不能发送 update-bounds 把 999×888 写回
  mockWin.dispatchEvent({ type: "resize" });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(
    eventTimeline.some((e) => e.channel === "sticky-popout-notes:transparent-update-bounds"),
    false,
    "被动 window resize 事件绝不能回写窗口尺寸"
  );

  // 2. 顶栏微颤 (< 2px) 单击或准备双击折叠时：绝不误触发 dragStart
  header.dispatchEvent({ type: "pointerdown", button: 0, pointerId: 7, screenX: 200, screenY: 110 });
  mockWin.dispatchEvent({ type: "pointermove", screenX: 201, screenY: 111 });
  mockWin.dispatchEvent({ type: "pointerup" });
  assert.equal(eventTimeline.length, 0, "小于 2px 的点击微颤不应触发拖拽 IPC");

  // 3. 真实拖动 60 帧：dragStart 只调用 1 次、window.moveTo 与 bridge.setPosition 均 0 次，且 dragStop 严格等待 dragStart 完成后再执行
  header.dispatchEvent({ type: "pointerdown", button: 0, pointerId: 8, screenX: 200, screenY: 110 });
  for (let step = 1; step <= 60; step += 1) {
    mockWin.dispatchEvent({
      type: "pointermove",
      screenX: 200 + step * 5,
      screenY: 110 + step * 3,
      preventDefault() {}
    });
  }
  assert.equal(windowMoveToCalled, 0, "拖动期间严禁调用 window.moveTo");
  assert.equal(bridgeSetPositionCalled, 0, "拖动期间严禁在渲染层逐帧调用 setPosition");
  assert.equal(
    eventTimeline.filter((e) => e.channel === "sticky-popout-notes:transparent-window-drag-start").length,
    1,
    "一次完整拖拽过程只应发起 1 次 drag-start IPC"
  );

  // 在 drag-start 尚未 resolve 时松开鼠标，drag-stop 必须排队等 drag-start resolve 后再发出
  mockWin.dispatchEvent({ type: "pointerup" });
  assert.equal(
    eventTimeline.some((e) => e.channel === "sticky-popout-notes:transparent-window-drag-stop"),
    false,
    "drag-start 未完成前不应抢跑发送 drag-stop"
  );
  resolveSlowDragStart();
  await new Promise((r) => setTimeout(r, 20));

  const channelsInOrder = eventTimeline.map((e) => e.channel);
  assert.deepEqual(channelsInOrder, [
    "sticky-popout-notes:transparent-window-drag-start",
    "drag-start-resolved",
    "sticky-popout-notes:transparent-window-drag-stop"
  ]);
});

test("Win32 原生拖动与边缘吸附协议构造校验 + Windows 真实无焦点透明 HWND 内核级 SWP_NOSIZE 端到端集成测试", async (t) => {
  assert.equal(
    zorder.buildDragStartProtocolCommand({
      hwnd: BigInt(123456),
      enableEdgeSnap: true,
      snapThresholdDip: 14
    }),
    "DRAG_START 123456 1 14"
  );
  assert.equal(
    zorder.buildDragStartProtocolCommand({
      hwnd: BigInt(123456),
      enableEdgeSnap: false
    }),
    "DRAG_START 123456 0 14"
  );
  assert.equal(zorder.buildDragStopProtocolCommand(), "DRAG_STOP");
  assert.equal(zorder.buildSnapProtocolCommand(BigInt(654321), 14), "SNAP 654321 14");

  if (process.platform !== "win32") {
    t.skip("非 Windows 平台跳过真实 Win32 HWND 集成验证");
    return;
  }

  // 在独立后台 PowerShell 进程中创建一个 0 透明度、不抢焦点 (SW_SHOWNOACTIVATE)、不进任务栏的真实 Win32 HWND (物理像素精确为 340×280)
  const dummyWindowScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class DummyTestWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MSG {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr flag);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr CreateWindowExW(
        int exStyle, string className, string windowName, int style,
        int x, int y, int width, int height,
        IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool DestroyWindow(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rc);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromRect([In] ref RECT lprc, uint dwFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("user32.dll")]
    private static extern bool PeekMessageW(out MSG lpMsg, IntPtr hWnd, uint min, uint max, uint remove);

    [DllImport("user32.dll")]
    private static extern bool TranslateMessage([In] ref MSG lpMsg);

    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessageW([In] ref MSG lpMsg);

    public static void PumpMessages() {
        MSG msg;
        while (PeekMessageW(out msg, IntPtr.Zero, 0, 0, 1)) {
            TranslateMessage(ref msg);
            DispatchMessageW(ref msg);
        }
    }

    public static void InitDpi() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
    }

    public static RECT GetPrimaryWorkArea() {
        RECT probe = new RECT();
        probe.Left = 0; probe.Top = 0; probe.Right = 1; probe.Bottom = 1;
        IntPtr mon = MonitorFromRect(ref probe, 2);
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        GetMonitorInfoW(mon, ref mi);
        return mi.rcWork;
    }
}
"@
[DummyTestWin32]::InitDpi()
$wa = [DummyTestWin32]::GetPrimaryWorkArea()
$startX = $wa.Left + 6
$startY = $wa.Top + 5
$hwnd = [DummyTestWin32]::CreateWindowExW(0x080000A0, "Static", "StickyDragTestDummy", -2147483648, $startX, $startY, 340, 280, [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero)
if ($hwnd -eq [IntPtr]::Zero) { throw "CreateWindowExW failed" }
[DummyTestWin32]::PumpMessages()
$rc = New-Object DummyTestWin32+RECT
[void][DummyTestWin32]::GetWindowRect($hwnd, [ref]$rc)
[Console]::Out.WriteLine("HWND " + $hwnd.ToInt64() + " " + $wa.Left + " " + $wa.Top + " " + ($rc.Right - $rc.Left) + " " + ($rc.Bottom - $rc.Top))
[Console]::Out.Flush()

while ($true) {
    $cmd = [Console]::In.ReadLine()
    if ($null -eq $cmd -or $cmd.Trim() -eq "EXIT") { break }
    if ($cmd.Trim() -eq "RESET_POS") {
        [void][DummyTestWin32]::SetWindowPos($hwnd, [IntPtr]::Zero, $startX, $startY, 340, 280, 0x0014)
        [DummyTestWin32]::PumpMessages()
        [Console]::Out.WriteLine("RESET_OK")
        [Console]::Out.Flush()
    }
    if ($cmd.Trim() -eq "RECT") {
        [DummyTestWin32]::PumpMessages()
        Start-Sleep -Milliseconds 20
        [DummyTestWin32]::PumpMessages()
        $r2 = New-Object DummyTestWin32+RECT
        [void][DummyTestWin32]::GetWindowRect($hwnd, [ref]$r2)
        [Console]::Out.WriteLine("RECT " + $r2.Left + " " + $r2.Top + " " + ($r2.Right - $r2.Left) + " " + ($r2.Bottom - $r2.Top))
        [Console]::Out.Flush()
    }
}
[void][DummyTestWin32]::DestroyWindow($hwnd)
`;

  const dummyScriptPath = path.join(
    os.tmpdir(),
    `sticky-drag-test-dummy-${process.pid}-${Date.now()}.ps1`
  );
  fs.writeFileSync(dummyScriptPath, `\uFEFF${dummyWindowScript.trimStart()}`, "utf8");

  const dummyChild = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      dummyScriptPath
    ],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
  );
  dummyChild.stdout.setEncoding("utf8");

  let buf = "";
  const nextLine = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Dummy HWND helper timeout")), 35000);
      const tryPop = () => {
        const idx = buf.indexOf("\n");
        if (idx !== -1) {
          clearTimeout(timer);
          dummyChild.stdout.off("data", onData);
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          resolve(line);
          return true;
        }
        return false;
      };
      const onData = (chunk) => {
        buf += chunk;
        tryPop();
      };
      if (!tryPop()) {
        dummyChild.stdout.on("data", onData);
      }
    });

  const bridge = new zorder.WindowsDesktopZOrderBridge();
  try {
    const initLine = await nextLine();
    assert.ok(initLine.startsWith("HWND "), `Unexpected init line: ${initLine}`);
    const [, hwndStr, workLeftStr, workTopStr, initWStr, initHStr] = initLine.split(" ");
    const hwndBig = BigInt(hwndStr);
    const workLeft = Number(workLeftStr);
    const workTop = Number(workTopStr);
    assert.equal(Number(initWStr), 340);
    assert.equal(Number(initHStr), 280);

    const hwndBuf = Buffer.alloc(8);
    hwndBuf.writeBigUInt64LE(hwndBig, 0);
    const mockWin = {
      getNativeWindowHandle: () => hwndBuf
    };

    // 1. 预热常驻 Win32 引擎并连续启动/停止原生拖拽会话：物理宽高必须严格保持 340×280 (0px 变化)
    assert.equal(await bridge.warmup(), true);
    for (let round = 0; round < 5; round += 1) {
      const dragStarted = await bridge.startNativeWindowDrag(mockWin, {
        enableEdgeSnap: true,
        snapThresholdDip: 14
      });
      assert.equal(dragStarted, true);
      await new Promise((r) => setTimeout(r, 15));
      const dragStopped = await bridge.stopNativeWindowDrag();
      assert.equal(dragStopped, true);
    }

    dummyChild.stdin.write("RECT\n");
    const rectAfterDrag = (await nextLine()).split(" ");
    assert.equal(Number(rectAfterDrag[3]), 340, "Win32 原生拖动后物理宽度必须保持精确 340px");
    assert.equal(Number(rectAfterDrag[4]), 280, "Win32 原生拖动后物理高度必须保持精确 280px");

    // 2. 重置测试窗口到 (workLeft+6, workTop+5)（排除物理鼠标移动干扰），验证内核级物理像素边缘吸附 (SNAP)
    dummyChild.stdin.write("RESET_POS\n");
    assert.equal(await nextLine(), "RESET_OK");

    const snapRes = await bridge.snapWindowToWorkAreaNative(mockWin, 14);
    assert.deepEqual(snapRes, { ok: true, snapped: true });

    dummyChild.stdin.write("RECT\n");
    const rectAfterSnap = (await nextLine()).split(" ");
    assert.equal(Number(rectAfterSnap[1]), workLeft, "X 坐标应精确吸附到显示器工作区左边缘");
    assert.equal(Number(rectAfterSnap[2]), workTop, "Y 坐标应精确吸附到显示器工作区上边缘");
    assert.equal(Number(rectAfterSnap[3]), 340, "边缘吸附后物理宽度必须严格为 340px（零膨胀）");
    assert.equal(Number(rectAfterSnap[4]), 280, "边缘吸附后物理高度必须严格为 280px（零膨胀）");

    // 再次吸附应幂等返回 snapped: false
    const snapAgain = await bridge.snapWindowToWorkAreaNative(mockWin, 14);
    assert.deepEqual(snapAgain, { ok: true, snapped: false });
  } finally {
    bridge.dispose();
    try {
      dummyChild.stdin.write("EXIT\n");
      dummyChild.stdin.end();
    } catch {}
    setTimeout(() => {
      try {
        if (!dummyChild.killed) dummyChild.kill();
      } catch {}
      try {
        if (fs.existsSync(dummyScriptPath)) fs.unlinkSync(dummyScriptPath);
      } catch {}
    }, 200);
  }
});

test("setBrowserWindowSizeAuthoritative：跨混合 DPI 副屏首次 setBounds 偏差时优先二次收敛，绝不误注入 WS_THICKFRAME (setResizable(true))", () => {
  let setBoundsCount = 0;
  let setResizableCalled = 0;
  // 模拟从 175% 主屏跨到 150% 4K 副屏：首次 setBounds 被旧显示器 DPI 放大为 397×327，第二次 setBounds 在新显示器 DPI 下精确收敛为 340×280
  let current = { x: 2800, y: -120, width: 397, height: 327 };

  const crossDpiBrowserWindow = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false },
    setMinimumSize() {},
    setResizable() {
      setResizableCalled += 1;
    },
    getBounds() {
      return { ...current };
    },
    setBounds(rect) {
      setBoundsCount += 1;
      if (setBoundsCount === 1) {
        current = {
          x: rect.x,
          y: rect.y,
          width: Math.round(rect.width * (1.75 / 1.5)),
          height: Math.round(rect.height * (1.75 / 1.5))
        };
      } else {
        current = { ...rect };
      }
    }
  };

  const ok = electronUtils.setBrowserWindowSizeAuthoritative(
    crossDpiBrowserWindow,
    { x: 2800, y: -120, width: 340, height: 280 },
    220,
    160
  );
  assert.equal(ok, true);
  assert.equal(setBoundsCount, 2, "应通过第二次无损 setBounds 完成跨屏 DPI 收敛");
  assert.equal(
    setResizableCalled,
    0,
    "跨屏 DPI 二次 setBounds 已收敛时严禁调用 setResizable(true) 注入 WS_THICKFRAME 边框"
  );
  assert.deepEqual(crossDpiBrowserWindow.getBounds(), {
    x: 2800,
    y: -120,
    width: 340,
    height: 280
  });
});

test("渲染层顶栏 pointerdown 即刻捕获指针（防上边缘快划丢释放）并透传精确逻辑锚点 anchorOffsetX/Y 与 pointerType", async () => {
  const html = template.buildTransparentStickyHtml(
    buildSampleHtmlData({ previewMode: true, initialWidth: 380 })
  );
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1]);

  let pointerCapturedOnDown = false;
  let pointerReleasedCount = 0;
  const dragPayloads = [];

  class ProbeEl {
    constructor(tag = "DIV", cls = "", attrs = {}) {
      this.tagName = tag;
      this.classes = new Set(cls.split(/\s+/).filter(Boolean));
      this.classList = {
        add: (...ns) => ns.forEach((n) => n && this.classes.add(n)),
        remove: (...ns) => ns.forEach((n) => this.classes.delete(n)),
        toggle: (n, f) => {
          const next = typeof f === "boolean" ? f : !this.classes.has(n);
          if (next) this.classes.add(n);
          else this.classes.delete(n);
          return next;
        },
        contains: (n) => this.classes.has(n)
      };
      this.attrs = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      this.dataset = {};
      this.style = { setProperty() {}, getPropertyValue: () => "" };
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.textContent = "";
      this.innerHTML = "";
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    addEventListener(t, fn) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push(fn);
    }
    dispatchEvent(e) {
      e.target = e.target || this;
      e.currentTarget = this;
      e.preventDefault = e.preventDefault || (() => {});
      e.stopPropagation = e.stopPropagation || (() => { e._stop = true; });
      for (const fn of this.listeners.get(e.type) || []) fn(e);
      if (!e._stop && this.parentElement) this.parentElement.dispatchEvent(e);
    }
    setPointerCapture(id) {
      if (id === 42) pointerCapturedOnDown = true;
    }
    releasePointerCapture() {
      pointerReleasedCount += 1;
    }
    matches(sel) {
      return sel.split(",").map((s) => s.trim()).filter(Boolean).some((part) => {
        if (part.startsWith(".")) return this.classes.has(part.slice(1));
        const attrMatch = part.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        if (attrMatch) return this.getAttribute(attrMatch[1]) === attrMatch[2];
        return this.tagName === part.toUpperCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children) {
          if (ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const root = new ProbeEl("HTML");
  const body = root.appendChild(new ProbeEl("BODY"));
  const card = body.appendChild(new ProbeEl("DIV", "sticky-transparent-root"));
  const header = card.appendChild(new ProbeEl("HEADER", "sticky-transparent-header sticky-transparent-navbar"));
  header.appendChild(new ProbeEl("DIV", "sticky-transparent-nav-drag-region"));
  header.appendChild(new ProbeEl("SPAN", "sticky-transparent-progress-badge"));
  const actions = header.appendChild(new ProbeEl("DIV", "sticky-transparent-nav-actions"));
  for (const act of ["appearance", "pin", "collapse", "preview", "standalone", "close"]) {
    actions.appendChild(new ProbeEl("BUTTON", "sticky-transparent-nav-button", { "data-action": act }));
  }
  const banner = card.appendChild(new ProbeEl("DIV", "sticky-sync-banner"));
  banner.appendChild(new ProbeEl("BUTTON", "", { "data-sync-action": "reload" }));
  banner.appendChild(new ProbeEl("BUTTON", "", { "data-sync-action": "keep" }));
  banner.appendChild(new ProbeEl("BUTTON", "", { "data-sync-action": "diff" }));
  banner.appendChild(new ProbeEl("DIV", "sticky-sync-diff-panel"));
  card.appendChild(new ProbeEl("DIV", "sticky-smart-merge-toast"));
  const stage = card.appendChild(new ProbeEl("DIV", "sticky-content-stage"));
  stage.appendChild(new ProbeEl("TEXTAREA", "sticky-transparent-body"));
  stage.appendChild(new ProbeEl("DIV", "sticky-transparent-preview"));
  const dock = card.appendChild(new ProbeEl("DIV", "sticky-bottom-dock"));
  dock.appendChild(new ProbeEl("DIV", "sticky-bottom-hotzone"));
  dock.appendChild(new ProbeEl("BUTTON", "sticky-quick-add-trigger"));
  dock.appendChild(new ProbeEl("SPAN", "sticky-transparent-status"));
  dock.appendChild(new ProbeEl("DIV", "sticky-quick-add"));
  dock.appendChild(new ProbeEl("INPUT", "sticky-quick-add-input"));
  dock.appendChild(new ProbeEl("BUTTON", "sticky-quick-add-button"));
  body.appendChild(new ProbeEl("DIV", "sticky-resize-grip"));
  const overlay = body.appendChild(new ProbeEl("DIV", "sticky-transparent-appearance-overlay"));
  for (const cls of [
    "sticky-transparent-appearance-close",
    "sticky-transparent-appearance-color",
    "sticky-transparent-color-hex",
    "sticky-transparent-swatch-row",
    "sticky-transparent-background-opacity",
    "sticky-transparent-background-value",
    "sticky-transparent-text-tone",
    "sticky-transparent-text-tone-value",
    "sticky-transparent-font-size",
    "sticky-transparent-font-size-value",
    "sticky-transparent-line-height",
    "sticky-transparent-line-height-value",
    "sticky-transparent-completed-mode",
    "sticky-transparent-pin-select",
    "sticky-transparent-auto-preview-blur",
    "sticky-transparent-use-transparent",
    "sticky-transparent-appearance-undo",
    "sticky-transparent-appearance-reset"
  ]) {
    overlay.appendChild(new ProbeEl("INPUT", cls));
  }
  body.appendChild(new ProbeEl("DIV", "sticky-tooltip-capsule"));

  const winListeners = new Map();
  const mockDoc = {
    documentElement: root,
    body,
    activeElement: body,
    createElement: (t) => new ProbeEl(t),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener() {}
  };
  const mockWin = {
    document: mockDoc,
    Element: ProbeEl,
    HTMLInputElement: ProbeEl,
    innerWidth: 380,
    innerHeight: 280,
    screenX: 2800,
    screenY: -120,
    stickyBridge: {
      isIsolatedBridge: true,
      on: () => () => {},
      readBounds: () => null, // 模拟子窗口未开启 @electron/remote 的真实场景
      setBounds: () => true,
      invoke(channel, payload) {
        if (channel.includes("drag-start") || channel.includes("resize")) {
          dragPayloads.push({ channel, payload });
        }
        return Promise.resolve({ ok: true });
      }
    },
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    dispatchEvent(e) {
      for (const fn of winListeners.get(e.type) || []) fn(e);
    },
    requestAnimationFrame(cb) { cb(); return 1; },
    cancelAnimationFrame() {}
  };

  vm.runInNewContext(scriptMatch[1], {
    window: mockWin,
    document: mockDoc,
    Element: ProbeEl,
    HTMLInputElement: ProbeEl,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: mockWin.requestAnimationFrame,
    cancelAnimationFrame: mockWin.cancelAnimationFrame,
    console,
    Promise,
    Number,
    Math,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Date,
    Error
  });

  // 1. pointerdown 当帧必须立即 setPointerCapture，即使未达到 2px 阈值松开也正确释放
  header.dispatchEvent({
    type: "pointerdown",
    button: 0,
    pointerId: 42,
    pointerType: "mouse",
    clientX: 76,
    clientY: 11,
    screenX: 2876,
    screenY: -109
  });
  assert.equal(pointerCapturedOnDown, true, "pointerdown 时必须立即捕获指针以防快速划出无边框上边缘丢失释放事件");
  mockWin.dispatchEvent({ type: "pointerup" });
  assert.equal(pointerReleasedCount, 1);

  // 2. 向上快速划出窗口边缘 (>= 2px)：准确透传 anchorOffsetX=76, anchorOffsetY=11, pointerType="mouse"
  header.dispatchEvent({
    type: "pointerdown",
    button: 0,
    pointerId: 43,
    pointerType: "mouse",
    clientX: 76,
    clientY: 11,
    screenX: 2876,
    screenY: -109
  });
  mockWin.dispatchEvent({
    type: "pointermove",
    clientX: 76,
    clientY: -35,
    screenX: 2876,
    screenY: -155,
    preventDefault() {}
  });
  mockWin.dispatchEvent({ type: "pointerup" });
  await new Promise((r) => setTimeout(r, 15));

  const startCall = dragPayloads.find((p) => p.channel.includes("drag-start"));
  assert.ok(startCall);
  assert.equal(startCall.payload.anchorOffsetX, 76);
  assert.equal(startCall.payload.anchorOffsetY, 11);
  assert.equal(startCall.payload.pointerType, "mouse");
});

test("Win32 扩展逻辑 DIP 尺寸锁定协议 + 真实跨屏 WM_DPICHANGED (ScaleToEnclosingRect) 累积膨胀归零与快速松手防粘滞集成测试", async (t) => {
  assert.equal(
    zorder.buildDragStartProtocolCommand({
      hwnd: BigInt(123456),
      enableEdgeSnap: true,
      snapThresholdDip: 14,
      logicalWidthDip: 340,
      logicalHeightDip: 280,
      anchorOffsetDipX: 72.5,
      anchorOffsetDipY: 12,
      requireMouseButton: true
    }),
    "DRAG_START 123456 1 14 340 280 72.5 12 1"
  );
  assert.equal(
    zorder.buildSnapProtocolCommand(BigInt(654321), 14, 340, 280),
    "SNAP 654321 14 340 280"
  );
  assert.equal(
    zorder.buildSyncSizeProtocolCommand(BigInt(654321), 340, 42),
    "SYNC_SIZE 654321 340 42"
  );

  if (process.platform !== "win32") {
    t.skip("非 Windows 平台跳过真实 Win32 跨屏 DPI 膨胀归零验证");
    return;
  }

  // 创建真实 Per-Monitor DPI v2 隐藏窗口，注入被跨屏 ScaleToEnclosingRect 污染膨胀后的异常尺寸 (+69px)，
  // 验证 SYNC_SIZE、带权威逻辑尺寸的 SNAP 以及 requireMouseButton=true 快速松手防僵尸线程机制
  const dpiHelperScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class DpiLockTestWin32 {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
    [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr flag);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateWindowExW(int ex, string cls, string name, int style, int x, int y, int w, int h, IntPtr p, IntPtr m, IntPtr i, IntPtr lp);
    [DllImport("user32.dll")] public static extern bool DestroyWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rc);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromRect([In] ref RECT lprc, uint dwFlags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);
    [DllImport("user32.dll")] private static extern bool PeekMessageW(out MSG lpMsg, IntPtr hWnd, uint min, uint max, uint remove);
    [DllImport("user32.dll")] private static extern bool TranslateMessage([In] ref MSG lpMsg);
    [DllImport("user32.dll")] private static extern IntPtr DispatchMessageW([In] ref MSG lpMsg);

    public static void InitDpi() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {} }
    public static void Pump() {
        MSG msg;
        while (PeekMessageW(out msg, IntPtr.Zero, 0, 0, 1)) {
            TranslateMessage(ref msg);
            DispatchMessageW(ref msg);
        }
    }
    public static RECT GetPrimaryWorkArea() {
        RECT probe = new RECT(); probe.Right = 1; probe.Bottom = 1;
        IntPtr mon = MonitorFromRect(ref probe, 2);
        MONITORINFO mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        GetMonitorInfoW(mon, ref mi);
        return mi.rcWork;
    }
}
"@
[DpiLockTestWin32]::InitDpi()
$wa = [DpiLockTestWin32]::GetPrimaryWorkArea()
# 故意以跨屏膨胀后的 664×559 异常物理尺寸在距离工作区左/上边缘 8px 处创建窗口
$hwnd = [DpiLockTestWin32]::CreateWindowExW(0x080000A0, "Static", "StickyDpiLockProbe", -2147483648, ($wa.Left + 8), ($wa.Top + 7), 664, 559, [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero)
if ($hwnd -eq [IntPtr]::Zero) { throw "CreateWindowExW failed" }
[DpiLockTestWin32]::Pump()
$dpi = [DpiLockTestWin32]::GetDpiForWindow($hwnd)
[Console]::Out.WriteLine("INIT " + $hwnd.ToInt64() + " " + $dpi + " " + $wa.Left + " " + $wa.Top)
[Console]::Out.Flush()

while ($true) {
    $cmd = [Console]::In.ReadLine()
    if ($null -eq $cmd -or $cmd.Trim() -eq "EXIT") { break }
    if ($cmd.Trim() -eq "RECT") {
        [DpiLockTestWin32]::Pump()
        Start-Sleep -Milliseconds 25
        [DpiLockTestWin32]::Pump()
        $r = New-Object DpiLockTestWin32+RECT
        [void][DpiLockTestWin32]::GetWindowRect($hwnd, [ref]$r)
        [Console]::Out.WriteLine("RECT " + $r.Left + " " + $r.Top + " " + ($r.Right - $r.Left) + " " + ($r.Bottom - $r.Top))
        [Console]::Out.Flush()
    }
}
[void][DpiLockTestWin32]::DestroyWindow($hwnd)
`;

  const scriptPath = path.join(
    os.tmpdir(),
    `sticky-dpi-lock-probe-${process.pid}-${Date.now()}.ps1`
  );
  fs.writeFileSync(scriptPath, `\uFEFF${dpiHelperScript.trimStart()}`, "utf8");

  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", scriptPath],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
  );
  child.stdout.setEncoding("utf8");

  let stdoutBuf = "";
  const readLine = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("DPI probe timeout")), 35000);
      const pop = () => {
        const idx = stdoutBuf.indexOf("\n");
        if (idx !== -1) {
          clearTimeout(timer);
          child.stdout.off("data", onChunk);
          const line = stdoutBuf.slice(0, idx).trim();
          stdoutBuf = stdoutBuf.slice(idx + 1);
          resolve(line);
          return true;
        }
        return false;
      };
      const onChunk = (c) => {
        stdoutBuf += c;
        pop();
      };
      if (!pop()) child.stdout.on("data", onChunk);
    });

  const bridge = new zorder.WindowsDesktopZOrderBridge();
  try {
    assert.equal(bridge.isReadySync(), false);
    assert.equal(await bridge.warmup(), true);
    assert.equal(bridge.isReadySync(), true);

    const [, hwndStr, dpiStr, waLeftStr, waTopStr] = (await readLine()).split(" ");
    const dpi = Number(dpiStr);
    const waLeft = Number(waLeftStr);
    const waTop = Number(waTopStr);
    const expectedPhysW = Math.round(340 * (dpi / 96));
    const expectedPhysH = Math.round(280 * (dpi / 96));
    const expectedCollapsedPhysH = Math.round(42 * (dpi / 96));

    const hwndBuf = Buffer.alloc(8);
    hwndBuf.writeBigUInt64LE(BigInt(hwndStr), 0);
    const mockWin = { getNativeWindowHandle: () => hwndBuf };

    // 1. 带权威逻辑宽高 (340×280 DIP) 的 SNAP：不仅将坐标精确吸附至 (waLeft, waTop)，还同时将膨胀的 664×559 物理尺寸归零回精确物理像素！
    const snapRes = await bridge.snapWindowToWorkAreaNative(mockWin, 14, 340, 280);
    assert.deepEqual(snapRes, { ok: true, snapped: true });

    child.stdin.write("RECT\n");
    const snappedParts = (await readLine()).split(" ");
    assert.equal(Number(snappedParts[1]), waLeft);
    assert.equal(Number(snappedParts[2]), waTop);
    assert.equal(Number(snappedParts[3]), expectedPhysW, "膨胀宽度必须被权威逻辑 DIP 精确纠偏归零");
    assert.equal(Number(snappedParts[4]), expectedPhysH, "膨胀高度必须被权威逻辑 DIP 精确纠偏归零");

    // 2. 卷帘折叠 SYNC_SIZE (340×42 DIP) 内核级物理尺寸同步
    assert.equal(await bridge.syncWindowLogicalSizeNative(mockWin, 340, 42), true);
    child.stdin.write("RECT\n");
    const collapsedParts = (await readLine()).split(" ");
    assert.equal(Number(collapsedParts[3]), expectedPhysW);
    assert.equal(Number(collapsedParts[4]), expectedCollapsedPhysH);

    // 3. 快速松手防粘滞：当 requireMouseButton=true 且未按下鼠标左键时立即安全收敛返回，绝不残留僵尸拖动线程
    const flickRes = await bridge.startNativeWindowDrag(mockWin, {
      enableEdgeSnap: true,
      snapThresholdDip: 14,
      logicalWidthDip: 340,
      logicalHeightDip: 280,
      anchorOffsetDipX: 60,
      anchorOffsetDipY: 12,
      requireMouseButton: true
    });
    assert.equal(flickRes, true);
    child.stdin.write("RECT\n");
    const restoredParts = (await readLine()).split(" ");
    assert.equal(Number(restoredParts[3]), expectedPhysW);
    assert.equal(Number(restoredParts[4]), expectedPhysH);
  } finally {
    bridge.dispose();
    try {
      child.stdin.write("EXIT\n");
      child.stdin.end();
    } catch {}
    setTimeout(() => {
      try { if (!child.killed) child.kill(); } catch {}
      try { if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath); } catch {}
    }, 200);
  }
});

test("高分屏 bridge.readBounds() 持续返回 +2px 舍入污染（342×282）时：50 轮顶栏拖拽与右下角缩放手柄按压/微调严格锚定 340×280 零累积膨胀", async () => {
  const html = template.buildTransparentStickyHtml(
    buildSampleHtmlData({
      previewMode: true,
      initialWidth: 340,
      expandedHeight: 280
    })
  );
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1]);

  class GripProbeEl {
    constructor(tag = "DIV", cls = "", attrs = {}) {
      this.tagName = tag;
      this.classes = new Set(cls.split(/\s+/).filter(Boolean));
      this.classList = {
        add: (...ns) => ns.forEach((n) => n && this.classes.add(n)),
        remove: (...ns) => ns.forEach((n) => this.classes.delete(n)),
        toggle: (n, f) => {
          const next = typeof f === "boolean" ? f : !this.classes.has(n);
          if (next) this.classes.add(n);
          else this.classes.delete(n);
          return next;
        },
        contains: (n) => this.classes.has(n)
      };
      this.attrs = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      this.dataset = {};
      this.style = { setProperty() {}, getPropertyValue: () => "" };
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.textContent = "";
      this.innerHTML = "";
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    addEventListener(t, fn) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push(fn);
    }
    dispatchEvent(e) {
      e.target = e.target || this;
      e.currentTarget = this;
      e.preventDefault = e.preventDefault || (() => {});
      e.stopPropagation = e.stopPropagation || (() => { e._stop = true; });
      for (const fn of this.listeners.get(e.type) || []) fn(e);
      if (!e._stop && this.parentElement) this.parentElement.dispatchEvent(e);
    }
    setPointerCapture() {}
    releasePointerCapture() {}
    matches(sel) {
      return sel.split(",").map((s) => s.trim()).filter(Boolean).some((part) => {
        if (part.startsWith(".")) return this.classes.has(part.slice(1));
        const attrMatch = part.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        if (attrMatch) return this.getAttribute(attrMatch[1]) === attrMatch[2];
        return this.tagName === part.toUpperCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children) {
          if (ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const root = new GripProbeEl("HTML");
  const body = root.appendChild(new GripProbeEl("BODY"));
  const card = body.appendChild(new GripProbeEl("DIV", "sticky-transparent-root"));
  const header = card.appendChild(new GripProbeEl("HEADER", "sticky-transparent-header sticky-transparent-navbar"));
  header.appendChild(new GripProbeEl("DIV", "sticky-transparent-nav-drag-region"));
  header.appendChild(new GripProbeEl("SPAN", "sticky-transparent-progress-badge"));
  const actions = header.appendChild(new GripProbeEl("DIV", "sticky-transparent-nav-actions"));
  for (const act of ["appearance", "pin", "collapse", "preview", "standalone", "close"]) {
    actions.appendChild(new GripProbeEl("BUTTON", "sticky-transparent-nav-button", { "data-action": act }));
  }
  const banner = card.appendChild(new GripProbeEl("DIV", "sticky-sync-banner"));
  banner.appendChild(new GripProbeEl("BUTTON", "", { "data-sync-action": "reload" }));
  banner.appendChild(new GripProbeEl("BUTTON", "", { "data-sync-action": "keep" }));
  banner.appendChild(new GripProbeEl("BUTTON", "", { "data-sync-action": "diff" }));
  banner.appendChild(new GripProbeEl("DIV", "sticky-sync-diff-panel"));
  card.appendChild(new GripProbeEl("DIV", "sticky-smart-merge-toast"));
  const stage = card.appendChild(new GripProbeEl("DIV", "sticky-content-stage"));
  stage.appendChild(new GripProbeEl("TEXTAREA", "sticky-transparent-body"));
  stage.appendChild(new GripProbeEl("DIV", "sticky-transparent-preview"));
  const dock = card.appendChild(new GripProbeEl("DIV", "sticky-bottom-dock"));
  dock.appendChild(new GripProbeEl("DIV", "sticky-bottom-hotzone"));
  dock.appendChild(new GripProbeEl("BUTTON", "sticky-quick-add-trigger"));
  dock.appendChild(new GripProbeEl("SPAN", "sticky-transparent-status"));
  dock.appendChild(new GripProbeEl("DIV", "sticky-quick-add"));
  dock.appendChild(new GripProbeEl("INPUT", "sticky-quick-add-input"));
  dock.appendChild(new GripProbeEl("BUTTON", "sticky-quick-add-button"));
  const resizeGrip = body.appendChild(new GripProbeEl("DIV", "sticky-resize-grip"));
  const overlay = body.appendChild(new GripProbeEl("DIV", "sticky-transparent-appearance-overlay"));
  for (const cls of [
    "sticky-transparent-appearance-close",
    "sticky-transparent-appearance-color",
    "sticky-transparent-color-hex",
    "sticky-transparent-swatch-row",
    "sticky-transparent-background-opacity",
    "sticky-transparent-background-value",
    "sticky-transparent-text-tone",
    "sticky-transparent-text-tone-value",
    "sticky-transparent-font-size",
    "sticky-transparent-font-size-value",
    "sticky-transparent-line-height",
    "sticky-transparent-line-height-value",
    "sticky-transparent-completed-mode",
    "sticky-transparent-pin-select",
    "sticky-transparent-auto-preview-blur",
    "sticky-transparent-use-transparent",
    "sticky-transparent-appearance-undo",
    "sticky-transparent-appearance-reset"
  ]) {
    overlay.appendChild(new GripProbeEl("INPUT", cls));
  }
  body.appendChild(new GripProbeEl("DIV", "sticky-tooltip-capsule"));

  const hostCtrl = new StickyWindowGeometryController({
    x: 2829,
    y: -177,
    width: 340,
    expandedHeight: 280,
    collapsed: false
  });

  let readBoundsCalls = 0;
  const resizePayloads = [];
  let dragStartCalls = 0;
  let dragStopCalls = 0;

  const winListeners = new Map();
  const mockDoc = {
    documentElement: root,
    body,
    activeElement: body,
    createElement: (t) => new GripProbeEl(t),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener() {}
  };

  const mockWin = {
    document: mockDoc,
    Element: GripProbeEl,
    HTMLInputElement: GripProbeEl,
    outerWidth: 342,
    outerHeight: 282,
    innerWidth: 342,
    innerHeight: 282,
    screenX: 2829,
    screenY: -177,
    stickyBridge: {
      isIsolatedBridge: true,
      on: () => () => {},
      // 模拟 175%/150% 分数缩放屏下 win.getBounds() 像素反算始终返回 +2px 舍入污染（初始即 342×282）
      readBounds() {
        readBoundsCalls += 1;
        const snap = hostCtrl.getSnapshot();
        return {
          x: snap.x,
          y: snap.y,
          width: snap.width + 2,
          height: snap.height + 2
        };
      },
      setBounds: () => true,
      invoke(channel, payload) {
        if (channel === "sticky-popout-notes:transparent-window-drag-start") {
          dragStartCalls += 1;
          hostCtrl.beginDrag();
          return Promise.resolve({ ok: true, engine: "win32-native" });
        }
        if (channel === "sticky-popout-notes:transparent-window-drag-stop") {
          dragStopCalls += 1;
          hostCtrl.endDrag();
          hostCtrl.resolveMoveBounds({
            x: hostCtrl.getSnapshot().x + 8,
            y: hostCtrl.getSnapshot().y + 4,
            width: hostCtrl.getLockedWidth() + 2,
            height: hostCtrl.getAuthoritativeHeight() + 2
          });
          return Promise.resolve({ ok: true });
        }
        if (channel === "sticky-popout-notes:transparent-resize") {
          resizePayloads.push(payload);
          const next = hostCtrl.applyExplicitResize(payload.width, payload.height);
          return Promise.resolve({ ok: true, bounds: next });
        }
        if (channel === "sticky-popout-notes:transparent-update-bounds") {
          const next = hostCtrl.resolveMoveBounds(payload.bounds);
          return Promise.resolve({ ok: true, bounds: next });
        }
        return Promise.resolve({ ok: true });
      }
    },
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    dispatchEvent(e) {
      for (const fn of winListeners.get(e.type) || []) fn(e);
    },
    requestAnimationFrame(cb) { cb(); return 1; },
    cancelAnimationFrame() {}
  };

  vm.runInNewContext(scriptMatch[1], {
    window: mockWin,
    document: mockDoc,
    Element: GripProbeEl,
    HTMLInputElement: GripProbeEl,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: mockWin.requestAnimationFrame,
    cancelAnimationFrame: mockWin.cancelAnimationFrame,
    console,
    Promise,
    Number,
    Math,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Date,
    Error
  });

  // 连续 50 轮：顶栏拖拽 + 按下右下角缩放手柄（含 0 位移微颤与松手）
  for (let round = 1; round <= 50; round += 1) {
    // 1) 顶栏拖拽移动
    header.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 100 + round,
      pointerType: "mouse",
      clientX: 80,
      clientY: 12,
      screenX: 2909,
      screenY: -165
    });
    mockWin.dispatchEvent({
      type: "pointermove",
      clientX: 95,
      clientY: 20,
      screenX: 2924,
      screenY: -157,
      preventDefault() {}
    });
    mockWin.dispatchEvent({ type: "pointerup" });
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(hostCtrl.getLockedWidth(), 340, `第 ${round} 轮顶栏拖拽后权威宽度必须保持 340`);
    assert.equal(hostCtrl.getAuthoritativeHeight(), 280, `第 ${round} 轮顶栏拖拽后权威高度必须保持 280`);

    // 2) 按下右下角缩放手柄（此时 bridge.readBounds() 返回 342×282），零位移松手
    resizeGrip.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 500 + round,
      clientX: 334,
      clientY: 274,
      screenX: 3163,
      screenY: 97
    });
    mockWin.dispatchEvent({
      type: "pointermove",
      clientX: 334,
      clientY: 274,
      screenX: 3163,
      screenY: 97,
      preventDefault() {}
    });
    mockWin.dispatchEvent({ type: "pointerup" });
    await Promise.resolve();

    const latestResize = resizePayloads[resizePayloads.length - 1];
    assert.ok(latestResize, `第 ${round} 轮缩放手柄松手应提交权威尺寸`);
    assert.equal(latestResize.width, 340, `第 ${round} 轮按下缩放手柄绝不能被 342 舍入值跳变污染`);
    assert.equal(latestResize.height, 280, `第 ${round} 轮按下缩放手柄绝不能被 282 舍入值跳变污染`);
    assert.equal(hostCtrl.getLockedWidth(), 340);
    assert.equal(hostCtrl.getAuthoritativeHeight(), 280);
  }

  assert.equal(dragStartCalls, 50);
  assert.equal(dragStopCalls, 50);
  assert.ok(readBoundsCalls >= 50, "应确实经历了 50 轮以上的受污染 bridge.readBounds() 读取");

  // 主动拉伸 (+20, +15) 再缩回 (-20, -15)：即便 bridge.readBounds() 仍返回 +2px，基准依旧严格为 340×280 -> 360×295 -> 340×280
  resizeGrip.dispatchEvent({
    type: "pointerdown",
    button: 0,
    pointerId: 901,
    clientX: 330,
    clientY: 270,
    screenX: 3159,
    screenY: 93
  });
  mockWin.dispatchEvent({
    type: "pointermove",
    clientX: 350,
    clientY: 285,
    screenX: 3179,
    screenY: 108,
    preventDefault() {}
  });
  mockWin.dispatchEvent({ type: "pointerup" });
  await Promise.resolve();
  assert.equal(hostCtrl.getLockedWidth(), 360, "主动拉伸 +20px 必须精确落在 360 而非 362");
  assert.equal(hostCtrl.getAuthoritativeHeight(), 295, "主动拉伸 +15px 必须精确落在 295 而非 297");

  resizeGrip.dispatchEvent({
    type: "pointerdown",
    button: 0,
    pointerId: 902,
    clientX: 350,
    clientY: 285,
    screenX: 3179,
    screenY: 108
  });
  mockWin.dispatchEvent({
    type: "pointermove",
    clientX: 330,
    clientY: 270,
    screenX: 3159,
    screenY: 93,
    preventDefault() {}
  });
  mockWin.dispatchEvent({ type: "pointerup" });
  await Promise.resolve();
  assert.equal(hostCtrl.getLockedWidth(), 340, "反向缩回 -20px 必须精确回到 340");
  assert.equal(hostCtrl.getAuthoritativeHeight(), 280, "反向缩回 -15px 必须精确回到 280");
});

test("跨多显示器混合 DPI（100% / 200% 副屏 <-> 175% 笔记本主屏）200 轮往返拖拽：彻底根除 WM_DPICHANGED 二次乘算与 resizable:false 锁死膨胀", () => {
  // 复刻真实三屏拓扑：主屏 175% (x < 2560)，副屏 A 200% (x >= 2560, y < 1440)，副屏 B 100% (x >= 2560, y >= 1440)
  const scaleForDipPos = (x, y) => {
    if (x < 2560) return 1.75;
    if (y >= 1440) return 1.0;
    return 2.0;
  };

  let curMonitorScale = 1.75;
  let curBounds = { x: 300, y: 200, width: 340, height: 280 };
  let isResizable = false;

  const mixedMultiMonitorWin = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false },
    setMinimumSize() {},
    setResizable(flag) {
      isResizable = Boolean(flag);
    },
    getBounds() {
      return { ...curBounds };
    },
    setBounds(rect) {
      const nextScale = scaleForDipPos(rect.x, rect.y);
      const crossedMonitor = nextScale !== curMonitorScale;
      const oldScale = curMonitorScale;
      curMonitorScale = nextScale;

      if (crossedMonitor) {
        // 复刻 Windows Per-Monitor DPI v2 单次跨屏 SetWindowPos(x,y,cx,cy) 双重乘算缺陷：
        // 1) 从 100% (1.0) 拖回 175% (1.75) 主屏时，首次 setBounds 被 WM_DPICHANGED 乘算放大 1.75 倍 (340->595)
        // 2) 从 200% (2.0) 拖回 175% (1.75) 主屏且 resizable:false 时，物理像素未能缩小导致逻辑尺寸膨胀 2.0/1.75 倍 (340->389)
        const factor =
          nextScale > oldScale
            ? nextScale / oldScale
            : !isResizable
              ? oldScale / nextScale
              : 1.0;
        curBounds = {
          x: rect.x,
          y: rect.y,
          width: Math.round(rect.width * factor),
          height: Math.round(rect.height * factor)
        };
        return;
      }

      // 同屏内若 resizable: false 仍拒绝缩小（模拟最严苛的受限窗口），仅在 setResizable(true) 解锁时允许改尺寸
      if (!isResizable && (rect.width < curBounds.width || rect.height < curBounds.height)) {
        curBounds = {
          x: rect.x,
          y: rect.y,
          width: curBounds.width,
          height: curBounds.height
        };
        return;
      }

      curBounds = { ...rect };
    }
  };

  const waypoints = [
    { x: 2900, y: 180, label: "拖入 200% 4K 副屏" },
    { x: 420, y: 240, label: "从 200% 副屏拖回 175% 笔记本主屏" },
    { x: 3900, y: 1620, label: "拖入 100% 1080p 副屏" },
    { x: 260, y: 190, label: "从 100% 副屏拖回 175% 笔记本主屏" }
  ];

  for (let round = 1; round <= 50; round += 1) {
    for (const wp of waypoints) {
      const ok = electronUtils.setBrowserWindowPositionLocked(
        mixedMultiMonitorWin,
        wp.x,
        wp.y,
        340,
        280
      );
      assert.equal(ok, true);
      const after = mixedMultiMonitorWin.getBounds();
      assert.equal(
        after.width,
        340,
        `第 ${round} 轮 [${wp.label}] 后宽度绝不能膨胀，实际: ${after.width}`
      );
      assert.equal(
        after.height,
        280,
        `第 ${round} 轮 [${wp.label}] 后高度绝不能膨胀，实际: ${after.height}`
      );
      assert.equal(isResizable, false, "收敛后必须保持 resizable: false 锁定");
    }
  }
});

test("Windows 真实多显示器 Per-Monitor DPI v2 二阶段 SWP_NOSIZE + SWP_NOMOVE 跨屏往返零膨胀端到端验证", async (t) => {
  assert.equal(
    zorder.buildMoveLockedProtocolCommand(BigInt(98765), 350, 260, 340, 280),
    "MOVE_LOCKED 98765 350 260 340 280"
  );

  if (process.platform !== "win32") {
    t.skip("非 Windows 平台跳过真实多屏 Per-Monitor DPI v2 验证");
    return;
  }

  // 在独立 STA 进程创建 0 透明度、不激活焦点 (ShowActivated=$false, Opacity=0) 的真实 Per-Monitor DPI v2 WPF 透明窗，
  // 枚举宿主机真实物理显示器并执行跨屏往返移动，严守 R7 零焦点抢占规范
  const multiMonOwnerScript = `
$ErrorActionPreference = 'Stop'
[System.AppContext]::SetSwitch('Switch.System.Windows.DoNotScaleForDpiChanges', $false)
[System.AppContext]::SetSwitch('Switch.System.Windows.DoNotUsePresentationDpiCapabilityTier2OrGreater', $false)
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public static class MultiMonProbeHelper {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }
    public delegate bool MonEnumProc(IntPtr hMon, IntPtr hdc, ref RECT rc, IntPtr data);

    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr flag);
    [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonEnumProc fn, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfoW(IntPtr hMon, ref MONITORINFO mi);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rc);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);

    private static readonly Queue<string> CmdQueue = new Queue<string>();
    public static bool EofReached = false;

    public static void StartStdinThread() {
        Thread th = new Thread(delegate() {
            while (true) {
                string line = Console.In.ReadLine();
                if (line == null) {
                    lock (CmdQueue) { EofReached = true; }
                    break;
                }
                lock (CmdQueue) { CmdQueue.Enqueue(line.Trim()); }
                if (line.Trim() == "EXIT") break;
            }
        });
        th.IsBackground = true;
        th.Start();
    }

    public static string TryDequeueCommand() {
        lock (CmdQueue) {
            if (CmdQueue.Count > 0) return CmdQueue.Dequeue();
            return EofReached ? "EXIT" : null;
        }
    }

    public static string ListMonitorTargets() {
        var parts = new List<string>();
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr hMon, IntPtr hdc, ref RECT rc, IntPtr d) {
            MONITORINFO mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (GetMonitorInfoW(hMon, ref mi)) {
                int tx = mi.rcWork.Left + 80;
                int ty = mi.rcWork.Top + 80;
                bool isPrimary = (mi.dwFlags & 1) != 0;
                parts.Add((isPrimary ? "P:" : "S:") + tx + "," + ty);
            }
            return true;
        }, IntPtr.Zero);
        return string.Join(";", parts.ToArray());
    }
}
"@
[void][MultiMonProbeHelper]::SetProcessDpiAwarenessContext([IntPtr](-4))
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
$w = New-Object System.Windows.Window
$w.WindowStyle = 'None'
$w.AllowsTransparency = $true
$w.Background = [System.Windows.Media.Brushes]::Transparent
$w.ShowInTaskbar = $false
$w.ShowActivated = $false
$w.Opacity = 0.0
$w.Width = 340
$w.Height = 280
$w.Left = 160
$w.Top = 160
$w.Show()
$hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($w)).Handle
$mons = [MultiMonProbeHelper]::ListMonitorTargets()
[MultiMonProbeHelper]::StartStdinThread()
[Console]::Out.WriteLine("READY_HWND " + $hwnd.ToInt64() + " " + $mons)
[Console]::Out.Flush()

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(10)
$timer.Add_Tick({
    $cmd = [MultiMonProbeHelper]::TryDequeueCommand()
    while ($null -ne $cmd) {
        if ($cmd -eq "INSPECT") {
            $rc = New-Object MultiMonProbeHelper+RECT
            [void][MultiMonProbeHelper]::GetWindowRect($hwnd, [ref]$rc)
            $dpi = [MultiMonProbeHelper]::GetDpiForWindow($hwnd)
            [Console]::Out.WriteLine(("INSPECT {0:F2} {1:F2} {2} {3} {4}" -f $w.Width, $w.Height, ($rc.Right - $rc.Left), ($rc.Bottom - $rc.Top), $dpi))
            [Console]::Out.Flush()
        } elseif ($cmd -eq "EXIT") {
            $timer.Stop()
            $w.Close()
            return
        }
        $cmd = [MultiMonProbeHelper]::TryDequeueCommand()
    }
})
$timer.Start()
$app = New-Object System.Windows.Application
[void]$app.Run($w)
`;

  const ownerPath = path.join(
    os.tmpdir(),
    `sticky-multimon-owner-${process.pid}-${Date.now()}.ps1`
  );
  fs.writeFileSync(ownerPath, `\uFEFF${multiMonOwnerScript.trimStart()}`, "utf8");

  const ownerChild = spawn(
    "powershell.exe",
    ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", ownerPath],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
  );
  ownerChild.stdout.setEncoding("utf8");

  let outBuf = "";
  const nextOwnerLine = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Multi-monitor probe timeout")), 35000);
      const pop = () => {
        const idx = outBuf.indexOf("\n");
        if (idx !== -1) {
          clearTimeout(timer);
          ownerChild.stdout.off("data", onData);
          const line = outBuf.slice(0, idx).trim();
          outBuf = outBuf.slice(idx + 1);
          resolve(line);
          return true;
        }
        return false;
      };
      const onData = (c) => {
        outBuf += c;
        pop();
      };
      if (!pop()) ownerChild.stdout.on("data", onData);
    });

  const bridge = new zorder.WindowsDesktopZOrderBridge();
  try {
    const [, warmupOk, readyLine] = await Promise.all([
      Promise.resolve(),
      bridge.warmup(),
      nextOwnerLine()
    ]);
    assert.equal(warmupOk, true);
    assert.ok(readyLine.startsWith("READY_HWND "), `Unexpected owner init: ${readyLine}`);

    const [, hwndRaw, monitorsRaw] = readyLine.split(" ");
    const hwndBig = BigInt(hwndRaw);
    const parsedTargets = monitorsRaw
      .split(";")
      .filter(Boolean)
      .map((entry) => {
        const isPrimary = entry.startsWith("P:");
        const [xStr, yStr] = entry.slice(2).split(",");
        return { isPrimary, x: Number(xStr), y: Number(yStr) };
      });
    assert.ok(parsedTargets.length >= 1);

    const primaryTarget = parsedTargets.find((m) => m.isPrimary) || parsedTargets[0];
    const secondaryTargets = parsedTargets.filter((m) => !m.isPrimary);
    const hopSequence =
      secondaryTargets.length > 0
        ? [...secondaryTargets, primaryTarget]
        : [
            { isPrimary: true, x: primaryTarget.x + 120, y: primaryTarget.y + 90 },
            primaryTarget
          ];

    let getHandleCalls = 0;
    const hwndBuf = Buffer.alloc(8);
    hwndBuf.writeBigUInt64LE(hwndBig, 0);
    const mockBrowserWin = {
      getNativeWindowHandle() {
        getHandleCalls += 1;
        return hwndBuf;
      }
    };

    // 连续 8 轮在所有副屏（如 200% 4K / 100% 1080p）与笔记本主屏（175%）之间跨屏移动并收敛
    for (let round = 1; round <= 8; round += 1) {
      for (const hop of hopSequence) {
        const moved = await bridge.moveWindowLockedNative(
          mockBrowserWin,
          hop.x,
          hop.y,
          340,
          280
        );
        assert.equal(moved, true);
        await new Promise((r) => setTimeout(r, 18));

        ownerChild.stdin.write("INSPECT\n");
        const inspectParts = (await nextOwnerLine()).split(" ");
        const dipW = Number(inspectParts[1]);
        const dipH = Number(inspectParts[2]);
        const physW = Number(inspectParts[3]);
        const physH = Number(inspectParts[4]);
        const dpi = Number(inspectParts[5]);
        const expectedPhysW = Math.round(340 * (dpi / 96));
        const expectedPhysH = Math.round(280 * (dpi / 96));

        assert.ok(
          Math.abs(dipW - 340) <= 1,
          `第 ${round} 轮跨屏到 (${hop.x},${hop.y}) DPI=${dpi} 后逻辑宽度绝不能膨胀，实际: ${dipW}`
        );
        assert.ok(
          Math.abs(dipH - 280) <= 1,
          `第 ${round} 轮跨屏到 (${hop.x},${hop.y}) DPI=${dpi} 后逻辑高度绝不能膨胀，实际: ${dipH}`
        );
        assert.equal(physW, expectedPhysW, `DPI=${dpi} 下物理宽度应精确等于 ${expectedPhysW}px`);
        assert.equal(physH, expectedPhysH, `DPI=${dpi} 下物理高度应精确等于 ${expectedPhysH}px`);
      }
    }

    assert.equal(
      getHandleCalls,
      1,
      "WeakMap HWND 缓存应确保整个窗口生命周期仅调用 1 次 getNativeWindowHandle 跨进程查询"
    );
  } finally {
    bridge.dispose();
    try {
      ownerChild.stdin.write("EXIT\n");
      ownerChild.stdin.end();
    } catch {}
    setTimeout(() => {
      try { if (!ownerChild.killed) ownerChild.kill(); } catch {}
      try { if (fs.existsSync(ownerPath)) fs.unlinkSync(ownerPath); } catch {}
    }, 200);
  }
});

test("性能优化实测基准：StickyStateMemoryCache O(1) 纳秒级索引、零 YAML 往返外观合成与 updatedAt 时间戳单调递增校验", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-perf-bench-"));
  const statePath = path.join(tmpDir, "sticky-state.json");

  try {
    // 构造包含 60 张已标记便签的真实规模状态库
    const cache = new stateStore.StickyStateMemoryCache(400);
    cache.setFilePath(statePath);
    for (let i = 0; i < 60; i += 1) {
      cache.upsert(`Sticky Notes/便签-${i}.md`, {
        sticky: true,
        color: "#FFF3A3",
        backgroundOpacity: 90,
        textTone: 100,
        pinMode: "top",
        width: 340,
        height: 280,
        expandedHeight: 280,
        x: 200 + i * 4,
        y: 150 + i * 3
      });
    }

    // 1. 校验连续更新时 updatedAt 必须严格实时刷新，绝不冻结在首次写入时间戳
    const firstWrite = cache.upsert("灵感便签.md", {
      sticky: true,
      width: 340,
      height: 280
    });
    await new Promise((r) => setTimeout(r, 12));
    const secondWrite = cache.upsert("灵感便签.md", {
      ...firstWrite,
      x: 512,
      y: 222
    });
    assert.ok(
      secondWrite.updatedAt > firstWrite.updatedAt,
      `二次更新 updatedAt (${secondWrite.updatedAt}) 必须严格大于首次 (${firstWrite.updatedAt})`
    );

    // 2. 校验大小写不敏感查找、重命名、删除与外部修改 markDirty 立即生效
    assert.equal(cache.peekEntry("sticky notes/便签-15.md")?.width, 340);
    assert.equal(cache.rename("Sticky Notes/便签-59.md", "Sticky Notes/已重命名.md"), true);
    assert.equal(cache.peekEntry("Sticky Notes/便签-59.md"), null);
    assert.equal(cache.peekEntry("sticky notes/已重命名.md")?.sticky, true);

    stateStore.upsertStickyNoteState(statePath, "外部伴侣写入.md", {
      sticky: true,
      color: "#DFF5CF"
    });
    cache.markDirty();
    assert.equal(cache.peekEntry("外部伴侣写入.md")?.color, "#DFF5CF");

    // 3. 真实基准对比：旧路径（每次同步读盘 + JSON.parse + 线性正则查找未命中笔记）vs 新路径（内存 O(1) 哈希索引查找）
    const legacyIters = 120;
    const tLegacy0 = process.hrtime.bigint();
    for (let i = 0; i < legacyIters; i += 1) {
      const diskStore = stateStore.readStickyStateFile(statePath);
      const miss = stateStore.getStickyNoteStateEntry(diskStore, "普通笔记/日常记录.md");
      assert.equal(miss, null);
    }
    const legacyNsPerOp = Number(process.hrtime.bigint() - tLegacy0) / legacyIters;

    const fastIters = 200000;
    const tFast0 = process.hrtime.bigint();
    let hitSum = 0;
    for (let i = 0; i < fastIters; i += 1) {
      const miss = cache.peekEntry("普通笔记/日常记录.md");
      const hit = cache.peekEntry("灵感便签.md");
      if (!miss && hit?.sticky) hitSum += 1;
    }
    const fastNsPerLookup = Number(process.hrtime.bigint() - tFast0) / (fastIters * 2);
    assert.equal(hitSum, fastIters);
    assert.ok(
      legacyNsPerOp / Math.max(1, fastNsPerLookup) > 500,
      `O(1) 内存缓存应远快于同步读盘解析 (legacy=${legacyNsPerOp.toFixed(0)}ns, fast=${fastNsPerLookup.toFixed(1)}ns)`
    );

    // 4. 校验零 YAML 往返外观与几何直接合成结果与传统 YAML 合成解析 100% 一致
    const sampleEntry = cache.getEntry("Sticky Notes/便签-10.md");
    const directAppearance = stateStore.resolveAppearanceFromStateAndFrontmatter(
      sampleEntry,
      ""
    );
    const yamlAppearance = fm.getStickyNoteAppearance(
      stateStore.synthesizeFrontmatterFromStateEntry(sampleEntry, "")
    );
    assert.deepEqual(directAppearance, yamlAppearance);

    const directGeo = stateStore.resolveGeometryFromStateAndFrontmatter(
      sampleEntry,
      ""
    );
    const yamlGeo = fm.getStickyWindowGeometry(
      stateStore.synthesizeFrontmatterFromStateEntry(sampleEntry, "")
    );
    assert.deepEqual(directGeo, yamlGeo);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("零跟手延迟架构验证 1：TransparentStickyWindowController 拖拽与高频缩放期间 move/resize 事件 0 次 @electron/remote sendSync 阻塞", async () => {
  const { buildSync } = await import("esbuild");
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-mgr-test-"));
  try {
    const obsStub = path.join(stubDir, "obsidian-stub.mjs");
    fs.writeFileSync(
      obsStub,
      "export class Notice { constructor() {} }\nexport class TFile {}\n",
      "utf8"
    );
    const outBundle = path.join(stubDir, "transparent-manager.bundle.mjs");
    buildSync({
      entryPoints: [path.resolve("src/transparent-manager.ts")],
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node20",
      alias: { obsidian: obsStub },
      outfile: outBundle
    });
    const { pathToFileURL } = await import("node:url");
    const mgrMod = await import(`${pathToFileURL(outBundle).href}?t=${Date.now()}`);

    const prevWindow = globalThis.window;
    globalThis.window = globalThis.window || {};

    let isDestroyedSyncCalls = 0;
    let webContentsDestroyedSyncCalls = 0;
    let getBoundsSyncCalls = 0;
    let nativeHandleCalls = 0;
    const listeners = new Map();
    const onceListeners = new Map();

    const hwndBuf = Buffer.alloc(8);
    hwndBuf.writeBigUInt64LE(BigInt(778899), 0);

    const mockRemoteBrowserWindow = {
      id: 42,
      isDestroyed() {
        isDestroyedSyncCalls += 1;
        return false;
      },
      webContents: {
        isDestroyed() {
          webContentsDestroyedSyncCalls += 1;
          return false;
        }
      },
      getNativeWindowHandle() {
        nativeHandleCalls += 1;
        return hwndBuf;
      },
      getBounds() {
        getBoundsSyncCalls += 1;
        return { x: 420, y: 260, width: 340, height: 280 };
      },
      setResizable() {},
      setMaximizable() {},
      setFullscreenable() {},
      setTitle() {},
      on(evt, fn) {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      once(evt, fn) {
        if (!onceListeners.has(evt)) onceListeners.set(evt, []);
        onceListeners.get(evt).push(fn);
      }
    };

    const emitWinEvent = (evt) => {
      for (const fn of listeners.get(evt) || []) fn({});
    };
    const emitWinOnce = (evt) => {
      const fns = onceListeners.get(evt) || [];
      onceListeners.delete(evt);
      for (const fn of fns) fn({});
    };

    let activeDragKey = null;
    let cancelledOnCloseKey = null;
    const persistedBounds = [];
    const bridge = new zorder.WindowsDesktopZOrderBridge();

    const mockPlugin = {
      settings: { enableEdgeSnap: false },
      zOrderBridge: bridge,
      getStickyStateEntryForFile: () => ({
        sticky: true,
        width: 340,
        height: 280,
        expandedHeight: 280,
        collapsed: false,
        pinMode: "floating",
        x: 300,
        y: 200
      }),
      hasActiveDragSession: (k) => activeDragKey !== null && activeDragKey === k,
      cancelDragSessionOnWindowClosed: (k) => {
        cancelledOnCloseKey = k;
      },
      persistWindowBounds: async (_file, bounds) => {
        persistedBounds.push(bounds);
      },
      handleStickyWindowClosed() {}
    };

    const mockFile = { path: "Sticky Notes/smooth-drag.md", extension: "md" };
    const identity = {
      key: "c:/sample-vault/sticky notes/smooth-drag.md",
      absoluteFilePath: "c:/sample-vault/sticky notes/smooth-drag.md",
      title: "sticky-popout-transparent::c:/sample-vault/sticky notes/smooth-drag.md"
    };

    const ctrl = mgrMod.TransparentStickyWindowController.fromExisting(
      mockPlugin,
      mockFile,
      mockRemoteBrowserWindow,
      identity,
      () => {}
    );

    const mgr = new mgrMod.TransparentStickyWindowManager(mockPlugin);
    mgr.windows.set(identity.key, ctrl);

    // 初始化完成后重置同步 IPC 计数器，开始测量热路径
    isDestroyedSyncCalls = 0;
    webContentsDestroyedSyncCalls = 0;
    getBoundsSyncCalls = 0;

    // 1) peekControllerByKey 与缓存 getNativeHwnd 必须 100% 零 sendSync
    const peeked = mgr.peekControllerByKey(identity.key);
    assert.equal(peeked, ctrl);
    assert.equal(
      ctrl.getNativeHwnd(),
      process.platform === "win32" ? BigInt(778899) : null
    );
    assert.equal(isDestroyedSyncCalls, 0, "peekControllerByKey 严禁调用 isDestroyed sendSync");
    assert.equal(webContentsDestroyedSyncCalls, 0);
    assert.equal(nativeHandleCalls, process.platform === "win32" ? 1 : 0);

    // 2) 拖拽期间连续触发 500 次高频 move + resize 事件：必须 0 次 isDestroyed / 0 次 getBounds 同步 IPC
    ctrl.setUserDragging(true);
    activeDragKey = identity.key;
    for (let i = 0; i < 500; i += 1) {
      emitWinEvent("move");
      emitWinEvent("resize");
    }
    assert.equal(isDestroyedSyncCalls, 0, "拖拽 500 帧 move/resize 期间必须 0 次 isDestroyed sendSync");
    assert.equal(webContentsDestroyedSyncCalls, 0, "拖拽期间必须 0 次 webContents.isDestroyed sendSync");
    assert.equal(getBoundsSyncCalls, 0, "拖拽期间必须 0 次 getBounds sendSync");

    ctrl.setUserDragging(false);
    activeDragKey = null;

    // 3) 右下角缩放手柄高频拉伸 300 帧期间触发 resize 事件：同样必须 0 次 sendSync
    ctrl.setUserResizing(true);
    for (let i = 0; i < 300; i += 1) {
      emitWinEvent("resize");
    }
    assert.equal(isDestroyedSyncCalls, 0, "缩放中间帧期间必须 0 次 isDestroyed sendSync");
    assert.equal(getBoundsSyncCalls, 0, "缩放中间帧期间必须 0 次 getBounds sendSync");
    ctrl.setUserResizing(false);

    // 4) 窗口关闭时自动通知清理拖拽会话且标记 isClosedFast = true
    emitWinOnce("closed");
    assert.equal(ctrl.isClosedFast(), true);
    assert.equal(cancelledOnCloseKey, identity.key);
    assert.equal(mgr.peekControllerByKey(identity.key), null);

    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  } finally {
    fs.rmSync(stubDir, { recursive: true, force: true });
  }
});

test("零跟手延迟架构验证 2：pointerrawupdate 绕过 16.7ms VSync 帧延迟、non-cancelable 安全防报错、高频缩放合并流控与快速拖拽 mouseleave 悬停锁定", async () => {
  const html = template.buildTransparentStickyHtml(
    buildSampleHtmlData({
      previewMode: true,
      initialWidth: 340,
      expandedHeight: 280
    })
  );
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1]);

  // 静态验证 CSS 拖拽态悬停锁定与 backdrop-filter 冻结规则已就位
  assert.ok(html.includes("body.is-dragging .sticky-transparent-root"));
  assert.ok(html.includes("backdrop-filter: none !important"));

  class RawTrackEl {
    constructor(tag = "DIV", cls = "", attrs = {}) {
      this.tagName = tag;
      this.classes = new Set(cls.split(/\s+/).filter(Boolean));
      this.classList = {
        add: (...ns) => ns.forEach((n) => n && this.classes.add(n)),
        remove: (...ns) => ns.forEach((n) => this.classes.delete(n)),
        toggle: (n, f) => {
          const next = typeof f === "boolean" ? f : !this.classes.has(n);
          if (next) this.classes.add(n);
          else this.classes.delete(n);
          return next;
        },
        contains: (n) => this.classes.has(n)
      };
      this.attrs = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      this.dataset = {};
      this.style = { setProperty() {}, getPropertyValue: () => "" };
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.textContent = "";
      this.innerHTML = "";
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    addEventListener(t, fn) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push(fn);
    }
    dispatchEvent(e) {
      e.target = e.target || this;
      e.currentTarget = this;
      e.preventDefault = e.preventDefault || (() => {});
      e.stopPropagation = e.stopPropagation || (() => { e._stop = true; });
      for (const fn of this.listeners.get(e.type) || []) fn(e);
      if (!e._stop && this.parentElement) this.parentElement.dispatchEvent(e);
    }
    setPointerCapture() {}
    releasePointerCapture() {}
    matches(sel) {
      return sel.split(",").map((s) => s.trim()).filter(Boolean).some((part) => {
        if (part.startsWith(".")) return this.classes.has(part.slice(1));
        const attrMatch = part.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        if (attrMatch) return this.getAttribute(attrMatch[1]) === attrMatch[2];
        return this.tagName === part.toUpperCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children) {
          if (ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const root = new RawTrackEl("HTML");
  const body = root.appendChild(new RawTrackEl("BODY"));
  const card = body.appendChild(new RawTrackEl("DIV", "sticky-transparent-root"));
  const header = card.appendChild(new RawTrackEl("HEADER", "sticky-transparent-header sticky-transparent-navbar"));
  header.appendChild(new RawTrackEl("DIV", "sticky-transparent-nav-drag-region"));
  header.appendChild(new RawTrackEl("SPAN", "sticky-transparent-progress-badge"));
  const actions = header.appendChild(new RawTrackEl("DIV", "sticky-transparent-nav-actions"));
  for (const act of ["appearance", "pin", "collapse", "preview", "standalone", "close"]) {
    actions.appendChild(new RawTrackEl("BUTTON", "sticky-transparent-nav-button", { "data-action": act }));
  }
  const banner = card.appendChild(new RawTrackEl("DIV", "sticky-sync-banner"));
  banner.appendChild(new RawTrackEl("BUTTON", "", { "data-sync-action": "reload" }));
  banner.appendChild(new RawTrackEl("BUTTON", "", { "data-sync-action": "keep" }));
  banner.appendChild(new RawTrackEl("BUTTON", "", { "data-sync-action": "diff" }));
  banner.appendChild(new RawTrackEl("DIV", "sticky-sync-diff-panel"));
  card.appendChild(new RawTrackEl("DIV", "sticky-smart-merge-toast"));
  const stage = card.appendChild(new RawTrackEl("DIV", "sticky-content-stage"));
  stage.appendChild(new RawTrackEl("TEXTAREA", "sticky-transparent-body"));
  stage.appendChild(new RawTrackEl("DIV", "sticky-transparent-preview"));
  const dock = card.appendChild(new RawTrackEl("DIV", "sticky-bottom-dock"));
  dock.appendChild(new RawTrackEl("DIV", "sticky-bottom-hotzone"));
  dock.appendChild(new RawTrackEl("BUTTON", "sticky-quick-add-trigger"));
  dock.appendChild(new RawTrackEl("SPAN", "sticky-transparent-status"));
  dock.appendChild(new RawTrackEl("DIV", "sticky-quick-add"));
  dock.appendChild(new RawTrackEl("INPUT", "sticky-quick-add-input"));
  dock.appendChild(new RawTrackEl("BUTTON", "sticky-quick-add-button"));
  const resizeGrip = body.appendChild(new RawTrackEl("DIV", "sticky-resize-grip"));
  const overlay = body.appendChild(new RawTrackEl("DIV", "sticky-transparent-appearance-overlay"));
  for (const cls of [
    "sticky-transparent-appearance-close",
    "sticky-transparent-appearance-color",
    "sticky-transparent-color-hex",
    "sticky-transparent-swatch-row",
    "sticky-transparent-background-opacity",
    "sticky-transparent-background-value",
    "sticky-transparent-text-tone",
    "sticky-transparent-text-tone-value",
    "sticky-transparent-font-size",
    "sticky-transparent-font-size-value",
    "sticky-transparent-line-height",
    "sticky-transparent-line-height-value",
    "sticky-transparent-completed-mode",
    "sticky-transparent-pin-select",
    "sticky-transparent-auto-preview-blur",
    "sticky-transparent-use-transparent",
    "sticky-transparent-appearance-undo",
    "sticky-transparent-appearance-reset"
  ]) {
    overlay.appendChild(new RawTrackEl("INPUT", cls));
  }
  body.appendChild(new RawTrackEl("DIV", "sticky-tooltip-capsule"));

  const docListeners = new Map();
  const winListeners = new Map();
  const mockDoc = {
    documentElement: root,
    body,
    activeElement: body,
    createElement: (t) => new RawTrackEl(t),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener(t, fn) {
      if (!docListeners.has(t)) docListeners.set(t, []);
      docListeners.get(t).push(fn);
    },
    dispatchEvent(e) {
      for (const fn of docListeners.get(e.type) || []) fn(e);
    }
  };

  let dragStarts = 0;
  const resizeCalls = [];
  let pendingResizeResolvers = [];

  // 故意让 requestAnimationFrame 永不立即回调（模拟 60Hz VSync 正在等待下一帧），证明 pointerrawupdate 0ms 直通触发！
  const delayedRaf = () => 99;

  const mockWin = {
    document: mockDoc,
    Element: RawTrackEl,
    HTMLInputElement: RawTrackEl,
    onpointerrawupdate: null,
    innerWidth: 340,
    innerHeight: 280,
    screenX: 200,
    screenY: 150,
    stickyBridge: {
      isIsolatedBridge: true,
      on: () => () => {},
      readBounds: () => ({ x: 200, y: 150, width: 340, height: 280 }),
      setBounds: () => true,
      invoke(channel, payload) {
        if (channel.includes("drag-start")) {
          dragStarts += 1;
          return Promise.resolve({ ok: true, engine: "win32-native" });
        }
        if (channel.includes("transparent-resize")) {
          resizeCalls.push(payload);
          return new Promise((resolve) => {
            pendingResizeResolvers.push(() => resolve({ ok: true, bounds: payload.bounds }));
          });
        }
        return Promise.resolve({ ok: true });
      }
    },
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    dispatchEvent(e) {
      for (const fn of winListeners.get(e.type) || []) fn(e);
    },
    requestAnimationFrame: delayedRaf,
    cancelAnimationFrame() {}
  };

  vm.runInNewContext(scriptMatch[1], {
    window: mockWin,
    document: mockDoc,
    Element: RawTrackEl,
    HTMLInputElement: RawTrackEl,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: delayedRaf,
    cancelAnimationFrame: mockWin.cancelAnimationFrame,
    console,
    Promise,
    Number,
    Math,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Date,
    Error
  });

  // 1) 鼠标进入窗口后按下顶栏，发送 cancelable: false 的原始硬件 pointerrawupdate 事件：
  // 即使 VSync rAF 未触发且 pointermove 尚未到达，也必须 0ms 立即发起 drag-start，且严禁在 cancelable:false 事件上抛错
  mockDoc.dispatchEvent({ type: "mouseenter" });
  assert.equal(body.classList.contains("is-window-hovered"), true);

  header.dispatchEvent({
    type: "pointerdown",
    button: 0,
    pointerId: 11,
    pointerType: "mouse",
    clientX: 60,
    clientY: 10,
    screenX: 260,
    screenY: 160
  });

  let illegalPreventDefault = false;
  mockWin.dispatchEvent({
    type: "pointerrawupdate",
    cancelable: false,
    clientX: 66,
    clientY: 6,
    screenX: 266,
    screenY: 156,
    preventDefault() {
      illegalPreventDefault = true;
    }
  });
  assert.equal(illegalPreventDefault, false, "cancelable:false 的 pointerrawupdate 严禁调用 preventDefault");
  assert.equal(dragStarts, 1, "pointerrawupdate 应在 VSync 之前 0ms 立即激活原生拖拽");

  // 2) 高速向上拖拽时光标瞬时越出顶栏触发 mouseleave：必须冻结保留 is-window-hovered，杜绝透明阴影重绘抖动
  mockDoc.dispatchEvent({ type: "mouseleave" });
  assert.equal(
    body.classList.contains("is-window-hovered"),
    true,
    "拖拽途中瞬时 mouseleave 严禁摘除 is-window-hovered 引发全窗 box-shadow 重绘"
  );

  mockWin.dispatchEvent({ type: "pointerup" });
  await Promise.resolve();

  // 拖拽结束后正常移出窗口则恢复清理
  mockDoc.dispatchEvent({ type: "mouseleave" });
  assert.equal(body.classList.contains("is-window-hovered"), false);

  // 3) 右下角缩放手柄高频 1000Hz pointerrawupdate 流控合并：
  // 第 1 帧立即发出（无需等 rAF），飞行途中连续到达的 20 帧被无损合并为仅 1 次最新帧跟进调用（队列深度恒 <= 1）
  resizeGrip.dispatchEvent({
    type: "pointerdown",
    button: 0,
    pointerId: 22,
    clientX: 335,
    clientY: 275,
    screenX: 535,
    screenY: 425
  });

  mockWin.dispatchEvent({
    type: "pointerrawupdate",
    cancelable: false,
    clientX: 340,
    clientY: 280,
    screenX: 540,
    screenY: 430,
    preventDefault() {
      illegalPreventDefault = true;
    }
  });
  assert.equal(resizeCalls.length, 1, "首帧缩放必须绕过 rAF 0ms 直发");
  assert.equal(resizeCalls[0].width, 345);
  assert.equal(resizeCalls[0].height, 285);
  assert.equal(resizeCalls[0].commit, false);

  // 首帧 IPC 尚未返回期间，模拟 1000Hz 鼠标连发 20 个中间点 (+6..+25px)
  for (let step = 6; step <= 25; step += 1) {
    mockWin.dispatchEvent({
      type: "pointerrawupdate",
      cancelable: false,
      clientX: 335 + step,
      clientY: 275 + step,
      screenX: 535 + step,
      screenY: 425 + step
    });
  }
  assert.equal(resizeCalls.length, 1, "IPC 飞行期间严禁向管道并发倾泻未合并的中间帧");

  // 首帧完成瞬间，自动合并跟进最新第 20 帧 (340+25=365 × 280+25=305)
  pendingResizeResolvers.shift()();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(resizeCalls.length, 2, "20 个高频中间样本应被精确合并为 1 次最新尺寸调用");
  assert.equal(resizeCalls[1].width, 365);
  assert.equal(resizeCalls[1].height, 305);
  assert.equal(resizeCalls[1].commit, false);

  pendingResizeResolvers.shift()();
  await new Promise((r) => setTimeout(r, 5));

  mockWin.dispatchEvent({ type: "pointerup" });
  assert.equal(resizeCalls.at(-1).commit, true);
  assert.equal(resizeCalls.at(-1).width, 365);
  assert.equal(resizeCalls.at(-1).height, 305);
  assert.equal(illegalPreventDefault, false);
});

test("零跟手延迟架构验证 3：Win32 编译态指令环 <2ms 响应、原子 DRAG_STOP_SNAP 边界保护与 175%/150% 分数奇偶尺寸 (339×281) 拖拽零 WM_SIZE 风暴验证", async (t) => {
  // 边界与异常输入校验
  assert.throws(
    () => zorder.buildDragStopSnapProtocolCommand(BigInt(0), true, 14, 340, 280),
    /Invalid native HWND/
  );
  assert.equal(
    zorder.buildDragStopSnapProtocolCommand(BigInt(54321), true, 999, 339.4, 280.6),
    "DRAG_STOP_SNAP 54321 1 128 339 281"
  );
  assert.equal(
    zorder.buildDragStopSnapProtocolCommand(BigInt(54321), false, -20, -5, Number.NaN),
    "DRAG_STOP_SNAP 54321 0 0 0 0"
  );

  if (process.platform !== "win32") {
    t.skip("非 Windows 平台跳过真实 Win32 消息风暴与低延迟基准测试");
    return;
  }

  // 在独立后台线程创建真实带消息泵与自定义 WndProc 计数器的无焦点隐藏窗口（统计 WM_SIZE 次数，严守 R7 零焦点抢占）
  const wndProcProbeScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class LowLatencyProbeWin32 {
    public const int WM_SIZE = 0x0005;
    public const int WM_MOVE = 0x0003;
    public const uint WM_APP_QUIT = 0x8001;

    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public POINT pt; }
    [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

    public delegate IntPtr WndProcDel(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr flag);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateWindowExW(int ex, string cls, string name, int st, int x, int y, int w, int h, IntPtr p, IntPtr m, IntPtr i, IntPtr lp);
    [DllImport("user32.dll")] public static extern bool DestroyWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rc);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromRect([In] ref RECT lprc, uint dwFlags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);
    [DllImport("user32.dll")] public static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint min, uint max);
    [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern void PostQuitMessage(int code);
    [DllImport("user32.dll")] public static extern bool TranslateMessage([In] ref MSG lpMsg);
    [DllImport("user32.dll")] public static extern IntPtr DispatchMessageW([In] ref MSG lpMsg);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int idx, IntPtr val);
    [DllImport("user32.dll")] private static extern IntPtr CallWindowProcW(IntPtr prev, IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    public static int WmSizeCount = 0;
    public static int WmMoveCount = 0;
    private static IntPtr PrevProc = IntPtr.Zero;
    private static WndProcDel SubProcRef;
    public static IntPtr Hwnd = IntPtr.Zero;
    public static RECT WorkArea;
    public static uint InitDpi = 96;

    private static IntPtr SubWndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam) {
        if (msg == WM_APP_QUIT) {
            PostQuitMessage(0);
            return IntPtr.Zero;
        }
        if (msg == WM_SIZE) Interlocked.Increment(ref WmSizeCount);
        else if (msg == WM_MOVE) Interlocked.Increment(ref WmMoveCount);
        return CallWindowProcW(PrevProc, hWnd, msg, wParam, lParam);
    }

    public static void StartUiPump(int logicalW, int logicalH) {
        ManualResetEvent ready = new ManualResetEvent(false);
        Thread th = new Thread(delegate() {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
            RECT probe = new RECT(); probe.Right = 1; probe.Bottom = 1;
            IntPtr mon = MonitorFromRect(ref probe, 2);
            MONITORINFO mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            GetMonitorInfoW(mon, ref mi);
            WorkArea = mi.rcWork;

            Hwnd = CreateWindowExW(0x080000A0, "Static", "StickyLatencyProbe", unchecked((int)0x80000000), WorkArea.Left + 9, WorkArea.Top + 8, 300, 200, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
            InitDpi = GetDpiForWindow(Hwnd);
            SubProcRef = new WndProcDel(SubWndProc);
            PrevProc = SetWindowLongPtr64(Hwnd, -4, Marshal.GetFunctionPointerForDelegate(SubProcRef));
            ready.Set();

            MSG m;
            while (GetMessageW(out m, IntPtr.Zero, 0, 0) > 0) {
                TranslateMessage(ref m);
                DispatchMessageW(ref m);
            }
            if (Hwnd != IntPtr.Zero) DestroyWindow(Hwnd);
        });
        th.IsBackground = true;
        th.Start();
        ready.WaitOne();
    }

    public static void ResetCounters() {
        Interlocked.Exchange(ref WmSizeCount, 0);
        Interlocked.Exchange(ref WmMoveCount, 0);
    }

    public static void StopUiPump() {
        if (Hwnd != IntPtr.Zero) {
            PostMessageW(Hwnd, WM_APP_QUIT, IntPtr.Zero, IntPtr.Zero);
        }
    }
}
"@
[LowLatencyProbeWin32]::StartUiPump(339, 281)
$wa = [LowLatencyProbeWin32]::WorkArea
[Console]::Out.WriteLine("READY_PROBE " + [LowLatencyProbeWin32]::Hwnd.ToInt64() + " " + [LowLatencyProbeWin32]::InitDpi + " " + $wa.Left + " " + $wa.Top)
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line -or $line.Trim() -eq "EXIT") { break }
    if ($line.Trim() -eq "RESET_COUNTS") {
        [LowLatencyProbeWin32]::ResetCounters()
        [Console]::Out.WriteLine("RESET_OK")
        [Console]::Out.Flush()
    } elseif ($line.Trim() -eq "STATS") {
        $rc = New-Object LowLatencyProbeWin32+RECT
        [void][LowLatencyProbeWin32]::GetWindowRect([LowLatencyProbeWin32]::Hwnd, [ref]$rc)
        [Console]::Out.WriteLine("STATS " + [LowLatencyProbeWin32]::WmSizeCount + " " + [LowLatencyProbeWin32]::WmMoveCount + " " + $rc.Left + " " + $rc.Top + " " + ($rc.Right - $rc.Left) + " " + ($rc.Bottom - $rc.Top))
        [Console]::Out.Flush()
    }
}
[LowLatencyProbeWin32]::StopUiPump()
`;

  const probePath = path.join(
    os.tmpdir(),
    `sticky-latency-probe-${process.pid}-${Date.now()}.ps1`
  );
  fs.writeFileSync(probePath, `\uFEFF${wndProcProbeScript.trimStart()}`, "utf8");

  const probeChild = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", probePath],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
  );
  probeChild.stdout.setEncoding("utf8");

  let probeBuf = "";
  const nextProbeLine = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Latency probe timeout")), 25000);
      const pop = () => {
        const idx = probeBuf.indexOf("\n");
        if (idx !== -1) {
          clearTimeout(timer);
          probeChild.stdout.off("data", onChunk);
          const line = probeBuf.slice(0, idx).trim();
          probeBuf = probeBuf.slice(idx + 1);
          resolve(line);
          return true;
        }
        return false;
      };
      const onChunk = (c) => {
        probeBuf += c;
        pop();
      };
      if (!pop()) probeChild.stdout.on("data", onChunk);
    });

  const bridge = new zorder.WindowsDesktopZOrderBridge();
  try {
    const [, readyOk, initLine] = await Promise.all([
      Promise.resolve(),
      bridge.warmup(),
      nextProbeLine()
    ]);
    assert.equal(readyOk, true);
    assert.ok(initLine.startsWith("READY_PROBE "), `Unexpected: ${initLine}`);
    const [, hwndRaw, dpiRaw, waLeftRaw, waTopRaw] = initLine.split(" ");
    const hwndBig = BigInt(hwndRaw);
    const dpi = Number(dpiRaw);
    const waLeft = Number(waLeftRaw);
    const waTop = Number(waTopRaw);

    // 刻意选用在 175% (339*1.75=593.25) 与 150% (339*1.5=508.5) 下带小数的奇数逻辑尺寸 339×281
    const oddW = 339;
    const oddH = 281;
    const expectedPhysW = Math.round(oddW * (dpi / 96));
    const expectedPhysH = Math.round(oddH * (dpi / 96));

    const hwndBuf = Buffer.alloc(8);
    hwndBuf.writeBigUInt64LE(hwndBig, 0);
    const mockWin = { getNativeWindowHandle: () => hwndBuf };

    // 1. 先对齐初始尺寸至 339×281 对应的精确物理尺寸
    assert.equal(await bridge.syncWindowLogicalSizeNative(mockWin, oddW, oddH, hwndBig), true);

    // 2. 测量连续 10 次编译态 C# 管道指令平均往返延迟：必须稳定在亚毫秒~极低毫秒范围 (< 3ms)
    const t0 = performance.now();
    for (let i = 0; i < 10; i += 1) {
      await bridge.stopNativeWindowDrag();
    }
    const avgCmdRttMs = (performance.now() - t0) / 10;
    assert.ok(
      avgCmdRttMs < 3.0,
      `编译态 C# 命令环单次 RTT 应 < 3ms，实测: ${avgCmdRttMs.toFixed(3)}ms`
    );

    // 3. 清零计数器后启动带 339×281 逻辑尺寸的原生拖拽会话并持续 60ms（旧版每 2ms 轮询会产生多达 30 次冗余尺寸检查/WM_SIZE）：
    // 新版在尺寸已对齐的同屏拖拽期间必须保持 0 次冗余 WM_SIZE 重排风暴！
    probeChild.stdin.write("RESET_COUNTS\n");
    assert.equal(await nextProbeLine(), "RESET_OK");

    const started = await bridge.startNativeWindowDrag(mockWin, {
      enableEdgeSnap: true,
      snapThresholdDip: 14,
      logicalWidthDip: oddW,
      logicalHeightDip: oddH,
      cachedHwnd: hwndBig
    });
    assert.equal(started, true);
    await new Promise((r) => setTimeout(r, 60));

    // 4. 调用单往返原子停拖吸附指令 stopAndSnapWindowNative：窗口初始位于 (waLeft+9, waTop+8)，应一步吸附至 (waLeft, waTop) 且保持精确物理宽高
    const stopSnapT0 = performance.now();
    const stopSnapRes = await bridge.stopAndSnapWindowNative(mockWin, {
      enableEdgeSnap: true,
      snapThresholdDip: 14,
      logicalWidthDip: oddW,
      logicalHeightDip: oddH,
      cachedHwnd: hwndBig
    });
    const stopSnapElapsed = performance.now() - stopSnapT0;
    assert.deepEqual(stopSnapRes, { ok: true, snapped: true });
    assert.ok(
      stopSnapElapsed < 25,
      `单往返 DRAG_STOP_SNAP 停拖吸附应极速完成 (<25ms)，实测: ${stopSnapElapsed.toFixed(2)}ms`
    );

    probeChild.stdin.write("STATS\n");
    const [, wmSizeStr, , leftStr, topStr, wStr, hStr] = (await nextProbeLine()).split(" ");
    assert.equal(
      Number(wmSizeStr),
      0,
      `同屏拖拽与停拖吸附全程不应触发任何冗余 WM_SIZE 重排风暴，实测: ${wmSizeStr}`
    );
    assert.equal(Number(leftStr), waLeft);
    assert.equal(Number(topStr), waTop);
    assert.equal(Number(wStr), expectedPhysW);
    assert.equal(Number(hStr), expectedPhysH);
  } finally {
    bridge.dispose();
    try {
      probeChild.stdin.write("EXIT\n");
      probeChild.stdin.end();
    } catch {}
    setTimeout(() => {
      try { if (!probeChild.killed) probeChild.kill(); } catch {}
      try { if (fs.existsSync(probePath)) fs.unlinkSync(probePath); } catch {}
    }, 200);
  }
});

test("零跟手延迟架构验证 4：消除 BrowserWindow 逐像素 move/resize @electron/remote 远程回调风暴、Win+D 宿主防后台节流与外部快捷键位移失焦落盘", async () => {
  const { buildSync } = await import("esbuild");
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-mgr-remote-storm-"));
  const prevWindow = globalThis.window;
  try {
    const obsStub = path.join(stubDir, "obsidian-stub.mjs");
    fs.writeFileSync(
      obsStub,
      "export class Notice { constructor() {} }\nexport class TFile {}\n",
      "utf8"
    );
    const outBundle = path.join(stubDir, "transparent-manager.bundle.mjs");
    buildSync({
      entryPoints: [path.resolve("src/transparent-manager.ts")],
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node20",
      alias: { obsidian: obsStub },
      outfile: outBundle
    });
    const { pathToFileURL } = await import("node:url");
    const mgrMod = await import(`${pathToFileURL(outBundle).href}?t=${Date.now()}`);

    const hostThrottlingStates = [];
    globalThis.window = {
      require(mod) {
        if (mod === "electron") {
          return {
            remote: {
              getCurrentWindow: () => ({
                webContents: {
                  setBackgroundThrottling(flag) {
                    hostThrottlingStates.push(Boolean(flag));
                  }
                }
              })
            }
          };
        }
        return null;
      }
    };

    const listeners = new Map();
    const onceListeners = new Map();
    let liveBounds = { x: 300, y: 200, width: 340, height: 280 };
    const hwndBuf = Buffer.alloc(8);
    hwndBuf.writeBigUInt64LE(BigInt(991122), 0);

    const mockWin = {
      id: 77,
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false },
      getNativeWindowHandle: () => hwndBuf,
      getBounds: () => ({ ...liveBounds }),
      setResizable() {},
      setMaximizable() {},
      setFullscreenable() {},
      setTitle() {},
      on(evt, fn) {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      once(evt, fn) {
        if (!onceListeners.has(evt)) onceListeners.set(evt, []);
        onceListeners.get(evt).push(fn);
      }
    };

    const emitWinEvent = (evt) => {
      for (const fn of listeners.get(evt) || []) fn({});
    };
    const emitWinOnce = (evt) => {
      const list = onceListeners.get(evt) || [];
      onceListeners.delete(evt);
      for (const fn of list) fn({});
    };

    const persistedBounds = [];
    let syncedLogicalSizeCalls = 0;
    const mockBridge = {
      isSupported: () => true,
      isReadySync: () => true,
      warmup: async () => true,
      resolveNativeHandle: () => BigInt(991122),
      sendWindowToBottom: async () => true,
      syncWindowLogicalSizeNative: async (_win, w, h) => {
        syncedLogicalSizeCalls += 1;
        liveBounds = { ...liveBounds, width: w, height: h };
        return true;
      },
      snapWindowToWorkAreaNative: async () => ({ ok: true, snapped: false })
    };
    const mockPlugin = {
      settings: { enableEdgeSnap: false },
      zOrderBridge: mockBridge,
      getStickyStateEntryForFile: () => ({
        sticky: true,
        width: 340,
        height: 280,
        expandedHeight: 280,
        collapsed: false,
        pinMode: "floating",
        x: 300,
        y: 200
      }),
      hasActiveDragSession: () => false,
      cancelDragSessionOnWindowClosed() {},
      persistWindowBounds: async (_file, bounds) => {
        persistedBounds.push(bounds);
      },
      handleStickyWindowClosed() {}
    };

    const mockFile = { path: "Sticky Notes/anti-storm.md", extension: "md" };
    const identity = {
      key: "c:/sample-vault/sticky notes/anti-storm.md",
      absoluteFilePath: "c:/sample-vault/sticky notes/anti-storm.md",
      title: "sticky-popout-transparent::c:/sample-vault/sticky notes/anti-storm.md"
    };

    const mgr = new mgrMod.TransparentStickyWindowManager(mockPlugin);
    const ctrl = mgr.wrapExisting(mockFile, identity, mockWin);
    assert.ok(ctrl);

    // 1) 必须彻底禁止在 @electron/remote BrowserWindow 上注册逐像素 "move" / "resize" 监听器（仅允许终态 "moved" / "resized" / "blur"）
    assert.equal(
      listeners.has("move"),
      false,
      "严禁在 @electron/remote BrowserWindow 上挂载逐像素 move 监听器引发主进程 valueToMeta + Mojo IPC 风暴"
    );
    assert.equal(
      listeners.has("resize"),
      false,
      "严禁在 @electron/remote BrowserWindow 上挂载逐帧 resize 监听器"
    );
    assert.equal(listeners.has("moved"), true);
    assert.equal(listeners.has("resized"), true);
    assert.equal(listeners.has("blur"), true);

    // 2) 打开透明便签窗时必须自动为宿主窗口开启 setBackgroundThrottling(false)，防止 Win+D 最小化主窗口后 IPC 被节流
    assert.deepEqual(hostThrottlingStates, [false]);

    // 3) 坐标未改变时常规点击失焦 (blur) 必须 0 次写盘（避免每次切换焦点产生无效 I/O）
    emitWinEvent("blur");
    await new Promise((r) => setTimeout(r, 560));
    assert.equal(persistedBounds.length, 0, "未发生位移的普通失焦不应触发落盘");

    // 4) 模拟用户通过 Win+Shift+方向键 将窗口移至副屏 (1880, 160, 且附带 +2px 分数 DPI 污染 342×282) 后失焦：
    // 应精准捕获新位置 (1880, 160) 且严格锁定权威宽高 340×280 落盘
    liveBounds = { x: 1880, y: 160, width: 342, height: 282 };
    emitWinEvent("blur");
    await new Promise((r) => setTimeout(r, 560));
    assert.equal(persistedBounds.length, 1);
    assert.deepEqual(persistedBounds[0], { x: 1880, y: 160, width: 340, height: 280 });

    // 5) 最后一个透明便签关闭时自动恢复宿主窗口默认后台节流状态 setBackgroundThrottling(true)
    emitWinOnce("closed");
    assert.deepEqual(hostThrottlingStates, [false, true]);
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
    fs.rmSync(stubDir, { recursive: true, force: true });
  }
});

test("零跟手延迟架构验证 5：真实 Chromium MessagePump (kMsgHaveWork) 负载下同步零橡皮筋积压、1px 顺滑撕离吸附边缘、真实移动轨迹 0 次 WM_SIZE 与跨混合 DPI 接缝零脱手跳飞", async (t) => {
  if (process.platform !== "win32") {
    t.skip("非 Windows 平台跳过真实 Win32 Chromium 消息泵与多屏接缝验证");
    return;
  }

  // 创建复刻 Chromium MessagePumpForUI (每轮仅消费 1 条 PeekMessage + kMsgHaveWork 投递负载) 的真实无焦点 Per-Monitor DPI v2 窗口
  const chromiumPumpProbeScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class ChromiumDragLatencyProbe {
    public const int WM_SIZE = 0x0005;
    public const int WM_MOVE = 0x0003;
    public const uint WM_HAVE_WORK = 0x0401;
    public const uint WM_APP_QUIT = 0x8001;

    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public POINT pt; }
    [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
    public delegate bool MonEnumProc(IntPtr hMon, IntPtr hdc, ref RECT rc, IntPtr data);
    public delegate IntPtr WndProcDel(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr flag);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateWindowExW(int ex, string cls, string name, int st, int x, int y, int w, int h, IntPtr p, IntPtr m, IntPtr i, IntPtr lp);
    [DllImport("user32.dll")] public static extern bool DestroyWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rc);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonEnumProc fn, IntPtr data);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromRect([In] ref RECT lprc, uint dwFlags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);
    [DllImport("shcore.dll")] private static extern int GetDpiForMonitor(IntPtr hmon, int t, out uint dx, out uint dy);
    [DllImport("user32.dll")] public static extern bool PeekMessageW(out MSG lpMsg, IntPtr hWnd, uint min, uint max, uint rem);
    [DllImport("user32.dll")] public static extern uint MsgWaitForMultipleObjectsEx(uint cnt, IntPtr[] h, uint ms, uint wake, uint flg);
    [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool TranslateMessage([In] ref MSG lpMsg);
    [DllImport("user32.dll")] public static extern IntPtr DispatchMessageW([In] ref MSG lpMsg);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int idx, IntPtr val);
    [DllImport("user32.dll")] private static extern IntPtr CallWindowProcW(IntPtr prev, IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    public static int WmSizeCount = 0;
    public static int WmMoveCount = 0;
    public static volatile bool SimulateMojoWorkLoad = false;
    public static volatile bool Quit = false;
    public static IntPtr Hwnd = IntPtr.Zero;
    public static RECT PrimaryWorkArea;
    public static uint InitDpi = 96;
    private static IntPtr PrevProc = IntPtr.Zero;
    private static WndProcDel SubProcRef;

    private static IntPtr SubWndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam) {
        if (msg == WM_SIZE) Interlocked.Increment(ref WmSizeCount);
        else if (msg == WM_MOVE) Interlocked.Increment(ref WmMoveCount);
        return CallWindowProcW(PrevProc, hWnd, msg, wParam, lParam);
    }

    public static string DescribeMonitors() {
        var list = new List<string>();
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr hMon, IntPtr hdc, ref RECT rc, IntPtr d) {
            MONITORINFO mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (GetMonitorInfoW(hMon, ref mi)) {
                uint dx = 96, dy = 96;
                GetDpiForMonitor(hMon, 0, out dx, out dy);
                list.Add((((mi.dwFlags & 1) != 0) ? "1" : "0") + "," + dx + "," + mi.rcMonitor.Left + "," + mi.rcMonitor.Top + "," + mi.rcMonitor.Right + "," + mi.rcMonitor.Bottom);
            }
            return true;
        }, IntPtr.Zero);
        return string.Join(";", list.ToArray());
    }

    public static void StartChromiumStyleUiPump() {
        ManualResetEvent rdy = new ManualResetEvent(false);
        Thread th = new Thread(delegate() {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
            RECT probe = new RECT(); probe.Right = 1; probe.Bottom = 1;
            IntPtr mon = MonitorFromRect(ref probe, 2);
            MONITORINFO mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            GetMonitorInfoW(mon, ref mi);
            PrimaryWorkArea = mi.rcWork;

            Hwnd = CreateWindowExW(0x080000A0, "Static", "StickyChromiumPumpProbe", unchecked((int)0x80000000), PrimaryWorkArea.Left, PrimaryWorkArea.Top, 340, 280, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
            InitDpi = GetDpiForWindow(Hwnd);
            SubProcRef = new WndProcDel(SubWndProc);
            PrevProc = SetWindowLongPtr64(Hwnd, -4, Marshal.GetFunctionPointerForDelegate(SubProcRef));
            rdy.Set();

            MSG m;
            while (!Quit) {
                bool hasMsg = PeekMessageW(out m, IntPtr.Zero, 0, 0, 1);
                if (hasMsg) {
                    if (m.message == WM_APP_QUIT) { Quit = true; break; }
                    TranslateMessage(ref m);
                    DispatchMessageW(ref m);
                }
                if (SimulateMojoWorkLoad) {
                    // 模拟 Chromium CrBrowserMain 每轮 PeekMessage 之间的 DoWork() 时间片 + kMsgHaveWork 自唤醒投递
                    Stopwatch s = Stopwatch.StartNew();
                    while (s.Elapsed.TotalMilliseconds < 1.1) {}
                } else if (!hasMsg) {
                    MsgWaitForMultipleObjectsEx(0, null, 8, 0x04FF, 0x0004);
                }
            }
            if (Hwnd != IntPtr.Zero) DestroyWindow(Hwnd);
        });
        th.IsBackground = true;
        th.Start();
        rdy.WaitOne();
    }

    public static void ResetCounts() {
        Interlocked.Exchange(ref WmSizeCount, 0);
        Interlocked.Exchange(ref WmMoveCount, 0);
    }
}
"@
[ChromiumDragLatencyProbe]::StartChromiumStyleUiPump()
$wa = [ChromiumDragLatencyProbe]::PrimaryWorkArea
$mons = [ChromiumDragLatencyProbe]::DescribeMonitors()
[Console]::Out.WriteLine("READY_CHROMIUM_PROBE " + [ChromiumDragLatencyProbe]::Hwnd.ToInt64() + " " + [ChromiumDragLatencyProbe]::InitDpi + " " + $wa.Left + " " + $wa.Top + " " + $mons)
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line -or $line.Trim() -eq "EXIT") { break }
    $parts = $line.Trim().Split(' ')
    if ($parts[0] -eq "RESET") {
        [ChromiumDragLatencyProbe]::ResetCounts()
        [Console]::Out.WriteLine("OK")
        [Console]::Out.Flush()
    } elseif ($parts[0] -eq "LOAD_ON") {
        [ChromiumDragLatencyProbe]::SimulateMojoWorkLoad = $true
        [Console]::Out.WriteLine("OK")
        [Console]::Out.Flush()
    } elseif ($parts[0] -eq "LOAD_OFF") {
        [ChromiumDragLatencyProbe]::SimulateMojoWorkLoad = $false
        [Console]::Out.WriteLine("OK")
        [Console]::Out.Flush()
    } elseif ($parts[0] -eq "POST_WORK") {
        [void][ChromiumDragLatencyProbe]::PostMessageW([ChromiumDragLatencyProbe]::Hwnd, 0x0401, [IntPtr]::Zero, [IntPtr]::Zero)
    } elseif ($parts[0] -eq "STATS") {
        $rc = New-Object ChromiumDragLatencyProbe+RECT
        [void][ChromiumDragLatencyProbe]::GetWindowRect([ChromiumDragLatencyProbe]::Hwnd, [ref]$rc)
        $dpiNow = [ChromiumDragLatencyProbe]::GetDpiForWindow([ChromiumDragLatencyProbe]::Hwnd)
        [Console]::Out.WriteLine("STATS " + [ChromiumDragLatencyProbe]::WmSizeCount + " " + [ChromiumDragLatencyProbe]::WmMoveCount + " " + $rc.Left + " " + $rc.Top + " " + ($rc.Right - $rc.Left) + " " + ($rc.Bottom - $rc.Top) + " " + $dpiNow)
        [Console]::Out.Flush()
    }
}
[ChromiumDragLatencyProbe]::SimulateMojoWorkLoad = $false
[void][ChromiumDragLatencyProbe]::PostMessageW([ChromiumDragLatencyProbe]::Hwnd, 0x8001, [IntPtr]::Zero, [IntPtr]::Zero)
`;

  const probePath = path.join(
    os.tmpdir(),
    `sticky-chromium-pump-probe-${process.pid}-${Date.now()}.ps1`
  );
  fs.writeFileSync(probePath, `\uFEFF${chromiumPumpProbeScript.trimStart()}`, "utf8");

  const probeChild = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", probePath],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true }
  );
  probeChild.stdout.setEncoding("utf8");

  let probeBuf = "";
  const nextLine = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Chromium pump probe timeout")), 25000);
      const pop = () => {
        const idx = probeBuf.indexOf("\n");
        if (idx !== -1) {
          clearTimeout(timer);
          probeChild.stdout.off("data", onChunk);
          const line = probeBuf.slice(0, idx).trim();
          probeBuf = probeBuf.slice(idx + 1);
          resolve(line);
          return true;
        }
        return false;
      };
      const onChunk = (c) => {
        probeBuf += c;
        pop();
      };
      if (!pop()) probeChild.stdout.on("data", onChunk);
    });

  const readStats = async () => {
    probeChild.stdin.write("STATS\n");
    const [, wmSize, wmMove, left, top, width, height, dpi] = (await nextLine()).split(" ");
    return {
      wmSize: Number(wmSize),
      wmMove: Number(wmMove),
      left: Number(left),
      top: Number(top),
      width: Number(width),
      height: Number(height),
      dpi: Number(dpi)
    };
  };

  const bridge = new zorder.WindowsDesktopZOrderBridge();
  try {
    const [readyOk, initLine] = await Promise.all([bridge.warmup(), nextLine()]);
    assert.equal(readyOk, true);
    assert.ok(initLine.startsWith("READY_CHROMIUM_PROBE "), `Unexpected: ${initLine}`);
    const [, hwndRaw, initDpiRaw, waLeftRaw, waTopRaw, monsRaw] = initLine.split(" ");
    const hwndBig = BigInt(hwndRaw);
    const initDpi = Number(initDpiRaw);
    const waLeft = Number(waLeftRaw);
    const waTop = Number(waTopRaw);
    const monitors = monsRaw
      .split(";")
      .filter(Boolean)
      .map((item) => {
        const [isPrimary, dpi, l, t, r, b] = item.split(",").map(Number);
        return { isPrimary: isPrimary === 1, dpi, left: l, top: t, right: r, bottom: b };
      });

    const logicalW = 339;
    const logicalH = 281;
    const initScale = initDpi / 96;
    const hwndBuf = Buffer.alloc(8);
    hwndBuf.writeBigUInt64LE(hwndBig, 0);
    const mockWin = { getNativeWindowHandle: () => hwndBuf };

    // 预对齐至贴紧屏幕左上角吸附态 (waLeft, waTop) 与精确物理尺寸
    assert.equal(await bridge.moveWindowLockedNative(mockWin, waLeft, waTop, logicalW, logicalH, hwndBig), true);

    // 1) 攻击边界场景 A：窗口处于贴边吸附态 (waLeft, waTop) 时，仅向内微移 +3px（远小于 14 DIP 吸附阈值）：
    // 旧版因拖动途中执行 ApplyOuterDesktopEdgeSnap 会将窗口死死冻结在 waLeft 整整 25px；新版必须第 1 帧即刻 1:1 跟手移动 +3px！
    const anchorDipX = 60;
    const anchorDipY = 12;
    const grabOffsetPxX = Math.round(anchorDipX * initScale);
    const grabOffsetPxY = Math.round(anchorDipY * initScale);
    await bridge.setSimulatedCursorForTesting(waLeft + grabOffsetPxX + 3, waTop + grabOffsetPxY + 2);

    probeChild.stdin.write("RESET\n");
    assert.equal(await nextLine(), "OK");

    assert.equal(
      await bridge.startNativeWindowDrag(mockWin, {
        enableEdgeSnap: true,
        snapThresholdDip: 14,
        logicalWidthDip: logicalW,
        logicalHeightDip: logicalH,
        anchorOffsetDipX: anchorDipX,
        anchorOffsetDipY: anchorDipY,
        cachedHwnd: hwndBig
      }),
      true
    );

    const afterTearOff = await readStats();
    assert.equal(
      afterTearOff.left,
      waLeft + 3,
      `从屏幕吸附边缘向内微移 +3px 必须即刻 1:1 跟手响应，严禁被半途边缘吸附粘死在 ${waLeft}（实测: ${afterTearOff.left}）`
    );
    assert.equal(afterTearOff.top, waTop + 2);

    // 2) 攻击边界场景 B：开启 Chromium kMsgHaveWork + DoWork 繁忙负载，沿真实轨迹高速拖动 50 步 (+250px)：
    // 验证真实移动全程 0 次 WM_SIZE 重排风暴，且停手瞬间 0px 橡皮筋积压滑行（旧版 SWP_ASYNCWINDOWPOS + WM_NULL 会积压 >200px 并在停手后继续滑行 >100ms）
    probeChild.stdin.write("LOAD_ON\n");
    assert.equal(await nextLine(), "OK");
    probeChild.stdin.write("RESET\n");
    assert.equal(await nextLine(), "OK");

    let finalSimCurX = waLeft + grabOffsetPxX + 3;
    let finalSimCurY = waTop + grabOffsetPxY + 2;
    for (let step = 1; step <= 50; step += 1) {
      finalSimCurX = waLeft + grabOffsetPxX + 40 + step * 5;
      finalSimCurY = waTop + grabOffsetPxY + 35 + step * 3;
      probeChild.stdin.write("POST_WORK\n");
      await bridge.setSimulatedCursorForTesting(finalSimCurX, finalSimCurY);
      await new Promise((r) => setTimeout(r, 2));
    }
    // 赋予最后一帧同步消费窗口后立即停拖，对比 t=0ms 与 t=90ms 窗口坐标证明零残余异步队列滑行
    await new Promise((r) => setTimeout(r, 8));
    await bridge.stopAndSnapWindowNative(mockWin, {
      enableEdgeSnap: true,
      snapThresholdDip: 14,
      logicalWidthDip: logicalW,
      logicalHeightDip: logicalH,
      cachedHwnd: hwndBig
    });

    const statsAtStop0 = await readStats();
    await new Promise((r) => setTimeout(r, 90));
    const statsAfter90ms = await readStats();

    probeChild.stdin.write("LOAD_OFF\n");
    assert.equal(await nextLine(), "OK");

    assert.ok(
      statsAtStop0.wmMove >= 10,
      `测试必须真实驱动了窗口移动轨迹（实测 WM_MOVE=${statsAtStop0.wmMove}）`
    );
    assert.equal(
      statsAtStop0.wmSize,
      0,
      `真实高速同屏移动轨迹全程必须保持 0 次冗余 WM_SIZE 重排，实测: ${statsAtStop0.wmSize}`
    );
    assert.equal(
      statsAtStop0.left,
      finalSimCurX - grabOffsetPxX,
      "停拖当下窗口 X 坐标必须精确锁定在最终光标位置（零队列滞后）"
    );
    assert.equal(
      statsAtStop0.left,
      statsAfter90ms.left,
      "停手后严禁残余 SWP_ASYNCWINDOWPOS 消息继续驱动窗口橡皮筋滑行"
    );
    assert.equal(statsAtStop0.top, statsAfter90ms.top);

    // 3) 攻击边界场景 C：若宿主机存在混合 DPI 多显示器接缝（如 175% 主屏 <-> 200% 4K 屏 <-> 100% 副屏），
    // 以偏心抓取锚点 (anchorDipX=220) 逐像素跨越接缝，验证全程光标 0 帧脱离窗口、零横向跳飞且零乒乓振荡
    const diffDpiNeighbor = monitors.find((m) => m.dpi !== initDpi);
    if (diffDpiNeighbor) {
      const primaryMon = monitors.find((m) => m.isPrimary) || monitors[0];
      const offCenterAnchorX = 220;
      const offCenterAnchorY = 14;
      const startX = Math.round((primaryMon.left + primaryMon.right) / 2);
      const startY = Math.round((primaryMon.top + primaryMon.bottom) / 2);
      const endX = Math.round((diffDpiNeighbor.left + diffDpiNeighbor.right) / 2);
      const endY = Math.round((diffDpiNeighbor.top + diffDpiNeighbor.bottom) / 2);

      const pScale = primaryMon.dpi / 96;
      await bridge.moveWindowLockedNative(
        mockWin,
        startX - Math.round(offCenterAnchorX * pScale),
        startY - Math.round(offCenterAnchorY * pScale),
        logicalW,
        logicalH,
        hwndBig
      );
      await bridge.setSimulatedCursorForTesting(startX, startY);
      assert.equal(
        await bridge.startNativeWindowDrag(mockWin, {
          enableEdgeSnap: true,
          snapThresholdDip: 14,
          logicalWidthDip: logicalW,
          logicalHeightDip: logicalH,
          anchorOffsetDipX: offCenterAnchorX,
          anchorOffsetDipY: offCenterAnchorY,
          cachedHwnd: hwndBig
        }),
        true
      );

      let cursorDetachedFrames = 0;
      const steps = 40;
      for (let i = 1; i <= steps; i += 1) {
        const cx = Math.round(startX + ((endX - startX) * i) / steps);
        const cy = Math.round(startY + ((endY - startY) * i) / steps);
        await bridge.setSimulatedCursorForTesting(cx, cy);
        await new Promise((r) => setTimeout(r, 4));
        const st = await readStats();
        if (
          cx < st.left - 2 ||
          cx > st.left + st.width + 2 ||
          cy < st.top - 2 ||
          cy > st.top + st.height + 2
        ) {
          cursorDetachedFrames += 1;
        }
      }

      await bridge.stopAndSnapWindowNative(mockWin, {
        enableEdgeSnap: false,
        logicalWidthDip: logicalW,
        logicalHeightDip: logicalH,
        cachedHwnd: hwndBig
      });
      const finalCrossStats = await readStats();
      assert.equal(
        cursorDetachedFrames,
        0,
        "跨混合 DPI 显示器接缝拖动全程，窗口严禁横向跳飞脱离光标抓取区"
      );
      assert.equal(
        finalCrossStats.width,
        Math.round(logicalW * (finalCrossStats.dpi / 96)),
        "跨混合 DPI 屏幕后最终物理宽度必须精确收敛（零膨胀）"
      );
      assert.equal(
        finalCrossStats.height,
        Math.round(logicalH * (finalCrossStats.dpi / 96)),
        "跨混合 DPI 屏幕后最终物理高度必须精确收敛（零膨胀）"
      );
    }
  } finally {
    await bridge.setSimulatedCursorForTesting(null).catch(() => {});
    bridge.dispose();
    try {
      probeChild.stdin.write("EXIT\n");
      probeChild.stdin.end();
    } catch {}
    setTimeout(() => {
      try { if (!probeChild.killed) probeChild.kill(); } catch {}
      try { if (fs.existsSync(probePath)) fs.unlinkSync(probePath); } catch {}
    }, 200);
  }
});
