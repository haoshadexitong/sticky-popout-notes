import { App, Notice, PluginSettingTab, Setting, TextComponent } from "obsidian";
import {
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  type CompletedTaskMode,
  type NoteMetadataMode,
  type PinMode
} from "./types";
import {
  normalizeCompletedTaskMode,
  normalizeStickyNoteFontSize,
  normalizeStickyNoteLineHeight
} from "./frontmatter";
import { formatKeyboardEventToElectronAccelerator } from "./electron-utils";
import type StickyPopoutNotesPlugin from "./plugin";

export class StickyPopoutNotesSettingTab extends PluginSettingTab {
  private hotkeyRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private activeRecorderCleanup: (() => void) | null = null;

  constructor(app: App, private readonly plugin: StickyPopoutNotesPlugin) {
    super(app, plugin);
  }

  hide(): void {
    this.stopActiveKeyRecording();
    if (this.hotkeyRefreshTimer !== null) {
      clearTimeout(this.hotkeyRefreshTimer);
      this.hotkeyRefreshTimer = null;
      this.plugin.refreshGlobalHotkeys();
    }
  }

  private stopActiveKeyRecording(): void {
    if (this.activeRecorderCleanup) {
      const cleanup = this.activeRecorderCleanup;
      this.activeRecorderCleanup = null;
      cleanup();
    }
  }

  private scheduleHotkeyRefresh(): void {
    if (this.hotkeyRefreshTimer !== null) {
      clearTimeout(this.hotkeyRefreshTimer);
    }
    this.hotkeyRefreshTimer = setTimeout(() => {
      this.hotkeyRefreshTimer = null;
      this.plugin.refreshGlobalHotkeys();
    }, 450);
  }

  private attachHotkeyRecorderControls(
    setting: Setting,
    options: {
      placeholder: string;
      getValue: () => string;
      setValue: (nextValue: string) => Promise<void>;
    }
  ): void {
    let textComp: TextComponent | null = null;
    let recordBtnEl: HTMLButtonElement | null = null;
    let isRecordingThis = false;

    setting.addText((text) => {
      textComp = text;
      text
        .setPlaceholder(options.placeholder)
        .setValue(options.getValue())
        .onChange(async (value) => {
          if (isRecordingThis) {
            return;
          }
          await options.setValue(value.trim());
          this.scheduleHotkeyRefresh();
        });
      text.inputEl.addEventListener("blur", () => {
        if (!isRecordingThis) {
          this.plugin.refreshGlobalHotkeys();
        }
      });
    });

    setting.addButton((button) => {
      recordBtnEl = button.buttonEl;
      button.buttonEl.addClass("sticky-hotkey-record-btn");
      button
        .setButtonText("录制按键")
        .setTooltip("点击后直接按下键盘组合键（如 Alt+S 或 Ctrl+Alt+N），按 Esc 取消")
        .onClick(() => {
          if (isRecordingThis) {
            this.stopActiveKeyRecording();
            return;
          }

          this.stopActiveKeyRecording();
          isRecordingThis = true;
          this.plugin.suspendGlobalHotkeysForRecording();

          if (recordBtnEl) {
            recordBtnEl.addClass("is-recording");
            recordBtnEl.textContent = "请按键…（Esc 取消）";
          }
          if (textComp) {
            textComp.inputEl.readOnly = true;
            textComp.inputEl.focus();
          }

          const finishRecording = () => {
            if (!isRecordingThis) {
              return;
            }
            isRecordingThis = false;
            window.removeEventListener("keydown", onKeyDown, true);
            window.removeEventListener("mousedown", onPointerDownOutside, true);
            if (textComp) {
              textComp.inputEl.readOnly = false;
            }
            if (recordBtnEl) {
              recordBtnEl.removeClass("is-recording");
              recordBtnEl.textContent = "录制按键";
            }
            this.plugin.refreshGlobalHotkeys();
          };

          const onPointerDownOutside = (evt: MouseEvent) => {
            const target = evt.target as Node | null;
            if (
              target &&
              (recordBtnEl?.contains(target) ||
                textComp?.inputEl.contains(target))
            ) {
              return;
            }
            this.stopActiveKeyRecording();
          };

          const onKeyDown = (evt: KeyboardEvent) => {
            evt.preventDefault();
            evt.stopPropagation();

            const result = formatKeyboardEventToElectronAccelerator(evt);
            if (result.status === "ModifierOnly") {
              if (recordBtnEl) {
                recordBtnEl.textContent =
                  result.previewText ?? "请继续按下主键…";
              }
              return;
            }

            if (result.status === "Cancelled") {
              this.stopActiveKeyRecording();
              return;
            }

            if (result.status === "InvalidSingleKey") {
              new Notice(
                result.reason ??
                  "请至少搭配 Ctrl、Alt 或 Shift 等修饰键（例如 Alt+S）。"
              );
              return;
            }

            if (result.status === "Cleared") {
              void (async () => {
                textComp?.setValue("");
                await options.setValue("");
                this.stopActiveKeyRecording();
                new Notice("已清空该全局快捷键。");
              })();
              return;
            }

            if (result.status === "Recorded" && result.accelerator) {
              const recorded = result.accelerator;
              void (async () => {
                textComp?.setValue(recorded);
                await options.setValue(recorded);
                this.stopActiveKeyRecording();
                new Notice(`已录制全局快捷键：${recorded}`);
              })();
            }
          };

          this.activeRecorderCleanup = finishRecording;
          window.addEventListener("keydown", onKeyDown, true);
          window.addEventListener("mousedown", onPointerDownOutside, true);
        });
    });

    setting.addButton((button) => {
      button
        .setButtonText("清空")
        .setTooltip("清空并禁用此项全局快捷键")
        .onClick(async () => {
          this.stopActiveKeyRecording();
          textComp?.setValue("");
          await options.setValue("");
          this.plugin.refreshGlobalHotkeys();
          new Notice("已清空该全局快捷键。");
        });
    });
  }

  display(): void {
    this.stopActiveKeyRecording();
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "桌面透明便签设置" });

    containerEl.createEl("h3", { text: "笔记属性洁净度与界面直达入口" });

    new Setting(containerEl)
      .setName("笔记属性存储方式")
      .setDesc(
        "控制便签配色、字号与窗口坐标的保存方式。推荐使用「纯净零属性模式」，所有状态保存在插件目录旁路文件中，笔记正文顶部零杂乱属性。"
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption(
            "sidecar",
            "纯净零属性模式（推荐 · 不在笔记顶部写入任何属性）"
          )
          .addOption(
            "chinese-compact",
            "极简中文属性模式（仅保留 3 项中文属性，坐标存旁路）"
          )
          .setValue(this.plugin.settings.noteMetadataMode)
          .onChange(async (value) => {
            const nextMode: NoteMetadataMode =
              value === "chinese-compact" ? "chinese-compact" : "sidecar";
            this.plugin.settings.noteMetadataMode = nextMode;
            await this.plugin.saveSettings();
            await this.plugin.migrateVaultStickyFrontmatter({
              showNotice: true,
              applyCurrentModeToAllStickies: true
            });
          })
      );

    new Setting(containerEl)
      .setName("在编辑器中自动隐藏残余便签技术属性")
      .setDesc(
        "当便签笔记不含其他自定义属性时，自动在主编辑器中隐藏顶部属性面板，彻底避免属性表占用半屏空间。"
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.hideLegacyFrontmatterInEditor)
          .onChange(async (value) => {
            this.plugin.settings.hideLegacyFrontmatterInEditor = value;
            await this.plugin.saveSettings();
            this.plugin.refreshMarkdownViewDecorations();
          })
      );

    new Setting(containerEl)
      .setName("立即清理旧版英文笔记属性")
      .setDesc(
        "一键扫描当前库内所有便签笔记，将旧版英文技术属性无损迁移至旁路状态文件并净化笔记头部（100% 保留原始正文、位置配色与用户自定义标签）。"
      )
      .addButton((button) =>
        button
          .setButtonText("立即清理旧版英文笔记属性")
          .setCta()
          .onClick(async () => {
            button.setDisabled(true);
            try {
              await this.plugin.migrateVaultStickyFrontmatter({
                showNotice: true,
                applyCurrentModeToAllStickies: true
              });
            } finally {
              button.setDisabled(false);
            }
          })
      );

    new Setting(containerEl)
      .setName("在便签笔记顶部显示快捷操作条")
      .setDesc(
        "在已标记为桌面便签的笔记顶部显示一行紧凑的中文快捷控制条，直接点击即可弹出透明窗、切换层级、改配色字号或取消便签。"
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showInlineStickyBar)
          .onChange(async (value) => {
            this.plugin.settings.showInlineStickyBar = value;
            await this.plugin.saveSettings();
            this.plugin.refreshMarkdownViewDecorations();
          })
      );

    new Setting(containerEl)
      .setName("在笔记右上角显示「弹出便签」中文按钮")
      .setDesc(
        "在每篇笔记右上角工具栏显示醒目的中文胶囊按钮，无需记忆快捷键即可一键将任意笔记弹出为透明便签。"
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showHeaderPopoutLabel)
          .onChange(async (value) => {
            this.plugin.settings.showHeaderPopoutLabel = value;
            await this.plugin.saveSettings();
            this.plugin.refreshMarkdownViewDecorations();
          })
      );

    new Setting(containerEl)
      .setName("在底部状态栏显示便签总控入口")
      .setDesc(
        "在右下角状态栏常驻显示「桌面便签」按钮，点击即可打开包含新建、批量弹出、桌面快捷图标与属性清理的完整中文菜单。"
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showStatusBarMenu)
          .onChange(async (value) => {
            this.plugin.settings.showStatusBarMenu = value;
            await this.plugin.saveSettings();
            this.plugin.refreshStatusBarVisibility();
          })
      );

    containerEl.createEl("h3", { text: "新建与窗口默认行为" });

    new Setting(containerEl)
      .setName("新建便签默认文件夹")
      .setDesc("运行「新建桌面透明便签」时新笔记的保存文件夹（留空则保存在当前库根目录）。")
      .addText((text) =>
        text
          .setPlaceholder("例如：桌面便签")
          .setValue(this.plugin.settings.stickyNotesFolder)
          .onChange(async (value) => {
            this.plugin.settings.stickyNotesFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认使用无边框透明便签窗")
      .setDesc("开启后优先以精致无边框透明卡片窗打开便签；关闭时使用常规独立窗口。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultUseTransparentWindow)
          .onChange(async (value) => {
            this.plugin.settings.defaultUseTransparentWindow = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("新建便签默认窗口层级")
      .setDesc("Windows 下可选「贴桌面壁纸层」，按显示桌面快捷键时便签仍稳稳贴在桌面上。")
      .addDropdown((dropdown) => {
        dropdown.addOption("floating", "普通浮窗");
        dropdown.addOption("top", "始终置顶");
        if (this.plugin.zOrderBridge.isSupported()) {
          dropdown.addOption("desktop", "贴桌面壁纸层（防显示桌面隐藏）");
        }
        dropdown
          .setValue(this.plugin.settings.defaultPinMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultPinMode = value as PinMode;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("打开时默认进入待办预览模式")
      .setDesc("开启后打开便签即直接显示渲染后的清单与可勾选待办，单击正文空白区即可无感进入编辑。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultPreviewMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultPreviewMode = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("编辑失焦后自动切回预览模式")
      .setDesc("开启后，当便签编辑框失去焦点时自动保存并切回清爽的待办预览界面。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultAutoPreviewOnBlur)
          .onChange(async (value) => {
            this.plugin.settings.defaultAutoPreviewOnBlur = value;
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "排版与待办默认项" });

    let fontSizeLabelEl: HTMLElement | null = null;
    const fontSizeSetting = new Setting(containerEl)
      .setName("默认正文字号")
      .setDesc(`新建或未单独调整过字号的便签默认字号（${MIN_FONT_SIZE} ~ ${MAX_FONT_SIZE} 像素）。`);
    fontSizeLabelEl = fontSizeSetting.controlEl.createSpan({
      cls: "sticky-setting-value-badge",
      text: `${this.plugin.settings.defaultFontSize} 像素`
    });
    fontSizeSetting.addSlider((slider) =>
      slider
        .setLimits(MIN_FONT_SIZE, MAX_FONT_SIZE, 1)
        .setValue(this.plugin.settings.defaultFontSize)
        .setDynamicTooltip()
        .onChange(async (value) => {
          const normalized = normalizeStickyNoteFontSize(value);
          this.plugin.settings.defaultFontSize = normalized;
          fontSizeLabelEl?.setText(`${normalized} 像素`);
          await this.plugin.saveSettings();
        })
    );

    let lineHeightLabelEl: HTMLElement | null = null;
    const lineHeightSetting = new Setting(containerEl)
      .setName("默认正文行距")
      .setDesc(`新建或未单独调整过行距的便签默认行距（${MIN_LINE_HEIGHT} ~ ${MAX_LINE_HEIGHT} 倍）。`);
    lineHeightLabelEl = lineHeightSetting.controlEl.createSpan({
      cls: "sticky-setting-value-badge",
      text: `${this.plugin.settings.defaultLineHeight} 倍`
    });
    lineHeightSetting.addSlider((slider) =>
      slider
        .setLimits(MIN_LINE_HEIGHT, MAX_LINE_HEIGHT, 0.05)
        .setValue(this.plugin.settings.defaultLineHeight)
        .setDynamicTooltip()
        .onChange(async (value) => {
          const normalized = normalizeStickyNoteLineHeight(value);
          this.plugin.settings.defaultLineHeight = normalized;
          lineHeightLabelEl?.setText(`${normalized} 倍`);
          await this.plugin.saveSettings();
        })
    );

    new Setting(containerEl)
      .setName("默认已完成待办处理方式")
      .setDesc("设置勾选完成待办事项后的默认排列与展示方式（也可在单张便签的外观设置中独立调整）。")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("keep", "保持原位（灰色删除线）")
          .addOption("sink", "勾选后自动沉底到列表末尾")
          .addOption("collapse", "自动折叠收纳至底部抽屉")
          .setValue(this.plugin.settings.defaultCompletedTaskMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultCompletedTaskMode =
              normalizeCompletedTaskMode(value) as CompletedTaskMode;
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "桌面交互与全局快捷键" });

    new Setting(containerEl)
      .setName("贴近屏幕边缘自动轻吸附")
      .setDesc("拖动透明便签靠近显示器边缘（14 像素内）时自动轻柔对齐贴边。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableEdgeSnap)
          .onChange(async (value) => {
            this.plugin.settings.enableEdgeSnap = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("启用系统全局快捷键")
      .setDesc("即使软件处于后台，也可随时通过快捷键秒建便签或唤起全部桌面便签（卸载插件时精确注销，绝不影响其他软件）。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableGlobalHotkeys)
          .onChange(async (value) => {
            this.plugin.settings.enableGlobalHotkeys = value;
            await this.plugin.saveSettings();
            this.plugin.refreshGlobalHotkeys();
          })
      );

    const createHotkeySetting = new Setting(containerEl)
      .setName("全局新建透明便签快捷键")
      .setDesc("点击「录制按键」直接按下组合键即可自动填入（按 Esc 取消，点「清空」禁用）。");
    this.attachHotkeyRecorderControls(createHotkeySetting, {
      placeholder: "点击右侧录制按键",
      getValue: () => this.plugin.settings.globalHotkeyCreateNote,
      setValue: async (nextValue) => {
        this.plugin.settings.globalHotkeyCreateNote = nextValue;
        await this.plugin.saveSettings();
      }
    });

    const toggleHotkeySetting = new Setting(containerEl)
      .setName("全局唤起或聚焦便签快捷键")
      .setDesc("一键聚焦全部已打开透明便签（若当前没有打开的便签，则自动打开库内全部桌面便签或新建一张）。");
    this.attachHotkeyRecorderControls(toggleHotkeySetting, {
      placeholder: "点击右侧录制按键",
      getValue: () => this.plugin.settings.globalHotkeyToggleNotes,
      setValue: async (nextValue) => {
        this.plugin.settings.globalHotkeyToggleNotes = nextValue;
        await this.plugin.saveSettings();
      }
    });

    new Setting(containerEl)
      .setName("启动时自动恢复上次打开的便签")
      .setDesc("启动后自动按上次记录的桌面位置、尺寸和卷帘折叠状态恢复打开桌面便签。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.restoreOpenNotesOnStartup)
          .onChange(async (value) => {
            this.plugin.settings.restoreOpenNotesOnStartup = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("启用外部文件实时热同步与智能合并")
      .setDesc("当主编辑器或外部工具修改便签文件时，自动按行级无冲突智能合并并实时刷新。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableExternalHotSync)
          .onChange(async (value) => {
            this.plugin.settings.enableExternalHotSync = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("贴桌面壁纸层时隐藏任务栏图标")
      .setDesc("当便签处于贴桌面壁纸层时自动隐藏任务栏窗口图标，保持系统任务栏清爽。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.skipTaskbarInDesktopMode)
          .onChange(async (value) => {
            this.plugin.settings.skipTaskbarInDesktopMode = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("所有透明便签均隐藏任务栏图标")
      .setDesc("开启后无论处于哪种窗口层级，透明便签都不会占用系统任务栏位置。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.skipTaskbarAlways)
          .onChange(async (value) => {
            this.plugin.settings.skipTaskbarAlways = value;
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "脱离 Obsidian 独立桌面常驻（Windows）" });

    if (typeof process !== "undefined" && process.platform === "win32") {
      new Setting(containerEl)
        .setName("在 Windows 桌面创建便签快捷图标")
        .setDesc(
          "在系统桌面上创建「桌面透明便签」启动图标。平时无需打开 Obsidian，直接在桌面双击或在系统搜索框输入「桌面透明便签」即可唤起整个便签库。"
        )
        .addButton((button) =>
          button
            .setButtonText("在 Windows 桌面创建便签快捷图标")
            .setCta()
            .onClick(() => {
              this.plugin.createDesktopShortcutWithNotice();
            })
        );
    }

    new Setting(containerEl)
      .setName("独立桌面便签脚本路径")
      .setDesc("留空时自动使用插件目录内置的独立常驻脚本。")
      .addText((text) =>
        text
          .setPlaceholder("留空自动查找内置脚本")
          .setValue(this.plugin.settings.standaloneScriptPath)
          .onChange(async (value) => {
            this.plugin.settings.standaloneScriptPath = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("关闭 Obsidian 时自动交接给独立桌面便签")
      .setDesc("开启后，退出 Obsidian 时会自动由轻量独立桌面进程无缝接管当前打开的便签，继续常驻桌面。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.handoffToStandaloneOnUnload)
          .onChange(async (value) => {
            this.plugin.settings.handoffToStandaloneOnUnload = value;
            await this.plugin.saveSettings();
          })
      );
  }
}
