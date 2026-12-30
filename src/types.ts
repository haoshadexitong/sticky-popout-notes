export const VIEW_TYPE_STICKY_NOTE = "sticky-note-view";
export const DEFAULT_STICKY_NOTES_FOLDER = "Sticky Notes";
export const DEFAULT_X = 300;
export const DEFAULT_Y = 200;
export const DEFAULT_WIDTH = 340;
export const DEFAULT_HEIGHT = 280;
export const MIN_WINDOW_WIDTH = 220;
export const MIN_WINDOW_HEIGHT = 160;
export const COLLAPSED_WINDOW_HEIGHT = 42;
export const MIN_COLLAPSED_WINDOW_HEIGHT = 36;
export const EDGE_SNAP_THRESHOLD_PX = 14;
export const WINDOW_OFFSET_PX = 32;
export const WINDOW_OFFSET_CYCLE = 8;
export const SAVE_DELAY_MS = 450;
export const BOUNDS_SAVE_DELAY_MS = 500;
export const UTF8_BOM = "\uFEFF";

export type PinMode = "floating" | "top" | "desktop";

export type CompletedTaskMode = "keep" | "sink" | "collapse";

export type NoteMetadataMode = "sidecar" | "chinese-compact";

export const DEFAULT_NOTE_METADATA_MODE: NoteMetadataMode = "sidecar";
export const STICKY_STATE_FILENAME = "sticky-state.json";
export const STANDALONE_STICKY_STATE_FILENAME = ".sticky-notes-state.json";
export const DEFAULT_SHOW_INLINE_STICKY_BAR = true;
export const DEFAULT_SHOW_HEADER_POPOUT_LABEL = true;
export const DEFAULT_SHOW_STATUS_BAR_MENU = true;
export const DEFAULT_HIDE_LEGACY_FRONTMATTER_IN_EDITOR = true;

export const DEFAULT_COLOR_HEX = "#FFF3A3";
export const DEFAULT_TEXT_COLOR_HEX = "#111111";
export const DEFAULT_BACKGROUND_OPACITY = 92;
export const DEFAULT_TEXT_OPACITY = 100;
export const DEFAULT_TEXT_TONE = 100;
export const DEFAULT_WINDOW_OPACITY = 100;
export const DEFAULT_USE_TRANSPARENT_WINDOW = true;
export const DEFAULT_TRANSPARENT_ALWAYS_ON_TOP = false;
export const DEFAULT_PIN_MODE: PinMode = "floating";
export const DEFAULT_PREVIEW_MODE = true;
export const MIN_WINDOW_OPACITY = 20;

export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 20;
export const DEFAULT_FONT_SIZE = 14;
export const MIN_LINE_HEIGHT = 1.3;
export const MAX_LINE_HEIGHT = 2.0;
export const DEFAULT_LINE_HEIGHT = 1.6;
export const DEFAULT_COMPLETED_TASK_MODE: CompletedTaskMode = "keep";
export const DEFAULT_AUTO_PREVIEW_ON_BLUR = true;
export const DEFAULT_COLLAPSED = false;

export const DEFAULT_ENABLE_EDGE_SNAP = true;
export const DEFAULT_ENABLE_GLOBAL_HOTKEYS = true;
export const DEFAULT_GLOBAL_HOTKEY_CREATE_NOTE = "Alt+Shift+N";
export const DEFAULT_GLOBAL_HOTKEY_TOGGLE_NOTES = "Alt+Shift+S";

export const TRANSPARENT_STICKY_SAVE_DELAY_MS = 450;
export const TRANSPARENT_NAV_BUTTON_HEIGHT_PX = 34;
export const TRANSPARENT_NAVBAR_TRIGGER_RATIO = 1.35;
export const TRANSPARENT_NAVBAR_HEIGHT_PX = Math.round(
  TRANSPARENT_NAV_BUTTON_HEIGHT_PX * TRANSPARENT_NAVBAR_TRIGGER_RATIO
);
export const TRANSPARENT_NAVBAR_HOVER_ZONE_PX = 64;
export const TRANSPARENT_NAVBAR_HIDE_DELAY_MS = 450;
export const TRANSPARENT_WINDOW_TITLE_PREFIX = "sticky-popout-transparent::";

export const TRANSPARENT_WINDOW_IPC_CHANNEL =
  "sticky-popout-notes:transparent-appearance";
export const TRANSPARENT_WINDOW_CLOSE_CURRENT_IPC_CHANNEL =
  "sticky-popout-notes:close-current-transparent-window";
export const TRANSPARENT_WINDOW_ALWAYS_ON_TOP_IPC_CHANNEL =
  "sticky-popout-notes:transparent-always-on-top";
export const TRANSPARENT_WINDOW_PIN_MODE_IPC_CHANNEL =
  "sticky-popout-notes:transparent-pin-mode";
export const TRANSPARENT_WINDOW_RENDER_MARKDOWN_IPC_CHANNEL =
  "sticky-popout-notes:transparent-render-markdown";
export const TRANSPARENT_WINDOW_RENDER_MARKDOWN_RESULT_IPC_CHANNEL =
  "sticky-popout-notes:transparent-render-markdown-result";
export const TRANSPARENT_WINDOW_SAVE_BODY_IPC_CHANNEL =
  "sticky-popout-notes:transparent-save-body";
export const TRANSPARENT_WINDOW_TOGGLE_TASK_IPC_CHANNEL =
  "sticky-popout-notes:transparent-toggle-task";
export const TRANSPARENT_WINDOW_ADD_TASK_IPC_CHANNEL =
  "sticky-popout-notes:transparent-add-task";
export const TRANSPARENT_WINDOW_PREVIEW_MODE_IPC_CHANNEL =
  "sticky-popout-notes:transparent-preview-mode";
export const TRANSPARENT_WINDOW_UPDATE_BOUNDS_IPC_CHANNEL =
  "sticky-popout-notes:transparent-update-bounds";
export const TRANSPARENT_WINDOW_COLLAPSE_IPC_CHANNEL =
  "sticky-popout-notes:transparent-collapse";
export const TRANSPARENT_WINDOW_RESIZE_IPC_CHANNEL =
  "sticky-popout-notes:transparent-resize";
export const TRANSPARENT_WINDOW_EXTERNAL_SYNC_IPC_CHANNEL =
  "sticky-popout-notes:transparent-external-sync";
export const TRANSPARENT_WINDOW_LAUNCH_STANDALONE_IPC_CHANNEL =
  "sticky-popout-notes:transparent-launch-standalone";
export const TRANSPARENT_WINDOW_DRAG_START_IPC_CHANNEL =
  "sticky-popout-notes:transparent-window-drag-start";
export const TRANSPARENT_WINDOW_DRAG_STOP_IPC_CHANNEL =
  "sticky-popout-notes:transparent-window-drag-stop";
export const TRANSPARENT_WINDOW_LEGACY_MOVE_IPC_CHANNEL =
  "sticky-popout-notes:transparent-window-move";

export interface StickyIpcChannels {
  appearance: string;
  closeCurrent: string;
  alwaysOnTop: string;
  pinMode: string;
  renderMarkdown: string;
  renderMarkdownResult: string;
  saveBody: string;
  toggleTask: string;
  addTask: string;
  previewMode: string;
  updateBounds: string;
  collapse: string;
  resize: string;
  externalSync: string;
  launchStandalone: string;
  dragStart: string;
  dragStop: string;
}

/**
 * 构建带当前 Obsidian 库作用域前缀的 17 个独立 IPC 频道映射，
 * 所有频道严格以 `sticky-popout-notes:` 开头（与 Preload 白名单 100% 兼容），
 * 彻底隔离多 Obsidian 库并行运行时的 ipcMain 通道冲突与跨库覆写风险。
 */
export function buildScopedStickyIpcChannels(scopeId: string): StickyIpcChannels {
  const cleanScope =
    String(scopeId ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "") || "default";
  const prefix = `sticky-popout-notes:v-${cleanScope}:`;

  return {
    appearance: `${prefix}transparent-appearance`,
    closeCurrent: `${prefix}close-current-transparent-window`,
    alwaysOnTop: `${prefix}transparent-always-on-top`,
    pinMode: `${prefix}transparent-pin-mode`,
    renderMarkdown: `${prefix}transparent-render-markdown`,
    renderMarkdownResult: `${prefix}transparent-render-markdown-result`,
    saveBody: `${prefix}transparent-save-body`,
    toggleTask: `${prefix}transparent-toggle-task`,
    addTask: `${prefix}transparent-add-task`,
    previewMode: `${prefix}transparent-preview-mode`,
    updateBounds: `${prefix}transparent-update-bounds`,
    collapse: `${prefix}transparent-collapse`,
    resize: `${prefix}transparent-resize`,
    externalSync: `${prefix}transparent-external-sync`,
    launchStandalone: `${prefix}transparent-launch-standalone`,
    dragStart: `${prefix}transparent-window-drag-start`,
    dragStop: `${prefix}transparent-window-drag-stop`
  };
}

export const TRANSPARENT_WINDOW_DRAG_INTERVAL_MS = 16;
export const TRANSPARENT_WINDOW_DRAG_MAX_DURATION_MS = 30000;
export const TRANSPARENT_WINDOW_SLOW_TICK_WARNING_MS = 150;
export const TRANSPARENT_DUPLICATE_CLEANUP_DELAY_MS = 200;

export const DEFAULT_BODY = "- [ ] 新的便签";

export type StickyNoteColor = "yellow" | "blue" | "green" | "pink";

export const LEGACY_STICKY_NOTE_COLORS: Record<StickyNoteColor, string> = {
  yellow: "#FFF3A3",
  blue: "#D9EFFF",
  green: "#DFF5CF",
  pink: "#FFD9E6"
};

export const STICKY_APPEARANCE_PRESET_COLORS = [
  "#FFF3A3",
  "#FFE08A",
  "#FFD166",
  "#F59E0B",
  "#FB7185",
  "#F43F5E",
  "#FFD9E6",
  "#F0ABFC",
  "#D8B4FE",
  "#A78BFA",
  "#93C5FD",
  "#60A5FA",
  "#D9EFFF",
  "#7DD3FC",
  "#67E8F9",
  "#5EEAD4",
  "#86EFAC",
  "#DFF5CF",
  "#BEF264",
  "#D9F99D",
  "#E5E7EB",
  "#D1D5DB",
  "#A3A3A3",
  "#737373"
];

export const DEFAULT_FRONTMATTER = [
  "---",
  "sticky: true",
  `color: "${DEFAULT_COLOR_HEX}"`,
  `backgroundOpacity: ${DEFAULT_BACKGROUND_OPACITY}`,
  `textTone: ${DEFAULT_TEXT_TONE}`,
  `textOpacity: ${DEFAULT_TEXT_OPACITY}`,
  `textColor: "${DEFAULT_TEXT_COLOR_HEX}"`,
  `fontSize: ${DEFAULT_FONT_SIZE}`,
  `lineHeight: ${DEFAULT_LINE_HEIGHT}`,
  `completedTaskMode: "${DEFAULT_COMPLETED_TASK_MODE}"`,
  `autoPreviewOnBlur: ${DEFAULT_AUTO_PREVIEW_ON_BLUR}`,
  `collapsed: ${DEFAULT_COLLAPSED}`,
  `useTransparentWindow: ${DEFAULT_USE_TRANSPARENT_WINDOW}`,
  `pinMode: "${DEFAULT_PIN_MODE}"`,
  `transparentAlwaysOnTop: ${DEFAULT_TRANSPARENT_ALWAYS_ON_TOP}`,
  `previewMode: ${DEFAULT_PREVIEW_MODE}`,
  `windowOpacity: ${DEFAULT_WINDOW_OPACITY}`,
  `width: ${DEFAULT_WIDTH}`,
  `height: ${DEFAULT_HEIGHT}`,
  "---",
  "",
  ""
].join("\n");

export const DEFAULT_CLEAN_FRONTMATTER = "";

export const DEFAULT_CHINESE_COMPACT_FRONTMATTER = [
  "---",
  "桌面便签: true",
  `便签配色: "${DEFAULT_COLOR_HEX}"`,
  "窗口层级: 浮窗",
  "---",
  "",
  ""
].join("\n");

export function getDefaultFrontmatterForMode(mode: NoteMetadataMode): string {
  if (mode === "chinese-compact") {
    return DEFAULT_CHINESE_COMPACT_FRONTMATTER;
  }
  return DEFAULT_CLEAN_FRONTMATTER;
}

export interface StickyPopoutNotesSettings {
  stickyNotesFolder: string;
  noteMetadataMode: NoteMetadataMode;
  showInlineStickyBar: boolean;
  showHeaderPopoutLabel: boolean;
  showStatusBarMenu: boolean;
  hideLegacyFrontmatterInEditor: boolean;
  defaultUseTransparentWindow: boolean;
  defaultPinMode: PinMode;
  defaultPreviewMode: boolean;
  defaultFontSize: number;
  defaultLineHeight: number;
  defaultCompletedTaskMode: CompletedTaskMode;
  defaultAutoPreviewOnBlur: boolean;
  enableEdgeSnap: boolean;
  enableGlobalHotkeys: boolean;
  globalHotkeyCreateNote: string;
  globalHotkeyToggleNotes: string;
  restoreOpenNotesOnStartup: boolean;
  skipTaskbarInDesktopMode: boolean;
  skipTaskbarAlways: boolean;
  enableExternalHotSync: boolean;
  standaloneScriptPath: string;
  handoffToStandaloneOnUnload: boolean;
  openNotePaths: string[];
}

export const DEFAULT_SETTINGS: StickyPopoutNotesSettings = {
  stickyNotesFolder: DEFAULT_STICKY_NOTES_FOLDER,
  noteMetadataMode: DEFAULT_NOTE_METADATA_MODE,
  showInlineStickyBar: DEFAULT_SHOW_INLINE_STICKY_BAR,
  showHeaderPopoutLabel: DEFAULT_SHOW_HEADER_POPOUT_LABEL,
  showStatusBarMenu: DEFAULT_SHOW_STATUS_BAR_MENU,
  hideLegacyFrontmatterInEditor: DEFAULT_HIDE_LEGACY_FRONTMATTER_IN_EDITOR,
  defaultUseTransparentWindow: DEFAULT_USE_TRANSPARENT_WINDOW,
  defaultPinMode: DEFAULT_PIN_MODE,
  defaultPreviewMode: DEFAULT_PREVIEW_MODE,
  defaultFontSize: DEFAULT_FONT_SIZE,
  defaultLineHeight: DEFAULT_LINE_HEIGHT,
  defaultCompletedTaskMode: DEFAULT_COMPLETED_TASK_MODE,
  defaultAutoPreviewOnBlur: DEFAULT_AUTO_PREVIEW_ON_BLUR,
  enableEdgeSnap: DEFAULT_ENABLE_EDGE_SNAP,
  enableGlobalHotkeys: DEFAULT_ENABLE_GLOBAL_HOTKEYS,
  globalHotkeyCreateNote: DEFAULT_GLOBAL_HOTKEY_CREATE_NOTE,
  globalHotkeyToggleNotes: DEFAULT_GLOBAL_HOTKEY_TOGGLE_NOTES,
  restoreOpenNotesOnStartup: true,
  skipTaskbarInDesktopMode: true,
  skipTaskbarAlways: false,
  enableExternalHotSync: true,
  standaloneScriptPath: "",
  handoffToStandaloneOnUnload: false,
  openNotePaths: []
};

export interface StickyNoteViewState extends Record<string, unknown> {
  filePath?: string;
}

export interface StickyNoteWindowOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface MarkdownParts {
  frontmatter: string;
  body: string;
}

export interface StickyNoteAppearance {
  color: string;
  backgroundOpacity: number;
  textOpacity: number;
  textTone: number;
  windowOpacity: number;
  useTransparentWindow: boolean;
  pinMode: PinMode;
  previewMode: boolean;
  fontSize: number;
  lineHeight: number;
  completedTaskMode: CompletedTaskMode;
  autoPreviewOnBlur: boolean;
  collapsed: boolean;
  expandedHeight: number;
  background: string;
  textColor: string;
  caretColor: string;
  textColorHex: string;
}

export interface TransparentWindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TransparentWindowPoint {
  x: number;
  y: number;
}

export interface TransparentWindowIdentity {
  absoluteFilePath: string;
  key: string;
  title: string;
}

export interface TransparentWindowRegistryEntry {
  absoluteFilePath: string;
  browserWindow: any;
  createdAt: number;
  key: string;
}

export interface TransparentStickyWindowOpenOptions {
  showNotice?: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface TransparentOpenCleanupResult {
  removedStaleWindows: number;
  stoppedDragSessions: number;
}

export type TransparentWindowLookupMethod = "fromWebContents" | "registry" | "scan";

export type TransparentWindowCloseMethod =
  | "fromWebContents"
  | "registry"
  | "scan"
  | "remoteFallback";

export type StickyPopoutSourceCloseMethod =
  | "browserWindow"
  | "domWindow"
  | "unavailable";

export interface TransparentWindowCloseTarget {
  browserWindow: any;
  key: string | null;
  method: TransparentWindowLookupMethod;
}

export interface TransparentWindowBridgeResult {
  ok: boolean;
  appearance?: StickyNoteAppearance;
  closeSourceWindow?: boolean;
  error?: string;
  frontmatter?: string;
  sourceCloseDestroyedFallback?: boolean;
  sourceCloseMethod?: TransparentWindowLookupMethod;
  switchBoundsPreserved?: boolean;
  switchToPopout?: boolean;
  warning?: string;
}

export interface TransparentWindowCloseCurrentResult {
  ok: boolean;
  closed: boolean;
  destroyedFallback?: boolean;
  error?: string;
  method?: TransparentWindowCloseMethod;
}

export interface TransparentWindowPinModeResult {
  ok: boolean;
  alwaysOnTop?: boolean;
  pinMode?: PinMode;
  error?: string;
  frontmatter?: string;
  saveFailed?: boolean;
  warning?: string;
}

export interface TransparentWindowSaveBodyResult {
  ok: boolean;
  error?: string;
  frontmatter?: string;
  savedAt?: number;
}

export interface TransparentWindowToggleTaskResult {
  ok: boolean;
  checked?: boolean;
  error?: string;
  html?: string;
  visibleBody?: string;
}

export interface TransparentWindowAddTaskResult {
  ok: boolean;
  error?: string;
  html?: string;
  visibleBody?: string;
}

export interface TransparentWindowPreviewModeResult {
  ok: boolean;
  previewMode?: boolean;
  frontmatter?: string;
  error?: string;
}

export interface TransparentWindowCollapseResult {
  ok: boolean;
  collapsed?: boolean;
  height?: number;
  expandedHeight?: number;
  frontmatter?: string;
  error?: string;
}

export interface TransparentWindowResizeResult {
  ok: boolean;
  bounds?: TransparentWindowBounds;
  frontmatter?: string;
  error?: string;
}

export interface TransparentWindowRenderMarkdownAcceptResult {
  ok: boolean;
  accepted?: boolean;
  error?: string;
}

export interface TransparentWindowRenderMarkdownResultPayload {
  requestId: string;
  ok: boolean;
  html?: string;
  error?: string;
}

export interface TransparentWindowExternalSyncPayload {
  fileKey: string;
  filePath: string;
  visibleBody: string;
  frontmatter: string;
  hiddenStickyControlsBlocks: string[];
  appearance: StickyNoteAppearance;
  pinMode: PinMode;
  renderedHtml?: string;
  revision: number;
}

export interface TransparentSwitchSourceCloseResult {
  closed: boolean;
  destroyedFallback: boolean;
  error?: string;
  method?: TransparentWindowLookupMethod;
}

export interface StickyPopoutSourceCloseResult {
  closed: boolean;
  destroyedFallback?: boolean;
  error?: string;
  method: StickyPopoutSourceCloseMethod;
}

export interface TransparentWindowDragStartResult {
  ok: boolean;
  error?: string;
  method?: TransparentWindowLookupMethod;
  engine?: "win32-native" | "electron-locked";
}

export interface TransparentWindowDragStopResult {
  ok: boolean;
}

export interface TransparentWindowDragSession {
  browserWindow: any;
  closedListener: (() => void) | null;
  didMoveLog: boolean;
  didWarnSlowTick: boolean;
  didWarnLog: boolean;
  isMoving: boolean;
  key: string;
  lastTickAt: number;
  lastMoveAt: number;
  lastX: number;
  lastY: number;
  lockedWidth: number;
  lockedHeight: number;
  nativeWin32: boolean;
  pendingNativeHandoff: boolean;
  stopped: boolean;
  maxTickDelay: number;
  method: TransparentWindowLookupMethod;
  moveCount: number;
  screen: { getCursorScreenPoint?: () => unknown } | null;
  startBounds: TransparentWindowBounds;
  startCursor: TransparentWindowPoint | null;
  timer: ReturnType<typeof setInterval> | null;
  timeoutTimer: ReturnType<typeof setTimeout> | null;
}

export interface TransparentStickyHtmlData {
  absoluteFilePath: string;
  appearance: StickyNoteAppearance;
  alwaysOnTop: boolean;
  pinMode: PinMode;
  previewMode: boolean;
  collapsed?: boolean;
  expandedHeight?: number;
  initialWidth?: number;
  alwaysOnTopIpcChannel: string;
  pinModeIpcChannel: string;
  closeCurrentWindowIpcChannel: string;
  defaultFrontmatter: string;
  dragStartIpcChannel: string;
  dragStopIpcChannel: string;
  externalSyncIpcChannel: string;
  saveBodyIpcChannel: string;
  toggleTaskIpcChannel: string;
  addTaskIpcChannel?: string;
  previewModeIpcChannel?: string;
  collapseIpcChannel?: string;
  resizeIpcChannel?: string;
  updateBoundsIpcChannel: string;
  launchStandaloneIpcChannel: string;
  fileKey: string;
  filePath: string;
  frontmatter: string;
  hiddenStickyControlsBlocks: string[];
  ipcChannel: string;
  renderMarkdownIpcChannel: string;
  renderMarkdownResultIpcChannel: string;
  title: string;
  visibleBody: string;
  windowTitle: string;
  supportsDesktopLayer: boolean;
  supportsStandalone: boolean;
  enableEdgeSnap?: boolean;
}
