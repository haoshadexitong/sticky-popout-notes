import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { loadTsModule } from "./load-src.mjs";

const storeMod = await loadTsModule("src/sticky-state-store.ts");
const fm = await loadTsModule("src/frontmatter.ts");

function createTempDir(prefix = "sticky-state-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("normalizeStickyStateNoteKey、resolveVaultStickyStatePath 与 findStickyStatePathForMarkdownFile 路径解析准确", (t) => {
  const tmpRoot = createTempDir();
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const vaultDir = path.join(tmpRoot, "SampleVault");
  const pluginDir = path.join(vaultDir, ".obsidian", "plugins", "sticky-popout-notes");
  const nestedNoteDir = path.join(vaultDir, "Sticky Notes");
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.mkdirSync(nestedNoteDir, { recursive: true });

  const rootMd = path.join(vaultDir, "工作便签.md");
  const nestedMd = path.join(nestedNoteDir, "灵感便签.md");
  fs.writeFileSync(rootMd, "- [ ] 任务", "utf8");
  fs.writeFileSync(nestedMd, "- [ ] 灵感", "utf8");

  assert.equal(storeMod.normalizeStickyStateNoteKey("工作便签.md"), "工作便签.md");
  assert.equal(
    storeMod.normalizeStickyStateNoteKey("Sticky Notes\\灵感便签.md", vaultDir),
    "Sticky Notes/灵感便签.md"
  );
  assert.equal(
    storeMod.normalizeStickyStateNoteKey(nestedMd, vaultDir),
    "Sticky Notes/灵感便签.md"
  );

  const expectedStatePath = path.join(pluginDir, "sticky-state.json");
  assert.equal(storeMod.resolveVaultStickyStatePath(vaultDir), expectedStatePath);
  assert.equal(storeMod.resolveVaultStickyStatePath(pluginDir), expectedStatePath);

  const locatedRoot = storeMod.findStickyStatePathForMarkdownFile(rootMd);
  assert.equal(locatedRoot.stateFilePath, expectedStatePath);
  assert.equal(locatedRoot.noteKey, "工作便签.md");
  assert.equal(locatedRoot.vaultRoot, vaultDir);

  const locatedNested = storeMod.findStickyStatePathForMarkdownFile(nestedMd);
  assert.equal(locatedNested.stateFilePath, expectedStatePath);
  assert.equal(locatedNested.noteKey, "Sticky Notes/灵感便签.md");
  assert.equal(locatedNested.vaultRoot, vaultDir);

  // 不在任何 Obsidian 库内的独立 Markdown 文件回退到同目录 .sticky-notes-state.json
  const outsideDir = path.join(tmpRoot, "standalone-notes");
  fs.mkdirSync(outsideDir, { recursive: true });
  const outsideMd = path.join(outsideDir, "桌面随手记.md");
  fs.writeFileSync(outsideMd, "- [ ] 独立便签", "utf8");

  const locatedOutside = storeMod.findStickyStatePathForMarkdownFile(outsideMd);
  assert.equal(
    locatedOutside.stateFilePath,
    path.join(outsideDir, ".sticky-notes-state.json")
  );
  assert.equal(locatedOutside.noteKey, "桌面随手记.md");
  assert.equal(locatedOutside.vaultRoot, null);
});

test("sticky-state.json 增删改查、重命名、UTF-8 BOM 兼容与大小写不敏感查找", (t) => {
  const tmpRoot = createTempDir();
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const stateFilePath = path.join(
    tmpRoot,
    ".obsidian",
    "plugins",
    "sticky-popout-notes",
    "sticky-state.json"
  );

  // 文件不存在时返回空结构
  assert.deepEqual(storeMod.readStickyStateFile(stateFilePath), {
    version: 1,
    notes: {}
  });

  // 新增并增量更新
  const created = storeMod.upsertStickyNoteState(stateFilePath, "Sticky Notes\\Todo.md", {
    sticky: true,
    color: "柠檬黄",
    backgroundOpacity: 90,
    pinMode: "top",
    x: -1200,
    y: 80,
    width: 360,
    height: 300
  });
  assert.equal(created.color, "#FFF3A3");
  assert.equal(created.pinMode, "top");
  assert.equal(created.x, -1200);
  assert.equal(typeof created.updatedAt, "number");

  // 增量更新只改 x/y，不丢失既有 color / pinMode
  const patched = storeMod.upsertStickyNoteState(stateFilePath, "Sticky Notes/Todo.md", {
    x: -1180,
    y: 96
  });
  assert.equal(patched.color, "#FFF3A3");
  assert.equal(patched.pinMode, "top");
  assert.equal(patched.x, -1180);
  assert.equal(patched.y, 96);

  // 支持大小写不敏感回退匹配
  const loadedStore = storeMod.readStickyStateFile(stateFilePath);
  const caseInsensitiveHit = storeMod.getStickyNoteStateEntry(
    loadedStore,
    "sticky notes/todo.md"
  );
  assert.ok(caseInsensitiveHit);
  assert.equal(caseInsensitiveHit.x, -1180);

  // 兼容 PowerShell 写入的 UTF-8 BOM JSON
  const rawJson = fs.readFileSync(stateFilePath, "utf8");
  fs.writeFileSync(stateFilePath, `\uFEFF${rawJson}`, "utf8");
  const bomLoaded = storeMod.readStickyStateFile(stateFilePath);
  assert.equal(
    storeMod.getStickyNoteStateEntry(bomLoaded, "Sticky Notes/Todo.md")?.width,
    360
  );

  // 重命名键
  const renamed = storeMod.renameStickyNoteStateKey(
    stateFilePath,
    "Sticky Notes/Todo.md",
    "归档/今日待办.md"
  );
  assert.equal(renamed, true);
  const afterRename = storeMod.readStickyStateFile(stateFilePath);
  assert.equal(
    storeMod.getStickyNoteStateEntry(afterRename, "Sticky Notes/Todo.md"),
    null
  );
  assert.equal(
    storeMod.getStickyNoteStateEntry(afterRename, "归档/今日待办.md")?.x,
     -1180
  );

  // 删除键
  assert.equal(
    storeMod.removeStickyNoteState(stateFilePath, "归档/今日待办.md"),
    true
  );
  assert.equal(
    storeMod.removeStickyNoteState(stateFilePath, "归档/今日待办.md"),
    false
  );
});

test("典型旧版『工作便签.md』14 行英文 YAML + 待办正文 1:1 迁移测试（零多余空行、零英文残留、100% 坐标外观入库）", (t) => {
  const tmpRoot = createTempDir();
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const vaultDir = path.join(tmpRoot, "SampleVault");
  fs.mkdirSync(path.join(vaultDir, ".obsidian"), { recursive: true });
  const stateFilePath = storeMod.resolveVaultStickyStatePath(vaultDir);

  const expectedBody = [
    "- [x] 整理周报",
    "",
    "- [ ] 核对发布清单",
    "- [ ]  复查多屏窗口布局与高分屏缩放表现",
    "- [ ] 归档项目接口文档 [example.com/docs](https://example.com/docs) #项目",
    "- [ ] 核对迭代里程碑与回归测试报告（含构建产物核验与发布说明草稿） [example.com/release](https://example.com/release) #发布 #里程碑",
    "- [ ] "
  ].join("\n");

  const sampleWorkStickyNote = [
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
    expectedBody
  ].join("\n");

  const migrated = storeMod.migrateMarkdownStickyFrontmatterToSidecar({
    rawMarkdown: sampleWorkStickyNote,
    mode: "sidecar"
  });

  assert.equal(migrated.hadStickyFrontmatter, true);
  assert.equal(migrated.changed, true);
  assert.ok(migrated.extractedEntry);

  // 写入 sticky-state.json 并重读校验
  storeMod.upsertStickyNoteState(
    stateFilePath,
    "工作便签.md",
    migrated.extractedEntry
  );

  const persistedStore = storeMod.readStickyStateFile(stateFilePath);
  const savedEntry = storeMod.getStickyNoteStateEntry(persistedStore, "工作便签.md");
  assert.ok(savedEntry);
  assert.equal(savedEntry.sticky, true);
  assert.equal(savedEntry.x, 2301);
  assert.equal(savedEntry.y, 59);
  assert.equal(savedEntry.width, 374);
  assert.equal(savedEntry.height, 312);
  assert.equal(savedEntry.color, "#FFF3A3");
  assert.equal(savedEntry.backgroundOpacity, 92);
  assert.equal(savedEntry.textTone, 100);
  assert.equal(savedEntry.windowOpacity, 100);
  assert.equal(savedEntry.useTransparentWindow, true);
  assert.equal(savedEntry.pinMode, "floating");

  // 断言输出的 Markdown 首字符即为 "- [x] 整理周报"，零多余空行、零英文属性残留、逐字节等于原正文
  assert.equal(migrated.cleanedMarkdown, expectedBody);
  assert.ok(migrated.cleanedMarkdown.startsWith("- [x] 整理周报"));
  assert.ok(!migrated.cleanedMarkdown.includes("backgroundOpacity"));
  assert.ok(!migrated.cleanedMarkdown.includes("sticky:"));
  assert.equal(
    fm.splitFrontmatter(migrated.cleanedMarkdown).body,
    fm.splitFrontmatter(sampleWorkStickyNote).body
  );

  // 断言零 Frontmatter 纯净笔记通过 synthesizeFrontmatterFromStateEntry 可 100% 还原外观与几何坐标
  const synthesizedFm = storeMod.synthesizeFrontmatterFromStateEntry(
    savedEntry,
    fm.splitFrontmatter(migrated.cleanedMarkdown).frontmatter
  );
  const appearance = fm.getStickyNoteAppearance(synthesizedFm);
  const geometry = fm.getStickyWindowGeometry(synthesizedFm);
  assert.equal(appearance.color, "#FFF3A3");
  assert.equal(appearance.backgroundOpacity, 92);
  assert.equal(appearance.pinMode, "floating");
  assert.equal(geometry.x, 2301);
  assert.equal(geometry.y, 59);
  assert.equal(geometry.width, 374);
  assert.equal(geometry.height, 312);
});

test("buildNoteFrontmatterForMetadataMode 与 synthesizeFrontmatterFromStateEntry 支持极简中文模式与自定义属性保留", () => {
  const legacyWithCustomTags = [
    "---",
    "tags:",
    "  - 项目A",
    'aliases: ["周报便签"]',
    "sticky: true",
    'color: "#FFF3A3"',
    "backgroundOpacity: 88",
    "pinMode: desktop",
    "x: 640",
    "y: 320",
    "width: 380",
    "height: 290",
    "---",
    "",
    "- [ ] 提交评审"
  ].join("\n");

  const extracted = storeMod.extractStickyStateFromFrontmatter(legacyWithCustomTags);
  assert.ok(extracted);
  assert.equal(extracted.pinMode, "desktop");
  assert.equal(extracted.x, 640);

  // 1) chinese-compact 极简中文属性模式：仅写入 3 项中文属性并完整保留 tags / aliases
  const compactBuilt = storeMod.buildNoteFrontmatterForMetadataMode({
    mode: "chinese-compact",
    entry: extracted,
    existingRawMarkdown: legacyWithCustomTags
  });
  assert.equal(compactBuilt.changed, true);
  assert.ok(compactBuilt.nextRawMarkdown.includes("桌面便签: true"));
  assert.ok(compactBuilt.nextRawMarkdown.includes('便签配色: "#FFF3A3"'));
  assert.ok(compactBuilt.nextRawMarkdown.includes("窗口层级: 贴桌面"));
  assert.ok(compactBuilt.nextRawMarkdown.includes("tags:\n  - 项目A"));
  assert.ok(compactBuilt.nextRawMarkdown.includes('aliases: ["周报便签"]'));
  assert.ok(!compactBuilt.nextRawMarkdown.includes("backgroundOpacity"));
  assert.ok(!compactBuilt.nextRawMarkdown.includes("x: 640"));
  assert.equal(
    fm.splitFrontmatter(compactBuilt.nextRawMarkdown).body,
    "- [ ] 提交评审"
  );

  // 再次对已处于目标状态的文本调用，changed 必须为 false（幂等不重复写盘）
  const compactAgain = storeMod.buildNoteFrontmatterForMetadataMode({
    mode: "chinese-compact",
    entry: extracted,
    existingRawMarkdown: compactBuilt.nextRawMarkdown
  });
  assert.equal(compactAgain.changed, false);

  // 用户在笔记顶部手动把『便签配色』改成『樱花粉』时，synthesizeFrontmatterFromStateEntry 优先采用用户显式覆盖值并保留旁路 x/y
  const userEditedFm = fm.splitFrontmatter(
    compactBuilt.nextRawMarkdown.replace('"#FFF3A3"', "樱花粉")
  ).frontmatter;
  const mergedFm = storeMod.synthesizeFrontmatterFromStateEntry(
    extracted,
    userEditedFm
  );
  assert.equal(fm.getStickyNoteAppearance(mergedFm).color, "#FFD9E6");
  assert.equal(fm.getStickyNoteAppearance(mergedFm).backgroundOpacity, 88);
  assert.equal(fm.getStickyWindowGeometry(mergedFm).x, 640);

  // 2) 切回 sidecar 纯净模式：剥离中文便签属性，仅保留用户自有 tags / aliases
  const sidecarBuilt = storeMod.buildNoteFrontmatterForMetadataMode({
    mode: "sidecar",
    entry: extracted,
    existingRawMarkdown: compactBuilt.nextRawMarkdown
  });
  assert.equal(sidecarBuilt.changed, true);
  assert.ok(!sidecarBuilt.nextRawMarkdown.includes("桌面便签"));
  assert.ok(!sidecarBuilt.nextRawMarkdown.includes("便签配色"));
  assert.ok(!sidecarBuilt.nextRawMarkdown.includes("窗口层级"));
  assert.ok(sidecarBuilt.nextRawMarkdown.includes("tags:\n  - 项目A"));
  assert.ok(sidecarBuilt.nextRawMarkdown.includes('aliases: ["周报便签"]'));
  assert.equal(
    fm.splitFrontmatter(sidecarBuilt.nextRawMarkdown).body,
    "- [ ] 提交评审"
  );

  // 3) P0-3 守卫：普通笔记含通用 title/color/width/height/层级 属性（即使旁路已标记 sticky: true），绝不误删用户自有属性
  const nonStickySlideNote = [
    "---",
    "title: 演示文稿",
    "color: blue",
    "width: 1200",
    "height: 800",
    "层级: 一级",
    "---",
    "# 第一页"
  ].join("\n");
  const skipped = storeMod.migrateMarkdownStickyFrontmatterToSidecar({
    rawMarkdown: nonStickySlideNote,
    existingEntry: { sticky: true, color: "#FFF3A3" }
  });
  assert.equal(skipped.hadStickyFrontmatter, false);
  assert.equal(skipped.changed, false);
  assert.equal(skipped.extractedEntry, null);
  assert.equal(skipped.cleanedMarkdown, nonStickySlideNote);

  const sidecarNormalGuard = storeMod.buildNoteFrontmatterForMetadataMode({
    mode: "sidecar",
    entry: { sticky: true, color: "#FFF3A3", pinMode: "top" },
    existingRawMarkdown: nonStickySlideNote
  });
  assert.equal(sidecarNormalGuard.changed, false);
  assert.equal(sidecarNormalGuard.nextRawMarkdown, nonStickySlideNote);

  const compactNormalGuard = storeMod.buildNoteFrontmatterForMetadataMode({
    mode: "chinese-compact",
    entry: { sticky: true, color: "#FFF3A3", pinMode: "desktop" },
    existingRawMarkdown: nonStickySlideNote
  });
  assert.equal(compactNormalGuard.changed, true);
  assert.ok(compactNormalGuard.nextRawMarkdown.includes("桌面便签: true"));
  assert.ok(compactNormalGuard.nextRawMarkdown.includes("color: blue"));
  assert.ok(compactNormalGuard.nextRawMarkdown.includes("width: 1200"));
  assert.ok(compactNormalGuard.nextRawMarkdown.includes("height: 800"));
  assert.ok(compactNormalGuard.nextRawMarkdown.includes("层级: 一级"));

  // 仅包含插件专属技术键（如 backgroundOpacity）的旧便签仍正常识别并迁移
  const techOnlySticky = [
    "---",
    "backgroundOpacity: 85",
    "pinMode: top",
    'color: "#D9EFFF"',
    "---",
    "- [ ] 整理周报"
  ].join("\n");
  const techMigrated = storeMod.migrateMarkdownStickyFrontmatterToSidecar({
    rawMarkdown: techOnlySticky,
    mode: "sidecar"
  });
  assert.equal(techMigrated.hadStickyFrontmatter, true);
  assert.equal(techMigrated.changed, true);
  assert.equal(techMigrated.cleanedMarkdown, "- [ ] 整理周报");
  assert.equal(techMigrated.extractedEntry?.backgroundOpacity, 85);
  assert.equal(techMigrated.extractedEntry?.pinMode, "top");
});

test("P1-4 回归：StickyStateMemoryCache 写前强制 statSync 校验重读，绝不抹除外部进程（如 WPF 端）新写入的便签条目", async (t) => {
  const tmpRoot = createTempDir();
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const stateFilePath = path.join(tmpRoot, "sticky-state.json");
  const cache = new storeMod.StickyStateMemoryCache(250);
  cache.setFilePath(stateFilePath);

  // 1. 插件端先写入便签 A
  cache.upsert("工作便签.md", {
    sticky: true,
    color: "#FFF3A3",
    x: 100,
    y: 120,
    width: 340,
    height: 280
  });

  // 2. 紧接着（远小于 250ms 节流窗且仅 0 次读操作），外部 WPF 进程直接向磁盘追加便签 B
  storeMod.upsertStickyNoteState(stateFilePath, "外部新建便签.md", {
    sticky: true,
    color: "#D9EFFF",
    pinMode: "desktop",
    x: 680,
    y: 220
  });

  // 3. 插件端立刻更新便签 A 的坐标 -> 写前强制 statSync 感知变化并重读合并，绝不抹除便签 B
  cache.upsert("工作便签.md", { x: 180, y: 160 });

  const afterUpsert = storeMod.readStickyStateFile(stateFilePath);
  assert.equal(
    storeMod.getStickyNoteStateEntry(afterUpsert, "工作便签.md")?.x,
    180
  );
  assert.equal(
    storeMod.getStickyNoteStateEntry(afterUpsert, "外部新建便签.md")?.x,
    680
  );
  assert.equal(
    storeMod.getStickyNoteStateEntry(afterUpsert, "外部新建便签.md")?.pinMode,
    "desktop"
  );

  // 4. 外部进程再写入便签 C -> 插件端执行 rename/remove 同样完整保留便签 C
  storeMod.upsertStickyNoteState(stateFilePath, "外部便签C.md", {
    sticky: true,
    color: "#DFF5CF",
    x: 900,
    y: 300
  });
  assert.equal(cache.rename("工作便签.md", "归档/工作便签.md"), true);
  const afterRename = storeMod.readStickyStateFile(stateFilePath);
  assert.ok(storeMod.getStickyNoteStateEntry(afterRename, "归档/工作便签.md"));
  assert.equal(
    storeMod.getStickyNoteStateEntry(afterRename, "外部便签C.md")?.x,
    900
  );

  storeMod.upsertStickyNoteState(stateFilePath, "外部便签D.md", {
    sticky: true,
    color: "#FFD9E6",
    x: 1020,
    y: 360
  });
  assert.equal(cache.remove("归档/工作便签.md"), true);
  const afterRemove = storeMod.readStickyStateFile(stateFilePath);
  assert.equal(
    storeMod.getStickyNoteStateEntry(afterRemove, "归档/工作便签.md"),
    null
  );
  assert.equal(
    storeMod.getStickyNoteStateEntry(afterRemove, "外部便签D.md")?.x,
    1020
  );

  // 5. 纯时间节流读刷新验证（无需 1024 次读，超过 statThrottleMs 后单次读取即刻看到外部写入）
  const fastReadCache = new storeMod.StickyStateMemoryCache(20);
  fastReadCache.setFilePath(stateFilePath);
  assert.equal(fastReadCache.getEntry("稍后外部新增.md"), null);

  storeMod.upsertStickyNoteState(stateFilePath, "稍后外部新增.md", {
    sticky: true,
    color: "#FFF3A3",
    x: 420,
    y: 180
  });

  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(fastReadCache.getEntry("稍后外部新增.md")?.x, 420);
});
