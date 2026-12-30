import { Modal, Notice, type TFile } from "obsidian";
import {
  DEFAULT_AUTO_PREVIEW_ON_BLUR,
  DEFAULT_BACKGROUND_OPACITY,
  DEFAULT_COLLAPSED,
  DEFAULT_COLOR_HEX,
  DEFAULT_COMPLETED_TASK_MODE,
  DEFAULT_FONT_SIZE,
  DEFAULT_HEIGHT,
  DEFAULT_LINE_HEIGHT,
  DEFAULT_PIN_MODE,
  DEFAULT_PREVIEW_MODE,
  DEFAULT_TEXT_TONE,
  DEFAULT_USE_TRANSPARENT_WINDOW,
  DEFAULT_WINDOW_OPACITY,
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_OPACITY,
  STICKY_APPEARANCE_PRESET_COLORS,
  type CompletedTaskMode,
  type PinMode,
  type StickyNoteAppearance
} from "./types";
import { STICKY_TOOLBAR_ICONS } from "./icons";
import {
  buildStickyNoteAppearance,
  buildStickyNoteBackground,
  buildStickyNoteTextColorFromTone,
  buildTextReadabilityShadowFromTone,
  describeTextTone,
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
  splitFrontmatter
} from "./frontmatter";
import type StickyPopoutNotesPlugin from "./plugin";

export interface AppearanceApplyMeta {
  persisted: boolean;
  windowModeChanged: boolean;
}

interface AppearanceSnapshot {
  color: string;
  backgroundOpacity: number;
  textTone: number;
  fontSize: number;
  lineHeight: number;
  completedTaskMode: CompletedTaskMode;
  autoPreviewOnBlur: boolean;
  pinMode: PinMode;
  useTransparentWindow: boolean;
  windowOpacity: number;
  previewMode: boolean;
  collapsed: boolean;
  expandedHeight: number;
}

const APPEARANCE_AUTOSAVE_DELAY_MS = 250;

export class StickyNoteAppearanceModal extends Modal {
  private selectedColor = DEFAULT_COLOR_HEX;
  private selectedOpacity = DEFAULT_BACKGROUND_OPACITY;
  private selectedTextTone = DEFAULT_TEXT_TONE;
  private selectedFontSize = DEFAULT_FONT_SIZE;
  private selectedLineHeight = DEFAULT_LINE_HEIGHT;
  private selectedCompletedTaskMode: CompletedTaskMode =
    DEFAULT_COMPLETED_TASK_MODE;
  private selectedAutoPreviewOnBlur = DEFAULT_AUTO_PREVIEW_ON_BLUR;
  private selectedUseTransparentWindow = DEFAULT_USE_TRANSPARENT_WINDOW;
  private selectedWindowOpacity = DEFAULT_WINDOW_OPACITY;
  private selectedPinMode: PinMode = DEFAULT_PIN_MODE;
  private preservedPreviewMode = DEFAULT_PREVIEW_MODE;
  private preservedCollapsed = DEFAULT_COLLAPSED;
  private preservedExpandedHeight = DEFAULT_HEIGHT;

  private initialSnapshot: AppearanceSnapshot | null = null;
  private lastPersistedUseTransparent: boolean | null = null;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveQueue: Promise<void> = Promise.resolve();
  private hasPendingPersist = false;
  private isLoaded = false;

  private colorInput: HTMLInputElement | null = null;
  private opacityInput: HTMLInputElement | null = null;
  private opacityValueEl: HTMLElement | null = null;
  private textToneInput: HTMLInputElement | null = null;
  private textToneValueEl: HTMLElement | null = null;
  private fontSizeInput: HTMLInputElement | null = null;
  private fontSizeValueEl: HTMLElement | null = null;
  private lineHeightInput: HTMLInputElement | null = null;
  private lineHeightValueEl: HTMLElement | null = null;
  private completedTaskModeSelect: HTMLSelectElement | null = null;
  private autoPreviewOnBlurInput: HTMLInputElement | null = null;
  private autoPreviewOnBlurValueEl: HTMLElement | null = null;
  private pinModeSelect: HTMLSelectElement | null = null;
  private useTransparentWindowInput: HTMLInputElement | null = null;
  private useTransparentWindowValueEl: HTMLElement | null = null;
  private windowOpacityInput: HTMLInputElement | null = null;
  private windowOpacityValueEl: HTMLElement | null = null;
  private previewEl: HTMLElement | null = null;
  private previewModeEl: HTMLElement | null = null;
  private saveStatusEl: HTMLElement | null = null;
  private undoButtonEl: HTMLButtonElement | null = null;
  private swatchButtons: HTMLButtonElement[] = [];

  constructor(
    private readonly plugin: StickyPopoutNotesPlugin,
    private readonly file: TFile,
    private readonly onApply?: (
      appearance: StickyNoteAppearance,
      meta?: AppearanceApplyMeta
    ) => void
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    this.titleEl.setText("便签外观与排版设置");
    this.contentEl.empty();
    this.contentEl.addClass("sticky-appearance-modal");
    this.swatchButtons = [];
    this.isLoaded = false;

    const palette = this.contentEl.createDiv({ cls: "sticky-appearance-palette" });
    this.previewEl = palette.createDiv({ cls: "sticky-appearance-preview" });
    const previewHeader = this.previewEl.createDiv({
      cls: "sticky-appearance-preview-header"
    });
    previewHeader.createSpan({
      cls: "sticky-appearance-preview-title",
      text: this.file.basename
    });
    this.previewModeEl = previewHeader.createSpan({
      cls: "sticky-appearance-preview-mode",
      text: "透明便签窗"
    });

    const previewBody = this.previewEl.createDiv({
      cls: "sticky-appearance-preview-body"
    });
    previewBody.createDiv({
      cls: "sticky-appearance-preview-task is-done",
      text: "✓ 已完成事项自动弱化显示"
    });
    previewBody.createDiv({
      cls: "sticky-appearance-preview-task",
      text: "☐ 拖动任意滑块立即实时生效"
    });

    const pickerWrap = palette.createDiv({
      cls: "sticky-appearance-picker-wrap"
    });
    this.colorInput = pickerWrap.createEl("input", {
      cls: "sticky-appearance-color-input",
      attr: {
        type: "color",
        value: this.selectedColor,
        title: "自定义取色"
      }
    });
    this.colorInput.addEventListener("input", () => {
      this.setSelectedColor(this.colorInput?.value ?? DEFAULT_COLOR_HEX, true);
    });
    pickerWrap.createSpan({
      cls: "sticky-appearance-picker-hint",
      text: "自选色"
    });

    const swatchGrid = palette.createDiv({ cls: "sticky-appearance-swatch-grid" });
    for (const color of STICKY_APPEARANCE_PRESET_COLORS) {
      const button = swatchGrid.createEl("button", {
        cls: "sticky-appearance-swatch",
        attr: { "aria-label": color, title: color, type: "button" }
      });
      button.dataset.color = color;
      button.style.backgroundColor = color;
      button.addEventListener("click", () => this.setSelectedColor(color, true));
      this.swatchButtons.push(button);
    }

    // 内容背景透明度
    const opacitySection = this.contentEl.createDiv({
      cls: "sticky-appearance-opacity"
    });
    const opacityLabel = opacitySection.createEl("label");
    opacityLabel.createSpan({ text: "卡片背景不透明度" });
    this.opacityValueEl = opacityLabel.createEl("span", {
      text: `${this.selectedOpacity}%`
    });
    this.opacityInput = opacitySection.createEl("input", {
      attr: {
        max: "100",
        min: "0",
        step: "1",
        type: "range",
        value: String(this.selectedOpacity)
      }
    });
    this.opacityInput.addEventListener("input", () => {
      this.setSelectedOpacity(
        this.opacityInput?.value ?? DEFAULT_BACKGROUND_OPACITY,
        true
      );
    });

    // 字体色调
    const textToneSection = this.contentEl.createDiv({
      cls: "sticky-appearance-opacity sticky-appearance-text-tone"
    });
    const textToneLabel = textToneSection.createEl("label");
    textToneLabel.createSpan({ text: "文字色调与对比度" });
    this.textToneValueEl = textToneLabel.createEl("span", {
      text: describeTextTone(this.selectedTextTone)
    });
    this.textToneInput = textToneSection.createEl("input", {
      attr: {
        max: "100",
        min: "-100",
        step: "1",
        type: "range",
        value: String(this.selectedTextTone)
      }
    });
    const toneLabels = textToneSection.createDiv({
      cls: "sticky-appearance-tone-labels"
    });
    toneLabels.createSpan({ text: "纯白" });
    toneLabels.createSpan({ text: "透明" });
    toneLabels.createSpan({ text: "纯黑" });
    this.textToneInput.addEventListener("input", () => {
      this.setSelectedTextTone(
        this.textToneInput?.value ?? DEFAULT_TEXT_TONE,
        true
      );
    });

    // 字号 & 行距双列布局
    const typoRow = this.contentEl.createDiv({
      cls: "sticky-appearance-two-col"
    });

    const fontSizeSection = typoRow.createDiv({
      cls: "sticky-appearance-opacity"
    });
    const fontSizeLabel = fontSizeSection.createEl("label");
    fontSizeLabel.createSpan({ text: "正文字号" });
    this.fontSizeValueEl = fontSizeLabel.createEl("span", {
      text: `${this.selectedFontSize} 像素`
    });
    this.fontSizeInput = fontSizeSection.createEl("input", {
      attr: {
        max: String(MAX_FONT_SIZE),
        min: String(MIN_FONT_SIZE),
        step: "1",
        type: "range",
        value: String(this.selectedFontSize)
      }
    });
    this.fontSizeInput.addEventListener("input", () => {
      this.setSelectedFontSize(
        this.fontSizeInput?.value ?? DEFAULT_FONT_SIZE,
        true
      );
    });

    const lineHeightSection = typoRow.createDiv({
      cls: "sticky-appearance-opacity"
    });
    const lineHeightLabel = lineHeightSection.createEl("label");
    lineHeightLabel.createSpan({ text: "正文行距" });
    this.lineHeightValueEl = lineHeightLabel.createEl("span", {
      text: `${this.selectedLineHeight} 倍`
    });
    this.lineHeightInput = lineHeightSection.createEl("input", {
      attr: {
        max: String(MAX_LINE_HEIGHT),
        min: String(MIN_LINE_HEIGHT),
        step: "0.05",
        type: "range",
        value: String(this.selectedLineHeight)
      }
    });
    this.lineHeightInput.addEventListener("input", () => {
      this.setSelectedLineHeight(
        this.lineHeightInput?.value ?? DEFAULT_LINE_HEIGHT,
        true
      );
    });

    // 已完成待办处理策略 & 窗口层级双列
    const selectRow = this.contentEl.createDiv({
      cls: "sticky-appearance-two-col"
    });

    const completedSection = selectRow.createDiv({
      cls: "sticky-appearance-opacity"
    });
    completedSection.createEl("label", { text: "已完成待办处理" });
    this.completedTaskModeSelect = completedSection.createEl("select");
    this.completedTaskModeSelect.createEl("option", {
      value: "keep",
      text: "保持原位（删除线）"
    });
    this.completedTaskModeSelect.createEl("option", {
      value: "sink",
      text: "勾选后自动沉底"
    });
    this.completedTaskModeSelect.createEl("option", {
      value: "collapse",
      text: "折叠收纳到底部"
    });
    this.completedTaskModeSelect.value = this.selectedCompletedTaskMode;
    this.completedTaskModeSelect.addEventListener("change", () => {
      this.setSelectedCompletedTaskMode(
        this.completedTaskModeSelect?.value,
        true
      );
    });

    const pinSection = selectRow.createDiv({
      cls: "sticky-appearance-opacity"
    });
    pinSection.createEl("label", { text: "便签窗口层级" });
    this.pinModeSelect = pinSection.createEl("select");
    this.pinModeSelect.createEl("option", {
      value: "floating",
      text: "普通浮窗"
    });
    this.pinModeSelect.createEl("option", {
      value: "top",
      text: "始终置顶"
    });
    if (this.plugin.zOrderBridge.isSupported()) {
      this.pinModeSelect.createEl("option", {
        value: "desktop",
        text: "贴桌面壁纸层（防显示桌面隐藏）"
      });
    }
    this.pinModeSelect.value = this.selectedPinMode;
    this.pinModeSelect.addEventListener("change", () => {
      this.setSelectedPinMode(this.pinModeSelect?.value, true);
    });

    // 开关项：失焦自动回预览 + 使用透明窗口
    const switchesSection = this.contentEl.createDiv({
      cls: "sticky-appearance-transparent-window"
    });

    const autoPreviewLabel = switchesSection.createEl("label", {
      cls: "sticky-appearance-switch-label"
    });
    this.autoPreviewOnBlurInput = autoPreviewLabel.createEl("input", {
      attr: { type: "checkbox" }
    });
    autoPreviewLabel.createSpan({ text: "编辑失焦自动切回预览态" });
    this.autoPreviewOnBlurValueEl = autoPreviewLabel.createEl("span", {
      cls: "sticky-appearance-switch-value",
      text: this.selectedAutoPreviewOnBlur ? "开启" : "关闭"
    });
    this.autoPreviewOnBlurInput.addEventListener("change", () => {
      this.setSelectedAutoPreviewOnBlur(
        this.autoPreviewOnBlurInput?.checked,
        true
      );
    });

    const transparentWindowLabel = switchesSection.createEl("label", {
      cls: "sticky-appearance-switch-label"
    });
    this.useTransparentWindowInput = transparentWindowLabel.createEl("input", {
      attr: { type: "checkbox" }
    });
    transparentWindowLabel.createSpan({ text: "使用无边框透明便签窗" });
    this.useTransparentWindowValueEl = transparentWindowLabel.createEl("span", {
      cls: "sticky-appearance-switch-value",
      text: this.selectedUseTransparentWindow ? "开启" : "关闭"
    });
    this.useTransparentWindowInput.addEventListener("change", () => {
      this.setSelectedUseTransparentWindow(
        this.useTransparentWindowInput?.checked,
        true
      );
    });

    // 常规独立窗口整体不透明度
    const windowOpacitySection = this.contentEl.createDiv({
      cls: "sticky-appearance-opacity sticky-appearance-window-opacity"
    });
    const windowOpacityLabel = windowOpacitySection.createEl("label");
    windowOpacityLabel.createSpan({ text: "常规独立窗口整体不透明度" });
    this.windowOpacityValueEl = windowOpacityLabel.createEl("span", {
      text: `${this.selectedWindowOpacity}%`
    });
    this.windowOpacityInput = windowOpacitySection.createEl("input", {
      attr: {
        max: "100",
        min: String(MIN_WINDOW_OPACITY),
        step: "1",
        type: "range",
        value: String(this.selectedWindowOpacity)
      }
    });
    this.windowOpacityInput.addEventListener("input", () => {
      this.setSelectedWindowOpacity(
        this.windowOpacityInput?.value ?? DEFAULT_WINDOW_OPACITY,
        true
      );
    });

    // 底部状态提示 + 撤销 / 恢复默认 / 完成
    const footer = this.contentEl.createDiv({
      cls: "sticky-appearance-actions"
    });
    this.saveStatusEl = footer.createSpan({
      cls: "sticky-appearance-save-status",
      text: "实时预览 · 自动保存"
    });

    const btnGroup = footer.createDiv({
      cls: "sticky-appearance-actions-group"
    });

    this.undoButtonEl = btnGroup.createEl("button", {
      cls: "sticky-appearance-icon-btn",
      attr: {
        type: "button",
        title: "回滚到打开外观设置前的状态"
      }
    });
    this.undoButtonEl.innerHTML = `${STICKY_TOOLBAR_ICONS.undo}<span>撤销本次修改</span>`;
    this.undoButtonEl.disabled = true;
    this.undoButtonEl.addEventListener("click", () => {
      void this.undoSessionChanges();
    });

    const resetButton = btnGroup.createEl("button", {
      cls: "sticky-appearance-icon-btn",
      attr: {
        type: "button",
        title: "恢复插件默认配色与排版"
      }
    });
    resetButton.innerHTML = `${STICKY_TOOLBAR_ICONS.reset}<span>恢复默认</span>`;
    resetButton.addEventListener("click", () => {
      void this.resetToDefaults();
    });

    const doneButton = btnGroup.createEl("button", {
      cls: "mod-cta",
      text: "完成",
      attr: { type: "button" }
    });
    doneButton.addEventListener("click", () => {
      this.close();
    });

    this.updatePreview();
    void this.loadAppearance();
  }

  onClose(): void {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    if (this.hasPendingPersist) {
      void this.enqueuePersist();
    }
    this.contentEl.empty();
    this.swatchButtons = [];
  }

  private captureSnapshot(): AppearanceSnapshot {
    return {
      color: this.selectedColor,
      backgroundOpacity: this.selectedOpacity,
      textTone: this.selectedTextTone,
      fontSize: this.selectedFontSize,
      lineHeight: this.selectedLineHeight,
      completedTaskMode: this.selectedCompletedTaskMode,
      autoPreviewOnBlur: this.selectedAutoPreviewOnBlur,
      pinMode: this.selectedPinMode,
      useTransparentWindow: this.selectedUseTransparentWindow,
      windowOpacity: this.selectedWindowOpacity,
      previewMode: this.preservedPreviewMode,
      collapsed: this.preservedCollapsed,
      expandedHeight: this.preservedExpandedHeight
    };
  }

  private hasDiffFromInitial(): boolean {
    const snap = this.initialSnapshot;
    if (!snap) return false;
    return (
      snap.color !== this.selectedColor ||
      snap.backgroundOpacity !== this.selectedOpacity ||
      snap.textTone !== this.selectedTextTone ||
      snap.fontSize !== this.selectedFontSize ||
      snap.lineHeight !== this.selectedLineHeight ||
      snap.completedTaskMode !== this.selectedCompletedTaskMode ||
      snap.autoPreviewOnBlur !== this.selectedAutoPreviewOnBlur ||
      snap.pinMode !== this.selectedPinMode ||
      snap.useTransparentWindow !== this.selectedUseTransparentWindow ||
      snap.windowOpacity !== this.selectedWindowOpacity
    );
  }

  private applySnapshotToControls(snapshot: AppearanceSnapshot): void {
    this.preservedPreviewMode = snapshot.previewMode;
    this.preservedCollapsed = snapshot.collapsed;
    this.preservedExpandedHeight = snapshot.expandedHeight;
    this.setSelectedColor(snapshot.color, false);
    this.setSelectedOpacity(snapshot.backgroundOpacity, false);
    this.setSelectedTextTone(snapshot.textTone, false);
    this.setSelectedFontSize(snapshot.fontSize, false);
    this.setSelectedLineHeight(snapshot.lineHeight, false);
    this.setSelectedCompletedTaskMode(snapshot.completedTaskMode, false);
    this.setSelectedAutoPreviewOnBlur(snapshot.autoPreviewOnBlur, false);
    this.setSelectedPinMode(snapshot.pinMode, false);
    this.setSelectedUseTransparentWindow(snapshot.useTransparentWindow, false);
    this.setSelectedWindowOpacity(snapshot.windowOpacity, false);
    this.updatePreview();
    this.updateUndoButtonState();
  }

  private async loadAppearance(): Promise<void> {
    try {
      const raw = await this.plugin.app.vault.read(this.file);
      const appearance = this.plugin.getNoteAppearance(
        this.file,
        splitFrontmatter(raw).frontmatter
      );
      const snapshot: AppearanceSnapshot = {
        color: appearance.color,
        backgroundOpacity: appearance.backgroundOpacity,
        textTone: appearance.textTone,
        fontSize: appearance.fontSize,
        lineHeight: appearance.lineHeight,
        completedTaskMode: appearance.completedTaskMode,
        autoPreviewOnBlur: appearance.autoPreviewOnBlur,
        pinMode: appearance.pinMode,
        useTransparentWindow: appearance.useTransparentWindow,
        windowOpacity: appearance.windowOpacity,
        previewMode: appearance.previewMode,
        collapsed: appearance.collapsed,
        expandedHeight: Math.max(
          MIN_WINDOW_HEIGHT,
          appearance.expandedHeight || DEFAULT_HEIGHT
        )
      };
      this.initialSnapshot = { ...snapshot };
      this.lastPersistedUseTransparent = snapshot.useTransparentWindow;
      this.applySnapshotToControls(snapshot);
      this.isLoaded = true;
    } catch (error) {
      console.error("Failed to read sticky note appearance", error);
      this.isLoaded = true;
    }
  }

  private buildCurrentAppearance(): StickyNoteAppearance {
    return buildStickyNoteAppearance(
      this.selectedColor,
      this.selectedOpacity,
      this.selectedTextTone,
      this.selectedWindowOpacity,
      this.selectedUseTransparentWindow,
      this.selectedPinMode,
      this.preservedPreviewMode,
      {
        fontSize: this.selectedFontSize,
        lineHeight: this.selectedLineHeight,
        completedTaskMode: this.selectedCompletedTaskMode,
        autoPreviewOnBlur: this.selectedAutoPreviewOnBlur,
        collapsed: this.preservedCollapsed,
        expandedHeight: this.preservedExpandedHeight
      }
    );
  }

  private notifyLiveAndScheduleSave(): void {
    this.updatePreview();
    this.updateUndoButtonState();
    if (!this.isLoaded) {
      return;
    }

    const liveAppearance = this.buildCurrentAppearance();
    this.onApply?.(liveAppearance, {
      persisted: false,
      windowModeChanged: false
    });

    this.hasPendingPersist = true;
    this.setSaveStatus("自动保存中...");
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
    }
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = null;
      void this.enqueuePersist();
    }, APPEARANCE_AUTOSAVE_DELAY_MS);
  }

  private async enqueuePersist(): Promise<void> {
    if (!this.hasPendingPersist) {
      return;
    }
    this.hasPendingPersist = false;
    const task = this.saveQueue.then(() => this.persistAppearanceNow());
    this.saveQueue = task.catch(() => undefined);
    await task;
  }

  private async persistAppearanceNow(): Promise<void> {
    const snapshot = this.captureSnapshot();
    const appearance = this.buildCurrentAppearance();
    const windowModeChanged =
      this.lastPersistedUseTransparent !== null &&
      this.lastPersistedUseTransparent !== snapshot.useTransparentWindow;

    try {
      await this.plugin.persistNoteAppearanceFromModal(this.file, appearance);
      this.lastPersistedUseTransparent = snapshot.useTransparentWindow;
      this.setSaveStatus("已自动保存");
      this.onApply?.(appearance, {
        persisted: true,
        windowModeChanged
      });
    } catch (error) {
      console.error("Failed to auto-save sticky note appearance", error);
      this.setSaveStatus("保存失败");
      new Notice("更新便签外观失败。");
    }
  }

  private async undoSessionChanges(): Promise<void> {
    if (!this.initialSnapshot) {
      return;
    }
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    this.applySnapshotToControls(this.initialSnapshot);
    this.hasPendingPersist = true;
    this.setSaveStatus("正在撤销...");
    await this.enqueuePersist();
    this.setSaveStatus("已撤销本次修改");
  }

  private async resetToDefaults(): Promise<void> {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    const defaults = this.plugin.getAppearanceDefaults();
    const resetSnapshot: AppearanceSnapshot = {
      color: DEFAULT_COLOR_HEX,
      backgroundOpacity: DEFAULT_BACKGROUND_OPACITY,
      textTone: DEFAULT_TEXT_TONE,
      fontSize: defaults.fontSize,
      lineHeight: defaults.lineHeight,
      completedTaskMode: defaults.completedTaskMode,
      autoPreviewOnBlur: defaults.autoPreviewOnBlur,
      pinMode: defaults.pinMode,
      useTransparentWindow: defaults.useTransparentWindow,
      windowOpacity: DEFAULT_WINDOW_OPACITY,
      previewMode: this.preservedPreviewMode,
      collapsed: this.preservedCollapsed,
      expandedHeight: this.preservedExpandedHeight
    };
    this.applySnapshotToControls(resetSnapshot);
    this.hasPendingPersist = true;
    this.setSaveStatus("正在恢复默认...");
    await this.enqueuePersist();
    this.setSaveStatus("已恢复默认外观");
  }

  private updateUndoButtonState(): void {
    if (this.undoButtonEl) {
      this.undoButtonEl.disabled = !this.hasDiffFromInitial();
    }
  }

  private setSaveStatus(text: string): void {
    this.saveStatusEl?.setText(text);
  }

  private setSelectedColor(color: unknown, userInitiated: boolean): void {
    this.selectedColor = normalizeStickyNoteColor(color);
    if (this.colorInput) this.colorInput.value = this.selectedColor;
    for (const button of this.swatchButtons) {
      button.classList.toggle(
        "is-selected",
        normalizeStickyNoteColor(button.dataset.color) === this.selectedColor
      );
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedOpacity(opacity: unknown, userInitiated: boolean): void {
    this.selectedOpacity = normalizeStickyNoteBackgroundOpacity(opacity);
    if (this.opacityInput) this.opacityInput.value = String(this.selectedOpacity);
    if (this.opacityValueEl) {
      this.opacityValueEl.setText(`${this.selectedOpacity}%`);
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedTextTone(textTone: unknown, userInitiated: boolean): void {
    this.selectedTextTone = normalizeStickyNoteTextTone(textTone);
    if (this.textToneInput) {
      this.textToneInput.value = String(this.selectedTextTone);
    }
    if (this.textToneValueEl) {
      this.textToneValueEl.setText(describeTextTone(this.selectedTextTone));
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedFontSize(fontSize: unknown, userInitiated: boolean): void {
    this.selectedFontSize = normalizeStickyNoteFontSize(fontSize);
    if (this.fontSizeInput) {
      this.fontSizeInput.value = String(this.selectedFontSize);
    }
    if (this.fontSizeValueEl) {
      this.fontSizeValueEl.setText(`${this.selectedFontSize} 像素`);
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedLineHeight(
    lineHeight: unknown,
    userInitiated: boolean
  ): void {
    this.selectedLineHeight = normalizeStickyNoteLineHeight(lineHeight);
    if (this.lineHeightInput) {
      this.lineHeightInput.value = String(this.selectedLineHeight);
    }
    if (this.lineHeightValueEl) {
      this.lineHeightValueEl.setText(`${this.selectedLineHeight} 倍`);
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedCompletedTaskMode(
    mode: unknown,
    userInitiated: boolean
  ): void {
    this.selectedCompletedTaskMode = normalizeCompletedTaskMode(mode);
    if (this.completedTaskModeSelect) {
      this.completedTaskModeSelect.value = this.selectedCompletedTaskMode;
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedAutoPreviewOnBlur(
    value: unknown,
    userInitiated: boolean
  ): void {
    this.selectedAutoPreviewOnBlur = normalizeBooleanFlag(
      value,
      DEFAULT_AUTO_PREVIEW_ON_BLUR
    );
    if (this.autoPreviewOnBlurInput) {
      this.autoPreviewOnBlurInput.checked = this.selectedAutoPreviewOnBlur;
    }
    if (this.autoPreviewOnBlurValueEl) {
      this.autoPreviewOnBlurValueEl.setText(
        this.selectedAutoPreviewOnBlur ? "开启" : "关闭"
      );
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedPinMode(value: unknown, userInitiated: boolean): void {
    this.selectedPinMode = normalizePinMode(value);
    if (this.pinModeSelect) {
      this.pinModeSelect.value = this.selectedPinMode;
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedUseTransparentWindow(
    value: unknown,
    userInitiated: boolean
  ): void {
    this.selectedUseTransparentWindow =
      normalizeStickyNoteUseTransparentWindow(value);
    if (this.useTransparentWindowInput) {
      this.useTransparentWindowInput.checked = this.selectedUseTransparentWindow;
    }
    if (this.useTransparentWindowValueEl) {
      this.useTransparentWindowValueEl.setText(
        this.selectedUseTransparentWindow ? "开启" : "关闭"
      );
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private setSelectedWindowOpacity(
    opacity: unknown,
    userInitiated: boolean
  ): void {
    this.selectedWindowOpacity = normalizeStickyNoteWindowOpacity(opacity);
    if (this.windowOpacityInput) {
      this.windowOpacityInput.value = String(this.selectedWindowOpacity);
    }
    if (this.windowOpacityValueEl) {
      this.windowOpacityValueEl.setText(`${this.selectedWindowOpacity}%`);
    }
    if (userInitiated) {
      this.notifyLiveAndScheduleSave();
    }
  }

  private updatePreview(): void {
    if (!this.previewEl) return;
    this.previewEl.style.setProperty(
      "--sticky-appearance-preview-background",
      buildStickyNoteBackground(this.selectedColor, this.selectedOpacity)
    );
    this.previewEl.style.setProperty(
      "--sticky-appearance-preview-text-color",
      buildStickyNoteTextColorFromTone(this.selectedTextTone)
    );
    this.previewEl.style.setProperty(
      "--sticky-appearance-preview-text-shadow",
      buildTextReadabilityShadowFromTone(this.selectedTextTone)
    );
    this.previewEl.style.setProperty(
      "--sticky-appearance-preview-font-size",
      `${this.selectedFontSize}px`
    );
    this.previewEl.style.setProperty(
      "--sticky-appearance-preview-line-height",
      String(this.selectedLineHeight)
    );
    if (this.previewModeEl) {
      this.previewModeEl.setText(
        this.selectedUseTransparentWindow ? "透明便签窗" : "常规独立窗口"
      );
    }
  }
}
