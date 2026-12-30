import * as fs from "fs";
import * as path from "path";
import { spawn } from "child_process";

export interface StandaloneLaunchResult {
  ok: boolean;
  scriptPath?: string;
  iconPath?: string | null;
  launchedCount: number;
  error?: string;
}

/**
 * 按优先级自动查找独立桌面常驻脚本 sticky-desktop.ps1：
 * 1. 用户在设置页指定的自定义路径
 * 2. 插件所在目录（.obsidian/plugins/sticky-popout-notes/standalone/sticky-desktop.ps1 或同级）
 */
export function resolveStandaloneScriptPath(options: {
  configuredPath?: string;
  pluginDir?: string | null;
}): string | null {
  const candidates: string[] = [];

  if (options.configuredPath && options.configuredPath.trim()) {
    candidates.push(path.resolve(options.configuredPath.trim()));
  }

  if (options.pluginDir) {
    candidates.push(path.join(options.pluginDir, "standalone", "sticky-desktop.ps1"));
    candidates.push(path.join(options.pluginDir, "sticky-desktop.ps1"));
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

/**
 * 自动查找独立常驻桌面伴侣的多尺寸应用图标 sticky-note.ico。
 */
export function resolveStandaloneIconPath(options: {
  scriptPath?: string | null;
  pluginDir?: string | null;
}): string | null {
  const candidates: string[] = [];

  if (options.scriptPath && options.scriptPath.trim()) {
    candidates.push(path.join(path.dirname(path.resolve(options.scriptPath.trim())), "sticky-note.ico"));
  }

  if (options.pluginDir) {
    candidates.push(path.join(options.pluginDir, "standalone", "sticky-note.ico"));
    candidates.push(path.join(options.pluginDir, "sticky-note.ico"));
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Try next candidate
    }
  }

  return null;
}

export function buildStandaloneLaunchArgs(
  scriptPath: string,
  markdownFilePaths: string[],
  options?: { defaultNotesDir?: string }
): string[] {
  const validPaths = markdownFilePaths
    .map((p) => String(p || "").trim())
    .filter((p) => p.length > 0);

  const args = [
    "-STA",
    "-NoProfile",
    "-WindowStyle",
    "Hidden",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath
  ];

  if (options?.defaultNotesDir && options.defaultNotesDir.trim()) {
    args.push("-DefaultNotesDir", path.resolve(options.defaultNotesDir.trim()));
  }

  // 直接传递独立 argv 参数项，避免分号拼接在含 `;` 路径下截断，严禁使用 -EncodedCommand
  args.push(...validPaths);

  return args;
}

/**
 * 以完全脱离父进程树（detached + unref）的方式启动 Windows 原生 WPF 独立透明便签，
 * 即使随后关闭 Obsidian，便签窗口仍继续常驻桌面并与相同 .md 文件双向热同步。
 */
export function launchStandaloneStickyCompanion(options: {
  markdownFilePaths: string[];
  configuredScriptPath?: string;
  pluginDir?: string | null;
  defaultNotesDir?: string;
}): StandaloneLaunchResult {
  if (typeof process === "undefined" || process.platform !== "win32") {
    return {
      ok: false,
      launchedCount: 0,
      error: "独立桌面常驻模式仅支持 Windows 系统。"
    };
  }

  const validPaths = options.markdownFilePaths
    .map((filePath) => path.resolve(filePath))
    .filter((filePath) => {
      try {
        return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
      } catch {
        return false;
      }
    });

  if (validPaths.length === 0) {
    return {
      ok: false,
      launchedCount: 0,
      error: "未找到有效的 Markdown 便签文件。"
    };
  }

  const scriptPath = resolveStandaloneScriptPath({
    configuredPath: options.configuredScriptPath,
    pluginDir: options.pluginDir
  });

  if (!scriptPath) {
    return {
      ok: false,
      launchedCount: 0,
      error: "未找到独立桌面伴侣脚本 sticky-desktop.ps1，请检查插件目录或设置页路径。"
    };
  }

  const iconPath = resolveStandaloneIconPath({
    scriptPath,
    pluginDir: options.pluginDir
  });

  try {
    const args = buildStandaloneLaunchArgs(scriptPath, validPaths, {
      defaultNotesDir: options.defaultNotesDir
    });
    const child = spawn("powershell.exe", args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true
    });
    child.unref();

    return {
      ok: true,
      scriptPath,
      iconPath,
      launchedCount: validPaths.length
    };
  } catch (error) {
    const rawDetail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      scriptPath,
      iconPath,
      launchedCount: 0,
      error: `启动独立桌面伴侣失败：${rawDetail}`
    };
  }
}
