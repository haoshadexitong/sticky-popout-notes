import type { Plugin, TFile } from "obsidian";
import {
  EDGE_SNAP_THRESHOLD_PX,
  MIN_COLLAPSED_WINDOW_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  TRANSPARENT_WINDOW_TITLE_PREFIX,
  type DisplayWorkArea,
  type StickyNoteWindowOptions,
  type TransparentWindowBounds,
  type TransparentWindowCloseTarget,
  type TransparentWindowIdentity,
  type TransparentWindowLookupMethod,
  type TransparentWindowPoint,
  type TransparentWindowRegistryEntry
} from "./types";
import {
  getFiniteNumber,
  getPositiveNumber,
  isRecord,
  normalizeStickyNoteWindowOpacity,
  snapBoundsToWorkAreaEdges
} from "./frontmatter";
import { escapeHtml, serializeForInlineScript } from "./text-utils";

export { escapeHtml, serializeForInlineScript };

export interface ElectronScreenLike {
  getCursorScreenPoint?: () => unknown;
  getDisplayMatching?: (rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => { workArea?: DisplayWorkArea } | null;
  getPrimaryDisplay?: () => { workArea?: DisplayWorkArea } | null;
  getAllDisplays?: () => Array<{ workArea?: DisplayWorkArea }>;
}

export interface ElectronGlobalShortcutLike {
  register: (accelerator: string, callback: () => void) => boolean;
  unregister: (accelerator: string) => void;
  isRegistered?: (accelerator: string) => boolean;
}

export function formatUnknownError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function createDataUrl(html: string, key?: string): string {
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  if (!key) {
    return dataUrl;
  }
  return `${dataUrl}#sticky-popout-transparent=${encodeURIComponent(key)}`;
}

export function normalizeAbsoluteFilePath(filePath: string): string {
  let normalized = filePath.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, "");
  }
  if (/^[a-z]:\//i.test(normalized)) {
    normalized = normalized.toLowerCase();
  }
  return normalized;
}

export function buildAbsoluteVaultFilePath(
  basePath: string,
  filePath: string
): string {
  return normalizeAbsoluteFilePath(
    `${basePath.replace(/[\\/]+$/, "")}/${filePath}`
  );
}

/**
 * 严格判定透明便签标识键（归一化绝对路径）是否归属指定 Vault 根目录，
 * 使用带目录分隔符边界的前缀匹配，防止类似 `d:/notes` 误匹配 `d:/notes-work/a.md`。
 */
export function isTransparentKeyInVault(
  key: string | null | undefined,
  vaultBasePath: string | null | undefined
): boolean {
  if (!key || !vaultBasePath || !vaultBasePath.trim()) {
    return false;
  }
  const normalizedKey = normalizeAbsoluteFilePath(key.trim());
  const normalizedBase = normalizeAbsoluteFilePath(vaultBasePath.trim());
  if (!normalizedKey || !normalizedBase) {
    return false;
  }
  const prefix = normalizedBase.endsWith("/")
    ? normalizedBase
    : `${normalizedBase}/`;
  const isCaseInsensitive =
    typeof process !== "undefined" &&
    (process.platform === "win32" || process.platform === "darwin");
  if (isCaseInsensitive) {
    return normalizedKey.toLowerCase().startsWith(prefix.toLowerCase());
  }
  return normalizedKey.startsWith(prefix);
}

export function getVaultBasePath(plugin: Plugin): string | null {
  const adapter = plugin.app?.vault?.adapter as
    | { getBasePath?: () => string }
    | undefined;
  return typeof adapter?.getBasePath === "function"
    ? adapter.getBasePath()
    : null;
}

export function buildTransparentWindowTitle(absoluteFilePath: string): string {
  return `${TRANSPARENT_WINDOW_TITLE_PREFIX}${absoluteFilePath}`;
}

export function buildTransparentWindowIdentityFromKey(
  key: string
): TransparentWindowIdentity {
  return {
    absoluteFilePath: key,
    key,
    title: buildTransparentWindowTitle(key)
  };
}

export function getTransparentWindowIdentity(
  plugin: Plugin,
  file: TFile
): TransparentWindowIdentity | null {
  const basePath = getVaultBasePath(plugin);
  if (!basePath) {
    return null;
  }
  const absoluteFilePath = buildAbsoluteVaultFilePath(basePath, file.path);
  return {
    absoluteFilePath,
    key: absoluteFilePath,
    title: buildTransparentWindowTitle(absoluteFilePath)
  };
}

export function getElectronModule(targetWindow: Window = window): any | null {
  try {
    const windowWithRequire = targetWindow as Window & {
      require?: (moduleName: string) => unknown;
    };
    return windowWithRequire.require?.("electron") ?? null;
  } catch (error) {
    console.warn("Failed to access Electron module.", error);
    return null;
  }
}

export function getBrowserWindowConstructor(): any | null {
  try {
    const electron = getElectronModule();
    return electron?.remote?.BrowserWindow ?? null;
  } catch (error) {
    console.warn("Failed to access Electron remote BrowserWindow.", error);
    return null;
  }
}

export function getElectronScreenModule(): ElectronScreenLike | null {
  const electron = getElectronModule();
  const screen = (electron?.remote?.screen ?? electron?.screen) as
    | ElectronScreenLike
    | undefined;
  if (
    !screen ||
    (typeof screen.getCursorScreenPoint !== "function" &&
      typeof screen.getDisplayMatching !== "function" &&
      typeof screen.getAllDisplays !== "function")
  ) {
    return null;
  }
  return screen;
}

export function isValidDisplayWorkArea(area: unknown): area is DisplayWorkArea {
  if (!isRecord(area)) {
    return false;
  }
  const x = Number(area.x);
  const y = Number(area.y);
  const width = Number(area.width);
  const height = Number(area.height);
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  );
}

export function getDisplayWorkAreaForBounds(
  bounds: TransparentWindowBounds,
  screenOverride?: ElectronScreenLike | null
): DisplayWorkArea | null {
  try {
    const screen = screenOverride ?? getElectronScreenModule();
    if (!screen) {
      return null;
    }

    const rect = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(1, Math.round(bounds.width)),
      height: Math.max(1, Math.round(bounds.height))
    };

    if (typeof screen.getDisplayMatching === "function") {
      const matched = screen.getDisplayMatching(rect);
      if (matched && isValidDisplayWorkArea(matched.workArea)) {
        return matched.workArea;
      }
    }

    if (typeof screen.getPrimaryDisplay === "function") {
      const primary = screen.getPrimaryDisplay();
      if (primary && isValidDisplayWorkArea(primary.workArea)) {
        return primary.workArea;
      }
    }

    return null;
  } catch {
    return null;
  }
}

export function applyEdgeSnapToBounds(
  bounds: TransparentWindowBounds,
  enableEdgeSnap: boolean,
  screenOverride?: ElectronScreenLike | null,
  thresholdPx = EDGE_SNAP_THRESHOLD_PX
): { bounds: TransparentWindowBounds; snapped: boolean } {
  if (!enableEdgeSnap) {
    return { bounds, snapped: false };
  }
  const workArea = getDisplayWorkAreaForBounds(bounds, screenOverride);
  if (!workArea) {
    return { bounds, snapped: false };
  }
  const result = snapBoundsToWorkAreaEdges(bounds, workArea, thresholdPx);
  return {
    bounds: result.bounds,
    snapped: Boolean(result.snappedX || result.snappedY)
  };
}

export function getElectronGlobalShortcut(): ElectronGlobalShortcutLike | null {
  try {
    const electron = getElectronModule();
    const shortcut = (electron?.remote?.globalShortcut ??
      electron?.globalShortcut ??
      null) as ElectronGlobalShortcutLike | null;
    if (
      shortcut &&
      typeof shortcut.register === "function" &&
      typeof shortcut.unregister === "function"
    ) {
      return shortcut;
    }
    return null;
  } catch (error) {
    console.warn("Failed to access Electron globalShortcut.", error);
    return null;
  }
}

export function normalizeGlobalHotkeyAccelerator(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().replace(/\s+/g, "");
}

export interface KeyboardShortcutRecordResult {
  status:
    | "ModifierOnly"
    | "Cancelled"
    | "Cleared"
    | "Recorded"
    | "InvalidSingleKey";
  accelerator?: string;
  previewText?: string;
  reason?: string;
}

const MODIFIER_ONLY_KEYS = new Set([
  "Control",
  "Shift",
  "Alt",
  "Meta",
  "OS",
  "AltGraph"
]);

function resolveElectronMainKeyFromEvent(event: {
  key: string;
  code?: string;
}): string | null {
  const code = typeof event.code === "string" ? event.code : "";
  const key = typeof event.key === "string" ? event.key : "";

  if (/^Key([A-Z])$/.test(code)) {
    return code.slice(3).toUpperCase();
  }
  if (/^Digit([0-9])$/.test(code)) {
    return code.slice(5);
  }
  if (/^Numpad([0-9])$/.test(code)) {
    return `num${code.slice(6)}`;
  }
  if (/^F(?:[1-9]|1\d|2[0-4])$/i.test(key)) {
    return key.toUpperCase();
  }
  if (/^F(?:[1-9]|1\d|2[0-4])$/i.test(code)) {
    return code.toUpperCase();
  }

  const codePunctuationMap: Record<string, string> = {
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Space: "Space"
  };
  if (code in codePunctuationMap) {
    return codePunctuationMap[code];
  }

  const specialKeyMap: Record<string, string> = {
    " ": "Space",
    Spacebar: "Space",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Enter: "Enter",
    Tab: "Tab",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    Insert: "Insert",
    Delete: "Delete",
    Backspace: "Backspace",
    Plus: "Plus"
  };
  if (key in specialKeyMap) {
    return specialKeyMap[key];
  }

  if (key.length === 1 && /^[a-zA-Z0-9\-=\[\]\\;',./`]$/.test(key)) {
    return key.toUpperCase();
  }

  return null;
}

/**
 * 将用户的键盘按键组合实时转换为 Electron 标准全局快捷键字符串（供设置页「录制按键」按钮调用）。
 * - 按 Esc 取消录制；
 * - 无修饰键按 Backspace 或 Delete 直接清空快捷键；
 * - 普通字母与数字必须搭配至少一个修饰键（Ctrl、Alt、Shift、Super），F1~F24 功能键可单独使用。
 */
export function formatKeyboardEventToElectronAccelerator(
  event: {
    key: string;
    code?: string;
    ctrlKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
    metaKey?: boolean;
  },
  options?: { platform?: string }
): KeyboardShortcutRecordResult {
  const key = typeof event.key === "string" ? event.key : "";

  if (key === "Escape") {
    return { status: "Cancelled" };
  }

  const platform =
    options?.platform ??
    (typeof process !== "undefined" ? process.platform : "");
  const isMac = platform === "darwin";
  const modifiers: string[] = [];
  if (event.ctrlKey) {
    modifiers.push("Ctrl");
  }
  if (event.metaKey) {
    // macOS 下 Meta 键明确映射为 Command，避免同时按下 Ctrl+Cmd 时误生成 Ctrl+CommandOrControl 导致重复修饰符冲突
    modifiers.push(isMac ? "Command" : "Super");
  }
  if (event.altKey) {
    modifiers.push("Alt");
  }
  if (event.shiftKey) {
    modifiers.push("Shift");
  }

  if (
    modifiers.length === 0 &&
    (key === "Backspace" || key === "Delete")
  ) {
    return { status: "Cleared", accelerator: "" };
  }

  if (MODIFIER_ONLY_KEYS.has(key)) {
    return {
      status: "ModifierOnly",
      previewText: modifiers.length > 0 ? `${modifiers.join("+")}+…` : "请按下组合键…"
    };
  }

  const mainKey = resolveElectronMainKeyFromEvent(event);
  if (!mainKey) {
    return {
      status: "InvalidSingleKey",
      reason: "暂不支持该按键作为全局快捷键，请换用字母、数字或功能键组合。"
    };
  }

  const isFunctionKey = /^F(?:[1-9]|1\d|2[0-4])$/i.test(mainKey);
  if (modifiers.length === 0 && !isFunctionKey) {
    return {
      status: "InvalidSingleKey",
      reason: "全局快捷键需搭配 Ctrl、Alt 或 Shift 等修饰键（例如 Alt+S 或 Ctrl+Alt+N）。"
    };
  }

  const accelerator = [...modifiers, mainKey].join("+");
  return {
    status: "Recorded",
    accelerator
  };
}

/**
 * 校验全局快捷键字符串是否具备修饰键或功能键，避免用户在输入框打字中途误把单个字母注册为全局热键。
 */
export function isPlausibleGlobalHotkeyAccelerator(accelerator: string): boolean {
  const normalized = normalizeGlobalHotkeyAccelerator(accelerator);
  if (!normalized) {
    return false;
  }
  if (/^F(?:[1-9]|1\d|2[0-4])$/i.test(normalized)) {
    return true;
  }
  const parts = normalized
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) {
    return false;
  }
  const hasModifier = parts.slice(0, -1).some((part) =>
    /^(?:Command|Cmd|Control|Ctrl|CommandOrControl|CmdOrCtrl|Alt|Option|AltGr|Shift|Super|Meta)$/i.test(
      part
    )
  );
  const keyPart = parts[parts.length - 1] ?? "";
  return hasModifier && keyPart.length > 0;
}

export function safeRegisterGlobalShortcut(
  accelerator: string,
  callback: () => void
): { ok: boolean; accelerator: string; error?: string } {
  const normalized = normalizeGlobalHotkeyAccelerator(accelerator);
  if (!isPlausibleGlobalHotkeyAccelerator(normalized)) {
    return {
      ok: false,
      accelerator: normalized,
      error: normalized
        ? `无效的全局快捷键格式：${normalized}`
        : "快捷键为空。"
    };
  }
  const globalShortcut = getElectronGlobalShortcut();
  if (!globalShortcut) {
    return {
      ok: false,
      accelerator: normalized,
      error: "当前环境不支持系统全局快捷键。"
    };
  }
  try {
    const didRegister = globalShortcut.register(normalized, callback);
    return {
      ok: Boolean(didRegister),
      accelerator: normalized,
      error: didRegister
        ? undefined
        : `全局快捷键注册失败（可能已被其他软件占用）：${normalized}`
    };
  } catch (error) {
    return {
      ok: false,
      accelerator: normalized,
      error: formatUnknownError(error)
    };
  }
}

export function safeUnregisterGlobalShortcut(accelerator: string): boolean {
  const normalized = normalizeGlobalHotkeyAccelerator(accelerator);
  if (!normalized) {
    return false;
  }
  const globalShortcut = getElectronGlobalShortcut();
  if (!globalShortcut) {
    return false;
  }
  try {
    globalShortcut.unregister(normalized);
    return true;
  } catch (error) {
    console.warn(`Failed to unregister global shortcut (${normalized}).`, error);
    return false;
  }
}

export function applyNativeWindowOpacity(
  opacityPercent: unknown,
  targetWindow: Window | null
): boolean {
  const normalizedOpacity = normalizeStickyNoteWindowOpacity(opacityPercent);

  try {
    const electron = targetWindow ? getElectronModule(targetWindow) : null;
    const currentWindow = electron?.remote?.getCurrentWindow?.();
    if (!currentWindow?.setOpacity) {
      return false;
    }
    currentWindow.setOpacity(normalizedOpacity / 100);
    return true;
  } catch (error) {
    console.warn("Failed to apply Electron window opacity.", error);
    return false;
  }
}

export function applyTransparentBrowserWindowAlwaysOnTop(
  browserWindow: any,
  alwaysOnTop: boolean
): boolean {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }

  try {
    if (typeof browserWindow.setAlwaysOnTop !== "function") {
      return false;
    }
    browserWindow.setAlwaysOnTop(alwaysOnTop);
    return true;
  } catch (error) {
    console.warn("Failed to set transparent BrowserWindow always-on-top.", error);
    return false;
  }
}

export function setBrowserWindowMinimumSize(
  browserWindow: any,
  minWidth: number,
  minHeight: number
): boolean {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  try {
    if (typeof browserWindow.setMinimumSize === "function") {
      browserWindow.setMinimumSize(
        Math.max(1, Math.round(minWidth)),
        Math.max(1, Math.round(minHeight))
      );
      return true;
    }
    return false;
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }
}

export function setBrowserWindowBounds(
  browserWindow: any,
  bounds: TransparentWindowBounds
): boolean {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  const rounded = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(1, Math.round(bounds.width)),
    height: Math.max(1, Math.round(bounds.height))
  };
  try {
    if (typeof browserWindow.setBounds === "function") {
      browserWindow.setBounds(rounded);
      return true;
    }
    let updated = false;
    if (typeof browserWindow.setPosition === "function") {
      browserWindow.setPosition(rounded.x, rounded.y);
      updated = true;
    }
    if (typeof browserWindow.setSize === "function") {
      browserWindow.setSize(rounded.width, rounded.height);
      updated = true;
    }
    return updated;
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }
}

/**
 * 仅移动窗口位置并严格锁定权威逻辑宽高：
 * 1. 禁用 Electron 原生 setPosition(x, y)（其在 Windows 高分屏下会反复调用 DIPToScreenRect -> ScaleToEnclosingRect 导致窗口逐帧膨胀）；
 * 2. 当跨不同 DPI 显示器（如 100%/200% 副屏拖回 175% 笔记本主屏）首次 setBounds 触发系统 WM_DPICHANGED 双重缩放产生 >1px 尺寸偏差时，
 *    立即在同一显示器 DPI 下执行权威尺寸二次收敛，彻底斩断跨屏膨胀回环。
 */
export function setBrowserWindowPositionLocked(
  browserWindow: any,
  x: number,
  y: number,
  lockedWidth: number,
  lockedHeight: number
): boolean {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  const safeWidth = Math.max(MIN_WINDOW_WIDTH, Math.round(lockedWidth));
  const safeHeight = Math.max(
    MIN_COLLAPSED_WINDOW_HEIGHT,
    Math.round(lockedHeight)
  );
  const target: TransparentWindowBounds = {
    x: Math.round(x),
    y: Math.round(y),
    width: safeWidth,
    height: safeHeight
  };
  let ok = setBrowserWindowBounds(browserWindow, target);
  try {
    const actual = browserWindow?.getBounds?.();
    if (
      actual &&
      typeof actual.width === "number" &&
      typeof actual.height === "number" &&
      (Math.abs(actual.width - safeWidth) > 1 ||
        Math.abs(actual.height - safeHeight) > 1)
    ) {
      const minHeight =
        safeHeight < MIN_WINDOW_HEIGHT
          ? MIN_COLLAPSED_WINDOW_HEIGHT
          : MIN_WINDOW_HEIGHT;
      ok =
        setBrowserWindowSizeAuthoritative(
          browserWindow,
          target,
          MIN_WINDOW_WIDTH,
          minHeight
        ) || ok;
    }
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
  }
  return ok;
}

export function tryEnableElectronRemoteForWindow(browserWindow: any): boolean {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  try {
    const electron = getElectronModule();
    const enableFn = electron?.remote?.enable;
    const webContents = browserWindow?.webContents;
    if (typeof enableFn === "function" && webContents) {
      enableFn.call(electron.remote, webContents);
      return true;
    }
  } catch {
    // Ignore when @electron/remote main bridge is not required or already enabled
  }
  return false;
}

/**
 * 在存在桌面透明便签窗口期间临时解除宿主 Obsidian 主窗口渲染进程的 Chromium 后台节流：
 * 解决用户按下 Win+D 显示桌面（Obsidian 主窗口最小化入后台、仅贴桌面便签留在桌面）后，
 * 透明便签发起起拖/缩放/勾选待办 IPC 经由 @electron/remote ipcMain 转发至宿主渲染进程时遭遇后台定时器节流的问题。
 */
export function setCurrentWindowBackgroundThrottling(throttled: boolean): boolean {
  try {
    const electron = getElectronModule();
    const currentWindow = electron?.remote?.getCurrentWindow?.();
    const webContents = currentWindow?.webContents;
    if (webContents && typeof webContents.setBackgroundThrottling === "function") {
      webContents.setBackgroundThrottling(Boolean(throttled));
      return true;
    }
  } catch {
    // Ignore in headless tests or restricted Electron builds
  }
  return false;
}

/**
 * 权威尺寸写入（专供用户显式拖动右下角缩放手柄、跨混合 DPI 显示器初始化或 42px 卷帘折叠/展开）：
 * 1. 默认透明窗保持 resizable: false（彻底剥离 Windows WS_THICKFRAME 隐形边框膨胀与 Aero Snap 误最大化）；
 * 2. 若首次 setBounds 因跨不同缩放率显示器产生 DPI 过渡偏差，优先在不开启 WS_THICKFRAME 的前提下二次 setBounds 收敛；
 * 3. 仅当底层受限 Electron 版本在 resizable: false 下彻底忽略尺寸变更时，才执行瞬时解锁 -> 写入 -> 立即重锁兜底。
 */
export function setBrowserWindowSizeAuthoritative(
  browserWindow: any,
  bounds: TransparentWindowBounds,
  minWidth: number,
  minHeight: number
): boolean {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  const target: TransparentWindowBounds = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(1, Math.round(bounds.width)),
    height: Math.max(1, Math.round(bounds.height))
  };

  setBrowserWindowMinimumSize(browserWindow, minWidth, minHeight);
  let ok = setBrowserWindowBounds(browserWindow, target);

  try {
    let actual = browserWindow?.getBounds?.();
    const hasDrift = (rect: any, tol: number) =>
      Boolean(
        rect &&
          typeof rect.width === "number" &&
          typeof rect.height === "number" &&
          (Math.abs(rect.width - target.width) > tol ||
            Math.abs(rect.height - target.height) > tol)
      );

    // 第一级收敛：处理跨混合 DPI 副屏首次 setBounds 按旧显示器缩放率换算导致的尺寸偏差（严禁无故注入 WS_THICKFRAME）
    if (hasDrift(actual, 1)) {
      const prevW = actual.width;
      const prevH = actual.height;
      ok = setBrowserWindowBounds(browserWindow, target) || ok;
      actual = browserWindow?.getBounds?.();

      // 仅当二次 setBounds 后误差仍 > 2px（例如特定平台在 resizable: false 下完全拒绝程序化改尺寸）才启用瞬时解锁兜底
      if (
        hasDrift(actual, 2) &&
        typeof browserWindow.setResizable === "function" &&
        (actual.width === prevW || actual.height === prevH || hasDrift(actual, 2))
      ) {
        try {
          browserWindow.setResizable(true);
          setBrowserWindowMinimumSize(browserWindow, minWidth, minHeight);
          ok = setBrowserWindowBounds(browserWindow, target) || ok;
        } finally {
          try {
            browserWindow.setResizable(false);
          } catch {
            // Ignore platform differences
          }
        }
      }
    }
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
  }

  return ok;
}

let didLogDeadTransparentBrowserWindow = false;

export function logDeadTransparentBrowserWindow(error: unknown): void {
  if (didLogDeadTransparentBrowserWindow) {
    return;
  }
  didLogDeadTransparentBrowserWindow = true;
  console.debug(
    "Transparent BrowserWindow is no longer live",
    formatUnknownError(error)
  );
}

export function isWebContentsAlive(webContents: any): boolean {
  if (!webContents) {
    return true;
  }
  try {
    const isDestroyed = webContents.isDestroyed;
    return !(typeof isDestroyed === "function" && isDestroyed.call(webContents));
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }
}

export function isBrowserWindowAlive(browserWindow: any): boolean {
  if (!browserWindow) {
    return false;
  }
  try {
    const isDestroyed = browserWindow.isDestroyed;
    if (typeof isDestroyed === "function" && isDestroyed.call(browserWindow)) {
      return false;
    }
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }

  try {
    return isWebContentsAlive(browserWindow.webContents);
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }
}

export function browserWindowsAreSame(
  firstWindow: any,
  secondWindow: any
): boolean {
  if (!firstWindow || !secondWindow) {
    return false;
  }
  if (firstWindow === secondWindow) {
    return true;
  }
  try {
    const firstId = firstWindow.id;
    const secondId = secondWindow.id;
    return (
      typeof firstId === "number" &&
      typeof secondId === "number" &&
      firstId === secondId
    );
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }
}

export function getBrowserWindowId(browserWindow: any): number | null {
  try {
    const id = browserWindow?.id;
    return typeof id === "number" ? id : null;
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return null;
  }
}

export function getAllBrowserWindows(BrowserWindow: any): any[] {
  try {
    const allWindows = BrowserWindow?.getAllWindows?.();
    return Array.isArray(allWindows) ? allWindows : [];
  } catch {
    return [];
  }
}

export function getBrowserWindowTitle(browserWindow: any): string | null {
  if (!isBrowserWindowAlive(browserWindow)) {
    return null;
  }
  try {
    const title = browserWindow.getTitle?.();
    return typeof title === "string" ? title : null;
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return null;
  }
}

export function getBrowserWindowUrl(browserWindow: any): string | null {
  if (!isBrowserWindowAlive(browserWindow)) {
    return null;
  }
  try {
    const webContents = browserWindow.webContents;
    if (!isWebContentsAlive(webContents)) {
      return null;
    }
    const url = webContents?.getURL?.();
    return typeof url === "string" ? url : null;
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return null;
  }
}

export function sendToBrowserWindow(
  browserWindow: any,
  channel: string,
  payload: unknown
): boolean {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  try {
    const webContents = browserWindow.webContents;
    if (!isWebContentsAlive(webContents) || typeof webContents?.send !== "function") {
      return false;
    }
    webContents.send(channel, payload);
    return true;
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }
}

export function sendIpcEventPayload(
  event: unknown,
  channel: string,
  payload: unknown
): boolean {
  try {
    if (!isRecord(event) || !isRecord(event.sender)) {
      return false;
    }
    const sender = event.sender;
    if (!isWebContentsAlive(sender) || typeof sender.send !== "function") {
      return false;
    }
    sender.send(channel, payload);
    return true;
  } catch (error) {
    console.warn("Failed to send transparent IPC result.", error);
    return false;
  }
}

export function getBrowserWindowFromIpcEvent(event: unknown): any | null {
  if (!isRecord(event)) {
    return null;
  }
  try {
    const sender = event.sender;
    if (!sender || !isWebContentsAlive(sender)) {
      return null;
    }
    const BrowserWindow = getBrowserWindowConstructor();
    return BrowserWindow?.fromWebContents?.(sender) ?? null;
  } catch {
    return null;
  }
}

export function getBrowserWindowBounds(
  browserWindow: any,
  options?: { allowCollapsedHeight?: boolean }
): TransparentWindowBounds | null {
  if (!isBrowserWindowAlive(browserWindow)) {
    return null;
  }
  try {
    return normalizeTransparentWindowBounds(
      browserWindow?.getBounds?.(),
      options
    );
  } catch {
    return null;
  }
}

export function normalizeTransparentWindowBounds(
  value: unknown,
  options?: { allowCollapsedHeight?: boolean }
): TransparentWindowBounds | null {
  if (!isRecord(value)) {
    return null;
  }
  const x = getFiniteNumber(value.x, Number.NaN);
  const y = getFiniteNumber(value.y, Number.NaN);
  const width = getPositiveNumber(value.width, Number.NaN);
  const height = getPositiveNumber(value.height, Number.NaN);

  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return null;
  }

  const minHeight = options?.allowCollapsedHeight
    ? MIN_COLLAPSED_WINDOW_HEIGHT
    : MIN_WINDOW_HEIGHT;

  return {
    x,
    y,
    width: Math.max(MIN_WINDOW_WIDTH, width),
    height: Math.max(minHeight, height)
  };
}

export function getCursorScreenPoint(screen: {
  getCursorScreenPoint?: () => unknown;
}): TransparentWindowPoint | null {
  try {
    const value = screen.getCursorScreenPoint?.();
    if (!isRecord(value)) {
      return null;
    }
    const x = getFiniteNumber(value.x, Number.NaN);
    const y = getFiniteNumber(value.y, Number.NaN);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  } catch {
    return null;
  }
}

export function normalizeStickyNoteWindowOptions(
  value: unknown
): StickyNoteWindowOptions | null {
  if (!isRecord(value)) {
    return null;
  }
  const options: StickyNoteWindowOptions = {};
  const x = getFiniteNumber(value.x, Number.NaN);
  const y = getFiniteNumber(value.y, Number.NaN);
  const width = getPositiveNumber(value.width, Number.NaN);
  const height = getPositiveNumber(value.height, Number.NaN);

  if (Number.isFinite(x)) options.x = x;
  if (Number.isFinite(y)) options.y = y;
  if (Number.isFinite(width)) options.width = Math.max(MIN_WINDOW_WIDTH, width);
  if (Number.isFinite(height)) options.height = Math.max(MIN_WINDOW_HEIGHT, height);

  return Object.keys(options).length > 0 ? options : null;
}

export function getStickyNoteWindowOptionsFromIpcEvent(
  event: unknown
): StickyNoteWindowOptions | null {
  const browserWindow = getBrowserWindowFromIpcEvent(event);
  if (!isBrowserWindowAlive(browserWindow)) {
    return null;
  }
  try {
    return normalizeStickyNoteWindowOptions(browserWindow?.getBounds?.());
  } catch {
    return null;
  }
}

export function getTransparentWindowRegistry(): Map<
  string,
  TransparentWindowRegistryEntry
> {
  const host = window as Window & {
    __stickyPopoutTransparentWindowRegistry?: Map<
      string,
      TransparentWindowRegistryEntry
    >;
  };
  if (!(host.__stickyPopoutTransparentWindowRegistry instanceof Map)) {
    host.__stickyPopoutTransparentWindowRegistry = new Map();
  }
  return host.__stickyPopoutTransparentWindowRegistry;
}

export function registerTransparentWindow(
  identity: TransparentWindowIdentity,
  browserWindow: any
): void {
  if (!isBrowserWindowAlive(browserWindow)) {
    unregisterTransparentWindow(identity.key);
    return;
  }
  getTransparentWindowRegistry().set(identity.key, {
    absoluteFilePath: identity.absoluteFilePath,
    browserWindow,
    createdAt: Date.now(),
    key: identity.key
  });
}

export function unregisterTransparentWindow(key: string): void {
  getTransparentWindowRegistry().delete(key);
}

export function unregisterTransparentWindowKeys(keys: Iterable<string>): number {
  const registry = getTransparentWindowRegistry();
  let count = 0;
  for (const key of keys) {
    if (registry.delete(key)) {
      count += 1;
    }
  }
  return count;
}

export function pruneDestroyedTransparentWindowRegistryEntries(): number {
  const registry = getTransparentWindowRegistry();
  let count = 0;
  for (const [key, entry] of Array.from(registry.entries())) {
    if (!isBrowserWindowAlive(entry.browserWindow)) {
      registry.delete(key);
      count += 1;
    }
  }
  return count;
}

export function getRegisteredTransparentWindow(
  identity: TransparentWindowIdentity
): any | null {
  const registry = getTransparentWindowRegistry();
  const entry = registry.get(identity.key);
  if (!entry) {
    return null;
  }
  if (isBrowserWindowAlive(entry.browserWindow)) {
    return entry.browserWindow;
  }
  registry.delete(identity.key);
  return null;
}

export function callBrowserWindowMethod(
  browserWindow: any,
  methodName: string,
  ...args: unknown[]
): boolean {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  try {
    const method = browserWindow?.[methodName];
    if (typeof method !== "function") {
      return false;
    }
    method.call(browserWindow, ...args);
    return true;
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }
}

export async function callBrowserWindowMethodAsync(
  browserWindow: any,
  methodName: string,
  ...args: unknown[]
): Promise<boolean> {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  try {
    const method = browserWindow?.[methodName];
    if (typeof method !== "function") {
      return false;
    }
    await method.call(browserWindow, ...args);
    return true;
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return false;
  }
}

export async function executeBrowserWindowJavaScript(
  browserWindow: any,
  source: string
): Promise<unknown> {
  if (!isBrowserWindowAlive(browserWindow)) {
    return null;
  }
  try {
    const webContents = browserWindow.webContents;
    if (!isWebContentsAlive(webContents)) {
      return null;
    }
    const executeJavaScript = webContents?.executeJavaScript;
    if (typeof executeJavaScript !== "function") {
      return null;
    }
    return await executeJavaScript.call(webContents, source, true);
  } catch (error) {
    logDeadTransparentBrowserWindow(error);
    return null;
  }
}

export async function flushTransparentBrowserWindowPendingSave(
  browserWindow: any
): Promise<void> {
  if (!isBrowserWindowAlive(browserWindow)) {
    return;
  }
  await executeBrowserWindowJavaScript(
    browserWindow,
    "Promise.all([window.stickyTransparentApi?.flushPendingSave?.(), window.stickyTransparentApi?.flushPendingAppearanceSave?.()])"
  );
}

function safelyDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function getTransparentKeyFromUrl(url: string): string | null {
  const hashMarker = "#sticky-popout-transparent=";
  const markerIndex = url.indexOf(hashMarker);
  if (markerIndex === -1) {
    return null;
  }
  const encodedKey = url.slice(markerIndex + hashMarker.length);
  return normalizeAbsoluteFilePath(safelyDecodeURIComponent(encodedKey));
}

export function urlMatchesTransparentIdentity(
  url: string,
  identity: TransparentWindowIdentity
): boolean {
  if (!url.startsWith("data:text/html")) {
    return false;
  }
  const keyFromUrl = getTransparentKeyFromUrl(url);
  if (keyFromUrl === identity.key) {
    return true;
  }
  return safelyDecodeURIComponent(url)
    .toLowerCase()
    .includes(identity.key.toLowerCase());
}

export async function browserWindowIsTransparentRoute(
  browserWindow: any
): Promise<boolean> {
  return (
    (await executeBrowserWindowJavaScript(
      browserWindow,
      "window.__stickyTransparentRoute === true"
    )) === true
  );
}

export async function browserWindowMatchesTransparentIdentity(
  browserWindow: any,
  identity: TransparentWindowIdentity
): Promise<boolean> {
  return (
    (await executeBrowserWindowJavaScript(
      browserWindow,
      `window.__stickyTransparentRoute === true && window.__stickyTransparentFileKey === ${serializeForInlineScript(
        identity.key
      )}`
    )) === true
  );
}

export async function getTransparentWindowKeyFromBrowserWindow(
  browserWindow: any
): Promise<string | null> {
  if (!isBrowserWindowAlive(browserWindow)) {
    return null;
  }
  const title = getBrowserWindowTitle(browserWindow);
  if (typeof title === "string" && title.startsWith(TRANSPARENT_WINDOW_TITLE_PREFIX)) {
    return normalizeAbsoluteFilePath(
      title.slice(TRANSPARENT_WINDOW_TITLE_PREFIX.length)
    );
  }
  const url = getBrowserWindowUrl(browserWindow);
  const keyFromUrl = typeof url === "string" ? getTransparentKeyFromUrl(url) : null;
  if (keyFromUrl) {
    return keyFromUrl;
  }
  const key = await executeBrowserWindowJavaScript(
    browserWindow,
    "window.__stickyTransparentFileKey || null"
  );
  return typeof key === "string" ? key : null;
}

function addUniqueBrowserWindow(targets: any[], candidate: any): void {
  if (
    !isBrowserWindowAlive(candidate) ||
    targets.some((target) => browserWindowsAreSame(target, candidate))
  ) {
    return;
  }
  targets.push(candidate);
}

export async function findTransparentWindowsMatchingIdentity(
  BrowserWindow: any,
  identity: TransparentWindowIdentity
): Promise<any[]> {
  const allWindows = getAllBrowserWindows(BrowserWindow);
  const matchingWindows: any[] = [];

  for (const candidate of allWindows) {
    try {
      if (!isBrowserWindowAlive(candidate)) {
        continue;
      }
      if (getBrowserWindowTitle(candidate) === identity.title) {
        addUniqueBrowserWindow(matchingWindows, candidate);
        continue;
      }
      const url = getBrowserWindowUrl(candidate);
      if (typeof url === "string" && urlMatchesTransparentIdentity(url, identity)) {
        addUniqueBrowserWindow(matchingWindows, candidate);
        continue;
      }
      if (await browserWindowMatchesTransparentIdentity(candidate, identity)) {
        addUniqueBrowserWindow(matchingWindows, candidate);
      }
    } catch {
      // Skip unreadable window
    }
  }
  return matchingWindows;
}

export async function findExistingTransparentWindow(
  BrowserWindow: any,
  identity: TransparentWindowIdentity
): Promise<any | null> {
  const matches = await findTransparentWindowsMatchingIdentity(
    BrowserWindow,
    identity
  );
  return matches[0] ?? null;
}

export async function findAllTransparentWindows(
  BrowserWindow: any,
  vaultBasePath?: string | null
): Promise<any[]> {
  const allWindows = getAllBrowserWindows(BrowserWindow);
  const transparentWindows: any[] = [];
  const shouldFilterByVault =
    typeof vaultBasePath === "string" && vaultBasePath.trim().length > 0;

  for (const candidate of allWindows) {
    try {
      if (!isBrowserWindowAlive(candidate)) {
        continue;
      }
      const title = getBrowserWindowTitle(candidate);
      const url = getBrowserWindowUrl(candidate);
      const isTransparentCandidate =
        (typeof title === "string" &&
          title.startsWith(TRANSPARENT_WINDOW_TITLE_PREFIX)) ||
        (typeof url === "string" && url.includes("#sticky-popout-transparent=")) ||
        (await browserWindowIsTransparentRoute(candidate));
      if (!isTransparentCandidate) {
        continue;
      }
      if (shouldFilterByVault) {
        const key = await getTransparentWindowKeyFromBrowserWindow(candidate);
        if (!isTransparentKeyInVault(key, vaultBasePath)) {
          continue;
        }
      }
      transparentWindows.push(candidate);
    } catch {
      // Skip unreadable window
    }
  }
  return transparentWindows;
}

export async function buildTransparentWindowCloseTarget(
  browserWindow: any,
  expectedKey: string | null,
  method: TransparentWindowLookupMethod,
  allowRouteFallback: boolean,
  trustExpectedKey: boolean
): Promise<TransparentWindowCloseTarget | null> {
  if (!isBrowserWindowAlive(browserWindow)) {
    return null;
  }

  const key = await getTransparentWindowKeyFromBrowserWindow(browserWindow);
  if (expectedKey) {
    if (key === expectedKey || (trustExpectedKey && key === null)) {
      return { browserWindow, key: key ?? expectedKey, method };
    }
    if (key !== null) {
      return null;
    }
    if (allowRouteFallback && (await browserWindowIsTransparentRoute(browserWindow))) {
      return { browserWindow, key: expectedKey, method };
    }
    return null;
  }

  if (key !== null || (await browserWindowIsTransparentRoute(browserWindow))) {
    return { browserWindow, key, method };
  }
  return null;
}

export function resolveFastTransparentWindowTarget(
  event: unknown,
  expectedKey: string | null
): any | null {
  const eventWindow = getBrowserWindowFromIpcEvent(event);
  if (isBrowserWindowAlive(eventWindow)) {
    return eventWindow;
  }
  if (expectedKey) {
    const registryWindow = getRegisteredTransparentWindow(
      buildTransparentWindowIdentityFromKey(expectedKey)
    );
    if (isBrowserWindowAlive(registryWindow)) {
      return registryWindow;
    }
  }
  return null;
}

export async function resolveCurrentTransparentWindowCloseTarget(
  event: unknown,
  expectedKey: string | null
): Promise<TransparentWindowCloseTarget | null> {
  const eventWindow = getBrowserWindowFromIpcEvent(event);
  const eventTarget = await buildTransparentWindowCloseTarget(
    eventWindow,
    expectedKey,
    "fromWebContents",
    true,
    false
  );
  if (eventTarget) {
    return eventTarget;
  }

  if (expectedKey) {
    const registryWindow = getRegisteredTransparentWindow(
      buildTransparentWindowIdentityFromKey(expectedKey)
    );
    const registryTarget = await buildTransparentWindowCloseTarget(
      registryWindow,
      expectedKey,
      "registry",
      false,
      true
    );
    if (registryTarget) {
      return registryTarget;
    }
  }

  const BrowserWindow = getBrowserWindowConstructor();
  if (!BrowserWindow) {
    return null;
  }

  for (const candidate of getAllBrowserWindows(BrowserWindow)) {
    const key = await getTransparentWindowKeyFromBrowserWindow(candidate);
    if (expectedKey ? key === expectedKey : key !== null) {
      return { browserWindow: candidate, key, method: "scan" };
    }
  }

  return null;
}

export async function browserWindowIsSourceStickyPopout(
  browserWindow: any
): Promise<boolean> {
  if (!isBrowserWindowAlive(browserWindow)) {
    return false;
  }
  if (
    (await getTransparentWindowKeyFromBrowserWindow(browserWindow)) !== null ||
    (await browserWindowIsTransparentRoute(browserWindow))
  ) {
    return false;
  }
  return (
    (await executeBrowserWindowJavaScript(
      browserWindow,
      "document.querySelector('.sticky-popout-root') !== null"
    )) === true
  );
}

export function waitForBrowserWindowClosed(
  browserWindow: any,
  timeoutMs: number
): Promise<boolean> {
  if (!isBrowserWindowAlive(browserWindow)) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (closed: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        browserWindow.removeListener?.("closed", onClosed);
      } catch {
        // Ignore dead window
      }
      resolve(closed || !isBrowserWindowAlive(browserWindow));
    };
    const onClosed = () => finish(true);
    const timer = setTimeout(
      () => finish(!isBrowserWindowAlive(browserWindow)),
      timeoutMs
    );
    try {
      browserWindow.once?.("closed", onClosed);
    } catch {
      finish(true);
    }
  });
}

export async function closeBrowserWindowWithFallback(
  browserWindow: any,
  closeTimeoutMs = 600
): Promise<{ closed: boolean; destroyedFallback: boolean; error?: string }> {
  const errors: string[] = [];
  if (!isBrowserWindowAlive(browserWindow)) {
    return { closed: true, destroyedFallback: false };
  }

  try {
    if (typeof browserWindow.close === "function") {
      const closedPromise = waitForBrowserWindowClosed(
        browserWindow,
        closeTimeoutMs
      );
      browserWindow.close();
      if (await closedPromise) {
        return { closed: true, destroyedFallback: false };
      }
    }
  } catch (error) {
    errors.push(formatUnknownError(error));
  }

  if (!isBrowserWindowAlive(browserWindow)) {
    return { closed: true, destroyedFallback: false };
  }

  try {
    if (typeof browserWindow.destroy === "function") {
      const destroyedPromise = waitForBrowserWindowClosed(
        browserWindow,
        closeTimeoutMs
      );
      browserWindow.destroy();
      const closed = await destroyedPromise;
      return {
        closed,
        destroyedFallback: true,
        error: closed
          ? undefined
          : errors.join(" ") || "强制关闭便签窗口失败。"
      };
    }
  } catch (error) {
    errors.push(formatUnknownError(error));
  }

  return {
    closed: !isBrowserWindowAlive(browserWindow),
    destroyedFallback: false,
    error: errors.join(" ") || "便签窗口关闭未完成。"
  };
}

export function waitForDomWindowClosed(
  domWindow: Window,
  timeoutMs: number
): Promise<boolean> {
  if (domWindow.closed === true) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const poll = () => {
      if (domWindow.closed === true) {
        resolve(true);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(poll, 50);
    };
    poll();
  });
}
