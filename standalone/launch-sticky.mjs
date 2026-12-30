#!/usr/bin/env node
/**
 * 脱离 Obsidian 独立启动 Windows 透明常驻桌面便签：
 *   node standalone/launch-sticky.mjs "C:\Obsidian\MyVault\工作便签.md"
 *   node standalone/launch-sticky.mjs "C:\Obsidian\MyVault"
 *   node standalone/launch-sticky.mjs --dry-run "C:\Obsidian\MyVault"
 *   node standalone/launch-sticky.mjs --self-test
 */
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { execFileSync, spawn } from "child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const SCRIPT_PATH = path.join(__dirname, "sticky-desktop.ps1");
export const ICON_PATH = path.join(__dirname, "sticky-note.ico");

const IGNORED_DIRECTORY_NAMES = new Set([
  ".obsidian",
  ".trash",
  ".git",
  "node_modules"
]);

function stripYamlQuotes(rawValue) {
  const trimmed = String(rawValue ?? "").trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isTruthyStickyFlag(rawValue) {
  if (rawValue === true || rawValue === 1) {
    return true;
  }
  const clean = stripYamlQuotes(rawValue).toLowerCase();
  return clean === "true" || clean === "1" || clean === "yes" || clean === "是" || clean === "开启";
}

export function hasStickyFlagInMarkdownHead(rawHead) {
  if (!rawHead || typeof rawHead !== "string") {
    return false;
  }
  const fmMatch = rawHead.match(
    /^\uFEFF?---(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)---[ \t]*(?:\r\n|\n|\r|$)/
  );
  if (!fmMatch) {
    return false;
  }

  const lines = fmMatch[1].split(/\r\n|\n|\r/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || /^[ \t]+/.test(line)) {
      continue;
    }
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) {
      continue;
    }
    const rawKey = stripYamlQuotes(line.slice(0, colonIdx));
    const keyLower = rawKey.toLowerCase();
    if (keyLower !== "sticky" && rawKey !== "桌面便签" && rawKey !== "便签") {
      continue;
    }
    const rawVal = line.slice(colonIdx + 1).replace(/[ \t]+#.*$/, "");
    if (isTruthyStickyFlag(rawVal)) {
      return true;
    }
  }

  return false;
}

export function findVaultRootForPath(targetPath) {
  if (!targetPath) {
    return null;
  }
  let current = path.resolve(targetPath);
  try {
    if (fs.existsSync(current) && fs.statSync(current).isFile()) {
      current = path.dirname(current);
    }
  } catch {
    current = path.dirname(current);
  }

  while (true) {
    const obsidianDir = path.join(current, ".obsidian");
    try {
      if (fs.existsSync(obsidianDir) && fs.statSync(obsidianDir).isDirectory()) {
        return current;
      }
    } catch {
      // 继续向上查找
    }
    const parent = path.dirname(current);
    if (!parent || parent === current) {
      break;
    }
    current = parent;
  }

  return null;
}

export function findStickyStateLocationForFile(markdownFilePath) {
  const absFile = path.resolve(markdownFilePath);
  const vaultRoot = findVaultRootForPath(absFile);
  if (vaultRoot) {
    const rel = path.relative(vaultRoot, absFile).split(path.sep).join("/");
    return {
      stateFilePath: path.join(
        vaultRoot,
        ".obsidian",
        "plugins",
        "sticky-popout-notes",
        "sticky-state.json"
      ),
      noteKey: rel,
      vaultRoot
    };
  }

  return {
    stateFilePath: path.join(path.dirname(absFile), ".sticky-notes-state.json"),
    noteKey: path.basename(absFile),
    vaultRoot: null
  };
}

function isPathInsideOrSame(childPath, parentDir) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(childPath));
  if (rel === "") {
    return true;
  }
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

function collectFromStickyStateJson(stateFilePath, baseDir, scopeDir, addFile) {
  try {
    if (!fs.existsSync(stateFilePath) || !fs.statSync(stateFilePath).isFile()) {
      return;
    }
    const rawJson = fs.readFileSync(stateFilePath, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || !parsed.notes || typeof parsed.notes !== "object") {
      return;
    }
    for (const [noteKey, entry] of Object.entries(parsed.notes)) {
      if (!noteKey || !entry || typeof entry !== "object") {
        continue;
      }
      if (!isTruthyStickyFlag(entry.sticky)) {
        continue;
      }
      const segments = String(noteKey)
        .replace(/\\/g, "/")
        .split("/")
        .filter((seg) => seg.length > 0 && seg !== ".");
      if (segments.length === 0 || segments.includes("..")) {
        continue;
      }
      const candidate = path.resolve(baseDir, ...segments);
      if (!/\.md$/i.test(candidate) || !isPathInsideOrSame(candidate, scopeDir)) {
        continue;
      }
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        addFile(candidate);
      }
    }
  } catch {
    // 忽略损坏或不可读的状态文件，继续回退扫描 Frontmatter
  }
}

function scanDirectoryForStickyMarkdown(dirPath, seen, addFile) {
  const localSidecar = path.join(dirPath, ".sticky-notes-state.json");
  collectFromStickyStateJson(localSidecar, dirPath, dirPath, addFile);

  let entries = [];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || IGNORED_DIRECTORY_NAMES.has(entry.name.toLowerCase())) {
        continue;
      }
      scanDirectoryForStickyMarkdown(path.join(dirPath, entry.name), seen, addFile);
      continue;
    }

    if (!entry.isFile() || !/\.md$/i.test(entry.name)) {
      continue;
    }

    const candidate = path.join(dirPath, entry.name);
    if (seen.has(path.resolve(candidate).toLowerCase())) {
      continue;
    }

    try {
      const fd = fs.openSync(candidate, "r");
      try {
        const buf = Buffer.alloc(4096);
        const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
        const head = buf.toString("utf8", 0, bytesRead);
        if (hasStickyFlagInMarkdownHead(head)) {
          addFile(candidate);
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // 跳过无法读取的文件
    }
  }
}

export function collectTargetMarkdownFiles(rawArgs) {
  const files = [];
  const seen = new Set();

  const addFile = (filePath) => {
    const abs = path.resolve(filePath);
    const key = abs.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      files.push(abs);
    }
  };

  for (const arg of rawArgs) {
    if (!arg || arg.startsWith("--")) {
      continue;
    }
    const resolved = path.resolve(arg);
    if (!fs.existsSync(resolved)) {
      continue;
    }
    const stat = fs.statSync(resolved);
    if (stat.isFile() && /\.md$/i.test(resolved)) {
      addFile(resolved);
    } else if (stat.isDirectory()) {
      const vaultRoot = findVaultRootForPath(resolved);
      if (vaultRoot) {
        const vaultStatePath = path.join(
          vaultRoot,
          ".obsidian",
          "plugins",
          "sticky-popout-notes",
          "sticky-state.json"
        );
        collectFromStickyStateJson(vaultStatePath, vaultRoot, resolved, addFile);
      }
      scanDirectoryForStickyMarkdown(resolved, seen, addFile);
    }
  }

  return files;
}

function main() {
  if (process.platform !== "win32") {
    console.error("独立桌面常驻模式仅支持 Windows 系统。");
    process.exit(1);
  }

  if (!fs.existsSync(SCRIPT_PATH)) {
    console.error(`未找到独立桌面伴侣脚本：${SCRIPT_PATH}`);
    process.exit(1);
  }

  const args = process.argv.slice(2);
  if (args.includes("--self-test")) {
    const out = execFileSync(
      "powershell.exe",
      [
        "-STA",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        SCRIPT_PATH,
        "-SelfTest"
      ],
      { encoding: "utf8" }
    );
    process.stdout.write(out);
    return;
  }

  const dryRun = args.includes("--dry-run");
  const targets = collectTargetMarkdownFiles(args);

  if (targets.length === 0) {
    console.error(
      '请传入至少一个 Markdown 便签文件路径，或包含桌面便签的文件夹路径。\n示例：node standalone/launch-sticky.mjs "C:\\Obsidian\\MyVault"'
    );
    process.exit(1);
  }

  const psArgs = [
    "-STA",
    "-NoProfile",
    "-WindowStyle",
    "Hidden",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    SCRIPT_PATH,
    ...targets
  ];

  const iconPath = fs.existsSync(ICON_PATH) ? ICON_PATH : null;

  if (dryRun) {
    console.log(
      JSON.stringify(
        { ok: true, scriptPath: SCRIPT_PATH, iconPath, targets, psArgs },
        null,
        2
      )
    );
    return;
  }

  const child = spawn("powershell.exe", psArgs, {
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.unref();
  console.log(`已在后台独立启动 ${targets.length} 张桌面便签：\n- ${targets.join("\n- ")}`);
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();

if (isDirectEntry) {
  main();
}
