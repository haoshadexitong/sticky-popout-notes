import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const ALLOWED_INVOKE_PREFIX = "sticky-popout-notes:";

/**
 * 构建安全隔离的 Electron Preload 脚本文本：
 * 启用 contextIsolation: true 且关闭 nodeIntegration，
 * 仅向透明便签渲染层暴露最小白名单 IPC 桥接（杜绝向 DOM 暴露 fs / child_process）。
 */
export function buildTransparentPreloadSource(): string {
  return `"use strict";
const { contextBridge, ipcRenderer } = require("electron");
const ALLOWED_PREFIX = ${JSON.stringify(ALLOWED_INVOKE_PREFIX)};
const MIN_WIDTH = 220;
const MIN_COLLAPSED_HEIGHT = 36;

function assertAllowedChannel(channel) {
  if (typeof channel !== "string" || !channel.startsWith(ALLOWED_PREFIX)) {
    throw new Error("Blocked unauthorized IPC channel: " + String(channel));
  }
}

let cachedRemoteWindow = null;

function getRemoteCurrentWindow() {
  if (cachedRemoteWindow !== null) {
    return cachedRemoteWindow;
  }
  try {
    const electron = require("electron");
    cachedRemoteWindow =
      electron && electron.remote && typeof electron.remote.getCurrentWindow === "function"
        ? electron.remote.getCurrentWindow()
        : null;
    return cachedRemoteWindow;
  } catch (_) {
    return null;
  }
}

contextBridge.exposeInMainWorld("stickyBridge", {
  invoke(channel, payload) {
    assertAllowedChannel(channel);
    return ipcRenderer.invoke(channel, payload);
  },
  on(channel, listener) {
    assertAllowedChannel(channel);
    if (typeof listener !== "function") {
      return () => {};
    }
    const wrapped = (_event, payload) => {
      listener(payload);
    };
    ipcRenderer.on(channel, wrapped);
    return () => {
      if (typeof ipcRenderer.removeListener === "function") {
        ipcRenderer.removeListener(channel, wrapped);
      } else if (typeof ipcRenderer.off === "function") {
        ipcRenderer.off(channel, wrapped);
      }
    };
  },
  readBounds() {
    try {
      const win = getRemoteCurrentWindow();
      const bounds = win && typeof win.getBounds === "function" ? win.getBounds() : null;
      if (!bounds) return null;
      return {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height
      };
    } catch (_) {
      return null;
    }
  },
  setPosition(x, y) {
    try {
      const nx = Number(x);
      const ny = Number(y);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) return false;
      const win = getRemoteCurrentWindow();
      if (!win) return false;
      if (typeof win.setBounds === "function" && typeof win.getBounds === "function") {
        const cur = win.getBounds();
        if (cur) {
          win.setBounds({
            x: Math.round(nx),
            y: Math.round(ny),
            width: Math.max(MIN_WIDTH, Math.round(cur.width)),
            height: Math.max(MIN_COLLAPSED_HEIGHT, Math.round(cur.height))
          });
          return true;
        }
      }
      if (typeof win.setPosition === "function") {
        win.setPosition(Math.round(nx), Math.round(ny));
        return true;
      }
    } catch (_) {}
    return false;
  },
  setBounds(nextBounds) {
    try {
      if (!nextBounds || typeof nextBounds !== "object") return false;
      const win = getRemoteCurrentWindow();
      if (!win || typeof win.setBounds !== "function") return false;
      const current = typeof win.getBounds === "function" ? win.getBounds() : null;
      const x = Number.isFinite(Number(nextBounds.x))
        ? Math.round(Number(nextBounds.x))
        : (current ? current.x : 0);
      const y = Number.isFinite(Number(nextBounds.y))
        ? Math.round(Number(nextBounds.y))
        : (current ? current.y : 0);
      const width = Number.isFinite(Number(nextBounds.width))
        ? Math.max(MIN_WIDTH, Math.round(Number(nextBounds.width)))
        : (current ? current.width : 340);
      const height = Number.isFinite(Number(nextBounds.height))
        ? Math.max(MIN_COLLAPSED_HEIGHT, Math.round(Number(nextBounds.height)))
        : (current ? current.height : 280);
      win.setBounds({ x, y, width, height });
      return true;
    } catch (_) {}
    return false;
  },
  setSize(width, height) {
    try {
      const nw = Number(width);
      const nh = Number(height);
      if (!Number.isFinite(nw) || !Number.isFinite(nh)) return false;
      const win = getRemoteCurrentWindow();
      if (win && typeof win.setSize === "function") {
        win.setSize(
          Math.max(MIN_WIDTH, Math.round(nw)),
          Math.max(MIN_COLLAPSED_HEIGHT, Math.round(nh))
        );
        return true;
      }
    } catch (_) {}
    return false;
  },
  requestResize(channel, payload) {
    assertAllowedChannel(channel);
    return ipcRenderer.invoke(channel, payload);
  },
  closeFallback() {
    try {
      const win = getRemoteCurrentWindow();
      if (win && typeof win.close === "function") {
        win.close();
        return true;
      }
    } catch (_) {}
    return false;
  },
  isIsolatedBridge: true
});
`;
}

/**
 * 将 Preload 脚本落盘到插件目录或系统临时目录（与 main.js 单文件分发完全兼容）。
 */
export function ensureTransparentPreloadFile(preferredDir?: string | null): string | null {
  const source = buildTransparentPreloadSource();
  const candidates: string[] = [];

  if (preferredDir) {
    candidates.push(path.join(preferredDir, "sticky-transparent-preload.cjs"));
  }
  candidates.push(path.join(os.tmpdir(), "sticky-popout-notes-preload.cjs"));

  for (const targetPath of candidates) {
    try {
      const existing = fs.existsSync(targetPath)
        ? fs.readFileSync(targetPath, "utf8")
        : null;
      if (existing !== source) {
        fs.writeFileSync(targetPath, source, "utf8");
      }
      return targetPath;
    } catch {
      // Try next writable location
    }
  }

  return null;
}
