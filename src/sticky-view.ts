import {
  ItemView,
  MarkdownRenderer,
  Notice,
  TFile,
  type ViewStateResult,
  type WorkspaceLeaf
} from "obsidian";
import {
  SAVE_DELAY_MS,
  VIEW_TYPE_STICKY_NOTE,
  type StickyNoteAppearance,
  type StickyNoteViewState,
  type TransparentWindowExternalSyncPayload
} from "./types";
import { STICKY_OBSIDIAN_ICON_ID, STICKY_TOOLBAR_ICONS } from "./icons";
import {
  getBasename,
  splitFrontmatter
} from "./frontmatter";
import {
  extractStickyControlsBlocks,
  getPreferredLineEnding,
  restoreStickyControlsBlocks
} from "./sticky-controls";
import {
  appendMarkdownTask,
  handleTaskEditorEnter,
  sinkCompletedMarkdownTasks,
  summarizeMarkdownTasks,
  toggleMarkdownTaskAtIndex,
  toggleTaskAtCursorLine
} from "./markdown-tasks";
import { sanitizeRenderedMarkdownHtml } from "./html-sanitizer";
import {
  mergeExternalMarkdownUpdate,
  type SmartMergeDiffSummary
} from "./sync-coordinator";
import {
  applyNativeWindowOpacity,
  browserWindowIsSourceStickyPopout,
  closeBrowserWindowWithFallback,
  formatUnknownError,
  getElectronModule,
  isBrowserWindowAlive,
  waitForDomWindowClosed
} from "./electron-utils";
import { StickyNoteAppearanceModal } from "./appearance-modal";
import type StickyPopoutNotesPlugin from "./plugin";

export class StickyNoteView extends ItemView {
  private filePath = "";
  private rootEl: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private textarea: HTMLTextAreaElement | null = null;
  private previewEl: HTMLElement | null = null;
  private previewButton: HTMLButtonElement | null = null;
  private progressBadgeEl: HTMLElement | null = null;
  private syncBannerEl: HTMLElement | null = null;
  private syncDiffDetailEl: HTMLElement | null = null;
  private footerEl: HTMLElement | null = null;
  private quickAddInputEl: HTMLInputElement | null = null;
  private hiddenStickyControlsBlocks: string[] = [];
  private preferredEol: "\r\n" | "\n" = "\n";
  private statusEl: HTMLElement | null = null;
  private currentAppearance: StickyNoteAppearance | null = null;
  private isCompletedDrawerOpen = false;
  private inputListener: (() => void) | null = null;
  private keydownListener: ((event: KeyboardEvent) => void) | null = null;
  private blurListener: (() => void) | null = null;
  private viewKeydownListener: ((event: KeyboardEvent) => void) | null = null;
  private saveTimer: number | null = null;
  private statusTimer: number | null = null;
  private ownerWindow: Window | null = null;
  private pendingBody: string | null = null;
  private lastSyncedBody = "";
  private pendingExternalSync: TransparentWindowExternalSyncPayload | null = null;
  private saveQueue: Promise<void> = Promise.resolve();
  private nativeOpacityWarningShown = false;
  private isPreviewMode = false;
  private isClosed = false;
  private isSwitchingToTransparent = false;
  private didPrepareTransparentSwitchCleanup = false;
  private renderGeneration = 0;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: StickyPopoutNotesPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_STICKY_NOTE;
  }

  getDisplayText(): string {
    return this.filePath ? getBasename(this.filePath) : "桌面便签";
  }

  getIcon(): string {
    return STICKY_OBSIDIAN_ICON_ID;
  }

  getFilePath(): string {
    return this.filePath;
  }

  isViewClosed(): boolean {
    return this.isClosed;
  }

  /**
   * 当对应笔记在库内被重命名时，就地同步路径与标题显示，不丢失当前未保存草稿。
   */
  handleFileRenamed(newFilePath: string): void {
    if (this.isClosed || !newFilePath) {
      return;
    }
    this.filePath = newFilePath;
    if (this.titleEl) {
      this.titleEl.setText(getBasename(newFilePath));
    }
    try {
      (this.leaf as unknown as { updateHeader?: () => void })?.updateHeader?.();
    } catch {
      // Ignore header update differences across Obsidian versions
    }
  }

  async setState(
    state: StickyNoteViewState,
    result: ViewStateResult
  ): Promise<void> {
    await super.setState(state, result);
    this.isClosed = false;
    this.isSwitchingToTransparent = false;
    this.didPrepareTransparentSwitchCleanup = false;
    this.filePath = state.filePath ?? "";
    await this.render();
  }

  getState(): StickyNoteViewState {
    return {
      filePath: this.filePath
    };
  }

  async onOpen(): Promise<void> {
    this.isClosed = false;
    this.isSwitchingToTransparent = false;
    this.didPrepareTransparentSwitchCleanup = false;
    await this.render();
  }

  async onClose(): Promise<void> {
    const canSkipSave =
      this.isSwitchingToTransparent &&
      this.didPrepareTransparentSwitchCleanup;
    this.isClosed = true;
    this.renderGeneration += 1;
    this.clearTimers();
    this.removeListeners();

    if (!canSkipSave) {
      await this.flushPendingSave();
      await this.saveQueue;
    }

    if (this.filePath && !this.isSwitchingToTransparent) {
      this.plugin.handleStickyWindowClosed(this.filePath);
    }

    this.rootEl = null;
    this.titleEl = null;
    this.previewEl = null;
    this.previewButton = null;
    this.progressBadgeEl = null;
    this.syncBannerEl = null;
    this.syncDiffDetailEl = null;
    this.footerEl = null;
    this.quickAddInputEl = null;
    this.statusEl = null;
    this.currentAppearance = null;
    this.hiddenStickyControlsBlocks = [];
    this.ownerWindow = null;
    this.pendingBody = null;
    this.pendingExternalSync = null;
    this.isSwitchingToTransparent = false;
    this.didPrepareTransparentSwitchCleanup = false;
  }

  /**
   * 响应外部文件热同步（三路行级智能合并：对 obsidian_todo 并发追加待办自动无感合并，仅真冲突弹黄条并支持展开改动摘要）。
   */
  handleExternalSync(payload: TransparentWindowExternalSyncPayload): void {
    if (this.isClosed || this.isSwitchingToTransparent || !this.textarea) {
      return;
    }

    const prevCompletedMode = this.currentAppearance?.completedTaskMode;
    this.hiddenStickyControlsBlocks = payload.hiddenStickyControlsBlocks;
    if (payload.visibleBody.includes("\r\n")) {
      this.preferredEol = "\r\n";
    } else if (payload.visibleBody.includes("\n")) {
      this.preferredEol = "\n";
    }
    this.applyAppearance(payload.appearance);

    const normalizedIncoming = payload.visibleBody.replace(/\r\n|\r/g, "\n");
    const mergeResult = mergeExternalMarkdownUpdate({
      baseBody: this.lastSyncedBody,
      currentEditorBody: this.textarea.value,
      incomingBody: normalizedIncoming,
      hasPendingLocalSave: this.pendingBody !== null
    });

    if (mergeResult.status === "noop") {
      this.lastSyncedBody = normalizedIncoming;
      this.pendingExternalSync = null;
      this.hideConflictBanner();
      this.updateProgressBadge(this.textarea.value);
      if (
        this.isPreviewMode &&
        prevCompletedMode !== payload.appearance.completedTaskMode
      ) {
        void this.renderPreview();
      }
      return;
    }

    if (mergeResult.status === "auto_apply") {
      this.textarea.value = normalizedIncoming;
      this.lastSyncedBody = this.textarea.value;
      this.pendingExternalSync = null;
      this.hideConflictBanner();
      this.updateProgressBadge(this.textarea.value);
      if (this.isPreviewMode) {
        void this.renderPreview();
      }
      this.setStatus("已热同步", true);
      return;
    }

    if (mergeResult.status === "auto_merged") {
      this.textarea.value = mergeResult.mergedBody;
      this.lastSyncedBody = normalizedIncoming;
      this.pendingExternalSync = null;
      this.hideConflictBanner();
      this.updateProgressBadge(this.textarea.value);
      this.scheduleSave(this.textarea.value);
      if (this.isPreviewMode) {
        void this.renderPreview();
      }
      this.setStatus("已智能合并外部更新", true);
      return;
    }

    this.pendingExternalSync = payload;
    this.renderConflictSummary(mergeResult.summary);
    this.syncBannerEl?.classList.add("is-visible");
    this.setStatus("检测到并发改动");
  }

  applyLiveAppearance(appearance: StickyNoteAppearance): void {
    const prevMode = this.currentAppearance?.completedTaskMode;
    this.applyAppearance(appearance);
    if (this.isPreviewMode && prevMode !== appearance.completedTaskMode) {
      void this.renderPreview();
    }
  }

  private hideConflictBanner(): void {
    this.syncBannerEl?.classList.remove("is-visible");
    this.syncDiffDetailEl?.classList.remove("is-open");
  }

  private renderConflictSummary(summary: SmartMergeDiffSummary): void {
    if (!this.syncDiffDetailEl) {
      return;
    }
    this.syncDiffDetailEl.empty();
    const buildGroup = (label: string, lines: string[], cls: string) => {
      if (!lines || lines.length === 0) return;
      const group = this.syncDiffDetailEl!.createDiv({
        cls: `sticky-popout-diff-group ${cls}`
      });
      group.createDiv({ cls: "sticky-popout-diff-title", text: label });
      for (const line of lines.slice(0, 6)) {
        group.createDiv({
          cls: "sticky-popout-diff-line",
          text: line || "(空行)"
        });
      }
      if (lines.length > 6) {
        group.createDiv({
          cls: "sticky-popout-diff-more",
          text: `... 共 ${lines.length} 行`
        });
      }
    };

    buildGroup("外部新增与修改", summary.externalAdded, "is-external");
    buildGroup("本地未保存改动", summary.localAdded, "is-local");
    buildGroup("冲突行", summary.conflictLines, "is-conflict");

    if (this.syncDiffDetailEl.childElementCount === 0) {
      this.syncDiffDetailEl.createDiv({
        cls: "sticky-popout-diff-line",
        text: "外部文件与当前未保存编辑在同一段落发生交叉修改。"
      });
    }
  }

  private async render(): Promise<void> {
    if (this.isClosed || this.isSwitchingToTransparent) {
      return;
    }

    const renderGeneration = this.renderGeneration + 1;
    this.renderGeneration = renderGeneration;
    this.clearTimers();
    this.removeListeners();
    this.hiddenStickyControlsBlocks = [];
    this.pendingExternalSync = null;

    const doc = this.containerEl.ownerDocument;
    this.ownerWindow = doc.defaultView;
    this.contentEl.empty();

    const root = this.contentEl.createDiv({ cls: "sticky-popout-root" });
    this.rootEl = root;

    const titlebar = root.createDiv({ cls: "sticky-popout-titlebar" });
    const titleWrap = titlebar.createDiv({ cls: "sticky-popout-title-wrap" });
    this.titleEl = titleWrap.createDiv({
      cls: "sticky-popout-title",
      text: this.filePath ? getBasename(this.filePath) : "桌面便签"
    });
    this.progressBadgeEl = titleWrap.createSpan({
      cls: "sticky-popout-progress-badge"
    });

    if (!this.filePath) {
      root.createDiv({
        cls: "sticky-popout-empty",
        text: "未选择便签文件。"
      });
      return;
    }

    const file = this.getFile();
    if (!file) {
      root.createDiv({
        cls: "sticky-popout-empty",
        text: "找不到对应的便签文件。"
      });
      return;
    }

    const raw = await this.plugin.app.vault.read(file);
    if (this.isClosed || renderGeneration !== this.renderGeneration) {
      return;
    }

    this.preferredEol =
      getPreferredLineEnding(raw) === "\r\n" ? "\r\n" : "\n";
    const parts = splitFrontmatter(raw);
    const bodyParts = extractStickyControlsBlocks(parts.body);
    this.hiddenStickyControlsBlocks = bodyParts.hiddenBlocks;
    this.lastSyncedBody = bodyParts.visibleBody.replace(/\r\n|\r/g, "\n");

    const appearance = this.plugin.getNoteAppearance(
      file,
      parts.frontmatter
    );
    this.applyAppearance(appearance);
    this.plugin.handleStickyWindowOpened(file.path);

    const toolbar = titlebar.createDiv({ cls: "sticky-popout-toolbar" });

    const appearanceButton = toolbar.createEl("button", {
      cls: "sticky-popout-icon-button",
      attr: {
        type: "button",
        title: "便签外观与排版设置",
        "aria-label": "便签外观与排版设置"
      }
    });
    appearanceButton.innerHTML = STICKY_TOOLBAR_ICONS.appearance;
    appearanceButton.addEventListener("click", () => {
      new StickyNoteAppearanceModal(
        this.plugin,
        file,
        (updatedAppearance, meta) => {
          if (
            meta?.persisted &&
            meta.windowModeChanged &&
            updatedAppearance.useTransparentWindow
          ) {
            void this.switchToTransparentWindow(file);
            return;
          }
          this.applyLiveAppearance(updatedAppearance);
        }
      ).open();
    });

    this.previewButton = toolbar.createEl("button", {
      cls: "sticky-popout-icon-button",
      attr: {
        type: "button",
        title: "切换预览或编辑（Ctrl+E）",
        "aria-label": "切换预览或编辑"
      }
    });
    this.previewButton.innerHTML = STICKY_TOOLBAR_ICONS.preview;
    this.previewButton.addEventListener("click", () => {
      void this.togglePreviewMode();
    });

    if (this.plugin.canLaunchStandalone()) {
      const standaloneButton = toolbar.createEl("button", {
        cls: "sticky-popout-icon-button",
        attr: {
          type: "button",
          title: "脱离 Obsidian 以独立桌面常驻打开",
          "aria-label": "脱离 Obsidian 以独立桌面常驻打开"
        }
      });
      standaloneButton.innerHTML = STICKY_TOOLBAR_ICONS.standalone;
      standaloneButton.addEventListener("click", () => {
        void (async () => {
          await this.flushPendingSave();
          await this.saveQueue;
          const launched = this.plugin.launchStandaloneForFiles([file], true);
          if (launched && !this.isClosed) {
            try {
              this.leaf.detach();
            } catch {
              // Ignore detach error
            }
          }
        })();
      });
    }

    // 非破坏性冲突黄条（可展开查看改动摘要）
    const syncBanner = root.createDiv({ cls: "sticky-popout-sync-banner" });
    const syncTopRow = syncBanner.createDiv({
      cls: "sticky-popout-sync-banner-row"
    });
    syncTopRow.createSpan({ text: "外部文件并发更新" });
    const syncActions = syncTopRow.createDiv({
      cls: "sticky-popout-sync-banner-actions"
    });
    const diffBtn = syncActions.createEl("button", {
      text: "改动摘要",
      attr: { type: "button" }
    });
    const reloadBtn = syncActions.createEl("button", {
      text: "载入最新",
      attr: { type: "button" }
    });
    const keepBtn = syncActions.createEl("button", {
      text: "保留本地",
      attr: { type: "button" }
    });
    this.syncDiffDetailEl = syncBanner.createDiv({
      cls: "sticky-popout-sync-diff-detail"
    });
    diffBtn.addEventListener("click", () => {
      this.syncDiffDetailEl?.classList.toggle("is-open");
    });
    reloadBtn.addEventListener("click", () => {
      if (!this.pendingExternalSync || !this.textarea) {
        this.hideConflictBanner();
        return;
      }
      this.clearTimers();
      this.pendingBody = null;
      const incoming = this.pendingExternalSync;
      this.pendingExternalSync = null;
      this.textarea.value = incoming.visibleBody.replace(/\r\n|\r/g, "\n");
      this.lastSyncedBody = this.textarea.value;
      this.updateProgressBadge(this.textarea.value);
      this.hideConflictBanner();
      if (this.isPreviewMode) {
        void this.renderPreview();
      }
      this.setStatus("已载入最新", true);
    });
    keepBtn.addEventListener("click", () => {
      this.pendingExternalSync = null;
      this.hideConflictBanner();
      if (this.textarea) {
        this.scheduleSave(this.textarea.value);
      }
    });
    this.syncBannerEl = syncBanner;

    this.textarea = root.createEl("textarea", {
      cls: "sticky-popout-body",
      attr: { spellcheck: "true", placeholder: "输入笔记或 - [ ] 待办..." }
    });
    this.textarea.value = bodyParts.visibleBody;
    this.updateProgressBadge(bodyParts.visibleBody);

    this.previewEl = root.createDiv({
      cls: "sticky-popout-preview markdown-rendered"
    });
    this.previewEl.addEventListener("change", (event) => {
      void this.handlePreviewCheckboxChange(event);
    });
    // 单击正文非交互区域无感切入编辑态（排除复选框/链接/按钮/折叠抽屉/拖拽选字）
    this.previewEl.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'input, a, button, label, summary, .sticky-completed-drawer-toggle, .copy-code-button'
        )
      ) {
        return;
      }
      const selection = this.ownerWindow?.getSelection()?.toString() ?? "";
      if (selection.trim().length > 0) {
        return;
      }
      void this.setPreviewMode(false, true).then(() => {
        this.textarea?.focus();
      });
    });

    // 极简静止自动收起底栏（+ 悬浮触发胶囊 + 快加待办框 + 轻量状态提示）
    const footer = root.createDiv({ cls: "sticky-popout-footer" });
    this.footerEl = footer;
    const quickTrigger = footer.createEl("button", {
      cls: "sticky-popout-quick-trigger",
      attr: {
        type: "button",
        title: "快速添加待办事项",
        "aria-label": "快速添加待办事项"
      }
    });
    quickTrigger.innerHTML = STICKY_TOOLBAR_ICONS.add;

    const quickForm = footer.createDiv({ cls: "sticky-popout-quick-form" });
    this.quickAddInputEl = quickForm.createEl("input", {
      cls: "sticky-popout-quick-input",
      attr: {
        type: "text",
        placeholder: "添加待办，回车保存..."
      }
    });
    const quickSubmitBtn = quickForm.createEl("button", {
      cls: "sticky-popout-quick-submit",
      attr: { type: "button", title: "添加待办" }
    });
    quickSubmitBtn.innerHTML = STICKY_TOOLBAR_ICONS.add;

    this.statusEl = footer.createDiv({
      cls: "sticky-popout-status",
      text: "已保存"
    });

    quickTrigger.addEventListener("click", () => {
      footer.classList.add("is-expanded");
      this.quickAddInputEl?.focus();
    });
    quickSubmitBtn.addEventListener("click", () => {
      void this.submitQuickAddTask();
    });
    this.quickAddInputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        void this.submitQuickAddTask();
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (this.quickAddInputEl) {
          this.quickAddInputEl.value = "";
          this.quickAddInputEl.blur();
        }
        footer.classList.remove("is-expanded");
      }
    });
    this.quickAddInputEl.addEventListener("blur", () => {
      setTimeout(() => {
        if (!this.quickAddInputEl?.value.trim()) {
          footer.classList.remove("is-expanded");
        }
      }, 150);
    });

    this.inputListener = () => {
      if (!this.textarea) return;
      this.updateProgressBadge(this.textarea.value);
      this.setStatus("编辑中...");
      this.scheduleSave(this.textarea.value);
    };

    this.keydownListener = (event: KeyboardEvent) => {
      if (!this.textarea) return;

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void this.flushPendingSave();
        return;
      }

      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        void this.setPreviewMode(true, true);
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        event.key === "Enter" &&
        !event.isComposing &&
        event.keyCode !== 229
      ) {
        event.preventDefault();
        const edit = toggleTaskAtCursorLine(
          this.textarea.value,
          this.textarea.selectionStart,
          this.textarea.selectionEnd
        );
        if (edit.handled) {
          this.textarea.value = edit.text;
          this.textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
          this.updateProgressBadge(this.textarea.value);
          this.scheduleSave(this.textarea.value);
        }
        return;
      }

      // 中文输入法（IME）组词确认回车必须放行，严禁劫持 isComposing / keyCode === 229 事件
      if (
        event.key === "Enter" &&
        !event.isComposing &&
        event.keyCode !== 229 &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey
      ) {
        const edit = handleTaskEditorEnter(
          this.textarea.value,
          this.textarea.selectionStart,
          this.textarea.selectionEnd
        );
        if (edit.handled) {
          event.preventDefault();
          this.textarea.value = edit.text;
          this.textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
          this.updateProgressBadge(this.textarea.value);
          this.scheduleSave(this.textarea.value);
        }
      }
    };

    this.blurListener = () => {
      if (!this.currentAppearance?.autoPreviewOnBlur || this.isPreviewMode) {
        return;
      }
      if (!this.ownerWindow) return;
      this.ownerWindow.setTimeout(() => {
        if (
          this.isClosed ||
          this.isSwitchingToTransparent ||
          this.isPreviewMode ||
          !this.currentAppearance?.autoPreviewOnBlur
        ) {
          return;
        }
        const activeEl = this.containerEl.ownerDocument.activeElement;
        if (
          activeEl === this.textarea ||
          (activeEl &&
            (this.footerEl?.contains(activeEl) ||
              activeEl.closest(".sticky-popout-toolbar") ||
              activeEl.closest(".modal-container")))
        ) {
          return;
        }
        void this.setPreviewMode(true, true);
      }, 140);
    };

    this.viewKeydownListener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "e") {
        event.preventDefault();
        void this.togglePreviewMode();
      }
    };

    this.textarea.addEventListener("input", this.inputListener);
    this.textarea.addEventListener("keydown", this.keydownListener);
    this.textarea.addEventListener("blur", this.blurListener);
    root.addEventListener("keydown", this.viewKeydownListener);

    await this.setPreviewMode(Boolean(appearance.previewMode), false);
  }

  private updateProgressBadge(bodyText: string): void {
    if (!this.progressBadgeEl) return;
    const summary = summarizeMarkdownTasks(bodyText);
    if (summary.total > 0) {
      this.progressBadgeEl.setText(`${summary.completed}/${summary.total}`);
      this.progressBadgeEl.setAttribute(
        "title",
        `已完成 ${summary.completed} / 共 ${summary.total} 项待办`
      );
    } else {
      this.progressBadgeEl.setText("");
      this.progressBadgeEl.removeAttribute("title");
    }
  }

  private async submitQuickAddTask(): Promise<void> {
    if (!this.quickAddInputEl || !this.textarea) return;
    const text = this.quickAddInputEl.value.trim();
    if (!text) return;

    // 先撤销尚未触发的旧草稿定时器并统一串行进 saveQueue，杜绝 450ms 内旧草稿回滚覆写
    this.cancelPendingSaveTimer();
    this.pendingBody = null;
    const result = appendMarkdownTask(this.textarea.value, text);
    if (!result.changed) return;

    this.quickAddInputEl.value = "";
    this.textarea.value = result.body;
    this.updateProgressBadge(result.body);
    await this.enqueueSaveBody(result.body);
    if (this.isPreviewMode) {
      await this.renderPreview();
    }
    this.setStatus("已添加", true);
    this.quickAddInputEl.focus();
  }

  private async togglePreviewMode(): Promise<void> {
    const next = !this.isPreviewMode;
    await this.setPreviewMode(next, true);
    if (!next) {
      this.textarea?.focus();
    }
  }

  private async setPreviewMode(
    nextPreview: boolean,
    persistPreference = false
  ): Promise<void> {
    this.isPreviewMode = nextPreview;
    this.rootEl?.classList.toggle("is-preview-mode", nextPreview);
    if (this.previewButton) {
      this.previewButton.innerHTML = nextPreview
        ? STICKY_TOOLBAR_ICONS.edit
        : STICKY_TOOLBAR_ICONS.preview;
      const tip = nextPreview
        ? "进入编辑模式（Ctrl+E）"
        : "返回待办预览模式（Ctrl+E）";
      this.previewButton.setAttribute("title", tip);
      this.previewButton.setAttribute("aria-label", tip);
    }

    if (persistPreference) {
      const file = this.getFile();
      if (file) {
        void this.plugin.persistNotePreviewMode(file, nextPreview);
      }
    }

    if (nextPreview) {
      await this.flushPendingSave();
      await this.saveQueue;
      await this.renderPreview();
    }
  }

  private async renderPreview(): Promise<void> {
    const file = this.getFile();
    if (!file || !this.previewEl || !this.textarea) {
      return;
    }

    const scratch = document.createElement("div");
    await MarkdownRenderer.render(
      this.plugin.app,
      this.textarea.value,
      scratch,
      file.path,
      this.plugin
    );
    this.previewEl.innerHTML = sanitizeRenderedMarkdownHtml(scratch.innerHTML);

    // 先按原始文档顺序标记全部复选框索引，确保移动进折叠抽屉后仍精确对应原行
    const checkboxes = this.previewEl.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach((el, idx) => {
      const box = el as HTMLInputElement;
      if (!box.hasAttribute("data-sticky-task-index")) {
        box.setAttribute("data-sticky-task-index", String(idx));
      }
      box.disabled = false;
      const li = box.closest("li");
      if (li) {
        li.classList.add("task-list-item");
        li.classList.toggle("is-checked", box.checked);
      }
    });

    // 若当前策略为 collapse，将顶层已完成待办收纳进底部可展开抽屉
    if (this.currentAppearance?.completedTaskMode === "collapse") {
      const completedItems: HTMLLIElement[] = [];
      this.previewEl
        .querySelectorAll("li.task-list-item.is-checked")
        .forEach((node) => {
          if (
            node instanceof HTMLLIElement &&
            !node.parentElement?.closest("li.task-list-item.is-checked") &&
            node.querySelector("li.task-list-item:not(.is-checked)") === null
          ) {
            completedItems.push(node);
          }
        });

      if (completedItems.length > 0) {
        const drawer = document.createElement("div");
        drawer.className = `sticky-completed-drawer${
          this.isCompletedDrawerOpen ? " is-open" : ""
        }`;

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "sticky-completed-drawer-toggle";
        toggleBtn.textContent = `已完成 ${completedItems.length} 项`;
        toggleBtn.addEventListener("click", (evt) => {
          evt.preventDefault();
          evt.stopPropagation();
          this.isCompletedDrawerOpen = !this.isCompletedDrawerOpen;
          drawer.classList.toggle("is-open", this.isCompletedDrawerOpen);
        });

        const list = document.createElement("ul");
        list.className = "contains-task-list sticky-completed-drawer-list";
        for (const item of completedItems) {
          const parentList = item.parentElement;
          list.appendChild(item);
          if (
            parentList &&
            (parentList.tagName === "UL" || parentList.tagName === "OL") &&
            parentList.children.length === 0
          ) {
            parentList.remove();
          }
        }

        drawer.appendChild(toggleBtn);
        drawer.appendChild(list);
        this.previewEl.appendChild(drawer);
      }
    }
  }

  private async handlePreviewCheckboxChange(event: Event): Promise<void> {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== "checkbox") {
      return;
    }
    const rawIdx = target.getAttribute("data-sticky-task-index");
    const taskIndex = rawIdx !== null ? Number.parseInt(rawIdx, 10) : -1;
    if (!Number.isInteger(taskIndex) || taskIndex < 0 || !this.textarea) {
      return;
    }

    // 先取消尚未触发的旧草稿定时器并串行进入 saveQueue，防止 450ms 定时器用旧正文覆盖勾选结果
    this.cancelPendingSaveTimer();
    this.pendingBody = null;

    const result = toggleMarkdownTaskAtIndex(
      this.textarea.value,
      taskIndex,
      target.checked
    );
    if (!result.changed) {
      return;
    }

    let nextBody = result.body;
    if (
      result.checked &&
      this.currentAppearance?.completedTaskMode === "sink"
    ) {
      const sunk = sinkCompletedMarkdownTasks(nextBody);
      if (sunk.changed) {
        nextBody = sunk.body;
      }
    }

    this.textarea.value = nextBody;
    this.updateProgressBadge(nextBody);
    await this.enqueueSaveBody(nextBody);
    await this.renderPreview();
  }

  private applyAppearance(appearance: StickyNoteAppearance): void {
    this.currentAppearance = appearance;
    if (this.isClosed || this.isSwitchingToTransparent || !this.rootEl) {
      return;
    }

    this.rootEl.style.setProperty(
      "--sticky-popout-background",
      appearance.background
    );
    this.rootEl.style.setProperty(
      "--sticky-popout-text-color",
      appearance.textColor
    );
    this.rootEl.style.setProperty(
      "--sticky-popout-caret-color",
      appearance.caretColor
    );
    this.rootEl.style.setProperty(
      "--sticky-font-size",
      `${appearance.fontSize}px`
    );
    this.rootEl.style.setProperty(
      "--sticky-line-height",
      String(appearance.lineHeight)
    );
    this.rootEl.classList.toggle(
      "is-low-opacity",
      appearance.backgroundOpacity < 45
    );

    if (
      !applyNativeWindowOpacity(appearance.windowOpacity, this.ownerWindow) &&
      !this.nativeOpacityWarningShown
    ) {
      this.nativeOpacityWarningShown = true;
      new Notice("当前环境不支持调整独立窗口整体透明度。");
    }
  }

  private async switchToTransparentWindow(file: TFile): Promise<void> {
    if (this.isClosed || this.isSwitchingToTransparent) {
      return;
    }

    try {
      await this.flushPendingSave();
      await this.saveQueue;
      if (this.isClosed) return;

      this.clearTimers();
      this.removeListeners();
      this.isSwitchingToTransparent = true;
      this.didPrepareTransparentSwitchCleanup = true;
      const didOpen = await this.plugin.openTransparentStickyWindow(file, {
        showNotice: false
      });

      if (!didOpen) {
        this.isSwitchingToTransparent = false;
        this.didPrepareTransparentSwitchCleanup = false;
        await this.render();
        new Notice("透明便签窗口不可用。");
        return;
      }

      await this.plugin.focusTransparentStickyWindow(file);
      this.closeSourcePopoutAfterTransparentSwitch(file);
    } catch (error) {
      this.isSwitchingToTransparent = false;
      this.didPrepareTransparentSwitchCleanup = false;
      await this.render();
      console.error("Failed to switch Pop-out sticky note to transparent", error);
    }
  }

  private closeSourcePopoutAfterTransparentSwitch(file: TFile): void {
    const leaf = this.leaf;
    const sourceDomWindow = this.getSourcePopoutDomWindow();
    const refocus = () => {
      void this.plugin.focusTransparentStickyWindow(file);
    };

    setTimeout(() => {
      void (async () => {
        const closeResult = await this.closeSourcePopoutWindow(sourceDomWindow);
        if (!closeResult.closed) {
          try {
            await leaf.detach();
          } catch {
            // Ignore detach error
          }
        }
        setTimeout(refocus, 50);
        setTimeout(refocus, 150);
      })();
    }, 50);
  }

  private getSourcePopoutDomWindow(): Window | null {
    const candidates = [
      this.ownerWindow,
      this.containerEl?.ownerDocument?.defaultView ?? null
    ];
    for (const candidate of candidates) {
      if (
        candidate &&
        !candidate.closed &&
        candidate !== window &&
        candidate.document !== window.document &&
        typeof candidate.close === "function" &&
        candidate.document.querySelector(".sticky-popout-root") !== null
      ) {
        return candidate;
      }
    }
    return null;
  }

  private async closeSourcePopoutWindow(
    sourceDomWindow: Window | null
  ): Promise<{ closed: boolean; error?: string }> {
    if (!sourceDomWindow) {
      return { closed: false, error: "未找到源独立便签窗口。" };
    }
    try {
      const electron = getElectronModule(sourceDomWindow);
      const browserWindow = electron?.remote?.getCurrentWindow?.() ?? null;
      if (
        isBrowserWindowAlive(browserWindow) &&
        (await browserWindowIsSourceStickyPopout(browserWindow))
      ) {
        return closeBrowserWindowWithFallback(browserWindow);
      }
      sourceDomWindow.close();
      const closed = await waitForDomWindowClosed(sourceDomWindow, 600);
      return { closed };
    } catch (error) {
      return { closed: false, error: formatUnknownError(error) };
    }
  }

  private getFile(): TFile | null {
    const abstractFile = this.plugin.app.vault.getAbstractFileByPath(
      this.filePath
    );
    return abstractFile instanceof TFile ? abstractFile : null;
  }

  private cancelPendingSaveTimer(): void {
    if (this.saveTimer !== null && this.ownerWindow) {
      this.ownerWindow.clearTimeout(this.saveTimer);
    }
    this.saveTimer = null;
  }

  private enqueueSaveBody(body: string): Promise<void> {
    this.cancelPendingSaveTimer();
    this.pendingBody = null;
    const savePromise = this.saveQueue.then(() => this.saveBody(body));
    this.saveQueue = savePromise.catch(() => undefined);
    return savePromise;
  }

  private scheduleSave(body: string): void {
    if (this.isClosed || this.isSwitchingToTransparent || !this.ownerWindow) {
      return;
    }
    this.pendingBody = body;
    this.cancelPendingSaveTimer();
    this.saveTimer = this.ownerWindow.setTimeout(() => {
      this.saveTimer = null;
      void this.flushPendingSave();
    }, SAVE_DELAY_MS);
  }

  private async flushPendingSave(): Promise<void> {
    this.cancelPendingSaveTimer();
    const bodyToSave = this.pendingBody;
    if (bodyToSave === null) {
      await this.saveQueue;
      return;
    }
    this.pendingBody = null;
    const savePromise = this.saveQueue.then(() => this.saveBody(bodyToSave));
    this.saveQueue = savePromise.catch(() => undefined);
    await savePromise;
  }

  private async saveBody(body: string): Promise<void> {
    const file = this.getFile();
    if (!file) {
      this.setStatus("文件已缺失");
      return;
    }

    try {
      await this.plugin.app.vault.process(file, (diskRaw) => {
        const parts = splitFrontmatter(diskRaw);
        const eol = diskRaw.includes("\r\n")
          ? "\r\n"
          : diskRaw.includes("\n")
            ? "\n"
            : this.preferredEol;
        const normalizedBody =
          eol === "\r\n"
            ? body.replace(/\r\n|\r|\n/g, "\r\n")
            : body.replace(/\r\n|\r/g, "\n");
        const bodyToSave = restoreStickyControlsBlocks(
          normalizedBody,
          this.hiddenStickyControlsBlocks
        );
        // 严禁对 body 二次调用 splitFrontmatter（防止截断正文顶部 --- 分割线），
        // 且原样保留磁盘 Frontmatter（杜绝 chinese-compact 无盘面 Frontmatter 时强行重置为默认黄色/浮窗）
        const fullContent = `${parts.frontmatter}${bodyToSave}`;
        this.plugin.recordSelfWrite(file, fullContent);
        return fullContent;
      });
      this.lastSyncedBody = body.replace(/\r\n|\r/g, "\n");
      this.setStatus("已保存", true);
    } catch (error) {
      console.error("Failed to save sticky note", error);
      this.setStatus("保存失败");
    }
  }

  private setStatus(text: string, clearLater = false): void {
    if (this.isClosed || this.isSwitchingToTransparent || !this.statusEl) {
      return;
    }
    this.statusEl.setText(text);
    this.statusEl.classList.add("is-active");
    if (!clearLater || !this.ownerWindow) {
      return;
    }
    if (this.statusTimer !== null) {
      this.ownerWindow.clearTimeout(this.statusTimer);
    }
    this.statusTimer = this.ownerWindow.setTimeout(() => {
      this.statusTimer = null;
      this.statusEl?.setText("已保存");
      this.statusEl?.classList.remove("is-active");
    }, 1600);
  }

  private removeListeners(): void {
    if (this.textarea && this.inputListener) {
      this.textarea.removeEventListener("input", this.inputListener);
    }
    if (this.textarea && this.keydownListener) {
      this.textarea.removeEventListener("keydown", this.keydownListener);
    }
    if (this.textarea && this.blurListener) {
      this.textarea.removeEventListener("blur", this.blurListener);
    }
    if (this.rootEl && this.viewKeydownListener) {
      this.rootEl.removeEventListener("keydown", this.viewKeydownListener);
    }
    this.textarea = null;
    this.inputListener = null;
    this.keydownListener = null;
    this.blurListener = null;
    this.viewKeydownListener = null;
  }

  private clearTimers(): void {
    if (!this.ownerWindow) {
      this.saveTimer = null;
      this.statusTimer = null;
      return;
    }
    if (this.saveTimer !== null) {
      this.ownerWindow.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.statusTimer !== null) {
      this.ownerWindow.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
  }
}
