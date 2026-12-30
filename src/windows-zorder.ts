import * as crypto from "crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { EDGE_SNAP_THRESHOLD_PX, UTF8_BOM, type PinMode } from "./types";

export interface ZOrderApplyOptions {
  hwnd: bigint;
  mode: PinMode;
  skipTaskbar: boolean;
}

export interface NativeDragStartOptions {
  hwnd: bigint;
  enableEdgeSnap: boolean;
  snapThresholdDip?: number;
  logicalWidthDip?: number;
  logicalHeightDip?: number;
  anchorOffsetDipX?: number;
  anchorOffsetDipY?: number;
  requireMouseButton?: boolean;
}

export interface ZOrderApplyResult {
  ok: boolean;
  mode: PinMode;
  warning?: string;
}

/**
 * 从 Electron BrowserWindow.getNativeWindowHandle() 返回的 Buffer 解码 Win32 HWND。
 * Windows x64 为 8 字节小端整数，x86 为 4 字节小端整数。
 */
export function parseNativeHwndBuffer(buffer: unknown): bigint | null {
  if (!buffer || !(buffer instanceof Uint8Array)) {
    return null;
  }

  try {
    const view = new DataView(
      buffer.buffer,
      buffer.byteOffset,
      buffer.byteLength
    );

    if (buffer.byteLength >= 8) {
      const value = view.getBigUint64(0, true);
      return value > BigInt(0) ? value : null;
    }

    if (buffer.byteLength >= 4) {
      const value = BigInt(view.getUint32(0, true));
      return value > BigInt(0) ? value : null;
    }

    return null;
  } catch {
    return null;
  }
}

function normalizeThresholdDip(thresholdDip?: number): number {
  if (typeof thresholdDip !== "number" || !Number.isFinite(thresholdDip)) {
    return EDGE_SNAP_THRESHOLD_PX;
  }
  return Math.min(128, Math.max(0, Math.round(thresholdDip)));
}

/**
 * 构造发送给后台 Win32 助手的标准行协议命令（仅包含校验后的数字与固定枚举）。
 */
export function buildZOrderProtocolCommand(options: ZOrderApplyOptions): string {
  const { hwnd, mode, skipTaskbar } = options;
  if (hwnd <= BigInt(0)) {
    throw new Error("Invalid native HWND value.");
  }

  const normalizedMode: PinMode =
    mode === "top" || mode === "desktop" ? mode : "floating";
  const skipFlag = skipTaskbar ? "1" : "0";
  return `SET ${hwnd.toString()} ${normalizedMode} ${skipFlag}`;
}

export function buildBottomProtocolCommand(hwnd: bigint): string {
  if (hwnd <= BigInt(0)) {
    throw new Error("Invalid native HWND value.");
  }
  return `BOTTOM ${hwnd.toString()}`;
}

function normalizePositiveDip(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.max(1, Math.round(value));
}

function normalizeAnchorDip(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return -1;
  }
  return Math.round(value * 100) / 100;
}

export function buildDragStartProtocolCommand(
  options: NativeDragStartOptions
): string {
  const {
    hwnd,
    enableEdgeSnap,
    snapThresholdDip,
    logicalWidthDip,
    logicalHeightDip,
    anchorOffsetDipX,
    anchorOffsetDipY,
    requireMouseButton
  } = options;
  if (hwnd <= BigInt(0)) {
    throw new Error("Invalid native HWND value.");
  }
  const snapFlag = enableEdgeSnap ? "1" : "0";
  const threshold = normalizeThresholdDip(snapThresholdDip);
  const base = `DRAG_START ${hwnd.toString()} ${snapFlag} ${threshold}`;

  const normW = normalizePositiveDip(logicalWidthDip);
  const normH = normalizePositiveDip(logicalHeightDip);
  const hasExtended =
    normW > 0 ||
    normH > 0 ||
    anchorOffsetDipX !== undefined ||
    anchorOffsetDipY !== undefined ||
    requireMouseButton !== undefined;

  if (!hasExtended) {
    return base;
  }

  const ancX = normalizeAnchorDip(anchorOffsetDipX);
  const ancY = normalizeAnchorDip(anchorOffsetDipY);
  const reqBtn =
    requireMouseButton === undefined ? "-1" : requireMouseButton ? "1" : "0";
  return `${base} ${normW} ${normH} ${ancX} ${ancY} ${reqBtn}`;
}

export function buildDragStopProtocolCommand(): string {
  return "DRAG_STOP";
}

export function buildSnapProtocolCommand(
  hwnd: bigint,
  snapThresholdDip?: number,
  logicalWidthDip?: number,
  logicalHeightDip?: number
): string {
  if (hwnd <= BigInt(0)) {
    throw new Error("Invalid native HWND value.");
  }
  const base = `SNAP ${hwnd.toString()} ${normalizeThresholdDip(snapThresholdDip)}`;
  const normW = normalizePositiveDip(logicalWidthDip);
  const normH = normalizePositiveDip(logicalHeightDip);
  if (normW > 0 && normH > 0) {
    return `${base} ${normW} ${normH}`;
  }
  return base;
}

export function buildSyncSizeProtocolCommand(
  hwnd: bigint,
  logicalWidthDip: number,
  logicalHeightDip: number
): string {
  if (hwnd <= BigInt(0)) {
    throw new Error("Invalid native HWND value.");
  }
  const normW = normalizePositiveDip(logicalWidthDip);
  const normH = normalizePositiveDip(logicalHeightDip);
  if (normW <= 0 || normH <= 0) {
    throw new Error("Invalid logical window dimensions.");
  }
  return `SYNC_SIZE ${hwnd.toString()} ${normW} ${normH}`;
}

export function buildDragStopSnapProtocolCommand(
  hwnd: bigint,
  enableEdgeSnap: boolean,
  snapThresholdDip?: number,
  logicalWidthDip?: number,
  logicalHeightDip?: number
): string {
  if (hwnd <= BigInt(0)) {
    throw new Error("Invalid native HWND value.");
  }
  const snapFlag = enableEdgeSnap ? "1" : "0";
  const threshold = normalizeThresholdDip(snapThresholdDip);
  const normW = normalizePositiveDip(logicalWidthDip);
  const normH = normalizePositiveDip(logicalHeightDip);
  return `DRAG_STOP_SNAP ${hwnd.toString()} ${snapFlag} ${threshold} ${normW} ${normH}`;
}

export function buildMoveLockedProtocolCommand(
  hwnd: bigint,
  physX: number,
  physY: number,
  logicalWidthDip: number,
  logicalHeightDip: number
): string {
  if (hwnd <= BigInt(0)) {
    throw new Error("Invalid native HWND value.");
  }
  if (!Number.isFinite(physX) || !Number.isFinite(physY)) {
    throw new Error("Invalid physical coordinates.");
  }
  const normW = normalizePositiveDip(logicalWidthDip);
  const normH = normalizePositiveDip(logicalHeightDip);
  return `MOVE_LOCKED ${hwnd.toString()} ${Math.round(physX)} ${Math.round(physY)} ${normW} ${normH}`;
}

export const WIN32_HELPER_CSHARP_SOURCE = `
using System;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

public static class StickyWin32ZOrder {
    public const int GWL_EXSTYLE = -20;
    public const int GWLP_HWNDPARENT = -8;
    public const long WS_EX_TOOLWINDOW = 0x00000080L;
    public const long WS_EX_APPWINDOW = 0x00040000L;

    public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
    public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);

    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOZORDER = 0x0004;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_FRAMECHANGED = 0x0020;
    public const uint SWP_NOOWNERZORDER = 0x0200;
    public const uint SWP_NOSENDCHANGING = 0x0400;
    public const uint SWP_ASYNCWINDOWPOS = 0x4000;

    public const uint WM_NULL = 0x0000;
    public const uint SMTO_NORMAL = 0x0000;
    public const uint SMTO_ABORTIFHUNG = 0x0002;

    public const uint MONITOR_DEFAULTTONULL = 0x00000000;
    public const uint MONITOR_DEFAULTTONEAREST = 0x00000002;
    public const int MDT_EFFECTIVE_DPI = 0;
    public const int VK_LBUTTON = 0x01;
    public const int VK_RBUTTON = 0x02;
    public const int SM_SWAPBUTTON = 23;

    private const int PROCESS_POWER_THROTTLING = 4;
    private const uint PROCESS_POWER_THROTTLING_CURRENT_VERSION = 1;
    private const uint PROCESS_POWER_THROTTLING_EXECUTION_SPEED = 0x1;
    private const uint PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION = 0x4;

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_POWER_THROTTLING_STATE {
        public uint Version;
        public uint ControlMask;
        public uint StateMask;
    }

    private sealed class DragSessionConfig {
        public int Generation;
        public IntPtr Hwnd;
        public bool EnableSnap;
        public int SnapThresholdDip;
        public int LogicalWidthDip;
        public int LogicalHeightDip;
        public bool HasLogicalSize;
        public double AnchorDipX;
        public double AnchorDipY;
        public int PrimaryVk;
        public bool StopOnButtonRelease;
        public uint MaxDurationMs;
        public int InitW;
        public int InitH;
        public int StartCurX;
        public int StartCurY;
        public int StartWinX;
        public int StartWinY;
        public uint StartAnchorDpi;
        public uint InitialEnforcedDpi;
    }

    private static int DragGeneration = 0;
    private static volatile DragSessionConfig CurrentDragSession = null;
    private static Thread PersistentDragWorker = null;
    private static volatile bool WorkerDisposed = false;
    private static readonly ManualResetEvent DragWakeEvent = new ManualResetEvent(false);
    private static readonly ManualResetEvent DragIdleEvent = new ManualResetEvent(true);
    private static IntPtr ActiveDragHwnd = IntPtr.Zero;
    private static int ActiveLogicalWidthDip = 0;
    private static int ActiveLogicalHeightDip = 0;
    private static readonly object DragSyncRoot = new object();

    private static volatile bool UseSimulatedCursor = false;
    private static volatile int SimulatedCursorX = 0;
    private static volatile int SimulatedCursorY = 0;

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindowEx(IntPtr parentHandle, IntPtr childAfter, string className, string windowTitle);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SendMessageTimeoutW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsHungAppWindow(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromRect([In] ref RECT lprc, uint dwFlags);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

    [DllImport("winmm.dll")]
    private static extern uint timeBeginPeriod(uint uPeriod);

    [DllImport("winmm.dll")]
    private static extern uint timeEndPeriod(uint uPeriod);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetProcessInformation(
        IntPtr hProcess,
        int processInformationClass,
        ref PROCESS_POWER_THROTTLING_STATE processInformation,
        int processInformationSize
    );

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiFlag);

    [DllImport("shcore.dll", SetLastError = true)]
    private static extern int SetProcessDpiAwareness(int awareness);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr hwnd);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
    private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongW", SetLastError = true)]
    private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
    private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongW", SetLastError = true)]
    private static extern int SetWindowLong32(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool IsWindow(IntPtr hWnd);

    public static void EnablePerMonitorDpi() {
        try {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        } catch {}
        try {
            // PROCESS_PER_MONITOR_DPI_AWARE = 2
            if (SetProcessDpiAwareness(2) == 0) return;
        } catch {}
        try {
            SetProcessDPIAware();
        } catch {}
    }

    /**
     * 禁用 Windows 11 无窗口后台进程 EcoQoS 大小核降频与定时器分辨率节流 (IGNORE_TIMER_RESOLUTION)，
     * 仅允许在活跃拖拽期间按需获取 1ms 定时器精度；空闲静止时不调用 timeBeginPeriod(1)，保护笔记本续航。
     */
    private static void DisableBackgroundProcessThrottling() {
        try {
            PROCESS_POWER_THROTTLING_STATE state = new PROCESS_POWER_THROTTLING_STATE();
            state.Version = PROCESS_POWER_THROTTLING_CURRENT_VERSION;
            state.ControlMask =
                PROCESS_POWER_THROTTLING_EXECUTION_SPEED |
                PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION;
            state.StateMask = 0;
            SetProcessInformation(
                GetCurrentProcess(),
                PROCESS_POWER_THROTTLING,
                ref state,
                Marshal.SizeOf(typeof(PROCESS_POWER_THROTTLING_STATE))
            );
        } catch {}
        try {
            Process.GetCurrentProcess().PriorityClass = ProcessPriorityClass.AboveNormal;
        } catch {}
    }

    private static string SanitizeProtocolLine(string value) {
        if (string.IsNullOrEmpty(value)) return "";
        System.Text.StringBuilder sb = new System.Text.StringBuilder(value.Length);
        bool prevNewline = false;
        for (int i = 0; i < value.Length; i++) {
            char ch = value[i];
            if (ch == '\\r' || ch == '\\n') {
                if (!prevNewline) {
                    sb.Append(' ');
                    prevNewline = true;
                }
            } else {
                sb.Append(ch);
                prevNewline = false;
            }
        }
        return sb.ToString().Trim();
    }

    private static int RoundAwayFromZero(double val) {
        return (int)Math.Round(val, MidpointRounding.AwayFromZero);
    }

    private static bool TryGetEffectiveCursorPos(out POINT pt) {
        if (UseSimulatedCursor) {
            pt = new POINT();
            pt.X = SimulatedCursorX;
            pt.Y = SimulatedCursorY;
            return true;
        }
        return GetCursorPos(out pt);
    }

    /**
     * 同步零积压跨线程 SetWindowPos（剔除 SWP_ASYNCWINDOWPOS）：
     * 1. Win32 中 SWP_ASYNCWINDOWPOS 进入目标线程延后事件队列（排在 Chromium kMsgHaveWork 投递消息之后），
     *    而 SendMessageTimeout(WM_NULL) 走最高优先级 QS_SENDMESSAGE 抢先返回，无法真正栅栏同步，导致高速拖动堆积数百像素橡皮筋延迟；
     * 2. 直接跨线程同步 SetWindowPos 本身通过 QS_SENDMESSAGE 通道优先执行，天然实现队列深度 === 0 的单帧硬件反压合并，
     *    返回当下 GetWindowRect 与 GetDpiForWindow 100% 即时生效，配合 ~370ns 的 IsHungAppWindow 预检杜绝目标挂起时阻塞。
     */
    private static bool SafeSetWindowPosSync(
        IntPtr hwnd,
        IntPtr hWndInsertAfter,
        int x,
        int y,
        int cx,
        int cy,
        uint flags
    ) {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return false;
        try {
            if (IsHungAppWindow(hwnd)) return false;
        } catch {}
        // 先以 12ms 超时做微秒级 QS_SENDMESSAGE 探针：
        // - 活跃消息泵线程（Chromium CrBrowserMain / WPF，~20us 即响应）立即走同步 SetWindowPos（剔除 SWP_ASYNCWINDOWPOS，实现队列深度===0、停手 0px 滑行且 GetWindowRect 即刻一致）；
        // - 若目标线程正短暂阻塞在非消息泵系统调用中（尚未达 5s Hung 阈值），自动降级为 SWP_ASYNCWINDOWPOS 异步投递，绝不阻塞拖动与指令线程。
        IntPtr probeRes;
        bool responsive = SendMessageTimeoutW(
            hwnd,
            WM_NULL,
            IntPtr.Zero,
            IntPtr.Zero,
            SMTO_NORMAL | SMTO_ABORTIFHUNG,
            12,
            out probeRes
        ) != IntPtr.Zero;
        if (responsive) {
            return SetWindowPos(hwnd, hWndInsertAfter, x, y, cx, cy, flags & ~SWP_ASYNCWINDOWPOS);
        }
        return SetWindowPos(hwnd, hWndInsertAfter, x, y, cx, cy, flags | SWP_ASYNCWINDOWPOS);
    }

    public static uint GetWindowDpiSafe(IntPtr hwnd) {
        try {
            uint dpi = GetDpiForWindow(hwnd);
            if (dpi >= 48 && dpi <= 960) return dpi;
        } catch {}
        return 96;
    }

    private static uint GetMonitorDpiSafe(IntPtr hMon, uint fallbackDpi) {
        if (hMon != IntPtr.Zero) {
            try {
                uint dx = 0, dy = 0;
                if (GetDpiForMonitor(hMon, MDT_EFFECTIVE_DPI, out dx, out dy) == 0 && dx >= 48 && dx <= 960) {
                    return dx;
                }
            } catch {}
        }
        return (fallbackDpi >= 48 && fallbackDpi <= 960) ? fallbackDpi : 96u;
    }

    private static uint GetRectMonitorDpiSafe(RECT rc, uint fallbackDpi) {
        IntPtr hMon = MonitorFromRect(ref rc, MONITOR_DEFAULTTONEAREST);
        return GetMonitorDpiSafe(hMon, fallbackDpi);
    }

    public static IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex) {
        if (IntPtr.Size == 8) return GetWindowLongPtr64(hWnd, nIndex);
        return new IntPtr(GetWindowLong32(hWnd, nIndex));
    }

    public static IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong) {
        if (IntPtr.Size == 8) return SetWindowLongPtr64(hWnd, nIndex, dwNewLong);
        return new IntPtr(SetWindowLong32(hWnd, nIndex, dwNewLong.ToInt32()));
    }

    public static IntPtr FindDesktopOwner() {
        IntPtr progman = FindWindow("Progman", null);
        if (progman != IntPtr.Zero) {
            IntPtr defView = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (defView != IntPtr.Zero) return progman;
        }
        IntPtr worker = IntPtr.Zero;
        while ((worker = FindWindowEx(IntPtr.Zero, worker, "WorkerW", null)) != IntPtr.Zero) {
            IntPtr defView = FindWindowEx(worker, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (defView != IntPtr.Zero) return worker;
        }
        return progman;
    }

    private static bool TryGetMonitorAndWorkAreaForRect(RECT probeRect, out RECT monitorRect, out RECT workArea) {
        monitorRect = new RECT();
        workArea = new RECT();
        IntPtr hMon = MonitorFromRect(ref probeRect, MONITOR_DEFAULTTONEAREST);
        if (hMon == IntPtr.Zero) return false;
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfoW(hMon, ref mi)) return false;
        if (mi.rcWork.Right <= mi.rcWork.Left || mi.rcWork.Bottom <= mi.rcWork.Top) return false;
        monitorRect = mi.rcMonitor;
        workArea = mi.rcWork;
        return true;
    }

    private static bool TryGetWorkAreaForRect(RECT probeRect, out RECT workArea) {
        RECT monRect;
        return TryGetMonitorAndWorkAreaForRect(probeRect, out monRect, out workArea);
    }

    private static void ComputeAuthoritativePhysicalSize(uint dpi, int logicalWidthDip, int logicalHeightDip, out int physW, out int physH) {
        double scale = (dpi >= 48 && dpi <= 960) ? ((double)dpi / 96.0) : 1.0;
        physW = Math.Max(1, RoundAwayFromZero(logicalWidthDip * scale));
        physH = Math.Max(1, RoundAwayFromZero(logicalHeightDip * scale));
    }

    private static bool ApplySnapAxis(ref int pos, int size, int minEdge, int maxEdge, int thresholdPx, bool allowMinSnap, bool allowMaxSnap) {
        int distMin = allowMinSnap ? Math.Abs(pos - minEdge) : int.MaxValue;
        int distMax = allowMaxSnap ? Math.Abs((pos + size) - maxEdge) : int.MaxValue;
        if (allowMinSnap && distMin <= thresholdPx && distMin <= distMax) {
            if (pos != minEdge) {
                pos = minEdge;
                return true;
            }
            return false;
        }
        if (allowMaxSnap && distMax <= thresholdPx) {
            int snapped = maxEdge - size;
            if (pos != snapped) {
                pos = snapped;
                return true;
            }
            return false;
        }
        return false;
    }

    /**
     * 二阶段严格解耦物理尺寸收敛（Phase 2: 严禁携带坐标移动，强制同步执行 SWP_NOMOVE | SWP_NOSENDCHANGING）：
     * 1. Windows Per-Monitor DPI v2 内核在单次 SetWindowPos 中同时跨屏改位置与改尺寸时，会先按旧屏 DPI 解读尺寸再触发 WM_DPICHANGED 二次乘算缩放比。
     * 2. 通过同步 SWP_NOMOVE | SWP_NOSENDCHANGING 原地对齐当前窗口 DPI 对应的精确物理像素，
     *    既 100% 杜绝跨屏二次缩放膨胀，又绕过 Electron resizable:false 下 WM_GETMINMAXINFO 的 1px 夹紧拉锯。
     */
    private static bool EnforceLogicalSizeIfNeeded(IntPtr hwnd, int logicalWidthDip, int logicalHeightDip, bool waitIfTransitioning) {
        if (logicalWidthDip <= 0 || logicalHeightDip <= 0 || !IsWindow(hwnd)) return true;
        RECT rc = new RECT();
        uint winDpi = 96;
        int attempts = waitIfTransitioning ? 3 : 1;
        for (int i = 0; i < attempts; i++) {
            if (!GetWindowRect(hwnd, out rc)) return true;
            winDpi = GetWindowDpiSafe(hwnd);
            if (!waitIfTransitioning) break;
            uint monDpi = GetRectMonitorDpiSafe(rc, winDpi);
            if (winDpi == monDpi) break;
            if (i + 1 < attempts) {
                Thread.Sleep(1);
            }
        }
        int targetW, targetH;
        ComputeAuthoritativePhysicalSize(winDpi, logicalWidthDip, logicalHeightDip, out targetW, out targetH);
        int curW = rc.Right - rc.Left;
        int curH = rc.Bottom - rc.Top;
        if (curW != targetW || curH != targetH) {
            return SafeSetWindowPosSync(
                hwnd,
                IntPtr.Zero,
                0,
                0,
                targetW,
                targetH,
                SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOSENDCHANGING
            );
        }
        return true;
    }

    private static void EnsureWorkerStartedLocked() {
        if (PersistentDragWorker != null && PersistentDragWorker.IsAlive) return;
        WorkerDisposed = false;
        Thread worker = new Thread(new ThreadStart(DragWorkerLoop));
        worker.IsBackground = true;
        worker.Name = "StickyNativeDragWorker";
        try {
            worker.Priority = ThreadPriority.Highest;
        } catch {
            try { worker.Priority = ThreadPriority.AboveNormal; } catch {}
        }
        PersistentDragWorker = worker;
        worker.Start();
    }

    private static void DragWorkerLoop() {
        while (!WorkerDisposed) {
            DragWakeEvent.WaitOne();
            if (WorkerDisposed) break;

            DragSessionConfig cfg = null;
            lock (DragSyncRoot) {
                cfg = CurrentDragSession;
                if (cfg == null || cfg.Generation != Interlocked.CompareExchange(ref DragGeneration, 0, 0)) {
                    CurrentDragSession = null;
                    DragWakeEvent.Reset();
                    DragIdleEvent.Set();
                    continue;
                }
                DragIdleEvent.Reset();
            }

            RunDragSession(cfg);

            lock (DragSyncRoot) {
                if (CurrentDragSession == cfg) {
                    CurrentDragSession = null;
                    DragWakeEvent.Reset();
                    DragIdleEvent.Set();
                } else if (CurrentDragSession == null) {
                    DragWakeEvent.Reset();
                    DragIdleEvent.Set();
                }
            }
        }
    }

    private static void RunDragSession(DragSessionConfig cfg) {
        bool highResTimerAcquired = false;
        try {
            try {
                highResTimerAcquired = (timeBeginPeriod(1) == 0);
            } catch {}

            IntPtr hwnd = cfg.Hwnd;
            int myGen = cfg.Generation;
            int startedTick = Environment.TickCount;
            int lastCurX = cfg.StartCurX;
            int lastCurY = cfg.StartCurY;
            int lastWinX = cfg.StartWinX;
            int lastWinY = cfg.StartWinY;
            uint anchorDpi = cfg.StartAnchorDpi;
            uint lastEnforcedDpi = cfg.InitialEnforcedDpi;

            while (Interlocked.CompareExchange(ref DragGeneration, 0, 0) == myGen) {
                if (!IsWindow(hwnd)) break;
                uint elapsed = unchecked((uint)(Environment.TickCount - startedTick));
                if (elapsed > cfg.MaxDurationMs) break;
                if (cfg.StopOnButtonRelease && !UseSimulatedCursor && ((GetAsyncKeyState(cfg.PrimaryVk) & 0x8000) == 0)) break;

                POINT cur;
                if (!TryGetEffectiveCursorPos(out cur)) break;

                bool cursorMoved = (cur.X != lastCurX || cur.Y != lastCurY);
                if (!cursorMoved && lastEnforcedDpi == anchorDpi) {
                    Thread.Sleep(1);
                    continue;
                }

                lastCurX = cur.X;
                lastCurY = cur.Y;

                // 拖动途中严格保持 1:1 硬件光标锁定（禁止半途边缘吸附粘滞导致撕离屏幕边缘时出现 25px 冻结死区）；
                // 锚点比例绑定当前窗口生效 DPI (anchorDpi)，消除光标刚越过混合 DPI 接缝瞬间窗口横向跳飞脱手的顽疾。
                int curAuthW = cfg.InitW;
                int curAuthH = cfg.InitH;
                if (cfg.HasLogicalSize) {
                    ComputeAuthoritativePhysicalSize(anchorDpi, cfg.LogicalWidthDip, cfg.LogicalHeightDip, out curAuthW, out curAuthH);
                } else {
                    RECT curWin;
                    if (GetWindowRect(hwnd, out curWin)) {
                        int cw = curWin.Right - curWin.Left;
                        int ch = curWin.Bottom - curWin.Top;
                        if (cw > 0) curAuthW = cw;
                        if (ch > 0) curAuthH = ch;
                    }
                }

                double anchorScale = (anchorDpi >= 48 && anchorDpi <= 960) ? ((double)anchorDpi / 96.0) : 1.0;
                int offsetPxX = Math.Max(0, Math.Min(Math.Max(0, curAuthW - 1), RoundAwayFromZero(cfg.AnchorDipX * anchorScale)));
                int offsetPxY = Math.Max(0, Math.Min(Math.Max(0, curAuthH - 1), RoundAwayFromZero(cfg.AnchorDipY * anchorScale)));
                int nextX = cur.X - offsetPxX;
                int nextY = cur.Y - offsetPxY;

                // Phase 1: 同步零队列积压位置移动（严格携带 SWP_NOSIZE，自动合并中间高频鼠标采样点，停手 0px 滑行追赶）
                if (nextX != lastWinX || nextY != lastWinY) {
                    if (!SafeSetWindowPosSync(
                        hwnd,
                        IntPtr.Zero,
                        nextX,
                        nextY,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
                    )) {
                        break;
                    }
                    lastWinX = nextX;
                    lastWinY = nextY;
                }

                // 跨混合 DPI 显示器接缝滞回重锚定：仅当窗口真实 DPI 已切换且新比例下目标矩形亦稳定落于新显示器时，
                // 在同一帧原子更新重锚定坐标与物理尺寸，既零跳变防脱手又彻底杜绝接缝乒乓振荡。
                uint winDpi = GetWindowDpiSafe(hwnd);
                if (winDpi != anchorDpi) {
                    double newScale = (winDpi >= 48 && winDpi <= 960) ? ((double)winDpi / 96.0) : 1.0;
                    int newTargetW = curAuthW;
                    int newTargetH = curAuthH;
                    if (cfg.HasLogicalSize) {
                        ComputeAuthoritativePhysicalSize(winDpi, cfg.LogicalWidthDip, cfg.LogicalHeightDip, out newTargetW, out newTargetH);
                    }
                    int newOffX = Math.Max(0, Math.Min(Math.Max(0, newTargetW - 1), RoundAwayFromZero(cfg.AnchorDipX * newScale)));
                    int newOffY = Math.Max(0, Math.Min(Math.Max(0, newTargetH - 1), RoundAwayFromZero(cfg.AnchorDipY * newScale)));
                    RECT cand = new RECT();
                    cand.Left = cur.X - newOffX;
                    cand.Top = cur.Y - newOffY;
                    cand.Right = cand.Left + newTargetW;
                    cand.Bottom = cand.Top + newTargetH;
                    if (GetRectMonitorDpiSafe(cand, winDpi) == winDpi) {
                        if (cand.Left != lastWinX || cand.Top != lastWinY) {
                            if (!SafeSetWindowPosSync(
                                hwnd,
                                IntPtr.Zero,
                                cand.Left,
                                cand.Top,
                                0,
                                0,
                                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
                            )) {
                                break;
                            }
                            lastWinX = cand.Left;
                            lastWinY = cand.Top;
                        }
                        winDpi = GetWindowDpiSafe(hwnd);
                        anchorDpi = winDpi;
                    }
                }

                // Phase 2: 仅当窗口 DPI 发生实际切换（或初始尺寸未对齐）时执行一次 SWP_NOMOVE 精确收敛；同屏拖动全程 0 次 WM_SIZE
                if (cfg.HasLogicalSize && winDpi != lastEnforcedDpi) {
                    if (EnforceLogicalSizeIfNeeded(hwnd, cfg.LogicalWidthDip, cfg.LogicalHeightDip, false)) {
                        lastEnforcedDpi = winDpi;
                    }
                }

                POINT probeCur;
                if (!TryGetEffectiveCursorPos(out probeCur) || (probeCur.X == lastCurX && probeCur.Y == lastCurY)) {
                    Thread.Sleep(1);
                }
            }

            if (cfg.HasLogicalSize && IsWindow(hwnd) && Interlocked.CompareExchange(ref DragGeneration, 0, 0) == myGen) {
                EnforceLogicalSizeIfNeeded(hwnd, cfg.LogicalWidthDip, cfg.LogicalHeightDip, true);
            }
        } finally {
            if (highResTimerAcquired) {
                try { timeEndPeriod(1); } catch {}
            }
        }
    }

    public static string SyncLogicalSize(long rawHwnd, int logicalWidthDip, int logicalHeightDip) {
        IntPtr hwnd = new IntPtr(rawHwnd);
        if (!IsWindow(hwnd)) return "ERR:INVALID_HWND";
        if (logicalWidthDip <= 0 || logicalHeightDip <= 0) return "ERR:INVALID_SIZE";
        EnforceLogicalSizeIfNeeded(hwnd, logicalWidthDip, logicalHeightDip, false);
        return "OK";
    }

    public static string MoveLockedNative(long rawHwnd, int nextX, int nextY, int logicalWidthDip, int logicalHeightDip) {
        IntPtr hwnd = new IntPtr(rawHwnd);
        if (!IsWindow(hwnd)) return "ERR:INVALID_HWND";
        if (!SafeSetWindowPosSync(
            hwnd,
            IntPtr.Zero,
            nextX,
            nextY,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
        )) {
            return "ERR:MOVE_FAILED";
        }
        if (logicalWidthDip > 0 && logicalHeightDip > 0) {
            EnforceLogicalSizeIfNeeded(hwnd, logicalWidthDip, logicalHeightDip, true);
        }
        return "OK";
    }

    public static string StartDrag(
        long rawHwnd,
        bool enableSnap,
        int snapThresholdDip,
        int logicalWidthDip,
        int logicalHeightDip,
        double anchorDipX,
        double anchorDipY,
        int requireMouseButtonMode
    ) {
        IntPtr hwnd = new IntPtr(rawHwnd);
        if (!IsWindow(hwnd)) return "ERR:INVALID_HWND";

        RECT startRect;
        if (!GetWindowRect(hwnd, out startRect)) return "ERR:GET_RECT";

        POINT startCursor;
        if (!TryGetEffectiveCursorPos(out startCursor)) return "ERR:GET_CURSOR";

        uint startWinDpi = GetWindowDpiSafe(hwnd);
        int initW = Math.Max(1, startRect.Right - startRect.Left);
        int initH = Math.Max(1, startRect.Bottom - startRect.Top);
        bool hasLogicalSize = (logicalWidthDip > 0 && logicalHeightDip > 0);

        int primaryVk = (GetSystemMetrics(SM_SWAPBUTTON) != 0) ? VK_RBUTTON : VK_LBUTTON;
        bool buttonDownAtStart = UseSimulatedCursor || ((GetAsyncKeyState(primaryVk) & 0x8000) != 0);

        // 若由真实鼠标按下发起拖拽，但 IPC 抵达时鼠标物理按键已提前松开（快速轻拂），立即收敛尺寸并退出
        if (requireMouseButtonMode == 1 && !buttonDownAtStart) {
            lock (DragSyncRoot) {
                Interlocked.Increment(ref DragGeneration);
                CurrentDragSession = null;
                DragWakeEvent.Reset();
            }
            if (hasLogicalSize) {
                EnforceLogicalSizeIfNeeded(hwnd, logicalWidthDip, logicalHeightDip, true);
            }
            return "OK:RELEASED";
        }

        bool stopOnButtonRelease = !UseSimulatedCursor && (buttonDownAtStart || (requireMouseButtonMode == 1));
        uint maxDurationMs = stopOnButtonRelease ? 30000u : 8000u;

        double startScale = (startWinDpi >= 48 && startWinDpi <= 960) ? ((double)startWinDpi / 96.0) : 1.0;
        double resolvedAnchorDipX = (anchorDipX >= 0.0)
            ? anchorDipX
            : ((startCursor.X - startRect.Left) / startScale);
        double resolvedAnchorDipY = (anchorDipY >= 0.0)
            ? anchorDipY
            : ((startCursor.Y - startRect.Top) / startScale);

        if (hasLogicalSize) {
            resolvedAnchorDipX = Math.Max(0.0, Math.Min((double)Math.Max(1, logicalWidthDip - 2), resolvedAnchorDipX));
            resolvedAnchorDipY = Math.Max(0.0, Math.Min((double)Math.Max(1, logicalHeightDip - 2), resolvedAnchorDipY));
        }

        // Frame 0 即刻首帧追赶：当渲染层传入了 pointerdown 抓取锚点 (anchorDip >= 0) 时，
        // 收到 DRAG_START 当下立即以当前窗口生效 DPI 同步对齐硬件光标位置（无半途边缘吸附阻塞，1px 顺滑撕离边缘）
        int initialWinX = startRect.Left;
        int initialWinY = startRect.Top;
        uint activeAnchorDpi = startWinDpi;
        if (anchorDipX >= 0.0 && anchorDipY >= 0.0) {
            int frame0TargetW = initW;
            int frame0TargetH = initH;
            if (hasLogicalSize) {
                ComputeAuthoritativePhysicalSize(activeAnchorDpi, logicalWidthDip, logicalHeightDip, out frame0TargetW, out frame0TargetH);
            }
            double anchorScale0 = (activeAnchorDpi >= 48 && activeAnchorDpi <= 960) ? ((double)activeAnchorDpi / 96.0) : 1.0;
            int offset0X = Math.Max(0, Math.Min(Math.Max(0, frame0TargetW - 1), RoundAwayFromZero(resolvedAnchorDipX * anchorScale0)));
            int offset0Y = Math.Max(0, Math.Min(Math.Max(0, frame0TargetH - 1), RoundAwayFromZero(resolvedAnchorDipY * anchorScale0)));
            int frame0X = startCursor.X - offset0X;
            int frame0Y = startCursor.Y - offset0Y;

            if (frame0X != startRect.Left || frame0Y != startRect.Top) {
                if (SafeSetWindowPosSync(
                    hwnd,
                    IntPtr.Zero,
                    frame0X,
                    frame0Y,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
                )) {
                    initialWinX = frame0X;
                    initialWinY = frame0Y;
                    uint post0Dpi = GetWindowDpiSafe(hwnd);
                    if (post0Dpi != activeAnchorDpi) {
                        double newScale0 = (post0Dpi >= 48 && post0Dpi <= 960) ? ((double)post0Dpi / 96.0) : 1.0;
                        int newW0 = frame0TargetW;
                        int newH0 = frame0TargetH;
                        if (hasLogicalSize) {
                            ComputeAuthoritativePhysicalSize(post0Dpi, logicalWidthDip, logicalHeightDip, out newW0, out newH0);
                        }
                        int newOff0X = Math.Max(0, Math.Min(Math.Max(0, newW0 - 1), RoundAwayFromZero(resolvedAnchorDipX * newScale0)));
                        int newOff0Y = Math.Max(0, Math.Min(Math.Max(0, newH0 - 1), RoundAwayFromZero(resolvedAnchorDipY * newScale0)));
                        RECT cand0 = new RECT();
                        cand0.Left = startCursor.X - newOff0X;
                        cand0.Top = startCursor.Y - newOff0Y;
                        cand0.Right = cand0.Left + newW0;
                        cand0.Bottom = cand0.Top + newH0;
                        if (GetRectMonitorDpiSafe(cand0, post0Dpi) == post0Dpi) {
                            if (cand0.Left != initialWinX || cand0.Top != initialWinY) {
                                if (SafeSetWindowPosSync(
                                    hwnd,
                                    IntPtr.Zero,
                                    cand0.Left,
                                    cand0.Top,
                                    0,
                                    0,
                                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
                                )) {
                                    initialWinX = cand0.Left;
                                    initialWinY = cand0.Top;
                                }
                            }
                            activeAnchorDpi = GetWindowDpiSafe(hwnd);
                        }
                    }
                }
            }
        }

        uint currentWinDpi = GetWindowDpiSafe(hwnd);
        uint initialEnforcedDpi = currentWinDpi;
        if (hasLogicalSize) {
            RECT post0Rect;
            int curW0 = initW;
            int curH0 = initH;
            if (GetWindowRect(hwnd, out post0Rect)) {
                curW0 = Math.Max(1, post0Rect.Right - post0Rect.Left);
                curH0 = Math.Max(1, post0Rect.Bottom - post0Rect.Top);
            }
            int initAuthW, initAuthH;
            ComputeAuthoritativePhysicalSize(currentWinDpi, logicalWidthDip, logicalHeightDip, out initAuthW, out initAuthH);
            if (curW0 != initAuthW || curH0 != initAuthH) {
                if (!EnforceLogicalSizeIfNeeded(hwnd, logicalWidthDip, logicalHeightDip, false)) {
                    initialEnforcedDpi = 0u;
                }
            }
        }

        lock (DragSyncRoot) {
            EnsureWorkerStartedLocked();
            int myGen = Interlocked.Increment(ref DragGeneration);
            DragSessionConfig cfg = new DragSessionConfig();
            cfg.Generation = myGen;
            cfg.Hwnd = hwnd;
            cfg.EnableSnap = enableSnap;
            cfg.SnapThresholdDip = snapThresholdDip;
            cfg.LogicalWidthDip = hasLogicalSize ? logicalWidthDip : 0;
            cfg.LogicalHeightDip = hasLogicalSize ? logicalHeightDip : 0;
            cfg.HasLogicalSize = hasLogicalSize;
            cfg.AnchorDipX = resolvedAnchorDipX;
            cfg.AnchorDipY = resolvedAnchorDipY;
            cfg.PrimaryVk = primaryVk;
            cfg.StopOnButtonRelease = stopOnButtonRelease;
            cfg.MaxDurationMs = maxDurationMs;
            cfg.InitW = initW;
            cfg.InitH = initH;
            cfg.StartCurX = startCursor.X;
            cfg.StartCurY = startCursor.Y;
            cfg.StartWinX = initialWinX;
            cfg.StartWinY = initialWinY;
            cfg.StartAnchorDpi = activeAnchorDpi;
            cfg.InitialEnforcedDpi = initialEnforcedDpi;

            CurrentDragSession = cfg;
            ActiveDragHwnd = hwnd;
            ActiveLogicalWidthDip = cfg.LogicalWidthDip;
            ActiveLogicalHeightDip = cfg.LogicalHeightDip;
            DragIdleEvent.Reset();
            DragWakeEvent.Set();
        }

        return "OK";
    }

    private static void CancelActiveDragInternal(out IntPtr lastHwnd, out int lastW, out int lastH) {
        bool shouldWait = false;
        lock (DragSyncRoot) {
            Interlocked.Increment(ref DragGeneration);
            shouldWait = (CurrentDragSession != null);
            CurrentDragSession = null;
            DragWakeEvent.Reset();
            lastHwnd = ActiveDragHwnd;
            lastW = ActiveLogicalWidthDip;
            lastH = ActiveLogicalHeightDip;
            ActiveDragHwnd = IntPtr.Zero;
            ActiveLogicalWidthDip = 0;
            ActiveLogicalHeightDip = 0;
        }
        if (shouldWait) {
            try {
                DragIdleEvent.WaitOne(16);
            } catch {}
        }
    }

    public static string StopDrag() {
        IntPtr lastHwnd;
        int lastW;
        int lastH;
        CancelActiveDragInternal(out lastHwnd, out lastW, out lastH);
        if (lastHwnd != IntPtr.Zero && lastW > 0 && lastH > 0) {
            EnforceLogicalSizeIfNeeded(lastHwnd, lastW, lastH, true);
        }
        return "OK";
    }

    public static string StopAndSnap(long rawHwnd, bool enableSnap, int snapThresholdDip, int logicalWidthDip, int logicalHeightDip) {
        IntPtr lastHwnd;
        int lastW;
        int lastH;
        CancelActiveDragInternal(out lastHwnd, out lastW, out lastH);

        IntPtr hwnd = rawHwnd > 0 ? new IntPtr(rawHwnd) : lastHwnd;
        int effW = logicalWidthDip > 0 ? logicalWidthDip : lastW;
        int effH = logicalHeightDip > 0 ? logicalHeightDip : lastH;
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return "ERR:INVALID_HWND";

        if (enableSnap && snapThresholdDip > 0) {
            return SnapToWorkArea(hwnd.ToInt64(), snapThresholdDip, effW, effH);
        }
        if (effW > 0 && effH > 0) {
            EnforceLogicalSizeIfNeeded(hwnd, effW, effH, true);
        }
        return "OK:UNCHANGED";
    }

    public static string SnapToWorkArea(long rawHwnd, int snapThresholdDip, int logicalWidthDip, int logicalHeightDip) {
        IntPtr hwnd = new IntPtr(rawHwnd);
        if (!IsWindow(hwnd)) return "ERR:INVALID_HWND";

        RECT rc;
        if (!GetWindowRect(hwnd, out rc)) return "ERR:GET_RECT";
        int curW = rc.Right - rc.Left;
        int curH = rc.Bottom - rc.Top;
        if (curW <= 0 || curH <= 0) return "OK:UNCHANGED";

        uint dpi = GetWindowDpiSafe(hwnd);
        int targetW = curW;
        int targetH = curH;
        bool hasLogicalSize = (logicalWidthDip > 0 && logicalHeightDip > 0);
        if (hasLogicalSize) {
            ComputeAuthoritativePhysicalSize(dpi, logicalWidthDip, logicalHeightDip, out targetW, out targetH);
        }

        int nextX = rc.Left;
        int nextY = rc.Top;
        bool snappedX = false;
        bool snappedY = false;

        if (snapThresholdDip > 0) {
            RECT probe = new RECT();
            probe.Left = rc.Left;
            probe.Top = rc.Top;
            probe.Right = rc.Left + targetW;
            probe.Bottom = rc.Top + targetH;
            RECT work;
            if (TryGetWorkAreaForRect(probe, out work)) {
                int snapPx = Math.Max(1, RoundAwayFromZero(snapThresholdDip * (dpi / 96.0)));
                snappedX = ApplySnapAxis(ref nextX, targetW, work.Left, work.Right, snapPx, true, true);
                snappedY = ApplySnapAxis(ref nextY, targetH, work.Top, work.Bottom, snapPx, true, true);
            }
        }

        // Phase 1: 吸附位移严格使用同步 SWP_NOSIZE，绝不与尺寸变更耦合在同一次 SetWindowPos 中
        if (snappedX || snappedY) {
            SafeSetWindowPosSync(
                hwnd,
                IntPtr.Zero,
                nextX,
                nextY,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
            );
        }

        // Phase 2: 尺寸对齐严格使用同步 SWP_NOMOVE | SWP_NOSENDCHANGING
        if (hasLogicalSize) {
            EnforceLogicalSizeIfNeeded(hwnd, logicalWidthDip, logicalHeightDip, true);
        }

        return (snappedX || snappedY) ? "OK:SNAPPED" : "OK:UNCHANGED";
    }

    public static string SetSimulatedCursor(string arg1, string arg2) {
        if (string.Equals(arg1, "OFF", StringComparison.OrdinalIgnoreCase)) {
            UseSimulatedCursor = false;
            return "OK:SIM_OFF";
        }
        SimulatedCursorX = int.Parse(arg1, CultureInfo.InvariantCulture);
        SimulatedCursorY = int.Parse(arg2, CultureInfo.InvariantCulture);
        UseSimulatedCursor = true;
        return "OK:SIM_ON";
    }

    public static string ApplyMode(long rawHwnd, string mode, bool skipTaskbar) {
        IntPtr hwnd = new IntPtr(rawHwnd);
        if (!IsWindow(hwnd)) return "ERR:INVALID_HWND";

        long exStyle = GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64();
        if (skipTaskbar || mode == "desktop") {
            exStyle = (exStyle | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW;
        } else {
            exStyle = (exStyle & ~WS_EX_TOOLWINDOW) | WS_EX_APPWINDOW;
        }
        SetWindowLongPtr(hwnd, GWL_EXSTYLE, new IntPtr(exStyle));

        if (mode == "desktop") {
            IntPtr owner = FindDesktopOwner();
            if (owner != IntPtr.Zero) {
                SetWindowLongPtr(hwnd, GWLP_HWNDPARENT, owner);
            }
            SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
            SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            return "OK";
        }

        // 退出桌面层：解除桌面 Owner 绑定
        SetWindowLongPtr(hwnd, GWLP_HWNDPARENT, IntPtr.Zero);
        IntPtr targetOrder = mode == "top" ? HWND_TOPMOST : HWND_NOTOPMOST;
        SetWindowPos(hwnd, targetOrder, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        return "OK";
    }

    public static string SendToBottom(long rawHwnd) {
        IntPtr hwnd = new IntPtr(rawHwnd);
        if (!IsWindow(hwnd)) return "ERR:INVALID_HWND";
        SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
        return "OK";
    }

    public static void WarmupEngine() {
        EnablePerMonitorDpi();
        DisableBackgroundProcessThrottling();
        lock (DragSyncRoot) {
            EnsureWorkerStartedLocked();
        }
        int dummyW, dummyH;
        ComputeAuthoritativePhysicalSize(168, 340, 280, out dummyW, out dummyH);
        int snapPos = 5;
        ApplySnapAxis(ref snapPos, 340, 0, 1920, 14, true, true);
        POINT pt;
        TryGetEffectiveCursorPos(out pt);
        long parsedLong = long.Parse("12345", CultureInfo.InvariantCulture);
        double parsedDouble = double.Parse("12.5", CultureInfo.InvariantCulture);
        if (parsedLong > 0 && parsedDouble > 0) {
            StopDrag();
        }
    }

    public static void ShutdownEngine() {
        StopDrag();
        UseSimulatedCursor = false;
        lock (DragSyncRoot) {
            WorkerDisposed = true;
            CurrentDragSession = null;
            DragWakeEvent.Set();
        }
    }

    public static void RunCommandLoop() {
        WarmupEngine();
        Console.Out.WriteLine("READY");
        Console.Out.Flush();

        char[] sep = new char[] { ' ' };
        while (true) {
            string line = Console.In.ReadLine();
            if (line == null) {
                ShutdownEngine();
                break;
            }
            string trimmed = line.Trim();
            if (trimmed.Length == 0) continue;
            if (trimmed == "QUIT") {
                ShutdownEngine();
                break;
            }

            string[] parts = trimmed.Split(sep, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0) continue;

            string res = "ERR:UNKNOWN_CMD";
            try {
                string cmd = parts[0];
                if (cmd == "DRAG_START" && parts.Length >= 4) {
                    long hwnd = long.Parse(parts[1], CultureInfo.InvariantCulture);
                    bool snap = (parts[2] == "1");
                    int thresh = int.Parse(parts[3], CultureInfo.InvariantCulture);
                    int lw = parts.Length >= 5 ? int.Parse(parts[4], CultureInfo.InvariantCulture) : 0;
                    int lh = parts.Length >= 6 ? int.Parse(parts[5], CultureInfo.InvariantCulture) : 0;
                    double ax = parts.Length >= 7 ? double.Parse(parts[6], CultureInfo.InvariantCulture) : -1.0;
                    double ay = parts.Length >= 8 ? double.Parse(parts[7], CultureInfo.InvariantCulture) : -1.0;
                    int rm = parts.Length >= 9 ? int.Parse(parts[8], CultureInfo.InvariantCulture) : -1;
                    res = StartDrag(hwnd, snap, thresh, lw, lh, ax, ay, rm);
                } else if (cmd == "DRAG_STOP") {
                    res = StopDrag();
                } else if (cmd == "DRAG_STOP_SNAP" && parts.Length >= 4) {
                    long hwnd = long.Parse(parts[1], CultureInfo.InvariantCulture);
                    bool snap = (parts[2] == "1");
                    int thresh = int.Parse(parts[3], CultureInfo.InvariantCulture);
                    int lw = parts.Length >= 5 ? int.Parse(parts[4], CultureInfo.InvariantCulture) : 0;
                    int lh = parts.Length >= 6 ? int.Parse(parts[5], CultureInfo.InvariantCulture) : 0;
                    res = StopAndSnap(hwnd, snap, thresh, lw, lh);
                } else if (cmd == "SYNC_SIZE" && parts.Length >= 4) {
                    res = SyncLogicalSize(
                        long.Parse(parts[1], CultureInfo.InvariantCulture),
                        int.Parse(parts[2], CultureInfo.InvariantCulture),
                        int.Parse(parts[3], CultureInfo.InvariantCulture)
                    );
                } else if (cmd == "SIM_CURSOR" && parts.Length >= 2) {
                    res = SetSimulatedCursor(parts[1], parts.Length >= 3 ? parts[2] : "");
                } else if (cmd == "SNAP" && parts.Length >= 3) {
                    int lw = parts.Length >= 4 ? int.Parse(parts[3], CultureInfo.InvariantCulture) : 0;
                    int lh = parts.Length >= 5 ? int.Parse(parts[4], CultureInfo.InvariantCulture) : 0;
                    res = SnapToWorkArea(
                        long.Parse(parts[1], CultureInfo.InvariantCulture),
                        int.Parse(parts[2], CultureInfo.InvariantCulture),
                        lw,
                        lh
                    );
                } else if (cmd == "MOVE_LOCKED" && parts.Length >= 6) {
                    res = MoveLockedNative(
                        long.Parse(parts[1], CultureInfo.InvariantCulture),
                        int.Parse(parts[2], CultureInfo.InvariantCulture),
                        int.Parse(parts[3], CultureInfo.InvariantCulture),
                        int.Parse(parts[4], CultureInfo.InvariantCulture),
                        int.Parse(parts[5], CultureInfo.InvariantCulture)
                    );
                } else if (cmd == "SET" && parts.Length >= 4) {
                    res = ApplyMode(
                        long.Parse(parts[1], CultureInfo.InvariantCulture),
                        parts[2],
                        parts[3] == "1"
                    );
                } else if (cmd == "BOTTOM" && parts.Length >= 2) {
                    res = SendToBottom(long.Parse(parts[1], CultureInfo.InvariantCulture));
                }
            } catch (Exception ex) {
                string safeMsg = SanitizeProtocolLine(ex != null ? ex.Message : "UNKNOWN");
                res = "ERR:" + (safeMsg.Length > 0 ? safeMsg : "EXCEPTION");
            }

            Console.Out.WriteLine(SanitizeProtocolLine(res));
            Console.Out.Flush();
        }
    }
}
`;

export const WIN32_HELPER_CSHARP_HASH = crypto
  .createHash("sha256")
  .update(WIN32_HELPER_CSHARP_SOURCE)
  .digest("hex")
  .slice(0, 14);

export const WIN32_HELPER_SCRIPT = `
$ErrorActionPreference = 'Stop'
$csharpSource = @'
${WIN32_HELPER_CSHARP_SOURCE.trim()}
'@

if (-not ("StickyWin32ZOrder" -as [type])) {
    $cacheDir = [System.IO.Path]::GetTempPath()
    $cachedDll = Join-Path $cacheDir "sticky-win32-zorder-${WIN32_HELPER_CSHARP_HASH}.dll"
    $loaded = $false
    if (Test-Path -LiteralPath $cachedDll) {
        try {
            [void][System.Reflection.Assembly]::LoadFrom($cachedDll)
            $loaded = ($null -ne ("StickyWin32ZOrder" -as [type]))
        } catch {
            $loaded = $false
        }
    }
    if (-not $loaded) {
        $tmpDll = Join-Path $cacheDir ("sticky-win32-zorder-" + [Guid]::NewGuid().ToString("N") + ".dll")
        try {
            Add-Type -TypeDefinition $csharpSource -OutputAssembly $tmpDll -ErrorAction Stop
            try {
                Move-Item -LiteralPath $tmpDll -Destination $cachedDll -Force -ErrorAction Stop
                [void][System.Reflection.Assembly]::LoadFrom($cachedDll)
            } catch {
                if (Test-Path -LiteralPath $cachedDll) {
                    [void][System.Reflection.Assembly]::LoadFrom($cachedDll)
                } else {
                    [void][System.Reflection.Assembly]::LoadFrom($tmpDll)
                }
            }
        } catch {
            Add-Type -TypeDefinition $csharpSource -ErrorAction Stop
        } finally {
            if (Test-Path -LiteralPath $tmpDll) {
                try { Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue } catch {}
            }
        }
    }
}

try {
    [StickyWin32ZOrder]::RunCommandLoop()
} catch {
    $safeMsg = ($_.Exception.Message -replace "[\\r\\n]+", " ").Trim()
    [Console]::Error.WriteLine("ERR:$safeMsg")
    [Console]::Error.Flush()
    exit 1
}
`;

/**
 * 将 Win32 常驻助手脚本落盘到系统临时目录并通过 -File 启动：
 * 彻底解决 powershell.exe -Command - 在未收到 stdin EOF 前阻塞脚本执行、与 [Console]::In.ReadLine() 争抢标准输入的问题。
 */
export function ensureWin32HelperScriptFile(
  preferredDir?: string | null
): string | null {
  const content = `${UTF8_BOM}${WIN32_HELPER_SCRIPT.trimStart()}`;
  const candidates: string[] = [];
  if (preferredDir) {
    candidates.push(path.join(preferredDir, "sticky-win32-helper.ps1"));
  }
  candidates.push(
    path.join(os.tmpdir(), "sticky-popout-notes-win32-helper.ps1")
  );

  for (const targetPath of candidates) {
    try {
      const existing = fs.existsSync(targetPath)
        ? fs.readFileSync(targetPath, "utf8")
        : null;
      if (existing !== content) {
        fs.writeFileSync(targetPath, content, "utf8");
      }
      return targetPath;
    } catch {
      // Try next writable directory
    }
  }
  return null;
}

/**
 * Windows 三态桌面层级与原生内核级窗口拖动助手：
 * 通过常驻隐藏 PowerShell 进程（开启 Per-Monitor DPI Aware V2）直接驱动 Win32 user32 调用（响应 < 1ms）：
 * 1. 实现「普通浮窗 / 始终置顶 / 贴桌面壁纸层（免疫 Win+D 且兼容 Wallpaper Engine）」；
 * 2. 提供基于 250Hz 物理像素光标跟踪 + `SetWindowPos(..., SWP_NOSIZE)` 的原生窗口拖动与物理像素边缘吸附，
 *    从 Windows 内核层彻底消除 Electron/Chromium 高分屏与跨屏移动时尺寸不断扩大的缺陷。
 */
export class WindowsDesktopZOrderBridge {
  private child: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<boolean> | null = null;
  private isHelperReady = false;
  private pendingLines: Array<(line: string) => void> = [];
  private stdoutBuffer = "";
  private lastStderrSnippet = "";
  private isDisposed = false;
  private readonly hwndCache = new WeakMap<object, bigint>();

  isSupported(): boolean {
    return typeof process !== "undefined" && process.platform === "win32";
  }

  isReadySync(): boolean {
    return Boolean(
      this.isSupported() &&
        !this.isDisposed &&
        this.isHelperReady &&
        this.child &&
        !this.child.killed
    );
  }

  /**
   * 读取并缓存 BrowserWindow 的原生 Win32 HWND（整个窗口生命周期内仅需一次 IPC，后续 O(1) 纳秒级命中）。
   */
  resolveNativeHandle(browserWindow: any, explicitHwnd?: bigint | null): bigint | null {
    if (typeof explicitHwnd === "bigint" && explicitHwnd > BigInt(0)) {
      if (browserWindow && typeof browserWindow === "object") {
        this.hwndCache.set(browserWindow, explicitHwnd);
      }
      return explicitHwnd;
    }
    return this.readNativeHandle(browserWindow);
  }

  /**
   * 后台非阻塞预热常驻 Win32 助手进程，确保用户首次拖动顶栏即享受 < 1ms 零冷启动响应。
   */
  warmup(): Promise<boolean> {
    if (!this.isSupported() || this.isDisposed) {
      return Promise.resolve(false);
    }
    return this.ensureStarted();
  }

  async applyWindowPinMode(
    browserWindow: any,
    mode: PinMode,
    skipTaskbar: boolean
  ): Promise<ZOrderApplyResult> {
    if (!this.isSupported()) {
      return {
        ok: mode !== "desktop",
        mode: mode === "desktop" ? "floating" : mode,
        warning:
          mode === "desktop"
            ? "贴桌面壁纸层模式目前仅支持 Windows 系统。"
            : undefined
      };
    }

    const rawHandle = this.readNativeHandle(browserWindow);
    if (!rawHandle) {
      return {
        ok: false,
        mode,
        warning: "无法获取当前窗口的原生句柄（BrowserWindow.getNativeWindowHandle 不可用）。"
      };
    }

    const command = buildZOrderProtocolCommand({
      hwnd: rawHandle,
      mode,
      skipTaskbar
    });
    const response = await this.sendCommand(command);

    if (response === "OK") {
      return { ok: true, mode };
    }

    return {
      ok: false,
      mode,
      warning: response || "Windows 桌面层级助手未响应。"
    };
  }

  async sendWindowToBottom(browserWindow: any): Promise<boolean> {
    if (!this.isSupported()) {
      return false;
    }

    const rawHandle = this.readNativeHandle(browserWindow);
    if (!rawHandle) {
      return false;
    }

    const response = await this.sendCommand(
      buildBottomProtocolCommand(rawHandle)
    );
    return response === "OK";
  }

  async startNativeWindowDrag(
    browserWindow: any,
    options?: {
      enableEdgeSnap?: boolean;
      snapThresholdDip?: number;
      logicalWidthDip?: number;
      logicalHeightDip?: number;
      anchorOffsetDipX?: number;
      anchorOffsetDipY?: number;
      requireMouseButton?: boolean;
      cachedHwnd?: bigint | null;
    }
  ): Promise<boolean> {
    if (!this.isSupported()) {
      return false;
    }

    const rawHandle = this.resolveNativeHandle(
      browserWindow,
      options?.cachedHwnd
    );
    if (!rawHandle) {
      return false;
    }

    const command = buildDragStartProtocolCommand({
      hwnd: rawHandle,
      enableEdgeSnap: options?.enableEdgeSnap !== false,
      snapThresholdDip: options?.snapThresholdDip ?? EDGE_SNAP_THRESHOLD_PX,
      logicalWidthDip: options?.logicalWidthDip,
      logicalHeightDip: options?.logicalHeightDip,
      anchorOffsetDipX: options?.anchorOffsetDipX,
      anchorOffsetDipY: options?.anchorOffsetDipY,
      requireMouseButton: options?.requireMouseButton
    });
    const response = await this.sendCommand(command);
    return response === "OK" || response === "OK:RELEASED";
  }

  async moveWindowLockedNative(
    browserWindow: any,
    physX: number,
    physY: number,
    logicalWidthDip: number,
    logicalHeightDip: number,
    cachedHwnd?: bigint | null
  ): Promise<boolean> {
    if (!this.isSupported()) {
      return false;
    }
    const rawHandle = this.resolveNativeHandle(browserWindow, cachedHwnd);
    if (!rawHandle) {
      return false;
    }
    const response = await this.sendCommand(
      buildMoveLockedProtocolCommand(
        rawHandle,
        physX,
        physY,
        logicalWidthDip,
        logicalHeightDip
      )
    );
    return response === "OK";
  }

  async stopNativeWindowDrag(): Promise<boolean> {
    if (!this.isSupported() || !this.child || this.child.killed) {
      return false;
    }

    const response = await this.sendCommand(buildDragStopProtocolCommand());
    return response === "OK";
  }

  async stopAndSnapWindowNative(
    browserWindow: any,
    options?: {
      enableEdgeSnap?: boolean;
      snapThresholdDip?: number;
      logicalWidthDip?: number;
      logicalHeightDip?: number;
      cachedHwnd?: bigint | null;
    }
  ): Promise<{ ok: boolean; snapped: boolean }> {
    if (!this.isSupported() || !this.child || this.child.killed) {
      return { ok: false, snapped: false };
    }
    const rawHandle = this.resolveNativeHandle(
      browserWindow,
      options?.cachedHwnd
    );
    if (!rawHandle) {
      const stopped = await this.stopNativeWindowDrag();
      return { ok: stopped, snapped: false };
    }
    const response = await this.sendCommand(
      buildDragStopSnapProtocolCommand(
        rawHandle,
        options?.enableEdgeSnap !== false,
        options?.snapThresholdDip ?? EDGE_SNAP_THRESHOLD_PX,
        options?.logicalWidthDip,
        options?.logicalHeightDip
      )
    );
    if (response === "OK:SNAPPED") {
      return { ok: true, snapped: true };
    }
    if (response === "OK:UNCHANGED" || response === "OK") {
      return { ok: true, snapped: false };
    }
    return { ok: false, snapped: false };
  }

  async snapWindowToWorkAreaNative(
    browserWindow: any,
    snapThresholdDip = EDGE_SNAP_THRESHOLD_PX,
    logicalWidthDip?: number,
    logicalHeightDip?: number,
    cachedHwnd?: bigint | null
  ): Promise<{ ok: boolean; snapped: boolean }> {
    if (!this.isSupported()) {
      return { ok: false, snapped: false };
    }

    const rawHandle = this.resolveNativeHandle(browserWindow, cachedHwnd);
    if (!rawHandle) {
      return { ok: false, snapped: false };
    }

    const response = await this.sendCommand(
      buildSnapProtocolCommand(
        rawHandle,
        snapThresholdDip,
        logicalWidthDip,
        logicalHeightDip
      )
    );
    if (response === "OK:SNAPPED") {
      return { ok: true, snapped: true };
    }
    if (response === "OK:UNCHANGED") {
      return { ok: true, snapped: false };
    }
    return { ok: false, snapped: false };
  }

  async syncWindowLogicalSizeNative(
    browserWindow: any,
    logicalWidthDip: number,
    logicalHeightDip: number,
    cachedHwnd?: bigint | null
  ): Promise<boolean> {
    if (!this.isSupported()) {
      return false;
    }

    const rawHandle = this.resolveNativeHandle(browserWindow, cachedHwnd);
    if (!rawHandle) {
      return false;
    }

    const normW = normalizePositiveDip(logicalWidthDip);
    const normH = normalizePositiveDip(logicalHeightDip);
    if (normW <= 0 || normH <= 0) {
      return false;
    }

    const response = await this.sendCommand(
      buildSyncSizeProtocolCommand(rawHandle, normW, normH)
    );
    return response === "OK";
  }

  /**
   * 仅供无焦点集成测试注入虚拟光标轨迹（遵循 R7 严禁调用 SetCursorPos 争抢用户宿主机物理鼠标）。
   */
  async setSimulatedCursorForTesting(
    x: number | null,
    y?: number
  ): Promise<boolean> {
    if (!this.isSupported()) {
      return false;
    }
    if (x === null || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) {
      const offRes = await this.sendCommand("SIM_CURSOR OFF");
      return offRes === "OK:SIM_OFF";
    }
    const onRes = await this.sendCommand(
      `SIM_CURSOR ${Math.round(x)} ${Math.round(y)}`
    );
    return onRes === "OK:SIM_ON";
  }

  dispose(): void {
    this.isDisposed = true;
    this.isHelperReady = false;
    const child = this.child;
    this.child = null;
    this.readyPromise = null;
    this.stdoutBuffer = "";

    while (this.pendingLines.length > 0) {
      const resolve = this.pendingLines.shift();
      resolve?.("ERR:DISPOSED");
    }

    if (child) {
      try {
        if (!child.stdin.destroyed && child.stdin.writable) {
          child.stdin.write("DRAG_STOP\nQUIT\n");
          child.stdin.end();
        }
      } catch {
        // Ignore stdin close errors
      }
      const killTimer = setTimeout(() => {
        try {
          if (!child.killed) {
            child.kill();
          }
        } catch {
          // Ignore kill errors
        }
      }, 300);
      if (typeof killTimer.unref === "function") {
        killTimer.unref();
      }
    }
  }

  private resetChildProcess(
    targetChild: ChildProcessWithoutNullStreams | null,
    reason: string
  ): void {
    if (targetChild && this.child !== targetChild) {
      return;
    }
    const activeChild = this.child;
    this.child = null;
    this.readyPromise = null;
    this.isHelperReady = false;
    this.stdoutBuffer = "";

    while (this.pendingLines.length > 0) {
      const waiter = this.pendingLines.shift();
      waiter?.(reason);
    }

    if (activeChild) {
      try {
        if (!activeChild.stdin.destroyed && activeChild.stdin.writable) {
          activeChild.stdin.write("DRAG_STOP\nQUIT\n");
          activeChild.stdin.end();
        }
      } catch {
        // 忽略关闭阶段 stdin 写入错误
      }
      try {
        if (!activeChild.killed) {
          activeChild.kill();
        }
      } catch {
        // 忽略子进程清理错误
      }
    }
  }

  private readNativeHandle(browserWindow: any): bigint | null {
    if (!browserWindow) {
      return null;
    }
    if (typeof browserWindow === "bigint") {
      return browserWindow > BigInt(0) ? browserWindow : null;
    }
    if (typeof browserWindow === "object") {
      const cached = this.hwndCache.get(browserWindow);
      if (cached !== undefined) {
        return cached;
      }
    }
    try {
      const buf = browserWindow?.getNativeWindowHandle?.();
      const parsed = parseNativeHwndBuffer(buf);
      if (parsed && typeof browserWindow === "object") {
        this.hwndCache.set(browserWindow, parsed);
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private async ensureStarted(): Promise<boolean> {
    if (this.isDisposed || !this.isSupported()) {
      return false;
    }

    if (this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          this.isHelperReady = ok;
          resolve(ok);
        }
      };

      try {
        const helperScriptPath = ensureWin32HelperScriptFile();
        if (!helperScriptPath) {
          this.readyPromise = null;
          finish(false);
          return;
        }

        const child = spawn(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
            helperScriptPath
          ],
          {
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true
          }
        );

        this.child = child;
        this.stdoutBuffer = "";
        this.lastStderrSnippet = "";

        const timeout = setTimeout(() => {
          this.resetChildProcess(child, "ERR:STARTUP_TIMEOUT");
          finish(false);
        }, 15000);

        // 持续消费 stderr 管道并截断保留末尾摘要，防止 Windows 4KB 管道写满引发子进程死锁
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (chunk: string) => {
          const combined = `${this.lastStderrSnippet}${chunk}`;
          this.lastStderrSnippet =
            combined.length > 1024 ? combined.slice(-1024) : combined;
        });
        child.stderr.on("error", () => {
          // 忽略子进程退出时的 stderr 流错误
        });

        // 捕获 stdin 异步写入错误（如 EPIPE），避免子进程异常退出导致宿主未捕获崩溃
        child.stdin.on("error", () => {
          clearTimeout(timeout);
          this.resetChildProcess(child, "ERR:STDIN_ERROR");
          finish(false);
        });

        child.stdout.setEncoding("utf8");
        child.stdout.on("error", () => {
          clearTimeout(timeout);
          this.resetChildProcess(child, "ERR:STDOUT_ERROR");
          finish(false);
        });
        child.stdout.on("data", (chunk: string) => {
          if (this.child !== child) {
            return;
          }
          this.stdoutBuffer += chunk;
          let newlineIdx = this.stdoutBuffer.indexOf("\n");
          while (newlineIdx !== -1) {
            const line = this.stdoutBuffer.slice(0, newlineIdx).trim();
            this.stdoutBuffer = this.stdoutBuffer.slice(newlineIdx + 1);
            if (!settled && line === "READY") {
              clearTimeout(timeout);
              finish(true);
            } else if (line) {
              const waiter = this.pendingLines.shift();
              waiter?.(line);
            }
            newlineIdx = this.stdoutBuffer.indexOf("\n");
          }
        });

        child.on("exit", () => {
          clearTimeout(timeout);
          this.resetChildProcess(child, "ERR:EXITED");
          finish(false);
        });

        child.on("error", () => {
          clearTimeout(timeout);
          this.resetChildProcess(child, "ERR:PROCESS_ERROR");
          finish(false);
        });
      } catch {
        this.readyPromise = null;
        finish(false);
      }
    });

    return this.readyPromise;
  }

  private async sendCommand(command: string): Promise<string> {
    const ready = await this.ensureStarted();
    const activeChild = this.child;
    if (!ready || !activeChild || activeChild.killed) {
      return "ERR:UNAVAILABLE";
    }

    const cleanCommand = command.replace(/[\r\n]+/g, " ").trim();
    if (!cleanCommand) {
      return "ERR:EMPTY_CMD";
    }

    return new Promise<string>((resolve) => {
      let settled = false;
      const waiter = (line: string) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(line);
        }
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          const idx = this.pendingLines.indexOf(waiter);
          if (idx !== -1) {
            this.pendingLines.splice(idx, 1);
          }
          resolve("ERR:TIMEOUT");
          // 超时时安全清理并重置子进程，杜绝晚到响应导致 pendingLines 永久 FIFO 错位
          this.resetChildProcess(activeChild, "ERR:PROTOCOL_RESET");
        }
      }, 2000);

      this.pendingLines.push(waiter);

      try {
        if (activeChild.stdin.destroyed || !activeChild.stdin.writable) {
          throw new Error("STDIN_NOT_WRITABLE");
        }
        activeChild.stdin.write(`${cleanCommand}\n`);
      } catch (error) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          const idx = this.pendingLines.indexOf(waiter);
          if (idx !== -1) {
            this.pendingLines.splice(idx, 1);
          }
          resolve(`ERR:${error instanceof Error ? error.message : String(error)}`);
          this.resetChildProcess(activeChild, "ERR:STDIN_WRITE_FAILED");
        }
      }
    });
  }
}
