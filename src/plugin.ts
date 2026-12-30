import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import {
  addIcon,
  MarkdownRenderer,
  MarkdownView,
  Menu,
  Notice,
  parseYaml,
  Plugin,
  setIcon,
  TFile,
  type WorkspaceLeaf
} from "obsidian";
import {
  buildScopedStickyIpcChannels,
  COLLAPSED_WINDOW_HEIGHT,
  DEFAULT_BACKGROUND_OPACITY,
  DEFAULT_BODY,
  DEFAULT_COLOR_HEX,
  DEFAULT_HEIGHT,
  DEFAULT_NOTE_METADATA_MODE,
  DEFAULT_SETTINGS,
  DEFAULT_TEXT_TONE,
  DEFAULT_WIDTH,
  DEFAULT_WINDOW_OPACITY,
  DEFAULT_X,
  DEFAULT_Y,
  EDGE_SNAP_THRESHOLD_PX,
  getDefaultFrontmatterForMode,
  MIN_COLLAPSED_WINDOW_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  TRANSPARENT_DUPLICATE_CLEANUP_DELAY_MS,
  TRANSPARENT_WINDOW_DRAG_INTERVAL_MS,
  TRANSPARENT_WINDOW_DRAG_MAX_DURATION_MS,
  TRANSPARENT_WINDOW_SLOW_TICK_WARNING_MS,
  VIEW_TYPE_STICKY_NOTE,
  WINDOW_OFFSET_CYCLE,
  WINDOW_OFFSET_PX,
  type CompletedTaskMode,
  type NoteMetadataMode,
  type PinMode,
  type StickyIpcChannels,
  type StickyNoteAppearance,
  type StickyNoteWindowOptions,
  type StickyPopoutNotesSettings,
  type TransparentOpenCleanupResult,
  type TransparentStickyWindowOpenOptions,
  type TransparentWindowAddTaskResult,
  type TransparentWindowBounds,
  type TransparentWindowBridgeResult,
  type TransparentWindowCloseCurrentResult,
  type TransparentWindowCollapseResult,
  type TransparentWindowDragSession,
  type TransparentWindowDragStartResult,
  type TransparentWindowDragStopResult,
  type TransparentWindowExternalSyncPayload,
  type TransparentWindowIdentity,
  type TransparentWindowPinModeResult,
  type TransparentWindowPreviewModeResult,
  type TransparentWindowRenderMarkdownAcceptResult,
  type TransparentWindowResizeResult,
  type TransparentWindowSaveBodyResult,
  type TransparentWindowToggleTaskResult
} from "./types";
import {
  STICKY_OBSIDIAN_ICON_ID,
  STICKY_OBSIDIAN_ICON_SVG
} from "./icons";
import {
  ALL_STICKY_FRONTMATTER_KEYS,
  describePinMode,
  formatPinModeChinese,
  formatTimestamp,
  getFiniteNumber,
  getNextPinMode,
  getPositiveNumber,
  getStickyNoteAppearance,
  getStickyNoteCollapsed,
  getStickyNoteExpandedHeight,
  getStickyNotePinMode,
  getStickyNoteUseTransparentWindow,
  getStickyWindowGeometry,
  hasStickyFrontmatterFlag,
  isRecord,
  normalizeBooleanFlag,
  normalizeCompletedTaskMode,
  normalizePinMode,
  normalizeStickyNoteBackgroundOpacity,
  normalizeStickyNoteColor,
  normalizeStickyNoteFontSize,
  normalizeStickyNoteLineHeight,
  normalizeStickyNoteTextTone,
  normalizeStickyNoteUseTransparentWindow,
  normalizeStickyNoteWindowOpacity,
  setYamlParser,
  splitFrontmatter,
  stripStickyPropertiesFromFrontmatter
} from "./frontmatter";
import {
  buildNoteFrontmatterForMetadataMode,
  extractStickyStateFromFrontmatter,
  getStickyNoteStateEntry,
  migrateMarkdownStickyFrontmatterToSidecar,
  normalizeStickyStateNoteKey,
  resolveAppearanceFromStateAndFrontmatter,
  resolveCollapsedFromStateAndFrontmatter,
  resolveExpandedHeightFromStateAndFrontmatter,
  resolveGeometryFromStateAndFrontmatter,
  resolvePinModeFromStateAndFrontmatter,
  resolveUseTransparentFromStateAndFrontmatter,
  resolveVaultStickyStatePath,
  StickyStateMemoryCache,
  synthesizeFrontmatterFromStateEntry,
  type StickyNoteStateEntry,
  type StickyStateFileSchema
} from "./sticky-state-store";
import {
  extractStickyControlsBlocks,
  restoreStickyControlsBlocks
} from "./sticky-controls";
import {
  appendMarkdownTask,
  sinkCompletedMarkdownTasks,
  toggleMarkdownTaskAtIndex
} from "./markdown-tasks";
import { sanitizeRenderedMarkdownHtml } from "./html-sanitizer";
import { ExternalSyncCoordinator } from "./sync-coordinator";
import { WindowsDesktopZOrderBridge } from "./windows-zorder";
import { ensureTransparentPreloadFile } from "./transparent-preload";
import {
  launchStandaloneStickyCompanion,
  resolveStandaloneScriptPath
} from "./standalone-launcher";
import { createWindowsDesktopStickyShortcut } from "./desktop-shortcut";
import {
  applyEdgeSnapToBounds,
  applyTransparentBrowserWindowAlwaysOnTop,
  browserWindowsAreSame,
  buildAbsoluteVaultFilePath,
  closeBrowserWindowWithFallback,
  executeBrowserWindowJavaScript,
  findTransparentWindowsMatchingIdentity,
  flushTransparentBrowserWindowPendingSave,
  formatUnknownError,
  getBrowserWindowBounds,
  getCursorScreenPoint,
  getElectronModule,
  getElectronScreenModule,
  getStickyNoteWindowOptionsFromIpcEvent,
  getTransparentWindowIdentity,
  getVaultBasePath,
  isBrowserWindowAlive,
  normalizeAbsoluteFilePath,
  normalizeStickyNoteWindowOptions,
  normalizeTransparentWindowBounds,
  pruneDestroyedTransparentWindowRegistryEntries,
  registerTransparentWindow,
  safeRegisterGlobalShortcut,
  safeUnregisterGlobalShortcut,
  sendIpcEventPayload,
  setBrowserWindowPositionLocked,
  setBrowserWindowSizeAuthoritative,
  unregisterTransparentWindowKeys
} from "./electron-utils";
import {
  TransparentStickyWindowManager,
  type TransparentStickyWindowController
} from "./transparent-manager";
import { StickyNoteView } from "./sticky-view";
import { StickyNoteAppearanceModal } from "./appearance-modal";
import { StickyPopoutNotesSettingTab } from "./settings-tab";

export default class StickyPopoutNotesPlugin extends Plugin {
  public settings: StickyPopoutNotesSettings = { ...DEFAULT_SETTINGS };
  public readonly syncCoordinator = new ExternalSyncCoordinator();
  public readonly zOrderBridge = new WindowsDesktopZOrderBridge();
  public readonly stateCache = new StickyStateMemoryCache(400);

  private transparentWindowManager: TransparentStickyWindowManager | null = null;
  private transparentWindowIpcMain: {
    removeHandler?: (channel: string) => void;
  } | null = null;
  private vaultScopeId = "";
  private ipcChannels: StickyIpcChannels = buildScopedStickyIpcChannels("default");
  private registeredIpcChannels: string[] = [];
  private transparentWindowDragSessions = new Map<
    string,
    TransparentWindowDragSession
  >();
  private preloadScriptPath: string | null = null;
  private pluginDirWatcher: fs.FSWatcher | null = null;
  private decorationRefreshRafId: number | null = null;
  private isUnloading = false;
  private readonly inFlightSelfWrites = new Map<string, number>();
  private readonly registeredGlobalHotkeys = new Set<string>();
  private readonly decoratedMarkdownViews = new WeakSet<MarkdownView>();
  private readonly propsToggleBoundContainers = new WeakSet<HTMLElement>();
  private readonly injectedViewActionEls = new Set<HTMLElement>();
  private readonly injectedInlineBarEls = new Set<HTMLElement>();
  private statusBarEl: HTMLElement | null = null;
  private statusBarLabelEl: HTMLElement | null = null;

  private ensureVaultScopeId(): string {
    if (this.vaultScopeId) {
      return this.vaultScopeId;
    }
    const basePath = getVaultBasePath(this);
    const seed = basePath
      ? normalizeAbsoluteFilePath(basePath)
      : `vault:${this.app?.vault?.getName?.() ?? "default"}`;
    this.vaultScopeId = crypto
      .createHash("sha256")
      .update(seed)
      .digest("hex")
      .slice(0, 10);
    this.ipcChannels = buildScopedStickyIpcChannels(this.vaultScopeId);
    return this.vaultScopeId;
  }

  getVaultScopeId(): string {
    return this.ensureVaultScopeId();
  }

  getIpcChannels(): StickyIpcChannels {
    this.ensureVaultScopeId();
    return this.ipcChannels;
  }

  async onload(): Promise<void> {
    this.isUnloading = false;
    setYamlParser((yaml) => parseYaml(yaml));
    addIcon(STICKY_OBSIDIAN_ICON_ID, STICKY_OBSIDIAN_ICON_SVG);
    await this.loadSettings();

    this.ensureVaultScopeId();
    this.preloadScriptPath = ensureTransparentPreloadFile(
      this.getPluginDirPath()
    );
    this.stateCache.setFilePath(this.getStickyStateFilePath());
    this.startPluginDirStateWatcher();
    // 插件加载时即刻后台预热 Win32 内核级拖动/层级助手（配合预编译缓存 .dll 毫秒级就绪）
    void this.zOrderBridge.warmup();
    this.transparentWindowManager = new TransparentStickyWindowManager(this);
    this.registerTransparentWindowIpc();

    this.registerView(
      VIEW_TYPE_STICKY_NOTE,
      (leaf) => new StickyNoteView(leaf, this)
    );

    this.addSettingTab(new StickyPopoutNotesSettingTab(this.app, this));

    // 直达入口 ④ 左侧栏便签图标：左键一键弹出当前笔记（无笔记则直接新建），右键打开完整中文总控菜单
    const ribbonEl = this.addRibbonIcon(
      STICKY_OBSIDIAN_ICON_ID,
      "弹出当前笔记为透明便签（无笔记时新建，右键打开桌面便签总控菜单）",
      () => {
        void this.handleRibbonOpenStickyNote();
      }
    );
    this.registerDomEvent(ribbonEl, "contextmenu", (evt: MouseEvent) => {
      evt.preventDefault();
      evt.stopPropagation();
      this.openMasterControlMenu(evt);
    });

    // 直达入口 ③ 右下角状态栏常驻「桌面便签」总控菜单
    this.initStatusBarMenu();

    // 直达入口 ⑤ 文件列表与编辑器纯中文右键菜单
    this.registerContextMenus();

    // 直达入口 ① & ② 笔记右上角「弹出便签」中文胶囊按钮 + 已标记便签顶部 32px 单行快捷条 + 编辑器旧属性隐藏双保险
    this.registerMarkdownViewDecorations();

    // 100% 纯简体中文命令面板
    this.registerCommands();
    this.registerVaultSyncEvents();
    this.refreshGlobalHotkeys();

    this.registerMarkdownCodeBlockProcessor(
      "sticky-controls",
      (source, el, ctx) => {
        this.renderStickyControls(source, el, ctx.sourcePath);
      }
    );

    this.app.workspace.onLayoutReady(() => {
      void (async () => {
        await this.migrateVaultStickyFrontmatter({ showNotice: false });
        this.refreshMarkdownViewDecorations();
        this.updateStatusBarCount();
        if (this.settings.restoreOpenNotesOnStartup) {
          await this.restorePreviouslyOpenStickyNotes();
        }
      })();
    });
  }

  onunload(): void {
    this.isUnloading = true;
    this.stopPluginDirStateWatcher();
    if (
      this.decorationRefreshRafId !== null &&
      typeof cancelAnimationFrame === "function"
    ) {
      cancelAnimationFrame(this.decorationRefreshRafId);
      this.decorationRefreshRafId = null;
    }
    this.unregisterOwnGlobalHotkeys();
    this.cleanupInjectedMarkdownViewDecorations();

    if (this.statusBarEl) {
      try {
        this.statusBarEl.remove();
      } catch {
        // Ignore already detached status bar item
      }
      this.statusBarEl = null;
      this.statusBarLabelEl = null;
    }

    const openAbsPaths =
      this.transparentWindowManager?.getOpenAbsoluteFilePaths() ?? [];

    // 严格同步生命周期顺序：先停拖 -> 保持作用域 IPC 存活并同步触发各窗口保存/刷盘待保存 boundsTimer/关闭窗口
    // -> 释放 Win32 助手 -> 按需交接独立伴侣 -> 最后才注销本 Vault 的作用域 IPC 频道
    this.stopAllTransparentWindowDragSessions("unload");
    this.transparentWindowManager?.closeAllSyncForUnload();
    this.transparentWindowManager = null;

    this.zOrderBridge.dispose();
    this.syncCoordinator.clearAll();

    // 若用户开启了“关闭 Obsidian 时自动交接给独立桌面便签”，则把打开的便签无缝移交到独立常驻进程
    if (
      this.settings.handoffToStandaloneOnUnload &&
      openAbsPaths.length > 0 &&
      this.canLaunchStandalone()
    ) {
      launchStandaloneStickyCompanion({
        markdownFilePaths: openAbsPaths,
        configuredScriptPath: this.settings.standaloneScriptPath,
        pluginDir: this.getPluginDirPath(),
        defaultNotesDir: this.getDefaultNotesDirPath()
      });
    }

    this.unregisterTransparentWindowIpc();
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<StickyPopoutNotesSettings> | null;
    const rawMetadataMode = loaded?.noteMetadataMode;
    const noteMetadataMode: NoteMetadataMode =
      rawMetadataMode === "chinese-compact" || rawMetadataMode === "sidecar"
        ? rawMetadataMode
        : DEFAULT_NOTE_METADATA_MODE;

    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(loaded ?? {}),
      noteMetadataMode,
      showInlineStickyBar:
        typeof loaded?.showInlineStickyBar === "boolean"
          ? loaded.showInlineStickyBar
          : DEFAULT_SETTINGS.showInlineStickyBar,
      showHeaderPopoutLabel:
        typeof loaded?.showHeaderPopoutLabel === "boolean"
          ? loaded.showHeaderPopoutLabel
          : DEFAULT_SETTINGS.showHeaderPopoutLabel,
      showStatusBarMenu:
        typeof loaded?.showStatusBarMenu === "boolean"
          ? loaded.showStatusBarMenu
          : DEFAULT_SETTINGS.showStatusBarMenu,
      hideLegacyFrontmatterInEditor:
        typeof loaded?.hideLegacyFrontmatterInEditor === "boolean"
          ? loaded.hideLegacyFrontmatterInEditor
          : DEFAULT_SETTINGS.hideLegacyFrontmatterInEditor,
      defaultFontSize: normalizeStickyNoteFontSize(
        loaded?.defaultFontSize ?? DEFAULT_SETTINGS.defaultFontSize
      ),
      defaultLineHeight: normalizeStickyNoteLineHeight(
        loaded?.defaultLineHeight ?? DEFAULT_SETTINGS.defaultLineHeight
      ),
      defaultCompletedTaskMode: normalizeCompletedTaskMode(
        loaded?.defaultCompletedTaskMode ??
          DEFAULT_SETTINGS.defaultCompletedTaskMode
      ),
      defaultAutoPreviewOnBlur:
        typeof loaded?.defaultAutoPreviewOnBlur === "boolean"
          ? loaded.defaultAutoPreviewOnBlur
          : DEFAULT_SETTINGS.defaultAutoPreviewOnBlur,
      enableEdgeSnap:
        typeof loaded?.enableEdgeSnap === "boolean"
          ? loaded.enableEdgeSnap
          : DEFAULT_SETTINGS.enableEdgeSnap,
      enableGlobalHotkeys:
        typeof loaded?.enableGlobalHotkeys === "boolean"
          ? loaded.enableGlobalHotkeys
          : DEFAULT_SETTINGS.enableGlobalHotkeys,
      globalHotkeyCreateNote:
        typeof loaded?.globalHotkeyCreateNote === "string"
          ? loaded.globalHotkeyCreateNote
          : DEFAULT_SETTINGS.globalHotkeyCreateNote,
      globalHotkeyToggleNotes:
        typeof loaded?.globalHotkeyToggleNotes === "string"
          ? loaded.globalHotkeyToggleNotes
          : DEFAULT_SETTINGS.globalHotkeyToggleNotes,
      openNotePaths: Array.isArray(loaded?.openNotePaths)
        ? loaded.openNotePaths.filter((p): p is string => typeof p === "string")
        : []
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  getAppearanceDefaults(): {
    useTransparentWindow: boolean;
    pinMode: PinMode;
    previewMode: boolean;
    fontSize: number;
    lineHeight: number;
    completedTaskMode: CompletedTaskMode;
    autoPreviewOnBlur: boolean;
  } {
    return {
      useTransparentWindow: this.settings.defaultUseTransparentWindow,
      pinMode: this.settings.defaultPinMode,
      previewMode: this.settings.defaultPreviewMode,
      fontSize: this.settings.defaultFontSize,
      lineHeight: this.settings.defaultLineHeight,
      completedTaskMode: this.settings.defaultCompletedTaskMode,
      autoPreviewOnBlur: this.settings.defaultAutoPreviewOnBlur
    };
  }

  // =========================================================================
  // sticky-state.json 旁路存储读写与旧版英文属性无损净化引擎
  // =========================================================================

  getStickyStateFilePath(): string | null {
    const pluginDir = this.getPluginDirPath();
    if (!pluginDir) {
      return null;
    }
    return resolveVaultStickyStatePath(pluginDir);
  }

  private startPluginDirStateWatcher(): void {
    this.stopPluginDirStateWatcher();
    const pluginDir = this.getPluginDirPath();
    if (!pluginDir) {
      return;
    }
    try {
      if (!fs.existsSync(pluginDir)) {
        return;
      }
      const watcher = fs.watch(
        pluginDir,
        { persistent: false },
        (_eventType, filename) => {
          if (!filename) {
            this.stateCache.markDirty();
            return;
          }
          const lower = String(filename).toLowerCase();
          if (lower.includes("sticky-state.json")) {
            this.stateCache.markDirty();
          }
        }
      );
      watcher.on?.("error", () => {
        // Ignore non-critical filesystem watcher errors
      });
      this.pluginDirWatcher = watcher;
    } catch {
      this.pluginDirWatcher = null;
    }
  }

  private stopPluginDirStateWatcher(): void {
    if (this.pluginDirWatcher) {
      try {
        this.pluginDirWatcher.close();
      } catch {
        // Ignore close error
      }
      this.pluginDirWatcher = null;
    }
  }

  getNoteKeyForPath(filePath: string): string {
    return normalizeStickyStateNoteKey(filePath);
  }

  readStickyStateStore(): StickyStateFileSchema {
    const stateFilePath = this.getStickyStateFilePath();
    if (!stateFilePath) {
      return { version: 1, notes: {} };
    }
    this.stateCache.setFilePath(stateFilePath);
    return this.stateCache.getStoreSnapshot();
  }

  peekStickyStateEntryForFile(
    fileOrPath: TFile | string
  ): Readonly<StickyNoteStateEntry> | null {
    const stateFilePath = this.getStickyStateFilePath();
    if (!stateFilePath) {
      return null;
    }
    this.stateCache.setFilePath(stateFilePath);
    const notePath =
      typeof fileOrPath === "string" ? fileOrPath : fileOrPath.path;
    return this.stateCache.peekEntry(notePath);
  }

  getStickyStateEntryForFile(
    fileOrPath: TFile | string,
    preloadedStore?: StickyStateFileSchema
  ): StickyNoteStateEntry | null {
    const notePath =
      typeof fileOrPath === "string" ? fileOrPath : fileOrPath.path;
    const stateFilePath = this.getStickyStateFilePath();
    if (stateFilePath) {
      this.stateCache.setFilePath(stateFilePath);
      if (!preloadedStore || preloadedStore === this.stateCache.getStoreSnapshot()) {
        return this.stateCache.getEntry(notePath);
      }
    }
    const store = preloadedStore ?? this.readStickyStateStore();
    return getStickyNoteStateEntry(store, this.getNoteKeyForPath(notePath));
  }

  getEffectiveFrontmatter(file: TFile, diskFrontmatter: string): string {
    const entry = this.peekStickyStateEntryForFile(file);
    return synthesizeFrontmatterFromStateEntry(entry, diskFrontmatter);
  }

  getNoteAppearance(file: TFile, diskFrontmatter: string): StickyNoteAppearance {
    return resolveAppearanceFromStateAndFrontmatter(
      this.peekStickyStateEntryForFile(file),
      diskFrontmatter,
      this.getAppearanceDefaults()
    );
  }

  getNoteWindowGeometry(
    file: TFile,
    diskFrontmatter: string
  ): StickyNoteWindowOptions & {
    width: number;
    height: number;
    collapsed: boolean;
    expandedHeight: number;
  } {
    return resolveGeometryFromStateAndFrontmatter(
      this.peekStickyStateEntryForFile(file),
      diskFrontmatter
    );
  }

  getNoteCollapsed(file: TFile, diskFrontmatter: string): boolean {
    return resolveCollapsedFromStateAndFrontmatter(
      this.peekStickyStateEntryForFile(file),
      diskFrontmatter
    );
  }

  getNoteExpandedHeight(file: TFile, diskFrontmatter: string): number {
    return resolveExpandedHeightFromStateAndFrontmatter(
      this.peekStickyStateEntryForFile(file),
      diskFrontmatter
    );
  }

  getNotePinMode(file: TFile, diskFrontmatter: string): PinMode {
    return resolvePinModeFromStateAndFrontmatter(
      this.peekStickyStateEntryForFile(file),
      diskFrontmatter,
      this.settings.defaultPinMode
    );
  }

  getNoteUseTransparentWindow(file: TFile, diskFrontmatter: string): boolean {
    return resolveUseTransparentFromStateAndFrontmatter(
      this.peekStickyStateEntryForFile(file),
      diskFrontmatter,
      this.settings.defaultUseTransparentWindow
    );
  }

  /**
   * 统一更新便签状态：
   * 1) 先无损合并已有旁路状态与笔记内可能存在的属性，持久化至 `<pluginDir>/sticky-state.json`；
   * 2) 再按 `settings.noteMetadataMode` 计算笔记 Frontmatter：
   *    - 默认 `"sidecar"` 模式下：不向 `.md` 写任何英文/技术 YAML 属性！若原文件带有旧版 14+ 行英文属性则自动剥离；若原文件已无便签属性，则完全不触碰 `.md` 文件（零闪烁、零多余写入）；
   *    - `"chinese-compact"` 模式下：仅维护 3 项极简中文属性（`桌面便签`、`便签配色`、`窗口层级`）。
   */
  async updateStickyNoteState(
    file: TFile,
    patch: Partial<StickyNoteStateEntry>
  ): Promise<{
    entry: StickyNoteStateEntry;
    effectiveFrontmatter: string;
    diskFrontmatter: string;
  }> {
    const currentRaw = await this.app.vault.read(file);
    const currentParts = splitFrontmatter(currentRaw);
    const existingEntry = this.getStickyStateEntryForFile(file);
    const fmExtracted = extractStickyStateFromFrontmatter(
      currentParts.frontmatter
    );

    const baseDefaults: StickyNoteStateEntry = {
      sticky: true,
      color: DEFAULT_COLOR_HEX,
      backgroundOpacity: DEFAULT_BACKGROUND_OPACITY,
      textTone: DEFAULT_TEXT_TONE,
      windowOpacity: DEFAULT_WINDOW_OPACITY,
      useTransparentWindow: this.settings.defaultUseTransparentWindow,
      pinMode: this.settings.defaultPinMode,
      previewMode: this.settings.defaultPreviewMode,
      fontSize: this.settings.defaultFontSize,
      lineHeight: this.settings.defaultLineHeight,
      completedTaskMode: this.settings.defaultCompletedTaskMode,
      autoPreviewOnBlur: this.settings.defaultAutoPreviewOnBlur,
      collapsed: false,
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      expandedHeight: DEFAULT_HEIGHT
    };

    const mergedPatch: Partial<StickyNoteStateEntry> = {
      ...baseDefaults,
      ...(existingEntry ?? {}),
      ...(fmExtracted ?? {}),
      ...patch,
      sticky: patch.sticky ?? true,
      updatedAt: Date.now()
    };

    const stateFilePath = this.getStickyStateFilePath();
    const noteKey = this.getNoteKeyForPath(file.path);
    let savedEntry: StickyNoteStateEntry;
    if (stateFilePath) {
      this.stateCache.setFilePath(stateFilePath);
      savedEntry = this.stateCache.upsert(noteKey, mergedPatch);
    } else {
      savedEntry = {
        ...baseDefaults,
        ...mergedPatch,
        sticky: mergedPatch.sticky ?? true,
        updatedAt: Date.now()
      };
    }

    let latestDiskFrontmatter = currentParts.frontmatter;
    const previewSync = buildNoteFrontmatterForMetadataMode({
      mode: this.settings.noteMetadataMode,
      entry: savedEntry,
      existingRawMarkdown: currentRaw
    });

    if (previewSync.changed) {
      await this.runWithSelfWriteGuard(file, async () => {
        await this.app.vault.process(file, (diskRaw) => {
          const diskParts = splitFrontmatter(diskRaw);
          const built = buildNoteFrontmatterForMetadataMode({
            mode: this.settings.noteMetadataMode,
            entry: savedEntry,
            existingRawMarkdown: diskRaw
          });
          if (!built.changed) {
            latestDiskFrontmatter = diskParts.frontmatter;
            return diskRaw;
          }
          const nextParts = splitFrontmatter(built.nextRawMarkdown);
          if (nextParts.body !== diskParts.body) {
            console.error(
              "检测到正文完整性校验不一致，已中止重写笔记头部：",
              file.path
            );
            latestDiskFrontmatter = diskParts.frontmatter;
            return diskRaw;
          }
          latestDiskFrontmatter = nextParts.frontmatter;
          this.recordSelfWrite(file, built.nextRawMarkdown);
          return built.nextRawMarkdown;
        });
      });
    }

    this.refreshMarkdownViewDecorations();

    return {
      entry: savedEntry,
      effectiveFrontmatter: synthesizeFrontmatterFromStateEntry(
        savedEntry,
        latestDiskFrontmatter
      ),
      diskFrontmatter: latestDiskFrontmatter
    };
  }

  /**
   * 扫描当前库全部 `.md` 笔记，将旧版英文便签属性无损迁移进 `sticky-state.json` 并按当前 `noteMetadataMode` 净化笔记头部。
   */
  async migrateVaultStickyFrontmatter(options?: {
    showNotice?: boolean;
    applyCurrentModeToAllStickies?: boolean;
  }): Promise<{ scannedCount: number; migratedCount: number }> {
    const stateFilePath = this.getStickyStateFilePath();
    if (stateFilePath) {
      this.stateCache.setFilePath(stateFilePath);
    }
    const files = this.app.vault.getMarkdownFiles();
    let migratedCount = 0;

    for (const file of files) {
      try {
        const noteKey = this.getNoteKeyForPath(file.path);
        const existingEntry = this.stateCache.getEntry(noteKey);

        // 先利用内存 metadataCache O(1) 过滤普通无属性笔记，彻底消除对数千篇非便签笔记的启动全盘磁盘读取
        const fileCache = this.app.metadataCache.getFileCache(file);
        if (fileCache !== null && fileCache !== undefined) {
          const cachedFm = fileCache.frontmatter;
          const hasCachedStickyKey = Boolean(
            cachedFm &&
              Object.keys(cachedFm).some((k) => ALL_STICKY_FRONTMATTER_KEYS.has(k))
          );
          if (
            !hasCachedStickyKey &&
            !(options?.applyCurrentModeToAllStickies && existingEntry?.sticky)
          ) {
            continue;
          }
        }

        const raw = await this.app.vault.read(file);
        const parts = splitFrontmatter(raw);
        const hasStickyFm = hasStickyFrontmatterFlag(parts.frontmatter);

        if (
          !hasStickyFm &&
          !(options?.applyCurrentModeToAllStickies && existingEntry?.sticky)
        ) {
          continue;
        }

        const migration = migrateMarkdownStickyFrontmatterToSidecar({
          rawMarkdown: raw,
          existingEntry,
          mode: this.settings.noteMetadataMode
        });

        let latestEntry = migration.extractedEntry ?? existingEntry;
        if (stateFilePath && migration.extractedEntry) {
          latestEntry = this.stateCache.upsert(
            noteKey,
            migration.extractedEntry
          );
        }

        if (!migration.changed) {
          // 当用户在设置页切换为「极简中文属性模式」时，对已处于纯净零属性的便签也同步补齐 3 项中文属性
          if (
            options?.applyCurrentModeToAllStickies &&
            latestEntry?.sticky
          ) {
            const modeBuilt = buildNoteFrontmatterForMetadataMode({
              mode: this.settings.noteMetadataMode,
              entry: latestEntry,
              existingRawMarkdown: raw
            });
            if (
              modeBuilt.changed &&
              splitFrontmatter(modeBuilt.nextRawMarkdown).body === parts.body
            ) {
              let didWrite = false;
              await this.runWithSelfWriteGuard(file, async () => {
                await this.app.vault.process(file, (diskRaw) => {
                  const diskParts = splitFrontmatter(diskRaw);
                  const diskBuilt = buildNoteFrontmatterForMetadataMode({
                    mode: this.settings.noteMetadataMode,
                    entry: latestEntry!,
                    existingRawMarkdown: diskRaw
                  });
                  if (
                    !diskBuilt.changed ||
                    splitFrontmatter(diskBuilt.nextRawMarkdown).body !==
                      diskParts.body
                  ) {
                    return diskRaw;
                  }
                  didWrite = true;
                  this.recordSelfWrite(file, diskBuilt.nextRawMarkdown);
                  return diskBuilt.nextRawMarkdown;
                });
              });
              if (didWrite) {
                migratedCount += 1;
              }
            }
          }
          continue;
        }

        if (splitFrontmatter(migration.cleanedMarkdown).body !== parts.body) {
          console.error(
            "迁移旧版便签属性时检测到正文不一致，已跳过文件：",
            file.path
          );
          continue;
        }

        let didClean = false;
        await this.runWithSelfWriteGuard(file, async () => {
          await this.app.vault.process(file, (diskRaw) => {
            const diskParts = splitFrontmatter(diskRaw);
            const diskMigration = migrateMarkdownStickyFrontmatterToSidecar({
              rawMarkdown: diskRaw,
              existingEntry: latestEntry,
              mode: this.settings.noteMetadataMode
            });
            if (
              !diskMigration.changed ||
              splitFrontmatter(diskMigration.cleanedMarkdown).body !==
                diskParts.body
            ) {
              return diskRaw;
            }
            didClean = true;
            this.recordSelfWrite(file, diskMigration.cleanedMarkdown);
            return diskMigration.cleanedMarkdown;
          });
        });

        if (didClean) {
          migratedCount += 1;
        }
      } catch (error) {
        console.warn("迁移便签属性时跳过异常文件：", file.path, error);
      }
    }

    this.refreshMarkdownViewDecorations();

    if (options?.showNotice) {
      if (migratedCount > 0) {
        new Notice(
          `已无损整理 ${migratedCount} 篇便签笔记的属性头部，正文与外观位置 100% 完整保留。`
        );
      } else {
        new Notice("当前库内所有便签笔记均已是整洁状态，无需额外清理。");
      }
    }

    return {
      scannedCount: files.length,
      migratedCount
    };
  }

  /**
   * 取消某篇笔记的桌面便签标记（从旁路状态移除、剥离残余便签属性、关闭已弹出的便签窗并隐藏顶部操作条）。
   */
  async unmarkFileAsSticky(file: TFile): Promise<void> {
    await this.transparentWindowManager?.closeByFile(file);
    this.closePopoutViewsForPath(file.path);
    this.handleStickyWindowClosed(file.path);

    const stateFilePath = this.getStickyStateFilePath();
    if (stateFilePath) {
      this.stateCache.setFilePath(stateFilePath);
      this.stateCache.remove(this.getNoteKeyForPath(file.path));
    }

    try {
      const raw = await this.app.vault.read(file);
      const stripped = stripStickyPropertiesFromFrontmatter(raw);
      if (
        stripped.changed &&
        splitFrontmatter(stripped.cleanedMarkdown).body ===
          splitFrontmatter(raw).body
      ) {
        await this.runWithSelfWriteGuard(file, async () => {
          await this.app.vault.process(file, (diskRaw) => {
            const diskParts = splitFrontmatter(diskRaw);
            const diskStripped = stripStickyPropertiesFromFrontmatter(diskRaw);
            if (
              !diskStripped.changed ||
              splitFrontmatter(diskStripped.cleanedMarkdown).body !==
                diskParts.body
            ) {
              return diskRaw;
            }
            this.recordSelfWrite(file, diskStripped.cleanedMarkdown);
            return diskStripped.cleanedMarkdown;
          });
        });
      }
    } catch (error) {
      console.warn("清理取消便签后的残余属性失败：", error);
    }

    this.refreshMarkdownViewDecorations();
    this.updateStatusBarCount();
    new Notice(`已取消「${file.basename}」的桌面便签标记。`);
  }

  // =========================================================================
  // 全局快捷键与录制暂停保护
  // =========================================================================

  /**
   * 在设置页录制快捷键期间临时挂起本插件注册的全局热键，避免操作系统拦截用户正在按下的现有组合键。
   */
  suspendGlobalHotkeysForRecording(): void {
    this.unregisterOwnGlobalHotkeys();
  }

  /**
   * 精确注册/更新本插件专属全局快捷键，卸载或变更时仅精确注销自己注册过的键位，绝不调用 unregisterAll()。
   */
  refreshGlobalHotkeys(): void {
    this.unregisterOwnGlobalHotkeys();
    if (this.isUnloading || !this.settings.enableGlobalHotkeys) {
      return;
    }

    const createHotkey = this.settings.globalHotkeyCreateNote.trim();
    if (createHotkey) {
      const res = safeRegisterGlobalShortcut(createHotkey, () => {
        void this.createStickyNote({ bringToFront: true });
      });
      if (res.ok && res.accelerator) {
        this.registeredGlobalHotkeys.add(res.accelerator);
      }
    }

    const toggleHotkey = this.settings.globalHotkeyToggleNotes.trim();
    if (
      toggleHotkey &&
      toggleHotkey.toLowerCase() !== createHotkey.toLowerCase()
    ) {
      const res = safeRegisterGlobalShortcut(toggleHotkey, () => {
        void this.summonOrOpenStickyNotesFromGlobalHotkey();
      });
      if (res.ok && res.accelerator) {
        this.registeredGlobalHotkeys.add(res.accelerator);
      }
    }
  }

  private unregisterOwnGlobalHotkeys(): void {
    for (const accelerator of Array.from(this.registeredGlobalHotkeys)) {
      safeUnregisterGlobalShortcut(accelerator);
    }
    this.registeredGlobalHotkeys.clear();
  }

  private async summonOrOpenStickyNotesFromGlobalHotkey(): Promise<void> {
    const focusedCount =
      this.transparentWindowManager?.focusAllOpenWindows() ?? 0;
    if (focusedCount > 0) {
      return;
    }

    const store = this.readStickyStateStore();
    const stickyFiles = this.app.vault
      .getMarkdownFiles()
      .filter((file) => this.isStickyFile(file, store));
    if (stickyFiles.length > 0) {
      await this.openAllStickyNotes();
      return;
    }

    await this.createStickyNote({ bringToFront: true });
  }

  // =========================================================================
  // 五大零键盘纯中文鼠标直达入口
  // =========================================================================

  private getActiveMarkdownFile(): TFile | null {
    const activeMarkdownView =
      this.app.workspace.getActiveViewOfType(MarkdownView);
    const activeFile =
      activeMarkdownView?.file ?? this.app.workspace.getActiveFile();
    if (activeFile instanceof TFile && activeFile.extension === "md") {
      return activeFile;
    }
    return null;
  }

  private async handleRibbonOpenStickyNote(): Promise<void> {
    const activeFile = this.getActiveMarkdownFile();
    if (activeFile) {
      await this.openStickyNoteWithPreference(activeFile);
      return;
    }
    await this.createStickyNote();
  }

  private initStatusBarMenu(): void {
    const item = this.addStatusBarItem();
    item.addClass("mod-clickable", "sticky-status-bar-item");
    item.setAttribute("aria-label", "打开桌面便签总控菜单");
    item.setAttribute("title", "点击打开桌面便签总控菜单");

    const iconSpan = item.createSpan({ cls: "sticky-status-bar-icon" });
    setIcon(iconSpan, STICKY_OBSIDIAN_ICON_ID);

    this.statusBarLabelEl = item.createSpan({
      cls: "sticky-status-bar-label",
      text: "桌面便签"
    });

    const openMenuHandler = (evt: MouseEvent) => {
      evt.preventDefault();
      evt.stopPropagation();
      this.openMasterControlMenu(evt);
    };
    this.registerDomEvent(item, "click", openMenuHandler);
    this.registerDomEvent(item, "contextmenu", openMenuHandler);

    this.statusBarEl = item;
    this.refreshStatusBarVisibility();
    this.updateStatusBarCount();
  }

  refreshStatusBarVisibility(): void {
    if (!this.statusBarEl) {
      return;
    }
    this.statusBarEl.classList.toggle(
      "is-hidden",
      !this.settings.showStatusBarMenu
    );
  }

  updateStatusBarCount(): void {
    if (!this.statusBarLabelEl) {
      return;
    }
    const transparentCount =
      this.transparentWindowManager?.getOpenControllers().length ?? 0;
    const popoutViewCount = this.app.workspace
      .getLeavesOfType(VIEW_TYPE_STICKY_NOTE)
      .filter(
        (leaf) =>
          leaf.view instanceof StickyNoteView && !leaf.view.isViewClosed()
      ).length;
    const openCount = transparentCount + popoutViewCount;
    this.statusBarLabelEl.setText(
      openCount > 0 ? `桌面便签 (${openCount})` : "桌面便签"
    );
  }

  /**
   * 打开纯中文「桌面便签」总控菜单（状态栏点击、左侧栏图标右键与命令面板共用）。
   */
  openMasterControlMenu(evt?: MouseEvent): void {
    const menu = new Menu();
    const activeFile = this.getActiveMarkdownFile();
    const isWin =
      typeof process !== "undefined" && process.platform === "win32";

    menu.addItem((item) =>
      item
        .setTitle("新建桌面透明便签")
        .setIcon("plus")
        .onClick(() => {
          void this.createStickyNote({ bringToFront: true });
        })
    );

    menu.addItem((item) =>
      item
        .setTitle("当前笔记弹出为透明便签")
        .setIcon(STICKY_OBSIDIAN_ICON_ID)
        .onClick(() => {
          void this.openCurrentNoteAsTransparentStickyWindow();
        })
    );

    menu.addItem((item) =>
      item
        .setTitle("打开库内全部桌面便签")
        .setIcon("layers")
        .onClick(() => {
          void this.openAllStickyNotes();
        })
    );

    if (isWin) {
      menu.addSeparator();

      menu.addItem((item) =>
        item
          .setTitle("当前笔记脱离 Obsidian 独立常驻")
          .setIcon("monitor")
          .onClick(() => {
            const target = this.getActiveMarkdownFile();
            if (!target) {
              new Notice("请先打开一篇 Markdown 笔记。");
              return;
            }
            void this.markFileAsSticky(target).then(() => {
              this.launchStandaloneForFiles([target], true);
            });
          })
      );

      menu.addItem((item) =>
        item
          .setTitle("全部便签交接给独立桌面常驻")
          .setIcon("external-link")
          .onClick(() => {
            void this.launchAllStickyNotesStandalone();
          })
      );

      menu.addItem((item) =>
        item
          .setTitle("在 Windows 桌面创建快捷启动图标")
          .setIcon("app-window")
          .onClick(() => {
            this.createDesktopShortcutWithNotice();
          })
      );
    }

    menu.addSeparator();

    if (activeFile) {
      menu.addItem((item) =>
        item
          .setTitle("调整当前便签外观与排版")
          .setIcon("palette")
          .onClick(() => {
            new StickyNoteAppearanceModal(this, activeFile).open();
          })
      );
    }

    menu.addItem((item) =>
      item
        .setTitle("清理库内旧版英文笔记属性")
        .setIcon("sparkles")
        .onClick(() => {
          void this.migrateVaultStickyFrontmatter({
            showNotice: true,
            applyCurrentModeToAllStickies: true
          });
        })
    );

    menu.addItem((item) =>
      item
        .setTitle("桌面便签插件设置")
        .setIcon("settings")
        .onClick(() => {
          this.openPluginSettingsTab();
        })
    );

    menu.addSeparator();

    menu.addItem((item) =>
      item
        .setTitle("关闭全部透明便签窗")
        .setIcon("x-circle")
        .onClick(() => {
          void this.closeAllTransparentStickyWindows();
        })
    );

    if (evt) {
      menu.showAtMouseEvent(evt);
    } else {
      menu.showAtPosition({
        x: Math.round(window.innerWidth / 2 - 110),
        y: Math.round(window.innerHeight / 3)
      });
    }
  }

  private openPluginSettingsTab(): void {
    const appWithSetting = this.app as unknown as {
      setting?: {
        open?: () => void;
        openTabById?: (id: string) => void;
      };
    };
    appWithSetting.setting?.open?.();
    appWithSetting.setting?.openTabById?.(this.manifest.id);
  }

  createDesktopShortcutWithNotice(): void {
    const result = createWindowsDesktopStickyShortcut({
      vaultBasePath: getVaultBasePath(this),
      pluginDir: this.getPluginDirPath(),
      configuredScriptPath: this.settings.standaloneScriptPath
    });

    if (!result.ok) {
      new Notice(result.error ?? "创建 Windows 桌面快捷图标失败。");
      return;
    }

    const createdName = result.shortcutPath
      ? path.basename(result.shortcutPath, ".lnk")
      : "桌面透明便签";
    new Notice(
      `已在 Windows 桌面创建「${createdName}」快捷启动图标，双击即可免开 Obsidian 直接唤起当前库的桌面便签！`
    );
  }

  private async launchAllStickyNotesStandalone(): Promise<void> {
    const openPaths =
      this.transparentWindowManager?.getOpenFilePaths() ?? [];
    let files = openPaths
      .map((p) => this.app.vault.getAbstractFileByPath(p))
      .filter((f): f is TFile => f instanceof TFile && f.extension === "md");

    if (files.length === 0) {
      const store = this.readStickyStateStore();
      files = this.app.vault
        .getMarkdownFiles()
        .filter((file) => this.isStickyFile(file, store));
    }

    if (files.length === 0) {
      new Notice("当前库中还没有已打开或已标记的桌面便签。");
      return;
    }

    this.launchStandaloneForFiles(files, true);
  }

  private registerContextMenus(): void {
    const appendStickyMenuItems = (menu: Menu, file: TFile) => {
      menu.addItem((item) => {
        item
          .setTitle("弹出为透明桌面便签")
          .setIcon(STICKY_OBSIDIAN_ICON_ID)
          .onClick(() => {
            void this.openTransparentStickyWindow(file);
          });
      });

      if (typeof process !== "undefined" && process.platform === "win32") {
        menu.addItem((item) => {
          item
            .setTitle("以独立常驻桌面便签打开")
            .setIcon("monitor")
            .onClick(() => {
              void this.markFileAsSticky(file).then(() => {
                this.launchStandaloneForFiles([file], true);
              });
            });
        });
      }

      menu.addItem((item) => {
        item
          .setTitle("调整便签外观与排版")
          .setIcon("palette")
          .onClick(() => {
            new StickyNoteAppearanceModal(this, file).open();
          });
      });
    };

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, abstractFile) => {
        if (abstractFile instanceof TFile && abstractFile.extension === "md") {
          appendStickyMenuItems(menu, abstractFile);
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, _editor, info) => {
        const file = info.file;
        if (file instanceof TFile && file.extension === "md") {
          appendStickyMenuItems(menu, file);
        }
      })
    );
  }

  private registerMarkdownViewDecorations(): void {
    this.refreshMarkdownViewDecorations();
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.scheduleRefreshMarkdownViewDecorations();
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.scheduleRefreshMarkdownViewDecorations();
      })
    );
    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        this.scheduleRefreshMarkdownViewDecorations();
      })
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", () => {
        this.scheduleRefreshMarkdownViewDecorations();
      })
    );
  }

  private scheduleRefreshMarkdownViewDecorations(): void {
    if (this.isUnloading || this.decorationRefreshRafId !== null) {
      return;
    }
    if (typeof requestAnimationFrame === "function") {
      this.decorationRefreshRafId = requestAnimationFrame(() => {
        this.decorationRefreshRafId = null;
        this.refreshMarkdownViewDecorations();
      });
    } else {
      this.refreshMarkdownViewDecorations();
    }
  }

  /**
   * 同步刷新所有打开的 MarkdownView：
   * 1) 笔记右上角显眼中文胶囊按钮 `[📌 弹出便签]` / `[📌 已弹出 · 聚焦]`；
   * 2) 已标记便签笔记顶部的 32px 单行中文快捷胶囊控制条（`.sticky-inline-note-bar`）；
   * 3) 编辑器旧版技术属性自动隐藏双保险类（`.is-sticky-clean-props`）。
   */
  private pruneDetachedDecorations(): void {
    for (const el of Array.from(this.injectedViewActionEls)) {
      if (!el.isConnected) {
        this.injectedViewActionEls.delete(el);
      }
    }
    for (const bar of Array.from(this.injectedInlineBarEls)) {
      if (!bar.isConnected) {
        this.injectedInlineBarEls.delete(bar);
      }
    }
  }

  refreshMarkdownViewDecorations(): void {
    if (this.isUnloading) {
      return;
    }

    this.pruneDetachedDecorations();
    const store = this.readStickyStateStore();
    const leaves = this.app.workspace.getLeavesOfType("markdown");

    for (const leaf of leaves) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) {
        continue;
      }

      const file = view.file;
      const isMdFile = file instanceof TFile && file.extension === "md";
      const isSticky = isMdFile && this.isStickyFile(file, store);
      const isOpenTransparent =
        isMdFile &&
        this.transparentWindowManager?.getControllerByFile(file) !== null;

      this.syncMarkdownViewHeaderButton(view, file, isOpenTransparent);
      this.syncMarkdownViewCleanPropsClass(view, file, isSticky);
      this.syncMarkdownViewInlineStickyBar(
        view,
        file,
        isSticky,
        isOpenTransparent,
        store
      );
    }
  }

  private syncMarkdownViewHeaderButton(
    view: MarkdownView,
    file: TFile | null,
    isOpenTransparent: boolean
  ): void {
    let actionEl = view.containerEl.querySelector(
      '[data-sticky-popout-action="true"]'
    ) as HTMLElement | null;

    if (!actionEl) {
      actionEl = view.addAction(
        STICKY_OBSIDIAN_ICON_ID,
        "将当前笔记弹出为透明桌面便签",
        (evt) => {
          evt.preventDefault();
          evt.stopPropagation();
          const targetFile = view.file ?? this.getActiveMarkdownFile();
          if (!targetFile) {
            new Notice("当前没有可弹出的 Markdown 笔记。");
            return;
          }
          if (
            this.transparentWindowManager?.getControllerByFile(targetFile) !==
            null
          ) {
            void this.focusTransparentStickyWindow(targetFile);
            return;
          }
          void this.openTransparentStickyWindow(targetFile);
        }
      );
      actionEl.dataset.stickyPopoutAction = "true";
      actionEl.addClass("sticky-popout-view-action");
      actionEl.createSpan({ cls: "sticky-popout-action-label" });
      actionEl.addEventListener("contextmenu", (evt: MouseEvent) => {
        evt.preventDefault();
        evt.stopPropagation();
        this.openMasterControlMenu(evt);
      });
      this.decoratedMarkdownViews.add(view);
      this.injectedViewActionEls.add(actionEl);
    }

    const showLabel = Boolean(this.settings.showHeaderPopoutLabel);
    const hasActiveOpen = Boolean(file && isOpenTransparent);
    const actionSig = `${Boolean(file)}|${hasActiveOpen ? 1 : 0}|${showLabel ? 1 : 0}`;
    if (actionEl.dataset.stickyActionSig === actionSig) {
      return;
    }
    actionEl.dataset.stickyActionSig = actionSig;

    const labelEl =
      (actionEl.querySelector(".sticky-popout-action-label") as HTMLElement | null) ??
      actionEl.createSpan({ cls: "sticky-popout-action-label" });

    actionEl.classList.toggle("has-label", showLabel);
    actionEl.classList.toggle("is-open-active", hasActiveOpen);

    const labelText = isOpenTransparent ? "已弹出 · 聚焦" : "弹出便签";
    const tooltipText = isOpenTransparent
      ? "该便签已在桌面弹出，点击立即聚焦（右键打开总控菜单）"
      : "将当前笔记弹出为透明桌面便签（右键打开总控菜单）";

    labelEl.setText(labelText);
    actionEl.setAttribute("aria-label", tooltipText);
    actionEl.setAttribute("title", tooltipText);
  }

  private getCleanPropsEligibility(file: TFile | null, isSticky: boolean): boolean {
    if (
      !this.settings.hideLegacyFrontmatterInEditor ||
      !isSticky ||
      !(file instanceof TFile)
    ) {
      return false;
    }

    const fmCache = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fmCache) {
      // 纯净 sidecar 便签本身无盘面 Frontmatter，绝不屏蔽 .metadata-container，确保 Ctrl+; / 添加 tags 畅通无阻
      return false;
    }
    const fmKeys = Object.keys(fmCache).filter((key) => key !== "position");
    const hasStickyFmKeys = fmKeys.some((key) =>
      ALL_STICKY_FRONTMATTER_KEYS.has(key)
    );
    const nonStickyUserKeys = fmKeys.filter(
      (key) => !ALL_STICKY_FRONTMATTER_KEYS.has(key)
    );
    return hasStickyFmKeys && nonStickyUserKeys.length === 0;
  }

  private syncMarkdownViewCleanPropsClass(
    view: MarkdownView,
    file: TFile | null,
    isSticky: boolean
  ): void {
    const shouldFoldProps = this.getCleanPropsEligibility(file, isSticky);
    if (!shouldFoldProps) {
      view.containerEl.removeClass("is-sticky-clean-props");
      view.containerEl.removeClass("is-sticky-props-expanded");
      return;
    }

    view.containerEl.addClass("is-sticky-clean-props");

    if (!this.propsToggleBoundContainers.has(view.containerEl)) {
      this.propsToggleBoundContainers.add(view.containerEl);
      this.registerDomEvent(
        view.containerEl,
        "click",
        (evt: MouseEvent) => {
          if (!view.containerEl.hasClass("is-sticky-clean-props")) {
            return;
          }
          const target = evt.target as HTMLElement | null;
          const heading = target?.closest(".metadata-properties-heading");
          if (!heading) {
            return;
          }
          const expanded = !view.containerEl.hasClass(
            "is-sticky-props-expanded"
          );
          view.containerEl.toggleClass("is-sticky-props-expanded", expanded);
          const container = heading.closest(".metadata-container");
          if (expanded && container?.classList.contains("is-collapsed")) {
            container.classList.remove("is-collapsed");
          }
        },
        true
      );
    }
  }

  private syncMarkdownViewInlineStickyBar(
    view: MarkdownView,
    file: TFile | null,
    isSticky: boolean,
    isOpenTransparent: boolean,
    store: StickyStateFileSchema
  ): void {
    const existingBar = view.contentEl.querySelector(
      ".sticky-inline-note-bar"
    ) as HTMLElement | null;

    if (
      !this.settings.showInlineStickyBar ||
      !isSticky ||
      !(file instanceof TFile)
    ) {
      if (existingBar) {
        existingBar.remove();
        this.injectedInlineBarEls.delete(existingBar);
      }
      return;
    }

    const entry = this.peekStickyStateEntryForFile(file);
    const fmCache = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const activeColor = normalizeStickyNoteColor(
      entry?.color ??
        fmCache?.["便签配色"] ??
        fmCache?.["便签颜色"] ??
        fmCache?.["颜色"] ??
        fmCache?.color ??
        DEFAULT_COLOR_HEX
    );
    const activePinMode = normalizePinMode(
      entry?.pinMode ??
        fmCache?.["窗口层级"] ??
        fmCache?.["便签层级"] ??
        fmCache?.["层级"] ??
        fmCache?.pinMode,
      fmCache?.transparentAlwaysOnTop,
      this.settings.defaultPinMode
    );

    const canToggleFoldedProps = this.getCleanPropsEligibility(file, isSticky);
    const propsExpanded =
      canToggleFoldedProps &&
      view.containerEl.hasClass("is-sticky-props-expanded");

    const barSig = `${file.path}|${activeColor}|${activePinMode}|${isOpenTransparent ? 1 : 0}|${canToggleFoldedProps ? 1 : 0}|${propsExpanded ? 1 : 0}`;
    if (existingBar && existingBar.dataset.stickyBarSig === barSig) {
      return;
    }

    let barEl = existingBar;
    if (!barEl) {
      barEl = document.createElement("div");
      barEl.className = "sticky-inline-note-bar";
      view.contentEl.prepend(barEl);
      this.injectedInlineBarEls.add(barEl);
    }
    barEl.dataset.stickyBarSig = barSig;

    barEl.empty();

    const leftGroup = barEl.createDiv({ cls: "sticky-inline-bar-left" });
    const badgeEl = leftGroup.createDiv({ cls: "sticky-inline-badge" });
    const colorDot = badgeEl.createSpan({
      cls: "sticky-inline-color-dot",
      attr: {
        title: "点击调整便签配色与字号",
        "aria-label": "点击调整便签配色与字号"
      }
    });
    colorDot.style.backgroundColor = activeColor;
    colorDot.addEventListener("click", () => {
      new StickyNoteAppearanceModal(this, file, () => {
        this.refreshMarkdownViewDecorations();
      }).open();
    });
    badgeEl.createSpan({
      cls: "sticky-inline-badge-text",
      text: "桌面便签"
    });

    const layerGroup = leftGroup.createDiv({
      cls: "sticky-inline-layer-group",
      attr: { "aria-label": "切换便签窗口层级" }
    });
    const pinModes: PinMode[] = this.zOrderBridge.isSupported()
      ? ["floating", "top", "desktop"]
      : ["floating", "top"];

    for (const mode of pinModes) {
      const modeLabel = formatPinModeChinese(mode);
      const pillBtn = layerGroup.createEl("button", {
        cls: `sticky-inline-layer-btn${
          activePinMode === mode ? " is-active" : ""
        }`,
        text: modeLabel,
        attr: {
          type: "button",
          title: `将便签层级设为：${modeLabel}`
        }
      });
      pillBtn.addEventListener("click", () => {
        void this.setNotePinMode(file, mode);
      });
    }

    const rightGroup = barEl.createDiv({ cls: "sticky-inline-bar-right" });

    const popBtn = rightGroup.createEl("button", {
      cls: "sticky-inline-action-btn is-primary",
      text: isOpenTransparent ? "聚焦透明窗" : "弹出透明窗",
      attr: {
        type: "button",
        title: isOpenTransparent
          ? "将已打开的透明便签窗聚焦到最前"
          : "立即弹出为无边框透明桌面便签"
      }
    });
    popBtn.addEventListener("click", () => {
      if (
        this.transparentWindowManager?.getControllerByFile(file) !== null
      ) {
        void this.focusTransparentStickyWindow(file);
      } else {
        void this.openTransparentStickyWindow(file);
      }
    });

    if (typeof process !== "undefined" && process.platform === "win32") {
      const standaloneBtn = rightGroup.createEl("button", {
        cls: "sticky-inline-action-btn",
        text: "独立常驻桌面",
        attr: {
          type: "button",
          title: "脱离 Obsidian 独立常驻桌面（关闭 Obsidian 后仍保留在桌面上）"
        }
      });
      standaloneBtn.addEventListener("click", () => {
        void this.markFileAsSticky(file).then(() => {
          this.launchStandaloneForFiles([file], true);
        });
      });
    }

    const appearanceBtn = rightGroup.createEl("button", {
      cls: "sticky-inline-action-btn",
      text: "外观与字号",
      attr: {
        type: "button",
        title: "实时调整便签配色、透明度、字号与行距"
      }
    });
    appearanceBtn.addEventListener("click", () => {
      new StickyNoteAppearanceModal(this, file, () => {
        this.refreshMarkdownViewDecorations();
      }).open();
    });

    if (canToggleFoldedProps) {
      const propsBtn = rightGroup.createEl("button", {
        cls: "sticky-inline-action-btn",
        text: propsExpanded ? "收起属性" : "展开属性",
        attr: {
          type: "button",
          title: propsExpanded
            ? "重新折叠顶部便签属性面板"
            : "展开顶部属性面板以便添加 tags 或自定义属性"
        }
      });
      propsBtn.addEventListener("click", () => {
        const nextExpanded = !view.containerEl.hasClass(
          "is-sticky-props-expanded"
        );
        view.containerEl.toggleClass("is-sticky-props-expanded", nextExpanded);
        if (nextExpanded) {
          const metaContainer = view.containerEl.querySelector(
            ".metadata-container.is-collapsed"
          );
          metaContainer?.classList.remove("is-collapsed");
        }
        this.refreshMarkdownViewDecorations();
      });
    }

    const cancelStickyBtn = rightGroup.createEl("button", {
      cls: "sticky-inline-action-btn is-subtle",
      text: "取消便签",
      attr: {
        type: "button",
        title: "将该笔记移出桌面便签列表并隐藏此快捷条（不删除笔记正文）"
      }
    });
    cancelStickyBtn.addEventListener("click", () => {
      void this.unmarkFileAsSticky(file);
    });
  }

  private cleanupInjectedMarkdownViewDecorations(): void {
    for (const el of this.injectedViewActionEls) {
      try {
        el.remove();
      } catch {
        // Ignore already detached element
      }
    }
    this.injectedViewActionEls.clear();

    for (const bar of this.injectedInlineBarEls) {
      try {
        bar.remove();
      } catch {
        // Ignore already detached element
      }
    }
    this.injectedInlineBarEls.clear();

    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView) {
        leaf.view.containerEl.removeClass("is-sticky-clean-props");
        leaf.view.containerEl.removeClass("is-sticky-props-expanded");
      }
    }
  }

  // =========================================================================
  // 生命周期、同步与窗口协调
  // =========================================================================

  getPluginDirPath(): string | null {
    const basePath = getVaultBasePath(this);
    if (!basePath) {
      return null;
    }
    const configDir = this.app.vault.configDir || ".obsidian";
    return path.join(basePath, configDir, "plugins", this.manifest.id);
  }

  getPreloadScriptPath(): string | null {
    if (!this.preloadScriptPath) {
      this.preloadScriptPath = ensureTransparentPreloadFile(
        this.getPluginDirPath()
      );
    }
    return this.preloadScriptPath;
  }

  canLaunchStandalone(): boolean {
    if (typeof process === "undefined" || process.platform !== "win32") {
      return false;
    }
    return (
      resolveStandaloneScriptPath({
        configuredPath: this.settings.standaloneScriptPath,
        pluginDir: this.getPluginDirPath()
      }) !== null
    );
  }

  hasActiveDragSession(key: string | null): boolean {
    if (!key) return false;
    return this.transparentWindowDragSessions.has(key);
  }

  recordSelfWrite(file: TFile, fullContent: string): void {
    const identity = getTransparentWindowIdentity(this, file);
    if (identity) {
      this.syncCoordinator.recordSelfWrite(identity.key, fullContent);
    }
  }

  private async runWithSelfWriteGuard<T>(
    file: TFile,
    fn: () => Promise<T>
  ): Promise<T> {
    const identity = getTransparentWindowIdentity(this, file);
    const key = identity?.key ?? null;
    if (key) {
      this.inFlightSelfWrites.set(
        key,
        (this.inFlightSelfWrites.get(key) ?? 0) + 1
      );
    }
    try {
      const result = await fn();
      if (key) {
        try {
          const latestRaw = await this.app.vault.read(file);
          this.syncCoordinator.recordSelfWrite(key, latestRaw);
        } catch {
          // Ignore read failure during self-write guard
        }
      }
      return result;
    } finally {
      if (key) {
        const nextCount = (this.inFlightSelfWrites.get(key) ?? 1) - 1;
        if (nextCount <= 0) {
          this.inFlightSelfWrites.delete(key);
        } else {
          this.inFlightSelfWrites.set(key, nextCount);
        }
      }
    }
  }

  handleStickyWindowOpened(filePath: string): void {
    if (!filePath || this.isUnloading) return;
    if (!this.settings.openNotePaths.includes(filePath)) {
      this.settings.openNotePaths = [...this.settings.openNotePaths, filePath];
      void this.saveSettings();
    }
    this.updateStatusBarCount();
    this.refreshMarkdownViewDecorations();
  }

  handleStickyWindowClosed(filePath: string): void {
    if (!filePath || this.isUnloading) return;
    const next = this.settings.openNotePaths.filter((p) => p !== filePath);
    if (next.length !== this.settings.openNotePaths.length) {
      this.settings.openNotePaths = next;
      void this.saveSettings();
    }
    this.updateStatusBarCount();
    this.refreshMarkdownViewDecorations();
  }

  async persistNotePreviewMode(file: TFile, previewMode: boolean): Promise<void> {
    try {
      await this.updateStickyNoteState(file, {
        sticky: true,
        previewMode
      });
    } catch (error) {
      console.warn("保存便签预览模式状态失败：", error);
    }
  }

  async persistNoteAppearanceFromModal(
    file: TFile,
    appearance: StickyNoteAppearance
  ): Promise<void> {
    await this.updateStickyNoteState(file, {
      sticky: true,
      color: appearance.color,
      backgroundOpacity: appearance.backgroundOpacity,
      textTone: appearance.textTone,
      fontSize: appearance.fontSize,
      lineHeight: appearance.lineHeight,
      completedTaskMode: appearance.completedTaskMode,
      autoPreviewOnBlur: appearance.autoPreviewOnBlur,
      useTransparentWindow: appearance.useTransparentWindow,
      pinMode: appearance.pinMode,
      windowOpacity: appearance.windowOpacity
    });

    // 同步推送到已打开的透明便签窗口与独立视图，实现所见即所得实时联动
    const controller = this.transparentWindowManager?.getControllerByFile(file);
    if (controller) {
      controller.setPinModeState(appearance.pinMode);
      await this.applyPinModeToBrowserWindow(
        controller.getBrowserWindow(),
        appearance.pinMode
      );
      await this.pushSyncPayloadToOpenWindows(file);
    } else {
      for (const view of this.findPopoutViewsForPath(file.path)) {
        view.applyLiveAppearance(appearance);
      }
    }
  }

  async persistWindowBounds(
    file: TFile,
    bounds: TransparentWindowBounds,
    options?: { isCollapsed?: boolean; expandedHeight?: number }
  ): Promise<void> {
    try {
      const existingEntry = this.getStickyStateEntryForFile(file);
      let fallbackCollapsed = false;
      let fallbackExpanded = DEFAULT_HEIGHT;
      if (!existingEntry) {
        try {
          const raw = await this.app.vault.read(file);
          const fmText = splitFrontmatter(raw).frontmatter;
          fallbackCollapsed = getStickyNoteCollapsed(fmText);
          fallbackExpanded = getStickyNoteExpandedHeight(fmText);
        } catch {
          // Fallback to default dimensions
        }
      }

      const isCollapsed =
        options?.isCollapsed ??
        (existingEntry?.collapsed === true ||
          fallbackCollapsed ||
          bounds.height < MIN_WINDOW_HEIGHT);

      const width = Math.max(MIN_WINDOW_WIDTH, Math.round(bounds.width));
      let height: number;
      let expandedHeight: number;

      if (isCollapsed) {
        // 处于卷帘折叠态时绝不把 42px 误覆盖进 expandedHeight
        const existingExpanded = Number(
          existingEntry?.expandedHeight ?? fallbackExpanded
        );
        const existingHeight = Number(existingEntry?.height);
        expandedHeight =
          typeof options?.expandedHeight === "number" &&
          options.expandedHeight >= MIN_WINDOW_HEIGHT
            ? Math.round(options.expandedHeight)
            : Number.isFinite(existingExpanded) &&
                existingExpanded >= MIN_WINDOW_HEIGHT
              ? Math.round(existingExpanded)
              : Number.isFinite(existingHeight) &&
                  existingHeight >= MIN_WINDOW_HEIGHT
                ? Math.round(existingHeight)
                : DEFAULT_HEIGHT;
        height = COLLAPSED_WINDOW_HEIGHT;
      } else {
        const safeHeight = Math.max(
          MIN_WINDOW_HEIGHT,
          Math.round(bounds.height)
        );
        height = safeHeight;
        expandedHeight = safeHeight;
      }

      await this.updateStickyNoteState(file, {
        sticky: true,
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width,
        height,
        collapsed: isCollapsed,
        expandedHeight
      });
    } catch (error) {
      console.warn("保存便签窗口位置与尺寸失败：", error);
    }
  }

  /**
   * 同步立即将窗口几何坐标写入旁路 sticky-state.json（供关窗与同步 onunload 刷盘，绝不等待异步微任务）。
   */
  persistWindowBoundsSync(
    file: TFile,
    bounds: TransparentWindowBounds,
    options?: { isCollapsed?: boolean; expandedHeight?: number }
  ): void {
    try {
      const stateFilePath = this.getStickyStateFilePath();
      if (!stateFilePath) {
        return;
      }
      this.stateCache.setFilePath(stateFilePath);
      const noteKey = this.getNoteKeyForPath(file.path);
      const existingEntry = this.stateCache.getEntry(noteKey);

      const isCollapsed =
        options?.isCollapsed ??
        (existingEntry?.collapsed === true ||
          bounds.height < MIN_WINDOW_HEIGHT);
      const width = Math.max(MIN_WINDOW_WIDTH, Math.round(bounds.width));
      let height: number;
      let expandedHeight: number;

      if (isCollapsed) {
        const existingExpanded = Number(existingEntry?.expandedHeight);
        const existingHeight = Number(existingEntry?.height);
        expandedHeight =
          typeof options?.expandedHeight === "number" &&
          options.expandedHeight >= MIN_WINDOW_HEIGHT
            ? Math.round(options.expandedHeight)
            : Number.isFinite(existingExpanded) &&
                existingExpanded >= MIN_WINDOW_HEIGHT
              ? Math.round(existingExpanded)
              : Number.isFinite(existingHeight) &&
                  existingHeight >= MIN_WINDOW_HEIGHT
                ? Math.round(existingHeight)
                : DEFAULT_HEIGHT;
        height = COLLAPSED_WINDOW_HEIGHT;
      } else {
        const safeHeight = Math.max(
          MIN_WINDOW_HEIGHT,
          Math.round(bounds.height)
        );
        height = safeHeight;
        expandedHeight = safeHeight;
      }

      this.stateCache.upsert(noteKey, {
        ...(existingEntry ?? {}),
        sticky: true,
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width,
        height,
        collapsed: isCollapsed,
        expandedHeight,
        updatedAt: Date.now()
      });
    } catch (error) {
      console.warn("同步刷盘便签窗口位置与尺寸失败：", error);
    }
  }

  private getDefaultNotesDirPath(): string | undefined {
    const basePath = getVaultBasePath(this);
    if (!basePath) {
      return undefined;
    }
    const folder = this.settings.stickyNotesFolder.replace(/^\/+|\/+$/g, "");
    return folder ? path.join(basePath, folder) : basePath;
  }

  private closePopoutViewsForPath(filePath: string): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_STICKY_NOTE)) {
      if (
        leaf.view instanceof StickyNoteView &&
        leaf.view.getFilePath() === filePath
      ) {
        try {
          leaf.detach();
        } catch {
          // Ignore detach failure
        }
      }
    }
  }

  private async reopenTransparentWindowAfterRename(
    oldController: TransparentStickyWindowController,
    oldKey: string,
    renamedFile: TFile
  ): Promise<void> {
    const liveBounds =
      getBrowserWindowBounds(oldController.getBrowserWindow(), {
        allowCollapsedHeight: true
      }) ?? oldController.geometry.getSnapshot();
    const wasCollapsed = oldController.getIsCollapsed();

    oldController.suppressCloseStateUpdate = true;
    await oldController.close();
    this.transparentWindowManager?.detachControllerByKey(oldKey);

    await this.openTransparentStickyWindow(renamedFile, {
      showNotice: false,
      x: liveBounds.x,
      y: liveBounds.y,
      width: liveBounds.width,
      height: wasCollapsed ? undefined : liveBounds.height
    });
  }

  async applyPinModeToBrowserWindow(
    browserWindow: any,
    pinMode: PinMode
  ): Promise<{ ok: boolean; warning?: string }> {
    const skipTaskbar =
      this.settings.skipTaskbarAlways ||
      (pinMode === "desktop" && this.settings.skipTaskbarInDesktopMode);

    applyTransparentBrowserWindowAlwaysOnTop(browserWindow, pinMode === "top");
    if (typeof browserWindow?.setSkipTaskbar === "function") {
      try {
        browserWindow.setSkipTaskbar(skipTaskbar);
      } catch {
        // Ignore platform differences
      }
    }

    if (this.zOrderBridge.isSupported()) {
      const result = await this.zOrderBridge.applyWindowPinMode(
        browserWindow,
        pinMode,
        skipTaskbar
      );
      return { ok: result.ok, warning: result.warning };
    }

    return {
      ok: pinMode !== "desktop",
      warning:
        pinMode === "desktop"
          ? "贴桌面壁纸层模式目前仅支持 Windows 系统。"
          : undefined
    };
  }

  launchStandaloneForFiles(files: TFile[], closeInObsidian = false): boolean {
    const absPaths: string[] = [];
    for (const file of files) {
      const identity = getTransparentWindowIdentity(this, file);
      if (identity) {
        absPaths.push(identity.absoluteFilePath);
      }
    }

    const result = launchStandaloneStickyCompanion({
      markdownFilePaths: absPaths,
      configuredScriptPath: this.settings.standaloneScriptPath,
      pluginDir: this.getPluginDirPath(),
      defaultNotesDir: this.getDefaultNotesDirPath()
    });

    if (!result.ok) {
      new Notice(result.error ?? "无法启动独立桌面便签。");
      return false;
    }

    new Notice(
      `已启动 ${result.launchedCount} 张独立常驻桌面便签（关闭 Obsidian 后仍会保持贴在桌面上）。`
    );

    if (closeInObsidian) {
      for (const file of files) {
        void this.transparentWindowManager?.closeByFile(file);
        this.closePopoutViewsForPath(file.path);
      }
    }

    return true;
  }

  private registerCommands(): void {
    this.addCommand({
      id: "create-sticky-note",
      name: "新建桌面透明便签",
      callback: () => void this.createStickyNote({ bringToFront: true })
    });

    this.addCommand({
      id: "open-sticky-master-menu",
      name: "打开桌面便签快捷总控菜单",
      callback: () => this.openMasterControlMenu()
    });

    this.addCommand({
      id: "open-current-note-as-sticky-note",
      name: "将当前笔记弹出为便签",
      callback: () => void this.openCurrentNoteAsStickyNote()
    });

    this.addCommand({
      id: "open-current-note-as-transparent-sticky-window",
      name: "将当前笔记弹出为透明便签",
      callback: () => void this.openCurrentNoteAsTransparentStickyWindow()
    });

    this.addCommand({
      id: "close-all-transparent-sticky-windows",
      name: "关闭全部透明便签窗",
      callback: () => void this.closeAllTransparentStickyWindows()
    });

    this.addCommand({
      id: "focus-current-transparent-sticky-window",
      name: "聚焦当前笔记的透明便签窗",
      callback: () => void this.focusCurrentTransparentStickyWindow()
    });

    this.addCommand({
      id: "open-all-sticky-notes",
      name: "打开库内全部桌面便签",
      callback: () => void this.openAllStickyNotes()
    });

    this.addCommand({
      id: "set-current-sticky-note-color",
      name: "调整当前便签外观与排版",
      callback: () => this.setCurrentStickyNoteColor()
    });

    this.addCommand({
      id: "cycle-current-sticky-pin-mode",
      name: "切换便签窗口层级（浮窗 / 始终置顶 / 贴桌面）",
      callback: () => void this.cycleCurrentNotePinMode()
    });

    this.addCommand({
      id: "toggle-current-sticky-collapse",
      name: "卷帘折叠或展开当前便签",
      callback: () => void this.toggleCurrentNoteCollapseCommand()
    });

    this.addCommand({
      id: "launch-current-sticky-standalone",
      name: "脱离 Obsidian 以独立桌面常驻打开",
      callback: () => {
        const file = this.getActiveMarkdownFile();
        if (!file) {
          new Notice("当前没有打开的 Markdown 笔记。");
          return;
        }
        void this.markFileAsSticky(file).then(() => {
          this.launchStandaloneForFiles([file], true);
        });
      }
    });

    this.addCommand({
      id: "launch-all-open-stickies-standalone",
      name: "将全部便签交接给独立桌面常驻",
      callback: () => {
        void this.launchAllStickyNotesStandalone();
      }
    });

    this.addCommand({
      id: "clean-legacy-sticky-frontmatter",
      name: "清理库内旧版英文笔记属性",
      callback: () => {
        void this.migrateVaultStickyFrontmatter({
          showNotice: true,
          applyCurrentModeToAllStickies: true
        });
      }
    });

    if (typeof process !== "undefined" && process.platform === "win32") {
      this.addCommand({
        id: "create-windows-desktop-sticky-shortcut",
        name: "在 Windows 桌面创建便签快捷图标",
        callback: () => {
          this.createDesktopShortcutWithNotice();
        }
      });
    }
  }

  private async toggleCurrentNoteCollapseCommand(): Promise<void> {
    let targetFile = this.getActiveMarkdownFile();
    if (!targetFile) {
      const openControllers =
        this.transparentWindowManager?.getOpenControllers() ?? [];
      if (openControllers.length === 1) {
        targetFile = openControllers[0].getFile();
      }
    }
    if (!targetFile || targetFile.extension !== "md") {
      new Notice("请先打开或选中一篇桌面便签笔记。");
      return;
    }

    const result = await this.setTransparentWindowCollapsed(targetFile);
    if (!result.ok) {
      new Notice(result.error ?? "切换卷帘折叠状态失败。");
      return;
    }
    const controller =
      this.transparentWindowManager?.getControllerByFile(targetFile) ?? null;
    if (controller) {
      await executeBrowserWindowJavaScript(
        controller.getBrowserWindow(),
        `window.stickyTransparentApi?.setCollapsedUi?.(${Boolean(result.collapsed)})`
      );
    }
    await this.pushSyncPayloadToOpenWindows(targetFile);
    new Notice(result.collapsed ? "便签已卷帘收起。" : "便签已展开。");
  }

  private registerVaultSyncEvents(): void {
    this.registerEvent(
      this.app.vault.on("modify", (abstractFile) => {
        if (
          !this.settings.enableExternalHotSync ||
          !(abstractFile instanceof TFile) ||
          abstractFile.extension !== "md"
        ) {
          return;
        }
        void this.handleVaultFileModified(abstractFile);
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (!(file instanceof TFile) || file.extension !== "md") {
          return;
        }
        const idx = this.settings.openNotePaths.indexOf(oldPath);
        if (idx !== -1) {
          const updated = [...this.settings.openNotePaths];
          updated[idx] = file.path;
          this.settings.openNotePaths = updated;
          void this.saveSettings();
        }
        const stateFilePath = this.getStickyStateFilePath();
        if (stateFilePath) {
          this.stateCache.setFilePath(stateFilePath);
          this.stateCache.rename(
            this.getNoteKeyForPath(oldPath),
            this.getNoteKeyForPath(file.path)
          );
        }

        // 同步联动已打开的透明便签窗与常规独立便签视图，避免重命名后路径失效或跨文件校验失败
        const basePath = getVaultBasePath(this);
        if (basePath) {
          const oldKey = buildAbsoluteVaultFilePath(basePath, oldPath);
          const oldController =
            this.transparentWindowManager?.getControllerByKey(oldKey) ?? null;
          if (oldController) {
            void this.reopenTransparentWindowAfterRename(
              oldController,
              oldKey,
              file
            );
          }
        }
        for (const view of this.findPopoutViewsForPath(oldPath)) {
          view.handleFileRenamed(file.path);
        }

        this.scheduleRefreshMarkdownViewDecorations();
        this.updateStatusBarCount();
      })
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (!(file instanceof TFile) || file.extension !== "md") {
          return;
        }
        void this.transparentWindowManager?.closeByFile(file);
        this.closePopoutViewsForPath(file.path);

        const nextOpen = this.settings.openNotePaths.filter(
          (p) => p !== file.path
        );
        if (nextOpen.length !== this.settings.openNotePaths.length) {
          this.settings.openNotePaths = nextOpen;
          void this.saveSettings();
        }
        const stateFilePath = this.getStickyStateFilePath();
        if (stateFilePath) {
          this.stateCache.setFilePath(stateFilePath);
          this.stateCache.remove(this.getNoteKeyForPath(file.path));
        }
        this.scheduleRefreshMarkdownViewDecorations();
        this.updateStatusBarCount();
      })
    );
  }

  private async pushSyncPayloadToOpenWindows(file: TFile): Promise<void> {
    const identity = getTransparentWindowIdentity(this, file);
    if (!identity) return;

    const transparentController =
      this.transparentWindowManager?.getControllerByFile(file) ?? null;
    const popoutViews = this.findPopoutViewsForPath(file.path);
    if (!transparentController && popoutViews.length === 0) {
      return;
    }

    try {
      const raw = await this.app.vault.read(file);
      const parts = splitFrontmatter(raw);
      const bodyParts = extractStickyControlsBlocks(parts.body);
      const effectiveFm = this.getEffectiveFrontmatter(file, parts.frontmatter);
      const appearance = this.getNoteAppearance(file, parts.frontmatter);
      const renderedHtml = await this.renderSanitizedMarkdown(
        bodyParts.visibleBody,
        file.path
      );

      const payload: TransparentWindowExternalSyncPayload = {
        fileKey: identity.key,
        filePath: file.path,
        visibleBody: bodyParts.visibleBody,
        frontmatter: effectiveFm,
        hiddenStickyControlsBlocks: bodyParts.hiddenBlocks,
        appearance,
        pinMode: appearance.pinMode,
        renderedHtml,
        revision: this.syncCoordinator.nextRevision()
      };

      transparentController?.sendExternalSync(payload);
      for (const view of popoutViews) {
        view.handleExternalSync(payload);
      }
    } catch (error) {
      console.warn("推送便签同步状态失败：", error);
    }
  }

  private async handleVaultFileModified(file: TFile): Promise<void> {
    const identity = getTransparentWindowIdentity(this, file);
    if (!identity) return;
    if ((this.inFlightSelfWrites.get(identity.key) ?? 0) > 0) {
      return;
    }

    const transparentController =
      this.transparentWindowManager?.getControllerByFile(file) ?? null;
    const popoutViews = this.findPopoutViewsForPath(file.path);

    if (!transparentController && popoutViews.length === 0) {
      return;
    }

    try {
      const raw = await this.app.vault.read(file);
      const decision = this.syncCoordinator.evaluateExternalModify(
        identity.key,
        raw
      );
      if (decision === "ignore_self") {
        return;
      }

      const parts = splitFrontmatter(raw);
      const bodyParts = extractStickyControlsBlocks(parts.body);
      const effectiveFm = this.getEffectiveFrontmatter(file, parts.frontmatter);
      const appearance = this.getNoteAppearance(file, parts.frontmatter);
      const renderedHtml = await this.renderSanitizedMarkdown(
        bodyParts.visibleBody,
        file.path
      );

      const payload: TransparentWindowExternalSyncPayload = {
        fileKey: identity.key,
        filePath: file.path,
        visibleBody: bodyParts.visibleBody,
        frontmatter: effectiveFm,
        hiddenStickyControlsBlocks: bodyParts.hiddenBlocks,
        appearance,
        pinMode: appearance.pinMode,
        renderedHtml,
        revision: this.syncCoordinator.nextRevision()
      };

      transparentController?.sendExternalSync(payload);
      for (const view of popoutViews) {
        view.handleExternalSync(payload);
      }
    } catch (error) {
      console.warn("便签外部修改实时同步失败：", error);
    }
  }

  private findPopoutViewsForPath(filePath: string): StickyNoteView[] {
    const views: StickyNoteView[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_STICKY_NOTE)) {
      if (
        leaf.view instanceof StickyNoteView &&
        leaf.view.getFilePath() === filePath
      ) {
        views.push(leaf.view);
      }
    }
    return views;
  }

  private async restorePreviouslyOpenStickyNotes(): Promise<void> {
    const savedPaths = [...this.settings.openNotePaths];
    if (savedPaths.length === 0) {
      return;
    }

    const stillValid: string[] = [];
    for (const filePath of savedPaths) {
      const file = this.app.vault.getAbstractFileByPath(filePath);
      if (!(file instanceof TFile) || file.extension !== "md") {
        continue;
      }
      stillValid.push(filePath);
      await this.openStickyNoteWithPreference(file, { showNotice: false });
    }

    if (stillValid.length !== savedPaths.length) {
      this.settings.openNotePaths = stillValid;
      await this.saveSettings();
    }
  }

  async createStickyNote(options?: { bringToFront?: boolean }): Promise<void> {
    await this.ensureStickyNotesFolder();
    const filePath = await this.getAvailableStickyNotePath();
    const initialFrontmatter = getDefaultFrontmatterForMode(
      this.settings.noteMetadataMode
    );

    const file = await this.app.vault.create(
      filePath,
      `${initialFrontmatter}${DEFAULT_BODY}`
    );

    await this.updateStickyNoteState(file, {
      sticky: true,
      color: DEFAULT_COLOR_HEX,
      backgroundOpacity: DEFAULT_BACKGROUND_OPACITY,
      textTone: DEFAULT_TEXT_TONE,
      windowOpacity: DEFAULT_WINDOW_OPACITY,
      fontSize: this.settings.defaultFontSize,
      lineHeight: this.settings.defaultLineHeight,
      completedTaskMode: this.settings.defaultCompletedTaskMode,
      autoPreviewOnBlur: this.settings.defaultAutoPreviewOnBlur,
      collapsed: false,
      useTransparentWindow: this.settings.defaultUseTransparentWindow,
      pinMode: this.settings.defaultPinMode,
      previewMode: this.settings.defaultPreviewMode,
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      expandedHeight: DEFAULT_HEIGHT
    });

    if (options?.bringToFront && this.settings.defaultUseTransparentWindow) {
      const didOpen = await this.openTransparentStickyWindow(file, {
        showNotice: false
      });
      if (didOpen) {
        await this.focusTransparentStickyWindow(file);
        return;
      }
    }

    await this.openStickyNoteWithPreference(file);
  }

  async openCurrentNoteAsStickyNote(): Promise<void> {
    const file = this.getActiveMarkdownFile();
    if (!file) {
      new Notice("请先打开一篇 Markdown 笔记。");
      return;
    }
    await this.markFileAsSticky(file);
    await this.openStickyNoteWithPreference(file);
  }

  async openCurrentNoteAsTransparentStickyWindow(): Promise<void> {
    const file = this.getActiveMarkdownFile();
    if (!file) {
      new Notice("请先打开一篇 Markdown 笔记。");
      return;
    }
    await this.openTransparentStickyWindow(file);
  }

  async openTransparentStickyWindow(
    file: TFile,
    options: TransparentStickyWindowOpenOptions = {}
  ): Promise<boolean> {
    await this.markFileAsSticky(file);
    const opened =
      (await this.transparentWindowManager?.open(file, options)) === true;
    this.updateStatusBarCount();
    this.refreshMarkdownViewDecorations();
    return opened;
  }

  async focusTransparentStickyWindow(file: TFile): Promise<boolean> {
    return (await this.transparentWindowManager?.focus(file)) === true;
  }

  async closeAllTransparentStickyWindows(): Promise<void> {
    await this.transparentWindowManager?.closeAll();
    this.settings.openNotePaths = [];
    await this.saveSettings();
    this.updateStatusBarCount();
    this.refreshMarkdownViewDecorations();
    new Notice("已关闭全部透明便签窗口。");
  }

  async focusCurrentTransparentStickyWindow(): Promise<void> {
    const file = this.getActiveMarkdownFile();
    if (!file) {
      new Notice("请先打开一篇 Markdown 笔记。");
      return;
    }
    const didFocus = await this.transparentWindowManager?.focus(file);
    if (!didFocus) {
      new Notice("当前笔记尚未弹出透明便签窗口。");
    }
  }

  async openAllStickyNotes(): Promise<void> {
    const store = this.readStickyStateStore();
    const allMdFiles = this.app.vault.getMarkdownFiles();
    const stickyFiles: TFile[] = [];

    for (const file of allMdFiles) {
      if (this.isStickyFile(file, store)) {
        stickyFiles.push(file);
        continue;
      }
      // 仅当 metadataCache 尚未完成索引时才降级读取文件，避免全库数千篇普通笔记的无效磁盘 I/O
      if (this.app.metadataCache.getFileCache(file) !== null) {
        continue;
      }
      try {
        const raw = await this.app.vault.read(file);
        if (hasStickyFrontmatterFlag(splitFrontmatter(raw).frontmatter)) {
          stickyFiles.push(file);
        }
      } catch {
        // Skip unreadable file
      }
    }

    if (stickyFiles.length === 0) {
      new Notice("当前库中还没有已标记的桌面便签。");
      return;
    }

    for (let index = 0; index < stickyFiles.length; index += 1) {
      const file = stickyFiles[index];
      const raw = await this.app.vault.read(file);
      const savedGeo = this.getNoteWindowGeometry(
        file,
        splitFrontmatter(raw).frontmatter
      );
      const offset = (index % WINDOW_OFFSET_CYCLE) * WINDOW_OFFSET_PX;

      await this.openStickyNoteWithPreference(file, {
        showNotice: false,
        x: savedGeo.x ?? DEFAULT_X + offset,
        y: savedGeo.y ?? DEFAULT_Y + offset
      });
    }
    new Notice(`已打开 ${stickyFiles.length} 张桌面便签。`);
  }

  setCurrentStickyNoteColor(): void {
    const file = this.getActiveMarkdownFile();
    if (!file) {
      new Notice("请先打开一篇 Markdown 笔记。");
      return;
    }
    new StickyNoteAppearanceModal(this, file, () => {
      this.refreshMarkdownViewDecorations();
    }).open();
  }

  async setNotePinMode(file: TFile, nextMode: PinMode): Promise<void> {
    await this.updateStickyNoteState(file, {
      sticky: true,
      pinMode: nextMode
    });

    const controller = this.transparentWindowManager?.getControllerByFile(file);
    if (controller) {
      controller.setPinModeState(nextMode);
      await this.applyPinModeToBrowserWindow(
        controller.getBrowserWindow(),
        nextMode
      );
      await this.pushSyncPayloadToOpenWindows(file);
    }
    new Notice(`便签窗口层级已切换为：${describePinMode(nextMode)}`);
  }

  async cycleCurrentNotePinMode(): Promise<void> {
    const file = this.getActiveMarkdownFile();
    if (!file) {
      new Notice("请先打开一篇 Markdown 笔记。");
      return;
    }
    const raw = await this.app.vault.read(file);
    const currentMode = this.getNotePinMode(
      file,
      splitFrontmatter(raw).frontmatter
    );
    const nextMode = getNextPinMode(
      currentMode,
      this.zOrderBridge.isSupported()
    );
    await this.setNotePinMode(file, nextMode);
  }

  async openStickyNote(
    filePath: string,
    options: StickyNoteWindowOptions = {}
  ): Promise<WorkspaceLeaf> {
    const windowOptions = await this.resolveWindowOptions(filePath, options);
    const leaf = this.app.workspace.openPopoutLeaf({
      x: windowOptions.x,
      y: windowOptions.y,
      size: {
        width: windowOptions.width,
        height: windowOptions.height
      }
    });

    await leaf.setViewState({
      type: VIEW_TYPE_STICKY_NOTE,
      active: true,
      state: { filePath }
    });

    return leaf;
  }

  private renderStickyControls(
    source: string,
    el: HTMLElement,
    sourcePath: string
  ): void {
    const commands = source
      .split(/\r\n|\n|\r/)
      .map((line) => line.trim().toLowerCase());
    if (!commands.includes("open")) {
      return;
    }

    const container = el.createDiv({ cls: "sticky-controls" });
    const button = container.createEl("button", {
      cls: "sticky-controls-button",
      text: "弹出为桌面便签",
      attr: { type: "button" }
    });

    button.addEventListener("click", () => {
      button.disabled = true;
      void this.openStickyControlsSource(sourcePath).finally(() => {
        button.disabled = false;
      });
    });
  }

  private async openStickyControlsSource(sourcePath: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(sourcePath);
    if (!(file instanceof TFile) || file.extension !== "md") {
      new Notice("未找到对应的 Markdown 便签文件。");
      return;
    }

    await this.markFileAsSticky(file);
    await this.openStickyNoteWithPreference(file);
  }

  private async openStickyNoteWithPreference(
    file: TFile,
    options: TransparentStickyWindowOpenOptions = {}
  ): Promise<void> {
    const raw = await this.app.vault.read(file);
    const useTransparent = this.getNoteUseTransparentWindow(
      file,
      splitFrontmatter(raw).frontmatter
    );

    if (!useTransparent) {
      await this.openStickyNote(file.path, options);
      return;
    }

    const didOpenTransparent = await this.openTransparentStickyWindow(
      file,
      options
    );
    if (didOpenTransparent) {
      return;
    }

    new Notice("透明窗口不可用，已自动回退为常规独立窗口便签。");
    await this.openStickyNote(file.path, options);
  }

  // =========================================================================
  // Electron 透明便签窗 IPC 通信桥
  // =========================================================================

  private registerTransparentWindowIpc(): void {
    const electron = getElectronModule();
    const ipcMain = electron?.remote?.ipcMain as
      | {
          handle?: (
            channel: string,
            listener: (event: unknown, payload: unknown) => Promise<unknown>
          ) => void;
          removeHandler?: (channel: string) => void;
        }
      | undefined;

    if (!ipcMain?.handle) {
      return;
    }

    this.unregisterTransparentWindowIpc();
    this.transparentWindowIpcMain = ipcMain;

    const ch = this.getIpcChannels();
    const handlers: Array<
      [string, (event: unknown, payload: unknown) => Promise<unknown>]
    > = [
      [
        ch.appearance,
        (event, payload) => this.handleTransparentWindowAppearance(event, payload)
      ],
      [
        ch.closeCurrent,
        (event, payload) => this.handleCloseCurrentTransparentWindow(event, payload)
      ],
      [
        ch.alwaysOnTop,
        (event, payload) => this.handleTransparentWindowPinMode(event, payload)
      ],
      [
        ch.pinMode,
        (event, payload) => this.handleTransparentWindowPinMode(event, payload)
      ],
      [
        ch.renderMarkdown,
        (event, payload) =>
          this.handleTransparentWindowRenderMarkdown(event, payload)
      ],
      [
        ch.saveBody,
        (event, payload) => this.handleTransparentWindowSaveBody(event, payload)
      ],
      [
        ch.toggleTask,
        (event, payload) => this.handleTransparentWindowToggleTask(event, payload)
      ],
      [
        ch.addTask,
        (event, payload) => this.handleTransparentWindowAddTask(event, payload)
      ],
      [
        ch.previewMode,
        (event, payload) =>
          this.handleTransparentWindowPreviewMode(event, payload)
      ],
      [
        ch.updateBounds,
        (event, payload) =>
          this.handleTransparentWindowUpdateBounds(event, payload)
      ],
      [
        ch.collapse,
        (event, payload) => this.handleTransparentWindowCollapse(event, payload)
      ],
      [
        ch.resize,
        (event, payload) => this.handleTransparentWindowResize(event, payload)
      ],
      [
        ch.launchStandalone,
        (event, payload) =>
          this.handleTransparentWindowLaunchStandalone(event, payload)
      ],
      [
        ch.dragStart,
        (event, payload) => this.handleStartTransparentWindowDrag(event, payload)
      ],
      [
        ch.dragStop,
        (event, payload) => this.handleStopTransparentWindowDrag(event, payload)
      ]
    ];

    const registered: string[] = [];
    for (const [channel, listener] of handlers) {
      try {
        ipcMain.removeHandler?.(channel);
      } catch {
        // Ignore if not previously registered
      }
      ipcMain.handle(channel, listener);
      registered.push(channel);
    }
    this.registeredIpcChannels = registered;
  }

  private unregisterTransparentWindowIpc(): void {
    const ipc = this.transparentWindowIpcMain;
    const channels = this.registeredIpcChannels;
    this.registeredIpcChannels = [];
    this.transparentWindowIpcMain = null;
    if (!ipc?.removeHandler) return;
    for (const channel of channels) {
      try {
        ipc.removeHandler(channel);
      } catch {
        // Ignore already removed
      }
    }
  }

  /**
   * IPC 发送者归属严格校验：
   * 1) 确认 event.sender 对应的 BrowserWindow 确实是本插件当前 Vault 跟踪的活跃透明便签窗；
   * 2) 若 payload 携带 filePath 或 fileKey，必须与该发送窗绑定的文件完全一致，严禁跨文件越权访问。
   */
  private resolveAuthorizedController(
    event: unknown,
    payload?: unknown
  ): TransparentStickyWindowController | null {
    const controller =
      this.transparentWindowManager?.findControllerByIpcEvent(event) ?? null;
    if (!controller || controller.isClosedFast()) {
      return null;
    }

    if (isRecord(payload)) {
      const boundKey = controller.getAbsoluteFilePath();
      const boundPath = controller.getBoundFilePath() ?? controller.getFilePath();

      if (
        typeof payload.fileKey === "string" &&
        payload.fileKey.trim().length > 0 &&
        boundKey
      ) {
        const reqKey = normalizeAbsoluteFilePath(payload.fileKey);
        const normBoundKey = normalizeAbsoluteFilePath(boundKey);
        if (reqKey !== normBoundKey) {
          console.warn(
            "[sticky-popout-notes] 拒绝跨文件 IPC 请求（fileKey 与发送窗口绑定文件不匹配）。"
          );
          return null;
        }
      }

      if (
        typeof payload.filePath === "string" &&
        payload.filePath.trim().length > 0 &&
        boundPath
      ) {
        const reqPath = payload.filePath
          .replace(/\\/g, "/")
          .replace(/^\/+/, "");
        const normBoundPath = boundPath
          .replace(/\\/g, "/")
          .replace(/^\/+/, "");
        if (reqPath !== normBoundPath) {
          console.warn(
            "[sticky-popout-notes] 拒绝跨文件 IPC 请求（filePath 与发送窗口绑定文件不匹配）。"
          );
          return null;
        }
      }
    }

    return controller;
  }

  /**
   * 解析经发送者归属鉴权的绑定 Markdown 文件（永远以发送窗口绑定的文件为准，绝不信任未鉴权 payload.filePath）。
   */
  private resolveAuthorizedMarkdownFile(
    event: unknown,
    payload: unknown
  ): TFile | null {
    const controller = this.resolveAuthorizedController(event, payload);
    if (!controller) {
      return null;
    }
    const boundFile = controller.getFile();
    if (!boundFile || boundFile.extension !== "md") {
      return null;
    }
    const current = this.app.vault.getAbstractFileByPath(boundFile.path);
    return current instanceof TFile && current.extension === "md"
      ? current
      : null;
  }

  private async renderSanitizedMarkdown(
    visibleBody: string,
    sourcePath: string
  ): Promise<string> {
    const scratch = document.createElement("div");
    await MarkdownRenderer.render(
      this.app,
      visibleBody,
      scratch,
      sourcePath,
      this
    );
    return sanitizeRenderedMarkdownHtml(scratch.innerHTML);
  }

  private async handleTransparentWindowSaveBody(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowSaveBodyResult> {
    if (!isRecord(payload)) {
      return { ok: false, error: "无效的正文保存请求。" };
    }
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!file) {
      return { ok: false, error: "未找到对应的便签文件或请求未授权。" };
    }

    const visibleBody =
      typeof payload.visibleBody === "string" ? payload.visibleBody : "";
    const hiddenBlocks = Array.isArray(payload.hiddenStickyControlsBlocks)
      ? payload.hiddenStickyControlsBlocks.filter(
          (item): item is string => typeof item === "string"
        )
      : [];

    try {
      let latestDiskFrontmatter = "";
      await this.app.vault.process(file, (currentDiskRaw) => {
        const parts = splitFrontmatter(currentDiskRaw);
        const restoredBody = restoreStickyControlsBlocks(
          visibleBody,
          hiddenBlocks
        );
        latestDiskFrontmatter = parts.frontmatter;
        const finalContent = `${parts.frontmatter}${restoredBody}`;
        this.recordSelfWrite(file, finalContent);
        return finalContent;
      });
      return {
        ok: true,
        frontmatter: this.getEffectiveFrontmatter(file, latestDiskFrontmatter),
        savedAt: Date.now()
      };
    } catch (error) {
      return { ok: false, error: formatUnknownError(error) };
    }
  }

  private async handleTransparentWindowToggleTask(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowToggleTaskResult> {
    if (!isRecord(payload)) {
      return { ok: false, error: "无效的待办勾选请求。" };
    }
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!file) {
      return { ok: false, error: "未找到对应的便签文件或请求未授权。" };
    }

    const taskIndex = Number(payload.taskIndex);
    const explicitChecked =
      typeof payload.checked === "boolean" ? payload.checked : undefined;
    const requestedCompletedMode =
      typeof payload.completedTaskMode === "string"
        ? normalizeCompletedTaskMode(payload.completedTaskMode)
        : null;

    try {
      let updatedVisibleBody = "";
      let updatedChecked = false;

      await this.app.vault.process(file, (diskRaw) => {
        const parts = splitFrontmatter(diskRaw);
        const appearance = this.getNoteAppearance(file, parts.frontmatter);
        const effectiveCompletedMode =
          requestedCompletedMode ?? appearance.completedTaskMode;
        const bodyParts = extractStickyControlsBlocks(parts.body);
        const toggled = toggleMarkdownTaskAtIndex(
          bodyParts.visibleBody,
          taskIndex,
          explicitChecked
        );
        let nextVisibleBody = toggled.body;
        updatedChecked = toggled.checked;

        if (!toggled.changed) {
          updatedVisibleBody = nextVisibleBody;
          return diskRaw;
        }

        // 当已完成待办策略为 "sink" 且该任务被勾选完成时，自动将已完成待办沉底
        if (toggled.checked && effectiveCompletedMode === "sink") {
          const sunk = sinkCompletedMarkdownTasks(nextVisibleBody);
          if (sunk.changed) {
            nextVisibleBody = sunk.body;
          }
        }

        updatedVisibleBody = nextVisibleBody;
        const restored = restoreStickyControlsBlocks(
          nextVisibleBody,
          bodyParts.hiddenBlocks
        );
        const nextContent = `${parts.frontmatter}${restored}`;
        this.recordSelfWrite(file, nextContent);
        return nextContent;
      });

      const html = await this.renderSanitizedMarkdown(
        updatedVisibleBody,
        file.path
      );
      return {
        ok: true,
        checked: updatedChecked,
        visibleBody: updatedVisibleBody,
        html
      };
    } catch (error) {
      return { ok: false, error: formatUnknownError(error) };
    }
  }

  private async handleTransparentWindowAddTask(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowAddTaskResult> {
    if (!isRecord(payload)) {
      return { ok: false, error: "无效的新增待办请求。" };
    }
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!file) {
      return { ok: false, error: "未找到对应的便签文件或请求未授权。" };
    }
    const taskText = typeof payload.text === "string" ? payload.text : "";

    try {
      let updatedVisibleBody = "";
      let didChange = false;

      await this.app.vault.process(file, (diskRaw) => {
        const parts = splitFrontmatter(diskRaw);
        const bodyParts = extractStickyControlsBlocks(parts.body);
        const appended = appendMarkdownTask(bodyParts.visibleBody, taskText);
        updatedVisibleBody = appended.body;
        didChange = appended.changed;

        if (!appended.changed) {
          return diskRaw;
        }
        const restored = restoreStickyControlsBlocks(
          appended.body,
          bodyParts.hiddenBlocks
        );
        const nextContent = `${parts.frontmatter}${restored}`;
        this.recordSelfWrite(file, nextContent);
        return nextContent;
      });

      if (!didChange) {
        return { ok: false, error: "待办内容不能为空。" };
      }

      const html = await this.renderSanitizedMarkdown(
        updatedVisibleBody,
        file.path
      );
      return {
        ok: true,
        visibleBody: updatedVisibleBody,
        html
      };
    } catch (error) {
      return { ok: false, error: formatUnknownError(error) };
    }
  }

  private async handleTransparentWindowPreviewMode(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowPreviewModeResult> {
    if (!isRecord(payload)) {
      return { ok: false, error: "无效的预览模式切换请求。" };
    }
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!file) {
      return { ok: false, error: "未找到对应的便签文件或请求未授权。" };
    }
    const nextPreviewMode = payload.previewMode === true;

    try {
      const updated = await this.updateStickyNoteState(file, {
        sticky: true,
        previewMode: nextPreviewMode
      });
      return {
        ok: true,
        previewMode: nextPreviewMode,
        frontmatter: updated.effectiveFrontmatter
      };
    } catch (error) {
      return { ok: false, error: formatUnknownError(error) };
    }
  }

  private async handleTransparentWindowUpdateBounds(
    event: unknown,
    payload: unknown
  ): Promise<{ ok: boolean; bounds?: TransparentWindowBounds }> {
    if (!isRecord(payload)) {
      return { ok: false };
    }
    const controller = this.resolveAuthorizedController(event, payload);
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!controller || !file) {
      return { ok: false };
    }
    const rawNormalized = normalizeTransparentWindowBounds(payload.bounds, {
      allowCollapsedHeight: true
    });
    if (!rawNormalized) {
      return { ok: false };
    }

    // 仅采纳位置变更，严格锁定 controller 中的权威逻辑宽高，杜绝渲染层 window.outerWidth/outerHeight 高分屏误差回写膨胀
    let bounds = controller.geometry.resolveMoveBounds(rawNormalized);
    const isCollapsed = controller.getIsCollapsed();
    const expectedKey = controller.getAbsoluteFilePath();

    if (
      this.hasActiveDragSession(expectedKey) ||
      controller.geometry.isDragging()
    ) {
      return { ok: true, bounds };
    }

    if (this.settings.enableEdgeSnap) {
      const browserWindow = controller.getBrowserWindow();

      if (
        isBrowserWindowAlive(browserWindow) &&
        this.zOrderBridge.isSupported() &&
        this.zOrderBridge.isReadySync()
      ) {
        controller.geometry.beginProgrammaticUpdate();
        try {
          const nativeSnap = await this.zOrderBridge.snapWindowToWorkAreaNative(
            browserWindow,
            EDGE_SNAP_THRESHOLD_PX,
            bounds.width,
            bounds.height,
            controller.getNativeHwnd()
          );
          if (nativeSnap.snapped) {
            await new Promise((resolve) => setTimeout(resolve, 16));
            const afterSnap = getBrowserWindowBounds(browserWindow, {
              allowCollapsedHeight: true
            });
            if (afterSnap) {
              bounds = controller.geometry.resolveMoveBounds(afterSnap);
            }
          }
        } finally {
          setTimeout(() => {
            controller.geometry.endProgrammaticUpdate();
          }, 40);
        }
      } else {
        const snapped = applyEdgeSnapToBounds(bounds, true);
        const liveBounds = isBrowserWindowAlive(browserWindow)
          ? getBrowserWindowBounds(browserWindow, {
              allowCollapsedHeight: true
            })
          : null;
        const sizeDrifted =
          liveBounds !== null &&
          (Math.abs(liveBounds.width - bounds.width) > 1 ||
            Math.abs(liveBounds.height - bounds.height) > 1);
        if (snapped.snapped || sizeDrifted) {
          const targetX = snapped.snapped ? snapped.bounds.x : bounds.x;
          const targetY = snapped.snapped ? snapped.bounds.y : bounds.y;
          if (
            isBrowserWindowAlive(browserWindow) &&
            (sizeDrifted || targetX !== bounds.x || targetY !== bounds.y)
          ) {
            controller.applyProgrammaticBounds(() => {
              setBrowserWindowPositionLocked(
                browserWindow,
                targetX,
                targetY,
                bounds.width,
                bounds.height
              );
            });
          }
          if (snapped.snapped) {
            bounds = controller.geometry.resolveMoveBounds(snapped.bounds);
          }
        }
      }
    }

    await this.persistWindowBounds(file, bounds, {
      isCollapsed,
      expandedHeight: controller.getExpandedHeight()
    });
    return { ok: true, bounds };
  }

  /**
   * 卷帘折叠与展开（支持从渲染层按钮/双击标题栏 IPC 调用，也支持从 Obsidian 命令面板调用）。
   */
  async setTransparentWindowCollapsed(
    file: TFile,
    explicitCollapsed?: boolean,
    targetBrowserWindow?: any,
    hintExpandedHeight?: number
  ): Promise<TransparentWindowCollapseResult> {
    try {
      const raw = await this.app.vault.read(file);
      const parts = splitFrontmatter(raw);
      const currentCollapsed = this.getNoteCollapsed(file, parts.frontmatter);
      const savedExpandedHeight = this.getNoteExpandedHeight(
        file,
        parts.frontmatter
      );
      const savedGeo = this.getNoteWindowGeometry(file, parts.frontmatter);

      const controller =
        this.transparentWindowManager?.getControllerByFile(file) ?? null;
      const browserWindow =
        targetBrowserWindow ?? controller?.getBrowserWindow() ?? null;
      const liveBounds = isBrowserWindowAlive(browserWindow)
        ? getBrowserWindowBounds(browserWindow, { allowCollapsedHeight: true })
        : null;

      const targetCollapsed =
        typeof explicitCollapsed === "boolean"
          ? explicitCollapsed
          : !(controller?.getIsCollapsed() ?? currentCollapsed);

      const authoritativeWidth = controller
        ? controller.getLockedWidth()
        : Math.max(
            MIN_WINDOW_WIDTH,
            Math.round(liveBounds?.width ?? savedGeo.width)
          );
      const anchorX = Math.round(liveBounds?.x ?? savedGeo.x ?? DEFAULT_X);
      const anchorY = Math.round(liveBounds?.y ?? savedGeo.y ?? DEFAULT_Y);

      if (targetCollapsed) {
        const expandedHeight =
          typeof hintExpandedHeight === "number" &&
          Number.isFinite(hintExpandedHeight) &&
          hintExpandedHeight >= MIN_WINDOW_HEIGHT
            ? Math.round(hintExpandedHeight)
            : controller
              ? controller.getExpandedHeight()
              : liveBounds && liveBounds.height >= MIN_WINDOW_HEIGHT
                ? Math.round(liveBounds.height)
                : Math.max(MIN_WINDOW_HEIGHT, savedExpandedHeight);

        controller?.setCollapsedState(true, expandedHeight, {
          x: anchorX,
          y: anchorY,
          width: authoritativeWidth
        });

        if (isBrowserWindowAlive(browserWindow)) {
          const applyCollapse = () => {
            setBrowserWindowSizeAuthoritative(
              browserWindow,
              {
                x: anchorX,
                y: anchorY,
                width: authoritativeWidth,
                height: COLLAPSED_WINDOW_HEIGHT
              },
              MIN_WINDOW_WIDTH,
              MIN_COLLAPSED_WINDOW_HEIGHT
            );
          };
          if (controller) {
            controller.applyProgrammaticBounds(applyCollapse);
          } else {
            applyCollapse();
          }
          if (this.zOrderBridge.isReadySync()) {
            void this.zOrderBridge.syncWindowLogicalSizeNative(
              browserWindow,
              authoritativeWidth,
              COLLAPSED_WINDOW_HEIGHT
            );
          }
        }

        const updated = await this.updateStickyNoteState(file, {
          sticky: true,
          collapsed: true,
          expandedHeight,
          height: COLLAPSED_WINDOW_HEIGHT,
          width: authoritativeWidth,
          ...(liveBounds
            ? {
                x: anchorX,
                y: anchorY
              }
            : {})
        });

        return {
          ok: true,
          collapsed: true,
          height: COLLAPSED_WINDOW_HEIGHT,
          expandedHeight,
          frontmatter: updated.effectiveFrontmatter
        };
      }

      // 展开回原高度
      const restoreHeight = Math.max(
        MIN_WINDOW_HEIGHT,
        typeof hintExpandedHeight === "number" &&
          Number.isFinite(hintExpandedHeight) &&
          hintExpandedHeight >= MIN_WINDOW_HEIGHT
          ? Math.round(hintExpandedHeight)
          : controller?.getExpandedHeight() ?? savedExpandedHeight
      );

      controller?.setCollapsedState(false, restoreHeight, {
        x: anchorX,
        y: anchorY,
        width: authoritativeWidth
      });

      if (isBrowserWindowAlive(browserWindow)) {
        const applyExpand = () => {
          setBrowserWindowSizeAuthoritative(
            browserWindow,
            {
              x: anchorX,
              y: anchorY,
              width: authoritativeWidth,
              height: restoreHeight
            },
            MIN_WINDOW_WIDTH,
            MIN_WINDOW_HEIGHT
          );
        };
        if (controller) {
          controller.applyProgrammaticBounds(applyExpand);
        } else {
          applyExpand();
        }
        if (this.zOrderBridge.isReadySync()) {
          void this.zOrderBridge.syncWindowLogicalSizeNative(
            browserWindow,
            authoritativeWidth,
            restoreHeight
          );
        }
      }

      const updated = await this.updateStickyNoteState(file, {
        sticky: true,
        collapsed: false,
        expandedHeight: restoreHeight,
        height: restoreHeight,
        width: authoritativeWidth,
        ...(liveBounds
          ? {
              x: anchorX,
              y: anchorY
            }
          : {})
      });

      return {
        ok: true,
        collapsed: false,
        height: restoreHeight,
        expandedHeight: restoreHeight,
        frontmatter: updated.effectiveFrontmatter
      };
    } catch (error) {
      return { ok: false, error: formatUnknownError(error) };
    }
  }

  private async handleTransparentWindowCollapse(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowCollapseResult> {
    if (!isRecord(payload)) {
      return { ok: false, error: "无效的卷帘折叠请求。" };
    }
    const controller = this.resolveAuthorizedController(event, payload);
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!controller || !file) {
      return { ok: false, error: "未找到对应的便签文件或请求未授权。" };
    }

    const explicitCollapsed =
      typeof payload.collapsed === "boolean" ? payload.collapsed : undefined;
    const hintExpanded =
      typeof payload.expandedHeight === "number"
        ? payload.expandedHeight
        : undefined;

    return this.setTransparentWindowCollapsed(
      file,
      explicitCollapsed,
      controller.getBrowserWindow(),
      hintExpanded
    );
  }

  /**
   * 处理透明窗右下角平滑拖拽缩放请求（限制最小尺寸 MIN_WINDOW_WIDTH × MIN_WINDOW_HEIGHT 并精确落盘）。
   */
  private async handleTransparentWindowResize(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowResizeResult> {
    if (!isRecord(payload)) {
      return { ok: false, error: "无效的窗口缩放请求。" };
    }
    const controller = this.resolveAuthorizedController(event, payload);
    if (!controller) {
      return { ok: false, error: "未找到对应的透明便签窗口或请求未授权。" };
    }
    const isCommit = payload.commit === true;
    const nestedBounds = isRecord(payload.bounds) ? payload.bounds : null;

    // 原生 Win32 缩放全链路零 sendSync 快速路径（中间帧零 sendSync 阻塞；
    // 仅在松手 commit 时同步回读一次真实 (x, y) 避免拖后 500ms 内缩放用旧坐标覆盖新拖拽位置，且只单次写盘杜绝双重写盘）
    if (
      this.zOrderBridge.isSupported() &&
      this.zOrderBridge.isReadySync()
    ) {
      controller.setUserResizing(!isCommit);
      const snap = controller.geometry.getSnapshot();
      const fastW = Math.max(
        MIN_WINDOW_WIDTH,
        Math.round(
          getPositiveNumber(payload.width ?? nestedBounds?.width, snap.width)
        )
      );
      const fastH = Math.max(
        MIN_WINDOW_HEIGHT,
        Math.round(
          getPositiveNumber(payload.height ?? nestedBounds?.height, snap.height)
        )
      );
      let anchorX = snap.x;
      let anchorY = snap.y;
      if (isCommit) {
        const livePos = getBrowserWindowBounds(controller.getBrowserWindow(), {
          allowCollapsedHeight: true
        });
        if (livePos) {
          anchorX = Math.round(livePos.x);
          anchorY = Math.round(livePos.y);
        }
      }
      const nextBounds = controller.applyExplicitResizeState(
        fastW,
        fastH,
        anchorX,
        anchorY
      );
      const synced = await this.zOrderBridge.syncWindowLogicalSizeNative(
        controller.getBrowserWindow(),
        nextBounds.width,
        nextBounds.height,
        controller.getNativeHwnd()
      );
      if (synced) {
        if (isCommit) {
          controller.cancelPendingBoundsSave();
          const targetFile = this.resolveAuthorizedMarkdownFile(event, payload);
          if (targetFile) {
            await this.persistWindowBounds(targetFile, nextBounds, {
              isCollapsed: false,
              expandedHeight: nextBounds.height
            });
          }
        }
        return { ok: true, bounds: nextBounds };
      }
    }

    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    controller.setUserResizing(!isCommit);

    const browserWindow = controller.getBrowserWindow();
    if (!isBrowserWindowAlive(browserWindow)) {
      return { ok: false, error: "未找到对应的透明便签窗口。" };
    }

    const currentBounds = getBrowserWindowBounds(browserWindow, {
      allowCollapsedHeight: true
    });
    if (!currentBounds) {
      return { ok: false, error: "无法读取当前便签窗口尺寸。" };
    }

    const rawWidth = getPositiveNumber(
      payload.width ?? nestedBounds?.width,
      currentBounds.width
    );
    const rawHeight = getPositiveNumber(
      payload.height ?? nestedBounds?.height,
      currentBounds.height
    );
    // 右下角拖拽缩放始终锚定宿主侧真实左上角 currentBounds.(x, y)，
    // 严禁采纳渲染层 fallback bounds 中的 window.screenX/screenY（其在混合 DPI 副屏下与 BrowserWindow 坐标系不一致会导致窗口瞬移）
    const rawX =
      payload.x !== undefined
        ? getFiniteNumber(payload.x, currentBounds.x)
        : currentBounds.x;
    const rawY =
      payload.y !== undefined
        ? getFiniteNumber(payload.y, currentBounds.y)
        : currentBounds.y;

    const nextBounds: TransparentWindowBounds = controller.applyExplicitResizeState(
      Math.max(MIN_WINDOW_WIDTH, Math.round(rawWidth)),
      Math.max(MIN_WINDOW_HEIGHT, Math.round(rawHeight)),
      Math.round(rawX),
      Math.round(rawY)
    );

    controller.applyProgrammaticBounds(() => {
      setBrowserWindowSizeAuthoritative(
        browserWindow,
        nextBounds,
        MIN_WINDOW_WIDTH,
        MIN_WINDOW_HEIGHT
      );
      if (this.zOrderBridge.isReadySync()) {
        void this.zOrderBridge.syncWindowLogicalSizeNative(
          browserWindow,
          nextBounds.width,
          nextBounds.height,
          controller.getNativeHwnd()
        );
      }
    });

    if (isCommit) {
      controller.cancelPendingBoundsSave();
      if (file) {
        await this.persistWindowBounds(file, nextBounds, {
          isCollapsed: false,
          expandedHeight: nextBounds.height
        });
        const raw = await this.app.vault.read(file);
        return {
          ok: true,
          bounds: nextBounds,
          frontmatter: this.getEffectiveFrontmatter(
            file,
            splitFrontmatter(raw).frontmatter
          )
        };
      }
      return { ok: true, bounds: nextBounds };
    }

    controller.scheduleDebouncedBoundsSave(nextBounds);
    return { ok: true, bounds: nextBounds };
  }

  private async handleTransparentWindowLaunchStandalone(
    event: unknown,
    payload: unknown
  ): Promise<{ ok: boolean }> {
    if (!isRecord(payload)) {
      return { ok: false };
    }
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!file) {
      return { ok: false };
    }
    const ok = this.launchStandaloneForFiles(
      [file],
      payload.closeAfterLaunch === true
    );
    return { ok };
  }

  private async handleTransparentWindowAppearance(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowBridgeResult> {
    if (!isRecord(payload)) {
      return { ok: false, error: "无效的外观保存请求。" };
    }
    const controller = this.resolveAuthorizedController(event, payload);
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!controller || !file) {
      return { ok: false, error: "未找到对应的透明便签文件或请求未授权。" };
    }

    const boundKey = controller.getAbsoluteFilePath();
    const appearanceRecord = isRecord(payload.appearance)
      ? payload.appearance
      : {};

    try {
      const raw = await this.app.vault.read(file);
      const parts = splitFrontmatter(raw);
      const currentAppearance = this.getNoteAppearance(file, parts.frontmatter);

      const color = normalizeStickyNoteColor(
        appearanceRecord.color ?? currentAppearance.color
      );
      const backgroundOpacity = normalizeStickyNoteBackgroundOpacity(
        appearanceRecord.backgroundOpacity ?? currentAppearance.backgroundOpacity
      );
      const textTone = normalizeStickyNoteTextTone(
        appearanceRecord.textTone ?? currentAppearance.textTone
      );
      const useTransparentWindow = normalizeStickyNoteUseTransparentWindow(
        appearanceRecord.useTransparentWindow ??
          currentAppearance.useTransparentWindow,
        this.settings.defaultUseTransparentWindow
      );
      const pinMode = normalizePinMode(
        appearanceRecord.pinMode ?? currentAppearance.pinMode,
        undefined,
        this.settings.defaultPinMode
      );
      const fontSize = normalizeStickyNoteFontSize(
        appearanceRecord.fontSize ?? currentAppearance.fontSize
      );
      const lineHeight = normalizeStickyNoteLineHeight(
        appearanceRecord.lineHeight ?? currentAppearance.lineHeight
      );
      const completedTaskMode = normalizeCompletedTaskMode(
        appearanceRecord.completedTaskMode ??
          currentAppearance.completedTaskMode,
        this.settings.defaultCompletedTaskMode
      );
      const autoPreviewOnBlur = normalizeBooleanFlag(
        appearanceRecord.autoPreviewOnBlur ??
          currentAppearance.autoPreviewOnBlur,
        this.settings.defaultAutoPreviewOnBlur
      );
      const windowOpacity = normalizeStickyNoteWindowOpacity(
        appearanceRecord.windowOpacity ?? currentAppearance.windowOpacity
      );

      const extraPatch: Partial<StickyNoteStateEntry> = {};
      if (typeof appearanceRecord.collapsed === "boolean") {
        extraPatch.collapsed = appearanceRecord.collapsed;
      }
      if (appearanceRecord.expandedHeight !== undefined) {
        const eh = getPositiveNumber(appearanceRecord.expandedHeight, 0);
        if (eh >= MIN_WINDOW_HEIGHT) {
          extraPatch.expandedHeight = eh;
        }
      }

      const updated = await this.updateStickyNoteState(file, {
        sticky: true,
        color,
        backgroundOpacity,
        textTone,
        fontSize,
        lineHeight,
        completedTaskMode,
        autoPreviewOnBlur,
        useTransparentWindow,
        pinMode,
        windowOpacity,
        ...extraPatch
      });

      const appearance = getStickyNoteAppearance(
        updated.effectiveFrontmatter,
        this.getAppearanceDefaults()
      );

      const targetWin = controller.getBrowserWindow();
      if (appearanceRecord.pinMode !== undefined && isBrowserWindowAlive(targetWin)) {
        controller.setPinModeState(pinMode);
        await this.applyPinModeToBrowserWindow(targetWin, pinMode);
      }

      let switchToPopout = false;
      if (payload.switchMode === true && !appearance.useTransparentWindow) {
        const sourceOptions =
          normalizeStickyNoteWindowOptions(payload.sourceWindowBounds) ??
          getStickyNoteWindowOptionsFromIpcEvent(event);
        const popoutLeaf = await this.openStickyNote(
          file.path,
          sourceOptions ?? {}
        );
        try {
          this.app.workspace.setActiveLeaf(popoutLeaf, { focus: true });
        } catch {
          // Ignore focus error
        }
        switchToPopout = true;

        controller.flushPendingBoundsSaveSync();
        this.stopTransparentWindowDragSessionsForWindowCount(targetWin, null);
        await flushTransparentBrowserWindowPendingSave(targetWin);
        await closeBrowserWindowWithFallback(targetWin);
        if (boundKey) {
          unregisterTransparentWindowKeys([boundKey]);
        }
      }

      return {
        ok: true,
        appearance,
        frontmatter: updated.effectiveFrontmatter,
        switchToPopout
      };
    } catch (error) {
      return { ok: false, error: formatUnknownError(error) };
    }
  }

  private async handleCloseCurrentTransparentWindow(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowCloseCurrentResult> {
    const controller = this.resolveAuthorizedController(event, payload);
    if (!controller) {
      return { ok: false, closed: false, error: "未找到对应的透明便签窗口或请求未授权。" };
    }

    const browserWindow = controller.getBrowserWindow();
    const boundKey = controller.getAbsoluteFilePath();
    controller.flushPendingBoundsSaveSync();
    this.stopTransparentWindowDragSessionsForWindowCount(browserWindow, null);
    const closeResult = await closeBrowserWindowWithFallback(browserWindow);
    if (boundKey) {
      unregisterTransparentWindowKeys([boundKey]);
    }
    return {
      ok: closeResult.closed,
      closed: closeResult.closed,
      destroyedFallback: closeResult.destroyedFallback,
      method: "fromWebContents",
      error: closeResult.error
    };
  }

  private async handleTransparentWindowPinMode(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowPinModeResult> {
    if (!isRecord(payload)) {
      return { ok: false, error: "无效的窗口层级切换请求。" };
    }
    const controller = this.resolveAuthorizedController(event, payload);
    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!controller || !file) {
      return { ok: false, error: "未找到对应的便签文件或请求未授权。" };
    }

    const nextMode = normalizePinMode(payload.pinMode, payload.alwaysOnTop);
    const browserWindow = controller.getBrowserWindow();
    if (!isBrowserWindowAlive(browserWindow)) {
      return { ok: false, error: "未找到对应的透明便签窗口。" };
    }

    const applyResult = await this.applyPinModeToBrowserWindow(
      browserWindow,
      nextMode
    );
    controller.setPinModeState(nextMode);

    try {
      const updated = await this.updateStickyNoteState(file, {
        sticky: true,
        pinMode: nextMode
      });
      return {
        ok: true,
        pinMode: nextMode,
        alwaysOnTop: nextMode === "top",
        frontmatter: updated.effectiveFrontmatter,
        warning: applyResult.warning
      };
    } catch (error) {
      return {
        ok: false,
        saveFailed: true,
        error: formatUnknownError(error)
      };
    }
  }

  private async handleTransparentWindowRenderMarkdown(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowRenderMarkdownAcceptResult> {
    const requestId =
      isRecord(payload) && typeof payload.requestId === "string"
        ? payload.requestId
        : "";
    const resultChannel = this.getIpcChannels().renderMarkdownResult;
    const sendResult = (res: { ok: boolean; html?: string; error?: string }) =>
      sendIpcEventPayload(event, resultChannel, { requestId, ...res });

    const file = this.resolveAuthorizedMarkdownFile(event, payload);
    if (!file) {
      sendResult({ ok: false, error: "未找到对应的便签文件或请求未授权。" });
      return { ok: false, error: "未找到对应的便签文件或请求未授权。" };
    }

    try {
      const raw = await this.app.vault.read(file);
      const parts = splitFrontmatter(raw);
      const bodyParts = extractStickyControlsBlocks(parts.body);
      const html = await this.renderSanitizedMarkdown(
        bodyParts.visibleBody,
        file.path
      );
      sendResult({ ok: true, html });
      return { ok: true, accepted: true };
    } catch (error) {
      const message = formatUnknownError(error);
      sendResult({ ok: false, error: message });
      return { ok: false, error: message };
    }
  }

  private async handleStartTransparentWindowDrag(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowDragStartResult> {
    // O(1) 零 sendSync 发送者归属鉴权 + 活跃控制器热路径查找
    const controller = this.resolveAuthorizedController(event, payload);
    if (!controller) {
      return { ok: false, error: "未找到对应的透明便签窗口或请求未授权。" };
    }

    const expectedKey = controller.getAbsoluteFilePath();
    if (!expectedKey) {
      return { ok: false, error: "缺少便签文件标识。" };
    }

    const targetBrowserWindow = controller.getBrowserWindow();
    const targetMethod: "fromWebContents" | "registry" | "scan" =
      "fromWebContents";

    if (this.transparentWindowDragSessions.has(expectedKey)) {
      this.stopTransparentWindowDragSession(expectedKey, {
        skipNativeStop: true
      });
    }
    controller.setUserDragging(true);

    const cachedSnapshot = controller.geometry.getSnapshot();
    const lockedWidth = controller.getLockedWidth();
    const lockedHeight = controller.getAuthoritativeHeight();

    const rawAnchorX = isRecord(payload) ? Number(payload.anchorOffsetX) : Number.NaN;
    const rawAnchorY = isRecord(payload) ? Number(payload.anchorOffsetY) : Number.NaN;
    const anchorOffsetDipX =
      Number.isFinite(rawAnchorX) && rawAnchorX >= 0 ? rawAnchorX : undefined;
    const anchorOffsetDipY =
      Number.isFinite(rawAnchorY) && rawAnchorY >= 0 ? rawAnchorY : undefined;
    const pointerType =
      isRecord(payload) && typeof payload.pointerType === "string"
        ? payload.pointerType
        : "mouse";
    const requireMouseButton =
      pointerType !== "touch" && pointerType !== "pen";
    const cachedHwnd = controller.getNativeHwnd();

    // Windows 平台首选内核级 Win32 常驻高优线程拖动引擎（~1000Hz 帧栅栏零队列积压、跨混合 DPI 屏幕零膨胀）
    let nativeWin32Started = false;
    let pendingNativeHandoff = false;
    if (this.zOrderBridge.isSupported()) {
      let helperReady = this.zOrderBridge.isReadySync();
      if (!helperReady) {
        // 严禁在冷启动窗口内冻结阻塞 850ms：仅短探 45ms，若仍在预热则立即启用无冻结回退并在预热完成瞬间无缝热切至原生引擎
        helperReady = await Promise.race<boolean>([
          this.zOrderBridge.warmup(),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 45))
        ]);
        if (!helperReady) {
          pendingNativeHandoff = true;
        }
      }
      if (helperReady) {
        nativeWin32Started = await this.zOrderBridge.startNativeWindowDrag(
          targetBrowserWindow,
          {
            enableEdgeSnap: this.settings.enableEdgeSnap,
            snapThresholdDip: EDGE_SNAP_THRESHOLD_PX,
            logicalWidthDip: lockedWidth,
            logicalHeightDip: lockedHeight,
            anchorOffsetDipX,
            anchorOffsetDipY,
            requireMouseButton,
            cachedHwnd
          }
        );
      }
    }

    let startBounds: TransparentWindowBounds;
    let screen: ReturnType<typeof getElectronScreenModule> = null;
    let startCursor: ReturnType<typeof getCursorScreenPoint> = null;
    if (!nativeWin32Started) {
      const liveStart = getBrowserWindowBounds(targetBrowserWindow, {
        allowCollapsedHeight: true
      });
      if (!liveStart) {
        controller.setUserDragging(false);
        return { ok: false, error: "当前环境无法读取便签窗口坐标。" };
      }
      startBounds = {
        x: Math.round(liveStart.x),
        y: Math.round(liveStart.y),
        width: lockedWidth,
        height: lockedHeight
      };
      screen = getElectronScreenModule();
      startCursor = screen ? getCursorScreenPoint(screen) : null;
      if (!screen || !startCursor) {
        controller.setUserDragging(false);
        return { ok: false, error: "当前环境无法获取窗口拖拽坐标。" };
      }
    } else {
      startBounds = {
        x: Math.round(cachedSnapshot.x),
        y: Math.round(cachedSnapshot.y),
        width: lockedWidth,
        height: lockedHeight
      };
    }

    const session: TransparentWindowDragSession = {
      browserWindow: targetBrowserWindow,
      closedListener: null,
      didMoveLog: false,
      didWarnSlowTick: false,
      didWarnLog: false,
      isMoving: false,
      key: expectedKey,
      lastTickAt: Date.now(),
      lastMoveAt: 0,
      lastX: startBounds.x,
      lastY: startBounds.y,
      lockedWidth,
      lockedHeight,
      nativeWin32: nativeWin32Started,
      pendingNativeHandoff,
      stopped: false,
      maxTickDelay: 0,
      method: targetMethod,
      moveCount: 0,
      screen,
      startBounds,
      startCursor,
      timer: null,
      timeoutTimer: null
    };

    if (!nativeWin32Started) {
      session.timer = setInterval(
        () => this.moveTransparentWindowDragSession(expectedKey),
        TRANSPARENT_WINDOW_DRAG_INTERVAL_MS
      );
      if (pendingNativeHandoff) {
        void this.zOrderBridge.warmup().then(async (ready) => {
          if (
            !ready ||
            session.stopped ||
            !session.pendingNativeHandoff ||
            this.transparentWindowDragSessions.get(expectedKey) !== session ||
            session.nativeWin32
          ) {
            session.pendingNativeHandoff = false;
            return;
          }
          const upgraded = await this.zOrderBridge.startNativeWindowDrag(
            targetBrowserWindow,
            {
              enableEdgeSnap: this.settings.enableEdgeSnap,
              snapThresholdDip: EDGE_SNAP_THRESHOLD_PX,
              logicalWidthDip: lockedWidth,
              logicalHeightDip: lockedHeight,
              anchorOffsetDipX,
              anchorOffsetDipY,
              requireMouseButton,
              cachedHwnd
            }
          );
          session.pendingNativeHandoff = false;
          // 若在 startNativeWindowDrag 异步往返期间已触发停拖，立即终止刚拉起的原生线程（杜绝触控/笔输入僵尸拖动线程）
          if (
            session.stopped ||
            this.transparentWindowDragSessions.get(expectedKey) !== session
          ) {
            if (upgraded) {
              void this.zOrderBridge.stopNativeWindowDrag();
            }
            return;
          }
          if (upgraded) {
            session.nativeWin32 = true;
            if (session.timer) {
              clearInterval(session.timer);
              session.timer = null;
            }
          }
        });
      }
    }
    session.timeoutTimer = setTimeout(
      () => this.stopTransparentWindowDragSession(expectedKey),
      TRANSPARENT_WINDOW_DRAG_MAX_DURATION_MS
    );
    this.transparentWindowDragSessions.set(expectedKey, session);
    return {
      ok: true,
      method: targetMethod,
      engine: nativeWin32Started ? "win32-native" : "electron-locked"
    };
  }

  private async handleStopTransparentWindowDrag(
    event: unknown,
    payload: unknown
  ): Promise<TransparentWindowDragStopResult> {
    const controller = this.resolveAuthorizedController(event, payload);
    if (!controller) {
      return { ok: false };
    }
    const expectedKey = controller.getAbsoluteFilePath();
    const canUseAtomicNativeStop = Boolean(
      this.zOrderBridge.isSupported() && this.zOrderBridge.isReadySync()
    );

    if (expectedKey) {
      this.stopTransparentWindowDragSession(expectedKey, {
        skipNativeStop: canUseAtomicNativeStop
      });
    }
    const targetWin = controller.getBrowserWindow();
    const finalLockedW = controller.getLockedWidth();
    const finalLockedH = controller.getAuthoritativeHeight();
    const cachedHwnd = controller.getNativeHwnd();

    // Windows 快速单往返停拖 + 14px 边缘吸附 + 权威尺寸对齐（1 次管道指令完成，0 次 @electron/remote sendSync）
    if (canUseAtomicNativeStop) {
      await this.zOrderBridge.stopAndSnapWindowNative(targetWin, {
        enableEdgeSnap: this.settings.enableEdgeSnap,
        snapThresholdDip: EDGE_SNAP_THRESHOLD_PX,
        logicalWidthDip: finalLockedW,
        logicalHeightDip: finalLockedH,
        cachedHwnd
      });
      controller.setUserDragging(false);
    } else {
      if (this.zOrderBridge.isSupported()) {
        await this.zOrderBridge.stopNativeWindowDrag();
      }
      controller.setUserDragging(false);

      if (this.settings.enableEdgeSnap && isBrowserWindowAlive(targetWin)) {
        const currentBounds = getBrowserWindowBounds(targetWin, {
          allowCollapsedHeight: true
        });
        if (currentBounds) {
          const lockedBounds = controller.geometry.resolveMoveBounds(currentBounds);
          const snapped = applyEdgeSnapToBounds(lockedBounds, true);
          const sizeDrifted =
            Math.abs(currentBounds.width - lockedBounds.width) > 1 ||
            Math.abs(currentBounds.height - lockedBounds.height) > 1;
          if (
            (snapped.snapped &&
              (snapped.bounds.x !== lockedBounds.x ||
                snapped.bounds.y !== lockedBounds.y)) ||
            sizeDrifted
          ) {
            const targetX = snapped.snapped ? snapped.bounds.x : lockedBounds.x;
            const targetY = snapped.snapped ? snapped.bounds.y : lockedBounds.y;
            controller.applyProgrammaticBounds(() => {
              setBrowserWindowPositionLocked(
                targetWin,
                targetX,
                targetY,
                lockedBounds.width,
                lockedBounds.height
              );
            });
          }
        }
      }
    }

    controller.scheduleDebouncedBoundsSave();
    return { ok: true };
  }

  private moveTransparentWindowDragSession(key: string): void {
    const session = this.transparentWindowDragSessions.get(key);
    if (!session || session.nativeWin32 || session.isMoving) return;

    const now = Date.now();
    const tickDelay = Math.max(0, now - session.lastTickAt);
    session.lastTickAt = now;
    if (tickDelay > TRANSPARENT_WINDOW_SLOW_TICK_WARNING_MS) {
      session.didWarnSlowTick = true;
    }

    if (
      !isBrowserWindowAlive(session.browserWindow) ||
      !session.screen ||
      !session.startCursor
    ) {
      this.stopTransparentWindowDragSession(key);
      return;
    }

    session.isMoving = true;
    try {
      const cursor = getCursorScreenPoint(session.screen);
      if (!cursor) {
        this.stopTransparentWindowDragSession(key);
        return;
      }
      let nextX = Math.round(
        session.startBounds.x + (cursor.x - session.startCursor.x)
      );
      let nextY = Math.round(
        session.startBounds.y + (cursor.y - session.startCursor.y)
      );

      if (this.settings.enableEdgeSnap) {
        const snapped = applyEdgeSnapToBounds(
          {
            x: nextX,
            y: nextY,
            width: session.lockedWidth,
            height: session.lockedHeight
          },
          true,
          session.screen
        );
        if (snapped.snapped) {
          nextX = Math.round(snapped.bounds.x);
          nextY = Math.round(snapped.bounds.y);
        }
      }

      if (nextX !== session.lastX || nextY !== session.lastY) {
        setBrowserWindowPositionLocked(
          session.browserWindow,
          nextX,
          nextY,
          session.lockedWidth,
          session.lockedHeight
        );
        session.lastX = nextX;
        session.lastY = nextY;
        session.moveCount += 1;
      }
    } finally {
      session.isMoving = false;
    }
  }

  public cancelDragSessionOnWindowClosed(key: string | null): void {
    if (key) {
      this.stopTransparentWindowDragSession(key);
    }
  }

  private stopTransparentWindowDragSession(
    key: string,
    options?: { skipNativeStop?: boolean }
  ): boolean {
    const session = this.transparentWindowDragSessions.get(key);
    if (!session) return false;
    session.stopped = true;
    session.pendingNativeHandoff = false;
    this.transparentWindowDragSessions.delete(key);
    if (session.timer) clearInterval(session.timer);
    if (session.timeoutTimer) clearTimeout(session.timeoutTimer);
    if (
      !options?.skipNativeStop &&
      session.nativeWin32 &&
      this.zOrderBridge.isSupported()
    ) {
      void this.zOrderBridge.stopNativeWindowDrag();
    }
    this.transparentWindowManager
      ?.peekControllerByKey(key)
      ?.setUserDragging(false);
    if (session.closedListener) {
      try {
        session.browserWindow.removeListener?.("closed", session.closedListener);
      } catch {
        // Ignore dead window
      }
    }
    return true;
  }

  private stopTransparentWindowDragSessionsForWindowCount(
    browserWindow: any,
    excludeKey: string | null
  ): number {
    if (!browserWindow) return 0;
    let count = 0;
    for (const [key, session] of Array.from(
      this.transparentWindowDragSessions.entries()
    )) {
      if (key === excludeKey) continue;
      if (browserWindowsAreSame(session.browserWindow, browserWindow)) {
        if (this.stopTransparentWindowDragSession(key)) {
          count += 1;
        }
      }
    }
    return count;
  }

  private stopAllTransparentWindowDragSessions(_reason: string): void {
    for (const key of Array.from(this.transparentWindowDragSessions.keys())) {
      this.stopTransparentWindowDragSession(key);
    }
  }

  cleanupTransparentWindowOpenState(
    identity: TransparentWindowIdentity
  ): TransparentOpenCleanupResult {
    const removedStaleWindows =
      pruneDestroyedTransparentWindowRegistryEntries();
    let stoppedDragSessions = 0;
    if (this.stopTransparentWindowDragSession(identity.key)) {
      stoppedDragSessions += 1;
    }
    return { removedStaleWindows, stoppedDragSessions };
  }

  scheduleDelayedTransparentDuplicateCleanup(
    identity: TransparentWindowIdentity,
    BrowserWindow: any,
    keepWindow: any
  ): void {
    setTimeout(() => {
      void (async () => {
        if (!isBrowserWindowAlive(keepWindow)) return;
        const matches = await findTransparentWindowsMatchingIdentity(
          BrowserWindow,
          identity
        );
        for (const candidate of matches) {
          if (!browserWindowsAreSame(candidate, keepWindow)) {
            await closeBrowserWindowWithFallback(candidate);
          }
        }
        registerTransparentWindow(identity, keepWindow);
      })();
    }, TRANSPARENT_DUPLICATE_CLEANUP_DELAY_MS);
  }

  private async ensureStickyNotesFolder(): Promise<void> {
    const folder = this.settings.stickyNotesFolder.replace(/^\/+|\/+$/g, "");
    if (!folder) return;
    const existing = this.app.vault.getAbstractFileByPath(folder);
    if (!existing) {
      await this.app.vault.createFolder(folder);
      return;
    }
    if (existing instanceof TFile) {
      throw new Error(`「${folder}」已存在，但不是文件夹。`);
    }
  }

  private async getAvailableStickyNotePath(): Promise<string> {
    const folder = this.settings.stickyNotesFolder.replace(/^\/+|\/+$/g, "");
    const prefix = folder ? `${folder}/` : "";
    const timestamp = formatTimestamp(new Date());
    let filePath = `${prefix}便签-${timestamp}.md`;
    let index = 1;
    while (this.app.vault.getAbstractFileByPath(filePath)) {
      filePath = `${prefix}便签-${timestamp}-${index}.md`;
      index += 1;
    }
    return filePath;
  }

  private async markFileAsSticky(file: TFile): Promise<void> {
    await this.updateStickyNoteState(file, {
      sticky: true
    });
  }

  isStickyFile(file: TFile, preloadedStore?: StickyStateFileSchema): boolean {
    const stateFilePath = this.getStickyStateFilePath();
    if (stateFilePath) {
      this.stateCache.setFilePath(stateFilePath);
    }
    const entry =
      !preloadedStore || preloadedStore === this.stateCache.getStoreSnapshot()
        ? this.peekStickyStateEntryForFile(file)
        : getStickyNoteStateEntry(
            preloadedStore,
            this.getNoteKeyForPath(file.path)
          );
    if (entry?.sticky === true) {
      return true;
    }
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm) {
      return false;
    }
    const flag = fm["桌面便签"] ?? fm["便签"] ?? fm.sticky;
    return flag === true || flag === "true";
  }

  private async resolveWindowOptions(
    filePath: string,
    options: StickyNoteWindowOptions
  ): Promise<Required<StickyNoteWindowOptions>> {
    const file = this.app.vault.getAbstractFileByPath(filePath);
    let saved: StickyNoteWindowOptions = {};
    let savedExpandedHeight = DEFAULT_HEIGHT;
    if (file instanceof TFile) {
      try {
        const raw = await this.app.vault.read(file);
        const fmText = splitFrontmatter(raw).frontmatter;
        saved = this.getNoteWindowGeometry(file, fmText);
        savedExpandedHeight = this.getNoteExpandedHeight(file, fmText);
      } catch {
        // Fallback to defaults
      }
    }

    const rawHeight = getPositiveNumber(
      options.height ?? saved.height,
      DEFAULT_HEIGHT
    );
    const popoutHeight =
      rawHeight < MIN_WINDOW_HEIGHT ? savedExpandedHeight : rawHeight;

    return {
      x: getFiniteNumber(options.x ?? saved.x, DEFAULT_X),
      y: getFiniteNumber(options.y ?? saved.y, DEFAULT_Y),
      width: getPositiveNumber(options.width ?? saved.width, DEFAULT_WIDTH),
      height: Math.max(MIN_WINDOW_HEIGHT, popoutHeight)
    };
  }
}
