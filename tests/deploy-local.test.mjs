import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import {
  DEFAULT_SOURCE_DIR,
  LOCAL_DEPLOY_CONFIG_FILENAME,
  OPTIONAL_RELEASE_FILES,
  PROTECTED_USER_FILES,
  REQUIRED_RELEASE_FILES,
  computeFileIntegrity,
  deployPluginToTargets,
  loadLocalDeployConfigVaults,
  migrateVaultLegacyStickyNotes,
  parseDeployCliArgs,
  parseVaultListEnv,
  resolveConfiguredDeployTargets,
  resolveDeployTarget
} from "../scripts/deploy-local.mjs";
import { loadTsModule } from "./load-src.mjs";

const fm = await loadTsModule("src/frontmatter.ts");
const DEPLOY_SCRIPT_PATH = path.join(DEFAULT_SOURCE_DIR, "scripts", "deploy-local.mjs");

/**
 * 在临时目录中构造完整的模拟构建源目录（含 standalone/、.ico 图标以及干扰用的伪造 data.json / sticky-state.json）
 */
function createMockBuildSource(baseTmpDir, { includeIco = true, includeMainJs = true } = {}) {
  const sourceDir = path.join(baseTmpDir, "mock-source");
  fs.mkdirSync(path.join(sourceDir, "standalone"), { recursive: true });

  if (includeMainJs) {
    fs.writeFileSync(
      path.join(sourceDir, "main.js"),
      "// sticky-popout-notes v0.9.0 production bundle\nmodule.exports = {};\n",
      "utf8"
    );
  }
  fs.writeFileSync(
    path.join(sourceDir, "manifest.json"),
    JSON.stringify(
      {
        id: "sticky-popout-notes",
        name: "桌面透明便签",
        version: "0.9.0",
        minAppVersion: "1.5.0",
        isDesktopOnly: true
      },
      null,
      2
    ),
    "utf8"
  );
  fs.writeFileSync(
    path.join(sourceDir, "styles.css"),
    ".sticky-card { border-radius: 12px; }\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(sourceDir, "versions.json"),
    JSON.stringify(
      { "0.6.9": "1.5.0", "0.7.0": "1.5.0", "0.8.0": "1.5.0", "0.9.0": "1.5.0" },
      null,
      2
    ),
    "utf8"
  );
  fs.writeFileSync(
    path.join(sourceDir, "standalone", "launch-sticky.mjs"),
    "export function launch() { return true; }\n",
    "utf8"
  );
  // 模拟带 UTF-8 BOM 的 PowerShell 独立常驻脚本
  const psContent = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from("# sticky-desktop.ps1 v0.9.0\nWrite-Output 'ok'\r\n", "utf8")
  ]);
  fs.writeFileSync(path.join(sourceDir, "standalone", "sticky-desktop.ps1"), psContent);

  if (includeIco) {
    const icoBytes = Buffer.from([
      0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10,
      0x00, 0x00, 0x01, 0x00, 0x20, 0x00, 0x08, 0x00,
      0x00, 0x00, 0x16, 0x00, 0x00, 0x00, 0x89, 0x50,
      0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
    ]);
    fs.writeFileSync(path.join(sourceDir, "standalone", "sticky-note.ico"), icoBytes);
  }

  // 故意在源目录放置伪造的 data.json 与 sticky-state.json，验证部署脚本绝不会将其覆盖或复制到任何目标库！
  fs.writeFileSync(
    path.join(sourceDir, "data.json"),
    JSON.stringify({ poisoned: true }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(sourceDir, "sticky-state.json"),
    JSON.stringify({ version: 1, notes: { "poisoned.md": { sticky: true } } }),
    "utf8"
  );

  return sourceDir;
}

test("受保护用户文件清单、发布文件列表、CLI 参数解析与目标库路径归一化符合 v0.9.0 规范", () => {
  assert.equal(LOCAL_DEPLOY_CONFIG_FILENAME, ".deploy-local.json");
  assert.deepEqual(PROTECTED_USER_FILES, ["data.json", "sticky-state.json"]);
  assert.ok(REQUIRED_RELEASE_FILES.includes("main.js"));
  assert.ok(REQUIRED_RELEASE_FILES.includes("standalone/launch-sticky.mjs"));
  assert.ok(REQUIRED_RELEASE_FILES.includes("standalone/sticky-desktop.ps1"));
  assert.ok(OPTIONAL_RELEASE_FILES.includes("standalone/sticky-note.ico"));

  const tmpRoot = path.join(os.tmpdir(), "sticky-resolve-check");
  const sampleVault = path.join(tmpRoot, "SampleNotesVault");
  const workVault = path.join(tmpRoot, "WorkVault");
  const customConfig = path.join(tmpRoot, "custom-deploy.json");

  const parsedCli = parseDeployCliArgs([
    "--migrate-sticky-frontmatter",
    "--dry-run",
    "--config",
    customConfig,
    "--vault",
    sampleVault
  ]);
  assert.equal(parsedCli.migrateStickyFrontmatter, true);
  assert.equal(parsedCli.dryRun, true);
  assert.equal(parsedCli.configFile, path.resolve(customConfig));
  assert.deepEqual(parsedCli.targets, [sampleVault]);

  const expectedPluginDir = path.join(
    sampleVault,
    ".obsidian",
    "plugins",
    "sticky-popout-notes"
  );

  assert.equal(resolveDeployTarget(sampleVault).pluginDir, expectedPluginDir);
  assert.equal(resolveDeployTarget(sampleVault).vaultRoot, sampleVault);
  assert.equal(resolveDeployTarget(expectedPluginDir).pluginDir, expectedPluginDir);
  assert.equal(resolveDeployTarget(expectedPluginDir).vaultRoot, sampleVault);
  assert.equal(
    resolveDeployTarget(path.join(sampleVault, ".obsidian")).pluginDir,
    expectedPluginDir
  );
  assert.equal(
    resolveDeployTarget(path.join(sampleVault, ".obsidian", "plugins")).pluginDir,
    expectedPluginDir
  );

  assert.deepEqual(
    parseVaultListEnv(` "${sampleVault}" ; ${workVault} , "${path.join(tmpRoot, "Team Vault")}" `),
    [sampleVault, workVault, path.join(tmpRoot, "Team Vault")]
  );
});

test("部署目标解析优先级：CLI --vault > STICKY_DEPLOY_VAULTS > .deploy-local.json，未配置时输出清晰中文指引", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-deploy-config-"));
  try {
    const sourceDir = createMockBuildSource(tmpDir, { includeIco: true });
    const cliVault = path.join(tmpDir, "CliVault");
    const envVault = path.join(tmpDir, "EnvVault");
    const cfgVaultA = path.join(tmpDir, "SampleNotesVault");
    const cfgVaultB = path.join(tmpDir, "WorkVault");
    for (const dir of [cliVault, envVault, cfgVaultA, cfgVaultB]) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // 1. 三者均未配置：返回 none 并抛出清晰中文配置指引
    const noneResolved = resolveConfiguredDeployTargets({ sourceDir, env: {} });
    assert.equal(noneResolved.source, "none");
    assert.deepEqual(noneResolved.targets, []);
    assert.throws(
      () => deployPluginToTargets({ sourceDir, env: {}, silent: true }),
      (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        assert.match(msg, /未检测到任何部署目标 Obsidian 库/);
        assert.match(msg, /STICKY_DEPLOY_VAULTS/);
        assert.match(msg, /\.deploy-local\.json/);
        assert.match(msg, /--vault/);
        return true;
      }
    );

    // 2. 写入本地 .deploy-local.json 后自动按配置文件部署
    const configPath = path.join(sourceDir, LOCAL_DEPLOY_CONFIG_FILENAME);
    fs.writeFileSync(
      configPath,
      JSON.stringify({ vaults: [cfgVaultA, cfgVaultB] }, null, 2),
      "utf8"
    );
    assert.deepEqual(loadLocalDeployConfigVaults(configPath), [cfgVaultA, cfgVaultB]);

    const configOnly = resolveConfiguredDeployTargets({ sourceDir, env: {} });
    assert.equal(configOnly.source, "config");
    assert.deepEqual(configOnly.targets, [cfgVaultA, cfgVaultB]);

    const cfgDeployResult = deployPluginToTargets({ sourceDir, env: {}, silent: true });
    assert.equal(cfgDeployResult.ok, true);
    assert.equal(cfgDeployResult.targetSource, "config");
    assert.equal(cfgDeployResult.deployedCount, 2);
    assert.equal(
      fs.existsSync(
        path.join(cfgVaultA, ".obsidian", "plugins", "sticky-popout-notes", "main.js")
      ),
      true
    );
    assert.equal(
      fs.existsSync(
        path.join(cfgVaultB, ".obsidian", "plugins", "sticky-popout-notes", "main.js")
      ),
      true
    );

    // 3. STICKY_DEPLOY_VAULTS 优先于 .deploy-local.json
    const envWins = resolveConfiguredDeployTargets({
      sourceDir,
      env: { STICKY_DEPLOY_VAULTS: envVault }
    });
    assert.equal(envWins.source, "env");
    assert.deepEqual(envWins.targets, [envVault]);

    // 4. CLI --vault 优先级最高，覆盖环境变量与 .deploy-local.json
    const cliWins = resolveConfiguredDeployTargets({
      sourceDir,
      targets: [cliVault],
      env: { STICKY_DEPLOY_VAULTS: envVault }
    });
    assert.equal(cliWins.source, "cli");
    assert.deepEqual(cliWins.targets, [cliVault]);

    // 5. .deploy-local.json 格式错误时抛出清晰中文提示
    const badJsonPath = path.join(tmpDir, "broken-deploy-local.json");
    fs.writeFileSync(badJsonPath, "{ invalid json", "utf8");
    assert.throws(
      () => loadLocalDeployConfigVaults(badJsonPath),
      /不是合法的 JSON/
    );

    const badSchemaPath = path.join(tmpDir, "bad-schema-deploy-local.json");
    fs.writeFileSync(badSchemaPath, JSON.stringify({ vaults: "not-an-array" }), "utf8");
    assert.throws(
      () => loadLocalDeployConfigVaults(badSchemaPath),
      /必须包含字符串数组字段 "vaults"/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("多库完整同步：校验全部发布文件 SHA-256 一致性，并 100% 双重保护已有 data.json 与 sticky-state.json", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-deploy-dual-"));
  try {
    const sourceDir = createMockBuildSource(tmpDir, { includeIco: true });

    // 模拟库 1：SampleNotesVault 已有插件目录、旧版 main.js 以及用户本地 data.json 与 sticky-state.json
    const sampleVault = path.join(tmpDir, "SampleNotesVault");
    const samplePluginDir = path.join(
      sampleVault,
      ".obsidian",
      "plugins",
      "sticky-popout-notes"
    );
    fs.mkdirSync(samplePluginDir, { recursive: true });
    fs.writeFileSync(path.join(samplePluginDir, "main.js"), "// old v0.8.0", "utf8");

    const userConfigPayload = JSON.stringify(
      {
        stickyNotesFolder: "每日速记",
        noteMetadataMode: "sidecar",
        defaultPinMode: "desktop",
        openNotePaths: ["项目便签.md", "灵感记录.md"]
      },
      null,
      2
    );
    const sampleDataJsonPath = path.join(samplePluginDir, "data.json");
    fs.writeFileSync(sampleDataJsonPath, userConfigPayload, "utf8");
    const dataJsonBefore = computeFileIntegrity(sampleDataJsonPath);

    const userStickyStatePayload = JSON.stringify(
      {
        version: 1,
        notes: {
          "项目便签.md": {
            sticky: true,
            color: "#FFF3A3",
            backgroundOpacity: 92,
            pinMode: "desktop",
            x: 1200,
            y: 80,
            width: 360,
            height: 300
          }
        }
      },
      null,
      2
    );
    const sampleStickyStatePath = path.join(samplePluginDir, "sticky-state.json");
    fs.writeFileSync(sampleStickyStatePath, userStickyStatePayload, "utf8");
    const stickyStateBefore = computeFileIntegrity(sampleStickyStatePath);

    // 模拟库 2：WorkVault 仅存在库根目录（尚未创建 data.json 与 sticky-state.json）
    const workVault = path.join(tmpDir, "WorkVault");
    fs.mkdirSync(workVault, { recursive: true });
    const workPluginDir = path.join(
      workVault,
      ".obsidian",
      "plugins",
      "sticky-popout-notes"
    );

    const logs = [];
    const result = deployPluginToTargets({
      sourceDir,
      targets: [samplePluginDir, workVault],
      logger: {
        log: (msg) => logs.push(msg),
        warn: (msg) => logs.push(msg),
        error: (msg) => logs.push(msg)
      }
    });

    assert.equal(result.ok, true);
    assert.equal(result.version, "0.9.0");
    assert.equal(result.targetSource, "cli");
    assert.equal(result.deployedCount, 2);
    assert.equal(result.skippedCount, 0);
    assert.equal(result.errorCount, 0);
    assert.equal(result.sourceFiles.length, 7);

    const expectedSyncedFiles = [
      "main.js",
      "manifest.json",
      "styles.css",
      "versions.json",
      "standalone/launch-sticky.mjs",
      "standalone/sticky-desktop.ps1",
      "standalone/sticky-note.ico"
    ];

    for (const targetPluginDir of [samplePluginDir, workPluginDir]) {
      for (const relFile of expectedSyncedFiles) {
        const srcFile = path.join(sourceDir, ...relFile.split("/"));
        const destFile = path.join(targetPluginDir, ...relFile.split("/"));
        assert.equal(fs.existsSync(destFile), true, `Expected ${destFile} to exist`);

        const srcIntegrity = computeFileIntegrity(srcFile);
        const destIntegrity = computeFileIntegrity(destFile);
        assert.equal(destIntegrity.bytes, srcIntegrity.bytes);
        assert.equal(destIntegrity.sha256, srcIntegrity.sha256);
      }
    }

    // 核心安全断言 1：SampleNotesVault 原有的 data.json 与 sticky-state.json 字节数与 SHA-256 均 100% 零变化
    const dataJsonAfter = computeFileIntegrity(sampleDataJsonPath);
    assert.equal(dataJsonAfter.bytes, dataJsonBefore.bytes);
    assert.equal(dataJsonAfter.sha256, dataJsonBefore.sha256);
    assert.equal(fs.readFileSync(sampleDataJsonPath, "utf8"), userConfigPayload);
    assert.equal(result.targets[0].dataJsonExisted, true);
    assert.equal(result.targets[0].dataJsonPreserved, true);

    const stickyStateAfter = computeFileIntegrity(sampleStickyStatePath);
    assert.equal(stickyStateAfter.bytes, stickyStateBefore.bytes);
    assert.equal(stickyStateAfter.sha256, stickyStateBefore.sha256);
    assert.equal(fs.readFileSync(sampleStickyStatePath, "utf8"), userStickyStatePayload);
    assert.equal(result.targets[0].stickyStateExisted, true);
    assert.equal(result.targets[0].stickyStatePreserved, true);

    // 核心安全断言 2：未装过插件的 WorkVault 绝不会被塞入源目录里的伪造 data.json 或 sticky-state.json
    assert.equal(fs.existsSync(path.join(workPluginDir, "data.json")), false);
    assert.equal(fs.existsSync(path.join(workPluginDir, "sticky-state.json")), false);
    assert.equal(result.targets[1].dataJsonExisted, false);
    assert.equal(result.targets[1].stickyStateExisted, false);

    // 汇总表日志清晰包含双重保护标记
    const combinedLog = logs.join("\n");
    assert.match(combinedLog, /SHA-256 OK/);
    assert.match(combinedLog, /data\.json PRESERVED/);
    assert.match(combinedLog, /sticky-state\.json PRESERVED/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("migrateVaultLegacyStickyNotes：无损迁移旧版英文属性样本、保留自定义 tags、零改动普通笔记与强制字节安全校验", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-migrate-legacy-"));
  try {
    const vaultRoot = path.join(tmpDir, "SampleNotesVault");
    const pluginDir = path.join(vaultRoot, ".obsidian", "plugins", "sticky-popout-notes");
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(path.join(vaultRoot, "项目文档"), { recursive: true });
    fs.mkdirSync(path.join(vaultRoot, ".trash"), { recursive: true });
    fs.mkdirSync(path.join(vaultRoot, "node_modules", "pkg"), { recursive: true });

    // 预先在 sticky-state.json 放入另一篇纯净便签状态，验证迁移是无损合并而非清空覆盖
    const stateFilePath = path.join(pluginDir, "sticky-state.json");
    fs.writeFileSync(
      stateFilePath,
      JSON.stringify(
        {
          version: 1,
          notes: {
            "已有纯净便签.md": {
              sticky: true,
              color: "#DFF5CF",
              pinMode: "top",
              x: 80,
              y: 90
            }
          }
        },
        null,
        2
      ),
      "utf8"
    );

    // 样本 1：14 行旧版英文 YAML 属性块 + CRLF 待办正文（通用虚构样本）
    const workNoteBody = [
      "- [x] 整理本周迭代进度",
      "",
      "- [ ] 核对发布清单与版本号",
      "- [ ] 补充跨平台自动化测试覆盖率说明",
      "- [ ] 阅读规范文档 [example.com/docs](https://example.com/docs) #工程规范",
      "- [ ] "
    ].join("\r\n");
    const workNoteRaw =
      [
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
        "width: 360",
        "height: 300",
        "x: 1280",
        "y: 72",
        "---"
      ].join("\r\n") +
      "\r\n" +
      workNoteBody;
    const workNotePath = path.join(vaultRoot, "项目便签.md");
    fs.writeFileSync(workNotePath, workNoteRaw, "utf8");

    // 样本 2：子目录中既含旧版英文便签技术属性、又含用户自定义 tags / aliases / created 的混合笔记
    const taggedNoteBody = "# 冲刺计划\n\n- [ ] 完成发布前自检\n- [x] 验证旁路存储兼容\n";
    const taggedNoteRaw =
      [
        "---",
        "tags:",
        "  - 计划",
        "  - 桌面便签",
        "sticky: true",
        'color: "#D9EFFF"',
        "backgroundOpacity: 85",
        "pinMode: desktop",
        "x: -1200",
        "y: 128",
        "width: 410",
        "height: 300",
        'aliases: ["冲刺便签"]',
        "created: 2026-12-29",
        "---",
        ""
      ].join("\n") +
      "\n" +
      taggedNoteBody;
    const taggedNotePath = path.join(vaultRoot, "项目文档", "冲刺便签.md");
    fs.writeFileSync(taggedNotePath, taggedNoteRaw, "utf8");

    // 样本 3A：无 Frontmatter 普通笔记
    const plainNotePath = path.join(vaultRoot, "采购清单.md");
    const plainNoteRaw = "- [ ] 准备会议白板笔\n- [ ] **补充打印纸**";
    fs.writeFileSync(plainNotePath, plainNoteRaw, "utf8");
    const plainIntegrityBefore = computeFileIntegrity(plainNotePath);

    // 样本 3B：含普通 YAML Frontmatter（含同名非便签属性 width），但未标记 sticky: true
    const nonStickyYamlPath = path.join(vaultRoot, "普通文章.md");
    const nonStickyYamlRaw = [
      "---",
      "title: 架构笔记",
      "tags: [reading]",
      "width: 960",
      "---",
      "",
      "普通长文内容，绝不可被当作便签剥离属性！"
    ].join("\n");
    fs.writeFileSync(nonStickyYamlPath, nonStickyYamlRaw, "utf8");
    const nonStickyIntegrityBefore = computeFileIntegrity(nonStickyYamlPath);

    // 样本 3C：位于 .trash 和 node_modules 排除目录中的旧便签（绝不可被扫描修改）
    const trashedStickyPath = path.join(vaultRoot, ".trash", "回收站便签.md");
    fs.writeFileSync(trashedStickyPath, workNoteRaw, "utf8");
    const trashedIntegrityBefore = computeFileIntegrity(trashedStickyPath);

    const nodeModStickyPath = path.join(vaultRoot, "node_modules", "pkg", "README.md");
    fs.writeFileSync(nodeModStickyPath, workNoteRaw, "utf8");

    // 先验证强制字节安全校验熔断机制：若任何异常导致剥离后 body 发生 1 字节偏差，立即中止抛错且绝不写盘！
    const workIntegrityBeforeAbort = computeFileIntegrity(workNotePath);
    assert.throws(
      () =>
        migrateVaultLegacyStickyNotes(vaultRoot, {
          _transformCleanedMarkdownForTest: (cleaned) => `${cleaned} `
        }),
      /CRITICAL safety check failed/
    );
    assert.deepEqual(
      computeFileIntegrity(workNotePath),
      workIntegrityBeforeAbort,
      "熔断中止时磁盘原文件必须 100% 未被修改"
    );

    // 正式执行无损迁移
    const migResult = migrateVaultLegacyStickyNotes(vaultRoot);
    assert.equal(migResult.ok, true);
    assert.equal(migResult.scannedCount, 4);
    assert.equal(migResult.migratedCount, 2);
    assert.equal(migResult.untouchedCount, 2);

    // 校验样本 1：『项目便签.md』14 行英文 YAML 头部已彻底移除，正文首字符即为 "- [x] 整理本周迭代进度" 且逐字节一致
    const workNoteAfter = fs.readFileSync(workNotePath, "utf8");
    assert.equal(workNoteAfter.startsWith("- [x] 整理本周迭代进度"), true);
    assert.equal(workNoteAfter.includes("---"), false);
    assert.deepEqual(
      Buffer.from(fm.splitFrontmatter(workNoteAfter).body, "utf8"),
      Buffer.from(fm.splitFrontmatter(workNoteRaw).body, "utf8")
    );
    assert.deepEqual(Buffer.from(workNoteAfter, "utf8"), Buffer.from(workNoteBody, "utf8"));

    // 校验样本 2：『项目文档/冲刺便签.md』剥离全部英文便签属性，同时完整保留 tags / aliases / created 且正文逐字节一致
    const taggedNoteAfter = fs.readFileSync(taggedNotePath, "utf8");
    assert.equal(taggedNoteAfter.includes("sticky:"), false);
    assert.equal(taggedNoteAfter.includes("backgroundOpacity:"), false);
    assert.equal(taggedNoteAfter.includes("pinMode:"), false);
    assert.equal(taggedNoteAfter.includes("  - 计划"), true);
    assert.equal(taggedNoteAfter.includes('aliases: ["冲刺便签"]'), true);
    assert.equal(taggedNoteAfter.includes("created: 2026-12-29"), true);
    assert.deepEqual(
      Buffer.from(fm.splitFrontmatter(taggedNoteAfter).body, "utf8"),
      Buffer.from(fm.splitFrontmatter(taggedNoteRaw).body, "utf8")
    );

    // 校验样本 3：普通笔记与 .trash 排除目录文件零字节改动
    assert.deepEqual(computeFileIntegrity(plainNotePath), plainIntegrityBefore);
    assert.deepEqual(computeFileIntegrity(nonStickyYamlPath), nonStickyIntegrityBefore);
    assert.deepEqual(computeFileIntegrity(trashedStickyPath), trashedIntegrityBefore);

    // 校验 sticky-state.json：原有条目 + 新迁移的 2 篇便签完整无损保存
    const savedState = JSON.parse(fs.readFileSync(stateFilePath, "utf8"));
    assert.equal(savedState.version, 1);
    assert.equal(savedState.notes["已有纯净便签.md"].color, "#DFF5CF");

    const workEntry = savedState.notes["项目便签.md"];
    assert.ok(workEntry);
    assert.equal(workEntry.sticky, true);
    assert.equal(workEntry.color, "#FFF3A3");
    assert.equal(workEntry.backgroundOpacity, 92);
    assert.equal(workEntry.textTone, 100);
    assert.equal(workEntry.windowOpacity, 100);
    assert.equal(workEntry.useTransparentWindow, true);
    assert.equal(workEntry.pinMode, "floating");
    assert.equal(workEntry.width, 360);
    assert.equal(workEntry.height, 300);
    assert.equal(workEntry.x, 1280);
    assert.equal(workEntry.y, 72);

    const taggedEntry = savedState.notes["项目文档/冲刺便签.md"];
    assert.ok(taggedEntry);
    assert.equal(taggedEntry.sticky, true);
    assert.equal(taggedEntry.color, "#D9EFFF");
    assert.equal(taggedEntry.backgroundOpacity, 85);
    assert.equal(taggedEntry.pinMode, "desktop");
    assert.equal(taggedEntry.x, -1200);
    assert.equal(taggedEntry.y, 128);
    assert.equal(taggedEntry.width, 410);
    assert.equal(taggedEntry.height, 300);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("--dry-run 模式只输出同步计划与迁移预览，绝不创建目录或修改磁盘文件", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-deploy-dryrun-"));
  try {
    const sourceDir = createMockBuildSource(tmpDir, { includeIco: true });

    const sampleVault = path.join(tmpDir, "SampleNotesVault");
    const samplePluginDir = path.join(
      sampleVault,
      ".obsidian",
      "plugins",
      "sticky-popout-notes"
    );
    fs.mkdirSync(samplePluginDir, { recursive: true });
    fs.writeFileSync(path.join(samplePluginDir, "main.js"), "// untouched old main", "utf8");
    fs.writeFileSync(path.join(samplePluginDir, "data.json"), '{"keep":true}', "utf8");
    const legacyMd = "---\nsticky: true\ncolor: \"#FFF3A3\"\nx: 100\ny: 200\n---\n- [ ] 待办事项";
    fs.writeFileSync(path.join(sampleVault, "项目便签.md"), legacyMd, "utf8");

    const cleanVault = path.join(tmpDir, "WorkVault");
    fs.mkdirSync(cleanVault, { recursive: true });

    const result = deployPluginToTargets({
      sourceDir,
      targets: [samplePluginDir, cleanVault],
      dryRun: true,
      migrateStickyFrontmatter: true,
      silent: true
    });

    assert.equal(result.ok, true);
    assert.equal(result.dryRun, true);
    assert.equal(result.deployedCount, 2);
    assert.equal(result.migratedNotesCount, 1);

    // 磁盘未被写入：旧 main.js 与 项目便签.md 保持原样，未生成 sticky-state.json
    assert.equal(
      fs.readFileSync(path.join(samplePluginDir, "main.js"), "utf8"),
      "// untouched old main"
    );
    assert.equal(fs.readFileSync(path.join(sampleVault, "项目便签.md"), "utf8"), legacyMd);
    assert.equal(fs.existsSync(path.join(samplePluginDir, "sticky-state.json")), false);
    assert.equal(fs.existsSync(path.join(samplePluginDir, "standalone")), false);
    assert.equal(fs.existsSync(path.join(cleanVault, ".obsidian")), false);

    const sampleMainAction = result.targets[0].files.find(
      (item) => item.relativePath === "main.js"
    )?.action;
    assert.equal(sampleMainAction, "would-update");

    const cleanMainAction = result.targets[1].files.find(
      (item) => item.relativePath === "main.js"
    )?.action;
    assert.equal(cleanMainAction, "would-create");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("缺失目标库目录时默认优雅打印 [skip] 跳过而不崩溃；开启 --strict 时严格报错阻断", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-deploy-skip-"));
  try {
    const sourceDir = createMockBuildSource(tmpDir, { includeIco: false });

    const existingVault = path.join(tmpDir, "WorkVault");
    fs.mkdirSync(existingVault, { recursive: true });
    const missingVaultPluginDir = path.join(
      tmpDir,
      "MissingSampleVault",
      ".obsidian",
      "plugins",
      "sticky-popout-notes"
    );

    const warnings = [];
    const result = deployPluginToTargets({
      sourceDir,
      targets: [missingVaultPluginDir, existingVault],
      logger: {
        log: () => {},
        warn: (msg) => warnings.push(msg),
        error: () => {}
      }
    });

    assert.equal(result.ok, true);
    assert.equal(result.deployedCount, 1);
    assert.equal(result.skippedCount, 1);
    assert.equal(result.errorCount, 0);
    assert.deepEqual(result.optionalMissingFiles, ["standalone/sticky-note.ico"]);
    assert.equal(result.targets[0].status, "skipped");
    assert.equal(result.targets[1].status, "deployed");
    assert.equal(fs.existsSync(path.join(tmpDir, "MissingSampleVault")), false);
    assert.ok(warnings.some((line) => line.includes("[skip]")));

    assert.throws(
      () =>
        deployPluginToTargets({
          sourceDir,
          targets: [missingVaultPluginDir, existingVault],
          strict: true,
          silent: true
        }),
      /Strict deployment failed/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("缺少必需构建产物 main.js 时给出明确的先运行 npm run build 错误提示", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-deploy-missing-src-"));
  try {
    const incompleteSourceDir = createMockBuildSource(tmpDir, { includeMainJs: false });
    const vaultDir = path.join(tmpDir, "WorkVault");
    fs.mkdirSync(vaultDir, { recursive: true });

    assert.throws(
      () =>
        deployPluginToTargets({
          sourceDir: incompleteSourceDir,
          targets: [vaultDir],
          silent: true
        }),
      /Missing required build\/release file "main\.js"/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI 端到端：支持 .deploy-local.json、STICKY_DEPLOY_VAULTS、--vault、--migrate-sticky-frontmatter 与二次部署双保护", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-deploy-cli-"));
  try {
    const sourceDir = createMockBuildSource(tmpDir, { includeIco: true });
    const vaultA = path.join(tmpDir, "SampleNotesVault");
    const vaultB = path.join(tmpDir, "WorkVault");
    fs.mkdirSync(vaultA, { recursive: true });
    fs.mkdirSync(vaultB, { recursive: true });

    fs.writeFileSync(
      path.join(vaultA, "项目便签.md"),
      "---\nsticky: true\ncolor: \"#FFF3A3\"\nbackgroundOpacity: 92\nx: 1200\ny: 80\nwidth: 360\nheight: 300\n---\n- [x] CLI 迁移验证",
      "utf8"
    );

    // 0. 无任何配置时，CLI 输出清晰中文配置指引并返回非零退出码
    const unconfiguredProc = spawnSync(
      process.execPath,
      [DEPLOY_SCRIPT_PATH, "--source", sourceDir],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          STICKY_DEPLOY_VAULTS: ""
        }
      }
    );
    assert.notEqual(unconfiguredProc.status, 0);
    assert.match(unconfiguredProc.stderr, /未检测到任何部署目标 Obsidian 库/);
    assert.match(unconfiguredProc.stderr, /\.deploy-local\.json/);

    // 1. CLI 通过 STICKY_DEPLOY_VAULTS 执行 --migrate-sticky-frontmatter + --json
    const migrateOut = execFileSync(
      process.execPath,
      [
        DEPLOY_SCRIPT_PATH,
        "--source",
        sourceDir,
        "--migrate-sticky-frontmatter",
        "--json"
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          STICKY_DEPLOY_VAULTS: `${vaultA};${vaultB}`
        }
      }
    );
    const parsedMigrateResult = JSON.parse(migrateOut);
    assert.equal(parsedMigrateResult.ok, true);
    assert.equal(parsedMigrateResult.targetSource, "env");
    assert.equal(parsedMigrateResult.deployedCount, 2);
    assert.equal(parsedMigrateResult.migratedNotesCount, 1);

    const statePathA = path.join(
      vaultA,
      ".obsidian",
      "plugins",
      "sticky-popout-notes",
      "sticky-state.json"
    );
    assert.equal(fs.existsSync(statePathA), true);
    assert.equal(fs.readFileSync(path.join(vaultA, "项目便签.md"), "utf8"), "- [x] CLI 迁移验证");
    const stateIntegrityAfterMigrate = computeFileIntegrity(statePathA);

    // 2. 写入 .deploy-local.json 再次执行常规部署（无环境变量与 --vault），验证从 .deploy-local.json 加载且 sticky-state.json SHA-256 100% 不变
    fs.writeFileSync(
      path.join(sourceDir, LOCAL_DEPLOY_CONFIG_FILENAME),
      JSON.stringify({ vaults: [vaultA, vaultB] }, null, 2),
      "utf8"
    );
    const secondDeployOut = execFileSync(
      process.execPath,
      [DEPLOY_SCRIPT_PATH, "--source", sourceDir, "--json"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          STICKY_DEPLOY_VAULTS: ""
        }
      }
    );
    const parsedSecondResult = JSON.parse(secondDeployOut);
    assert.equal(parsedSecondResult.ok, true);
    assert.equal(parsedSecondResult.targetSource, "config");
    assert.equal(parsedSecondResult.targets[0].stickyStateExisted, true);
    assert.equal(parsedSecondResult.targets[0].stickyStatePreserved, true);
    assert.deepEqual(computeFileIntegrity(statePathA), stateIntegrityAfterMigrate);

    // 3. 测试 CLI --vault + --strict 针对缺失库返回非零退出码
    const missingVault = path.join(tmpDir, "missing-vault");
    const strictProc = spawnSync(
      process.execPath,
      [
        DEPLOY_SCRIPT_PATH,
        "--source",
        sourceDir,
        "--vault",
        missingVault,
        "--strict"
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          STICKY_DEPLOY_VAULTS: ""
        }
      }
    );
    assert.notEqual(strictProc.status, 0);
    assert.match(strictProc.stderr, /FAILED/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
