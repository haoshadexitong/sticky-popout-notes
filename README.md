# 桌面透明便签（Sticky Popout Notes）

[![CI](https://github.com/haoshadexitong/sticky-popout-notes/actions/workflows/ci.yml/badge.svg)](https://github.com/haoshadexitong/sticky-popout-notes/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/haoshadexitong/sticky-popout-notes?label=Release)](https://github.com/haoshadexitong/sticky-popout-notes/releases/tag/0.9.0)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

将 Markdown 笔记一键弹出为轻量高质感透明桌面便签——支持纯净零属性正文、500~1000Hz 零滞后跨屏防膨胀拖拽、多库隔离与安全加固、防 `Win+D` 贴桌面壁纸层、Windows 原生 WPF 脱离 Obsidian 独立常驻、待办勾选与外部实时三路智能合并。

[中文](#中文) | [工程维护：双端同步规范](#工程维护双端同步规范dual-end-parity-spec) | [真机验收清单](#真机验收清单acceptance-checklist) | [English](#english)

## 快速上手 / Quick Start

### 中文

1. 从 [GitHub Release 0.9.0](https://github.com/haoshadexitong/sticky-popout-notes/releases/tag/0.9.0) 下载插件发布附件：

   - 核心插件文件（必需）：`manifest.json`、`main.js`、`styles.css`
   - Windows 独立常驻伴侣（可选）：`sticky-desktop.ps1`、`launch-sticky.mjs`、`sticky-note.ico`

2. 将核心插件文件放入你的 Obsidian 库插件目录（若使用 Windows 独立常驻伴侣，建议将上述 3 个可选附件放入同目录下的 `standalone/` 子目录，插件亦兼容自动识别同级目录）：

   ```text
   <你的 Vault>/.obsidian/plugins/sticky-popout-notes/
   ├─ manifest.json
   ├─ main.js
   ├─ styles.css
   └─ standalone/            # 可选（Windows 独立常驻伴侣）
      ├─ sticky-desktop.ps1
      ├─ launch-sticky.mjs
      └─ sticky-note.ico
   ```

3. 打开 Obsidian Desktop，在 `设置 -> 第三方插件`（`Settings -> Community plugins`）中启用 **`桌面透明便签`**。

4. 无需按 `Ctrl+P` 输入英文，通过以下任一纯中文入口即刻弹出便签：
   - 点击当前 Markdown 笔记右上角的 **`弹出便签`** 中文胶囊按钮；
   - 在已标记便签的笔记标题下方使用 **单行中文快捷控制条**（一键弹出/聚焦、切换层级、独立常驻、调外观或取消便签）；
   - 点击 Obsidian 右下角状态栏常驻的 **`桌面便签`** 总控菜单；
   - 左键或右键点击左侧边栏 **便签图标**，或在文件树/编辑器内打开纯中文 **右键菜单**；
   - 双击一键生成的 Windows 桌面快捷图标（按库名区分，如 **`桌面透明便签 - MyVault.lnk`**），或使用全局热键（默认 `Alt+Shift+N`，支持设置页可视化按键录制）。

### English

1. Download release assets from [GitHub Release 0.9.0](https://github.com/haoshadexitong/sticky-popout-notes/releases/tag/0.9.0):

   - Required plugin files: `manifest.json`, `main.js`, `styles.css`
   - Optional Windows Standalone Companion files: `sticky-desktop.ps1`, `launch-sticky.mjs`, `sticky-note.ico`

2. Place the core files in `<your-vault>/.obsidian/plugins/sticky-popout-notes/` (and put the optional Windows companion files inside its `standalone/` subfolder):

   ```text
   <your-vault>/.obsidian/plugins/sticky-popout-notes/
   ├─ manifest.json
   ├─ main.js
   ├─ styles.css
   └─ standalone/            # optional (Windows Standalone Companion)
      ├─ sticky-desktop.ps1
      ├─ launch-sticky.mjs
      └─ sticky-note.ico
   ```

3. Open Obsidian Desktop and enable **`桌面透明便签`** (`sticky-popout-notes`) under `Settings -> Community plugins`.

4. Pop out any note directly from the note header **`弹出便签`** pill button, the inline 1-line sticky control bar, the bottom-right status bar **`桌面便签`** control menu, left Ribbon left/right click, file/editor context menu, Windows desktop shortcut, or global hotkeys (`Alt+Shift+N` / `Alt+Shift+S`).

## Project Info

| Item | Value |
| --- | --- |
| Plugin ID | `sticky-popout-notes` |
| Plugin Name | `桌面透明便签` |
| Version | `0.9.0` |
| Author | `BIG_GOOSE` |
| Minimum Obsidian version | `1.5.0` |
| Platform | Obsidian Desktop only (Windows 额外支持贴桌面壁纸层、桌面快捷图标、系统托盘与原生 WPF 独立常驻模式) |
| License | MIT |

## v0.9.0 升级亮点

- **安全加固与多库并行隔离**：
  - **多 Obsidian 库并行作用域 IPC 隔离**：按当前 Vault 绝对路径生成确定性作用域 IPC 频道（`sticky-popout-notes:v-<scopeId>:<action>`）并按库路径过滤窗口集合，同时打开多个 Obsidian 库时零 IPC 互相覆盖、零跨库误关便签；桌面快捷方式亦按库名自动区分，避免多库覆盖同一 `.lnk`；
  - **透明窗零信任安全边界**：严格强制 `contextIsolation: true`（禁用不安全 `nodeIntegration: true` 回退）、拦截所有非授权跳转（`will-navigate` / `setWindowOpenHandler`，仅通过系统浏览器安全打开 `http://`/`https://` 外链），并对所有读写/渲染/勾选/外观 IPC 请求执行 `event.sender` 窗口归属权限校验；
  - **严格白名单 HTML 清洗与数据完整性保护**：Markdown 预览清洗升级为 DOM / 多轮收敛严格白名单，阻断斜杠分隔属性、无空格事件属性、嵌套标签拼接及 HTML 实体混淆等 XSS 载荷，同时精确保留 `file-spec.md`、`files/diagram.png` 等合法相对链接；普通笔记自有 YAML 属性（如 `title`/`color`/`width`/`height`）双端零误删；待办正则要求 `]` 后必须为空白或行尾，彻底避免 `- [A](url)` 链接被误判为复选框；`StickyStateMemoryCache` 写前重读防覆盖外部写入，同步修复中文输入法（IME）回车误触发。
- **500~1000Hz 零滞后跨屏防膨胀拖拽**：
  - 结合 `pointerrawupdate` 绕过 VSync 帧延迟、Win32 Per-Monitor DPI v2 逻辑 DIP 尺寸锁定、权威几何状态机（彻底消除高分屏与 100%/150%/175%/200% 混合 DPI 跨屏拖拽累积膨胀与橡皮筋延迟），并优化为仅在活跃拖拽期间按需提升系统计时器精度（静止时恢复系统节能周期保护笔记本续航）。
- **纯净零属性模式（`sticky-state.json` 双端共享旁路存储）**：默认开启 `"sidecar"` 纯净零属性模式——便签的所有窗口坐标（`x/y`）、尺寸（`width/height`）、24 色外观、字号行距与窗口层级全部存入 `<Vault>/.obsidian/plugins/sticky-popout-notes/sticky-state.json`，由 Obsidian 插件端与 Windows WPF 独立常驻端双向实时共享！彻底告别 Markdown 笔记顶部冗长的 14+ 行英文 YAML 属性块，保持笔记正文 100% 纯净；同时提供可选的「极简 3 项中文属性模式（`chinese-compact`）」以及旧版英文属性一键无损剥离迁移能力（保留用户自定义 `tags`/`aliases` 且强制校验正文逐字节零误差）。
- **五大免 `Ctrl+P` 纯中文鼠标直达入口 & 按键录制**：笔记右上角「弹出便签」胶囊按钮、便签笔记内嵌单行中文控制条、右下角状态栏「桌面便签」总控菜单、左侧栏图标左/右键与纯中文右键菜单、Windows 桌面快捷方式与系统托盘，以及设置页全局快捷键可视化「录制按键」。
- **100% 全量简体中文界面**：从 `manifest.json` 插件名称（「桌面透明便签」）、设置页、外观弹窗、命令面板、通知提示，到 Electron 透明窗与 Windows WPF 独立常驻窗的所有顶栏提示、快加框占位符、字号/行距中文单位标签（「像素」/「倍」）、取色/撤销/重置提示与报错信息，实现 100% 纯简体中文覆盖。
- **开源发版工程化**：生产构建开启代码压缩（`esbuild` `minify: true`）、新增 `.gitattributes` 跨平台行尾规范、配置 `ubuntu-latest` + `windows-latest` 双平台 GitHub Actions CI 工作流，本地多库部署脚本 [scripts/deploy-local.mjs](scripts/deploy-local.mjs) 移除一切硬编码路径并支持 `--vault` / `STICKY_DEPLOY_VAULTS` / `.deploy-local.json`（已 gitignore）三层配置与 `data.json` + `sticky-state.json` 双重保护。

## v0.8.0 升级亮点

- **统一卡片描边高光与细滚动条**：Electron 透明便签窗、Obsidian Pop-out 便签视图与 Windows WPF 独立常驻窗全面统一 `12px` 圆角卡片质感、内外双层柔光描边高光、柔和环境阴影与 `4~5px` 圆角胶囊细滚动条；当背景透明度较低（`< 45%`）或鼠标悬停窗口时自动浮现克制的高对比边界发光提示框，贴在深浅复杂壁纸上也能一眼看清边界。
- **双端 24 色外观实时预览与字号/行距调节**：Electron 外观弹层、Obsidian `AppearanceModal` 与 WPF 独立伴侣全面对齐 **24 色预设色卡** + 自定义取色器、背景不透明度、文字色调、**字号（`12~20` 像素）** 与 **行距（`1.3~2.0` 倍）** 调节；拖动滑块或点选色卡**所见即所得实时预览 + 防抖自动保存**，并内置「撤销修改」与「重置默认」操作。
- **极简自动收起底栏与快加栏**：底部快加待办栏与保存提示条升级为「静止时极简收起、悬停底部或点击 `+` 胶囊时平滑展开」，在 `240×220` 极小窗口尺寸下正文区依然宽敞通透，绝不挤压或遮挡控件。
- **已完成待办沉底/折叠策略**：已完成待办统一呈现清晰的低透明度（`0.52`）与细腻删除线样式，并支持三种处理模式：`keep`（保持原位）、`sink`（勾选完成后自动在当前连续待办块内沉底）、`collapse`（预览态下自动收纳进底部可展开/收起且支持直接取消勾选的「已完成 N 项」折叠抽屉，同时自动保留含未完成子任务的父项可见）。
- **15px 线性矢量图标与三态图钉视觉系统**：顶栏告别拥挤汉字按钮，双端全面换装 `15px` 极简线性矢量图标（SVG / WPF `Path`）+ 悬停防裁切 Tooltip；三态窗口层级配备高辨识度图钉图标：`floating`（空心斜置图钉）、`top`（实心高亮垂直图钉）、`desktop`（桌面显示器底座锁定图钉）。
- **单击无感编辑与失焦自动返回预览**：便签默认以可交互预览态打开；在预览态下单击正文非交互区域或按 `Ctrl+E` 即刻无感切入编辑态，按 `Esc` 或窗口失焦自动保存并平滑切回预览态。
- **三路行级智能合并**：基于最近一次磁盘同步快照 `baseBody` 执行三路行级合并（`mergeExternalMarkdownUpdate`）；当外部 Markdown 自动化工具追加新待办而用户同时在便签内编辑其他行时，自动无损静默合并并浮现轻提示「已智能合并外部更新」，仅当同一行发生实质冲突时才展示黄条与改动摘要对比。
- **卷帘折叠、边缘轻吸附、右下角缩放手柄、系统托盘 `.ico` 与全局热键**：支持 `42px` 单条标题胶囊卷帘折叠、屏幕工作区四边 `<= 14px` 自动轻柔吸附、右下角斜纹缩放手柄与右下角 `NotifyIcon` 系统托盘菜单。

## v0.7.0 升级亮点

- **外部文件实时热同步**：监听文件变更自动无感刷新或非破坏性冲突兜底，彻底杜绝覆盖丢字。
- **待办直接勾选、快速新增与编辑快捷键**：预览模式直接勾选 `- [ ]` / `- [x]`（自动跳过代码块内的伪复选框），编辑模式支持 `Enter` 自动续待办、`Ctrl+Enter` 切换当前行待办状态、`Ctrl+S` 立即保存。
- **Windows 三态窗口层级（防 `Win + D`）**：在「普通浮窗 / 始终置顶 / 贴桌面壁纸层」间一键循环切换，兼容 Wallpaper Engine。
- **窗口位置记忆、断连屏防越界与启动自动恢复**：支持多显示器负坐标，拔掉外接屏时自动将越界便签回收到主屏可见区。
- **脱离 Obsidian 独立常驻模式（Windows）**：零依赖原生 WPF 透明桌面伴侣 [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1) 与启动器 [standalone/launch-sticky.mjs](standalone/launch-sticky.mjs)。
- **模块化架构与安全加固**：透明窗启用 `contextIsolation: true` 安全 Preload 白名单桥接与 Markdown HTML 安全清洗。

The TypeScript source is published in this repository. Installable builds are provided as GitHub Release assets.

---

# 中文

## 简介

**桌面透明便签**（`sticky-popout-notes`）是一个 Obsidian 桌面端插件，用于把 Markdown 笔记一键弹出为高质感、可贴在桌面壁纸层的轻量透明便签窗口，并在 Windows 下提供零依赖原生 WPF 独立桌面常驻伴侣。

它适合每日待办清单、临时速记、会议要点、代码片段、阅读摘录和桌面常驻提醒等场景，默认采用**纯净零属性模式**（不在 Markdown 正文顶部写入杂乱英文 YAML 属性），并与外部 Markdown 待办/自动化工具无缝协同。

插件支持三条协同窗口路线：

- **无边框透明便签窗（默认主力路线）**：基于 Electron 无边框透明窗，支持卡片双层描边高光、24 色实时外观面板、无感单击编辑/预览切换、待办直接勾选/沉底/折叠、三态图钉层级（含防 `Win + D` 贴桌面壁纸层）、500~1000Hz 跨屏防膨胀零滞后拖拽、卷帘折叠与屏幕边缘轻吸附。
- **Windows 独立桌面常驻伴侣（脱离 Obsidian 路线）**：基于原生 WPF + Win32 P/Invoke，视觉、图标、24 色卡与 `sticky-state.json` 旁路状态契约与插件端 1:1 拉齐，带 `.ico` 图标、桌面快捷启动方式与右下角系统托盘菜单，关闭 Obsidian 后依然常驻桌面并双向热同步。
- **Obsidian 原生弹出窗（兼容路线）**：保留 Obsidian Workspace Pop-out 视图能力，同步升级线性矢量图标顶栏、原子保存与全中文交互。

## 安装

从 [GitHub Release 0.9.0](https://github.com/haoshadexitong/sticky-popout-notes/releases/tag/0.9.0) 下载发布附件并按如下结构放入 `<你的 Vault>/.obsidian/plugins/sticky-popout-notes/`：

```text
.obsidian/plugins/sticky-popout-notes/
├─ manifest.json                  # Release 附件（必需）
├─ main.js                        # Release 附件（必需）
├─ styles.css                     # Release 附件（必需）
├─ data.json                      # 用户插件设置（运行后自动生成，本地部署严格保护）
├─ sticky-state.json              # 便签旁路外观与窗口坐标状态库（运行后自动生成，本地部署严格保护）
└─ standalone/                    # Windows 独立常驻伴侣套件（可选，推荐放入此子目录）
   ├─ sticky-desktop.ps1          # Release 附件（可选）
   ├─ launch-sticky.mjs           # Release 附件（可选）
   └─ sticky-note.ico             # Release 附件（可选）
```

然后在 Obsidian Desktop 的 `设置 -> 第三方插件` 中启用 **`桌面透明便签`**。

> `main.js` 是构建产物，仅作为本地构建输出与 GitHub Release asset 发布，不提交到源码仓库根目录。

## 从源码构建、自动化测试与本地多库部署

需要 Node.js（建议 v20+，最低 v18+）和 npm。

```powershell
# 安装依赖
npm ci

# 类型检查 + 生产压缩打包（生成根目录 main.js）
npm run build

# 运行全部 9 个 Node 自动化测试套件（在 Windows 下额外运行 PowerShell AST / WPF 无头 -SelfTest 与 Win32 HWND 集成测试；非 Windows 平台自动跳过 Windows 专属用例）
npm test
```

### 自动化测试覆盖范围（实事求是说明）

`npm test` 通过 Node 内置测试运行器执行 `tests/*.test.mjs` 全部 9 个测试套件：

- [tests/frontmatter.test.mjs](tests/frontmatter.test.mjs)：Frontmatter 拆分/属性更新、外观与排版参数校验、中英文属性兼容、普通笔记自有 YAML 属性零误删保护、多屏回收与边缘吸附、线性 SVG 图标库；
- [tests/sticky-state-store.test.mjs](tests/sticky-state-store.test.mjs)：`sticky-state.json` 路径解析、增删改查/重命名、UTF-8 BOM 与大小写兼容、写前刷新合并防抹除外部写入、迁移与极简中文模式合成；
- [tests/html-sanitizer.test.mjs](tests/html-sanitizer.test.mjs)：Markdown 预览 HTML 严格白名单 XSS 防护、合法相对路径保留与任务复选框安全索引；
- [tests/markdown-tasks.test.mjs](tests/markdown-tasks.test.mjs)：待办解析与勾选（跳过围栏代码块、不误伤 `- [A](url)` 链接）、回车续行与 `Ctrl+Enter` 切换、待办进度统计、沉底与折叠拆分；
- [tests/sync-coordinator.test.mjs](tests/sync-coordinator.test.mjs)：自写冷却窗抑制、未保存编辑保护与三路行级智能合并（含大文件安全降级）；
- [tests/template-and-zorder.test.mjs](tests/template-and-zorder.test.mjs)：透明窗 HTML 渲染模板、Preload 安全隔离白名单、实时外观弹层、极简底栏/卷帘折叠/缩放手柄交互、折叠抽屉与冲突摘要面板、Win32 HWND 解码与 Z-Order 命令校验；
- [tests/window-drag-anti-expansion.test.mjs](tests/window-drag-anti-expansion.test.mjs)：`StickyWindowGeometryController` 权威几何状态机、高分屏与跨混合 DPI 往返拖拽零膨胀、`pointerrawupdate` 零跟手延迟架构，以及 Windows 真机无焦点 HWND 端到端测试（非 Windows 自动跳过）；
- [tests/standalone.test.mjs](tests/standalone.test.mjs)：`sticky-desktop.ps1` UTF-8 BOM、多尺寸 `.ico` 图标、PowerShell AST 语法解析与无头 `-SelfTest`、`launch-sticky.mjs` 扫描、`src/standalone-launcher.ts` 路径与参数构造、TS/WPF 双端 `sticky-state.json` 互通测试（PowerShell/WPF 用例在非 Windows 自动跳过）；
- [tests/deploy-local.test.mjs](tests/deploy-local.test.mjs)：本地多库部署配置优先级（`--vault` > `STICKY_DEPLOY_VAULTS` > `.deploy-local.json`）、SHA-256 校验、`data.json` & `sticky-state.json` 双保护及旧版 Frontmatter 无损迁移校验。

> **覆盖边界说明**：依赖 Obsidian 桌面运行时 UI API 的宿主交互模块（[src/plugin.ts](src/plugin.ts)、[src/settings-tab.ts](src/settings-tab.ts)、[src/appearance-modal.ts](src/appearance-modal.ts)、[src/sticky-view.ts](src/sticky-view.ts)、[src/desktop-shortcut.ts](src/desktop-shortcut.ts)）由 `tsc -noEmit` 静态类型检查与下方「真机验收清单」覆盖，未在无头 Node 单测中直接挂载完整 Obsidian UI 运行时。

### 本地多库一键部署与旧版英文属性迁移（`deploy:local` / `deploy:local:migrate`）

[scripts/deploy-local.mjs](scripts/deploy-local.mjs) 不含任何硬编码本机路径，按以下优先级自动解析部署目标 Obsidian 库：

1. 命令行参数 `--vault <path>`（可重复多次）；
2. 环境变量 `STICKY_DEPLOY_VAULTS`（分号 `;` 或逗号 `,` 分隔多个库）；
3. 仓库根目录本地配置文件 `.deploy-local.json`（已列入 `.gitignore`，绝不会提交到仓库）：

```json
{
  "vaults": [
    "C:\\Obsidian\\MyVault",
    "D:\\Notes\\WorkVault"
  ]
}
```

配置好上述任一项后，即可执行：

```powershell
# 一键编译并同步到已配置的目标库
npm run deploy:local

# 一键编译、同步，并将旧版英文便签 Frontmatter 无损迁移至 sticky-state.json
npm run deploy:local:migrate

# 仅执行文件同步与 SHA-256 校验（跳过重新编译）
npm run deploy:local:only

# 预览将要同步的文件、SHA-256 哈希及待迁移笔记（不修改磁盘任何文件）
node scripts/deploy-local.mjs --migrate-sticky-frontmatter --dry-run

# 指定自定义库目录（支持传入 Vault 根目录或插件目录，可重复多次）
node scripts/deploy-local.mjs --vault "C:\Obsidian\MyVault" --migrate-sticky-frontmatter

# 通过环境变量临时覆盖目标库列表
$env:STICKY_DEPLOY_VAULTS = "C:\Obsidian\MyVault;D:\Notes\WorkVault"
npm run deploy:local
```

部署脚本内置安全保障：
- **双重用户数据零破坏强保护（`data.json` + `sticky-state.json`）**：部署同步前后自动校验目标库已有 `data.json` 与 `sticky-state.json` 的字节长度与 SHA-256 哈希，绝不覆盖、清空或污染用户的个性化配置与便签坐标配色状态。
- **旧版英文属性无损剥离与正文逐字节强校验**：执行 `--migrate-sticky-frontmatter` 时，仅扫描明确标记 `sticky: true` 且含旧版英文技术属性的便签笔记（排除 `.obsidian/`、`.trash/`、`node_modules/`），将其完整属性无损合并入 `sticky-state.json`，保留用户自定义 `tags`/`aliases` 等 YAML 字段，并在落盘前强制核验剥离后的 Markdown `body` 与原文件 `splitFrontmatter(raw).body` **逐字节 100% 完全一致**（任何一字节差异立即中止且绝不写盘）。
- **优雅跳过与逐文件完整性核验**：若目标库不存在则优雅输出 `[skip]`（`--strict` 模式下严格报错退出）；复制后逐一重读目标文件核对字节数与 SHA-256 摘要。

## 基本使用

### 五大免 `Ctrl+P` 纯中文直达入口

1. **笔记右上角「弹出便签」胶囊按钮**：每篇 Markdown 笔记右上角顶栏均提供醒目的「弹出便签」按钮，一键将当前笔记弹出到桌面（若已弹出则显示「已弹出 · 聚焦」）。
2. **便签笔记内嵌单行快捷控制条**：在 Obsidian 主窗口打开已标记为便签的笔记时，标题下方自动展示精致单行控制条，支持一键切换窗口层级（浮窗 / 始终置顶 / 贴桌面）、弹出/聚焦透明窗、独立常驻桌面、调整外观与字号、取消便签标记。
3. **右下角状态栏「桌面便签」总控菜单**：点击 Obsidian 右下角状态栏的「桌面便签」按钮，即刻呼出全中文总控菜单（新建便签、当前笔记弹出、打开库内全部便签、交接独立桌面常驻、创建 Windows 桌面快捷图标、清理库内旧版英文笔记属性、打开设置、关闭全部透明窗）。
4. **左侧栏便签图标左/右键 & 文件/编辑器右键菜单**：左键点击左侧栏便签图标直接弹出当前笔记或新建便签，右键点击该图标同样弹出完整中文总控菜单；在左侧文件树或编辑器内右键亦可直接选择「弹出为透明桌面便签」或「以独立常驻桌面便签打开」。
5. **Windows 桌面快捷图标与全局录制热键**：在插件设置或状态栏菜单点击「在 Windows 桌面创建快捷启动图标」，即可按库名生成 `桌面透明便签 - <VaultName>.lnk`，双击直接启动该库全部桌面便签；全局快捷键支持在设置页点击「录制按键」可视化录入（默认 `Alt+Shift+N` 新建、`Alt+Shift+S` 唤起/隐藏）。

### 无感预览/编辑、待办管理与外观实时预览

- **顶栏线性图标**：鼠标移至便签顶部浮现工具栏，提供 **外观与排版**、**三态图钉层级**（普通浮窗 / 始终置顶 / 贴桌面壁纸层）、**卷帘折叠/展开**、**编辑/预览切换（`Ctrl+E`）**、**独立常驻桌面** 与 **关闭便签** 按钮（悬停均显示防越界中文提示胶囊）。
- **单击无感编辑 & 失焦自动返回预览**：便签默认处于预览态，可直接点击复选框完成待办；单击正文任意非交互区域（或按 `Ctrl+E`）立即切入编辑态，按 `Esc` 或点击窗口外部失焦自动保存并切回清爽预览态。
- **底部极简快加待办**：静止时底部保持极简无遮挡，将鼠标移至便签底部或点击 `+` 胶囊即平滑展开输入框（「输入新待办，按回车添加...」），按回车即可追加 `- [ ]` 待办并实时更新顶栏进度徽章（如 `2/5`）。
- **所见即所得外观弹层**：点击外观图标打开面板，点选 24 色预设色卡、点击自定义取色器，或拖动背景不透明度（`%`）、文字色调、正文字号（`12~20 像素`）、正文行距（`1.3~2.0 倍`）、已完成待办处理（保持原位 / 自动沉底 / 折叠已完成）时即刻实时生效并防抖自动保存；随时可点「撤销修改」或「重置默认」。

### 脱离 Obsidian 独立常驻模式（Windows）

若希望关闭 Obsidian 后便签依然常驻桌面，并与外部工具双向热同步：
- 点击桌面上的快捷图标（如 **`桌面透明便签 - MyVault.lnk`**）；
- 或在便签顶栏/内嵌条点击 **独立常驻桌面**，或在插件设置中开启「关闭 Obsidian 时交由独立桌面便签接管」；
- 或在终端通过启动器运行（自动识别 `sticky-state.json` 中已登记的零属性纯净便签以及带 Frontmatter 标记的便签）：

```powershell
# 启动单篇纯净 Markdown 便签
node standalone/launch-sticky.mjs "C:\Obsidian\MyVault\工作便签.md"

# 批量启动文件夹/库内所有桌面便签（同时读取 sticky-state.json 与 Frontmatter）
node standalone/launch-sticky.mjs "C:\Obsidian\MyVault"
```

## 状态存储契约：`sticky-state.json` 与两种笔记属性模式

从 `v0.9.0` 起，插件提供两种笔记元数据模式（可在插件设置页随时切换）：

1. **纯净零属性模式（`noteMetadataMode: "sidecar"`，默认推荐）**：
   - 便签的全部状态统一保存在 `<Vault>/.obsidian/plugins/sticky-popout-notes/sticky-state.json`（库外独立文件则保存在同目录 `.sticky-notes-state.json`）；
   - **不在 `.md` 笔记中写入任何插件英文 YAML 属性**，拖动便签或调色时仅更新 `sticky-state.json`，不触发 `.md` 文件重改，笔记正文保持 100% 纯净。
2. **极简中文属性模式（`noteMetadataMode: "chinese-compact"`，可选）**：
   - 仅在 `.md` 顶部维护 3 项直观中文属性（`桌面便签: true`、`便签配色: "#FFF3A3"`、`窗口层级: 浮窗 | 始终置顶 | 贴桌面`），其余几何坐标与排版细项依然存储在 `sticky-state.json`。

### 状态字段说明（`sticky-state.json` & 中文/兼容 Frontmatter 映射）

| `sticky-state.json` 字段 | 中文属性别名（兼容读取） | 类型 | 默认值 / 范围 | 说明 |
| --- | --- | --- | --- | --- |
| `sticky` | `桌面便签` / `便签` | `boolean` | `true` | 标记该 Markdown 笔记为桌面便签 |
| `color` | `便签配色` / `便签颜色` / `颜色` | `string` | `"#FFF3A3"` | 背景主色（支持 `#RRGGBB` 24 色预设/自定义色值及「柠檬黄」「天空蓝」「薄荷绿」「樱花粉」） |
| `backgroundOpacity` | `背景不透明度` / `背景透明度` | `number` | `92` (`0`~`100`) | 卡片背景不透明度（`< 45` 时自动激活高对比边界提示） |
| `textTone` | `文字色调` | `number` | `100` (`-100`~`100`) | 文字色调：负数方向为浅色白字，正数方向为深色黑字 |
| `fontSize` | `正文字号` / `字号` | `number` | `14` (`12`~`20`) | 正文与编辑区字号（像素） |
| `lineHeight` | `正文行距` / `行距` | `number` | `1.6` (`1.3`~`2.0`) | 正文与编辑区行距倍数 |
| `completedTaskMode` | `已完成待办` / `已完成策略` | `string` | `"keep"` | 已完成待办策略：`保持原位`（`keep`）、`自动沉底`（`sink`）、`折叠收纳`（`collapse`） |
| `autoPreviewOnBlur` | `失焦自动预览` | `boolean` | `true` | 编辑态失焦时是否自动保存并切回预览态 |
| `pinMode` | `窗口层级` / `便签层级` / `层级` | `string` | `"floating"` | 窗口层级：`浮窗`（`floating`）、`始终置顶`（`top`）、`贴桌面`（`desktop`，防 `Win+D`） |
| `previewMode` | `预览模式` / `默认预览` | `boolean` | `true` | 打开便签时是否默认进入可勾选待办的预览模式 |
| `collapsed` | `卷帘折叠` / `折叠状态` | `boolean` | `false` | 是否处于 `42px` 单条标题胶囊卷帘折叠态 |
| `expandedHeight` | `展开高度` | `number` | `280` (最小 `160`) | 卷帘折叠前记录的完整展开窗口高度 |
| `x` / `y` | `横坐标` / `纵坐标` | `number` | 自适应偏移 | 持久化的屏幕坐标（支持多显示器负坐标与断连屏越界回收） |
| `width` / `height` | `宽度` / `高度` | `number` | `340` / `280` | 窗口当前宽高（展开态最小 `220×160`，卷帘态高度 `42`） |

---

## 工程维护：双端同步规范（Dual-End Parity Spec）

本项目采用**「双端同构契约（Dual-End Isomorphic Contract）」**：Obsidian 插件内的 Electron 透明窗（TypeScript/HTML/CSS）与脱离 Obsidian 运行的 Windows 原生 WPF 独立伴侣（PowerShell/XAML/C# P/Invoke）共享同一份 Markdown 正文与 **`sticky-state.json` 旁路状态存储**。后续演进功能时必须同步核查双端对偶模块：

| 职责域 | Obsidian / Electron 插件端（TypeScript） | Windows 独立常驻端（WPF / Node 启动器） | 自动化测试 / 验证方式 |
| --- | --- | --- | --- |
| 数据类型、作用域 IPC 契约与 24 色卡 | [src/types.ts](src/types.ts) | [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1) | [tests/frontmatter.test.mjs](tests/frontmatter.test.mjs), [tests/standalone.test.mjs](tests/standalone.test.mjs) |
| 旁路状态库 `sticky-state.json` 与中英文 Frontmatter 引擎 | [src/sticky-state-store.ts](src/sticky-state-store.ts), [src/frontmatter.ts](src/frontmatter.ts), [src/yaml-lite.ts](src/yaml-lite.ts) | [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1), [standalone/launch-sticky.mjs](standalone/launch-sticky.mjs) | [tests/sticky-state-store.test.mjs](tests/sticky-state-store.test.mjs), [tests/frontmatter.test.mjs](tests/frontmatter.test.mjs), [tests/standalone.test.mjs](tests/standalone.test.mjs) |
| Markdown 预览 HTML 白名单安全清洗 | [src/html-sanitizer.ts](src/html-sanitizer.ts) | 原生 WPF 流式文档渲染（无 HTML 解析） | [tests/html-sanitizer.test.mjs](tests/html-sanitizer.test.mjs) |
| 15px 线性矢量图标与三态图钉视觉语义 | [src/icons.ts](src/icons.ts) | [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1) & [standalone/sticky-note.ico](standalone/sticky-note.ico) | [tests/frontmatter.test.mjs](tests/frontmatter.test.mjs), [tests/template-and-zorder.test.mjs](tests/template-and-zorder.test.mjs), [tests/standalone.test.mjs](tests/standalone.test.mjs) |
| 透明卡片 UI、安全 Preload、全中文实时外观弹层与极简底栏 | [src/transparent-template.ts](src/transparent-template.ts), [src/transparent-preload.ts](src/transparent-preload.ts), [styles.css](styles.css) | [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1) | [tests/template-and-zorder.test.mjs](tests/template-and-zorder.test.mjs), [tests/standalone.test.mjs](tests/standalone.test.mjs) |
| Obsidian 宿主 UI 入口、设置页、弹窗、视图与桌面快捷图标 | [src/plugin.ts](src/plugin.ts), [src/settings-tab.ts](src/settings-tab.ts), [src/appearance-modal.ts](src/appearance-modal.ts), [src/sticky-view.ts](src/sticky-view.ts), [src/desktop-shortcut.ts](src/desktop-shortcut.ts) | [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1)（系统托盘入口） | `tsc -noEmit` 类型检查 + 手工真机验收清单（WPF 侧覆盖于 [tests/standalone.test.mjs](tests/standalone.test.mjs)） |
| 待办勾选、代码块隔离与沉底/折叠算法 | [src/markdown-tasks.ts](src/markdown-tasks.ts) | [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1) | [tests/markdown-tasks.test.mjs](tests/markdown-tasks.test.mjs), [tests/standalone.test.mjs](tests/standalone.test.mjs) |
| 外部热同步与三路行级智能合并 | [src/sync-coordinator.ts](src/sync-coordinator.ts), [src/transparent-template.ts](src/transparent-template.ts) | [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1) | [tests/sync-coordinator.test.mjs](tests/sync-coordinator.test.mjs), [tests/template-and-zorder.test.mjs](tests/template-and-zorder.test.mjs), [tests/standalone.test.mjs](tests/standalone.test.mjs) |
| 跨屏防膨胀几何控制、零滞后 Win32 拖拽与壁纸层 Z-Order | [src/window-geometry-controller.ts](src/window-geometry-controller.ts), [src/windows-zorder.ts](src/windows-zorder.ts), [src/electron-utils.ts](src/electron-utils.ts), [src/transparent-manager.ts](src/transparent-manager.ts) | [standalone/sticky-desktop.ps1](standalone/sticky-desktop.ps1) | [tests/window-drag-anti-expansion.test.mjs](tests/window-drag-anti-expansion.test.mjs), [tests/template-and-zorder.test.mjs](tests/template-and-zorder.test.mjs) |
| 独立伴侣启动与多库本地保护部署 | [src/standalone-launcher.ts](src/standalone-launcher.ts), [scripts/deploy-local.mjs](scripts/deploy-local.mjs) | [standalone/launch-sticky.mjs](standalone/launch-sticky.mjs) | [tests/standalone.test.mjs](tests/standalone.test.mjs), [tests/deploy-local.test.mjs](tests/deploy-local.test.mjs) |

---

## 真机验收清单（Acceptance Checklist）

- [ ] **构建、全量测试与本地部署**：`npm run build` 零错误零警告（生产 `main.js` 已压缩）；`npm test` 9 个测试套件 100% 通过；部署脚本通过 `--vault` / `STICKY_DEPLOY_VAULTS` / `.deploy-local.json` 正常同步，`data.json` 与 `sticky-state.json` 前后 SHA-256 100% 保持不变。
- [ ] **纯净零属性与普通笔记保护**：默认纯净零属性模式下新建、拖动、缩放或改色便签不污染 Markdown 正文头部，普通笔记自有 YAML 属性（`title`/`color`/`width` 等）绝不被误删。
- [ ] **多库并行隔离与安全边界**：同时打开两个 Obsidian 库并弹出便签，编辑/勾选/关闭互不干扰；点击外部链接安全跳系统浏览器，不发生窗口内导航劫持。
- [ ] **500~1000Hz 跨屏防膨胀拖拽与续航**：在高分屏（150%/175%/200%）及混合 DPI 双屏之间连续快速来回拖拽无延迟、无尺寸膨胀，静止时不占用高分辨率计时器。
- [ ] **五大免 `Ctrl+P` 纯中文入口、IME 与全量简体中文**：笔记右上角「弹出便签」胶囊、内嵌单行控制条、状态栏总控菜单、左侧栏图标、按库命名的桌面 `.lnk` 快捷图标、设置页按键录制与中文输入法回车确认全部顺畅无误。
- [ ] **外部热同步、三态图钉与桌面壁纸层**：外部工具并发追加待办自动静默合并无误报黄条；贴桌面壁纸层抗 `Win + D` 不最小化；系统托盘退出干净无残留。

---

# English

## Overview

**桌面透明便签** (`sticky-popout-notes`, v0.9.0) is an Obsidian Desktop plugin that pops out Markdown notes as lightweight, finely crafted transparent sticky windows—paired with a zero-dependency native Windows WPF standalone desktop companion.

### What's New in v0.9.0

- **Security Hardening & Multi-Vault Isolation**: Vault-scoped IPC channels and vault-filtered window discovery prevent cross-vault collisions when running multiple Obsidian vaults simultaneously; transparent windows enforce `contextIsolation: true` (no `nodeIntegration` fallback), block unauthorized in-window navigation (`will-navigate` / `setWindowOpenHandler`), verify `event.sender` window ownership on IPC handlers, and apply strict allowlist HTML sanitization without breaking legitimate relative links.
- **500–1000Hz Zero-Lag Cross-DPI Anti-Expansion Dragging**: Per-Monitor DPI v2 logical DIP locking, `pointerrawupdate` input streaming, authoritative geometry state machine, and drag-only high-resolution timer boost eliminate cumulative window growth across mixed-DPI monitors while keeping idle power usage low.
- **Clean Zero-Frontmatter Sidecar Mode (`sticky-state.json`)**: Window coordinates, dimensions, 24-color themes, typography, and pin modes are persisted in `<vault>/.obsidian/plugins/sticky-popout-notes/sticky-state.json` and shared seamlessly between Obsidian and the Windows WPF standalone companion—keeping Markdown notes 100% clean (with optional 3-field compact Chinese frontmatter mode, user YAML protection, and lossless `--migrate-sticky-frontmatter` tooling).
- **5 Direct Mouse-First Chinese Entrypoints, Hotkey Recorder & 100% Simplified Chinese UI**: Note header `弹出便签` pill button, inline 1-line sticky control bar, bottom-right status bar `桌面便签` control menu, left Ribbon + context menus, vault-named Windows desktop shortcut, visual hotkey recorder, and complete Simplified Chinese localization.
- **Open-Source Release Hygiene**: Minified production builds (`esbuild`), cross-platform `.gitattributes`, dual-OS (`ubuntu-latest` + `windows-latest`) GitHub Actions CI, and zero-hardcoded-path local multi-vault deployment (`--vault` / `STICKY_DEPLOY_VAULTS` / gitignored `.deploy-local.json`) with dual `data.json` + `sticky-state.json` SHA-256 protection.

## License

MIT License. See [LICENSE](LICENSE).
