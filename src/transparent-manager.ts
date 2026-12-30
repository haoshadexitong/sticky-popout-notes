import { Notice, type TFile } from "obsidian";
import {
  BOUNDS_SAVE_DELAY_MS,
  COLLAPSED_WINDOW_HEIGHT,
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  DEFAULT_X,
  DEFAULT_Y,
  EDGE_SNAP_THRESHOLD_PX,
  getDefaultFrontmatterForMode,
  MIN_COLLAPSED_WINDOW_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  TRANSPARENT_WINDOW_ADD_TASK_IPC_CHANNEL,
  TRANSPARENT_WINDOW_ALWAYS_ON_TOP_IPC_CHANNEL,
  TRANSPARENT_WINDOW_CLOSE_CURRENT_IPC_CHANNEL,
  TRANSPARENT_WINDOW_COLLAPSE_IPC_CHANNEL,
  TRANSPARENT_WINDOW_DRAG_START_IPC_CHANNEL,
  TRANSPARENT_WINDOW_DRAG_STOP_IPC_CHANNEL,
  TRANSPARENT_WINDOW_EXTERNAL_SYNC_IPC_CHANNEL,
  TRANSPARENT_WINDOW_IPC_CHANNEL,
  TRANSPARENT_WINDOW_LAUNCH_STANDALONE_IPC_CHANNEL,
  TRANSPARENT_WINDOW_PIN_MODE_IPC_CHANNEL,
  TRANSPARENT_WINDOW_PREVIEW_MODE_IPC_CHANNEL,
  TRANSPARENT_WINDOW_RENDER_MARKDOWN_IPC_CHANNEL,
  TRANSPARENT_WINDOW_RENDER_MARKDOWN_RESULT_IPC_CHANNEL,
  TRANSPARENT_WINDOW_RESIZE_IPC_CHANNEL,
  TRANSPARENT_WINDOW_SAVE_BODY_IPC_CHANNEL,
  TRANSPARENT_WINDOW_TOGGLE_TASK_IPC_CHANNEL,
  TRANSPARENT_WINDOW_UPDATE_BOUNDS_IPC_CHANNEL,
  type DisplayWorkArea,
  type PinMode,
  type StickyIpcChannels,
  type TransparentStickyWindowOpenOptions,
  type TransparentWindowBounds,
  type TransparentWindowExternalSyncPayload,
  type TransparentWindowIdentity
} from "./types";
import {
  clampWindowBoundsToDisplays,
  getBasename,
  isRecord,
  splitFrontmatter
} from "./frontmatter";
import { extractStickyControlsBlocks } from "./sticky-controls";
import {
  applyEdgeSnapToBounds,
  applyTransparentBrowserWindowAlwaysOnTop,
  browserWindowsAreSame,
  callBrowserWindowMethod,
  callBrowserWindowMethodAsync,
  createDataUrl,
  findAllTransparentWindows,
  findExistingTransparentWindow,
  flushTransparentBrowserWindowPendingSave,
  getBrowserWindowBounds,
  getBrowserWindowConstructor,
  getBrowserWindowFromIpcEvent,
  getElectronModule,
  getElectronScreenModule,
  getRegisteredTransparentWindow,
  getTransparentWindowIdentity,
  getTransparentWindowKeyFromBrowserWindow,
  getTransparentWindowRegistry,
  getVaultBasePath,
  isBrowserWindowAlive,
  isTransparentKeyInVault,
  isValidDisplayWorkArea,
  registerTransparentWindow,
  sendToBrowserWindow,
  setBrowserWindowMinimumSize,
  setBrowserWindowPositionLocked,
  setBrowserWindowSizeAuthoritative,
  setCurrentWindowBackgroundThrottling,
  tryEnableElectronRemoteForWindow,
  unregisterTransparentWindow
} from "./electron-utils";
import { buildTransparentStickyHtml } from "./transparent-template";
import { StickyWindowGeometryController } from "./window-geometry-controller";
import type StickyPopoutNotesPlugin from "./plugin";

const FALLBACK_GLOBAL_IPC_CHANNELS: StickyIpcChannels = {
  appearance: TRANSPARENT_WINDOW_IPC_CHANNEL,
  closeCurrent: TRANSPARENT_WINDOW_CLOSE_CURRENT_IPC_CHANNEL,
  alwaysOnTop: TRANSPARENT_WINDOW_ALWAYS_ON_TOP_IPC_CHANNEL,
  pinMode: TRANSPARENT_WINDOW_PIN_MODE_IPC_CHANNEL,
  renderMarkdown: TRANSPARENT_WINDOW_RENDER_MARKDOWN_IPC_CHANNEL,
  renderMarkdownResult: TRANSPARENT_WINDOW_RENDER_MARKDOWN_RESULT_IPC_CHANNEL,
  saveBody: TRANSPARENT_WINDOW_SAVE_BODY_IPC_CHANNEL,
  toggleTask: TRANSPARENT_WINDOW_TOGGLE_TASK_IPC_CHANNEL,
  addTask: TRANSPARENT_WINDOW_ADD_TASK_IPC_CHANNEL,
  previewMode: TRANSPARENT_WINDOW_PREVIEW_MODE_IPC_CHANNEL,
  updateBounds: TRANSPARENT_WINDOW_UPDATE_BOUNDS_IPC_CHANNEL,
  collapse: TRANSPARENT_WINDOW_COLLAPSE_IPC_CHANNEL,
  resize: TRANSPARENT_WINDOW_RESIZE_IPC_CHANNEL,
  externalSync: TRANSPARENT_WINDOW_EXTERNAL_SYNC_IPC_CHANNEL,
  launchStandalone: TRANSPARENT_WINDOW_LAUNCH_STANDALONE_IPC_CHANNEL,
  dragStart: TRANSPARENT_WINDOW_DRAG_START_IPC_CHANNEL,
  dragStop: TRANSPARENT_WINDOW_DRAG_STOP_IPC_CHANNEL
};

const guardedWebContents = new WeakSet<object>();

function isSafeExternalHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string") {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function openExternalUrlSafely(url: string): void {
  if (!isSafeExternalHttpUrl(url)) {
    return;
  }
  try {
    const electron = getElectronModule();
    const openExternal =
      electron?.shell?.openExternal ?? electron?.remote?.shell?.openExternal;
    if (typeof openExternal === "function") {
      void Promise.resolve(openExternal(url)).catch(() => undefined);
    }
  } catch {
    // Ignore shell openExternal failure
  }
}

/**
 * 为透明便签窗挂载严格的导航拦截与弹窗阻断护栏：
 * - 拦截一切非 `data:text/html` 的页面跳转与重定向（阻止恶意链接/文件协议劫持透明窗上下文）；
 * - 合法 `http://` / `https://` 链接安全转交系统默认浏览器打开；
 * - 所有 `window.open` / 新窗口请求一律 `{ action: "deny" }`。
 */
export function attachTransparentWindowNavigationGuards(browserWindow: any): void {
  const webContents = browserWindow?.webContents;
  if (!webContents || typeof webContents !== "object") {
    return;
  }
  if (guardedWebContents.has(webContents)) {
    return;
  }
  guardedWebContents.add(webContents);

  try {
    if (typeof webContents.on === "function") {
      const handleNav = (event: any, targetUrl: unknown) => {
        const urlStr = typeof targetUrl === "string" ? targetUrl : "";
        if (urlStr.startsWith("data:text/html")) {
          return;
        }
        try {
          event?.preventDefault?.();
        } catch {
          // Ignore preventDefault error
        }
        if (isSafeExternalHttpUrl(urlStr)) {
          openExternalUrlSafely(urlStr);
        }
      };
      webContents.on("will-navigate", handleNav);
      webContents.on("will-redirect", handleNav);
    }
  } catch (error) {
    console.warn("挂载透明便签导航拦截器失败：", error);
  }

  try {
    if (typeof webContents.setWindowOpenHandler === "function") {
      webContents.setWindowOpenHandler((details: { url?: unknown } | undefined) => {
        const targetUrl = typeof details?.url === "string" ? details.url : "";
        if (isSafeExternalHttpUrl(targetUrl)) {
          openExternalUrlSafely(targetUrl);
        }
        return { action: "deny" };
      });
    }
  } catch (error) {
    console.warn("挂载透明便签弹窗阻断器失败：", error);
  }
}

export class TransparentStickyWindowManager {
  private readonly windows = new Map<string, TransparentStickyWindowController>();
  private readonly openingPromises = new Map<string, Promise<boolean>>();

  constructor(private readonly plugin: StickyPopoutNotesPlugin) {}

  getOpenFilePaths(): string[] {
    const paths: string[] = [];
    for (const [key, controller] of Array.from(this.windows.entries())) {
      if (controller.isDestroyed()) {
        this.windows.delete(key);
        continue;
      }
      const filePath = controller.getFilePath();
      if (filePath) {
        paths.push(filePath);
      }
    }
    return paths;
  }

  getOpenAbsoluteFilePaths(): string[] {
    const paths: string[] = [];
    for (const [key, controller] of Array.from(this.windows.entries())) {
      if (controller.isDestroyed()) {
        this.windows.delete(key);
        continue;
      }
      const absPath = controller.getAbsoluteFilePath();
      if (absPath) {
        paths.push(absPath);
      }
    }
    return paths;
  }

  getOpenControllers(): TransparentStickyWindowController[] {
    const active: TransparentStickyWindowController[] = [];
    for (const [key, controller] of Array.from(this.windows.entries())) {
      if (controller.isDestroyed()) {
        this.windows.delete(key);
        continue;
      }
      active.push(controller);
    }
    return active;
  }

  focusAllOpenWindows(): number {
    const controllers = this.getOpenControllers();
    for (const controller of controllers) {
      controller.focus();
    }
    return controllers.length;
  }

  getControllerByFile(file: TFile): TransparentStickyWindowController | null {
    const identity = getTransparentWindowIdentity(this.plugin, file);
    if (!identity) {
      return null;
    }
    const controller = this.windows.get(identity.key);
    if (controller && !controller.isDestroyed()) {
      return controller;
    }
    if (controller) {
      this.windows.delete(identity.key);
    }
    return null;
  }

  getControllerByKey(key: string): TransparentStickyWindowController | null {
    const controller = this.windows.get(key);
    if (controller && !controller.isDestroyed()) {
      return controller;
    }
    if (controller) {
      this.windows.delete(key);
    }
    return null;
  }

  /**
   * O(1) 零跨进程同步 IPC 热路径查找：仅检查内存关闭标志位，绝不触发 @electron/remote sendSync 阻塞主线程。
   */
  peekControllerByKey(key: string): TransparentStickyWindowController | null {
    const controller = this.windows.get(key);
    if (controller && !controller.isClosedFast()) {
      return controller;
    }
    if (controller) {
      this.windows.delete(key);
    }
    return null;
  }

  peekControllerByFile(file: TFile): TransparentStickyWindowController | null {
    const identity = getTransparentWindowIdentity(this.plugin, file);
    if (!identity) {
      return null;
    }
    return this.peekControllerByKey(identity.key);
  }

  /**
   * 依据 IPC event.sender 精确反查归属本插件且仍活跃的透明便签窗控制器，
   * 优先使用零 sendSync 内存 webContents.id 匹配，彻底杜绝跨文件或非本插件窗口越权调用 IPC。
   */
  findControllerByIpcEvent(
    event: unknown
  ): TransparentStickyWindowController | null {
    if (!isRecord(event) || !event.sender) {
      return null;
    }
    const sender = event.sender as { id?: unknown };
    const senderId =
      typeof sender.id === "number" && Number.isFinite(sender.id)
        ? sender.id
        : null;

    if (senderId !== null) {
      for (const [key, controller] of Array.from(this.windows.entries())) {
        if (controller.isClosedFast()) {
          this.windows.delete(key);
          continue;
        }
        if (controller.getWebContentsId() === senderId) {
          return controller;
        }
      }
    }

    const senderWindow = getBrowserWindowFromIpcEvent(event);
    for (const [key, controller] of Array.from(this.windows.entries())) {
      if (controller.isClosedFast()) {
        this.windows.delete(key);
        continue;
      }
      const ctrlWin = controller.getBrowserWindow();
      if (ctrlWin?.webContents && ctrlWin.webContents === sender) {
        return controller;
      }
      if (senderWindow && browserWindowsAreSame(ctrlWin, senderWindow)) {
        return controller;
      }
    }

    return null;
  }

  detachControllerByKey(
    key: string
  ): TransparentStickyWindowController | null {
    const controller = this.windows.get(key) ?? null;
    this.unregister(key);
    return controller;
  }

  async closeByKey(key: string): Promise<void> {
    const controller = this.getControllerByKey(key);
    if (controller) {
      await controller.close();
      this.unregister(key);
    }
  }

  pushExternalSync(
    file: TFile,
    payload: TransparentWindowExternalSyncPayload
  ): boolean {
    const controller = this.getControllerByFile(file);
    if (!controller) {
      return false;
    }
    return controller.sendExternalSync(payload);
  }

  async open(
    file: TFile,
    options: TransparentStickyWindowOpenOptions = {}
  ): Promise<boolean> {
    const context = this.resolveOpenContext(file);
    if (!context) {
      return false;
    }

    // 按 identity.key 进行并发去重，防止快速双击或快捷键连发同时拉起重复透明窗
    const { key } = context.identity;
    const inflight = this.openingPromises.get(key);
    if (inflight) {
      return inflight;
    }

    const openTask = this.openInternal(file, context, options).finally(() => {
      if (this.openingPromises.get(key) === openTask) {
        this.openingPromises.delete(key);
      }
    });
    this.openingPromises.set(key, openTask);
    return openTask;
  }

  private async openInternal(
    file: TFile,
    context: { BrowserWindow: any; identity: TransparentWindowIdentity },
    options: TransparentStickyWindowOpenOptions
  ): Promise<boolean> {
    const { BrowserWindow, identity } = context;
    this.plugin.cleanupTransparentWindowOpenState(identity);

    const tracked = this.windows.get(identity.key);
    if (tracked?.isDestroyed()) {
      this.windows.delete(identity.key);
    }

    const reusable = await this.findReusableController(
      file,
      identity,
      BrowserWindow
    );

    if (reusable) {
      reusable.focus();
      this.plugin.scheduleDelayedTransparentDuplicateCleanup(
        identity,
        BrowserWindow,
        reusable.getBrowserWindow()
      );
      return true;
    }

    try {
      const controller = await TransparentStickyWindowController.create(
        this.plugin,
        file,
        BrowserWindow,
        identity,
        options,
        () => {
          this.unregister(identity.key);
          this.plugin.handleStickyWindowClosed(file.path);
        }
      );
      this.register(identity, controller);
      const didOpen = await controller.open();

      if (didOpen) {
        this.plugin.handleStickyWindowOpened(file.path);
        if (options.showNotice !== false) {
          new Notice("透明便签窗口已打开。");
        }
        this.plugin.scheduleDelayedTransparentDuplicateCleanup(
          identity,
          BrowserWindow,
          controller.getBrowserWindow()
        );
        return true;
      }

      this.unregister(identity.key);
      return false;
    } catch (error) {
      console.error("Failed to open transparent sticky window", error);
      this.unregister(identity.key);
      if (!(error as { __stickyNotified?: boolean } | null)?.__stickyNotified) {
        new Notice("无法打开透明便签窗口。");
      }
      return false;
    }
  }

  async focus(file: TFile): Promise<boolean> {
    const context = this.resolveOpenContext(file, false);
    if (!context) {
      return false;
    }
    const reusable = await this.findReusableController(
      file,
      context.identity,
      context.BrowserWindow
    );
    if (!reusable) {
      return false;
    }
    reusable.focus();
    return true;
  }

  async closeByFile(file: TFile): Promise<void> {
    const controller = this.getControllerByFile(file);
    if (controller) {
      await controller.close();
    }
  }

  async closeAll(options: { preserveOpenState?: boolean } = {}): Promise<void> {
    const trackedControllers = Array.from(this.windows.values());
    const trackedWindows = trackedControllers.map((ctrl) =>
      ctrl.getBrowserWindow()
    );
    const vaultBasePath = getVaultBasePath(this.plugin);

    // 1. 直接关闭已跟踪的本库控制器（先刷盘保存再移除跟踪表，确保关窗前的最终 saveBody IPC 通过发送者鉴权，绝不重复 fromExisting 包装）
    for (const controller of trackedControllers) {
      controller.suppressCloseStateUpdate = Boolean(options.preserveOpenState);
      await controller.close();
    }
    this.windows.clear();

    // 2. 仅对不在 this.windows 内且明确归属当前 Vault 路径的孤儿窗做轻量关闭（严禁跨库误杀其他 Obsidian 库窗口）
    const orphanWindows: any[] = [];
    const collectScopedOrphan = (win: any, key: string | null) => {
      if (!isBrowserWindowAlive(win)) {
        return;
      }
      if (vaultBasePath && !isTransparentKeyInVault(key, vaultBasePath)) {
        return;
      }
      if (trackedWindows.some((tracked) => browserWindowsAreSame(tracked, win))) {
        return;
      }
      if (orphanWindows.some((existing) => browserWindowsAreSame(existing, win))) {
        return;
      }
      orphanWindows.push(win);
    };

    const registry = getTransparentWindowRegistry();
    for (const [key, entry] of Array.from(registry.entries())) {
      if (!vaultBasePath || isTransparentKeyInVault(key, vaultBasePath)) {
        collectScopedOrphan(entry.browserWindow, key);
        registry.delete(key);
      }
    }

    const BrowserWindow = getBrowserWindowConstructor();
    if (BrowserWindow) {
      const scopedWindows = await findAllTransparentWindows(
        BrowserWindow,
        vaultBasePath
      );
      for (const browserWindow of scopedWindows) {
        const key = await getTransparentWindowKeyFromBrowserWindow(browserWindow);
        collectScopedOrphan(browserWindow, key);
      }
    }

    for (const orphanWin of orphanWindows) {
      await flushTransparentBrowserWindowPendingSave(orphanWin);
      callBrowserWindowMethod(orphanWin, "close");
    }

    setCurrentWindowBackgroundThrottling(true);
  }

  /**
   * 专供插件同步 onunload() 生命周期使用：
   * 在作用域 IPC 频道仍存活期间同步刷盘所有待保存坐标、触发渲染层保存信号并同步关闭本库窗口。
   */
  closeAllSyncForUnload(): void {
    const trackedControllers = Array.from(this.windows.values());
    const trackedWindows = trackedControllers.map((ctrl) =>
      ctrl.getBrowserWindow()
    );
    const vaultBasePath = getVaultBasePath(this.plugin);

    for (const controller of trackedControllers) {
      controller.closeSyncForUnload();
    }

    this.windows.clear();
    this.openingPromises.clear();

    const registry = getTransparentWindowRegistry();
    for (const [key, entry] of Array.from(registry.entries())) {
      if (!vaultBasePath || isTransparentKeyInVault(key, vaultBasePath)) {
        registry.delete(key);
        const win = entry.browserWindow;
        if (
          isBrowserWindowAlive(win) &&
          !trackedWindows.some((tracked) => browserWindowsAreSame(tracked, win))
        ) {
          void flushTransparentBrowserWindowPendingSave(win);
          callBrowserWindowMethod(win, "close");
        }
      }
    }

    setCurrentWindowBackgroundThrottling(true);
  }

  private resolveOpenContext(
    file: TFile,
    showUnsupportedNotice = true
  ): { BrowserWindow: any; identity: TransparentWindowIdentity } | null {
    const identity = getTransparentWindowIdentity(this.plugin, file);
    if (!identity) {
      if (showUnsupportedNotice) {
        new Notice("当前环境无法获取本地笔记库路径，透明便签窗口暂不可用。");
      }
      return null;
    }

    const BrowserWindow = getBrowserWindowConstructor();
    if (!BrowserWindow) {
      if (showUnsupportedNotice) {
        new Notice("当前环境不支持无边框透明便签窗口。");
      }
      return null;
    }

    return { BrowserWindow, identity };
  }

  private async findReusableController(
    file: TFile,
    identity: TransparentWindowIdentity,
    BrowserWindow: any
  ): Promise<TransparentStickyWindowController | null> {
    const tracked = this.windows.get(identity.key);
    if (tracked && !tracked.isDestroyed()) {
      this.register(identity, tracked);
      return tracked;
    }
    this.windows.delete(identity.key);

    const registeredWindow = getRegisteredTransparentWindow(identity);
    if (registeredWindow) {
      return this.wrapExisting(file, identity, registeredWindow);
    }

    const scannedWindow = await findExistingTransparentWindow(
      BrowserWindow,
      identity
    );
    return scannedWindow ? this.wrapExisting(file, identity, scannedWindow) : null;
  }

  private wrapExisting(
    file: TFile,
    identity: TransparentWindowIdentity,
    browserWindow: any
  ): TransparentStickyWindowController {
    const controller = TransparentStickyWindowController.fromExisting(
      this.plugin,
      file,
      browserWindow,
      identity,
      () => {
        this.unregister(identity.key);
        this.plugin.handleStickyWindowClosed(file.path);
      }
    );
    this.register(identity, controller);
    return controller;
  }

  private register(
    identity: TransparentWindowIdentity,
    controller: TransparentStickyWindowController
  ): void {
    const wasEmpty = this.windows.size === 0;
    this.windows.set(identity.key, controller);
    registerTransparentWindow(identity, controller.getBrowserWindow());
    if (wasEmpty) {
      setCurrentWindowBackgroundThrottling(false);
    }
  }

  private unregister(key: string): void {
    this.windows.delete(key);
    unregisterTransparentWindow(key);
    if (this.windows.size === 0) {
      setCurrentWindowBackgroundThrottling(true);
    }
  }
}

export class TransparentStickyWindowController {
  private isTrackingClosed = false;
  private isClosedFlag = false;
  private isActiveResizeFlag = false;
  private cachedHwnd: bigint | null = null;
  private readonly webContentsId: number | null;
  private readonly boundFilePath: string | null;
  private boundsTimer: ReturnType<typeof setTimeout> | null = null;
  private hasPendingBoundsSave = false;
  private pendingBoundsSnapshot: TransparentWindowBounds | null = null;
  private currentPinMode: PinMode = "floating";
  private isApplyingProgrammaticBounds = false;
  public readonly geometry: StickyWindowGeometryController;
  public suppressCloseStateUpdate = false;

  private constructor(
    private readonly plugin: StickyPopoutNotesPlugin,
    private readonly file: TFile | null,
    private readonly browserWindow: any,
    private readonly html: string,
    private readonly identity: TransparentWindowIdentity | null,
    private readonly onClosed: () => void,
    initialPinMode: PinMode = "floating",
    initialCollapsed = false,
    initialExpandedHeight = DEFAULT_HEIGHT,
    initialWidth = DEFAULT_WIDTH,
    initialX = DEFAULT_X,
    initialY = DEFAULT_Y
  ) {
    this.currentPinMode = initialPinMode;
    this.boundFilePath = file?.path ?? null;
    let wcId: number | null = null;
    try {
      const rawId = browserWindow?.webContents?.id;
      if (typeof rawId === "number" && Number.isFinite(rawId)) {
        wcId = rawId;
      }
    } catch {
      wcId = null;
    }
    this.webContentsId = wcId;
    this.geometry = new StickyWindowGeometryController({
      x: initialX,
      y: initialY,
      width: initialWidth,
      expandedHeight: initialExpandedHeight,
      collapsed: initialCollapsed
    });
  }

  static fromExisting(
    plugin: StickyPopoutNotesPlugin,
    file: TFile | null,
    browserWindow: any,
    identity: TransparentWindowIdentity | null,
    onClosed: () => void
  ): TransparentStickyWindowController {
    const currentBounds = getBrowserWindowBounds(browserWindow, {
      allowCollapsedHeight: true
    });
    const savedEntry = file ? plugin.getStickyStateEntryForFile(file) : null;

    const inferredCollapsed =
      typeof savedEntry?.collapsed === "boolean"
        ? savedEntry.collapsed
        : Boolean(currentBounds && currentBounds.height < MIN_WINDOW_HEIGHT);
    const inferredExpandedHeight =
      typeof savedEntry?.expandedHeight === "number" &&
      Number.isFinite(savedEntry.expandedHeight) &&
      savedEntry.expandedHeight >= MIN_WINDOW_HEIGHT
        ? Math.round(savedEntry.expandedHeight)
        : currentBounds && currentBounds.height >= MIN_WINDOW_HEIGHT
          ? Math.round(currentBounds.height)
          : DEFAULT_HEIGHT;
    const inferredWidth =
      typeof savedEntry?.width === "number" &&
      Number.isFinite(savedEntry.width) &&
      savedEntry.width >= MIN_WINDOW_WIDTH
        ? Math.round(savedEntry.width)
        : currentBounds?.width ?? DEFAULT_WIDTH;
    const inferredPinMode: PinMode =
      savedEntry?.pinMode === "top" || savedEntry?.pinMode === "desktop"
        ? savedEntry.pinMode
        : "floating";

    const controller = new TransparentStickyWindowController(
      plugin,
      file,
      browserWindow,
      "",
      identity,
      onClosed,
      inferredPinMode,
      inferredCollapsed,
      inferredExpandedHeight,
      inferredWidth,
      currentBounds?.x ?? savedEntry?.x ?? DEFAULT_X,
      currentBounds?.y ?? savedEntry?.y ?? DEFAULT_Y
    );

    tryEnableElectronRemoteForWindow(browserWindow);
    attachTransparentWindowNavigationGuards(browserWindow);
    callBrowserWindowMethod(browserWindow, "setResizable", false);
    callBrowserWindowMethod(browserWindow, "setMaximizable", false);
    callBrowserWindowMethod(browserWindow, "setFullscreenable", false);
    if (identity) {
      callBrowserWindowMethod(browserWindow, "setTitle", identity.title);
    }
    controller.getNativeHwnd();
    controller.trackEvents();
    return controller;
  }

  static async create(
    plugin: StickyPopoutNotesPlugin,
    file: TFile,
    BrowserWindow: any,
    identity: TransparentWindowIdentity,
    openOptions: TransparentStickyWindowOpenOptions,
    onClosed: () => void
  ): Promise<TransparentStickyWindowController> {
    const raw = await plugin.app.vault.read(file);
    const parts = splitFrontmatter(raw);
    const bodyParts = extractStickyControlsBlocks(parts.body);
    const effectiveFrontmatter = plugin.getEffectiveFrontmatter(
      file,
      parts.frontmatter
    );
    const appearance = plugin.getNoteAppearance(file, parts.frontmatter);
    const geometry = plugin.getNoteWindowGeometry(file, parts.frontmatter);
    const isCollapsed = plugin.getNoteCollapsed(file, parts.frontmatter);
    const expandedHeight = plugin.getNoteExpandedHeight(file, parts.frontmatter);
    const pinMode = appearance.pinMode;
    const skipTaskbar =
      plugin.settings.skipTaskbarAlways ||
      (pinMode === "desktop" && plugin.settings.skipTaskbarInDesktopMode);

    const desiredHeight = isCollapsed
      ? COLLAPSED_WINDOW_HEIGHT
      : openOptions.height ?? geometry.height;
    const rawBounds = {
      x: openOptions.x ?? geometry.x,
      y: openOptions.y ?? geometry.y,
      width: openOptions.width ?? geometry.width,
      height: desiredHeight
    };
    const displays = (() => {
      try {
        const screen = getElectronScreenModule();
        if (!screen) return [];
        const list =
          typeof screen.getAllDisplays === "function"
            ? screen.getAllDisplays()
            : [];
        const primary =
          typeof screen.getPrimaryDisplay === "function"
            ? screen.getPrimaryDisplay()
            : null;
        const ordered = primary
          ? [primary, ...list.filter((d) => d !== primary)]
          : list;
        return ordered
          .map((d) => d?.workArea)
          .filter((area): area is DisplayWorkArea =>
            isValidDisplayWorkArea(area)
          );
      } catch {
        return [];
      }
    })();
    const safeBounds = clampWindowBoundsToDisplays(rawBounds, displays, {
      allowCollapsedHeight: isCollapsed
    });

    const initialHeight = isCollapsed
      ? COLLAPSED_WINDOW_HEIGHT
      : safeBounds.height;
    const initialMinHeight = isCollapsed
      ? MIN_COLLAPSED_WINDOW_HEIGHT
      : MIN_WINDOW_HEIGHT;

    const ipcChannels: StickyIpcChannels =
      typeof plugin.getIpcChannels === "function"
        ? plugin.getIpcChannels()
        : FALLBACK_GLOBAL_IPC_CHANNELS;

    const preloadPath = plugin.getPreloadScriptPath();
    if (!preloadPath) {
      const msg =
        "安全隔离脚本（Preload）不可用，已中止创建透明便签窗口（严禁降级为非隔离模式）。";
      new Notice(msg);
      const err = new Error(msg) as Error & { __stickyNotified?: boolean };
      err.__stickyNotified = true;
      throw err;
    }

    const html = buildTransparentStickyHtml({
      absoluteFilePath: identity.absoluteFilePath,
      appearance: {
        ...appearance,
        collapsed: isCollapsed,
        expandedHeight
      },
      alwaysOnTop: pinMode === "top",
      pinMode,
      previewMode: appearance.previewMode,
      collapsed: isCollapsed,
      expandedHeight,
      initialWidth: safeBounds.width,
      enableEdgeSnap: plugin.settings.enableEdgeSnap,
      alwaysOnTopIpcChannel: ipcChannels.alwaysOnTop,
      pinModeIpcChannel: ipcChannels.pinMode,
      closeCurrentWindowIpcChannel: ipcChannels.closeCurrent,
      collapseIpcChannel: ipcChannels.collapse,
      resizeIpcChannel: ipcChannels.resize,
      defaultFrontmatter: getDefaultFrontmatterForMode(
        plugin.settings.noteMetadataMode
      ),
      dragStartIpcChannel: ipcChannels.dragStart,
      dragStopIpcChannel: ipcChannels.dragStop,
      externalSyncIpcChannel: ipcChannels.externalSync,
      saveBodyIpcChannel: ipcChannels.saveBody,
      toggleTaskIpcChannel: ipcChannels.toggleTask,
      addTaskIpcChannel: ipcChannels.addTask,
      previewModeIpcChannel: ipcChannels.previewMode,
      updateBoundsIpcChannel: ipcChannels.updateBounds,
      launchStandaloneIpcChannel: ipcChannels.launchStandalone,
      fileKey: identity.key,
      filePath: file.path,
      frontmatter: effectiveFrontmatter,
      hiddenStickyControlsBlocks: bodyParts.hiddenBlocks,
      ipcChannel: ipcChannels.appearance,
      renderMarkdownIpcChannel: ipcChannels.renderMarkdown,
      renderMarkdownResultIpcChannel: ipcChannels.renderMarkdownResult,
      title: getBasename(file.path),
      visibleBody: bodyParts.visibleBody,
      windowTitle: identity.title,
      supportsDesktopLayer: plugin.zOrderBridge.isSupported(),
      supportsStandalone: plugin.canLaunchStandalone()
    });

    const webPreferences = {
      preload: preloadPath,
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    };

    const windowConfig: Record<string, unknown> = {
      alwaysOnTop: pinMode === "top",
      backgroundColor: "#00000000",
      frame: false,
      fullscreenable: false,
      hasShadow: false,
      height: initialHeight,
      maximizable: false,
      width: safeBounds.width,
      minWidth: MIN_WINDOW_WIDTH,
      minHeight: initialMinHeight,
      // 关键底层修复：在 Windows 下 frame: false + transparent: true + resizable: true 会附加 WS_THICKFRAME，
      // 导致每次窗口移动或高分屏 DPI 换算时被系统重复叠加隐形边框尺寸而持续膨胀。
      // 统一锁定 resizable: false，缩放完全交由自定义右下角缩放手柄通过权威尺寸接口精确控制。
      resizable: false,
      show: false,
      skipTaskbar,
      title: identity.title,
      transparent: true,
      webPreferences
    };

    if (typeof safeBounds.x === "number" && Number.isFinite(safeBounds.x)) {
      windowConfig.x = Math.round(safeBounds.x);
    }
    if (typeof safeBounds.y === "number" && Number.isFinite(safeBounds.y)) {
      windowConfig.y = Math.round(safeBounds.y);
    }

    const browserWindow = new BrowserWindow(windowConfig);
    tryEnableElectronRemoteForWindow(browserWindow);
    attachTransparentWindowNavigationGuards(browserWindow);
    setBrowserWindowMinimumSize(
      browserWindow,
      MIN_WINDOW_WIDTH,
      initialMinHeight
    );
    const createdBounds = getBrowserWindowBounds(browserWindow, {
      allowCollapsedHeight: true
    });
    if (
      createdBounds &&
      (Math.abs(createdBounds.width - safeBounds.width) > 1 ||
        Math.abs(createdBounds.height - initialHeight) > 1)
    ) {
      setBrowserWindowSizeAuthoritative(
        browserWindow,
        {
          x: safeBounds.x ?? createdBounds.x,
          y: safeBounds.y ?? createdBounds.y,
          width: safeBounds.width,
          height: initialHeight
        },
        MIN_WINDOW_WIDTH,
        initialMinHeight
      );
    }
    applyTransparentBrowserWindowAlwaysOnTop(browserWindow, pinMode === "top");

    const controller = new TransparentStickyWindowController(
      plugin,
      file,
      browserWindow,
      html,
      identity,
      onClosed,
      pinMode,
      isCollapsed,
      expandedHeight,
      safeBounds.width,
      safeBounds.x,
      safeBounds.y
    );

    callBrowserWindowMethod(browserWindow, "setTitle", identity.title);
    return controller;
  }

  getFile(): TFile | null {
    return this.file;
  }

  getFilePath(): string | null {
    return this.file?.path ?? null;
  }

  getBoundFilePath(): string | null {
    return this.boundFilePath;
  }

  getAbsoluteFilePath(): string | null {
    return this.identity?.absoluteFilePath ?? null;
  }

  getIdentity(): TransparentWindowIdentity | null {
    return this.identity;
  }

  getWebContentsId(): number | null {
    return this.webContentsId;
  }

  setPinModeState(pinMode: PinMode): void {
    this.currentPinMode = pinMode;
  }

  getLockedWidth(): number {
    return this.geometry.getLockedWidth();
  }

  getAuthoritativeHeight(): number {
    return this.geometry.getAuthoritativeHeight();
  }

  getIsCollapsed(): boolean {
    return this.geometry.isCollapsed();
  }

  getExpandedHeight(): number {
    return this.geometry.getExpandedHeight();
  }

  setUserDragging(dragging: boolean): void {
    if (dragging) {
      this.cancelPendingBoundsSave();
      this.geometry.beginDrag();
    } else {
      this.geometry.endDrag();
    }
  }

  setUserResizing(resizing: boolean): void {
    this.isActiveResizeFlag = resizing;
    if (resizing) {
      this.cancelPendingBoundsSave();
    }
  }

  cancelPendingBoundsSave(): void {
    if (this.boundsTimer !== null) {
      clearTimeout(this.boundsTimer);
      this.boundsTimer = null;
    }
    this.hasPendingBoundsSave = false;
    this.pendingBoundsSnapshot = null;
  }

  /**
   * 同步立即刷盘尚未触发的防抖坐标定时器（用于关窗与同步卸载场景，杜绝 500ms 内关窗丢坐标）。
   */
  flushPendingBoundsSaveSync(): boolean {
    if (this.boundsTimer === null && !this.hasPendingBoundsSave) {
      return false;
    }
    const explicitSnap = this.pendingBoundsSnapshot;
    this.cancelPendingBoundsSave();
    if (!this.file) {
      return false;
    }

    let targetBounds: TransparentWindowBounds | null = explicitSnap;
    if (!targetBounds && !this.isClosedFlag && isBrowserWindowAlive(this.browserWindow)) {
      const observed = getBrowserWindowBounds(this.browserWindow, {
        allowCollapsedHeight: true
      });
      if (observed) {
        targetBounds = this.geometry.resolveMoveBounds(observed);
      }
    }
    if (!targetBounds) {
      targetBounds = this.geometry.getSnapshot();
    }

    if (typeof this.plugin.persistWindowBoundsSync === "function") {
      this.plugin.persistWindowBoundsSync(this.file, targetBounds, {
        isCollapsed: this.geometry.isCollapsed(),
        expandedHeight: this.geometry.getExpandedHeight()
      });
    } else {
      void this.plugin.persistWindowBounds(this.file, targetBounds, {
        isCollapsed: this.geometry.isCollapsed(),
        expandedHeight: this.geometry.getExpandedHeight()
      });
    }
    return true;
  }

  isClosedFast(): boolean {
    return this.isClosedFlag;
  }

  isActiveResize(): boolean {
    return this.isActiveResizeFlag;
  }

  applyExplicitResizeState(
    width: number,
    height: number,
    anchorX?: number,
    anchorY?: number
  ): TransparentWindowBounds {
    return this.geometry.applyExplicitResize(width, height, anchorX, anchorY);
  }

  setCollapsedState(
    collapsed: boolean,
    expandedHeight?: number,
    anchor?: { x?: number; y?: number; width?: number }
  ): TransparentWindowBounds {
    return this.geometry.applyCollapseChange(collapsed, {
      hintExpandedHeight: expandedHeight,
      anchorX: anchor?.x,
      anchorY: anchor?.y,
      anchorWidth: anchor?.width
    });
  }

  applyProgrammaticBounds(fn: () => void): void {
    this.cancelPendingBoundsSave();
    this.isApplyingProgrammaticBounds = true;
    this.geometry.beginProgrammaticUpdate();
    try {
      fn();
    } finally {
      setTimeout(() => {
        this.isApplyingProgrammaticBounds = false;
        this.geometry.endProgrammaticUpdate();
      }, 60);
    }
  }

  scheduleDebouncedBoundsSave(explicitBounds?: TransparentWindowBounds): void {
    if (!this.file || this.isClosedFlag) {
      return;
    }
    if (this.boundsTimer !== null) {
      clearTimeout(this.boundsTimer);
    }
    this.hasPendingBoundsSave = true;
    this.pendingBoundsSnapshot = explicitBounds ?? null;
    this.boundsTimer = setTimeout(() => {
      const snapExplicit = this.pendingBoundsSnapshot;
      this.boundsTimer = null;
      this.hasPendingBoundsSave = false;
      this.pendingBoundsSnapshot = null;
      if (
        !this.file ||
        this.isClosedFlag ||
        this.isActiveResizeFlag ||
        this.geometry.isSuppressedForAutoPersist() ||
        this.isDestroyed()
      ) {
        return;
      }
      let targetBounds: TransparentWindowBounds | null = null;
      if (snapExplicit) {
        targetBounds = snapExplicit;
      } else {
        const observed = getBrowserWindowBounds(this.browserWindow, {
          allowCollapsedHeight: true
        });
        if (observed) {
          targetBounds = this.geometry.resolveMoveBounds(observed);
        }
      }
      if (!targetBounds) {
        return;
      }
      void this.plugin.persistWindowBounds(this.file, targetBounds, {
        isCollapsed: this.geometry.isCollapsed(),
        expandedHeight: this.geometry.getExpandedHeight()
      });
    }, BOUNDS_SAVE_DELAY_MS);
  }

  sendExternalSync(payload: TransparentWindowExternalSyncPayload): boolean {
    const channel =
      typeof this.plugin.getIpcChannels === "function"
        ? this.plugin.getIpcChannels().externalSync
        : TRANSPARENT_WINDOW_EXTERNAL_SYNC_IPC_CHANNEL;
    return sendToBrowserWindow(this.browserWindow, channel, payload);
  }

  async open(): Promise<boolean> {
    this.trackEvents();
    // 后台预热常驻 Win32 原生拖动与层级助手，确保用户首次拖动顶栏零冷启动延迟
    void this.plugin.zOrderBridge.warmup();

    try {
      const didLoad = await callBrowserWindowMethodAsync(
        this.browserWindow,
        "loadURL",
        createDataUrl(this.html, this.identity?.key)
      );

      if (!didLoad) {
        throw new Error("透明便签窗口内容加载接口不可用。");
      }

      if (this.identity) {
        callBrowserWindowMethod(
          this.browserWindow,
          "setTitle",
          this.identity.title
        );
      }

      callBrowserWindowMethod(this.browserWindow, "show");
      const hwnd = this.getNativeHwnd();
      const targetW = this.getLockedWidth();
      const targetH = this.getAuthoritativeHeight();
      if (this.plugin.zOrderBridge.isReadySync()) {
        void this.plugin.zOrderBridge.syncWindowLogicalSizeNative(
          this.browserWindow,
          targetW,
          targetH,
          hwnd
        );
      } else if (this.plugin.zOrderBridge.isSupported()) {
        void this.plugin.zOrderBridge.warmup().then((ready) => {
          if (ready && !this.isClosedFlag && !this.isDestroyed()) {
            void this.plugin.zOrderBridge.syncWindowLogicalSizeNative(
              this.browserWindow,
              this.getLockedWidth(),
              this.getAuthoritativeHeight(),
              this.getNativeHwnd()
            );
          }
        });
      }

      if (this.currentPinMode === "desktop") {
        await this.plugin.applyPinModeToBrowserWindow(
          this.browserWindow,
          "desktop"
        );
      } else {
        callBrowserWindowMethod(this.browserWindow, "focus");
      }

      return true;
    } catch (error) {
      console.error("Failed to load transparent sticky window HTML", error);
      callBrowserWindowMethod(this.browserWindow, "close");
      new Notice("加载透明便签窗口失败。");
      return false;
    }
  }

  focus(): void {
    callBrowserWindowMethod(this.browserWindow, "restore");
    callBrowserWindowMethod(this.browserWindow, "show");
    callBrowserWindowMethod(this.browserWindow, "moveTop");
    callBrowserWindowMethod(this.browserWindow, "focus");
  }

  getBrowserWindow(): any {
    return this.browserWindow;
  }

  getNativeHwnd(): bigint | null {
    if (this.cachedHwnd !== null) {
      return this.cachedHwnd;
    }
    if (!this.plugin.zOrderBridge.isSupported() || this.isClosedFlag) {
      return null;
    }
    this.cachedHwnd = this.plugin.zOrderBridge.resolveNativeHandle(
      this.browserWindow
    );
    return this.cachedHwnd;
  }

  isDestroyed(): boolean {
    if (this.isClosedFlag) {
      return true;
    }
    const dead = !isBrowserWindowAlive(this.browserWindow);
    if (dead) {
      this.isClosedFlag = true;
    }
    return dead;
  }

  async close(): Promise<void> {
    this.flushPendingBoundsSaveSync();
    if (this.isDestroyed()) {
      return;
    }
    await flushTransparentBrowserWindowPendingSave(this.browserWindow);
    callBrowserWindowMethod(this.browserWindow, "close");
  }

  closeSyncForUnload(): void {
    this.suppressCloseStateUpdate = true;
    this.flushPendingBoundsSaveSync();
    if (this.isDestroyed()) {
      return;
    }
    void flushTransparentBrowserWindowPendingSave(this.browserWindow);
    callBrowserWindowMethod(this.browserWindow, "close");
  }

  private trackEvents(): void {
    if (this.isTrackingClosed) {
      return;
    }
    this.isTrackingClosed = true;

    callBrowserWindowMethod(this.browserWindow, "once", "closed", () => {
      this.isClosedFlag = true;
      this.isActiveResizeFlag = false;
      this.cachedHwnd = null;
      this.cancelPendingBoundsSave();
      this.plugin.cancelDragSessionOnWindowClosed(this.identity?.key ?? null);
      if (!this.suppressCloseStateUpdate) {
        this.onClosed();
      }
    });

    // 仅在外部窗口管理器（如 FancyZones / Win+Shift+方向键）非拖拽静止后持久化位置 (x, y)：
    // 关键性能优化：
    // 1. 严禁通过 @electron/remote 在 BrowserWindow 上挂载逐像素触发的 "move" / "resize" 事件！
    //    否则在 1000Hz SetWindowPos 拖拽与高频缩放期间，Electron 主进程 CrBrowserMain 每像素都会同步执行
    //    @electron/remote valueToMeta 对象图序列化并跨进程发送 REMOTE_RENDERER_CALLBACK Mojo IPC 风暴；
    // 2. 改用仅在交互结束触发一次的 "moved" / "resized" + 失焦 "blur" 变更比对，配合纯内存状态位短路，实现拖拽期间 0 次主进程远程回调开销。
    const scheduleBoundsPersist = (onlyIfChanged = false) => {
      if (
        this.isClosedFlag ||
        this.isActiveResizeFlag ||
        this.isApplyingProgrammaticBounds ||
        this.geometry.isSuppressedForAutoPersist() ||
        !this.file ||
        this.plugin.hasActiveDragSession(this.identity?.key ?? null)
      ) {
        return;
      }
      if (this.boundsTimer !== null) {
        clearTimeout(this.boundsTimer);
      }
      this.hasPendingBoundsSave = true;
      this.pendingBoundsSnapshot = null;
      this.boundsTimer = setTimeout(() => {
        this.boundsTimer = null;
        this.hasPendingBoundsSave = false;
        void (async () => {
          if (
            this.isClosedFlag ||
            this.isActiveResizeFlag ||
            this.isApplyingProgrammaticBounds ||
            this.geometry.isSuppressedForAutoPersist() ||
            !this.file ||
            this.plugin.hasActiveDragSession(this.identity?.key ?? null) ||
            this.isDestroyed()
          ) {
            return;
          }
          const observed = getBrowserWindowBounds(this.browserWindow, {
            allowCollapsedHeight: true
          });
          if (!observed) {
            return;
          }

          const prevSnap = this.geometry.getSnapshot();
          const movedExternally =
            Math.round(observed.x) !== prevSnap.x ||
            Math.round(observed.y) !== prevSnap.y;
          const sizeDrifted =
            Math.abs(observed.width - prevSnap.width) > 1 ||
            Math.abs(observed.height - prevSnap.height) > 1;
          if (onlyIfChanged && !movedExternally && !sizeDrifted) {
            return;
          }

          let authoritative = this.geometry.resolveMoveBounds(observed);

          if (this.plugin.zOrderBridge.isSupported()) {
            if (this.plugin.settings.enableEdgeSnap) {
              this.isApplyingProgrammaticBounds = true;
              try {
                const nativeSnap =
                  await this.plugin.zOrderBridge.snapWindowToWorkAreaNative(
                    this.browserWindow,
                    EDGE_SNAP_THRESHOLD_PX,
                    authoritative.width,
                    authoritative.height,
                    this.getNativeHwnd()
                  );
                if (nativeSnap.snapped) {
                  await new Promise((r) => setTimeout(r, 12));
                  const afterSnap = getBrowserWindowBounds(this.browserWindow, {
                    allowCollapsedHeight: true
                  });
                  if (afterSnap) {
                    authoritative = this.geometry.resolveMoveBounds(afterSnap);
                  }
                }
              } finally {
                setTimeout(() => {
                  this.isApplyingProgrammaticBounds = false;
                }, 40);
              }
            } else if (sizeDrifted) {
              this.isApplyingProgrammaticBounds = true;
              try {
                await this.plugin.zOrderBridge.syncWindowLogicalSizeNative(
                  this.browserWindow,
                  authoritative.width,
                  authoritative.height,
                  this.getNativeHwnd()
                );
              } finally {
                setTimeout(() => {
                  this.isApplyingProgrammaticBounds = false;
                }, 40);
              }
            }
          } else {
            const snapped = this.plugin.settings.enableEdgeSnap
              ? applyEdgeSnapToBounds(authoritative, true)
              : { bounds: authoritative, snapped: false };
            const posChanged =
              snapped.snapped &&
              (snapped.bounds.x !== authoritative.x ||
                snapped.bounds.y !== authoritative.y);
            if (posChanged || sizeDrifted) {
              const nextX = posChanged ? snapped.bounds.x : authoritative.x;
              const nextY = posChanged ? snapped.bounds.y : authoritative.y;
              this.applyProgrammaticBounds(() => {
                setBrowserWindowPositionLocked(
                  this.browserWindow,
                  nextX,
                  nextY,
                  authoritative.width,
                  authoritative.height
                );
              });
              if (posChanged) {
                authoritative = this.geometry.resolveMoveBounds(snapped.bounds);
              }
            }
          }

          if (!this.file || this.isDestroyed()) {
            return;
          }

          await this.plugin.persistWindowBounds(this.file, authoritative, {
            isCollapsed: this.geometry.isCollapsed(),
            expandedHeight: this.geometry.getExpandedHeight()
          });
        })();
      }, BOUNDS_SAVE_DELAY_MS);
    };

    // 贴桌面模式下失焦后自动沉底到 HWND_BOTTOM，并按需比对外部快捷键 (如 Win+Shift+方向键) 引发的位移
    callBrowserWindowMethod(this.browserWindow, "on", "blur", () => {
      if (this.currentPinMode === "desktop") {
        void this.plugin.zOrderBridge.sendWindowToBottom(this.browserWindow);
      }
      scheduleBoundsPersist(true);
    });

    callBrowserWindowMethod(this.browserWindow, "on", "moved", () =>
      scheduleBoundsPersist(false)
    );
    callBrowserWindowMethod(this.browserWindow, "on", "resized", () =>
      scheduleBoundsPersist(false)
    );
  }
}
