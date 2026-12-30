import {
  COLLAPSED_WINDOW_HEIGHT,
  DEFAULT_AUTO_PREVIEW_ON_BLUR,
  DEFAULT_BACKGROUND_OPACITY,
  DEFAULT_COLLAPSED,
  DEFAULT_COLOR_HEX,
  DEFAULT_COMPLETED_TASK_MODE,
  DEFAULT_FONT_SIZE,
  DEFAULT_HEIGHT,
  DEFAULT_LINE_HEIGHT,
  DEFAULT_PREVIEW_MODE,
  DEFAULT_TEXT_TONE,
  DEFAULT_WIDTH,
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  STICKY_APPEARANCE_PRESET_COLORS,
  TRANSPARENT_STICKY_SAVE_DELAY_MS,
  TRANSPARENT_WINDOW_COLLAPSE_IPC_CHANNEL,
  TRANSPARENT_WINDOW_RESIZE_IPC_CHANNEL,
  type CompletedTaskMode,
  type PinMode,
  type TransparentStickyHtmlData
} from "./types";
import {
  STICKY_TOOLBAR_ICONS,
  describePinModeTooltip,
  getPinModeIconSvg
} from "./icons";
import { buildTextReadabilityShadowFromTone } from "./frontmatter";
import { escapeHtml, serializeForInlineScript } from "./text-utils";

const APPEARANCE_AUTO_SAVE_DELAY_MS = 280;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, num));
}

function normalizeCompletedModeValue(value: unknown): CompletedTaskMode {
  if (value === "sink" || value === "collapse" || value === "keep") {
    return value;
  }
  return DEFAULT_COMPLETED_TASK_MODE;
}

export function buildTransparentStickyHtml(data: TransparentStickyHtmlData): string {
  const initialPinMode: PinMode =
    data.pinMode || (data.alwaysOnTop ? "top" : "floating");
  const initialPreviewMode =
    typeof data.previewMode === "boolean"
      ? data.previewMode
      : typeof data.appearance?.previewMode === "boolean"
        ? data.appearance.previewMode
        : DEFAULT_PREVIEW_MODE;
  const initialFontSize = Math.round(
    clampNumber(
      data.appearance?.fontSize,
      MIN_FONT_SIZE,
      MAX_FONT_SIZE,
      DEFAULT_FONT_SIZE
    )
  );
  const initialLineHeight = Number(
    clampNumber(
      data.appearance?.lineHeight,
      MIN_LINE_HEIGHT,
      MAX_LINE_HEIGHT,
      DEFAULT_LINE_HEIGHT
    ).toFixed(2)
  );
  const initialCompletedTaskMode = normalizeCompletedModeValue(
    data.appearance?.completedTaskMode
  );
  const initialAutoPreviewOnBlur =
    typeof data.appearance?.autoPreviewOnBlur === "boolean"
      ? data.appearance.autoPreviewOnBlur
      : DEFAULT_AUTO_PREVIEW_ON_BLUR;
  const initialCollapsed = Boolean(
    data.collapsed ?? data.appearance?.collapsed ?? DEFAULT_COLLAPSED
  );
  const initialExpandedHeight = Math.max(
    MIN_WINDOW_HEIGHT,
    Math.round(
      Number(
        data.expandedHeight ?? data.appearance?.expandedHeight ?? DEFAULT_HEIGHT
      ) || DEFAULT_HEIGHT
    )
  );
  const initialAuthoritativeWidth = Math.max(
    MIN_WINDOW_WIDTH,
    Math.round(Number(data.initialWidth ?? DEFAULT_WIDTH) || DEFAULT_WIDTH)
  );
  const initialBackgroundOpacity = clampNumber(
    data.appearance?.backgroundOpacity,
    0,
    100,
    DEFAULT_BACKGROUND_OPACITY
  );
  const initialTextTone = clampNumber(
    data.appearance?.textTone,
    -100,
    100,
    DEFAULT_TEXT_TONE
  );
  const initialLowOpacity = initialBackgroundOpacity < 45;
  const initialLightText = initialTextTone < 0;

  const normalizedData = {
    ...data,
    pinMode: initialPinMode,
    previewMode: initialPreviewMode,
    collapsed: initialCollapsed,
    expandedHeight: initialExpandedHeight,
    initialWidth: initialAuthoritativeWidth,
    collapseIpcChannel:
      data.collapseIpcChannel || TRANSPARENT_WINDOW_COLLAPSE_IPC_CHANNEL,
    resizeIpcChannel:
      data.resizeIpcChannel || TRANSPARENT_WINDOW_RESIZE_IPC_CHANNEL
  };

  const serializedData = serializeForInlineScript(normalizedData);
  const serializedSwatches = serializeForInlineScript(STICKY_APPEARANCE_PRESET_COLORS);
  const serializedIcons = serializeForInlineScript(STICKY_TOOLBAR_ICONS);
  const textReadabilityShadow = buildTextReadabilityShadowFromTone(initialTextTone);
  const initialPinIcon = getPinModeIconSvg(initialPinMode);
  const initialPinTooltip = describePinModeTooltip(
    initialPinMode,
    data.supportsDesktopLayer
  );

  const bodyClasses = [
    initialPreviewMode ? "is-preview-mode" : "",
    initialCollapsed ? "is-collapsed" : "",
    initialLowOpacity ? "is-low-opacity" : "",
    initialLightText ? "is-light-text" : ""
  ]
    .filter(Boolean)
    .join(" ");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(data.windowTitle)}</title>
<style>
:root {
  --sticky-transparent-background: ${data.appearance.background};
  --sticky-transparent-text-color: ${data.appearance.textColor};
  --sticky-transparent-caret-color: ${data.appearance.caretColor};
  --sticky-transparent-text-shadow: ${textReadabilityShadow};
  --sticky-font-size: ${initialFontSize}px;
  --sticky-line-height: ${initialLineHeight};
}

html,
body {
  background: transparent;
  box-sizing: border-box;
  height: 100vh;
  margin: 0;
  overflow: hidden;
  width: 100vw;
}

body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei UI", sans-serif;
  padding: 2px;
}

body.is-collapsed {
  padding: 1px 2px;
}

html,
body,
.sticky-transparent-root,
.sticky-transparent-header,
.sticky-transparent-navbar,
.sticky-transparent-nav-drag-region,
.sticky-transparent-nav-actions,
.sticky-transparent-nav-button,
.sticky-transparent-nav-button *,
.sticky-transparent-appearance-overlay,
.sticky-transparent-appearance-overlay *,
.sticky-content-stage,
.sticky-transparent-body,
.sticky-transparent-preview,
.sticky-transparent-preview *,
.sticky-sync-banner,
.sticky-sync-banner *,
.sticky-bottom-dock,
.sticky-bottom-dock *,
.sticky-resize-grip,
input,
button,
textarea,
select,
label {
  -webkit-app-region: no-drag !important;
  app-region: no-drag !important;
}

/* 统一 4~5px 圆角胶囊细滚动条（精确限定于滚动容器，彻底消除通配符 *:hover 引发的全树样式重算） */
.sticky-transparent-body::-webkit-scrollbar,
.sticky-transparent-preview::-webkit-scrollbar,
.sticky-sync-diff-panel::-webkit-scrollbar,
.sticky-transparent-appearance-overlay *::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}

.sticky-transparent-body::-webkit-scrollbar-track,
.sticky-transparent-preview::-webkit-scrollbar-track,
.sticky-sync-diff-panel::-webkit-scrollbar-track,
.sticky-transparent-appearance-overlay *::-webkit-scrollbar-track {
  background: transparent;
}

.sticky-transparent-body::-webkit-scrollbar-thumb,
.sticky-transparent-preview::-webkit-scrollbar-thumb,
.sticky-sync-diff-panel::-webkit-scrollbar-thumb,
.sticky-transparent-appearance-overlay *::-webkit-scrollbar-thumb {
  background: rgba(120, 120, 128, 0.2);
  border-radius: 999px;
  transition: background-color 150ms ease;
}

.sticky-transparent-body:hover::-webkit-scrollbar-thumb,
.sticky-transparent-preview:hover::-webkit-scrollbar-thumb,
.sticky-sync-diff-panel:hover::-webkit-scrollbar-thumb,
.sticky-transparent-appearance-overlay *:hover::-webkit-scrollbar-thumb {
  background: rgba(100, 100, 112, 0.46);
}

.sticky-transparent-body::-webkit-scrollbar-thumb:hover,
.sticky-transparent-preview::-webkit-scrollbar-thumb:hover,
.sticky-sync-diff-panel::-webkit-scrollbar-thumb:hover,
.sticky-transparent-appearance-overlay *::-webkit-scrollbar-thumb:hover {
  background: rgba(75, 85, 99, 0.72);
}

body.is-light-text .sticky-transparent-body:hover::-webkit-scrollbar-thumb,
body.is-light-text .sticky-transparent-preview:hover::-webkit-scrollbar-thumb,
body.is-light-text .sticky-sync-diff-panel:hover::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.42);
}

body.is-light-text .sticky-transparent-body::-webkit-scrollbar-thumb:hover,
body.is-light-text .sticky-transparent-preview::-webkit-scrollbar-thumb:hover,
body.is-light-text .sticky-sync-diff-panel::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.68);
}

/* 拖拽移动或缩放期间冻结过渡动画与背景高斯模糊采样，彻底消除 DirectComposition 透明表面高频重绘开销 */
body.is-dragging .sticky-transparent-root,
body.is-dragging .sticky-transparent-nav-button,
body.is-resizing .sticky-transparent-root,
body.is-resizing .sticky-transparent-nav-button {
  transition: none !important;
}

body.is-dragging .sticky-quick-add-trigger,
body.is-dragging .sticky-transparent-status,
body.is-dragging .sticky-quick-add,
body.is-resizing .sticky-quick-add-trigger,
body.is-resizing .sticky-transparent-status,
body.is-resizing .sticky-quick-add {
  backdrop-filter: none !important;
}

body.is-dragging .sticky-content-stage,
body.is-dragging .sticky-bottom-dock,
body.is-resizing .sticky-content-stage,
body.is-resizing .sticky-bottom-dock {
  pointer-events: none !important;
}

body.is-resizing:not(.is-low-opacity) .sticky-transparent-root {
  text-shadow: none !important;
}

/* 精致便签卡片质感：双层描边高光 + 柔和环境阴影 + 12px 圆角 */
.sticky-transparent-root {
  -webkit-text-fill-color: var(--sticky-transparent-text-color);
  background: var(--sticky-transparent-background);
  border: 1px solid rgba(17, 24, 39, 0.16);
  border-radius: 12px;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.45),
    inset 0 0 0 1px rgba(255, 255, 255, 0.14),
    0 4px 14px rgba(0, 0, 0, 0.16),
    0 1px 3px rgba(0, 0, 0, 0.1);
  box-sizing: border-box;
  color: var(--sticky-transparent-text-color);
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: 100%;
  overflow: hidden;
  padding: 6px 10px 6px;
  position: relative;
  text-shadow: var(--sticky-transparent-text-shadow);
  transition:
    border-color 160ms ease,
    box-shadow 160ms ease,
    background-color 140ms ease;
  width: 100%;
}

/* 低透明度 (< 45%)、悬停或拖拽/缩放交互期间锁定高对比双层边界样式（防止快速拖拽光标越过 26px 顶栏上沿时 :hover 闪烁引发全窗阴影重绘） */
body.is-low-opacity .sticky-transparent-root,
body.is-window-hovered .sticky-transparent-root,
body.is-dragging .sticky-transparent-root,
body.is-resizing .sticky-transparent-root,
.sticky-transparent-root:hover {
  border-color: rgba(17, 24, 39, 0.42);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.76),
    inset 0 0 0 1px rgba(255, 255, 255, 0.56),
    0 0 0 1px rgba(17, 24, 39, 0.24),
    0 6px 18px rgba(0, 0, 0, 0.22);
}

/* 卷帘折叠胶囊态 (42px) */
body.is-collapsed .sticky-transparent-root {
  gap: 0;
  justify-content: center;
  padding: 0 9px;
}

/* 一体化极简顶栏：线性 SVG 图标 + 标题 + 进度胶囊 */
.sticky-transparent-header {
  align-items: center;
  box-sizing: border-box;
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  justify-content: space-between;
  min-height: 26px;
  user-select: none;
  width: 100%;
}

.sticky-transparent-nav-drag-region {
  align-items: center;
  cursor: move;
  display: flex;
  flex: 1 1 auto;
  gap: 5px;
  min-height: 24px;
  min-width: 0;
  overflow: hidden;
}

.sticky-transparent-file-title {
  -webkit-text-fill-color: var(--sticky-transparent-text-color);
  color: var(--sticky-transparent-text-color);
  flex: 0 1 auto;
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sticky-transparent-progress-badge {
  background: rgba(128, 128, 128, 0.14);
  border: 1px solid rgba(128, 128, 128, 0.3);
  border-radius: 999px;
  flex: 0 0 auto;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 15px;
  opacity: 0.86;
  padding: 0 5px;
  white-space: nowrap;
}

.sticky-transparent-progress-badge:empty {
  display: none;
}

.sticky-transparent-mode-badge {
  display: none;
}

.sticky-transparent-nav-actions {
  align-items: center;
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
}

.sticky-transparent-nav-button {
  -webkit-text-fill-color: currentColor;
  align-items: center;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  box-sizing: border-box;
  color: var(--sticky-transparent-text-color);
  cursor: pointer;
  display: inline-flex;
  flex: 0 0 auto;
  height: 23px;
  justify-content: center;
  opacity: 0.56;
  padding: 0;
  text-shadow: none;
  transition:
    opacity 130ms ease,
    background-color 130ms ease,
    border-color 130ms ease,
    color 130ms ease,
    transform 100ms ease;
  width: 23px;
}

.sticky-transparent-nav-button svg {
  display: block;
  flex-shrink: 0;
  height: 15px;
  pointer-events: none;
  width: 15px;
}

.sticky-transparent-root:hover .sticky-transparent-nav-button,
body.is-window-hovered .sticky-transparent-nav-button,
body.is-dragging .sticky-transparent-nav-button,
body.is-resizing .sticky-transparent-nav-button,
body.is-collapsed .sticky-transparent-nav-button {
  opacity: 0.86;
}

.sticky-transparent-nav-button:hover,
.sticky-transparent-nav-button:focus-visible {
  background: rgba(255, 255, 255, 0.44);
  border-color: rgba(17, 24, 39, 0.18);
  opacity: 1 !important;
  outline: none;
}

body.is-light-text .sticky-transparent-nav-button:hover,
body.is-light-text .sticky-transparent-nav-button:focus-visible {
  background: rgba(255, 255, 255, 0.18);
  border-color: rgba(255, 255, 255, 0.32);
}

.sticky-transparent-nav-close-button:hover {
  background: rgba(239, 68, 68, 0.18) !important;
  border-color: rgba(220, 38, 38, 0.42) !important;
  color: #b91c1c !important;
}

body.is-light-text .sticky-transparent-nav-close-button:hover {
  color: #fecaca !important;
}

/* 三态层级高辨识度状态图标底色胶囊 */
.sticky-transparent-nav-pin-button[data-pin-mode="floating"] {
  opacity: 0.62;
}

.sticky-transparent-nav-pin-button[data-pin-mode="top"] {
  background: rgba(245, 158, 11, 0.24);
  border-color: rgba(217, 119, 6, 0.68);
  color: #92400e;
  opacity: 1 !important;
}

body.is-light-text .sticky-transparent-nav-pin-button[data-pin-mode="top"] {
  background: rgba(251, 191, 36, 0.28);
  border-color: rgba(251, 191, 36, 0.82);
  color: #fef3c7;
}

.sticky-transparent-nav-pin-button[data-pin-mode="desktop"] {
  background: rgba(14, 165, 233, 0.22);
  border-color: rgba(2, 132, 199, 0.68);
  color: #075985;
  opacity: 1 !important;
}

body.is-light-text .sticky-transparent-nav-pin-button[data-pin-mode="desktop"] {
  background: rgba(56, 189, 248, 0.28);
  border-color: rgba(56, 189, 248, 0.84);
  color: #e0f2fe;
}

/* 卷帘折叠时仅保留标题、进度徽章与 层级/展开/关闭 3 个核心图标 */
body.is-collapsed [data-action="appearance"],
body.is-collapsed [data-action="preview"],
body.is-collapsed [data-action="standalone"],
body.is-collapsed .sticky-sync-banner,
body.is-collapsed .sticky-content-stage,
body.is-collapsed .sticky-bottom-dock,
body.is-collapsed .sticky-resize-grip,
body.is-collapsed .sticky-transparent-appearance-overlay {
  display: none !important;
}

/* 极窄窗口 (220~256px) 自适应防溢出 */
@media (max-width: 256px) {
  .sticky-transparent-root {
    padding: 5px 7px 5px;
  }

  .sticky-transparent-nav-actions {
    gap: 1px;
  }

  .sticky-transparent-nav-button {
    border-radius: 5px;
    height: 20px;
    width: 20px;
  }

  .sticky-transparent-nav-button svg {
    height: 14px;
    width: 14px;
  }

  .sticky-transparent-file-title {
    font-size: 12px;
  }

  .sticky-transparent-progress-badge {
    font-size: 9.5px;
    padding: 0 4px;
  }
}

/* 非破坏性外部冲突黄条 + 可展开改动摘要 */
.sticky-sync-banner {
  -webkit-text-fill-color: #78350f;
  background: rgba(254, 243, 199, 0.96);
  border: 1px solid rgba(217, 119, 6, 0.48);
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  color: #78350f;
  display: none;
  flex: 0 0 auto;
  flex-direction: column;
  font-size: 11.5px;
  gap: 5px;
  padding: 5px 7px;
  text-shadow: none;
}

.sticky-sync-banner.is-visible {
  display: flex;
}

.sticky-sync-banner-main {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  justify-content: space-between;
}

.sticky-sync-banner-label {
  font-weight: 600;
}

.sticky-sync-banner-actions {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.sticky-sync-banner button {
  -webkit-text-fill-color: #78350f;
  background: #ffffff;
  border: 1px solid rgba(120, 53, 15, 0.32);
  border-radius: 5px;
  color: #78350f;
  cursor: pointer;
  font-size: 10.5px;
  font-weight: 600;
  padding: 2px 6px;
  white-space: nowrap;
}

.sticky-sync-banner button:hover {
  background: #fffbeb;
  border-color: rgba(120, 53, 15, 0.58);
}

.sticky-sync-diff-panel {
  background: rgba(255, 255, 255, 0.78);
  border: 1px solid rgba(217, 119, 6, 0.28);
  border-radius: 6px;
  display: none;
  flex-direction: column;
  font-family: ui-monospace, SFMono-Regular, Consolas, "Microsoft YaHei UI", monospace;
  font-size: 10.5px;
  gap: 3px;
  line-height: 1.4;
  max-height: 88px;
  overflow-y: auto;
  padding: 5px 6px;
}

.sticky-sync-diff-panel.is-open {
  display: flex;
}

.sticky-sync-diff-group-title {
  color: #92400e;
  font-weight: 700;
}

.sticky-sync-diff-line {
  border-radius: 3px;
  overflow-wrap: anywhere;
  padding: 1px 4px;
}

.sticky-sync-diff-line.is-ext-add {
  background: rgba(16, 185, 129, 0.16);
  color: #065f46;
  -webkit-text-fill-color: #065f46;
}

.sticky-sync-diff-line.is-local-add {
  background: rgba(59, 130, 246, 0.15);
  color: #1e40af;
  -webkit-text-fill-color: #1e40af;
}

.sticky-sync-diff-line.is-remove {
  background: rgba(239, 68, 68, 0.12);
  color: #991b1b;
  -webkit-text-fill-color: #991b1b;
}

.sticky-sync-diff-line.is-conflict {
  background: rgba(245, 158, 11, 0.2);
  color: #92400e;
  -webkit-text-fill-color: #92400e;
}

/* 正文主舞台：静止时几乎铺满整个便签卡片，启用 CSS 布局/样式隔离加速渲染 */
.sticky-content-stage {
  contain: layout style;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  position: relative;
  width: 100%;
}

.sticky-transparent-body {
  -webkit-text-fill-color: var(--sticky-transparent-text-color);
  appearance: none;
  background: transparent;
  border: none;
  box-sizing: border-box;
  caret-color: var(--sticky-transparent-caret-color);
  color: var(--sticky-transparent-text-color);
  flex: 1 1 auto;
  font-family: inherit;
  font-size: var(--sticky-font-size, 14px);
  line-height: var(--sticky-line-height, 1.6);
  min-height: 0;
  outline: none;
  overflow-y: auto;
  padding: 2px 2px 18px 0;
  resize: none;
  text-shadow: var(--sticky-transparent-text-shadow);
  width: 100%;
}

.sticky-transparent-preview {
  -webkit-text-fill-color: var(--sticky-transparent-text-color);
  background: transparent;
  box-sizing: border-box;
  color: var(--sticky-transparent-text-color);
  cursor: text;
  display: none;
  flex: 1 1 auto;
  font-family: inherit;
  font-size: var(--sticky-font-size, 14px);
  line-height: var(--sticky-line-height, 1.6);
  min-height: 0;
  overflow-y: auto;
  padding: 2px 2px 18px 0;
  text-shadow: var(--sticky-transparent-text-shadow);
  width: 100%;
}

body.is-quick-add-open .sticky-transparent-body,
body.is-quick-add-open .sticky-transparent-preview {
  padding-bottom: 34px;
}

.sticky-transparent-preview * {
  color: inherit;
  text-shadow: inherit;
}

.sticky-transparent-preview p {
  margin: 0.22em 0;
}

.sticky-transparent-preview h1,
.sticky-transparent-preview h2,
.sticky-transparent-preview h3,
.sticky-transparent-preview h4 {
  line-height: 1.35;
  margin: 0.35em 0 0.2em;
}

.sticky-transparent-preview ul,
.sticky-transparent-preview ol {
  margin: 0.22em 0;
  padding-left: 1.35em;
}

.sticky-transparent-preview ul.is-empty-task-list {
  display: none;
}

.sticky-transparent-preview li.task-list-item {
  list-style: none;
  margin: 0.12em 0 0.12em -1.12em;
  transition: opacity 140ms ease;
}

/* 已完成待办项：清晰低透明度 (0.52) + 细腻删除线 */
.sticky-transparent-preview li.task-list-item.is-checked {
  opacity: 0.52;
  text-decoration: line-through;
  text-decoration-color: currentColor;
  text-decoration-thickness: 1.2px;
}

.sticky-transparent-preview input[type="checkbox"] {
  accent-color: #d97706;
  cursor: pointer;
  margin-right: 6px;
  transform: scale(1.06);
  vertical-align: middle;
}

.sticky-transparent-preview a {
  cursor: pointer;
  text-decoration: underline;
}

.sticky-transparent-preview pre,
.sticky-transparent-preview code {
  background: rgba(128, 128, 128, 0.16);
  border-radius: 4px;
  padding: 1px 4px;
}

.sticky-transparent-preview pre {
  overflow: auto;
  padding: 7px 8px;
}

/* 已完成待办折叠抽屉 (completedTaskMode === "collapse") */
.sticky-completed-drawer {
  border-top: 1px dashed rgba(128, 128, 128, 0.3);
  cursor: default;
  margin-top: 8px;
  padding-top: 5px;
}

.completed-collapse-toggle {
  -webkit-text-fill-color: currentColor;
  align-items: center;
  background: rgba(128, 128, 128, 0.12);
  border: 1px solid rgba(128, 128, 128, 0.24);
  border-radius: 999px;
  color: inherit;
  cursor: pointer;
  display: inline-flex;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  gap: 5px;
  opacity: 0.82;
  padding: 2px 9px;
  text-shadow: none;
  transition: opacity 120ms ease, background-color 120ms ease;
}

.completed-collapse-toggle:hover {
  background: rgba(128, 128, 128, 0.22);
  opacity: 1;
}

.completed-collapse-chevron {
  display: inline-block;
  font-size: 10px;
  transition: transform 140ms ease;
}

.sticky-completed-drawer[data-expanded="true"] .completed-collapse-chevron {
  transform: rotate(90deg);
}

.sticky-completed-drawer-list {
  display: none;
  margin: 5px 0 0 !important;
  padding-left: 1.35em !important;
}

.sticky-completed-drawer[data-expanded="true"] .sticky-completed-drawer-list {
  display: block;
}

body.is-preview-mode .sticky-transparent-body {
  display: none;
}

body.is-preview-mode .sticky-transparent-preview {
  display: block;
}

/* 静止极简收起底栏 + 悬浮 + 胶囊 + 悬停/点击平滑展开快加栏 */
.sticky-bottom-dock {
  bottom: 4px;
  left: 8px;
  pointer-events: none;
  position: absolute;
  right: 18px;
  z-index: 20;
}

.sticky-bottom-hotzone {
  bottom: -4px;
  height: 16px;
  left: 0;
  pointer-events: auto;
  position: absolute;
  right: 4px;
}

.sticky-dock-idle-bar {
  align-items: center;
  display: flex;
  justify-content: space-between;
  min-height: 20px;
  pointer-events: none;
}

.sticky-quick-add-trigger {
  -webkit-text-fill-color: currentColor;
  align-items: center;
  background: rgba(255, 255, 255, 0.34);
  backdrop-filter: blur(6px);
  border: 1px solid rgba(128, 128, 128, 0.28);
  border-radius: 999px;
  color: var(--sticky-transparent-text-color);
  cursor: pointer;
  display: inline-flex;
  height: 20px;
  justify-content: center;
  opacity: 0.28;
  padding: 0 6px;
  pointer-events: auto;
  text-shadow: none;
  transition: opacity 150ms ease, transform 130ms ease, background-color 130ms ease;
}

body.is-light-text .sticky-quick-add-trigger {
  background: rgba(17, 24, 39, 0.36);
  border-color: rgba(255, 255, 255, 0.28);
}

.sticky-transparent-root:hover .sticky-quick-add-trigger,
body.is-window-hovered .sticky-quick-add-trigger {
  opacity: 0.82;
}

.sticky-quick-add-trigger:hover {
  background: rgba(255, 255, 255, 0.72);
  opacity: 1 !important;
  transform: translateY(-1px);
}

body.is-light-text .sticky-quick-add-trigger:hover {
  background: rgba(255, 255, 255, 0.22);
}

.sticky-quick-add-trigger svg {
  height: 12px;
  pointer-events: none;
  width: 12px;
}

body.is-quick-add-open .sticky-dock-idle-bar {
  display: none;
}

/* 轻量渐隐微胶囊状态提示，无常驻冗余长文案占高 */
.sticky-transparent-status {
  -webkit-text-fill-color: #111827;
  background: rgba(255, 255, 255, 0.82);
  backdrop-filter: blur(6px);
  border: 1px solid rgba(17, 24, 39, 0.14);
  border-radius: 999px;
  color: #111827;
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
  max-width: 150px;
  opacity: 0;
  overflow: hidden;
  padding: 1px 7px;
  pointer-events: none;
  text-overflow: ellipsis;
  text-shadow: none;
  transform: translateY(2px);
  transition: opacity 180ms ease, transform 180ms ease;
  white-space: nowrap;
}

.sticky-transparent-status.is-visible {
  opacity: 0.94;
  transform: translateY(0);
}

.sticky-transparent-status.is-error {
  -webkit-text-fill-color: #991b1b;
  background: rgba(254, 226, 226, 0.95);
  border-color: rgba(220, 38, 38, 0.4);
  color: #991b1b;
  opacity: 1;
}

/* 智能无感合并 2 秒轻提示胶囊 */
.sticky-smart-merge-toast {
  -webkit-text-fill-color: #065f46;
  background: rgba(209, 250, 229, 0.96);
  border: 1px solid rgba(16, 185, 129, 0.48);
  border-radius: 999px;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.14);
  color: #065f46;
  font-size: 11px;
  font-weight: 600;
  opacity: 0;
  padding: 2px 9px;
  pointer-events: none;
  position: absolute;
  right: 10px;
  text-shadow: none;
  top: 34px;
  transform: translateY(-4px);
  transition: opacity 180ms ease, transform 180ms ease;
  z-index: 32;
}

.sticky-smart-merge-toast.is-visible {
  opacity: 1;
  transform: translateY(0);
}

/* 平滑展开快加待办栏 */
.sticky-quick-add {
  align-items: center;
  background: rgba(255, 255, 255, 0.84);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(17, 24, 39, 0.18);
  border-radius: 8px;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.12);
  box-sizing: border-box;
  display: flex;
  gap: 4px;
  max-height: 0;
  opacity: 0;
  overflow: hidden;
  padding: 0 4px;
  pointer-events: none;
  transform: translateY(6px);
  transition:
    max-height 160ms cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 140ms ease,
    transform 150ms cubic-bezier(0.2, 0.8, 0.2, 1),
    padding 140ms ease;
  width: 100%;
}

body.is-quick-add-open .sticky-quick-add {
  max-height: 34px;
  opacity: 1;
  padding: 3px 4px;
  pointer-events: auto;
  transform: translateY(0);
}

.sticky-quick-add-input {
  -webkit-text-fill-color: #111827;
  background: transparent;
  border: none;
  caret-color: #111827;
  color: #111827;
  flex: 1 1 auto;
  font: 12px/1.35 inherit;
  min-width: 0;
  outline: none;
  padding: 2px 4px;
  text-shadow: none;
}

.sticky-quick-add-input::placeholder {
  color: rgba(17, 24, 39, 0.5);
  -webkit-text-fill-color: rgba(17, 24, 39, 0.5);
}

.sticky-quick-add-button {
  -webkit-text-fill-color: #111827;
  align-items: center;
  background: rgba(17, 24, 39, 0.08);
  border: 1px solid rgba(17, 24, 39, 0.16);
  border-radius: 6px;
  color: #111827;
  cursor: pointer;
  display: inline-flex;
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  gap: 2px;
  height: 22px;
  justify-content: center;
  padding: 0 7px;
  text-shadow: none;
}

.sticky-quick-add-button:hover {
  background: rgba(17, 24, 39, 0.14);
}

.sticky-quick-add-button svg {
  height: 12px;
  width: 12px;
}

/* 右下角斜线拖拽缩放手柄（悬停显现，卷帘折叠态隐藏） */
.sticky-resize-grip {
  bottom: 4px;
  cursor: nwse-resize;
  height: 15px;
  opacity: 0;
  position: fixed;
  right: 4px;
  touch-action: none;
  transition: opacity 150ms ease;
  width: 15px;
  z-index: 36;
}

.sticky-transparent-root:hover ~ .sticky-resize-grip,
body.is-window-hovered .sticky-resize-grip,
body.is-resizing .sticky-resize-grip {
  opacity: 0.48;
}

.sticky-resize-grip:hover,
body.is-resizing .sticky-resize-grip {
  opacity: 0.94 !important;
}

.sticky-resize-grip svg {
  color: var(--sticky-transparent-text-color);
  display: block;
  height: 100%;
  pointer-events: none;
  width: 100%;
}

/* 自动防越界裁剪悬停 Tooltip 胶囊 */
.sticky-tooltip-capsule {
  -webkit-text-fill-color: #f9fafb;
  background: rgba(17, 24, 39, 0.92);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.24);
  color: #f9fafb;
  font-size: 11px;
  font-weight: 500;
  left: 0;
  line-height: 1.3;
  max-width: calc(100vw - 10px);
  opacity: 0;
  overflow: hidden;
  padding: 3px 7px;
  pointer-events: none;
  position: fixed;
  text-overflow: ellipsis;
  text-shadow: none;
  top: 0;
  transition: opacity 110ms ease;
  visibility: hidden;
  white-space: nowrap;
  z-index: 80;
}

.sticky-tooltip-capsule.is-visible {
  opacity: 1;
  visibility: visible;
}

/* 所见即所得实时外观弹层（兼容 240×220 极小窗口无裁剪） */
.sticky-transparent-appearance-overlay {
  align-items: center;
  background: rgba(0, 0, 0, 0.22);
  bottom: 0;
  box-sizing: border-box;
  display: none;
  justify-content: center;
  left: 0;
  padding: 6px;
  position: fixed;
  right: 0;
  top: 0;
  z-index: 60;
}

.sticky-transparent-appearance-overlay.is-open {
  display: flex;
}

.sticky-transparent-appearance-panel {
  -webkit-text-fill-color: #111827;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(14px);
  border: 1px solid rgba(17, 24, 39, 0.2);
  border-radius: 10px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.26);
  box-sizing: border-box;
  color: #111827;
  display: flex;
  flex-direction: column;
  gap: 7px;
  max-height: calc(100vh - 12px);
  max-width: min(296px, calc(100vw - 12px));
  overflow: hidden;
  padding: 9px 10px;
  text-shadow: none;
  width: 100%;
}

.sticky-transparent-appearance-header {
  align-items: center;
  display: flex;
  flex: 0 0 auto;
  justify-content: space-between;
}

.sticky-transparent-appearance-title {
  font-size: 12.5px;
  font-weight: 800;
}

.sticky-transparent-appearance-close {
  -webkit-text-fill-color: #374151;
  align-items: center;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  color: #374151;
  cursor: pointer;
  display: inline-flex;
  height: 22px;
  justify-content: center;
  padding: 0;
  width: 22px;
}

.sticky-transparent-appearance-close:hover {
  background: rgba(17, 24, 39, 0.08);
}

.sticky-transparent-appearance-close svg {
  height: 14px;
  width: 14px;
}

.sticky-transparent-appearance-content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 7px;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding-right: 3px;
}

.sticky-transparent-appearance-field {
  display: flex;
  flex-direction: column;
  font-size: 11.5px;
  font-weight: 600;
  gap: 3px;
}

.sticky-transparent-field-row {
  align-items: center;
  display: flex;
  justify-content: space-between;
}

.sticky-transparent-field-value {
  color: #4b5563;
  -webkit-text-fill-color: #4b5563;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.sticky-transparent-color-picker-inline {
  align-items: center;
  display: inline-flex;
  gap: 5px;
}

.sticky-transparent-appearance-color {
  background: none;
  border: 1px solid rgba(17, 24, 39, 0.25);
  border-radius: 4px;
  cursor: pointer;
  height: 20px;
  padding: 0;
  width: 28px;
}

.sticky-transparent-swatch-row {
  display: grid;
  gap: 4px;
  grid-template-columns: repeat(8, 1fr);
}

.sticky-transparent-swatch {
  aspect-ratio: 1;
  border: 1px solid rgba(17, 24, 39, 0.2);
  border-radius: 4px;
  cursor: pointer;
  padding: 0;
  transition: transform 100ms ease, box-shadow 100ms ease;
}

.sticky-transparent-swatch:hover {
  transform: scale(1.08);
}

.sticky-transparent-swatch.is-selected {
  border-color: #111827;
  box-shadow: 0 0 0 1.5px #111827;
}

.sticky-transparent-appearance-field input[type="range"],
.sticky-transparent-appearance-field select {
  box-sizing: border-box;
  margin: 0;
  width: 100%;
}

.sticky-transparent-appearance-field select {
  background: #ffffff;
  border: 1px solid rgba(17, 24, 39, 0.24);
  border-radius: 6px;
  color: #111827;
  -webkit-text-fill-color: #111827;
  font-size: 11.5px;
  padding: 3px 6px;
}

.sticky-transparent-tone-labels {
  color: rgba(17, 24, 39, 0.62);
  -webkit-text-fill-color: rgba(17, 24, 39, 0.62);
  display: flex;
  font-size: 10px;
  justify-content: space-between;
}

.sticky-transparent-appearance-switch {
  align-items: center;
  cursor: pointer;
  flex-direction: row;
  font-weight: 600;
  gap: 6px;
}

.sticky-transparent-appearance-actions {
  align-items: center;
  border-top: 1px solid rgba(17, 24, 39, 0.1);
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
  justify-content: space-between;
  padding-top: 6px;
}

.sticky-transparent-appearance-actions button {
  -webkit-text-fill-color: #1f2937;
  align-items: center;
  background: #ffffff;
  border: 1px solid rgba(17, 24, 39, 0.22);
  border-radius: 6px;
  color: #1f2937;
  cursor: pointer;
  display: inline-flex;
  flex: 1 1 0;
  font-size: 11px;
  font-weight: 600;
  gap: 4px;
  justify-content: center;
  padding: 4px 6px;
  white-space: nowrap;
}

.sticky-transparent-appearance-actions button:hover {
  background: #f3f4f6;
  border-color: rgba(17, 24, 39, 0.38);
}

.sticky-transparent-appearance-actions button svg {
  flex-shrink: 0;
  height: 13px;
  width: 13px;
}
</style>
</head>
<body class="${bodyClasses}">
<div class="sticky-transparent-root" data-pin-mode="${escapeHtml(initialPinMode)}">
  <header class="sticky-transparent-header sticky-transparent-navbar">
    <div class="sticky-transparent-nav-drag-region" aria-label="按住拖动窗口，双击卷帘折叠或展开" title="按住拖动窗口，双击卷帘折叠或展开">
      <div class="sticky-transparent-file-title">${escapeHtml(data.title)}</div>
      <span class="sticky-transparent-progress-badge"></span>
      <span class="sticky-transparent-mode-badge" aria-hidden="true"></span>
    </div>
    <div class="sticky-transparent-nav-actions">
      <button class="sticky-transparent-nav-button" data-action="appearance" type="button" aria-label="外观与排版设置" data-tooltip="外观与排版" title="外观与排版设置">${STICKY_TOOLBAR_ICONS.appearance}</button>
      <button class="sticky-transparent-nav-button sticky-transparent-nav-pin-button" data-action="pin" data-pin-mode="${escapeHtml(initialPinMode)}" type="button" aria-label="${escapeHtml(initialPinTooltip)}" data-tooltip="${escapeHtml(initialPinTooltip)}" title="${escapeHtml(initialPinTooltip)}">${initialPinIcon}</button>
      <button class="sticky-transparent-nav-button sticky-transparent-nav-collapse-button" data-action="collapse" type="button" aria-label="${initialCollapsed ? "展开便签" : "卷帘折叠"}" data-tooltip="${initialCollapsed ? "展开便签" : "卷帘折叠"}" title="${initialCollapsed ? "展开便签（双击顶栏）" : "卷帘折叠（双击顶栏）"}">${initialCollapsed ? STICKY_TOOLBAR_ICONS.expand : STICKY_TOOLBAR_ICONS.collapse}</button>
      <button class="sticky-transparent-nav-button sticky-transparent-nav-preview-button" data-action="preview" type="button" aria-pressed="${initialPreviewMode ? "true" : "false"}" aria-label="${initialPreviewMode ? "切换到编辑 (Ctrl+E)" : "切换到预览 (Ctrl+E)"}" data-tooltip="${initialPreviewMode ? "编辑 (Ctrl+E)" : "预览 (Ctrl+E)"}" title="${initialPreviewMode ? "切换到编辑 (Ctrl+E)" : "切换到预览 (Ctrl+E)"}">${initialPreviewMode ? STICKY_TOOLBAR_ICONS.edit : STICKY_TOOLBAR_ICONS.preview}</button>
      ${data.supportsStandalone ? `<button class="sticky-transparent-nav-button" data-action="standalone" type="button" aria-label="独立常驻桌面" data-tooltip="独立常驻桌面" title="脱离 Obsidian 独立常驻桌面">${STICKY_TOOLBAR_ICONS.standalone}</button>` : ""}
      <button class="sticky-transparent-nav-button sticky-transparent-nav-close-button" data-action="close" type="button" aria-label="关闭便签" data-tooltip="关闭便签" title="关闭便签">${STICKY_TOOLBAR_ICONS.close}</button>
    </div>
  </header>

  <div class="sticky-sync-banner" role="status">
    <div class="sticky-sync-banner-main">
      <span class="sticky-sync-banner-label">外部更新存在同位置冲突</span>
      <div class="sticky-sync-banner-actions">
        <button type="button" data-sync-action="reload" title="放弃本地未保存修改，载入磁盘最新内容">载入最新</button>
        <button type="button" data-sync-action="keep" title="保留当前窗口内容并写入磁盘">保留本地</button>
        <button type="button" data-sync-action="diff" title="展开或收起外部与本地改动对比">查看改动摘要</button>
      </div>
    </div>
    <div class="sticky-sync-diff-panel"></div>
  </div>

  <div class="sticky-smart-merge-toast" role="status" aria-live="polite">已智能合并外部更新</div>

  <div class="sticky-content-stage">
    <textarea class="sticky-transparent-body" spellcheck="true" placeholder="输入笔记正文或 - [ ] 待办事项（按 Esc 或 Ctrl+E 返回预览）..."></textarea>
    <div class="sticky-transparent-preview markdown-rendered"></div>
  </div>

  <div class="sticky-bottom-dock">
    <div class="sticky-bottom-hotzone" aria-hidden="true"></div>
    <div class="sticky-dock-idle-bar">
      <button class="sticky-quick-add-trigger" type="button" aria-label="快速添加待办" data-tooltip="快速添加待办" title="快速添加待办">${STICKY_TOOLBAR_ICONS.add}</button>
      <span class="sticky-transparent-status" role="status" aria-live="polite"></span>
    </div>
    <div class="sticky-quick-add">
      <input class="sticky-quick-add-input" type="text" aria-label="输入新待办事项" placeholder="输入新待办，按回车添加...">
      <button class="sticky-quick-add-button" type="button" aria-label="确认添加待办" data-tooltip="按回车或点击添加" title="确认添加待办">${STICKY_TOOLBAR_ICONS.add}<span>添加</span></button>
    </div>
  </div>
</div>

<div class="sticky-resize-grip" role="separator" aria-label="拖动调整便签尺寸" data-tooltip="拖动调整尺寸" title="拖动调整便签尺寸">
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
    <path d="M14 6L6 14M14 10.5L10.5 14"/>
  </svg>
</div>

<div class="sticky-transparent-appearance-overlay" role="dialog" aria-label="便签外观与排版设置">
  <div class="sticky-transparent-appearance-panel">
    <div class="sticky-transparent-appearance-header">
      <div class="sticky-transparent-appearance-title">外观与排版（实时生效）</div>
      <button class="sticky-transparent-appearance-close" type="button" aria-label="关闭外观面板" data-tooltip="关闭外观面板" title="关闭外观面板">${STICKY_TOOLBAR_ICONS.close}</button>
    </div>
    <div class="sticky-transparent-appearance-content">
      <div class="sticky-transparent-appearance-field">
        <div class="sticky-transparent-field-row">
          <span>主题配色（24 色）</span>
          <label class="sticky-transparent-color-picker-inline" data-tooltip="点击打开自定义取色器" title="点击打开自定义取色器">
            <span class="sticky-transparent-field-value sticky-transparent-color-hex" title="当前便签色值"></span>
            <input class="sticky-transparent-appearance-color" type="color" aria-label="自定义取色" title="点击打开自定义取色器">
          </label>
        </div>
        <div class="sticky-transparent-swatch-row"></div>
      </div>

      <label class="sticky-transparent-appearance-field">
        <span class="sticky-transparent-field-row">
          <span>背景不透明度</span>
          <span class="sticky-transparent-field-value sticky-transparent-background-value"></span>
        </span>
        <input class="sticky-transparent-background-opacity" max="100" min="0" step="1" type="range" aria-label="背景不透明度" title="拖动调节背景不透明度（0%～100%）">
      </label>

      <label class="sticky-transparent-appearance-field">
        <span class="sticky-transparent-field-row">
          <span>文字色调</span>
          <span class="sticky-transparent-field-value sticky-transparent-text-tone-value"></span>
        </span>
        <input class="sticky-transparent-text-tone" max="100" min="-100" step="1" type="range" aria-label="文字色调" title="向左调为浅色白字，向右调为深色黑字">
        <span class="sticky-transparent-tone-labels"><span>白色</span><span>透明</span><span>黑色</span></span>
      </label>

      <label class="sticky-transparent-appearance-field">
        <span class="sticky-transparent-field-row">
          <span>正文字号</span>
          <span class="sticky-transparent-field-value sticky-transparent-font-size-value"></span>
        </span>
        <input class="sticky-transparent-font-size" max="${MAX_FONT_SIZE}" min="${MIN_FONT_SIZE}" step="1" type="range" aria-label="正文字号" title="拖动调节正文字号（${MIN_FONT_SIZE}～${MAX_FONT_SIZE} 像素）">
      </label>

      <label class="sticky-transparent-appearance-field">
        <span class="sticky-transparent-field-row">
          <span>正文行距</span>
          <span class="sticky-transparent-field-value sticky-transparent-line-height-value"></span>
        </span>
        <input class="sticky-transparent-line-height" max="${MAX_LINE_HEIGHT}" min="${MIN_LINE_HEIGHT}" step="0.05" type="range" aria-label="正文行距" title="拖动调节正文行距（${MIN_LINE_HEIGHT}～${MAX_LINE_HEIGHT} 倍）">
      </label>

      <label class="sticky-transparent-appearance-field">
        <span>已完成待办处理</span>
        <select class="sticky-transparent-completed-mode" aria-label="已完成待办处理方式">
          <option value="keep">保持原位</option>
          <option value="sink">自动沉底</option>
          <option value="collapse">折叠已完成</option>
        </select>
      </label>

      <label class="sticky-transparent-appearance-field">
        <span>窗口层级</span>
        <select class="sticky-transparent-pin-select" aria-label="便签窗口层级">
          <option value="floating">普通浮窗</option>
          <option value="top">始终置顶</option>
          ${data.supportsDesktopLayer ? '<option value="desktop">贴桌面壁纸层（防 Win+D）</option>' : ""}
        </select>
      </label>

      <label class="sticky-transparent-appearance-field sticky-transparent-appearance-switch">
        <input class="sticky-transparent-auto-preview-blur" type="checkbox">
        <span>失焦自动返回预览</span>
      </label>

      <label class="sticky-transparent-appearance-field sticky-transparent-appearance-switch">
        <input class="sticky-transparent-use-transparent" type="checkbox">
        <span>使用无边框透明便签窗</span>
      </label>
    </div>
    <div class="sticky-transparent-appearance-actions">
      <button class="sticky-transparent-appearance-undo" data-appearance-action="undo" type="button" aria-label="撤销本次外观修改" data-tooltip="回退到打开面板前的外观" title="回退到本次打开面板前的外观设置">${STICKY_TOOLBAR_ICONS.undo}<span>撤销修改</span></button>
      <button class="sticky-transparent-appearance-reset" data-appearance-action="reset" type="button" aria-label="重置为默认外观" data-tooltip="恢复默认黄便签配色与字号" title="恢复默认外观与排版参数">${STICKY_TOOLBAR_ICONS.reset}<span>重置默认</span></button>
    </div>
  </div>
</div>

<div class="sticky-tooltip-capsule" role="tooltip" aria-hidden="true"></div>

<script>
(() => {
  const data = ${serializedData};
  const presetSwatches = ${serializedSwatches};
  const icons = ${serializedIcons};
  const saveDelay = ${TRANSPARENT_STICKY_SAVE_DELAY_MS};
  const appearanceSaveDelay = ${APPEARANCE_AUTO_SAVE_DELAY_MS};
  const MIN_WIDTH = ${MIN_WINDOW_WIDTH};
  const MIN_HEIGHT = ${MIN_WINDOW_HEIGHT};
  const COLLAPSED_HEIGHT = ${COLLAPSED_WINDOW_HEIGHT};

  const bridge = window.stickyBridge || createLegacyBridge();
  const root = document.documentElement;
  const cardRoot = document.querySelector(".sticky-transparent-root");
  const textarea = document.querySelector(".sticky-transparent-body");
  const previewEl = document.querySelector(".sticky-transparent-preview");
  const contentStage = document.querySelector(".sticky-content-stage");
  const headerBar = document.querySelector(".sticky-transparent-header");
  const dragHandle = document.querySelector(".sticky-transparent-nav-drag-region");
  const progressBadgeEl = document.querySelector(".sticky-transparent-progress-badge");
  const statusEl = document.querySelector(".sticky-transparent-status");
  const smartMergeToastEl = document.querySelector(".sticky-smart-merge-toast");
  const bottomDock = document.querySelector(".sticky-bottom-dock");
  const bottomHotzone = document.querySelector(".sticky-bottom-hotzone");
  const quickAddTrigger = document.querySelector(".sticky-quick-add-trigger");
  const quickAddBar = document.querySelector(".sticky-quick-add");
  const quickAddInput = document.querySelector(".sticky-quick-add-input");
  const quickAddButton = document.querySelector(".sticky-quick-add-button");
  const resizeGrip = document.querySelector(".sticky-resize-grip");
  const tooltipEl = document.querySelector(".sticky-tooltip-capsule");

  const syncBanner = document.querySelector(".sticky-sync-banner");
  const syncReloadBtn = document.querySelector('[data-sync-action="reload"]');
  const syncKeepBtn = document.querySelector('[data-sync-action="keep"]');
  const syncDiffBtn = document.querySelector('[data-sync-action="diff"]');
  const syncDiffPanel = document.querySelector(".sticky-sync-diff-panel");

  const appearanceButton = document.querySelector('[data-action="appearance"]');
  const pinButton = document.querySelector('[data-action="pin"]');
  const collapseButton = document.querySelector('[data-action="collapse"]');
  const previewButton = document.querySelector('[data-action="preview"]');
  const standaloneButton = document.querySelector('[data-action="standalone"]');
  const closeButton = document.querySelector('[data-action="close"]');

  const appearanceOverlay = document.querySelector(".sticky-transparent-appearance-overlay");
  const appearanceColorInput = document.querySelector(".sticky-transparent-appearance-color");
  const appearanceColorHex = document.querySelector(".sticky-transparent-color-hex");
  const swatchRow = document.querySelector(".sticky-transparent-swatch-row");
  const backgroundOpacityInput = document.querySelector(".sticky-transparent-background-opacity");
  const backgroundOpacityValue = document.querySelector(".sticky-transparent-background-value");
  const textToneInput = document.querySelector(".sticky-transparent-text-tone");
  const textToneValue = document.querySelector(".sticky-transparent-text-tone-value");
  const fontSizeInput = document.querySelector(".sticky-transparent-font-size");
  const fontSizeValue = document.querySelector(".sticky-transparent-font-size-value");
  const lineHeightInput = document.querySelector(".sticky-transparent-line-height");
  const lineHeightValue = document.querySelector(".sticky-transparent-line-height-value");
  const completedModeSelect = document.querySelector(".sticky-transparent-completed-mode");
  const pinSelectInput = document.querySelector(".sticky-transparent-pin-select");
  const autoPreviewBlurInput = document.querySelector(".sticky-transparent-auto-preview-blur");
  const useTransparentInput = document.querySelector(".sticky-transparent-use-transparent");
  const appearanceUndoButton = document.querySelector(".sticky-transparent-appearance-undo");
  const appearanceResetButton = document.querySelector(".sticky-transparent-appearance-reset");
  const appearanceCloseButton = document.querySelector(".sticky-transparent-appearance-close");

  let pinModeState = data.pinMode || (data.alwaysOnTop ? "top" : "floating");
  let collapsedState = Boolean(data.collapsed || (data.appearance && data.appearance.collapsed));
  let expandedHeightState = Math.max(
    MIN_HEIGHT,
    Math.round(Number(data.expandedHeight || (data.appearance && data.appearance.expandedHeight) || ${DEFAULT_HEIGHT}) || ${DEFAULT_HEIGHT})
  );
  let authoritativeWidthState = Math.max(
    MIN_WIDTH,
    Math.round(Number(data.initialWidth || ${DEFAULT_WIDTH}) || ${DEFAULT_WIDTH})
  );

  let appearanceState = {
    color: (data.appearance && data.appearance.color) || "${DEFAULT_COLOR_HEX}",
    backgroundOpacity: (data.appearance && data.appearance.backgroundOpacity) ?? ${DEFAULT_BACKGROUND_OPACITY},
    textTone: (data.appearance && data.appearance.textTone) ?? ${DEFAULT_TEXT_TONE},
    fontSize: (data.appearance && data.appearance.fontSize) ?? ${DEFAULT_FONT_SIZE},
    lineHeight: (data.appearance && data.appearance.lineHeight) ?? ${DEFAULT_LINE_HEIGHT},
    completedTaskMode: (data.appearance && data.appearance.completedTaskMode) || "${DEFAULT_COMPLETED_TASK_MODE}",
    autoPreviewOnBlur: typeof (data.appearance && data.appearance.autoPreviewOnBlur) === "boolean"
      ? data.appearance.autoPreviewOnBlur
      : ${DEFAULT_AUTO_PREVIEW_ON_BLUR},
    useTransparentWindow: typeof (data.appearance && data.appearance.useTransparentWindow) === "boolean"
      ? data.appearance.useTransparentWindow
      : true,
    pinMode: pinModeState,
    collapsed: collapsedState,
    expandedHeight: expandedHeightState
  };

  let appearanceSnapshotOnOpen = Object.assign({}, appearanceState);
  let lastAppliedCompletedTaskMode = normalizeCompletedMode(appearanceState.completedTaskMode);
  let isPinTogglePending = false;
  let isCollapseTogglePending = false;
  let isPreviewMode = Boolean(data.previewMode);
  let isPreviewTogglePending = false;
  let pendingPreviewRerender = false;
  let pendingPreviewPersist = false;
  let isCompletedDrawerExpanded = false;
  let lastRawPreviewHtml = "";

  let saveTimer = null;
  let appearanceSaveTimer = null;
  let boundsTimer = null;
  let statusFadeTimer = null;
  let smartMergeToastTimer = null;
  let quickAddCollapseTimer = null;
  let tooltipShowTimer = null;
  let blurPreviewTimer = null;

  let hasPendingSave = false;
  let saveChain = Promise.resolve(true);
  let baseBody = String(data.visibleBody ?? "");
  let preferredEol = baseBody.includes("\\r\\n") ? "\\r\\n" : "\\n";
  let pendingExternalSync = null;
  let pendingConflictSummary = null;
  let isDockPointerInside = false;
  let transparentDragState = null;
  let resizeDragState = null;
  let previewPointerDownPoint = null;

  const TASK_LINE_REGEX = /^([ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+\\[)([^\\]]?)(\\])(?=[ \\t]|$)(.*)$/;

  function normalizeLineEndings(text) {
    return String(text ?? "").replace(/\\r\\n/g, "\\n").replace(/\\r/g, "\\n");
  }

  function updatePreferredEol(text) {
    const src = String(text ?? "");
    if (src.includes("\\r\\n")) {
      preferredEol = "\\r\\n";
    } else if (src.includes("\\n")) {
      preferredEol = "\\n";
    }
  }

  function restorePreferredEol(text) {
    const normalized = normalizeLineEndings(text);
    return preferredEol === "\\r\\n" ? normalized.replace(/\\n/g, "\\r\\n") : normalized;
  }

  window.__stickyTransparentRoute = true;
  window.__stickyTransparentFileKey = data.fileKey;
  textarea.value = baseBody;

  function createLegacyBridge() {
    let electron = null;
    try {
      electron = window.require ? window.require("electron") : null;
    } catch (_) {}
    const getWin = () => {
      try {
        return electron && electron.remote && electron.remote.getCurrentWindow
          ? electron.remote.getCurrentWindow()
          : null;
      } catch (_) {
        return null;
      }
    };
    return {
      invoke(channel, payload) {
        if (!electron || !electron.ipcRenderer || !electron.ipcRenderer.invoke) {
          return Promise.reject(new Error("当前环境无法连接桌面便签通信通道。"));
        }
        return electron.ipcRenderer.invoke(channel, payload);
      },
      on(channel, listener) {
        if (!electron || !electron.ipcRenderer || !electron.ipcRenderer.on) return () => {};
        const wrapped = (_event, payload) => listener(payload);
        electron.ipcRenderer.on(channel, wrapped);
        return () => {
          if (electron.ipcRenderer.removeListener) {
            electron.ipcRenderer.removeListener(channel, wrapped);
          } else if (electron.ipcRenderer.off) {
            electron.ipcRenderer.off(channel, wrapped);
          }
        };
      },
      readBounds() {
        try {
          const bounds = getWin()?.getBounds?.();
          return bounds ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : null;
        } catch (_) {
          return null;
        }
      },
      setPosition(x, y) {
        try {
          const win = getWin();
          if (!win) return false;
          if (win.setBounds && win.getBounds) {
            const cur = win.getBounds();
            if (cur) {
              win.setBounds({
                x: Math.round(x),
                y: Math.round(y),
                width: Math.max(MIN_WIDTH, Math.round(cur.width)),
                height: Math.max(36, Math.round(cur.height))
              });
              return true;
            }
          }
          if (win.setPosition) {
            win.setPosition(Math.round(x), Math.round(y));
            return true;
          }
        } catch (_) {}
        return false;
      },
      setBounds(nextBounds) {
        try {
          const win = getWin();
          if (win && win.setBounds && nextBounds) {
            const cur = win.getBounds ? win.getBounds() : { x: 0, y: 0, width: 340, height: 280 };
            win.setBounds({
              x: Number.isFinite(Number(nextBounds.x)) ? Math.round(Number(nextBounds.x)) : cur.x,
              y: Number.isFinite(Number(nextBounds.y)) ? Math.round(Number(nextBounds.y)) : cur.y,
              width: Number.isFinite(Number(nextBounds.width)) ? Math.max(MIN_WIDTH, Math.round(Number(nextBounds.width))) : cur.width,
              height: Number.isFinite(Number(nextBounds.height)) ? Math.max(36, Math.round(Number(nextBounds.height))) : cur.height
            });
            return true;
          }
        } catch (_) {}
        return false;
      },
      setSize(width, height) {
        try {
          const win = getWin();
          if (win && win.setSize) {
            win.setSize(Math.max(MIN_WIDTH, Math.round(width)), Math.max(36, Math.round(height)));
            return true;
          }
        } catch (_) {}
        return false;
      },
      closeFallback() {
        try {
          const win = getWin();
          if (win && win.close) {
            win.close();
            return true;
          }
        } catch (_) {}
        return false;
      },
      isIsolatedBridge: false
    };
  }

  // 构建完整 24 色预设色卡网格
  const swatchButtons = [];
  for (const hex of presetSwatches) {
    const swatch = document.createElement("button");
    const upperHex = String(hex).toUpperCase();
    swatch.type = "button";
    swatch.className = "sticky-transparent-swatch";
    swatch.dataset.swatchHex = upperHex;
    swatch.style.backgroundColor = hex;
    swatch.title = "预设色卡 " + upperHex;
    swatch.setAttribute("data-tooltip", "预设色卡 " + upperHex);
    swatch.setAttribute("aria-label", "选择预设配色 " + upperHex);
    swatch.addEventListener("click", () => {
      appearanceState.color = hex;
      applyAppearanceState();
      scheduleAppearanceSave();
    });
    swatchRow.appendChild(swatch);
    swatchButtons.push(swatch);
  }

  function setStatus(text, options = {}) {
    if (!statusEl) return;
    if (statusFadeTimer !== null) {
      clearTimeout(statusFadeTimer);
      statusFadeTimer = null;
    }
    const clean = String(text || "").trim();
    statusEl.textContent = clean;
    const isErr = Boolean(options.isError) || clean.includes("失败");
    statusEl.classList.toggle("is-error", isErr);
    if (!clean) {
      statusEl.classList.remove("is-visible");
      return;
    }
    statusEl.classList.add("is-visible");
    if (!isErr && options.persist !== true) {
      const duration = typeof options.durationMs === "number" ? options.durationMs : 1800;
      statusFadeTimer = setTimeout(() => {
        statusFadeTimer = null;
        statusEl.classList.remove("is-visible");
      }, duration);
    }
  }

  function showSmartMergeToast(message) {
    if (!smartMergeToastEl) return;
    if (smartMergeToastTimer !== null) {
      clearTimeout(smartMergeToastTimer);
      smartMergeToastTimer = null;
    }
    smartMergeToastEl.textContent = message || "已智能合并外部更新";
    smartMergeToastEl.classList.add("is-visible");
    smartMergeToastTimer = setTimeout(() => {
      smartMergeToastTimer = null;
      smartMergeToastEl.classList.remove("is-visible");
    }, 2000);
  }

  // 自动防越界裁剪悬停 Tooltip 胶囊
  function hideTooltip() {
    if (tooltipShowTimer !== null) {
      clearTimeout(tooltipShowTimer);
      tooltipShowTimer = null;
    }
    if (tooltipEl) {
      tooltipEl.classList.remove("is-visible");
    }
  }

  function showTooltipForElement(target) {
    if (!tooltipEl || !target) return;
    const text = target.getAttribute("data-tooltip") || target.getAttribute("aria-label") || "";
    if (!text) return;
    if (tooltipShowTimer !== null) clearTimeout(tooltipShowTimer);
    tooltipShowTimer = setTimeout(() => {
      tooltipShowTimer = null;
      tooltipEl.textContent = text;
      tooltipEl.classList.add("is-visible");
      const rect = target.getBoundingClientRect();
      const tipRect = tooltipEl.getBoundingClientRect();
      const vw = Math.max(120, window.innerWidth || 240);
      const vh = Math.max(36, window.innerHeight || 220);
      const pad = 4;

      let left = rect.left + rect.width / 2 - tipRect.width / 2;
      left = Math.max(pad, Math.min(vw - tipRect.width - pad, left));

      let top = rect.bottom + 5;
      if (vh <= 56) {
        // 卷帘折叠 42px 高度时水平放置在按钮左侧，绝不被上下窗口边缘裁剪
        top = Math.max(2, Math.round((vh - tipRect.height) / 2));
        const actionsRect = target.closest(".sticky-transparent-nav-actions")?.getBoundingClientRect?.() || rect;
        left = Math.max(pad, Math.min(vw - tipRect.width - pad, actionsRect.left - tipRect.width - 6));
      } else if (top + tipRect.height + pad > vh) {
        top = Math.max(pad, rect.top - tipRect.height - 5);
      }

      tooltipEl.style.left = Math.round(left) + "px";
      tooltipEl.style.top = Math.round(top) + "px";
    }, 150);
  }

  document.addEventListener("pointerover", (event) => {
    if (transparentDragState || resizeDragState) return;
    const el = event.target instanceof Element ? event.target.closest("[data-tooltip]") : null;
    if (el) showTooltipForElement(el);
    else hideTooltip();
  });
  document.addEventListener("pointerdown", hideTooltip);

  function describePinMode(mode) {
    if (mode === "top") return "始终置顶";
    if (mode === "desktop") return "贴桌面层";
    return "普通浮窗";
  }

  function buildPinTooltipText(mode) {
    const next = getNextPinMode(mode);
    const curLabel = mode === "top"
      ? "始终置顶"
      : mode === "desktop"
        ? "贴桌面层（防 Win+D）"
        : "普通浮窗";
    return curLabel + " · 点击切至" + describePinMode(next);
  }

  function getNextPinMode(mode) {
    if (mode === "floating") return "top";
    if (mode === "top") return data.supportsDesktopLayer ? "desktop" : "floating";
    return "floating";
  }

  function getPinIconSvg(mode) {
    if (mode === "top") return icons.pinTop;
    if (mode === "desktop") return icons.pinDesktop;
    return icons.pinFloating;
  }

  function setPinModeUi(mode) {
    pinModeState = mode === "top" || mode === "desktop" ? mode : "floating";
    appearanceState.pinMode = pinModeState;
    const tip = buildPinTooltipText(pinModeState);
    pinButton.innerHTML = getPinIconSvg(pinModeState);
    pinButton.dataset.pinMode = pinModeState;
    pinButton.title = tip;
    pinButton.setAttribute("aria-label", tip);
    pinButton.setAttribute("data-tooltip", tip);
    if (cardRoot) cardRoot.dataset.pinMode = pinModeState;
    if (pinSelectInput) pinSelectInput.value = pinModeState;
  }

  function setCollapsedUi(nextCollapsed) {
    collapsedState = Boolean(nextCollapsed);
    appearanceState.collapsed = collapsedState;
    document.body.classList.toggle("is-collapsed", collapsedState);
    if (collapsedState) {
      appearanceOverlay.classList.remove("is-open");
      setQuickAddOpen(false);
    }
    if (collapseButton) {
      collapseButton.innerHTML = collapsedState ? icons.expand : icons.collapse;
      const label = collapsedState ? "展开便签" : "卷帘折叠";
      collapseButton.title = label + "（双击顶栏）";
      collapseButton.setAttribute("aria-label", label);
      collapseButton.setAttribute("data-tooltip", label);
    }
  }

  function normalizeHexColor(value) {
    const raw = String(value || "").trim();
    const shortMatch = raw.match(/^#?([0-9a-fA-F]{3})$/);
    if (shortMatch) {
      return ("#" + shortMatch[1].split("").map((c) => c + c).join("")).toUpperCase();
    }
    const longMatch = raw.match(/^#?([0-9a-fA-F]{6})$/);
    return longMatch ? ("#" + longMatch[1]).toUpperCase() : "${DEFAULT_COLOR_HEX}";
  }

  function normalizeOpacity(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : ${DEFAULT_BACKGROUND_OPACITY};
  }

  function normalizeTextTone(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(100, Math.max(-100, Math.round(n))) : ${DEFAULT_TEXT_TONE};
  }

  function normalizeFontSize(value) {
    const n = Number(value);
    return Number.isFinite(n)
      ? Math.min(${MAX_FONT_SIZE}, Math.max(${MIN_FONT_SIZE}, Math.round(n)))
      : ${DEFAULT_FONT_SIZE};
  }

  function normalizeLineHeight(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return ${DEFAULT_LINE_HEIGHT};
    const clamped = Math.min(${MAX_LINE_HEIGHT}, Math.max(${MIN_LINE_HEIGHT}, n));
    return Math.round(clamped * 20) / 20;
  }

  function normalizeCompletedMode(value) {
    if (value === "sink" || value === "collapse" || value === "keep") {
      return value;
    }
    return "${DEFAULT_COMPLETED_TASK_MODE}";
  }

  function formatAlpha(value) {
    return value.toFixed(2).replace(/0+$/, "").replace(/\\.$/, "");
  }

  function hexToRgb(hex) {
    const norm = normalizeHexColor(hex);
    return {
      r: parseInt(norm.slice(1, 3), 16),
      g: parseInt(norm.slice(3, 5), 16),
      b: parseInt(norm.slice(5, 7), 16)
    };
  }

  function buildBackground(color, opacity) {
    const n = normalizeOpacity(opacity);
    if (n === 0) return "transparent";
    const rgb = hexToRgb(color);
    return "rgba(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ", " + formatAlpha(n / 100) + ")";
  }

  function buildTextColor(tone) {
    const n = normalizeTextTone(tone);
    const alpha = Math.abs(n) / 100;
    if (n < 0) return "rgba(255, 255, 255, " + formatAlpha(alpha) + ")";
    if (n === 0) return "rgba(0, 0, 0, 0)";
    return "rgba(0, 0, 0, " + formatAlpha(alpha) + ")";
  }

  function buildTextShadow(tone) {
    const n = normalizeTextTone(tone);
    if (n === 0) return "none";
    if (n < 0) {
      return "0 1px 2px rgba(0, 0, 0, 0.75), 0 -1px 2px rgba(0, 0, 0, 0.55), 0 0 1px rgba(255, 255, 255, 0.25)";
    }
    return "0 1px 2px rgba(255, 255, 255, 0.85), 0 -1px 2px rgba(255, 255, 255, 0.65), 0 0 1px rgba(0, 0, 0, 0.28)";
  }

  function describeTextTone(tone) {
    const n = normalizeTextTone(tone);
    if (n < 0) return "白色 " + Math.abs(n) + "%";
    if (n === 0) return "透明";
    return "黑色 " + n + "%";
  }

  function applyAppearanceState(options = {}) {
    appearanceState = {
      color: normalizeHexColor(appearanceState.color),
      backgroundOpacity: normalizeOpacity(appearanceState.backgroundOpacity),
      textTone: normalizeTextTone(appearanceState.textTone),
      fontSize: normalizeFontSize(appearanceState.fontSize),
      lineHeight: normalizeLineHeight(appearanceState.lineHeight),
      completedTaskMode: normalizeCompletedMode(appearanceState.completedTaskMode),
      autoPreviewOnBlur: Boolean(appearanceState.autoPreviewOnBlur),
      useTransparentWindow: Boolean(appearanceState.useTransparentWindow),
      pinMode: appearanceState.pinMode || pinModeState,
      collapsed: collapsedState,
      expandedHeight: expandedHeightState
    };

    root.style.setProperty(
      "--sticky-transparent-background",
      buildBackground(appearanceState.color, appearanceState.backgroundOpacity)
    );
    root.style.setProperty(
      "--sticky-transparent-text-color",
      buildTextColor(appearanceState.textTone)
    );
    root.style.setProperty(
      "--sticky-transparent-caret-color",
      appearanceState.textTone < 0 ? "#FFFFFF" : "#000000"
    );
    root.style.setProperty(
      "--sticky-transparent-text-shadow",
      buildTextShadow(appearanceState.textTone)
    );
    root.style.setProperty("--sticky-font-size", appearanceState.fontSize + "px");
    root.style.setProperty("--sticky-line-height", String(appearanceState.lineHeight));

    document.body.classList.toggle("is-low-opacity", appearanceState.backgroundOpacity < 45);
    document.body.classList.toggle("is-light-text", appearanceState.textTone < 0);

    for (const btn of swatchButtons) {
      btn.classList.toggle("is-selected", btn.dataset.swatchHex === appearanceState.color);
    }

    if (options.updateInputs !== false) {
      appearanceColorInput.value = appearanceState.color;
      backgroundOpacityInput.value = String(appearanceState.backgroundOpacity);
      textToneInput.value = String(appearanceState.textTone);
      fontSizeInput.value = String(appearanceState.fontSize);
      lineHeightInput.value = String(appearanceState.lineHeight);
      completedModeSelect.value = appearanceState.completedTaskMode;
      autoPreviewBlurInput.checked = appearanceState.autoPreviewOnBlur;
      useTransparentInput.checked = appearanceState.useTransparentWindow;
      pinSelectInput.value = appearanceState.pinMode;
    }

    if (appearanceColorHex) {
      appearanceColorHex.textContent = appearanceState.color;
      appearanceColorHex.title = "当前色值：" + appearanceState.color;
    }
    backgroundOpacityValue.textContent = appearanceState.backgroundOpacity + "%";
    textToneValue.textContent = describeTextTone(appearanceState.textTone);
    fontSizeValue.textContent = appearanceState.fontSize + " 像素";
    lineHeightValue.textContent =
      appearanceState.lineHeight.toFixed(2).replace(/0$/, "") + " 倍";

    const modeChanged = lastAppliedCompletedTaskMode !== appearanceState.completedTaskMode;
    lastAppliedCompletedTaskMode = appearanceState.completedTaskMode;
    if (modeChanged && options.refreshTasks !== false) {
      handleCompletedTaskModeChanged();
    }
  }

  function isAppearanceOverlayOpen() {
    return appearanceOverlay.classList.contains("is-open");
  }

  // 底部快加待办栏平滑展开与静止自动收起
  function setQuickAddOpen(open) {
    if (collapsedState && open) return;
    if (quickAddCollapseTimer !== null) {
      clearTimeout(quickAddCollapseTimer);
      quickAddCollapseTimer = null;
    }
    document.body.classList.toggle("is-quick-add-open", Boolean(open));
  }

  function shouldKeepQuickAddOpen() {
    if (collapsedState) return false;
    const hasText = Boolean(quickAddInput && quickAddInput.value.trim().length > 0);
    const isFocused = document.activeElement === quickAddInput || document.activeElement === quickAddButton;
    return hasText || isFocused || isDockPointerInside;
  }

  function scheduleQuickAddAutoCollapse() {
    if (quickAddCollapseTimer !== null) clearTimeout(quickAddCollapseTimer);
    quickAddCollapseTimer = setTimeout(() => {
      quickAddCollapseTimer = null;
      if (!shouldKeepQuickAddOpen()) {
        setQuickAddOpen(false);
      }
    }, 260);
  }

  if (bottomDock) {
    bottomDock.addEventListener("pointerenter", () => {
      if (collapsedState || resizeDragState) return;
      isDockPointerInside = true;
      setQuickAddOpen(true);
    });
    bottomDock.addEventListener("pointerleave", () => {
      isDockPointerInside = false;
      scheduleQuickAddAutoCollapse();
    });
  }

  if (bottomHotzone) {
    bottomHotzone.addEventListener("pointerenter", () => {
      if (collapsedState || resizeDragState) return;
      isDockPointerInside = true;
      setQuickAddOpen(true);
    });
  }

  if (quickAddTrigger) {
    quickAddTrigger.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      setQuickAddOpen(true);
      setTimeout(() => quickAddInput?.focus(), 20);
    });
  }

  if (quickAddInput) {
    quickAddInput.addEventListener("blur", () => {
      scheduleQuickAddAutoCollapse();
    });
  }

  document.addEventListener("mouseenter", () => {
    document.body.classList.add("is-window-hovered");
  });
  document.addEventListener("mouseleave", () => {
    // 拖拽或缩放高速划动期间光标可能瞬时越过窗口边缘 1~3px，冻结悬停态避免 DirectComposition 透明阴影表面反复重绘
    if (transparentDragState || resizeDragState) {
      hideTooltip();
      return;
    }
    document.body.classList.remove("is-window-hovered");
    isDockPointerInside = false;
    hideTooltip();
    scheduleQuickAddAutoCollapse();
  });

  function readCurrentBoundsFallback() {
    const live = bridge.readBounds();
    if (live) {
      return {
        x: Math.round(live.x),
        y: Math.round(live.y),
        width: Math.max(MIN_WIDTH, Math.round(live.width)),
        height: Math.max(36, Math.round(live.height))
      };
    }
    const innerW = Number(window.innerWidth);
    return {
      x: Number.isFinite(Number(window.screenX)) ? Math.round(Number(window.screenX)) : 0,
      y: Number.isFinite(Number(window.screenY)) ? Math.round(Number(window.screenY)) : 0,
      width: Math.max(
        MIN_WIDTH,
        Math.round(Number.isFinite(innerW) && innerW >= MIN_WIDTH ? innerW : authoritativeWidthState)
      ),
      height: collapsedState ? COLLAPSED_HEIGHT : expandedHeightState
    };
  }

  // 顶栏窗口拖拽：彻底废除会导致高分屏/跨屏持续膨胀的渲染层 window.moveTo 与 setPosition，
  // 统一委托给宿主进程与 Win32 内核级逻辑 DIP 锚定拖动引擎（保留 2px 防抖死区保护单击与双击卷帘折叠）。
  const DRAG_ACTIVATE_THRESHOLD_PX = 2;

  function requestTransparentDragStart(event) {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button, .sticky-transparent-nav-actions")) {
      return;
    }
    event.preventDefault();
    hideTooltip();

    let pointerCaptured = false;
    try {
      event.currentTarget?.setPointerCapture?.(event.pointerId);
      pointerCaptured = true;
    } catch (_) {}

    transparentDragState = {
      isActive: true,
      hostDragStarted: false,
      hostDragStartPromise: null,
      pointerId: event.pointerId,
      pointerCaptured,
      pointerType: typeof event.pointerType === "string" && event.pointerType ? event.pointerType : "mouse",
      startScreenX: Number.isFinite(event.screenX) ? event.screenX : null,
      startScreenY: Number.isFinite(event.screenY) ? event.screenY : null,
      startClientX: Number.isFinite(event.clientX) ? event.clientX : 0,
      startClientY: Number.isFinite(event.clientY) ? event.clientY : 0,
      captureTarget: event.currentTarget
    };
  }

  function requestTransparentDragMove(event) {
    const state = transparentDragState;
    if (!state || !state.isActive || state.hostDragStarted) return;

    const dx =
      state.startScreenX !== null && Number.isFinite(event.screenX)
        ? event.screenX - state.startScreenX
        : (Number.isFinite(event.clientX) ? event.clientX : 0) - state.startClientX;
    const dy =
      state.startScreenY !== null && Number.isFinite(event.screenY)
        ? event.screenY - state.startScreenY
        : (Number.isFinite(event.clientY) ? event.clientY : 0) - state.startClientY;

    if (Math.hypot(dx, dy) < DRAG_ACTIVATE_THRESHOLD_PX) {
      return;
    }

    if (typeof event.preventDefault === "function" && event.cancelable !== false) {
      event.preventDefault();
    }
    state.hostDragStarted = true;
    document.body.classList.add("is-dragging");
    if (!state.pointerCaptured) {
      try {
        state.captureTarget?.setPointerCapture?.(state.pointerId);
        state.pointerCaptured = true;
      } catch (_) {}
    }

    state.hostDragStartPromise = bridge
      .invoke(data.dragStartIpcChannel, {
        fileKey: data.fileKey,
        filePath: data.filePath,
        anchorOffsetX: state.startClientX,
        anchorOffsetY: state.startClientY,
        pointerType: state.pointerType
      })
      .catch(() => {});
  }

  function requestTransparentDragStop() {
    const state = transparentDragState;
    if (!state) return;
    state.isActive = false;
    transparentDragState = null;
    document.body.classList.remove("is-dragging");

    if (state.pointerCaptured || state.hostDragStarted) {
      try {
        state.captureTarget?.releasePointerCapture?.(state.pointerId);
      } catch (_) {}
    }

    if (state.hostDragStarted) {
      const invokeStop = () =>
        bridge
          .invoke(data.dragStopIpcChannel, {
            fileKey: data.fileKey,
            filePath: data.filePath
          })
          .catch(() => {});

      if (state.hostDragStartPromise) {
        void Promise.resolve(state.hostDragStartPromise).finally(() => {
          void invokeStop();
        });
      } else {
        void invokeStop();
      }
    }
  }

  // 右下角平滑拖拽缩放手柄（最小 220×160，单一权威 IPC 通道写入尺寸，消除双通道竞态）
  function startResizeGripDrag(event) {
    if (event.button !== 0 || collapsedState) return;
    event.preventDefault();
    event.stopPropagation();
    hideTooltip();

    const fallbackBounds = readCurrentBoundsFallback();
    // 严格锚定渲染层已知的权威逻辑尺寸 authoritativeWidthState 与 expandedHeightState，
    // 杜绝 175%/150% 分数缩放屏下 win.getBounds() 像素反算 ±1~2px 舍入误差在按下缩放手柄瞬间造成跳变或累积膨胀
    const anchorWidth = Math.max(
      MIN_WIDTH,
      Math.round(Number(authoritativeWidthState) || MIN_WIDTH)
    );
    const anchorHeight = Math.max(
      MIN_HEIGHT,
      Math.round(Number(expandedHeightState) || MIN_HEIGHT)
    );
    const startBounds = {
      x: fallbackBounds.x,
      y: fallbackBounds.y,
      width: anchorWidth,
      height: anchorHeight
    };
    try {
      resizeGrip?.setPointerCapture?.(event.pointerId);
    } catch (_) {}

    document.body.classList.add("is-resizing");
    resizeDragState = {
      pointerId: event.pointerId,
      startBounds,
      startClientX: Number.isFinite(event.clientX) ? event.clientX : null,
      startClientY: Number.isFinite(event.clientY) ? event.clientY : null,
      startScreenX: Number.isFinite(event.screenX) ? event.screenX : 0,
      startScreenY: Number.isFinite(event.screenY) ? event.screenY : 0,
      lastWidth: anchorWidth,
      lastHeight: anchorHeight,
      pendingWidth: null,
      pendingHeight: null,
      rafId: null,
      ipcInFlight: false,
      queuedDuringIpc: false
    };
  }

  function applyResizeDimensions(width, height, isFinal) {
    const state = resizeDragState;
    const baseX = state ? state.startBounds.x : Math.round(window.screenX || 0);
    const baseY = state ? state.startBounds.y : Math.round(window.screenY || 0);
    const nextBounds = {
      x: baseX,
      y: baseY,
      width,
      height
    };
    authoritativeWidthState = width;
    expandedHeightState = height;
    appearanceState.expandedHeight = height;

    const resizeChannel = data.resizeIpcChannel || "${TRANSPARENT_WINDOW_RESIZE_IPC_CHANNEL}";
    if (!isFinal && state && state.ipcInFlight) {
      state.queuedDuringIpc = true;
      return;
    }

    if (state) {
      state.ipcInFlight = true;
      state.queuedDuringIpc = false;
    }

    const invokeFn = typeof bridge.requestResize === "function"
      ? bridge.requestResize.bind(bridge)
      : bridge.invoke.bind(bridge);

    void invokeFn(resizeChannel, {
      fileKey: data.fileKey,
      filePath: data.filePath,
      width,
      height,
      bounds: nextBounds,
      commit: Boolean(isFinal)
    })
      .then((res) => {
        if (!res || res.ok !== true) {
          bridge.setBounds?.(nextBounds);
        }
      })
      .catch(() => {
        bridge.setBounds?.(nextBounds);
      })
      .finally(() => {
        if (state) {
          state.ipcInFlight = false;
          if (state.queuedDuringIpc && resizeDragState === state) {
            state.queuedDuringIpc = false;
            flushResizeGripMove();
          }
        }
      });
  }

  function flushResizeGripMove() {
    const state = resizeDragState;
    if (!state) return;
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    if (state.pendingWidth === null || state.pendingHeight === null) return;
    const nextW = state.pendingWidth;
    const nextH = state.pendingHeight;
    state.pendingWidth = null;
    state.pendingHeight = null;
    if (nextW === state.lastWidth && nextH === state.lastHeight) return;
    state.lastWidth = nextW;
    state.lastHeight = nextH;
    applyResizeDimensions(nextW, nextH, false);
  }

  function moveResizeGripDrag(event) {
    const state = resizeDragState;
    if (!state) return;
    if (typeof event.preventDefault === "function" && event.cancelable !== false) {
      event.preventDefault();
    }
    const deltaX =
      state.startClientX !== null && Number.isFinite(event.clientX)
        ? event.clientX - state.startClientX
        : (Number.isFinite(event.screenX) ? event.screenX : state.startScreenX) - state.startScreenX;
    const deltaY =
      state.startClientY !== null && Number.isFinite(event.clientY)
        ? event.clientY - state.startClientY
        : (Number.isFinite(event.screenY) ? event.screenY : state.startScreenY) - state.startScreenY;

    state.pendingWidth = Math.max(
      MIN_WIDTH,
      Math.round(state.startBounds.width + deltaX)
    );
    state.pendingHeight = Math.max(
      MIN_HEIGHT,
      Math.round(state.startBounds.height + deltaY)
    );
    if (!state.ipcInFlight) {
      flushResizeGripMove();
    } else {
      state.queuedDuringIpc = true;
    }
  }

  function stopResizeGripDrag() {
    const state = resizeDragState;
    if (!state) return;
    resizeDragState = null;
    document.body.classList.remove("is-resizing");
    try {
      resizeGrip?.releasePointerCapture?.(state.pointerId);
    } catch (_) {}
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
    }
    const finalW = state.pendingWidth !== null ? state.pendingWidth : state.lastWidth;
    const finalH = state.pendingHeight !== null ? state.pendingHeight : state.lastHeight;
    applyResizeDimensions(finalW, finalH, true);
  }

  if (resizeGrip) {
    resizeGrip.addEventListener("pointerdown", startResizeGripDrag);
  }

  // 卷帘折叠 / 展开切换 (42px 胶囊)
  async function toggleCollapse(explicitCollapsed) {
    if (isCollapseTogglePending) return false;
    const nextCollapsed = typeof explicitCollapsed === "boolean"
      ? explicitCollapsed
      : !collapsedState;

    isCollapseTogglePending = true;
    if (collapseButton) collapseButton.disabled = true;
    setCollapsedUi(nextCollapsed);

    const targetHeight = nextCollapsed ? COLLAPSED_HEIGHT : expandedHeightState;
    const collapseChannel = data.collapseIpcChannel || "${TRANSPARENT_WINDOW_COLLAPSE_IPC_CHANNEL}";

    try {
      await flushPendingSave();
      const result = await bridge.invoke(collapseChannel, {
        fileKey: data.fileKey,
        filePath: data.filePath,
        collapsed: nextCollapsed,
        expandedHeight: expandedHeightState
      });

      if (result && result.ok) {
        if (typeof result.expandedHeight === "number" && result.expandedHeight >= MIN_HEIGHT) {
          expandedHeightState = Math.round(result.expandedHeight);
          appearanceState.expandedHeight = expandedHeightState;
        }
        if (typeof result.collapsed === "boolean") {
          setCollapsedUi(result.collapsed);
        }
        if (typeof result.frontmatter === "string") {
          data.frontmatter = result.frontmatter;
        }
      } else {
        const cur = readCurrentBoundsFallback();
        const lockedW = Math.max(MIN_WIDTH, Math.round(Number(authoritativeWidthState) || MIN_WIDTH));
        bridge.setBounds?.({ x: cur.x, y: cur.y, width: lockedW, height: targetHeight });
      }
      return true;
    } catch (_) {
      const cur = readCurrentBoundsFallback();
      const lockedW = Math.max(MIN_WIDTH, Math.round(Number(authoritativeWidthState) || MIN_WIDTH));
      bridge.setBounds?.({ x: cur.x, y: cur.y, width: lockedW, height: targetHeight });
      return true;
    } finally {
      isCollapseTogglePending = false;
      if (collapseButton) collapseButton.disabled = false;
    }
  }

  // 已完成待办连续块沉底算法（保留子缩进、跳过围栏代码块、保留原始换行符）
  function measureIndentColumns(ws) {
    let cols = 0;
    for (let i = 0; i < ws.length; i += 1) {
      cols += ws[i] === "\\t" ? 2 : 1;
    }
    return cols;
  }

  function sinkCompletedTasksInline(bodyText) {
    const raw = String(bodyText ?? "");
    if (!raw) return { changed: false, body: raw };
    const eol = raw.includes("\\r\\n") ? "\\r\\n" : "\\n";
    const hadTrailingEol = /(?:\\r\\n|\\n|\\r)$/.test(raw);
    const cleanBody = raw.replace(/\\r\\n/g, "\\n").replace(/\\r/g, "\\n");
    const lines = hadTrailingEol
      ? cleanBody.slice(0, -1).split("\\n")
      : cleanBody.split("\\n");

    const backtick = String.fromCharCode(96);
    const taskRe = /^([ \\t]*)(?:[-*+]|\\d+[.)])[ \\t]+\\[([^\\]]?)\\](?=[ \\t]|$)/;
    const out = [];
    let activeFence = null;
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (activeFence) {
        const ch = activeFence[0];
        const closeRe = new RegExp("^[ \\t]*" + ch + "{" + activeFence.length + ",}[ \\t]*$");
        if (closeRe.test(line)) activeFence = null;
        out.push(line);
        i += 1;
        continue;
      }

      const trimmed = line.replace(/^[ \\t]+/, "");
      if (trimmed.startsWith(backtick + backtick + backtick)) {
        let len = 3;
        while (trimmed[len] === backtick) len += 1;
        activeFence = backtick.repeat(len);
        out.push(line);
        i += 1;
        continue;
      }
      if (trimmed.startsWith("~~~")) {
        let len = 3;
        while (trimmed[len] === "~") len += 1;
        activeFence = "~".repeat(len);
        out.push(line);
        i += 1;
        continue;
      }

      const firstMatch = line.match(taskRe);
      if (!firstMatch) {
        out.push(line);
        i += 1;
        continue;
      }

      const blockIndent = measureIndentColumns(firstMatch[1]);
      const items = [];

      while (i < lines.length) {
        const curLine = lines[i];
        const curTrim = curLine.replace(/^[ \\t]+/, "");
        if (
          !curTrim ||
          curTrim.startsWith(backtick + backtick + backtick) ||
          curTrim.startsWith("~~~")
        ) {
          break;
        }
        const m = curLine.match(taskRe);
        if (!m || measureIndentColumns(m[1]) !== blockIndent) {
          break;
        }
        const itemLines = [curLine];
        const isChecked = (m[2] || "").toLowerCase() === "x";
        i += 1;

        while (i < lines.length) {
          const childLine = lines[i];
          const childTrim = childLine.replace(/^[ \\t]+/, "");
          if (!childTrim) break;
          if (
            childTrim.startsWith(backtick + backtick + backtick) ||
            childTrim.startsWith("~~~")
          ) {
            break;
          }
          const indentMatch = childLine.match(/^([ \\t]*)/);
          const childIndent = measureIndentColumns(indentMatch ? indentMatch[1] : "");
          if (childIndent <= blockIndent) break;
          itemLines.push(childLine);
          i += 1;
        }

        items.push({ checked: isChecked, lines: itemLines });
      }

      const activeItems = items.filter((it) => !it.checked);
      const completedItems = items.filter((it) => it.checked);
      for (const it of activeItems.concat(completedItems)) {
        for (const l of it.lines) out.push(l);
      }
    }

    const joined = out.join(eol) + (hadTrailingEol ? eol : "");
    return {
      changed: joined !== raw,
      body: joined
    };
  }

  function handleCompletedTaskModeChanged() {
    if (appearanceState.completedTaskMode === "sink") {
      const sunk = sinkCompletedTasksInline(restorePreferredEol(textarea.value));
      if (sunk.changed) {
        textarea.value = sunk.body;
        updateTaskProgressBadge(textarea.value);
        hasPendingSave = true;
        void saveBodyNow().then(() => {
          if (isPreviewMode) {
            void renderMarkdownPreview(true, { persist: false });
          }
        });
        return;
      }
    }
    if (isPreviewMode) {
      if (lastRawPreviewHtml) {
        previewEl.innerHTML = lastRawPreviewHtml;
        decoratePreviewCheckboxes();
      } else {
        void renderMarkdownPreview(true, { persist: false });
      }
    }
  }

  function saveBodyNow() {
    if (!hasPendingSave) {
      return saveChain;
    }

    const runSave = async () => {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (!hasPendingSave) return true;
      const bodyToSave = restorePreferredEol(textarea.value);
      setStatus("保存中...", { persist: true });

      try {
        const result = await bridge.invoke(data.saveBodyIpcChannel, {
          fileKey: data.fileKey,
          filePath: data.filePath,
          visibleBody: bodyToSave,
          hiddenStickyControlsBlocks: data.hiddenStickyControlsBlocks
        });

        if (!result || result.ok !== true) {
          throw new Error(result?.error || "保存便签内容失败");
        }

        if (typeof result.frontmatter === "string") {
          data.frontmatter = result.frontmatter;
        }

        if (!hasPendingSave) {
          return true;
        }

        baseBody = bodyToSave;
        if (restorePreferredEol(textarea.value) === bodyToSave) {
          hasPendingSave = false;
          setStatus("已保存");
        } else {
          scheduleSave();
        }
        return true;
      } catch (error) {
        console.error("保存透明便签正文失败：", error);
        setStatus("保存失败", { isError: true });
        return false;
      }
    };

    const next = saveChain.then(runSave, runSave);
    saveChain = next.catch(() => false);
    return next;
  }

  function scheduleSave() {
    hasPendingSave = true;
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveBodyNow();
    }, saveDelay);
  }

  async function flushPendingSave() {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    return saveBodyNow();
  }

  async function saveAppearance(switchMode = false) {
    if (appearanceSaveTimer !== null) {
      clearTimeout(appearanceSaveTimer);
      appearanceSaveTimer = null;
    }

    try {
      const result = await bridge.invoke(data.ipcChannel, {
        appearance: appearanceState,
        fileKey: data.fileKey,
        filePath: data.filePath,
        sourceWindowBounds: bridge.readBounds(),
        switchMode: Boolean(switchMode)
      });

      if (!result || result.ok !== true) {
        throw new Error(result?.error || "保存便签外观设置失败");
      }

      if (typeof result.frontmatter === "string") {
        data.frontmatter = result.frontmatter;
      }
      if (result.appearance) {
        appearanceState = Object.assign({}, appearanceState, {
          color: result.appearance.color ?? appearanceState.color,
          backgroundOpacity: result.appearance.backgroundOpacity ?? appearanceState.backgroundOpacity,
          textTone: result.appearance.textTone ?? appearanceState.textTone,
          fontSize: result.appearance.fontSize ?? appearanceState.fontSize,
          lineHeight: result.appearance.lineHeight ?? appearanceState.lineHeight,
          completedTaskMode: result.appearance.completedTaskMode ?? appearanceState.completedTaskMode,
          autoPreviewOnBlur: typeof result.appearance.autoPreviewOnBlur === "boolean"
            ? result.appearance.autoPreviewOnBlur
            : appearanceState.autoPreviewOnBlur,
          useTransparentWindow: typeof result.appearance.useTransparentWindow === "boolean"
            ? result.appearance.useTransparentWindow
            : appearanceState.useTransparentWindow,
          pinMode: result.appearance.pinMode || pinModeState
        });
        applyAppearanceState();
        setPinModeUi(appearanceState.pinMode);
      }

      setStatus(result.switchToPopout ? "已切换窗口模式" : "外观已保存");
      return true;
    } catch (error) {
      console.error("保存透明便签外观失败：", error);
      setStatus("保存失败", { isError: true });
      return false;
    }
  }

  function scheduleAppearanceSave() {
    if (appearanceSaveTimer !== null) clearTimeout(appearanceSaveTimer);
    appearanceSaveTimer = setTimeout(() => {
      appearanceSaveTimer = null;
      void saveAppearance(false);
    }, appearanceSaveDelay);
  }

  async function flushPendingAppearanceSave() {
    if (appearanceSaveTimer !== null) {
      clearTimeout(appearanceSaveTimer);
      appearanceSaveTimer = null;
      await saveAppearance(false);
    }
  }

  async function applyPinMode(nextMode) {
    if (isPinTogglePending) return false;
    const prevMode = pinModeState;
    isPinTogglePending = true;
    pinButton.disabled = true;
    setPinModeUi(nextMode);

    try {
      await flushPendingSave();
      const result = await bridge.invoke(data.pinModeIpcChannel, {
        fileKey: data.fileKey,
        filePath: data.filePath,
        pinMode: nextMode
      });

      if (result && result.ok === false) {
        setPinModeUi(prevMode);
        setStatus("层级切换失败", { isError: true });
        return false;
      }

      if (result && result.pinMode) {
        setPinModeUi(result.pinMode);
      }
      if (result && typeof result.frontmatter === "string") {
        data.frontmatter = result.frontmatter;
      }
      setStatus(describePinMode(pinModeState));
      return true;
    } catch (error) {
      console.warn("切换便签窗口层级失败：", error);
      setPinModeUi(prevMode);
      setStatus("层级切换失败", { isError: true });
      return false;
    } finally {
      isPinTogglePending = false;
      pinButton.disabled = false;
    }
  }

  const TASK_PROGRESS_LINE_RE = /^[ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+\\[([^\\]]?)\\](?=[ \\t]|$)/;
  let lastProgressBadgeText = null;

  function isFenceClosingLine(line, fenceChar, minCount) {
    let i = 0;
    const len = line.length;
    while (i < len && (line[i] === " " || line[i] === "\\t")) i += 1;
    let count = 0;
    while (i < len && line[i] === fenceChar) {
      count += 1;
      i += 1;
    }
    if (count < minCount) return false;
    while (i < len && (line[i] === " " || line[i] === "\\t")) i += 1;
    return i === len;
  }

  function updateTaskProgressBadge(bodyText) {
    if (!progressBadgeEl) return;
    const src = String(bodyText ?? "");
    const len = src.length;
    const backtick = String.fromCharCode(96);
    let activeFenceChar = null;
    let activeFenceLen = 0;
    let total = 0;
    let completed = 0;
    let pos = 0;

    while (pos <= len) {
      let end = src.indexOf("\\n", pos);
      if (end === -1) end = len;
      const lineEnd = end > pos && src[end - 1] === "\\r" ? end - 1 : end;
      const line = src.slice(pos, lineEnd);
      pos = end + 1;

      if (activeFenceChar !== null) {
        if (isFenceClosingLine(line, activeFenceChar, activeFenceLen)) {
          activeFenceChar = null;
          activeFenceLen = 0;
        }
        if (end === len) break;
        continue;
      }

      let ti = 0;
      while (ti < line.length && (line[ti] === " " || line[ti] === "\\t")) ti += 1;
      const firstCh = line[ti];
      if ((firstCh === backtick || firstCh === "~") && line[ti + 1] === firstCh && line[ti + 2] === firstCh) {
        let fLen = 3;
        while (line[ti + fLen] === firstCh) fLen += 1;
        activeFenceChar = firstCh;
        activeFenceLen = fLen;
        if (end === len) break;
        continue;
      }

      if (firstCh === "-" || firstCh === "*" || firstCh === "+" || (firstCh >= "0" && firstCh <= "9")) {
        const taskMatch = TASK_PROGRESS_LINE_RE.exec(line);
        if (taskMatch) {
          total += 1;
          const mark = taskMatch[1];
          if (mark === "x" || mark === "X") {
            completed += 1;
          }
        }
      }
      if (end === len) break;
    }

    const nextText = total > 0 ? completed + "/" + total : "";
    if (nextText !== lastProgressBadgeText) {
      lastProgressBadgeText = nextText;
      progressBadgeEl.textContent = nextText;
      progressBadgeEl.title = total > 0 ? "已完成 " + completed + " / 共 " + total + " 项待办" : "";
    }
  }

  function persistPreviewModePreference(nextPreview) {
    if (!data.previewModeIpcChannel) return;
    void bridge.invoke(data.previewModeIpcChannel, {
      fileKey: data.fileKey,
      filePath: data.filePath,
      previewMode: Boolean(nextPreview)
    }).then((res) => {
      if (res && typeof res.frontmatter === "string") {
        data.frontmatter = res.frontmatter;
      }
    }).catch(() => {});
  }

  function setPreviewModeUi(nextPreview) {
    isPreviewMode = Boolean(nextPreview);
    document.body.classList.toggle("is-preview-mode", isPreviewMode);
    if (previewButton) {
      previewButton.innerHTML = isPreviewMode ? icons.edit : icons.preview;
      const tip = isPreviewMode ? "切换到编辑 (Ctrl+E)" : "切换到预览 (Ctrl+E)";
      previewButton.title = tip;
      previewButton.setAttribute("aria-label", tip);
      previewButton.setAttribute("data-tooltip", isPreviewMode ? "编辑 (Ctrl+E)" : "预览 (Ctrl+E)");
      previewButton.setAttribute("aria-pressed", isPreviewMode ? "true" : "false");
    }
  }

  function setPreviewHtmlAndDecorate(rawHtml) {
    lastRawPreviewHtml = String(rawHtml ?? "");
    previewEl.innerHTML = lastRawPreviewHtml;
    decoratePreviewCheckboxes();
  }

  function decoratePreviewCheckboxes() {
    const checkboxes = previewEl.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach((box, idx) => {
      if (!box.hasAttribute("data-sticky-task-index")) {
        box.setAttribute("data-sticky-task-index", String(idx));
      }
      box.disabled = false;
      const li = box.closest("li");
      if (li) {
        li.classList.add("task-list-item");
        li.classList.toggle("is-checked", Boolean(box.checked));
      }
    });

    // completedTaskMode === "collapse": 将已完成待办收纳进底部可展开/收起折叠抽屉（展开后仍可直接取消勾选）
    const existingDrawer = previewEl.querySelector(".sticky-completed-drawer");
    if (existingDrawer) existingDrawer.remove();

    if (appearanceState.completedTaskMode === "collapse") {
      const allCheckedItems = Array.from(
        previewEl.querySelectorAll("li.task-list-item.is-checked")
      ).filter((li) => {
        if (li.parentElement?.closest("li.task-list-item.is-checked")) {
          return false;
        }
        // 跳过包含未完成子任务的已完成父项，避免把未完成子任务藏进折叠抽屉
        try {
          if (li.querySelector("li.task-list-item:not(.is-checked)")) {
            return false;
          }
        } catch (_) {}
        const descendantTasks = li.querySelectorAll("li.task-list-item");
        for (const sub of descendantTasks) {
          if (!sub.classList.contains("is-checked")) {
            return false;
          }
        }
        return true;
      });

      if (allCheckedItems.length > 0) {
        const drawer = document.createElement("div");
        drawer.className = "sticky-completed-drawer";
        drawer.dataset.expanded = isCompletedDrawerExpanded ? "true" : "false";

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "completed-collapse-toggle";
        toggleBtn.setAttribute("aria-expanded", isCompletedDrawerExpanded ? "true" : "false");
        toggleBtn.innerHTML =
          '<span class="completed-collapse-chevron">▸</span>' +
          '<span class="completed-collapse-label">已完成 ' + allCheckedItems.length + " 项</span>";

        const drawerList = document.createElement("ul");
        drawerList.className = "sticky-completed-drawer-list contains-task-list";

        toggleBtn.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          isCompletedDrawerExpanded = !isCompletedDrawerExpanded;
          drawer.dataset.expanded = isCompletedDrawerExpanded ? "true" : "false";
          toggleBtn.setAttribute("aria-expanded", isCompletedDrawerExpanded ? "true" : "false");
        });

        for (const li of allCheckedItems) {
          const parentList = li.parentElement;
          drawerList.appendChild(li);
          if (parentList && (parentList.tagName === "UL" || parentList.tagName === "OL")) {
            if (parentList.children.length === 0) {
              parentList.classList.add("is-empty-task-list");
            }
          }
        }

        drawer.appendChild(toggleBtn);
        drawer.appendChild(drawerList);
        previewEl.appendChild(drawer);
      }
    }
  }

  function switchFromPreviewToEdit() {
    if (!isPreviewMode || collapsedState) return;
    const maxPreviewScroll = Math.max(1, previewEl.scrollHeight - previewEl.clientHeight);
    const scrollRatio = previewEl.scrollTop / maxPreviewScroll;
    setPreviewModeUi(false);
    persistPreviewModePreference(false);
    textarea.focus();
    const maxEditorScroll = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
    textarea.scrollTop = Math.round(maxEditorScroll * scrollRatio);
  }

  async function renderMarkdownPreview(forceShow = false, options = {}) {
    const shouldPersist = options.persist !== false;
    if (isPreviewTogglePending) {
      if (forceShow || !isPreviewMode) {
        pendingPreviewRerender = true;
        if (shouldPersist) pendingPreviewPersist = true;
      }
      return false;
    }
    if (isPreviewMode && !forceShow) {
      switchFromPreviewToEdit();
      return true;
    }

    isPreviewTogglePending = true;
    if (previewButton) previewButton.disabled = true;

    try {
      if (appearanceState.completedTaskMode === "sink") {
        const sunk = sinkCompletedTasksInline(restorePreferredEol(textarea.value));
        if (sunk.changed) {
          textarea.value = sunk.body;
          updateTaskProgressBadge(textarea.value);
          hasPendingSave = true;
        }
      }
      await flushPendingSave();

      const requestId = "preview-" + Date.now() + "-" + Math.random().toString(36).slice(2);
      return await new Promise((resolve) => {
        let settled = false;
        let off = () => {};
        const timer = setTimeout(() => {
          finish(false);
        }, 5000);

        const finish = (ok) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          off();
          if (!ok && !forceShow) setPreviewModeUi(false);
          resolve(ok);
        };

        off = bridge.on(data.renderMarkdownResultIpcChannel, (payload) => {
          if (!payload || payload.requestId !== requestId) return;
          if (payload.ok === true && typeof payload.html === "string") {
            setPreviewHtmlAndDecorate(payload.html);
            setPreviewModeUi(true);
            if (shouldPersist) persistPreviewModePreference(true);
            finish(true);
            return;
          }
          setStatus("渲染预览失败", { isError: true });
          finish(false);
        });

        void bridge.invoke(data.renderMarkdownIpcChannel, {
          requestId,
          fileKey: data.fileKey,
          filePath: data.filePath
        }).catch(() => finish(false));
      });
    } finally {
      isPreviewTogglePending = false;
      if (previewButton) previewButton.disabled = false;
      if (pendingPreviewRerender) {
        const nextPersist = pendingPreviewPersist;
        pendingPreviewRerender = false;
        pendingPreviewPersist = false;
        void renderMarkdownPreview(true, { persist: nextPersist });
      }
    }
  }

  // 预览态单击正文非交互区域无感切入编辑态（排除 checkbox / 链接 / 按钮 / 折叠抽屉头 / 代码复制按钮 / 拖拽选字）
  previewEl.addEventListener("pointerdown", (event) => {
    previewPointerDownPoint = { x: event.clientX, y: event.clientY };
  });

  if (contentStage) {
    contentStage.addEventListener("click", (event) => {
      if (!isPreviewMode || collapsedState || isAppearanceOverlayOpen()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target &&
        target.closest(
          'input[type="checkbox"], input, a, button, select, label, summary, .completed-collapse-toggle, .copy-code-button, [data-no-edit-switch]'
        )
      ) {
        return;
      }

      if (previewPointerDownPoint) {
        const movedDist = Math.hypot(
          event.clientX - previewPointerDownPoint.x,
          event.clientY - previewPointerDownPoint.y
        );
        if (movedDist > 5) return;
      }

      const selectionText = window.getSelection ? String(window.getSelection()?.toString() || "") : "";
      if (selectionText.trim().length > 0) {
        return;
      }

      switchFromPreviewToEdit();
    });
  }

  // 失焦可选自动回预览 (autoPreviewOnBlur)
  function scheduleAutoPreviewOnBlurCheck() {
    if (!appearanceState.autoPreviewOnBlur || isPreviewMode || collapsedState) return;
    if (blurPreviewTimer !== null) clearTimeout(blurPreviewTimer);
    blurPreviewTimer = setTimeout(() => {
      blurPreviewTimer = null;
      if (!appearanceState.autoPreviewOnBlur || isPreviewMode || collapsedState) return;
      if (isAppearanceOverlayOpen() || resizeDragState || transparentDragState) return;
      const active = document.activeElement;
      if (
        active &&
        active !== document.body &&
        active !== document.documentElement &&
        (active === textarea ||
          active.closest?.(".sticky-transparent-appearance-overlay, .sticky-bottom-dock, .sticky-transparent-header, .sticky-sync-banner"))
      ) {
        return;
      }
      void renderMarkdownPreview(true);
    }, 130);
  }

  textarea.addEventListener("blur", scheduleAutoPreviewOnBlurCheck);
  window.addEventListener("blur", () => {
    requestTransparentDragStop();
    stopResizeGripDrag();
    if (!appearanceState.autoPreviewOnBlur || isPreviewMode || collapsedState || isAppearanceOverlayOpen()) {
      return;
    }
    void renderMarkdownPreview(true);
  });

  // 三路行级智能合并器（与 src/sync-coordinator.ts 槽位级 LCS 合并算法严格对齐）
  function detectPreferredEolFromSources(a, b, c) {
    const sources = [a, b, c];
    for (const src of sources) {
      if (src.includes("\\r\\n")) return "\\r\\n";
      if (src.includes("\\r")) return "\\r";
    }
    return "\\n";
  }

  function parseLogicalLines(text) {
    if (!text) return { lines: [], hasTrailingNewline: false };
    const normalized = normalizeLineEndings(text);
    const hasTrailingNewline = normalized.endsWith("\\n");
    const stripped = hasTrailingNewline ? normalized.slice(0, -1) : normalized;
    return {
      lines: stripped.split("\\n"),
      hasTrailingNewline
    };
  }

  function arraysEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function computeLcsAnchors(baseLines, targetLines) {
    const n = baseLines.length;
    const m = targetLines.length;
    if (n === 0 || m === 0) return [];
    let start = 0;
    while (start < n && start < m && baseLines[start] === targetLines[start]) {
      start += 1;
    }
    let suffix = 0;
    while (
      suffix < n - start &&
      suffix < m - start &&
      baseLines[n - 1 - suffix] === targetLines[m - 1 - suffix]
    ) {
      suffix += 1;
    }

    const anchors = [];
    for (let i = 0; i < start; i += 1) {
      anchors.push([i, i]);
    }

    const midN = n - start - suffix;
    const midM = m - start - suffix;
    if (midN > 0 && midM > 0 && midN * midM <= 160000) {
      const stride = midM + 1;
      const totalCells = (midN + 1) * stride;
      const dp =
        typeof Int32Array === "function"
          ? new Int32Array(totalCells)
          : new Array(totalCells).fill(0);
      for (let i = midN - 1; i >= 0; i -= 1) {
        const rowOff = i * stride;
        const nextRowOff = (i + 1) * stride;
        const bLine = baseLines[start + i];
        for (let j = midM - 1; j >= 0; j -= 1) {
          if (bLine === targetLines[start + j]) {
            dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
          } else {
            const down = dp[nextRowOff + j];
            const right = dp[rowOff + j + 1];
            dp[rowOff + j] = down >= right ? down : right;
          }
        }
      }
      let i = 0;
      let j = 0;
      while (i < midN && j < midM) {
        if (baseLines[start + i] === targetLines[start + j]) {
          anchors.push([start + i, start + j]);
          i += 1;
          j += 1;
        } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
          i += 1;
        } else {
          j += 1;
        }
      }
    }

    for (let k = suffix - 1; k >= 0; k -= 1) {
      anchors.push([n - 1 - k, m - 1 - k]);
    }
    return anchors;
  }

  function extractDiffLines(base, target, matches) {
    const matchedBase = new Set();
    const matchedTarget = new Set();
    for (const pair of matches) {
      matchedBase.add(pair[0]);
      matchedTarget.add(pair[1]);
    }
    const removed = [];
    for (let i = 0; i < base.length; i += 1) {
      if (!matchedBase.has(i) && base[i].trim().length > 0) removed.push(base[i]);
    }
    const added = [];
    for (let j = 0; j < target.length; j += 1) {
      if (!matchedTarget.has(j) && target[j].trim().length > 0) added.push(target[j]);
    }
    return { added, removed };
  }

  function stripListTaskPrefix(line) {
    return line
      .trim()
      .replace(/^(?:[-*+]|\\d+[.)])[ \\t]+(?:\\[[^\\]]?\\](?=[ \\t]|$)[ \\t]*)?/, "")
      .trim();
  }

  function scoreLineSimilarity(baseLine, candidateLine) {
    if (baseLine === candidateLine) return 1;
    const baseCore = stripListTaskPrefix(baseLine);
    const candidateCore = stripListTaskPrefix(candidateLine);
    if (baseCore.length > 0 && baseCore === candidateCore) return 0.95;
    if (
      baseCore.length > 0 &&
      candidateCore.length > 0 &&
      (candidateCore.includes(baseCore) || baseCore.includes(candidateCore))
    ) {
      return 0.6;
    }
    return 0;
  }

  function buildSlotIntervals(base, target, matches) {
    const baseLength = base.length;
    const intervals = [];
    const anchors = [[-1, -1]].concat(matches, [[baseLength, target.length]]);

    for (let k = 0; k < anchors.length - 1; k += 1) {
      const bPrev = anchors[k][0];
      const tPrev = anchors[k][1];
      const bNext = anchors[k + 1][0];
      const tNext = anchors[k + 1][1];
      const bStart = bPrev + 1;
      const bEnd = bNext - 1;
      const bCount = bEnd - bStart + 1;
      const rep = target.slice(tPrev + 1, tNext);

      if (bStart > bEnd) {
        if (rep.length > 0) {
          const gapSlot = 2 * bNext;
          intervals.push({
            startSlot: gapSlot,
            endSlot: gapSlot,
            pureInsert: true,
            rep
          });
        }
      } else if (rep.length > bCount) {
        let headScore = 0;
        let tailScore = 0;
        const offset = rep.length - bCount;
        for (let idx = 0; idx < bCount; idx += 1) {
          headScore += scoreLineSimilarity(base[bStart + idx], rep[idx]);
          tailScore += scoreLineSimilarity(base[bStart + idx], rep[offset + idx]);
        }

        if (tailScore > headScore) {
          const leadingGapSlot = 2 * bStart;
          intervals.push({
            startSlot: leadingGapSlot,
            endSlot: leadingGapSlot,
            pureInsert: true,
            rep: rep.slice(0, offset)
          });
          intervals.push({
            startSlot: 2 * bStart + 1,
            endSlot: 2 * bEnd + 1,
            pureInsert: false,
            rep: rep.slice(offset)
          });
        } else {
          intervals.push({
            startSlot: 2 * bStart + 1,
            endSlot: 2 * bEnd + 1,
            pureInsert: false,
            rep: rep.slice(0, bCount)
          });
          const trailingGapSlot = 2 * (bEnd + 1);
          intervals.push({
            startSlot: trailingGapSlot,
            endSlot: trailingGapSlot,
            pureInsert: true,
            rep: rep.slice(bCount)
          });
        }
      } else {
        intervals.push({
          startSlot: 2 * bStart + 1,
          endSlot: 2 * bEnd + 1,
          pureInsert: false,
          rep
        });
      }
    }

    return intervals;
  }

  function reconstructSideClusterLines(base, clusterStart, clusterEnd, sideIntervals) {
    const out = [];
    const byStart = new Map();
    for (const iv of sideIntervals) {
      byStart.set(iv.startSlot, iv);
    }
    let slot = clusterStart;
    while (slot <= clusterEnd) {
      const iv = byStart.get(slot);
      if (iv) {
        for (const l of iv.rep) out.push(l);
        slot = iv.endSlot + 1;
        continue;
      }
      if (slot % 2 === 1) {
        out.push(base[(slot - 1) >> 1]);
      }
      slot += 1;
    }
    return out;
  }

  function mergeConcurrentInsertions(localLines, remoteLines) {
    const merged = localLines.slice();
    const existingNonEmpty = new Set();
    for (const line of localLines) {
      const trimmed = line.trim();
      if (trimmed.length > 0) existingNonEmpty.add(trimmed);
    }
    for (const line of remoteLines) {
      const trimmed = line.trim();
      if (trimmed.length > 0) {
        if (existingNonEmpty.has(trimmed)) continue;
        existingNonEmpty.add(trimmed);
        merged.push(line);
      } else if (merged.length > 0 && merged[merged.length - 1].trim().length > 0) {
        merged.push(line);
      }
    }
    return merged;
  }

  function mergeExternalMarkdownUpdateInline(params) {
    const rawBase = String(params.baseBody ?? "");
    const rawLocal = String(params.currentEditorBody ?? "");
    const rawIncoming = String(params.incomingBody ?? "");

    const normBase = normalizeLineEndings(rawBase);
    const normLocal = normalizeLineEndings(rawLocal);
    const normExt = normalizeLineEndings(rawIncoming);

    const emptySummary = {
      externalAdded: [],
      externalRemoved: [],
      localAdded: [],
      localRemoved: [],
      conflictLines: []
    };

    if (normExt === normLocal || normExt === normBase) {
      return { status: "noop", mergedBody: rawLocal, summary: emptySummary };
    }

    const parsedBase = parseLogicalLines(rawBase);
    const parsedLocal = parseLogicalLines(rawLocal);
    const parsedRemote = parseLogicalLines(rawIncoming);

    const matchBL = computeLcsAnchors(parsedBase.lines, parsedLocal.lines);
    const matchBR = computeLcsAnchors(parsedBase.lines, parsedRemote.lines);

    const localDiff = extractDiffLines(parsedBase.lines, parsedLocal.lines, matchBL);
    const remoteDiff = extractDiffLines(parsedBase.lines, parsedRemote.lines, matchBR);

    if (normLocal === normBase) {
      return {
        status: "auto_apply",
        mergedBody: rawIncoming,
        summary: {
          externalAdded: remoteDiff.added,
          externalRemoved: remoteDiff.removed,
          localAdded: [],
          localRemoved: [],
          conflictLines: []
        }
      };
    }

    const isTaskOrListOrBlank = (line) =>
      line.trim().length === 0 ||
      TASK_LINE_REGEX.test(line) ||
      /^[ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+/.test(line);

    if (
      parsedBase.lines.length === 0 &&
      parsedLocal.lines.length > 0 &&
      parsedRemote.lines.length > 0 &&
      (!parsedLocal.lines.every(isTaskOrListOrBlank) ||
        !parsedRemote.lines.every(isTaskOrListOrBlank))
    ) {
      const cSet = [];
      for (const l of parsedLocal.lines.concat(parsedRemote.lines)) {
        if (l.trim() && !cSet.includes(l)) cSet.push(l);
      }
      return {
        status: "conflict",
        mergedBody: rawLocal,
        summary: {
          externalAdded: remoteDiff.added,
          externalRemoved: remoteDiff.removed,
          localAdded: localDiff.added,
          localRemoved: localDiff.removed,
          conflictLines: cSet
        }
      };
    }

    const baseLen = parsedBase.lines.length;
    const maxSlot = 2 * baseLen;
    const localIntervals = buildSlotIntervals(parsedBase.lines, parsedLocal.lines, matchBL);
    const remoteIntervals = buildSlotIntervals(parsedBase.lines, parsedRemote.lines, matchBR);

    const mergedLines = [];
    const conflictLineSet = new Set();
    let hasConflict = false;
    let lPtr = 0;
    let rPtr = 0;
    let slot = 0;

    while (slot <= maxSlot) {
      while (lPtr < localIntervals.length && localIntervals[lPtr].endSlot < slot) lPtr += 1;
      while (rPtr < remoteIntervals.length && remoteIntervals[rPtr].endSlot < slot) rPtr += 1;

      const activeL =
        lPtr < localIntervals.length && localIntervals[lPtr].startSlot <= slot
          ? localIntervals[lPtr]
          : null;
      const activeR =
        rPtr < remoteIntervals.length && remoteIntervals[rPtr].startSlot <= slot
          ? remoteIntervals[rPtr]
          : null;

      if (!activeL && !activeR) {
        if (slot % 2 === 1) {
          mergedLines.push(parsedBase.lines[(slot - 1) >> 1]);
        }
        slot += 1;
        continue;
      }

      const clusterStart = slot;
      let clusterEnd = Math.max(
        activeL ? activeL.endSlot : slot,
        activeR ? activeR.endSlot : slot
      );

      let expanded = true;
      while (expanded) {
        expanded = false;
        for (let i = lPtr; i < localIntervals.length; i += 1) {
          const iv = localIntervals[i];
          if (iv.startSlot > clusterEnd) break;
          if (iv.endSlot > clusterEnd) {
            clusterEnd = iv.endSlot;
            expanded = true;
          }
        }
        for (let j = rPtr; j < remoteIntervals.length; j += 1) {
          const iv = remoteIntervals[j];
          if (iv.startSlot > clusterEnd) break;
          if (iv.endSlot > clusterEnd) {
            clusterEnd = iv.endSlot;
            expanded = true;
          }
        }
      }

      const clusterLocal = [];
      for (let i = lPtr; i < localIntervals.length; i += 1) {
        if (localIntervals[i].startSlot > clusterEnd) break;
        if (localIntervals[i].endSlot >= clusterStart) clusterLocal.push(localIntervals[i]);
      }

      const clusterRemote = [];
      for (let j = rPtr; j < remoteIntervals.length; j += 1) {
        if (remoteIntervals[j].startSlot > clusterEnd) break;
        if (remoteIntervals[j].endSlot >= clusterStart) clusterRemote.push(remoteIntervals[j]);
      }

      if (clusterRemote.length === 0) {
        for (const l of reconstructSideClusterLines(parsedBase.lines, clusterStart, clusterEnd, clusterLocal)) {
          mergedLines.push(l);
        }
      } else if (clusterLocal.length === 0) {
        for (const l of reconstructSideClusterLines(parsedBase.lines, clusterStart, clusterEnd, clusterRemote)) {
          mergedLines.push(l);
        }
      } else if (
        clusterStart === clusterEnd &&
        clusterStart % 2 === 0 &&
        clusterLocal.length === 1 &&
        clusterRemote.length === 1 &&
        clusterLocal[0].pureInsert &&
        clusterRemote[0].pureInsert
      ) {
        for (const l of mergeConcurrentInsertions(clusterLocal[0].rep, clusterRemote[0].rep)) {
          mergedLines.push(l);
        }
      } else {
        const localClusterLines = reconstructSideClusterLines(
          parsedBase.lines,
          clusterStart,
          clusterEnd,
          clusterLocal
        );
        const remoteClusterLines = reconstructSideClusterLines(
          parsedBase.lines,
          clusterStart,
          clusterEnd,
          clusterRemote
        );

        if (arraysEqual(localClusterLines, remoteClusterLines)) {
          for (const l of localClusterLines) mergedLines.push(l);
        } else {
          hasConflict = true;
          const candidates = localClusterLines.concat(remoteClusterLines);
          let addedAny = false;
          for (const line of candidates) {
            if (line.trim().length > 0) {
              conflictLineSet.add(line);
              addedAny = true;
            }
          }
          if (!addedAny) {
            for (let s = clusterStart; s <= clusterEnd; s += 1) {
              if (s % 2 === 1) {
                const baseLine = parsedBase.lines[(s - 1) >> 1];
                if (baseLine.trim().length > 0) conflictLineSet.add(baseLine);
              }
            }
          }
        }
      }

      slot = clusterEnd + 1;
    }

    const summary = {
      externalAdded: remoteDiff.added,
      externalRemoved: remoteDiff.removed,
      localAdded: localDiff.added,
      localRemoved: localDiff.removed,
      conflictLines: Array.from(conflictLineSet)
    };

    if (hasConflict) {
      return {
        status: "conflict",
        mergedBody: rawLocal,
        summary
      };
    }

    const eol = detectPreferredEolFromSources(rawIncoming, rawBase, rawLocal);
    const keepTrailingNewline =
      mergedLines.length > 0 &&
      (parsedRemote.hasTrailingNewline || parsedLocal.hasTrailingNewline);
    const mergedBody =
      mergedLines.join(eol) + (keepTrailingNewline ? eol : "");

    return {
      status: "auto_merged",
      mergedBody,
      summary
    };
  }

  function renderConflictDiffSummary(summary) {
    if (!syncDiffPanel) return;
    syncDiffPanel.innerHTML = "";
    const addSection = (title, items, cls, prefix) => {
      if (!items || items.length === 0) return;
      const header = document.createElement("div");
      header.className = "sticky-sync-diff-group-title";
      header.textContent = title;
      syncDiffPanel.appendChild(header);
      for (const line of items.slice(0, 8)) {
        const row = document.createElement("div");
        row.className = "sticky-sync-diff-line " + cls;
        row.textContent = prefix + " " + line;
        syncDiffPanel.appendChild(row);
      }
    };

    addSection("同位置冲突行：", summary?.conflictLines, "is-conflict", "!");
    addSection("外部新增 / 修改：", summary?.externalAdded, "is-ext-add", "+");
    addSection("外部删除 / 原文：", summary?.externalRemoved, "is-remove", "-");
    addSection("本地新增 / 修改：", summary?.localAdded, "is-local-add", "+");
    addSection("本地删除 / 原文：", summary?.localRemoved, "is-remove", "-");

    if (!syncDiffPanel.children.length) {
      const fallback = document.createElement("div");
      fallback.className = "sticky-sync-diff-line";
      fallback.textContent = "外部与本地在同一行存在不同修改，请选择载入最新或保留本地。";
      syncDiffPanel.appendChild(fallback);
    }
  }

  function closeConflictBanner() {
    pendingExternalSync = null;
    pendingConflictSummary = null;
    syncBanner.classList.remove("is-visible");
    if (syncDiffPanel) {
      syncDiffPanel.classList.remove("is-open");
      syncDiffPanel.innerHTML = "";
    }
    if (syncDiffBtn) {
      syncDiffBtn.textContent = "查看改动摘要";
    }
  }

  function applyExternalSyncPayload(payload) {
    if (!payload) return;
    data.frontmatter = payload.frontmatter ?? data.frontmatter;
    if (Array.isArray(payload.hiddenStickyControlsBlocks)) {
      data.hiddenStickyControlsBlocks = payload.hiddenStickyControlsBlocks;
    }
    if (payload.appearance) {
      if (typeof payload.appearance.expandedHeight === "number" && payload.appearance.expandedHeight >= MIN_HEIGHT) {
        expandedHeightState = Math.round(payload.appearance.expandedHeight);
      }
      if (typeof payload.appearance.collapsed === "boolean" && payload.appearance.collapsed !== collapsedState) {
        setCollapsedUi(payload.appearance.collapsed);
      }
      appearanceState = Object.assign({}, appearanceState, {
        color: payload.appearance.color ?? appearanceState.color,
        backgroundOpacity: payload.appearance.backgroundOpacity ?? appearanceState.backgroundOpacity,
        textTone: payload.appearance.textTone ?? appearanceState.textTone,
        fontSize: payload.appearance.fontSize ?? appearanceState.fontSize,
        lineHeight: payload.appearance.lineHeight ?? appearanceState.lineHeight,
        completedTaskMode: payload.appearance.completedTaskMode ?? appearanceState.completedTaskMode,
        autoPreviewOnBlur: typeof payload.appearance.autoPreviewOnBlur === "boolean"
          ? payload.appearance.autoPreviewOnBlur
          : appearanceState.autoPreviewOnBlur,
        useTransparentWindow: typeof payload.appearance.useTransparentWindow === "boolean"
          ? payload.appearance.useTransparentWindow
          : appearanceState.useTransparentWindow,
        pinMode: payload.pinMode || payload.appearance.pinMode || pinModeState
      });
      applyAppearanceState({ refreshTasks: true });
      setPinModeUi(appearanceState.pinMode);
    }

    const incomingBody = String(payload.visibleBody ?? "");
    const mergeResult = mergeExternalMarkdownUpdateInline({
      baseBody,
      currentEditorBody: restorePreferredEol(textarea.value),
      incomingBody,
      hasPendingLocalSave: hasPendingSave
    });

    if (mergeResult.status === "noop") {
      if (normalizeLineEndings(incomingBody) === normalizeLineEndings(textarea.value)) {
        updatePreferredEol(incomingBody);
        baseBody = incomingBody;
        closeConflictBanner();
        updateTaskProgressBadge(textarea.value);
        if (isPreviewMode && typeof payload.renderedHtml === "string") {
          setPreviewHtmlAndDecorate(payload.renderedHtml);
        }
      }
      return;
    }

    if (mergeResult.status === "auto_apply") {
      updatePreferredEol(incomingBody);
      textarea.value = incomingBody;
      baseBody = incomingBody;
      updateTaskProgressBadge(incomingBody);
      closeConflictBanner();
      if (isPreviewMode) {
        if (typeof payload.renderedHtml === "string") {
          setPreviewHtmlAndDecorate(payload.renderedHtml);
        } else {
          void renderMarkdownPreview(true, { persist: false });
        }
      }
      setStatus("已热同步");
      return;
    }

    if (mergeResult.status === "auto_merged") {
      // 无冲突并发改动（如外部工具追加待办 + 本地输入）：静默合并写回，浮现 2 秒轻提示，绝不弹冲突黄条
      const prevStart = textarea.selectionStart;
      const prevEnd = textarea.selectionEnd;
      const wasActive = document.activeElement === textarea;

      closeConflictBanner();
      updatePreferredEol(mergeResult.mergedBody);
      baseBody = incomingBody;
      textarea.value = mergeResult.mergedBody;
      if (wasActive && typeof prevStart === "number" && typeof prevEnd === "number") {
        const clampedStart = Math.min(textarea.value.length, prevStart);
        const clampedEnd = Math.min(textarea.value.length, prevEnd);
        textarea.setSelectionRange(clampedStart, clampedEnd);
      }
      updateTaskProgressBadge(textarea.value);
      showSmartMergeToast("已智能合并外部更新");
      hasPendingSave = true;
      void flushPendingSave().then(() => {
        if (isPreviewMode) {
          void renderMarkdownPreview(true, { persist: false });
        }
      });
      return;
    }

    // 同一行发生实质冲突：展示非破坏性黄条与可展开改动摘要
    pendingExternalSync = payload;
    pendingConflictSummary = mergeResult.summary;
    renderConflictDiffSummary(mergeResult.summary);
    syncBanner.classList.add("is-visible");
    setStatus("检测到同位置冲突");
  }

  bridge.on(data.externalSyncIpcChannel, (payload) => {
    applyExternalSyncPayload(payload);
  });

  syncReloadBtn.addEventListener("click", () => {
    if (!pendingExternalSync) {
      closeConflictBanner();
      return;
    }
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    hasPendingSave = false;
    const payload = pendingExternalSync;
    closeConflictBanner();
    updatePreferredEol(payload.visibleBody);
    textarea.value = payload.visibleBody;
    baseBody = payload.visibleBody;
    updateTaskProgressBadge(payload.visibleBody);
    if (isPreviewMode) {
      if (typeof payload.renderedHtml === "string") {
        setPreviewHtmlAndDecorate(payload.renderedHtml);
      } else {
        void renderMarkdownPreview(true, { persist: false });
      }
    }
    setStatus("已载入最新");
  });

  syncKeepBtn.addEventListener("click", () => {
    if (pendingExternalSync && typeof pendingExternalSync.visibleBody === "string") {
      baseBody = pendingExternalSync.visibleBody;
    }
    closeConflictBanner();
    scheduleSave();
  });

  if (syncDiffBtn && syncDiffPanel) {
    syncDiffBtn.addEventListener("click", () => {
      const nextOpen = !syncDiffPanel.classList.contains("is-open");
      if (nextOpen && pendingConflictSummary) {
        renderConflictDiffSummary(pendingConflictSummary);
      }
      syncDiffPanel.classList.toggle("is-open", nextOpen);
      syncDiffBtn.textContent = nextOpen ? "收起摘要" : "查看改动摘要";
    });
  }

  previewEl.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== "checkbox") {
      return;
    }
    const rawIndex = target.getAttribute("data-sticky-task-index");
    const taskIndex = rawIndex !== null ? Number.parseInt(rawIndex, 10) : -1;
    if (!Number.isInteger(taskIndex) || taskIndex < 0) return;

    const checked = Boolean(target.checked);
    const li = target.closest("li");
    if (li) li.classList.toggle("is-checked", checked);

    void bridge.invoke(data.toggleTaskIpcChannel, {
      fileKey: data.fileKey,
      filePath: data.filePath,
      taskIndex,
      checked,
      completedTaskMode: appearanceState.completedTaskMode
    }).then((result) => {
      if (result && result.ok === true) {
        const nextBody =
          typeof result.visibleBody === "string"
            ? result.visibleBody
            : restorePreferredEol(textarea.value);
        updatePreferredEol(nextBody);
        textarea.value = nextBody;
        baseBody = nextBody;
        hasPendingSave = false;
        updateTaskProgressBadge(nextBody);

        if (typeof result.html === "string") {
          setPreviewHtmlAndDecorate(result.html);
        } else if (isPreviewMode) {
          void renderMarkdownPreview(true, { persist: false });
        }
        setStatus("已保存");
      } else {
        target.checked = !checked;
        if (li) li.classList.toggle("is-checked", !checked);
        setStatus("更新待办状态失败", { isError: true });
      }
    }).catch(() => {
      target.checked = !checked;
      if (li) li.classList.toggle("is-checked", !checked);
      setStatus("更新待办状态失败", { isError: true });
    });
  });

  // 全局快捷键：Ctrl+E 切换预览/编辑；Esc 关闭弹层/快加栏或切回预览态
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "e") {
      if (collapsedState) return;
      event.preventDefault();
      if (isPreviewMode) {
        switchFromPreviewToEdit();
      } else {
        void renderMarkdownPreview(true);
      }
      return;
    }

    if (event.key === "Escape" && !event.isComposing) {
      if (isAppearanceOverlayOpen()) {
        event.preventDefault();
        appearanceOverlay.classList.remove("is-open");
        void flushPendingAppearanceSave();
        return;
      }
      if (document.activeElement === quickAddInput) {
        event.preventDefault();
        quickAddInput.blur();
        if (!quickAddInput.value.trim()) setQuickAddOpen(false);
        return;
      }
      if (!isPreviewMode && !collapsedState) {
        event.preventDefault();
        void renderMarkdownPreview(true);
      }
    }
  });

  // 编辑模式快捷键：Enter 自动续待办、Ctrl+Enter 切换待办状态、Ctrl+S 立即保存
  textarea.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void flushPendingSave();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      const text = textarea.value;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const lineStart = text.lastIndexOf("\\n", start - 1) + 1;
      const nextNl = text.indexOf("\\n", start);
      const lineEnd = nextNl === -1 ? text.length : nextNl;
      const rawLine = text.slice(lineStart, lineEnd);
      const hasCr = rawLine.endsWith("\\r");
      const cleanLine = hasCr ? rawLine.slice(0, -1) : rawLine;
      const taskMatch = cleanLine.match(TASK_LINE_REGEX);
      let nextCleanLine = cleanLine;
      let delta = 0;

      if (taskMatch) {
        const isChecked = (taskMatch[2] || " ").toLowerCase() === "x";
        nextCleanLine = taskMatch[1] + (isChecked ? " " : "x") + taskMatch[3] + taskMatch[4];
      } else {
        const listMatch = cleanLine.match(/^([ \\t]*)([-*+]|\\d+[.)])[ \\t]+(.*)$/);
        if (listMatch) {
          nextCleanLine = listMatch[1] + listMatch[2] + " [ ] " + listMatch[3];
          delta = 4;
        } else {
          const indentMatch = cleanLine.match(/^([ \\t]*)(.*)$/);
          nextCleanLine = (indentMatch ? indentMatch[1] : "") + "- [ ] " + (indentMatch ? indentMatch[2] : cleanLine);
          delta = 6;
        }
      }

      const replacement = nextCleanLine + (hasCr ? "\\r" : "");
      textarea.value = text.slice(0, lineStart) + replacement + text.slice(lineEnd);
      const nextStart = Math.max(lineStart, start + delta);
      const nextEnd = Math.max(lineStart, end + delta);
      textarea.setSelectionRange(nextStart, nextEnd);
      updateTaskProgressBadge(textarea.value);
      scheduleSave();
      return;
    }

    if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.isComposing) {
      if (textarea.selectionStart !== textarea.selectionEnd) return;
      const text = textarea.value;
      const start = textarea.selectionStart;
      const lineStart = text.lastIndexOf("\\n", start - 1) + 1;
      const nextNl = text.indexOf("\\n", start);
      const lineEnd = nextNl === -1 ? text.length : nextNl;
      const rawLine = text.slice(lineStart, lineEnd);
      const hasCr = rawLine.endsWith("\\r");
      const cleanLine = hasCr ? rawLine.slice(0, -1) : rawLine;
      const beforeCursor = text.slice(lineStart, start);
      const match = cleanLine.match(/^([ \\t]*)([-*+])[ \\t]+\\[([^\\]]?)\\](?=[ \\t]|$)([ \\t]*)(.*)$/);
      if (!match) return;

      const prefixWithoutSpace = match[1].length + match[2].length + 1 + (match[3].length + 2);
      if (beforeCursor.length < prefixWithoutSpace) return;

      event.preventDefault();
      if (!match[5].trim()) {
        textarea.value = text.slice(0, lineStart) + match[1] + (hasCr ? "\\r" : "") + text.slice(lineEnd);
        const pos = lineStart + match[1].length;
        textarea.setSelectionRange(pos, pos);
      } else {
        const insert = (hasCr ? "\\r\\n" : "\\n") + match[1] + match[2] + " [ ] ";
        textarea.value = text.slice(0, start) + insert + text.slice(start);
        const pos = start + insert.length;
        textarea.setSelectionRange(pos, pos);
      }
      updateTaskProgressBadge(textarea.value);
      scheduleSave();
    }
  });

  // 顶栏拖动 + 双击顶栏标题空白区触发卷帘折叠/展开
  headerBar.addEventListener("pointerdown", requestTransparentDragStart);
  headerBar.addEventListener("dblclick", (event) => {
    if (event.target instanceof Element && event.target.closest("button, .sticky-transparent-nav-actions")) {
      return;
    }
    event.preventDefault();
    void toggleCollapse();
  });

  const handleWindowPointerTrack = (event) => {
    if (resizeDragState) {
      moveResizeGripDrag(event);
      return;
    }
    requestTransparentDragMove(event);
  };
  // 优先监听 Chromium 原始硬件输入流 pointerrawupdate（绕过 60Hz/144Hz VSync BeginMainFrame 高达 16.7ms 的帧对齐排队延迟）
  if ("onpointerrawupdate" in window) {
    window.addEventListener("pointerrawupdate", handleWindowPointerTrack);
  }
  window.addEventListener("pointermove", handleWindowPointerTrack);
  window.addEventListener("pointerup", () => {
    stopResizeGripDrag();
    requestTransparentDragStop();
  });
  window.addEventListener("pointercancel", () => {
    stopResizeGripDrag();
    requestTransparentDragStop();
  });
  headerBar.addEventListener("lostpointercapture", () => {
    requestTransparentDragStop();
  });

  async function submitQuickAddTodo() {
    if (!quickAddInput || !data.addTaskIpcChannel) return;
    const textVal = quickAddInput.value.trim();
    if (!textVal) return;
    quickAddInput.disabled = true;
    if (quickAddButton) quickAddButton.disabled = true;
    try {
      await flushPendingSave();
      const result = await bridge.invoke(data.addTaskIpcChannel, {
        fileKey: data.fileKey,
        filePath: data.filePath,
        text: textVal
      });
      if (result && result.ok === true) {
        quickAddInput.value = "";
        if (typeof result.visibleBody === "string") {
          updatePreferredEol(result.visibleBody);
          textarea.value = result.visibleBody;
          baseBody = result.visibleBody;
          updateTaskProgressBadge(result.visibleBody);
        }
        if (typeof result.html === "string") {
          setPreviewHtmlAndDecorate(result.html);
        } else if (isPreviewMode) {
          void renderMarkdownPreview(true, { persist: false });
        }
        setStatus("已添加待办");
      } else {
        setStatus("添加待办失败", { isError: true });
      }
    } catch (error) {
      console.warn("快速添加待办失败：", error);
      setStatus("添加待办失败", { isError: true });
    } finally {
      quickAddInput.disabled = false;
      if (quickAddButton) quickAddButton.disabled = false;
      quickAddInput.focus();
    }
  }

  if (quickAddButton) {
    quickAddButton.addEventListener("click", () => void submitQuickAddTodo());
  }
  if (quickAddInput) {
    quickAddInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        void submitQuickAddTodo();
      }
    });
  }

  textarea.addEventListener("input", () => {
    updateTaskProgressBadge(textarea.value);
    scheduleSave();
  });

  // 顶栏按钮交互
  appearanceButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    hideTooltip();
    appearanceSnapshotOnOpen = Object.assign({}, appearanceState);
    applyAppearanceState();
    appearanceOverlay.classList.add("is-open");
  });

  pinButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    hideTooltip();
    void applyPinMode(getNextPinMode(pinModeState));
  });

  if (collapseButton) {
    collapseButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      hideTooltip();
      void toggleCollapse();
    });
  }

  previewButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    hideTooltip();
    void renderMarkdownPreview();
  });

  if (standaloneButton) {
    standaloneButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      hideTooltip();
      void flushPendingSave().then(() =>
        bridge.invoke(data.launchStandaloneIpcChannel, {
          fileKey: data.fileKey,
          filePath: data.filePath,
          closeAfterLaunch: true
        })
      );
    });
  }

  closeButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    hideTooltip();
    void Promise.all([flushPendingSave(), flushPendingAppearanceSave()]).then(async () => {
      try {
        await bridge.invoke(data.closeCurrentWindowIpcChannel, {
          fileKey: data.fileKey,
          filePath: data.filePath
        });
      } catch (_) {
        if (!bridge.closeFallback()) {
          window.close();
        }
      }
    });
  });

  // 外观弹层：实时所见即所得 + ~280ms 防抖自动保存 + 撤销修改 / 重置默认
  appearanceCloseButton.addEventListener("click", () => {
    appearanceOverlay.classList.remove("is-open");
    void flushPendingAppearanceSave();
  });

  appearanceOverlay.addEventListener("click", (event) => {
    if (event.target === appearanceOverlay) {
      appearanceOverlay.classList.remove("is-open");
      void flushPendingAppearanceSave();
    }
  });

  appearanceColorInput.addEventListener("input", () => {
    appearanceState.color = appearanceColorInput.value;
    applyAppearanceState({ updateInputs: false });
    scheduleAppearanceSave();
  });

  backgroundOpacityInput.addEventListener("input", () => {
    appearanceState.backgroundOpacity = backgroundOpacityInput.value;
    applyAppearanceState({ updateInputs: false });
    scheduleAppearanceSave();
  });

  textToneInput.addEventListener("input", () => {
    appearanceState.textTone = textToneInput.value;
    applyAppearanceState({ updateInputs: false });
    scheduleAppearanceSave();
  });

  fontSizeInput.addEventListener("input", () => {
    appearanceState.fontSize = fontSizeInput.value;
    applyAppearanceState({ updateInputs: false });
    scheduleAppearanceSave();
  });

  lineHeightInput.addEventListener("input", () => {
    appearanceState.lineHeight = lineHeightInput.value;
    applyAppearanceState({ updateInputs: false });
    scheduleAppearanceSave();
  });

  completedModeSelect.addEventListener("change", () => {
    appearanceState.completedTaskMode = completedModeSelect.value;
    applyAppearanceState({ updateInputs: false, refreshTasks: true });
    scheduleAppearanceSave();
  });

  autoPreviewBlurInput.addEventListener("change", () => {
    appearanceState.autoPreviewOnBlur = autoPreviewBlurInput.checked;
    applyAppearanceState({ updateInputs: false });
    scheduleAppearanceSave();
  });

  pinSelectInput.addEventListener("change", () => {
    void applyPinMode(pinSelectInput.value);
  });

  useTransparentInput.addEventListener("change", () => {
    appearanceState.useTransparentWindow = useTransparentInput.checked;
    applyAppearanceState({ updateInputs: false });
    if (!appearanceState.useTransparentWindow) {
      void flushPendingSave().then(() => saveAppearance(true));
    } else {
      scheduleAppearanceSave();
    }
  });

  appearanceUndoButton.addEventListener("click", () => {
    const snap = Object.assign({}, appearanceSnapshotOnOpen);
    const pinChanged = snap.pinMode && snap.pinMode !== pinModeState;
    appearanceState = Object.assign({}, appearanceState, snap);
    applyAppearanceState({ refreshTasks: true });
    if (pinChanged) {
      void applyPinMode(snap.pinMode);
    }
    void saveAppearance(false);
    setStatus("已撤销修改");
  });

  appearanceResetButton.addEventListener("click", () => {
    appearanceState = Object.assign({}, appearanceState, {
      color: "${DEFAULT_COLOR_HEX}",
      backgroundOpacity: ${DEFAULT_BACKGROUND_OPACITY},
      textTone: ${DEFAULT_TEXT_TONE},
      fontSize: ${DEFAULT_FONT_SIZE},
      lineHeight: ${DEFAULT_LINE_HEIGHT},
      completedTaskMode: "${DEFAULT_COMPLETED_TASK_MODE}",
      autoPreviewOnBlur: ${DEFAULT_AUTO_PREVIEW_ON_BLUR},
      useTransparentWindow: true
    });
    applyAppearanceState({ refreshTasks: true });
    void saveAppearance(false);
    setStatus("已恢复默认外观");
  });

  window.addEventListener("beforeunload", () => {
    void flushPendingSave();
    void flushPendingAppearanceSave();
  });

  applyAppearanceState();
  setPinModeUi(pinModeState);
  setCollapsedUi(collapsedState);
  updateTaskProgressBadge(textarea.value);
  setPreviewModeUi(isPreviewMode);
  if (isPreviewMode) {
    void renderMarkdownPreview(true, { persist: false });
  }

  window.stickyTransparentApi = {
    flushPendingSave,
    flushPendingAppearanceSave,
    saveAppearance,
    applyExternalSyncPayload,
    toggleCollapse,
    setCollapsedUi,
    mergeExternalMarkdownUpdateInline,
    sinkCompletedTasksInline
  };
})();
</script>
</body>
</html>`;
}
