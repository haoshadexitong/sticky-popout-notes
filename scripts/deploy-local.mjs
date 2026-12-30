import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as vm from "node:vm";

const CURRENT_FILE = fileURLToPath(import.meta.url);
export const DEFAULT_SOURCE_DIR = path.resolve(path.dirname(CURRENT_FILE), "..");
export const PLUGIN_ID = "sticky-popout-notes";

/**
 * 仓库根目录本地专用部署配置文件名（已列入 .gitignore，绝不提交到开源仓库）
 */
export const LOCAL_DEPLOY_CONFIG_FILENAME = ".deploy-local.json";

/**
 * 必需的插件发布与独立常驻套件文件清单
 */
export const REQUIRED_RELEASE_FILES = [
  "main.js",
  "manifest.json",
  "styles.css",
  "versions.json",
  "standalone/launch-sticky.mjs",
  "standalone/sticky-desktop.ps1"
];

/**
 * 可选同步文件（若构建目录存在则自动一并同步并做 SHA-256 校验）
 */
export const OPTIONAL_RELEASE_FILES = [
  "standalone/sticky-note.ico"
];

/**
 * 严禁覆盖或删除的用户本地配置与旁路便签状态文件
 */
export const PROTECTED_USER_FILES = [
  "data.json",
  "sticky-state.json"
];

/**
 * 旧版英文便签技术属性键（用于精准识别需要从 Frontmatter 迁移净化的旧版便签笔记）
 */
export const LEGACY_ENGLISH_STICKY_TECH_KEYS = [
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

const MIGRATION_EXCLUDED_DIR_NAMES = new Set([
  ".obsidian",
  ".trash",
  "node_modules",
  ".git"
]);

let cachedStateModules = null;

/**
 * 按需同步加载 src/frontmatter.ts 与 src/sticky-state-store.ts（内存编译，无磁盘临时缓存竞争）
 */
function loadStateMigrationModules() {
  if (cachedStateModules) {
    return cachedStateModules;
  }

  const req = createRequire(import.meta.url);
  const { buildSync } = req("esbuild");

  const compileTsModule = (relativeSrcPath) => {
    const entry = path.join(DEFAULT_SOURCE_DIR, ...relativeSrcPath.split("/"));
    const built = buildSync({
      entryPoints: [entry],
      bundle: true,
      format: "cjs",
      platform: "node",
      target: "node20",
      external: ["obsidian"],
      write: false
    });
    const code = built.outputFiles[0].text;
    const mod = { exports: {} };
    const localReq = createRequire(entry);
    const wrapper = vm.runInThisContext(
      `(function(exports, require, module, __filename, __dirname) { ${code}\n})`,
      { filename: entry }
    );
    wrapper(mod.exports, localReq, mod, entry, path.dirname(entry));
    return mod.exports;
  };

  cachedStateModules = {
    frontmatter: compileTsModule("src/frontmatter.ts"),
    stateStore: compileTsModule("src/sticky-state-store.ts")
  };
  return cachedStateModules;
}

/**
 * 计算 Buffer 的 SHA-256 十六进制摘要
 * @param {Buffer} buffer
 * @returns {string}
 */
export function computeBufferSha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * 读取磁盘文件并返回字节大小与 SHA-256 哈希
 * @param {string} filePath
 * @returns {{ bytes: number; sha256: string }}
 */
export function computeFileIntegrity(filePath) {
  const buffer = fs.readFileSync(filePath);
  return {
    bytes: buffer.length,
    sha256: computeBufferSha256(buffer)
  };
}

/**
 * 解析环境变量 STICKY_DEPLOY_VAULTS（支持分号或逗号分隔，自动去除包裹引号与空白）
 * @param {string | undefined | null} rawValue
 * @returns {string[]}
 */
export function parseVaultListEnv(rawValue) {
  if (typeof rawValue !== "string" || !rawValue.trim()) {
    return [];
  }
  return rawValue
    .split(/[;,]+/)
    .map((item) => item.trim().replace(/^["']+|["']+$/g, "").trim())
    .filter((item) => item.length > 0);
}

/**
 * 读取本地可选配置文件 `.deploy-local.json` 中的 `vaults` 字符串数组。
 * 若文件不存在则返回空数组；若文件存在但格式非法则抛出清晰的中文错误提示。
 *
 * @param {string} configFilePath
 * @returns {string[]}
 */
export function loadLocalDeployConfigVaults(configFilePath) {
  const resolvedPath = path.resolve(configFilePath);
  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
    return [];
  }

  let parsed;
  try {
    const raw = fs.readFileSync(resolvedPath, "utf8").replace(/^\uFEFF/, "");
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `本地部署配置文件 "${resolvedPath}" 不是合法的 JSON：${detail}`
    );
  }

  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.vaults)) {
    throw new Error(
      `本地部署配置文件 "${resolvedPath}" 必须包含字符串数组字段 "vaults"，例如：{ "vaults": ["C:\\\\Obsidian\\\\MyVault"] }。`
    );
  }

  const vaults = [];
  for (let i = 0; i < parsed.vaults.length; i += 1) {
    const item = parsed.vaults[i];
    if (typeof item !== "string") {
      throw new Error(
        `本地部署配置文件 "${resolvedPath}" 中的 vaults[${i}] 必须为非空路径字符串。`
      );
    }
    const cleaned = item.trim().replace(/^["']+|["']+$/g, "").trim();
    if (cleaned.length > 0) {
      vaults.push(cleaned);
    }
  }

  return vaults;
}

/**
 * 生成未配置部署目标库时的中文配置指引提示（零硬编码个人路径）
 * @param {string} configFilePath
 * @returns {string}
 */
export function formatMissingDeployTargetsGuide(configFilePath) {
  const resolvedConfig = path.resolve(configFilePath);
  return [
    "未检测到任何部署目标 Obsidian 库。请通过以下任一方式配置目标库（按优先级从高到低生效）：",
    "  1. 命令行参数 --vault（可重复传入多个库）：",
    '     node scripts/deploy-local.mjs --vault "C:\\Obsidian\\MyVault"',
    "  2. 环境变量 STICKY_DEPLOY_VAULTS（支持分号 ; 或逗号 , 分隔）：",
    '     PowerShell: $env:STICKY_DEPLOY_VAULTS = "C:\\Obsidian\\MyVault;D:\\Notes\\WorkVault"',
    '     Bash/Zsh:   export STICKY_DEPLOY_VAULTS="/path/to/MyVault,/path/to/WorkVault"',
    "  3. 本地配置文件（已加入 .gitignore，绝不会提交至公开仓库）：",
    `     创建 ${resolvedConfig}，写入：`,
    "     {",
    '       "vaults": [',
    '         "C:\\\\Obsidian\\\\MyVault",',
    '         "D:\\\\Notes\\\\WorkVault"',
    "       ]",
    "     }"
  ].join("\n");
}

/**
 * 按优先级解析部署目标库列表：
 * 1. CLI --vault / options.targets / options.vaults
 * 2. 环境变量 STICKY_DEPLOY_VAULTS
 * 3. 本地可选配置文件 .deploy-local.json（读取 vaults 数组）
 *
 * @param {object} [options]
 * @param {string[]} [options.targets]
 * @param {string[]} [options.vaults]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {string} [options.configFile]
 * @param {string} [options.sourceDir]
 * @returns {{ targets: string[]; source: "cli" | "env" | "config" | "none"; configPath: string }}
 */
export function resolveConfiguredDeployTargets(options = {}) {
  const sourceDir = path.resolve(options.sourceDir ?? DEFAULT_SOURCE_DIR);
  const configPath = options.configFile
    ? path.resolve(options.configFile)
    : path.join(sourceDir, LOCAL_DEPLOY_CONFIG_FILENAME);
  const env = options.env ?? process.env;

  const explicitTargets =
    Array.isArray(options.targets) && options.targets.length > 0
      ? options.targets
      : Array.isArray(options.vaults) && options.vaults.length > 0
        ? options.vaults
        : null;

  if (explicitTargets) {
    return { targets: explicitTargets, source: "cli", configPath };
  }

  const envTargets = parseVaultListEnv(env?.STICKY_DEPLOY_VAULTS);
  if (envTargets.length > 0) {
    return { targets: envTargets, source: "env", configPath };
  }

  const configTargets = loadLocalDeployConfigVaults(configPath);
  if (configTargets.length > 0) {
    return { targets: configTargets, source: "config", configPath };
  }

  return { targets: [], source: "none", configPath };
}

/**
 * 将输入的库路径或插件目录统一解析为 { input, vaultRoot, pluginDir }
 * 支持传入：
 * 1. <vaultRoot>/.obsidian/plugins/<pluginId>
 * 2. <vaultRoot>/.obsidian/plugins
 * 3. <vaultRoot>/.obsidian
 * 4. <vaultRoot>
 *
 * @param {string} rawTarget
 * @param {string} [pluginId]
 * @returns {{ input: string; vaultRoot: string; pluginDir: string }}
 */
export function resolveDeployTarget(rawTarget, pluginId = PLUGIN_ID) {
  if (typeof rawTarget !== "string" || !rawTarget.trim()) {
    throw new Error("Deploy target path must be a non-empty string.");
  }

  const trimmed = rawTarget.trim().replace(/^["']+|["']+$/g, "");
  const resolved = path.resolve(trimmed);
  const base = path.basename(resolved).toLowerCase();
  const parent = path.dirname(resolved);
  const parentBase = path.basename(parent).toLowerCase();
  const grandParent = path.dirname(parent);
  const grandParentBase = path.basename(grandParent).toLowerCase();

  if (parentBase === "plugins" && grandParentBase === ".obsidian") {
    return {
      input: rawTarget,
      vaultRoot: path.dirname(grandParent),
      pluginDir: resolved
    };
  }

  if (base === "plugins" && parentBase === ".obsidian") {
    return {
      input: rawTarget,
      vaultRoot: path.dirname(parent),
      pluginDir: path.join(resolved, pluginId)
    };
  }

  if (base === ".obsidian") {
    return {
      input: rawTarget,
      vaultRoot: parent,
      pluginDir: path.join(resolved, "plugins", pluginId)
    };
  }

  return {
    input: rawTarget,
    vaultRoot: resolved,
    pluginDir: path.join(resolved, ".obsidian", "plugins", pluginId)
  };
}

/**
 * 解析命令行参数
 * @param {string[]} argv
 */
export function parseDeployCliArgs(argv) {
  const targets = [];
  let sourceDir = DEFAULT_SOURCE_DIR;
  let configFile = null;
  let dryRun = false;
  let strict = false;
  let json = false;
  let help = false;
  let migrateStickyFrontmatter = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run" || arg === "-n") {
      dryRun = true;
    } else if (arg === "--strict") {
      strict = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--migrate-sticky-frontmatter") {
      migrateStickyFrontmatter = true;
    } else if (arg === "--vault" || arg === "--target") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error(`Missing directory argument after ${arg}`);
      }
      targets.push(next);
      i += 1;
    } else if (arg.startsWith("--vault=") || arg.startsWith("--target=")) {
      const value = arg.slice(arg.indexOf("=") + 1).trim();
      if (!value) {
        throw new Error(`Missing directory value in ${arg}`);
      }
      targets.push(value);
    } else if (arg === "--source") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("Missing directory argument after --source");
      }
      sourceDir = path.resolve(next);
      i += 1;
    } else if (arg.startsWith("--source=")) {
      const value = arg.slice("--source=".length).trim();
      if (!value) {
        throw new Error("Missing directory value in --source=");
      }
      sourceDir = path.resolve(value);
    } else if (arg === "--config") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error("Missing file path argument after --config");
      }
      configFile = path.resolve(next);
      i += 1;
    } else if (arg.startsWith("--config=")) {
      const value = arg.slice("--config=".length).trim();
      if (!value) {
        throw new Error("Missing file path value in --config=");
      }
      configFile = path.resolve(value);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    sourceDir,
    configFile,
    targets,
    dryRun,
    strict,
    json,
    help,
    migrateStickyFrontmatter
  };
}

function assertNotProtectedUserFile(relativePath) {
  const normalizedBase = path.basename(relativePath).toLowerCase();
  for (const protectedName of PROTECTED_USER_FILES) {
    if (normalizedBase === protectedName.toLowerCase()) {
      throw new Error(
        `Security invariant violation: refusing to overwrite or touch protected user file "${protectedName}".`
      );
    }
  }
}

/**
 * 递归扫描 Vault 下的全部 Markdown 文件（自动排除 .obsidian / .trash / node_modules / .git 及符号链接）
 * @param {string} vaultRoot
 * @returns {string[]}
 */
function collectVaultMarkdownFiles(vaultRoot) {
  const results = [];

  const walk = (dirPath) => {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        continue;
      }
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (MIGRATION_EXCLUDED_DIR_NAMES.has(entry.name.toLowerCase())) {
          continue;
        }
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        results.push(fullPath);
      }
    }
  };

  walk(vaultRoot);
  return results;
}

/**
 * 扫描指定 Obsidian 库并将旧版英文便签技术属性无损迁移至 `<vault>/.obsidian/plugins/sticky-popout-notes/sticky-state.json`：
 * 1. 仅针对 Frontmatter 中明确标记 `sticky: true` 且含有旧版英文便签技术属性的 `.md` 文件；
 * 2. 将全部外观与窗口位置属性无损合并写入 `sticky-state.json`（保留库内其他便签状态条目）；
 * 3. 剥离插件生成的英文技术属性（100% 原样保留用户自定义 `tags`/`aliases` 等 YAML 属性；若无其他属性则彻底移除 `--- ... ---` 头部）；
 * 4. 写盘前强制校验剥离后的 Markdown `body` 与原文件 `splitFrontmatter(raw).body` 逐字节 100% 完全一致，不一致立即抛错中止绝不写盘！
 *
 * @param {string} vaultRootOrTarget
 * @param {object} [options]
 * @param {boolean} [options.dryRun] 仅校验与预览迁移计划，不写盘
 * @param {string} [options.pluginId] 插件目录 ID（默认 sticky-popout-notes）
 * @param {string} [options.stateFilePath] 自定义 sticky-state.json 路径
 * @param {"sidecar" | "chinese-compact"} [options.mode] 迁移目标元数据模式（默认 "sidecar"）
 * @param {(cleanedMarkdown: string, noteKey: string) => string} [options._transformCleanedMarkdownForTest] 仅限单测注入以验证字节不一致熔断保护
 */
export function migrateVaultLegacyStickyNotes(vaultRootOrTarget, options = {}) {
  const pluginId = options.pluginId || PLUGIN_ID;
  const dryRun = Boolean(options.dryRun);
  const mode = options.mode === "chinese-compact" ? "chinese-compact" : "sidecar";
  const resolved = resolveDeployTarget(vaultRootOrTarget, pluginId);

  if (!fs.existsSync(resolved.vaultRoot) || !fs.statSync(resolved.vaultRoot).isDirectory()) {
    throw new Error(`Vault root directory does not exist: ${resolved.vaultRoot}`);
  }

  const { frontmatter, stateStore } = loadStateMigrationModules();
  const stateFilePath = options.stateFilePath
    ? path.resolve(options.stateFilePath)
    : path.join(resolved.pluginDir, "sticky-state.json");

  const markdownFiles = collectVaultMarkdownFiles(resolved.vaultRoot);
  const store = stateStore.readStickyStateFile(stateFilePath);

  const preparedMigrations = [];
  let untouchedCount = 0;

  // 第一阶段：内存解析与逐字节正文安全强校验（任何一处异常均在写盘前硬阻断）
  for (const absMdPath of markdownFiles) {
    const rawBuffer = fs.readFileSync(absMdPath);
    const rawMarkdown = rawBuffer.toString("utf8");

    if (!rawMarkdown.startsWith("---") && !rawMarkdown.startsWith("\uFEFF---")) {
      untouchedCount += 1;
      continue;
    }

    const originalParts = frontmatter.splitFrontmatter(rawMarkdown);
    if (!originalParts.frontmatter) {
      untouchedCount += 1;
      continue;
    }

    const record = frontmatter.parseFrontmatterRecord(originalParts.frontmatter);
    const hasExplicitEnglishSticky =
      Object.prototype.hasOwnProperty.call(record, "sticky") &&
      frontmatter.normalizeBooleanFlag(record.sticky, false) === true;

    const matchedLegacyKeys = LEGACY_ENGLISH_STICKY_TECH_KEYS.filter((key) =>
      Object.prototype.hasOwnProperty.call(record, key)
    );

    if (!hasExplicitEnglishSticky || matchedLegacyKeys.length === 0) {
      untouchedCount += 1;
      continue;
    }

    const noteKey = stateStore.normalizeStickyStateNoteKey(absMdPath, resolved.vaultRoot);
    const existingEntry = stateStore.getStickyNoteStateEntry(store, noteKey);

    const migration = stateStore.migrateMarkdownStickyFrontmatterToSidecar({
      rawMarkdown,
      existingEntry,
      mode
    });

    if (!migration.hadStickyFrontmatter || !migration.extractedEntry) {
      untouchedCount += 1;
      continue;
    }

    let cleanedMarkdown = migration.cleanedMarkdown;
    if (typeof options._transformCleanedMarkdownForTest === "function") {
      cleanedMarkdown = options._transformCleanedMarkdownForTest(cleanedMarkdown, noteKey);
    }

    // 强制安全校验：剥离后的 Markdown body 必须与原文件 splitFrontmatter(raw).body 逐字节 100% 完全一致！
    const strippedParts = frontmatter.splitFrontmatter(cleanedMarkdown);
    const originalBodyBuffer = Buffer.from(originalParts.body, "utf8");
    const strippedBodyBuffer = Buffer.from(strippedParts.body, "utf8");

    if (
      originalBodyBuffer.length !== strippedBodyBuffer.length ||
      !originalBodyBuffer.equals(strippedBodyBuffer)
    ) {
      throw new Error(
        `CRITICAL safety check failed for "${noteKey}" (${absMdPath}): stripped Markdown body (${strippedBodyBuffer.length}B) does not match original splitFrontmatter(raw).body (${originalBodyBuffer.length}B) byte-for-byte. Aborting without writing to disk.`
      );
    }

    const stripInfo = frontmatter.stripStickyPropertiesFromFrontmatter(rawMarkdown);
    const finalEntry = {
      ...migration.extractedEntry,
      sticky: true,
      updatedAt: Date.now()
    };

    preparedMigrations.push({
      noteKey,
      filePath: absMdPath,
      cleanedMarkdown,
      changed: cleanedMarkdown !== rawMarkdown,
      matchedLegacyKeys,
      remainingKeys: stripInfo.remainingKeys,
      bodyBytes: originalBodyBuffer.length,
      bodySha256: computeBufferSha256(originalBodyBuffer),
      entry: finalEntry
    });
  }

  // 第二阶段：先原子落盘 sticky-state.json（确保运行中的 Obsidian 即刻可读旁路状态），再写回净化后的 .md 文件
  if (!dryRun && preparedMigrations.length > 0) {
    for (const item of preparedMigrations) {
      const lowerTarget = item.noteKey.toLowerCase();
      for (const existingKey of Object.keys(store.notes)) {
        if (existingKey.toLowerCase() === lowerTarget && existingKey !== item.noteKey) {
          delete store.notes[existingKey];
        }
      }
      store.notes[item.noteKey] = item.entry;
    }

    stateStore.writeStickyStateFile(stateFilePath, store);

    for (const item of preparedMigrations) {
      if (!item.changed) {
        continue;
      }
      fs.writeFileSync(item.filePath, item.cleanedMarkdown, "utf8");

      const verifyRaw = fs.readFileSync(item.filePath, "utf8");
      const verifyBodyBuf = Buffer.from(
        frontmatter.splitFrontmatter(verifyRaw).body,
        "utf8"
      );
      if (
        verifyBodyBuf.length !== item.bodyBytes ||
        computeBufferSha256(verifyBodyBuf) !== item.bodySha256
      ) {
        throw new Error(
          `CRITICAL post-write verification failed for "${item.noteKey}" (${item.filePath}).`
        );
      }
    }
  }

  return {
    ok: true,
    dryRun,
    mode,
    vaultRoot: resolved.vaultRoot,
    pluginDir: resolved.pluginDir,
    stateFilePath,
    scannedCount: markdownFiles.length,
    migratedCount: preparedMigrations.length,
    untouchedCount,
    migratedNotes: preparedMigrations.map((item) => ({
      noteKey: item.noteKey,
      filePath: item.filePath,
      changed: item.changed,
      matchedLegacyKeys: item.matchedLegacyKeys,
      remainingKeys: item.remainingKeys,
      bodyBytes: item.bodyBytes,
      bodySha256: item.bodySha256,
      entry: item.entry
    }))
  };
}

function padRight(text, width) {
  const str = String(text);
  return str.length >= width ? str : str + " ".repeat(width - str.length);
}

function padLeft(text, width) {
  const str = String(text);
  return str.length >= width ? str : " ".repeat(width - str.length) + str;
}

/**
 * 格式化一目了然的同步结果汇总表
 * @param {object} result
 * @returns {string}
 */
export function formatDeploySummaryTable(result) {
  const lines = [];
  const modeLabel = result.dryRun ? "DRY-RUN (no files written)" : "LIVE DEPLOY";
  const versionLabel = result.version ? `v${result.version}` : "unknown";

  lines.push("================================================================================");
  lines.push(`桌面透明便签 / Sticky Popout Notes (${versionLabel}) - Local Multi-Vault Deploy [${modeLabel}]`);
  lines.push(`Source : ${result.sourceDir}`);
  lines.push(`Bundle : ${result.sourceFiles.length} file(s) ready` + (
    result.optionalMissingFiles.length > 0
      ? ` (optional absent: ${result.optionalMissingFiles.join(", ")})`
      : ""
  ));
  lines.push("--------------------------------------------------------------------------------");

  const fileHeader = `${padRight("Release File", 34)} | ${padLeft("Bytes", 10)} | ${padRight("SHA-256 (prefix)", 18)} | Kind`;
  lines.push(fileHeader);
  lines.push("-".repeat(fileHeader.length));
  for (const sf of result.sourceFiles) {
    lines.push(
      `${padRight(sf.relativePath, 34)} | ${padLeft(sf.bytes, 10)} | ${padRight(sf.sha256.slice(0, 16), 18)} | ${sf.optional ? "optional" : "required"}`
    );
  }

  lines.push("--------------------------------------------------------------------------------");
  for (const target of result.targets) {
    if (target.status === "skipped") {
      lines.push(`[skip]  ${target.pluginDir}`);
      lines.push(`        Reason: ${target.reason}`);
      continue;
    }
    if (target.status === "error") {
      lines.push(`[error] ${target.pluginDir}`);
      lines.push(`        Reason: ${target.reason}`);
      continue;
    }

    const tag = target.status === "dry-run" ? "[dry-run]" : "[synced] ";
    const dataNote = target.dataJsonExisted
      ? `data.json PRESERVED (sha256:${target.dataJsonSha256?.slice(0, 12)})`
      : "data.json not present (untouched)";
    const stateNote = target.stickyStateExisted
      ? `sticky-state.json PRESERVED (sha256:${target.stickyStateSha256?.slice(0, 12)})`
      : "sticky-state.json not present (untouched)";
    lines.push(`${tag} ${target.pluginDir}`);
    lines.push(`          Vault Root  : ${target.vaultRoot}`);
    lines.push(`          User Config : ${dataNote}`);
    lines.push(`          Sticky State: ${stateNote}`);
    if (target.migration) {
      const migVerb = result.dryRun ? "would migrate" : "migrated";
      lines.push(
        `          Migration   : scanned=${target.migration.scannedCount}, ${migVerb}=${target.migration.migratedCount}, untouched=${target.migration.untouchedCount}`
      );
      for (const m of target.migration.migratedNotes) {
        lines.push(
          `                        * ${m.noteKey} (body:${m.bodyBytes}B sha256:${m.bodySha256.slice(0, 12)} OK)`
        );
      }
    }
    for (const f of target.files) {
      const checkLabel = f.verified ? "SHA-256 OK" : f.action;
      lines.push(
        `          - ${padRight(f.relativePath, 32)} ${padLeft(`${f.bytes} B`, 11)}  ${f.sha256.slice(0, 12)}  [${checkLabel}]`
      );
    }
  }

  lines.push("--------------------------------------------------------------------------------");
  lines.push(
    `Summary: deployed=${result.deployedCount}, skipped=${result.skippedCount}, errors=${result.errorCount}, migratedNotes=${result.migratedNotesCount ?? 0}, ok=${result.ok}`
  );
  lines.push("================================================================================");
  return lines.join("\n");
}

function createLogger(loggerOption, silent) {
  if (silent) {
    return {
      log: () => {},
      warn: () => {},
      error: () => {}
    };
  }
  return {
    log: typeof loggerOption?.log === "function" ? loggerOption.log.bind(loggerOption) : console.log.bind(console),
    warn: typeof loggerOption?.warn === "function" ? loggerOption.warn.bind(loggerOption) : console.warn.bind(console),
    error: typeof loggerOption?.error === "function" ? loggerOption.error.bind(loggerOption) : console.error.bind(console)
  };
}

/**
 * 校验受保护用户文件（data.json / sticky-state.json）在同步拷贝阶段前后 100% 零破坏保留
 */
function assertProtectedFileUntouched({
  fileName,
  filePath,
  existedBefore,
  preIntegrity,
  pluginDir,
  dryRun
}) {
  if (existedBefore && preIntegrity) {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      throw new Error(
        `CRITICAL: Protected ${fileName} disappeared during deployment in "${pluginDir}"!`
      );
    }
    const postIntegrity = computeFileIntegrity(filePath);
    if (
      postIntegrity.bytes !== preIntegrity.bytes ||
      postIntegrity.sha256 !== preIntegrity.sha256
    ) {
      throw new Error(
        `CRITICAL: Protected ${fileName} was modified during deployment in "${pluginDir}"!`
      );
    }
  } else if (!dryRun && fs.existsSync(filePath)) {
    throw new Error(
      `CRITICAL: Unexpected ${fileName} was created during deployment in "${pluginDir}"!`
    );
  }
}

/**
 * 核心多库部署函数（支持单元测试直接调用与 CLI 调用）
 *
 * @param {object} [options]
 * @param {string} [options.sourceDir] 构建产物所在源码根目录
 * @param {string[]} [options.targets] 目标库根目录或插件目录列表
 * @param {string[]} [options.vaults] targets 的别名
 * @param {Record<string, string | undefined>} [options.env] 环境变量对象
 * @param {boolean} [options.dryRun] 仅预览与计算哈希，不创建目录或写入任何文件
 * @param {boolean} [options.strict] 严格模式：若目标库根目录不存在则抛错失败
 * @param {boolean} [options.migrateStickyFrontmatter] 部署后自动无损迁移旧版英文便签 Frontmatter 至 sticky-state.json
 * @param {boolean} [options.silent] 静默模式（不打印控制台汇总表）
 * @param {{ log?: Function; warn?: Function; error?: Function }} [options.logger] 自定义日志器
 */
export function deployPluginToTargets(options = {}) {
  const sourceDir = path.resolve(options.sourceDir ?? DEFAULT_SOURCE_DIR);
  const dryRun = Boolean(options.dryRun);
  const strict = Boolean(options.strict);
  const migrateStickyFrontmatter = Boolean(options.migrateStickyFrontmatter);
  const env = options.env ?? process.env;
  const logger = createLogger(options.logger, Boolean(options.silent));

  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new Error(`Source directory does not exist: ${sourceDir}`);
  }

  // 1. 收集并计算源文件大小与 SHA-256
  const sourceFiles = [];
  const optionalMissingFiles = [];

  for (const relPath of REQUIRED_RELEASE_FILES) {
    assertNotProtectedUserFile(relPath);
    const absPath = path.join(sourceDir, ...relPath.split("/"));
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      throw new Error(
        `Missing required build/release file "${relPath}" in "${sourceDir}". Run "npm run build" before deploying.`
      );
    }
    const integrity = computeFileIntegrity(absPath);
    sourceFiles.push({
      relativePath: relPath,
      absolutePath: absPath,
      optional: false,
      bytes: integrity.bytes,
      sha256: integrity.sha256
    });
  }

  for (const relPath of OPTIONAL_RELEASE_FILES) {
    assertNotProtectedUserFile(relPath);
    const absPath = path.join(sourceDir, ...relPath.split("/"));
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      const integrity = computeFileIntegrity(absPath);
      sourceFiles.push({
        relativePath: relPath,
        absolutePath: absPath,
        optional: true,
        bytes: integrity.bytes,
        sha256: integrity.sha256
      });
    } else {
      optionalMissingFiles.push(relPath);
    }
  }

  let version = null;
  try {
    const manifestRaw = fs.readFileSync(path.join(sourceDir, "manifest.json"), "utf8");
    const parsedManifest = JSON.parse(manifestRaw);
    if (typeof parsedManifest?.version === "string") {
      version = parsedManifest.version;
    }
  } catch {
    version = null;
  }

  // 2. 解析目标库列表（优先级：CLI --vault > 环境变量 STICKY_DEPLOY_VAULTS > 本地 .deploy-local.json）
  const configuredTargets = resolveConfiguredDeployTargets({
    targets: options.targets,
    vaults: options.vaults,
    env,
    configFile: options.configFile,
    sourceDir
  });
  if (configuredTargets.targets.length === 0) {
    throw new Error(formatMissingDeployTargetsGuide(configuredTargets.configPath));
  }
  const rawTargets = configuredTargets.targets;

  const resolvedTargets = [];
  const seenPluginDirs = new Set();
  for (const rawTarget of rawTargets) {
    const resolved = resolveDeployTarget(rawTarget, PLUGIN_ID);
    const dedupeKey =
      process.platform === "win32" ? resolved.pluginDir.toLowerCase() : resolved.pluginDir;
    if (!seenPluginDirs.has(dedupeKey)) {
      seenPluginDirs.add(dedupeKey);
      resolvedTargets.push(resolved);
    }
  }

  // 3. 逐个库同步并校验字节大小 + SHA-256 + data.json & sticky-state.json 双重零破坏不变量
  const targetReports = [];
  let deployedCount = 0;
  let skippedCount = 0;
  let errorCount = 0;
  let migratedNotesCount = 0;

  for (const target of resolvedTargets) {
    const vaultExists =
      fs.existsSync(target.vaultRoot) && fs.statSync(target.vaultRoot).isDirectory();

    if (!vaultExists) {
      const reason = `Vault root directory does not exist: ${target.vaultRoot}`;
      const baseReport = {
        input: target.input,
        vaultRoot: target.vaultRoot,
        pluginDir: target.pluginDir,
        reason,
        dataJsonExisted: false,
        dataJsonPreserved: true,
        dataJsonSha256: null,
        stickyStateExisted: false,
        stickyStatePreserved: true,
        stickyStateSha256: null,
        migration: null,
        files: []
      };
      if (strict) {
        errorCount += 1;
        logger.error(`[error] ${reason} (target: ${target.pluginDir})`);
        targetReports.push({ ...baseReport, status: "error" });
      } else {
        skippedCount += 1;
        logger.warn(`[skip] ${reason} (target: ${target.pluginDir})`);
        targetReports.push({ ...baseReport, status: "skipped" });
      }
      continue;
    }

    const dataJsonPath = path.join(target.pluginDir, "data.json");
    const dataJsonExisted =
      fs.existsSync(dataJsonPath) && fs.statSync(dataJsonPath).isFile();
    const preDataJson = dataJsonExisted ? computeFileIntegrity(dataJsonPath) : null;

    const stickyStatePath = path.join(target.pluginDir, "sticky-state.json");
    const stickyStateExisted =
      fs.existsSync(stickyStatePath) && fs.statSync(stickyStatePath).isFile();
    const preStickyState = stickyStateExisted ? computeFileIntegrity(stickyStatePath) : null;

    if (!dryRun) {
      fs.mkdirSync(path.join(target.pluginDir, "standalone"), { recursive: true });
    }

    const syncedFiles = [];
    for (const srcFile of sourceFiles) {
      assertNotProtectedUserFile(srcFile.relativePath);
      const destPath = path.join(target.pluginDir, ...srcFile.relativePath.split("/"));

      if (dryRun) {
        let action = "would-create";
        if (fs.existsSync(destPath) && fs.statSync(destPath).isFile()) {
          const existing = computeFileIntegrity(destPath);
          action =
            existing.bytes === srcFile.bytes && existing.sha256 === srcFile.sha256
              ? "up-to-date"
              : "would-update";
        }
        syncedFiles.push({
          relativePath: srcFile.relativePath,
          destPath,
          bytes: srcFile.bytes,
          sha256: srcFile.sha256,
          verified: false,
          action
        });
        continue;
      }

      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcFile.absolutePath, destPath);

      const postCopy = computeFileIntegrity(destPath);
      if (postCopy.bytes !== srcFile.bytes || postCopy.sha256 !== srcFile.sha256) {
        throw new Error(
          `Integrity check failed for "${destPath}": expected ${srcFile.bytes}B (${srcFile.sha256}), got ${postCopy.bytes}B (${postCopy.sha256}).`
        );
      }

      syncedFiles.push({
        relativePath: srcFile.relativePath,
        destPath,
        bytes: postCopy.bytes,
        sha256: postCopy.sha256,
        verified: true,
        action: "copied"
      });
    }

    // 强制校验 data.json 与 sticky-state.json 在文件同步阶段 100% 零破坏
    assertProtectedFileUntouched({
      fileName: "data.json",
      filePath: dataJsonPath,
      existedBefore: dataJsonExisted,
      preIntegrity: preDataJson,
      pluginDir: target.pluginDir,
      dryRun
    });
    assertProtectedFileUntouched({
      fileName: "sticky-state.json",
      filePath: stickyStatePath,
      existedBefore: stickyStateExisted,
      preIntegrity: preStickyState,
      pluginDir: target.pluginDir,
      dryRun
    });

    // 若显式启用 --migrate-sticky-frontmatter，则对该库执行旧版英文便签属性无损迁移（同时再次确保 data.json 零变动）
    let migrationReport = null;
    if (migrateStickyFrontmatter) {
      migrationReport = migrateVaultLegacyStickyNotes(target.vaultRoot, {
        dryRun,
        pluginId: PLUGIN_ID,
        stateFilePath: stickyStatePath
      });
      migratedNotesCount += migrationReport.migratedCount;

      assertProtectedFileUntouched({
        fileName: "data.json",
        filePath: dataJsonPath,
        existedBefore: dataJsonExisted,
        preIntegrity: preDataJson,
        pluginDir: target.pluginDir,
        dryRun
      });
    }

    const postStickyState =
      !dryRun && fs.existsSync(stickyStatePath) && fs.statSync(stickyStatePath).isFile()
        ? computeFileIntegrity(stickyStatePath)
        : preStickyState;

    deployedCount += 1;
    targetReports.push({
      input: target.input,
      vaultRoot: target.vaultRoot,
      pluginDir: target.pluginDir,
      status: dryRun ? "dry-run" : "deployed",
      dataJsonExisted,
      dataJsonPreserved: true,
      dataJsonSha256: preDataJson?.sha256 ?? null,
      stickyStateExisted,
      stickyStatePreserved: true,
      stickyStateSha256: preStickyState?.sha256 ?? null,
      postMigrationStickyStateSha256: postStickyState?.sha256 ?? null,
      migration: migrationReport,
      files: syncedFiles
    });
  }

  const result = {
    ok: errorCount === 0,
    dryRun,
    strict,
    migrateStickyFrontmatter,
    sourceDir,
    targetSource: configuredTargets.source,
    version,
    sourceFiles: sourceFiles.map(({ relativePath, optional, bytes, sha256 }) => ({
      relativePath,
      optional,
      bytes,
      sha256
    })),
    optionalMissingFiles,
    targets: targetReports,
    deployedCount,
    skippedCount,
    errorCount,
    migratedNotesCount
  };

  const summaryTable = formatDeploySummaryTable(result);
  logger.log(summaryTable);

  if (strict && errorCount > 0) {
    const strictError = new Error(
      `Strict deployment failed: ${errorCount} target vault root(s) do not exist.`
    );
    strictError.deployResult = result;
    throw strictError;
  }

  return result;
}

function printHelp() {
  console.log(
    [
      "Usage: node scripts/deploy-local.mjs [options]",
      "",
      "Options:",
      "  --vault <path>                 Target Obsidian vault root or plugin folder (repeatable)",
      "  --source <path>                Override build source directory (defaults to repository root)",
      "  --config <path>                Override local JSON config file (defaults to .deploy-local.json)",
      "  --migrate-sticky-frontmatter   Losslessly migrate legacy English sticky frontmatter to sticky-state.json",
      "  --dry-run, -n                  Preview files, SHA-256 hashes, and migrations without writing to disk",
      "  --strict                       Fail with exit code 1 if any target vault root is missing",
      "  --json                         Print machine-readable JSON result",
      "  --help, -h                     Show this help message",
      "",
      "Target Resolution Priority:",
      "  1. CLI --vault / --target",
      "  2. Environment variable STICKY_DEPLOY_VAULTS (semicolon or comma separated)",
      "  3. Local gitignored file .deploy-local.json ({ \"vaults\": [\"...\"] })"
    ].join("\n")
  );
}

function isExecutedDirectly() {
  if (!process.argv[1]) {
    return false;
  }
  const invokedPath = path.resolve(process.argv[1]);
  const modulePath = path.resolve(CURRENT_FILE);
  return process.platform === "win32"
    ? invokedPath.toLowerCase() === modulePath.toLowerCase()
    : invokedPath === modulePath;
}

if (isExecutedDirectly()) {
  try {
    const cli = parseDeployCliArgs(process.argv.slice(2));
    if (cli.help) {
      printHelp();
      process.exit(0);
    }

    const result = deployPluginToTargets({
      sourceDir: cli.sourceDir,
      configFile: cli.configFile,
      targets: cli.targets,
      dryRun: cli.dryRun,
      strict: cli.strict,
      migrateStickyFrontmatter: cli.migrateStickyFrontmatter,
      silent: cli.json
    });

    if (cli.json) {
      console.log(JSON.stringify(result, null, 2));
    }
    if (!result.ok) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`[deploy-local] FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
