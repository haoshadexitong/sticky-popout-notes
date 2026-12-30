import test from "node:test";
import assert from "node:assert/strict";
import { loadTsModule } from "./load-src.mjs";

const fm = await loadTsModule("src/frontmatter.ts");
const types = await loadTsModule("src/types.ts");
const icons = await loadTsModule("src/icons.ts");
const yamlLite = await loadTsModule("src/yaml-lite.ts");

test("Frontmatter 分割保留 UTF-8 BOM、CRLF 换行与正文", () => {
  const raw = "\uFEFF---\r\nsticky: true\r\ncolor: yellow\r\n---\r\n\r\n- [ ] 测试任务\r\n";
  const parts = fm.splitFrontmatter(raw);
  assert.ok(parts.frontmatter.startsWith("\uFEFF---"));
  assert.equal(parts.body, "- [ ] 测试任务\r\n");
});

test("默认开启 previewMode=true，且显式设置 previewMode: false 的旧笔记保持兼容", () => {
  assert.equal(types.DEFAULT_PREVIEW_MODE, true);
  assert.equal(types.DEFAULT_SETTINGS.defaultPreviewMode, true);

  const defaultAppearance = fm.getStickyNoteAppearance("---\nsticky: true\n---\n");
  assert.equal(defaultAppearance.previewMode, true);
  assert.equal(defaultAppearance.fontSize, 14);
  assert.equal(defaultAppearance.lineHeight, 1.6);
  assert.equal(defaultAppearance.completedTaskMode, "keep");
  assert.equal(defaultAppearance.autoPreviewOnBlur, true);
  assert.equal(defaultAppearance.collapsed, false);
  assert.equal(defaultAppearance.expandedHeight, 280);

  const legacyEditModeFm = "---\nsticky: true\npreviewMode: false\n---\n";
  const legacyAppearance = fm.getStickyNoteAppearance(legacyEditModeFm);
  assert.equal(legacyAppearance.previewMode, false);
});

test("兼容旧版颜色名、textTone 迁移及三态 pinMode 解析", () => {
  const legacyFm = [
    "---",
    "sticky: true",
    "color: blue",
    "backgroundOpacity: 75",
    'textColor: "#FFFFFF"',
    "textOpacity: 80",
    "transparentAlwaysOnTop: true",
    "---",
    ""
  ].join("\n");

  const appearance = fm.getStickyNoteAppearance(legacyFm);
  assert.equal(appearance.color, "#D9EFFF");
  assert.equal(appearance.backgroundOpacity, 75);
  assert.equal(appearance.textTone, -80);
  assert.equal(appearance.pinMode, "top");

  const desktopFm = "---\npinMode: \"desktop\"\npreviewMode: true\n---\n";
  const desktopAppearance = fm.getStickyNoteAppearance(desktopFm);
  assert.equal(desktopAppearance.pinMode, "desktop");
  assert.equal(desktopAppearance.previewMode, true);
});

test("字号、行距、已完成待办模式与 extra 外观参数标准化及边界保护", () => {
  assert.equal(fm.normalizeStickyNoteFontSize(8), 12);
  assert.equal(fm.normalizeStickyNoteFontSize(16), 16);
  assert.equal(fm.normalizeStickyNoteFontSize(99), 20);
  assert.equal(fm.normalizeStickyNoteFontSize("invalid", 15), 15);

  assert.equal(fm.normalizeStickyNoteLineHeight(0.8), 1.3);
  assert.equal(fm.normalizeStickyNoteLineHeight("1.75"), 1.75);
  assert.equal(fm.normalizeStickyNoteLineHeight(3.2), 2.0);
  assert.equal(fm.normalizeStickyNoteLineHeight(undefined, 1.5), 1.5);

  assert.equal(fm.normalizeCompletedTaskMode("sink"), "sink");
  assert.equal(fm.normalizeCompletedTaskMode("COLLAPSE"), "collapse");
  assert.equal(fm.normalizeCompletedTaskMode("keep"), "keep");
  assert.equal(fm.normalizeCompletedTaskMode("unknown", "sink"), "sink");

  const built = fm.buildStickyNoteAppearance(
    "#FFD166",
    88,
    95,
    100,
    true,
    "top",
    true,
    {
      fontSize: 18,
      lineHeight: 1.8,
      completedTaskMode: "collapse",
      autoPreviewOnBlur: false,
      collapsed: true,
      expandedHeight: 360
    }
  );
  assert.equal(built.fontSize, 18);
  assert.equal(built.lineHeight, 1.8);
  assert.equal(built.completedTaskMode, "collapse");
  assert.equal(built.autoPreviewOnBlur, false);
  assert.equal(built.collapsed, true);
  assert.equal(built.expandedHeight, 360);

  const customFm = [
    "---",
    "fontSize: 22",
    "lineHeight: 1.2",
    'completedTaskMode: "sink"',
    "autoPreviewOnBlur: false",
    "collapsed: true",
    "height: 42",
    "expandedHeight: 320",
    "---",
    ""
  ].join("\n");
  const parsed = fm.getStickyNoteAppearance(customFm);
  assert.equal(parsed.fontSize, 20);
  assert.equal(parsed.lineHeight, 1.3);
  assert.equal(parsed.completedTaskMode, "sink");
  assert.equal(parsed.autoPreviewOnBlur, false);
  assert.equal(parsed.collapsed, true);
  assert.equal(parsed.expandedHeight, 320);
});

test("几何位置支持多显示器负坐标、过小尺寸下限保护及卷帘折叠态高度", () => {
  const multiMonitorFm = "---\nx: -1280\ny: -120\nwidth: 100\nheight: 80\n---\n";
  const geo = fm.getStickyWindowGeometry(multiMonitorFm);
  assert.equal(geo.x, -1280);
  assert.equal(geo.y, -120);
  assert.equal(geo.width, 220);
  assert.equal(geo.height, 160);
  assert.equal(geo.collapsed, false);
  assert.equal(geo.expandedHeight, 160);

  const collapsedFm =
    "---\nx: 120\ny: 80\nwidth: 300\nheight: 42\ncollapsed: true\nexpandedHeight: 310\n---\n";
  assert.equal(fm.getStickyNoteCollapsed(collapsedFm), true);
  assert.equal(fm.getStickyNoteExpandedHeight(collapsedFm), 310);

  const collapsedGeo = fm.getStickyWindowGeometry(collapsedFm);
  assert.equal(collapsedGeo.height, 42);
  assert.equal(collapsedGeo.expandedHeight, 310);

  const tooShortCollapsedFm =
    "---\nwidth: 260\nheight: 20\ncollapsed: true\nexpandedHeight: 90\n---\n";
  const tooShortGeo = fm.getStickyWindowGeometry(tooShortCollapsedFm);
  assert.equal(tooShortGeo.height, 36);
  assert.equal(tooShortGeo.expandedHeight, 160);
});

test("pinMode 三态循环顺序在 Windows 与非 Windows 下均正确", () => {
  assert.equal(fm.getNextPinMode("floating", true), "top");
  assert.equal(fm.getNextPinMode("top", true), "desktop");
  assert.equal(fm.getNextPinMode("desktop", true), "floating");

  assert.equal(fm.getNextPinMode("floating", false), "top");
  assert.equal(fm.getNextPinMode("top", false), "floating");
});

test("upsertFrontmatterFields 原地更新并保留用户自定义属性、注释与缩进子键", () => {
  const original = [
    "---",
    "# 自定义注释",
    "tags: [work]",
    "theme:",
    "  color: blue",
    "sticky: true",
    'pinMode: "floating"',
    "---",
    ""
  ].join("\r\n");

  const updated = yamlLite.upsertFrontmatterFields(original, {
    pinMode: "desktop",
    color: "#FFF3A3",
    x: 420,
    y: 180
  });

  assert.ok(updated.includes("# 自定义注释"));
  assert.ok(updated.includes("tags: [work]"));
  assert.ok(updated.includes("theme:\r\n  color: blue"));
  assert.ok(updated.includes('color: "#FFF3A3"'));
  assert.ok(updated.includes('pinMode: "desktop"'));
  assert.ok(updated.includes("x: 420"));
  assert.ok(updated.includes("y: 180"));
  assert.ok(updated.includes("\r\n"));

  // 再次更新顶级 color 时，仍只修改 0 缩进顶级键，绝不误改 theme.color
  const updatedAgain = yamlLite.upsertFrontmatterFields(updated, {
    color: "#D9EFFF"
  });
  assert.ok(updatedAgain.includes("theme:\r\n  color: blue"));
  assert.ok(updatedAgain.includes('color: "#D9EFFF"'));
  assert.ok(!updatedAgain.includes('color: "#FFF3A3"'));
});

test("clampWindowBoundsToDisplays 保留有效多屏负坐标、回收越界窗口并支持卷帘折叠高度", () => {
  const displays = [
    { x: 0, y: 0, width: 1920, height: 1040 },
    { x: -1920, y: 0, width: 1920, height: 1080 }
  ];

  const onLeftMonitor = fm.clampWindowBoundsToDisplays(
    { x: -1200, y: 120, width: 340, height: 280 },
    displays
  );
  assert.deepEqual(onLeftMonitor, { x: -1200, y: 120, width: 340, height: 280 });

  const collapsedClamped = fm.clampWindowBoundsToDisplays(
    { x: 200, y: 100, width: 300, height: 42 },
    displays,
    { allowCollapsedHeight: true }
  );
  assert.deepEqual(collapsedClamped, { x: 200, y: 100, width: 300, height: 42 });

  const disconnectedRight = fm.clampWindowBoundsToDisplays(
    { x: 3800, y: 150, width: 340, height: 280 },
    [{ x: 0, y: 0, width: 1920, height: 1040 }]
  );
  assert.ok(disconnectedRight.x >= 24 && disconnectedRight.x <= 1920 - 340 - 24);
  assert.equal(disconnectedRight.y, 150);
});

test("snapBoundsToWorkAreaEdges 在贴近显示器四边 <=14px 时自动吸附（含多屏负坐标）", () => {
  const primaryWorkArea = { x: 0, y: 0, width: 1920, height: 1040 };

  // 贴近左上角
  const snapTopLeft = fm.snapBoundsToWorkAreaEdges(
    { x: 10, y: 14, width: 340, height: 280 },
    primaryWorkArea
  );
  assert.equal(snapTopLeft.snappedX, true);
  assert.equal(snapTopLeft.snappedY, true);
  assert.deepEqual(snapTopLeft.bounds, { x: 0, y: 0, width: 340, height: 280 });

  // 贴近右下角
  const snapBottomRight = fm.snapBoundsToWorkAreaEdges(
    { x: 1920 - 340 - 12, y: 1040 - 280 + 9, width: 340, height: 280 },
    primaryWorkArea
  );
  assert.equal(snapBottomRight.snappedX, true);
  assert.equal(snapBottomRight.snappedY, true);
  assert.deepEqual(snapBottomRight.bounds, {
    x: 1920 - 340,
    y: 1040 - 280,
    width: 340,
    height: 280
  });

  // 超过阈值不吸附
  const noSnap = fm.snapBoundsToWorkAreaEdges(
    { x: 40, y: 60, width: 340, height: 280 },
    primaryWorkArea
  );
  assert.equal(noSnap.snappedX, false);
  assert.equal(noSnap.snappedY, false);
  assert.deepEqual(noSnap.bounds, { x: 40, y: 60, width: 340, height: 280 });

  // 左侧负坐标副屏边缘吸附
  const leftMonitor = { x: -1920, y: -120, width: 1920, height: 1080 };
  const snapLeftMonitor = fm.snapBoundsToWorkAreaEdges(
    { x: -1912, y: -115, width: 300, height: 240 },
    leftMonitor
  );
  assert.equal(snapLeftMonitor.snappedX, true);
  assert.equal(snapLeftMonitor.snappedY, true);
  assert.deepEqual(snapLeftMonitor.bounds, {
    x: -1920,
    y: -120,
    width: 300,
    height: 240
  });
});

test("共享线性 SVG 图标库提供完整 13 枚工具栏图标、Obsidian 注册图标与三态图钉辅助函数", () => {
  assert.equal(icons.STICKY_OBSIDIAN_ICON_ID, "sticky-popout-note");
  assert.ok(icons.STICKY_OBSIDIAN_ICON_SVG.includes('viewBox="0 0 100 100"'));

  const expectedKeys = [
    "appearance",
    "pinFloating",
    "pinTop",
    "pinDesktop",
    "preview",
    "edit",
    "collapse",
    "expand",
    "standalone",
    "add",
    "close",
    "undo",
    "reset"
  ];
  for (const key of expectedKeys) {
    const svg = icons.STICKY_TOOLBAR_ICONS[key];
    assert.equal(typeof svg, "string", `missing icon: ${key}`);
    assert.ok(svg.includes('viewBox="0 0 16 16"'), `icon ${key} viewBox mismatch`);
    assert.ok(svg.includes('stroke-width="1.65"'), `icon ${key} stroke-width mismatch`);
  }

  assert.equal(icons.getPinModeIconSvg("floating"), icons.STICKY_TOOLBAR_ICONS.pinFloating);
  assert.equal(icons.getPinModeIconSvg("top"), icons.STICKY_TOOLBAR_ICONS.pinTop);
  assert.equal(icons.getPinModeIconSvg("desktop"), icons.STICKY_TOOLBAR_ICONS.pinDesktop);
  assert.notEqual(icons.STICKY_TOOLBAR_ICONS.pinFloating, icons.STICKY_TOOLBAR_ICONS.pinTop);
  assert.notEqual(icons.STICKY_TOOLBAR_ICONS.pinTop, icons.STICKY_TOOLBAR_ICONS.pinDesktop);
  assert.ok(icons.describePinModeTooltip("top", true).includes("贴桌面"));
  assert.ok(icons.describePinModeTooltip("top", false).includes("浮窗"));
});

test("types.ts 新增 NoteMetadataMode、纯净零属性默认设置与按模式生成默认 Frontmatter", () => {
  assert.equal(types.DEFAULT_NOTE_METADATA_MODE, "sidecar");
  assert.equal(types.STICKY_STATE_FILENAME, "sticky-state.json");
  assert.equal(types.DEFAULT_CLEAN_FRONTMATTER, "");
  assert.equal(types.DEFAULT_SETTINGS.noteMetadataMode, "sidecar");
  assert.equal(types.DEFAULT_SETTINGS.showInlineStickyBar, true);
  assert.equal(types.DEFAULT_SETTINGS.showHeaderPopoutLabel, true);
  assert.equal(types.DEFAULT_SETTINGS.showStatusBarMenu, true);
  assert.equal(types.DEFAULT_SETTINGS.hideLegacyFrontmatterInEditor, true);

  assert.equal(types.getDefaultFrontmatterForMode("sidecar"), "");
  const compactFm = types.getDefaultFrontmatterForMode("chinese-compact");
  assert.ok(compactFm.includes("桌面便签: true"));
  assert.ok(compactFm.includes('便签配色: "#FFF3A3"'));
  assert.ok(compactFm.includes("窗口层级: 浮窗"));
  assert.equal(fm.hasStickyFrontmatterFlag(compactFm), true);
});

test("全面支持纯中文属性键名、中文色名与中文枚举值（且中文键优先于旧英文键）", () => {
  // 中文配色名称映射
  assert.equal(fm.normalizeStickyNoteColor("柠檬黄"), "#FFF3A3");
  assert.equal(fm.normalizeStickyNoteColor("天空蓝"), "#D9EFFF");
  assert.equal(fm.normalizeStickyNoteColor("薄荷绿"), "#DFF5CF");
  assert.equal(fm.normalizeStickyNoteColor("樱花粉"), "#FFD9E6");

  // 中文层级枚举双向转换
  assert.equal(fm.normalizePinMode("浮窗"), "floating");
  assert.equal(fm.normalizePinMode("普通浮窗"), "floating");
  assert.equal(fm.normalizePinMode("始终置顶"), "top");
  assert.equal(fm.normalizePinMode("已置顶"), "top");
  assert.equal(fm.normalizePinMode("置顶"), "top");
  assert.equal(fm.normalizePinMode("贴桌面"), "desktop");
  assert.equal(fm.normalizePinMode("贴桌面壁纸层"), "desktop");
  assert.equal(fm.normalizePinMode("桌面层"), "desktop");
  assert.equal(fm.formatPinModeChinese("floating"), "浮窗");
  assert.equal(fm.formatPinModeChinese("top"), "始终置顶");
  assert.equal(fm.formatPinModeChinese("desktop"), "贴桌面");

  // 中文已完成待办策略双向转换
  assert.equal(fm.normalizeCompletedTaskMode("保持原位"), "keep");
  assert.equal(fm.normalizeCompletedTaskMode("自动沉底"), "sink");
  assert.equal(fm.normalizeCompletedTaskMode("沉底"), "sink");
  assert.equal(fm.normalizeCompletedTaskMode("折叠收纳"), "collapse");
  assert.equal(fm.normalizeCompletedTaskMode("折叠已完成"), "collapse");
  assert.equal(fm.normalizeCompletedTaskMode("折叠"), "collapse");
  assert.equal(fm.formatCompletedTaskModeChinese("keep"), "保持原位");
  assert.equal(fm.formatCompletedTaskModeChinese("sink"), "自动沉底");
  assert.equal(fm.formatCompletedTaskModeChinese("collapse"), "折叠收纳");

  const chineseFm = [
    "---",
    "桌面便签: true",
    "便签配色: 天空蓝",
    "color: \"#FFF3A3\"",
    "背景不透明度: 85",
    "文字色调: -90",
    "窗口不透明度: 95",
    "透明窗口: true",
    "窗口层级: 贴桌面",
    "pinMode: floating",
    "预览模式: false",
    "正文字号: 17",
    "正文行距: 1.75",
    "已完成待办: 自动沉底",
    "失焦自动预览: false",
    "卷帘折叠: true",
    "展开高度: 360",
    "宽度: 410",
    "高度: 42",
    "横坐标: -640",
    "纵坐标: 128",
    "---",
    ""
  ].join("\n");

  assert.equal(fm.hasStickyFrontmatterFlag(chineseFm), true);
  assert.equal(fm.hasStickyFrontmatterFlag("---\n便签: true\n---\n"), true);
  assert.equal(fm.hasStickyFrontmatterFlag("---\nsticky: true\n---\n"), true);
  assert.equal(fm.hasStickyFrontmatterFlag("---\ntags: [work]\n---\n"), false);

  const appearance = fm.getStickyNoteAppearance(chineseFm);
  assert.equal(appearance.color, "#D9EFFF"); // 中文键 便签配色 优先于旧英文 color
  assert.equal(appearance.backgroundOpacity, 85);
  assert.equal(appearance.textTone, -90);
  assert.equal(appearance.windowOpacity, 95);
  assert.equal(appearance.useTransparentWindow, true);
  assert.equal(appearance.pinMode, "desktop"); // 中文键 窗口层级 优先于旧英文 pinMode
  assert.equal(appearance.previewMode, false);
  assert.equal(appearance.fontSize, 17);
  assert.equal(appearance.lineHeight, 1.75);
  assert.equal(appearance.completedTaskMode, "sink");
  assert.equal(appearance.autoPreviewOnBlur, false);
  assert.equal(appearance.collapsed, true);
  assert.equal(appearance.expandedHeight, 360);

  const geo = fm.getStickyWindowGeometry(chineseFm);
  assert.equal(geo.x, -640);
  assert.equal(geo.y, 128);
  assert.equal(geo.width, 410);
  assert.equal(geo.height, 42);
  assert.equal(geo.collapsed, true);
  assert.equal(geo.expandedHeight, 360);
});

test("stripStickyPropertiesFromFrontmatter 对典型旧版 14 行英文属性彻底净化且正文首字符直达待办", () => {
  // 覆盖全部 21 个旧版英文便签技术键
  const requiredLegacyKeys = [
    "sticky",
    "color",
    "backgroundOpacity",
    "textTone",
    "textOpacity",
    "textColor",
    "useTransparentWindow",
    "pinMode",
    "transparentAlwaysOnTop",
    "windowOpacity",
    "previewMode",
    "fontSize",
    "lineHeight",
    "completedTaskMode",
    "autoPreviewOnBlur",
    "collapsed",
    "expandedHeight",
    "width",
    "height",
    "x",
    "y"
  ];
  for (const key of requiredLegacyKeys) {
    assert.ok(fm.ALL_STICKY_FRONTMATTER_KEYS.has(key), `missing key in ALL_STICKY_FRONTMATTER_KEYS: ${key}`);
  }

  const sampleWorkStickyBody = [
    "- [x] 整理周报",
    "",
    "- [ ] 核对发布清单",
    "- [ ]  复查多屏窗口布局与高分屏缩放表现",
    "- [ ] 归档项目接口文档 [example.com/docs](https://example.com/docs) #项目",
    "- [ ] "
  ].join("\n");

  const sampleWorkStickyRaw = [
    "---",
    "sticky: true",
    'color: "#FFF3A3"',
    "backgroundOpacity: 92",
    "textTone: 100",
    "textOpacity: 100",
    'textColor: "#111111"',
    "useTransparentWindow: true",
    "pinMode: floating",
    "transparentAlwaysOnTop: false",
    "windowOpacity: 100",
    "width: 374",
    "height: 312",
    "x: 2301",
    "y: 59",
    "---",
    sampleWorkStickyBody
  ].join("\n");

  const stripped = fm.stripStickyPropertiesFromFrontmatter(sampleWorkStickyRaw);
  assert.equal(stripped.changed, true);
  assert.deepEqual(stripped.remainingKeys, []);
  assert.equal(stripped.cleanedMarkdown, sampleWorkStickyBody);
  assert.ok(stripped.cleanedMarkdown.startsWith("- [x] 整理周报"));
  assert.equal(
    fm.splitFrontmatter(stripped.cleanedMarkdown).body,
    fm.splitFrontmatter(sampleWorkStickyRaw).body
  );

  // 含分隔空行与 UTF-8 BOM 的旧笔记同样不留多余空行并保留 BOM
  const withBomAndBlankSep = `\uFEFF${types.DEFAULT_FRONTMATTER}${sampleWorkStickyBody}`;
  const strippedBom = fm.stripStickyPropertiesFromFrontmatter(withBomAndBlankSep);
  assert.equal(strippedBom.changed, true);
  assert.equal(strippedBom.cleanedMarkdown, `\uFEFF${sampleWorkStickyBody}`);
  assert.equal(
    fm.splitFrontmatter(strippedBom.cleanedMarkdown).body,
    fm.splitFrontmatter(withBomAndBlankSep).body
  );
});

test("stripStickyPropertiesFromFrontmatter 精准保留用户自定义 tags / aliases / 分类 等属性与多行缩进格式", () => {
  const mixedRaw = [
    "---",
    "# 用户自有头部注释",
    "tags:",
    "  - 工作",
    "  - 桌面便签",
    'aliases: ["今日待办"]',
    "sticky: true",
    'color: "#FFF3A3"',
    "backgroundOpacity: 92",
    "x: 2301",
    "y: 59",
    "分类: 日常核心",
    "created: 2026-12-29",
    "---",
    "",
    "- [x] 整理周报"
  ].join("\r\n");

  const result = fm.stripStickyPropertiesFromFrontmatter(mixedRaw);
  assert.equal(result.changed, true);
  assert.deepEqual(result.remainingKeys, ["tags", "aliases", "分类", "created"]);
  assert.ok(result.cleanedMarkdown.includes("# 用户自有头部注释"));
  assert.ok(result.cleanedMarkdown.includes("tags:\r\n  - 工作\r\n  - 桌面便签"));
  assert.ok(result.cleanedMarkdown.includes('aliases: ["今日待办"]'));
  assert.ok(result.cleanedMarkdown.includes("分类: 日常核心"));
  assert.ok(result.cleanedMarkdown.includes("created: 2026-12-29"));
  assert.ok(!result.cleanedMarkdown.includes("sticky:"));
  assert.ok(!result.cleanedMarkdown.includes("backgroundOpacity:"));
  assert.ok(!result.cleanedMarkdown.includes("x: 2301"));
  assert.equal(
    fm.splitFrontmatter(result.cleanedMarkdown).body,
    fm.splitFrontmatter(mixedRaw).body
  );

  // 普通非便签笔记（即便含通用 title/color/width/height/层级 属性）100% 不受影响
  const normalNote = "---\ntags: [reading]\n---\n\n普通阅读笔记正文\n";
  const untouched = fm.stripStickyPropertiesFromFrontmatter(normalNote);
  assert.equal(untouched.changed, false);
  assert.equal(untouched.cleanedMarkdown, normalNote);
  assert.deepEqual(untouched.remainingKeys, ["tags"]);

  const normalWithCommonKeys = [
    "---",
    "title: 演示文稿",
    "color: blue",
    "width: 1200",
    "height: 800",
    "层级: 一级",
    "---",
    "",
    "# 第一页"
  ].join("\n");
  assert.equal(fm.hasManagedStickyFrontmatter(normalWithCommonKeys), false);
  const protectedResult = fm.stripStickyPropertiesFromFrontmatter(normalWithCommonKeys);
  assert.equal(protectedResult.changed, false);
  assert.equal(protectedResult.cleanedMarkdown, normalWithCommonKeys);
  assert.deepEqual(protectedResult.remainingKeys, [
    "title",
    "color",
    "width",
    "height",
    "层级"
  ]);
});
