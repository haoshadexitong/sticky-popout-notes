import * as fs from "fs";
import * as path from "path";
import { execFileSync } from "child_process";
import {
  resolveStandaloneIconPath,
  resolveStandaloneScriptPath
} from "./standalone-launcher";

export const DESKTOP_SHORTCUT_FILENAME = "桌面透明便签.lnk";

/**
 * 按笔记库文件夹名生成独立桌面快捷方式名称（例如 `桌面透明便签 - MyVault.lnk`），
 * 避免多个 Obsidian 库在桌面创建快捷方式时互相覆盖。
 */
export function buildDesktopShortcutFilename(vaultBasePath: string): string {
  const resolved = path.resolve(String(vaultBasePath ?? "").trim());
  const rawName = path.basename(resolved);
  const safeName = rawName
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 48);
  if (!safeName) {
    return DESKTOP_SHORTCUT_FILENAME;
  }
  return `桌面透明便签 - ${safeName}.lnk`;
}

export interface DesktopStickyShortcutOptions {
  vaultBasePath: string | null;
  pluginDir: string | null;
  configuredScriptPath?: string;
  desktopDirOverride?: string;
}

export interface DesktopStickyShortcutSpec {
  shortcutName: string;
  targetPath: string;
  arguments: string;
  workingDirectory: string;
  iconLocation: string;
  description: string;
  scriptPath: string;
  iconPath: string | null;
}

export interface CreateDesktopStickyShortcutResult {
  ok: boolean;
  shortcutPath?: string;
  targetPath?: string;
  arguments?: string;
  iconPath?: string | null;
  error?: string;
}

function resolveWindowsPowerShellExe(): string {
  const systemRoot = process.env.SystemRoot || "C:\\Windows";
  const candidate = path.join(
    systemRoot,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe"
  );
  try {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  } catch {
    // 回退至系统 PATH 中的 powershell.exe
  }
  return "powershell.exe";
}

function quoteWindowsArg(value: string): string {
  const escaped = String(value).replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * 构造 Windows 桌面快捷方式参数规范（纯函数，便于测试与审计）。
 */
export function buildDesktopStickyShortcutSpec(
  options: DesktopStickyShortcutOptions
): { ok: true; spec: DesktopStickyShortcutSpec } | { ok: false; error: string } {
  if (!options.vaultBasePath || !options.vaultBasePath.trim()) {
    return {
      ok: false,
      error: "无法获取当前笔记库的本地路径，暂不支持创建桌面快捷方式。"
    };
  }

  const vaultPath = path.resolve(options.vaultBasePath.trim());
  const scriptPath = resolveStandaloneScriptPath({
    configuredPath: options.configuredScriptPath,
    pluginDir: options.pluginDir
  });

  if (!scriptPath) {
    return {
      ok: false,
      error:
        "未找到独立桌面便签脚本（sticky-desktop.ps1），请确认插件目录中存在 standalone/sticky-desktop.ps1。"
    };
  }

  const iconPath = resolveStandaloneIconPath({
    scriptPath,
    pluginDir: options.pluginDir
  });

  const targetPath = resolveWindowsPowerShellExe();
  const launchArgs = [
    "-STA",
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-WindowStyle",
    "Hidden",
    "-File",
    quoteWindowsArg(scriptPath),
    "-Path",
    quoteWindowsArg(vaultPath)
  ].join(" ");

  const iconLocation = iconPath ? `${iconPath},0` : `${targetPath},0`;
  const shortcutName = buildDesktopShortcutFilename(vaultPath);
  const displayName = shortcutName.replace(/\.lnk$/i, "");

  return {
    ok: true,
    spec: {
      shortcutName,
      targetPath,
      arguments: launchArgs,
      workingDirectory: vaultPath,
      iconLocation,
      description: `一键唤起「${displayName}」（无需打开 Obsidian）`,
      scriptPath,
      iconPath
    }
  };
}

/**
 * 仅在用户主动点击「在 Windows 桌面创建快捷启动图标」按钮时调用，
 * 在系统桌面生成「桌面透明便签.lnk」，双击或通过系统搜索即可免开 Obsidian 直接启动便签库。
 */
export function createWindowsDesktopStickyShortcut(
  options: DesktopStickyShortcutOptions
): CreateDesktopStickyShortcutResult {
  if (typeof process === "undefined" || process.platform !== "win32") {
    return {
      ok: false,
      error: "桌面快捷启动图标目前仅支持 Windows 系统。"
    };
  }

  const built = buildDesktopStickyShortcutSpec(options);
  if (!built.ok) {
    return {
      ok: false,
      error: built.error
    };
  }

  const { spec } = built;

  // 通过环境变量传递路径参数，配合无混淆明文 WScript.Shell 脚本，杜绝任何路径引号转义注入问题
  const psCommand = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$ErrorActionPreference = 'Stop'",
    "$desktopDir = if ($env:STICKY_LNK_DESKTOP_OVERRIDE) { $env:STICKY_LNK_DESKTOP_OVERRIDE } else { [Environment]::GetFolderPath('Desktop') }",
    "if (-not $desktopDir -or -not (Test-Path -LiteralPath $desktopDir)) { throw '未找到系统桌面目录。' }",
    "$lnkPath = Join-Path $desktopDir $env:STICKY_LNK_NAME",
    "$wsh = New-Object -ComObject WScript.Shell",
    "$shortcut = $wsh.CreateShortcut($lnkPath)",
    "$shortcut.TargetPath = $env:STICKY_LNK_TARGET",
    "$shortcut.Arguments = $env:STICKY_LNK_ARGS",
    "$shortcut.WorkingDirectory = $env:STICKY_LNK_WORKDIR",
    "$shortcut.IconLocation = $env:STICKY_LNK_ICON",
    "$shortcut.Description = $env:STICKY_LNK_DESC",
    "$shortcut.WindowStyle = 7",
    "$shortcut.Save()",
    "Write-Output $lnkPath"
  ].join("; ");

  try {
    const out = execFileSync(
      spec.targetPath,
      ["-NoProfile", "-NonInteractive", "-Command", psCommand],
      {
        encoding: "utf8",
        windowsHide: true,
        env: {
          ...process.env,
          STICKY_LNK_DESKTOP_OVERRIDE: options.desktopDirOverride
            ? path.resolve(options.desktopDirOverride)
            : "",
          STICKY_LNK_NAME: spec.shortcutName,
          STICKY_LNK_TARGET: spec.targetPath,
          STICKY_LNK_ARGS: spec.arguments,
          STICKY_LNK_WORKDIR: spec.workingDirectory,
          STICKY_LNK_ICON: spec.iconLocation,
          STICKY_LNK_DESC: spec.description
        }
      }
    ).trim();

    const shortcutPath = out.split(/\r?\n/).pop()?.trim() || "";
    if (!shortcutPath || !fs.existsSync(shortcutPath)) {
      return {
        ok: false,
        error: "桌面快捷方式创建未完成，请检查桌面目录写入权限。"
      };
    }

    return {
      ok: true,
      shortcutPath,
      targetPath: spec.targetPath,
      arguments: spec.arguments,
      iconPath: spec.iconPath
    };
  } catch (error) {
    return {
      ok: false,
      error: `创建桌面快捷方式失败：${
        error instanceof Error ? error.message : String(error)
      }`
    };
  }
}
