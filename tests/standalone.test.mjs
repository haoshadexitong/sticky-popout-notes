import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFileSync } from "child_process";
import { ROOT_DIR, loadTsModule } from "./load-src.mjs";
import {
  collectTargetMarkdownFiles,
  findStickyStateLocationForFile,
  hasStickyFlagInMarkdownHead,
  ICON_PATH
} from "../standalone/launch-sticky.mjs";

const PS_SCRIPT = path.join(ROOT_DIR, "standalone", "sticky-desktop.ps1");
const LAUNCHER = path.join(ROOT_DIR, "standalone", "launch-sticky.mjs");
const ICO_FILE = path.join(ROOT_DIR, "standalone", "sticky-note.ico");

const EXPECTED_24_PRESETS = [
  "#FFF3A3", "#FFE08A", "#FFD166", "#F59E0B", "#FB7185", "#F43F5E",
  "#FFD9E6", "#F0ABFC", "#D8B4FE", "#A78BFA", "#93C5FD", "#60A5FA",
  "#D9EFFF", "#7DD3FC", "#67E8F9", "#5EEAD4", "#86EFAC", "#DFF5CF",
  "#BEF264", "#D9F99D", "#E5E7EB", "#D1D5DB", "#A3A3A3", "#737373"
];

test("sticky-desktop.ps1 带单一 UTF-8 BOM 以兼容 Windows PowerShell 5.1 中文界面", () => {
  const bytes = fs.readFileSync(PS_SCRIPT);
  assert.equal(bytes[0], 0xef);
  assert.equal(bytes[1], 0xbb);
  assert.equal(bytes[2], 0xbf);
  assert.notEqual(bytes[3], 0xef, "不应出现重复的 UTF-8 BOM");
});

test("standalone/sticky-note.ico 为有效的多尺寸 (16x16 / 32x32 / 48x48) 32-bit 图标文件", () => {
  assert.equal(fs.existsSync(ICO_FILE), true);
  assert.equal(path.resolve(ICON_PATH), path.resolve(ICO_FILE));

  const buf = fs.readFileSync(ICO_FILE);
  assert.ok(buf.length > 1024, "ICO 文件体积应包含多帧位图数据");

  // ICONDIR header: reserved=0, type=1 (ICO), count=3
  assert.equal(buf.readUInt16LE(0), 0);
  assert.equal(buf.readUInt16LE(2), 1);
  const frameCount = buf.readUInt16LE(4);
  assert.equal(frameCount, 3);

  const sizes = new Set();
  for (let i = 0; i < frameCount; i += 1) {
    const entryOffset = 6 + i * 16;
    const w = buf.readUInt8(entryOffset) || 256;
    const h = buf.readUInt8(entryOffset + 1) || 256;
    const bpp = buf.readUInt16LE(entryOffset + 6);
    const dataLen = buf.readUInt32LE(entryOffset + 8);
    const dataOff = buf.readUInt32LE(entryOffset + 12);
    assert.equal(w, h);
    assert.equal(bpp, 32);
    assert.ok(dataLen > 0);
    assert.ok(dataOff + dataLen <= buf.length);
    sizes.add(`${w}x${h}`);
  }

  assert.equal(sizes.has("16x16"), true);
  assert.equal(sizes.has("32x32"), true);
  assert.equal(sizes.has("48x48"), true);
});

test("sticky-desktop.ps1 具备 100% 纯简体中文 UI 文案、24 色卡、矢量图标、打开便签文件夹托盘项与 -Path 别名", () => {
  const src = fs.readFileSync(PS_SCRIPT, "utf8");

  // 24 色预设与 Electron 严格一致
  for (const hex of EXPECTED_24_PRESETS) {
    assert.equal(src.includes(`"${hex}"`), true, `缺少预设色卡 ${hex}`);
  }

  // 12px 圆角卡片、内层高光描边、细滚动条模板、右下角缩放手柄、外观 Popup、冲突改动摘要
  assert.equal(src.includes('CornerRadius="12"'), true);
  assert.equal(src.includes('x:Name="InnerHighlightBorder"'), true);
  assert.equal(src.includes('TargetType="ScrollBar"'), true);
  assert.equal(src.includes('x:Name="AppearancePopup"'), true);
  assert.equal(src.includes('x:Name="SliderFontSize"'), true);
  assert.equal(src.includes('x:Name="SliderLineHeight"'), true);
  assert.equal(src.includes('x:Name="BtnTaskModeSink"'), true);
  assert.equal(src.includes('x:Name="BtnTaskModeCollapse"'), true);
  assert.equal(src.includes('x:Name="ChkAutoPreviewBlur"'), true);
  assert.equal(src.includes('x:Name="BtnAppearanceUndo"'), true);
  assert.equal(src.includes('x:Name="BtnAppearanceReset"'), true);
  assert.equal(src.includes('x:Name="ConflictDetailPanel"'), true);
  assert.equal(src.includes('x:Name="ResizeThumb"'), true);
  assert.equal(src.includes('x:Name="BottomCompactBar"'), true);
  assert.equal(src.includes('x:Name="QuickAddExpandedBar"'), true);

  // 顶栏已切换为线性矢量图标，不再残留纯汉字 Content="外观" / Content="浮窗" / Content="编辑" 按钮
  assert.equal(src.includes('x:Name="BtnAppearance" Content='), false);
  assert.equal(src.includes('x:Name="BtnPin" Content='), false);
  assert.equal(src.includes('x:Name="BtnMode" Content='), false);

  // 100% 纯简体中文界面核验：托盘提示、打开便签所在文件夹、回车确认、Esc 返回预览、折叠收纳
  assert.equal(src.includes("桌面透明便签 · 独立常驻模式"), true);
  assert.equal(src.includes("打开便签所在文件夹"), true);
  assert.equal(src.includes("添加此待办（回车确认）"), true);
  assert.equal(src.includes("Ctrl+E 切换编辑"), true);
  assert.equal(src.includes("Esc 返回预览"), true);
  assert.equal(src.includes('Content="折叠收纳"'), true);
  assert.equal(src.includes('"$($st.FontSize) 像素"'), true);
  assert.equal(src.includes(' 倍"'), true);
  assert.equal(src.includes('stickyNotesFolder'), true);
  assert.equal(src.includes('[Alias("Path", "Paths")]'), true);
  assert.equal(src.includes("Resolve-StickyMarkdownFiles"), true);

  // 确认零残留旧版英文 UI 标题、px 单位或英文按钮尾巴
  assert.equal(src.includes('"$($st.FontSize)px"'), false);
  assert.equal(src.includes("Sticky Popout Notes ·"), false);
  assert.equal(src.includes('"Sticky - "'), false);
  assert.equal(src.includes("添加此待办 (Enter)"), false);

  // 托盘防僵尸清理与全局快捷键安全注销
  assert.equal(src.includes(".NotifyIcon.Visible = $false"), true);
  assert.equal(src.includes(".NotifyIcon.Dispose()"), true);
  assert.equal(src.includes("RegisterHotKey"), true);
  assert.equal(src.includes("UnregisterHotKey"), true);
});

test("sticky-desktop.ps1 通过 PowerShell AST 语法解析与 STA 无头 -SelfTest（含 14 行英文属性净化、旁路扫描与中文属性模式）", {
  skip: process.platform !== "win32"
}, () => {
  // 1. AST 语法零报错校验
  const syntaxOut = execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$errs = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${PS_SCRIPT.replace(/'/g, "''")}', [ref]$null, [ref]$errs); Write-Output $errs.Count`
    ],
    { encoding: "utf8" }
  ).trim();
  assert.equal(syntaxOut, "0");

  // 2. 运行 STA 无头 -SelfTest（包含内存双窗口 XAML 实例化、14 行旧版英文 YAML 净化与 sticky-state.json 读写，不调用 Show() 不抢焦点）
  const selfTestOut = execFileSync(
    "powershell.exe",
    [
      "-STA",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      PS_SCRIPT,
      "-SelfTest"
    ],
    { encoding: "utf8" }
  ).trim();

  const parsed = JSON.parse(selfTestOut);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.desktopOwnerFound, true);
  assert.equal(parsed.pinModeParsed, "desktop");
  assert.equal(parsed.hiddenControlBlocks, 1);
  assert.equal(parsed.secondTaskToggled, true);
  assert.equal(parsed.codeBlockUntouched, true);
  assert.equal(parsed.taskSummary, "1/2");
  assert.equal(parsed.negativeCoordsKept, true);
  assert.equal(parsed.offscreenRescued, true);
  assert.equal(parsed.monitorDirectDetected, true);
  assert.equal(parsed.monitorRenameDetected, true);
  assert.equal(parsed.presetColorsCount, 24);
  assert.equal(parsed.newConfigFieldsParsed, true);
  assert.equal(parsed.lowOpacityBorderEnhanced, true);
  assert.equal(parsed.taskSinkVerified, true);
  assert.equal(parsed.taskCollapsePartitionVerified, true);
  assert.equal(parsed.rollUpCollapseVerified, true);
  assert.equal(parsed.edgeSnapVerified, true);
  assert.equal(parsed.smartMergeConcurrentAppend, true);
  assert.equal(parsed.smartMergeDisjointLineEdit, true);
  assert.equal(parsed.smartMergeTrueConflict, true);
  assert.equal(parsed.icoAndFallbackVerified, true);
  assert.equal(parsed.icoFrameCount, 3);
  assert.equal(parsed.trayControllerLifecycleVerified, true);
  assert.equal(parsed.vectorIconsParsed, true);
  assert.equal(parsed.wpfHeadlessWindowVerified, true);
  assert.equal(parsed.legacy14LineMigrationVerified, true);
  assert.equal(parsed.cleanSidecarDirectoryScanVerified, true);
  assert.equal(parsed.chineseCompactModeVerified, true);
  assert.equal(parsed.normalNoteYamlProtected, true);
  assert.equal(parsed.upsertTopLevelOnlyVerified, true);
  assert.equal(parsed.taskRegexAndShortcutsVerified, true);
  assert.equal(parsed.semicolonPathPreserved, true);
  assert.equal(parsed.sidecarNoDiskOverwriteVerified, true);
  assert.equal(parsed.flushBoundsOnCloseVerified, true);
  assert.equal(parsed.heldMutexesCleanedVerified, true);

  // 3. 验证 --self-test GNU 风格参数同样兼容通过
  const gnuFlagOut = execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      PS_SCRIPT,
      "--self-test"
    ],
    { encoding: "utf8" }
  ).trim();
  const gnuParsed = JSON.parse(gnuFlagOut);
  assert.equal(gnuParsed.ok, true);
  assert.equal(gnuParsed.legacy14LineMigrationVerified, true);
  assert.equal(gnuParsed.cleanSidecarDirectoryScanVerified, true);
  assert.equal(gnuParsed.chineseCompactModeVerified, true);
  assert.equal(gnuParsed.normalNoteYamlProtected, true);
  assert.equal(gnuParsed.upsertTopLevelOnlyVerified, true);
  assert.equal(gnuParsed.taskRegexAndShortcutsVerified, true);
  assert.equal(gnuParsed.semicolonPathPreserved, true);
});

test("launch-sticky.mjs 同时支持通过 sticky-state.json（零 Frontmatter 纯净便签）与中英文 Frontmatter 批量扫描目录", () => {
  assert.equal(hasStickyFlagInMarkdownHead("---\n桌面便签: true\n窗口层级: 贴桌面\n---\n- [ ] 待办\n"), true);
  assert.equal(hasStickyFlagInMarkdownHead("---\n便签: 是\n---\n正文\n"), true);
  assert.equal(hasStickyFlagInMarkdownHead("---\nsticky: false\n---\nsticky: true\n"), false);

  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-launcher-vault-"));
  const tmpStandaloneDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-launcher-outside-"));
  try {
    const pluginDir = path.join(tmpVault, ".obsidian", "plugins", "sticky-popout-notes");
    fs.mkdirSync(pluginDir, { recursive: true });
    const subFolder = path.join(tmpVault, "Sticky Notes");
    fs.mkdirSync(subFolder, { recursive: true });

    // 1) 零 Frontmatter 的纯净便签（已剥离 14 行英文 YAML，仅记录在 sticky-state.json）
    const cleanWorkNote = path.join(tmpVault, "工作便签.md");
    fs.writeFileSync(cleanWorkNote, "- [x] 整理周报\r\n- [ ] 纯净无属性便签\r\n", "utf8");

    // 2) 子目录下的零 Frontmatter 便签
    const subCleanNote = path.join(subFolder, "子目录便签.md");
    fs.writeFileSync(subCleanNote, "- [ ] 子目录纯净便签\n", "utf8");

    // 3) 极简中文属性模式便签（尚未写入 sticky-state.json）
    const cnNote = path.join(tmpVault, "中文属性便签.md");
    fs.writeFileSync(cnNote, "---\n桌面便签: true\n便签配色: \"#D9EFFF\"\n窗口层级: 贴桌面\n---\n\n- [ ] 中文便签\n", "utf8");

    // 4) 普通非便签笔记与已取消便签（sticky: false）
    const normalNote = path.join(tmpVault, "欢迎.md");
    fs.writeFileSync(normalNote, "# 欢迎\n普通笔记不应被批量弹出\n", "utf8");
    const disabledNote = path.join(tmpVault, "已关闭便签.md");
    fs.writeFileSync(disabledNote, "- [ ] 已取消便签\n", "utf8");

    const stateJsonPath = path.join(pluginDir, "sticky-state.json");
    fs.writeFileSync(
      stateJsonPath,
      JSON.stringify(
        {
          version: 1,
          notes: {
            "工作便签.md": {
              sticky: true,
              color: "#FFF3A3",
              backgroundOpacity: 92,
              pinMode: "floating",
              width: 374,
              height: 312,
              x: 2301,
              y: 59
            },
            "Sticky Notes/子目录便签.md": {
              sticky: true,
              color: "#DFF5CF",
              pinMode: "top"
            },
            "已关闭便签.md": {
              sticky: false,
              color: "#FFF3A3"
            }
          }
        },
        null,
        2
      ),
      "utf8"
    );

    const locVault = findStickyStateLocationForFile(subCleanNote);
    assert.equal(path.resolve(locVault.stateFilePath), path.resolve(stateJsonPath));
    assert.equal(locVault.noteKey, "Sticky Notes/子目录便签.md");
    assert.equal(path.resolve(locVault.vaultRoot), path.resolve(tmpVault));

    const foundInVault = collectTargetMarkdownFiles([tmpVault]);
    assert.deepEqual(
      new Set(foundInVault.map((p) => path.resolve(p))),
      new Set([path.resolve(cleanWorkNote), path.resolve(subCleanNote), path.resolve(cnNote)])
    );

    // 扫描子目录时仅返回该子目录范围内的便签
    const foundInSubFolder = collectTargetMarkdownFiles([subFolder]);
    assert.deepEqual(foundInSubFolder, [path.resolve(subCleanNote)]);

    // 5) 非 Obsidian 独立文件夹：.sticky-notes-state.json 旁路识别
    const outsideClean = path.join(tmpStandaloneDir, "独立便签.md");
    fs.writeFileSync(outsideClean, "- [ ] 独立目录纯净便签\n", "utf8");
    const locOutside = findStickyStateLocationForFile(outsideClean);
    assert.equal(
      path.resolve(locOutside.stateFilePath),
      path.resolve(path.join(tmpStandaloneDir, ".sticky-notes-state.json"))
    );
    assert.equal(locOutside.noteKey, "独立便签.md");
    assert.equal(locOutside.vaultRoot, null);

    fs.writeFileSync(
      locOutside.stateFilePath,
      JSON.stringify({ version: 1, notes: { "独立便签.md": { sticky: true } } }),
      "utf8"
    );
    assert.deepEqual(collectTargetMarkdownFiles([tmpStandaloneDir]), [path.resolve(outsideClean)]);

    if (process.platform === "win32") {
      const dryOut = execFileSync(
        process.execPath,
        [LAUNCHER, "--dry-run", tmpVault],
        { encoding: "utf8" }
      );
      const dryJson = JSON.parse(dryOut);
      assert.equal(dryJson.ok, true);
      assert.equal(dryJson.iconPath, ICO_FILE);
      assert.equal(dryJson.targets.includes(path.resolve(cleanWorkNote)), true);
      assert.equal(dryJson.targets.includes(path.resolve(normalNote)), false);
    }
  } finally {
    fs.rmSync(tmpVault, { recursive: true, force: true });
    fs.rmSync(tmpStandaloneDir, { recursive: true, force: true });
  }
});

test("src/standalone-launcher.ts 能正确解析脚本与 .ico 路径并返回 100% 纯简体中文错误提示", async () => {
  const mod = await loadTsModule("src/standalone-launcher.ts");
  const scriptResolved = mod.resolveStandaloneScriptPath({
    pluginDir: ROOT_DIR
  });
  assert.equal(scriptResolved, PS_SCRIPT);

  const iconResolved = mod.resolveStandaloneIconPath({
    scriptPath: scriptResolved,
    pluginDir: ROOT_DIR
  });
  assert.equal(iconResolved, ICO_FILE);

  const argsDefault = mod.buildStandaloneLaunchArgs(PS_SCRIPT, [
    "C:\\Notes\\a;1.md",
    "C:\\Notes\\b.md"
  ]);
  assert.deepEqual(argsDefault, [
    "-STA",
    "-NoProfile",
    "-WindowStyle",
    "Hidden",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    PS_SCRIPT,
    "C:\\Notes\\a;1.md",
    "C:\\Notes\\b.md"
  ]);
  assert.equal(argsDefault.includes("-EncodedCommand"), false);
  assert.equal(argsDefault.includes("-NotePaths"), false);

  const argsWithDir = mod.buildStandaloneLaunchArgs(
    PS_SCRIPT,
    ["C:\\Notes\\a;1.md", "C:\\Notes\\b;2.md"],
    { defaultNotesDir: "C:\\Notes" }
  );
  assert.equal(argsWithDir.includes("-DefaultNotesDir"), true);
  assert.equal(argsWithDir.includes("C:\\Notes\\a;1.md"), true);
  assert.equal(argsWithDir.includes("C:\\Notes\\b;2.md"), true);

  const emptyResult = mod.launchStandaloneStickyCompanion({
    markdownFilePaths: [],
    pluginDir: ROOT_DIR
  });
  assert.equal(emptyResult.ok, false);
  assert.equal(emptyResult.launchedCount, 0);
  if (process.platform === "win32") {
    assert.equal(emptyResult.error, "未找到有效的 Markdown 便签文件。");

    const missingScriptResult = mod.launchStandaloneStickyCompanion({
      markdownFilePaths: [path.join(ROOT_DIR, "README.md")],
      configuredScriptPath: path.join(ROOT_DIR, "nonexistent", "sticky-desktop.ps1"),
      pluginDir: path.join(ROOT_DIR, "nonexistent")
    });
    assert.equal(missingScriptResult.ok, false);
    assert.equal(
      missingScriptResult.error,
      "未找到独立桌面伴侣脚本 sticky-desktop.ps1，请检查插件目录或设置页路径。"
    );
  } else {
    assert.equal(emptyResult.error, "独立桌面常驻模式仅支持 Windows 系统。");
  }
});

test("PowerShell WPF 端与 TypeScript sticky-state-store.ts 双端读写 sticky-state.json 100% 互通兼容", {
  skip: process.platform !== "win32"
}, async () => {
  const storeMod = await loadTsModule("src/sticky-state-store.ts");
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-cross-interop-"));

  try {
    const pluginDir = path.join(tmpVault, ".obsidian", "plugins", "sticky-popout-notes");
    fs.mkdirSync(pluginDir, { recursive: true });
    const stateFile = storeMod.resolveVaultStickyStatePath(tmpVault);

    const noteA = path.join(tmpVault, "工作便签.md");
    const noteB = path.join(tmpVault, "灵感便签.md");
    fs.writeFileSync(noteA, "- [x] 整理周报\r\n- [ ] 双端共享测试\r\n", "utf8");
    fs.writeFileSync(noteB, "- [ ] 保持其他条目不丢失\r\n", "utf8");

    // 1. 先由 TypeScript 插件端写入 sticky-state.json
    storeMod.upsertStickyNoteState(stateFile, "工作便签.md", {
      sticky: true,
      color: "#FFF3A3",
      backgroundOpacity: 92,
      textTone: 100,
      pinMode: "floating",
      fontSize: 15,
      lineHeight: 1.65,
      completedTaskMode: "sink",
      width: 374,
      height: 312,
      x: 2301,
      y: 59
    });
    storeMod.upsertStickyNoteState(stateFile, "灵感便签.md", {
      sticky: true,
      color: "#D9EFFF",
      pinMode: "top"
    });

    // 2. 通过标准 -File 调用 sticky-desktop.ps1 -HeadlessVerifyPath 无头实例化窗口并回写 sticky-state.json（零弹窗零抢焦点）
    const psOut = execFileSync(
      "powershell.exe",
      [
        "-STA",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        PS_SCRIPT,
        "-HeadlessVerifyPath",
        tmpVault
      ],
      { encoding: "utf8" }
    ).trim();
    const psResult = JSON.parse(psOut);
    assert.equal(psResult.ok, true);
    assert.equal(psResult.targets.length, 2);
    const verifiedNoteA = psResult.notes.find((n) => n.noteKey === "工作便签.md");
    assert.ok(verifiedNoteA);
    assert.equal(verifiedNoteA.color, "#FFF3A3");
    assert.equal(verifiedNoteA.fontSize, 15);
    assert.equal(verifiedNoteA.width, 374);
    assert.equal(verifiedNoteA.x, 2301);

    // 3. 再由 TypeScript 插件端读回 PowerShell 写入后的 sticky-state.json，验证字段无损且另一张便签未丢失
    const afterStore = storeMod.readStickyStateFile(stateFile);
    const entryA = storeMod.getStickyNoteStateEntry(afterStore, "工作便签.md");
    const entryB = storeMod.getStickyNoteStateEntry(afterStore, "灵感便签.md");

    assert.ok(entryA);
    assert.equal(entryA.sticky, true);
    assert.equal(entryA.color, "#FFF3A3");
    assert.equal(entryA.backgroundOpacity, 92);
    assert.equal(entryA.pinMode, "floating");
    assert.equal(entryA.fontSize, 15);
    assert.equal(entryA.width, 374);
    assert.equal(entryA.height, 312);
    assert.equal(entryA.x, 2301);
    assert.equal(entryA.y, 59);

    assert.ok(entryB);
    assert.equal(entryB.sticky, true);
    assert.equal(entryB.color, "#D9EFFF");
    assert.equal(entryB.pinMode, "top");

    // 4. 确认纯净 .md 文件正文零污染（未被塞入任何英文 YAML）
    assert.equal(fs.readFileSync(noteA, "utf8"), "- [x] 整理周报\r\n- [ ] 双端共享测试\r\n");
  } finally {
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});

test("buildStandaloneLaunchArgs 独立 argv 传参可端到端无损传递含分号 ';' 路径与 -DefaultNotesDir 且保护普通笔记自有 YAML", {
  skip: process.platform !== "win32"
}, async () => {
  const launcherMod = await loadTsModule("src/standalone-launcher.ts");
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-semi-e2e-"));
  try {
    const semiDir = path.join(tmpBase, "notes;group");
    fs.mkdirSync(semiDir, { recursive: true });
    const semiNote1 = path.join(semiDir, "spec;v1.md");
    const semiNote2 = path.join(semiDir, "todo;v2.md");

    const normalNoteContent = [
      "---",
      "title: 组件规格书",
      'color: "#2563EB"',
      "width: 800",
      "height: 600",
      "层级: 三级架构",
      "---",
      "",
      "- [A](https://example.com)",
      "- [ ] 核对组件参数",
      ""
    ].join("\r\n");
    fs.writeFileSync(semiNote1, normalNoteContent, "utf8");
    fs.writeFileSync(semiNote2, "- [ ] 准备发布说明\n", "utf8");

    const rawArgs = launcherMod.buildStandaloneLaunchArgs(
      PS_SCRIPT,
      [semiNote1, semiNote2],
      { defaultNotesDir: semiDir }
    );
    const fileIdx = rawArgs.indexOf("-File");
    assert.ok(fileIdx >= 0);

    // 将真实生成的 argv 插入无头验证开关后交给 PowerShell 5.1 解析执行（不弹窗、不抢焦点）
    const verifyArgs = [
      ...rawArgs.slice(0, fileIdx + 2),
      "-HeadlessVerifyPath",
      "--from-args",
      ...rawArgs.slice(fileIdx + 2)
    ];

    const psOut = execFileSync("powershell.exe", verifyArgs, { encoding: "utf8" }).trim();
    const psResult = JSON.parse(psOut);
    assert.equal(psResult.ok, true);
    assert.equal(path.resolve(psResult.defaultNotesDir), path.resolve(semiDir));
    assert.equal(psResult.targets.length, 2);
    assert.deepEqual(
      new Set(psResult.targets.map((p) => path.resolve(p))),
      new Set([path.resolve(semiNote1), path.resolve(semiNote2)])
    );

    // 普通笔记的自有 color/width/height/层级 属性 100% 逐字节未遭剥离，且未误伤 - [A](url)
    assert.equal(fs.readFileSync(semiNote1, "utf8"), normalNoteContent);
    assert.equal(fs.readFileSync(semiNote2, "utf8"), "- [ ] 准备发布说明\n");
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});
