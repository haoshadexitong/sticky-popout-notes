<#
.SYNOPSIS
    桌面透明便签 - Windows 原生 WPF 独立常驻桌面伴侣（零第三方依赖，v0.9.0 纯净中文版）
.DESCRIPTION
    与 Obsidian 插件「桌面透明便签」(sticky-popout-notes) 共用本地 Markdown 文件与 sticky-state.json 旁路状态存储。
    完整特性：
    - 默认纯净零属性模式（sticky-state.json 双端共享外观与坐标，自动净化旧版冗长英文 YAML，可选 3 项极简中文属性模式）
    - 支持传入单个/多个 .md 文件或整个 Obsidian 库文件夹批量启动（兼容 -NotePaths 与 -Path 参数）
    - 12px 圆角双层高光卡片 + 柔和阴影 + 低透明度(<45%)/悬停边界增强发光 + 5px 精致圆角细滚动条
    - 24 色预设色卡 + 自定义 #RRGGBB + 背景不透明度 + 文字色调 + 字号(12~20) + 行距(1.3~2.0) + 已完成待办(保持原位/自动沉底/折叠收纳) + 失焦自动回预览 + 撤销/恢复默认
    - 极简自动收起底栏：静止仅留轻量 + 胶囊与渐隐状态微标，悬停/点击展开快加待办框，240x220 小尺寸下零遮挡
    - 15px WPF Path 线性矢量顶栏图标 + 纯简体中文提示 + 高辨识度三态图钉（空心斜置浮窗 / 实心琥珀置顶 / 显示器底座青蓝贴桌面）
    - 多尺寸 sticky-note.ico 加载 + GDI+ 动态折角便签图标兜底 + 单实例系统托盘菜单（含打开便签所在文件夹）与安全销毁
    - 单击正文非复选框区 / Ctrl+E 无感切换编辑，Esc 或失焦自动保存返回预览
    - 基于 BaseBody 的 C# 行级三路智能合并（并发追加/异行勾选静默合并绝不误弹黄条，同行真冲突支持展开改动摘要）
    - 右下角斜纹缩放手柄（最小 220x160）、14px 屏幕边缘高 DPI 轻吸附、42px 卷帘折叠胶囊、礼貌全局快捷键 Ctrl+Alt+Shift+N / Ctrl+Alt+Shift+S
#>
[CmdletBinding(PositionalBinding = $false)]
param(
    [Parameter(Position = 0)]
    [Alias("Path", "Paths")]
    [string]$NotePaths = "",
    [switch]$SelfTest,
    [string]$DefaultNotesDir = "",
    [string]$HeadlessVerifyPath = "",
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ExtraArgs = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# 必须在任何 .NET / WPF 程序集触发静态初始化前最先启用 Per-Monitor DPI 动态缩放开关，
# 彻底避免 Windows PowerShell 5.1 默认 .NET 4.0 兼容策略在跨显示器拖动时把窗口逻辑尺寸成倍放大。
try {
    [System.AppContext]::SetSwitch("Switch.System.Windows.DoNotScaleForDpiChanges", $false)
    [System.AppContext]::SetSwitch("Switch.System.Windows.DoNotUsePresentationDpiCapabilityTier2OrGreater", $false)
} catch {}

if ($NotePaths -eq "--self-test" -or ($null -ne $ExtraArgs -and ($ExtraArgs -contains "--self-test"))) {
    $SelfTest = $true
    if ($NotePaths -eq "--self-test") {
        $NotePaths = ""
    }
}

# --- Win32 Z-Order、全局快捷键、线程安全文件监视器与 C# 行级三路智能合并引擎 ---
$nativeCode = @"
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class StickyDesktopNative {
    public const int GWL_EXSTYLE = -20;
    public const int GWLP_HWNDPARENT = -8;
    public const long WS_EX_TOOLWINDOW = 0x00000080L;
    public const long WS_EX_APPWINDOW = 0x00040000L;

    public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
    public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
    public static readonly IntPtr HWND_MESSAGE = new IntPtr(-3);

    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOZORDER = 0x0004;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_FRAMECHANGED = 0x0020;
    public const uint SWP_NOOWNERZORDER = 0x0200;
    public const uint SWP_NOSENDCHANGING = 0x0400;
    public const uint MONITOR_DEFAULTTONEAREST = 0x00000002;

    public const uint MOD_ALT = 0x0001;
    public const uint MOD_CONTROL = 0x0002;
    public const uint MOD_SHIFT = 0x0004;
    public const uint MOD_NOREPEAT = 0x4000;
    public const int WM_HOTKEY = 0x0312;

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

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindowEx(IntPtr parentHandle, IntPtr childAfter, string className, string windowTitle);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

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

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool DestroyIcon(IntPtr hIcon);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromRect([In] ref RECT lprc, uint dwFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr hwnd);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiFlag);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    public static void TryEnablePerMonitorDpiAwareness() {
        try {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        } catch {}
        try {
            SetProcessDPIAware();
        } catch {}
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

    public static bool ApplyPinMode(IntPtr hwnd, string mode, bool skipTaskbar) {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return false;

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
            return true;
        }

        SetWindowLongPtr(hwnd, GWLP_HWNDPARENT, IntPtr.Zero);
        IntPtr target = mode == "top" ? HWND_TOPMOST : HWND_NOTOPMOST;
        SetWindowPos(hwnd, target, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        return true;
    }

    public static void SendToBottom(IntPtr hwnd) {
        if (hwnd != IntPtr.Zero && IsWindow(hwnd)) {
            SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }

    public static uint GetWindowDpiSafe(IntPtr hwnd) {
        try {
            uint dpi = GetDpiForWindow(hwnd);
            if (dpi >= 48 && dpi <= 960) return dpi;
        } catch {}
        return 96;
    }

    private static bool SnapAxisPhysical(ref int pos, int size, int minEdge, int maxEdge, int thresholdPx) {
        int distMin = Math.Abs(pos - minEdge);
        int distMax = Math.Abs((pos + size) - maxEdge);
        if (distMin <= thresholdPx && distMin <= distMax) {
            if (pos != minEdge) {
                pos = minEdge;
                return true;
            }
            return false;
        }
        if (distMax <= thresholdPx) {
            int snapped = maxEdge - size;
            if (pos != snapped) {
                pos = snapped;
                return true;
            }
            return false;
        }
        return false;
    }

    public static bool SnapAndLockWindowNative(IntPtr hwnd, int logicalWidthDip, int logicalHeightDip, int snapThresholdDip) {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return false;
        RECT rc;
        if (!GetWindowRect(hwnd, out rc)) return false;
        int curW = rc.Right - rc.Left;
        int curH = rc.Bottom - rc.Top;
        if (curW <= 0 || curH <= 0) return false;

        uint dpi = GetWindowDpiSafe(hwnd);
        double scale = (double)dpi / 96.0;
        int targetW = logicalWidthDip > 0 ? Math.Max(1, (int)Math.Round(logicalWidthDip * scale, MidpointRounding.AwayFromZero)) : curW;
        int targetH = logicalHeightDip > 0 ? Math.Max(1, (int)Math.Round(logicalHeightDip * scale, MidpointRounding.AwayFromZero)) : curH;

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
            IntPtr hMon = MonitorFromRect(ref probe, MONITOR_DEFAULTTONEAREST);
            if (hMon != IntPtr.Zero) {
                MONITORINFO mi = new MONITORINFO();
                mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
                if (GetMonitorInfoW(hMon, ref mi) && mi.rcWork.Right > mi.rcWork.Left && mi.rcWork.Bottom > mi.rcWork.Top) {
                    int snapPx = Math.Max(1, (int)Math.Round(snapThresholdDip * scale, MidpointRounding.AwayFromZero));
                    snappedX = SnapAxisPhysical(ref nextX, targetW, mi.rcWork.Left, mi.rcWork.Right, snapPx);
                    snappedY = SnapAxisPhysical(ref nextY, targetH, mi.rcWork.Top, mi.rcWork.Bottom, snapPx);
                }
            }
        }

        // Phase 1: 位置吸附严格使用 SWP_NOSIZE，严禁与尺寸变更耦合在单次跨屏 SetWindowPos 调用中引发 WM_DPICHANGED 二次乘算膨胀
        if (snappedX || snappedY) {
            SetWindowPos(hwnd, IntPtr.Zero, nextX, nextY, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
        }

        // Phase 2: 在目标显示器稳定 DPI 下以 SWP_NOMOVE | SWP_NOSENDCHANGING 原地对齐精确物理像素宽高
        if (logicalWidthDip > 0 && logicalHeightDip > 0) {
            RECT postRc;
            if (GetWindowRect(hwnd, out postRc)) {
                uint postDpi = GetWindowDpiSafe(hwnd);
                double postScale = (double)postDpi / 96.0;
                int postTargetW = Math.Max(1, (int)Math.Round(logicalWidthDip * postScale, MidpointRounding.AwayFromZero));
                int postTargetH = Math.Max(1, (int)Math.Round(logicalHeightDip * postScale, MidpointRounding.AwayFromZero));
                if ((postRc.Right - postRc.Left) != postTargetW || (postRc.Bottom - postRc.Top) != postTargetH) {
                    SetWindowPos(hwnd, IntPtr.Zero, 0, 0, postTargetW, postTargetH, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOSENDCHANGING);
                }
            }
        }
        return snappedX || snappedY;
    }
}

public sealed class StickyFileMonitor : IDisposable {
    private readonly string _filePath;
    private readonly string _fileName;
    private readonly FileSystemWatcher _watcher;
    private int _dirty;
    private int _idlePolls = 11;
    private long _lastWriteTicks;
    private long _lastLength;

    public StickyFileMonitor(string filePath) {
        _filePath = Path.GetFullPath(filePath);
        _fileName = Path.GetFileName(_filePath);
        string dir = Path.GetDirectoryName(_filePath);
        SnapshotMetadata(out _lastWriteTicks, out _lastLength);

        _watcher = new FileSystemWatcher(dir);
        _watcher.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName | NotifyFilters.CreationTime;
        _watcher.IncludeSubdirectories = false;
        _watcher.Changed += OnFsEvent;
        _watcher.Created += OnFsEvent;
        _watcher.Renamed += OnRenamedEvent;
        _watcher.EnableRaisingEvents = true;
    }

    private void SnapshotMetadata(out long ticks, out long length) {
        try {
            FileInfo fi = new FileInfo(_filePath);
            if (fi.Exists) {
                ticks = fi.LastWriteTimeUtc.Ticks;
                length = fi.Length;
                return;
            }
        } catch {}
        ticks = 0;
        length = -1;
    }

    private void OnFsEvent(object sender, FileSystemEventArgs e) {
        if (e != null && string.Equals(e.Name, _fileName, StringComparison.OrdinalIgnoreCase)) {
            Interlocked.Exchange(ref _dirty, 1);
        }
    }

    private void OnRenamedEvent(object sender, RenamedEventArgs e) {
        if (e != null && (string.Equals(e.Name, _fileName, StringComparison.OrdinalIgnoreCase) ||
                          string.Equals(e.OldName, _fileName, StringComparison.OrdinalIgnoreCase))) {
            Interlocked.Exchange(ref _dirty, 1);
        }
    }

    public bool ConsumeChanged() {
        bool signaled = Interlocked.Exchange(ref _dirty, 0) != 0;
        if (!signaled && (++_idlePolls) < 12) {
            return false;
        }
        _idlePolls = 0;
        long ticks;
        long length;
        SnapshotMetadata(out ticks, out length);
        bool metaChanged = (ticks != _lastWriteTicks) || (length != _lastLength);
        if (metaChanged) {
            _lastWriteTicks = ticks;
            _lastLength = length;
        }
        return signaled || metaChanged;
    }

    public void AcknowledgeCurrentState() {
        Interlocked.Exchange(ref _dirty, 0);
        _idlePolls = 11;
        SnapshotMetadata(out _lastWriteTicks, out _lastLength);
    }

    public void Dispose() {
        try {
            _watcher.EnableRaisingEvents = false;
            _watcher.Changed -= OnFsEvent;
            _watcher.Created -= OnFsEvent;
            _watcher.Renamed -= OnRenamedEvent;
            _watcher.Dispose();
        } catch {}
    }
}

public sealed class StickyMergeOutcome {
    public string Status = "noop";
    public string MergedBody = "";
    public string[] ExternalAdded = new string[0];
    public string[] ExternalRemoved = new string[0];
    public string[] LocalAdded = new string[0];
    public string[] LocalRemoved = new string[0];
    public string[] ConflictLines = new string[0];
    public string SummaryText = "";
}

public static class StickySmartMerger {
    private sealed class EditHunk {
        public int Start;
        public int End;
        public string[] Lines;
    }

    private static string NormalizeLf(string text) {
        if (string.IsNullOrEmpty(text)) return "";
        return text.Replace("\r\n", "\n").Replace("\r", "\n");
    }

    private static string ApplyEol(string lfText, string eol) {
        if (string.IsNullOrEmpty(lfText)) return "";
        if (eol == "\r\n") return lfText.Replace("\n", "\r\n");
        return lfText;
    }

    private static string[] SplitCoreLines(string lfText, out bool trailingNewline) {
        if (string.IsNullOrEmpty(lfText)) {
            trailingNewline = false;
            return new string[0];
        }
        trailingNewline = lfText.EndsWith("\n");
        string core = trailingNewline ? lfText.Substring(0, lfText.Length - 1) : lfText;
        if (core.Length == 0) return new string[0];
        return core.Split('\n');
    }

    private static bool LinesEqual(string[] a, string[] b) {
        if (a.Length != b.Length) return false;
        for (int i = 0; i < a.Length; i++) {
            if (!string.Equals(a[i], b[i], StringComparison.Ordinal)) return false;
        }
        return true;
    }

    private static List<EditHunk> ComputeHunks(string[] baseLines, string[] targetLines) {
        var hunks = new List<EditHunk>();
        int prefix = 0;
        int m = baseLines.Length;
        int n = targetLines.Length;
        while (prefix < m && prefix < n && string.Equals(baseLines[prefix], targetLines[prefix], StringComparison.Ordinal)) {
            prefix++;
        }
        int suffix = 0;
        while ((m - 1 - suffix) >= prefix && (n - 1 - suffix) >= prefix &&
               string.Equals(baseLines[m - 1 - suffix], targetLines[n - 1 - suffix], StringComparison.Ordinal)) {
            suffix++;
        }

        int bm = m - prefix - suffix;
        int tn = n - prefix - suffix;
        if (bm == 0 && tn == 0) return hunks;

        if (bm == 0) {
            var ins = new string[tn];
            Array.Copy(targetLines, prefix, ins, 0, tn);
            hunks.Add(new EditHunk { Start = prefix, End = prefix, Lines = ins });
            return hunks;
        }
        if (tn == 0) {
            hunks.Add(new EditHunk { Start = prefix, End = prefix + bm, Lines = new string[0] });
            return hunks;
        }

        // LCS DP on middle window
        var dp = new int[bm + 1, tn + 1];
        for (int i = bm - 1; i >= 0; i--) {
            for (int j = tn - 1; j >= 0; j--) {
                if (string.Equals(baseLines[prefix + i], targetLines[prefix + j], StringComparison.Ordinal)) {
                    dp[i, j] = dp[i + 1, j + 1] + 1;
                } else {
                    int down = dp[i + 1, j];
                    int right = dp[i, j + 1];
                    dp[i, j] = down >= right ? down : right;
                }
            }
        }

        var anchors = new List<int[]>();
        int bi = 0, tj = 0;
        while (bi < bm && tj < tn) {
            if (string.Equals(baseLines[prefix + bi], targetLines[prefix + tj], StringComparison.Ordinal)) {
                anchors.Add(new int[] { prefix + bi, prefix + tj });
                bi++;
                tj++;
            } else if (dp[bi + 1, tj] >= dp[bi, tj + 1]) {
                bi++;
            } else {
                tj++;
            }
        }
        anchors.Add(new int[] { prefix + bm, prefix + tn });

        int prevB = prefix;
        int prevT = prefix;
        foreach (var anc in anchors) {
            int curB = anc[0];
            int curT = anc[1];
            if (curB > prevB || curT > prevT) {
                int bCount = curB - prevB;
                int tCount = curT - prevT;
                var rep = new string[tCount];
                if (tCount > 0) {
                    Array.Copy(targetLines, prevT, rep, 0, tCount);
                }
                if (bCount > 0 && tCount > bCount) {
                    var modPart = new string[bCount];
                    var insPart = new string[tCount - bCount];
                    Array.Copy(rep, 0, modPart, 0, bCount);
                    Array.Copy(rep, bCount, insPart, 0, tCount - bCount);
                    hunks.Add(new EditHunk { Start = prevB, End = curB, Lines = modPart });
                    hunks.Add(new EditHunk { Start = curB, End = curB, Lines = insPart });
                } else {
                    hunks.Add(new EditHunk { Start = prevB, End = curB, Lines = rep });
                }
            }
            prevB = curB + 1;
            prevT = curT + 1;
        }

        return hunks;
    }

    private static void CollectDiffSummary(string[] baseLines, List<EditHunk> hunks, List<string> added, List<string> removed) {
        foreach (var h in hunks) {
            var oldSet = new HashSet<string>(StringComparer.Ordinal);
            var newSet = new HashSet<string>(StringComparer.Ordinal);
            for (int i = h.Start; i < h.End; i++) oldSet.Add(baseLines[i]);
            foreach (var l in h.Lines) newSet.Add(l);

            for (int i = h.Start; i < h.End; i++) {
                if (!newSet.Contains(baseLines[i]) && !string.IsNullOrWhiteSpace(baseLines[i])) {
                    removed.Add(baseLines[i].Trim());
                }
            }
            foreach (var l in h.Lines) {
                if (!oldSet.Contains(l) && !string.IsNullOrWhiteSpace(l)) {
                    added.Add(l.Trim());
                }
            }
        }
    }

    public static StickyMergeOutcome Merge(string baseText, string localText, string incomingText, string preferredEol) {
        string eol = preferredEol == "\r\n" ? "\r\n" : "\n";
        string bLf = NormalizeLf(baseText);
        string lLf = NormalizeLf(localText);
        string rLf = NormalizeLf(incomingText);

        var outcome = new StickyMergeOutcome();
        if (string.Equals(rLf, lLf, StringComparison.Ordinal)) {
            outcome.Status = "noop";
            outcome.MergedBody = ApplyEol(lLf, eol);
            return outcome;
        }
        if (string.Equals(lLf, bLf, StringComparison.Ordinal)) {
            outcome.Status = "auto_apply";
            outcome.MergedBody = ApplyEol(rLf, eol);
            return outcome;
        }
        if (string.Equals(rLf, bLf, StringComparison.Ordinal)) {
            outcome.Status = "noop";
            outcome.MergedBody = ApplyEol(lLf, eol);
            return outcome;
        }

        bool bTrail, lTrail, rTrail;
        string[] bLines = SplitCoreLines(bLf, out bTrail);
        string[] lLines = SplitCoreLines(lLf, out lTrail);
        string[] rLines = SplitCoreLines(rLf, out rTrail);

        if (LinesEqual(lLines, rLines)) {
            string joinedSame = string.Join("\n", lLines) + ((rTrail || lTrail) && lLines.Length > 0 ? "\n" : "");
            outcome.Status = "noop";
            outcome.MergedBody = ApplyEol(joinedSame, eol);
            return outcome;
        }

        var lHunks = ComputeHunks(bLines, lLines);
        var rHunks = ComputeHunks(bLines, rLines);

        var extAdded = new List<string>();
        var extRemoved = new List<string>();
        var locAdded = new List<string>();
        var locRemoved = new List<string>();
        var conflicts = new List<string>();

        CollectDiffSummary(bLines, rHunks, extAdded, extRemoved);
        CollectDiffSummary(bLines, lHunks, locAdded, locRemoved);

        // 空白初始笔记保护：若双端均写入待办/列表项（含编号列表 1. [ ]）则自动合并；若含自由正文段落且不同则报冲突
        if (bLines.Length == 0 && lLines.Length > 0 && rLines.Length > 0) {
            bool allListOrBlank = true;
            foreach (var ln in lLines) {
                if (!string.IsNullOrWhiteSpace(ln) && !System.Text.RegularExpressions.Regex.IsMatch(ln, @"^[ \t]*(?:[-*+]|\d+[.)])[ \t]+")) {
                    allListOrBlank = false; break;
                }
            }
            if (allListOrBlank) {
                foreach (var rn in rLines) {
                    if (!string.IsNullOrWhiteSpace(rn) && !System.Text.RegularExpressions.Regex.IsMatch(rn, @"^[ \t]*(?:[-*+]|\d+[.)])[ \t]+")) {
                        allListOrBlank = false; break;
                    }
                }
            }
            if (!allListOrBlank) {
                outcome.Status = "conflict";
                outcome.MergedBody = ApplyEol(lLf, eol);
                outcome.ExternalAdded = extAdded.ToArray();
                outcome.LocalAdded = locAdded.ToArray();
                outcome.ConflictLines = new string[] { "本地: " + string.Join(" / ", lLines) + "  ↔  外部: " + string.Join(" / ", rLines) };
                outcome.SummaryText = "• 空白笔记并发正文冲突 — " + outcome.ConflictLines[0];
                return outcome;
            }
        }

        var merged = new List<string>();
        int basePos = 0;
        int li = 0;
        int ri = 0;
        bool hasConflict = false;

        while (li < lHunks.Count || ri < rHunks.Count) {
            if (ri >= rHunks.Count) {
                var lh = lHunks[li++];
                for (int k = basePos; k < lh.Start; k++) merged.Add(bLines[k]);
                merged.AddRange(lh.Lines);
                basePos = lh.End;
                continue;
            }
            if (li >= lHunks.Count) {
                var rh = rHunks[ri++];
                for (int k = basePos; k < rh.Start; k++) merged.Add(bLines[k]);
                merged.AddRange(rh.Lines);
                basePos = rh.End;
                continue;
            }

            var curL = lHunks[li];
            var curR = rHunks[ri];
            bool bothSamePointInsert = (curL.Start == curL.End) && (curR.Start == curR.End) && (curL.Start == curR.Start);

            if (bothSamePointInsert) {
                for (int k = basePos; k < curL.Start; k++) merged.Add(bLines[k]);
                var seenInsert = new HashSet<string>(StringComparer.Ordinal);
                foreach (var line in curL.Lines) {
                    merged.Add(line);
                    string tr = line.Trim();
                    if (tr.Length > 0) seenInsert.Add(tr);
                }
                foreach (var line in curR.Lines) {
                    string tr = line.Trim();
                    if (tr.Length > 0) {
                        if (!seenInsert.Contains(tr)) {
                            seenInsert.Add(tr);
                            merged.Add(line);
                        }
                    } else if (merged.Count > 0 && merged[merged.Count - 1].Trim().Length > 0) {
                        merged.Add(line);
                    }
                }
                basePos = curL.End;
                li++;
                ri++;
                continue;
            }

            // Strictly disjoint: local finishes at or before remote starts
            // Note: if curL is [0,1) and curR is [1,1) (pure insert at gap 1), curL.End <= curR.Start -> completely disjoint!
            if (curL.End <= curR.Start) {
                for (int k = basePos; k < curL.Start; k++) merged.Add(bLines[k]);
                merged.AddRange(curL.Lines);
                basePos = curL.End;
                li++;
                continue;
            }
            if (curR.End <= curL.Start) {
                for (int k = basePos; k < curR.Start; k++) merged.Add(bLines[k]);
                merged.AddRange(curR.Lines);
                basePos = curR.End;
                ri++;
                continue;
            }

            // Identical modification/deletion span
            if (curL.Start == curR.Start && curL.End == curR.End && LinesEqual(curL.Lines, curR.Lines)) {
                for (int k = basePos; k < curL.Start; k++) merged.Add(bLines[k]);
                merged.AddRange(curL.Lines);
                basePos = curL.End;
                li++;
                ri++;
                continue;
            }

            // True overlapping conflict cluster
            hasConflict = true;
            int clusterStart = Math.Min(curL.Start, curR.Start);
            int clusterEnd = Math.Max(curL.End, curR.End);
            var lPreview = new List<string>();
            var rPreview = new List<string>();

            bool advanced = true;
            while (advanced) {
                advanced = false;
                while (li < lHunks.Count && lHunks[li].Start < clusterEnd) {
                    if (lHunks[li].End > clusterEnd) clusterEnd = lHunks[li].End;
                    foreach (var s in lHunks[li].Lines) {
                        if (!string.IsNullOrWhiteSpace(s)) lPreview.Add(s.Trim());
                    }
                    li++;
                    advanced = true;
                }
                while (ri < rHunks.Count && rHunks[ri].Start < clusterEnd) {
                    if (rHunks[ri].End > clusterEnd) clusterEnd = rHunks[ri].End;
                    foreach (var s in rHunks[ri].Lines) {
                        if (!string.IsNullOrWhiteSpace(s)) rPreview.Add(s.Trim());
                    }
                    ri++;
                    advanced = true;
                }
            }

            string lDesc = lPreview.Count > 0 ? string.Join(" / ", lPreview.ToArray()) : "(删除该行)";
            string rDesc = rPreview.Count > 0 ? string.Join(" / ", rPreview.ToArray()) : "(删除该行)";
            conflicts.Add("本地: " + lDesc + "  ↔  外部: " + rDesc);
            basePos = Math.Max(basePos, clusterEnd);
        }

        for (int k = basePos; k < bLines.Length; k++) {
            merged.Add(bLines[k]);
        }

        outcome.ExternalAdded = extAdded.ToArray();
        outcome.ExternalRemoved = extRemoved.ToArray();
        outcome.LocalAdded = locAdded.ToArray();
        outcome.LocalRemoved = locRemoved.ToArray();
        outcome.ConflictLines = conflicts.ToArray();

        if (hasConflict) {
            outcome.Status = "conflict";
            outcome.MergedBody = ApplyEol(lLf, eol);
            var sb = new List<string>();
            foreach (var c in conflicts) sb.Add("• 冲突行 — " + c);
            if (extAdded.Count > 0) sb.Add("• 外部新增: " + string.Join("; ", extAdded.ToArray()));
            if (locAdded.Count > 0) sb.Add("• 本地新增: " + string.Join("; ", locAdded.ToArray()));
            outcome.SummaryText = string.Join("\n", sb.ToArray());
            return outcome;
        }

        bool keepTrailing = (rTrail || lTrail) && merged.Count > 0;
        string mergedLf = string.Join("\n", merged.ToArray()) + (keepTrailing ? "\n" : "");
        outcome.Status = "auto_merged";
        outcome.MergedBody = ApplyEol(mergedLf, eol);
        return outcome;
    }
}
"@

if (-not ("StickyDesktopNative" -as [type]) -or -not ("StickyFileMonitor" -as [type]) -or -not ("StickySmartMerger" -as [type])) {
    $nativeSha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hashBytes = $nativeSha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($nativeCode))
        $nativeHash = ([System.BitConverter]::ToString($hashBytes).Replace("-", "").Substring(0, 14)).ToLowerInvariant()
    } finally {
        $nativeSha.Dispose()
    }
    $nativeCacheDir = [System.IO.Path]::GetTempPath()
    $cachedNativeDll = Join-Path $nativeCacheDir ("sticky-desktop-native-" + $nativeHash + ".dll")
    $nativeLoaded = $false
    if (Test-Path -LiteralPath $cachedNativeDll) {
        try {
            [void][System.Reflection.Assembly]::LoadFrom($cachedNativeDll)
            $nativeLoaded = (($null -ne ("StickyDesktopNative" -as [type])) -and ($null -ne ("StickyFileMonitor" -as [type])) -and ($null -ne ("StickySmartMerger" -as [type])))
        } catch {
            $nativeLoaded = $false
        }
    }
    if (-not $nativeLoaded) {
        $tmpNativeDll = Join-Path $nativeCacheDir ("sticky-desktop-native-" + [Guid]::NewGuid().ToString("N") + ".dll")
        try {
            Add-Type -TypeDefinition $nativeCode -OutputAssembly $tmpNativeDll -ErrorAction Stop
            try {
                Move-Item -LiteralPath $tmpNativeDll -Destination $cachedNativeDll -Force -ErrorAction Stop
                [void][System.Reflection.Assembly]::LoadFrom($cachedNativeDll)
            } catch {
                if (Test-Path -LiteralPath $cachedNativeDll) {
                    [void][System.Reflection.Assembly]::LoadFrom($cachedNativeDll)
                } else {
                    [void][System.Reflection.Assembly]::LoadFrom($tmpNativeDll)
                }
            }
        } catch {
            Add-Type -TypeDefinition $nativeCode -ErrorAction Stop
        } finally {
            if (Test-Path -LiteralPath $tmpNativeDll) {
                try { Remove-Item -LiteralPath $tmpNativeDll -Force -ErrorAction SilentlyContinue } catch {}
            }
        }
    }
}

if (-not $SelfTest) {
    [StickyDesktopNative]::TryEnablePerMonitorDpiAwareness()
}

# --- 双端共享常量与 24 色预设色板（与 Electron / src/types.ts 严格一致） ---
$script:STICKY_PRESET_COLORS = @(
    "#FFF3A3", "#FFE08A", "#FFD166", "#F59E0B", "#FB7185", "#F43F5E",
    "#FFD9E6", "#F0ABFC", "#D8B4FE", "#A78BFA", "#93C5FD", "#60A5FA",
    "#D9EFFF", "#7DD3FC", "#67E8F9", "#5EEAD4", "#86EFAC", "#DFF5CF",
    "#BEF264", "#D9F99D", "#E5E7EB", "#D1D5DB", "#A3A3A3", "#737373"
)

$script:MIN_WINDOW_WIDTH = 220
$script:MIN_WINDOW_HEIGHT = 160
$script:COLLAPSED_WINDOW_HEIGHT = 42
$script:MIN_COLLAPSED_WINDOW_HEIGHT = 36
$script:EDGE_SNAP_THRESHOLD_PX = 14

# 便签专属 Frontmatter 键名全集（21 项旧版/英文技术键 + 全部中文属性键，剥离净化时仅移除这些键并完整保留用户自定义 tags/aliases 等）
$script:ALL_STICKY_FRONTMATTER_KEYS = @(
    "sticky", "color", "backgroundOpacity", "textTone", "textOpacity", "textColor",
    "useTransparentWindow", "pinMode", "transparentAlwaysOnTop", "windowOpacity",
    "previewMode", "fontSize", "lineHeight", "completedTaskMode", "autoPreviewOnBlur",
    "collapsed", "expandedHeight", "width", "height", "x", "y",
    "桌面便签", "便签",
    "便签配色", "便签颜色", "颜色",
    "背景不透明度", "背景透明度",
    "文字色调", "文字不透明度", "文字透明度", "文字颜色",
    "窗口不透明度", "窗口透明度",
    "透明窗口",
    "窗口层级", "便签层级", "层级",
    "预览模式", "默认预览",
    "正文字号", "字号",
    "正文行距", "行距",
    "已完成待办", "已完成策略",
    "失焦自动预览",
    "卷帘折叠", "折叠状态",
    "展开高度",
    "宽度", "高度", "横坐标", "纵坐标"
)
$script:STICKY_KEY_SET = New-Object 'System.Collections.Generic.HashSet[string]'([System.StringComparer]::OrdinalIgnoreCase)
foreach ($k in $script:ALL_STICKY_FRONTMATTER_KEYS) {
    [void]$script:STICKY_KEY_SET.Add($k)
}

# 明确属于插件专属的技术键：仅当笔记 Frontmatter 显式声明便签标记或包含下列专属键之一时，
# 才判定该 Frontmatter 由本插件托管并允许剥离便签属性，严禁误删普通笔记自有的 color/width/height/层级 等属性。
$script:STICKY_EXCLUSIVE_TECHNICAL_KEYS = @(
    "backgroundOpacity", "useTransparentWindow", "transparentAlwaysOnTop",
    "textTone", "textOpacity", "windowOpacity", "pinMode",
    "completedTaskMode", "autoPreviewOnBlur", "expandedHeight"
)
$script:STICKY_EXCLUSIVE_TECH_KEY_SET = New-Object 'System.Collections.Generic.HashSet[string]'([System.StringComparer]::OrdinalIgnoreCase)
foreach ($k in $script:STICKY_EXCLUSIVE_TECHNICAL_KEYS) {
    [void]$script:STICKY_EXCLUSIVE_TECH_KEY_SET.Add($k)
}

# 15x15 极简线性矢量图标 Path Geometry 库（StrokeThickness=1.6, Round Cap/Join）
$script:STICKY_VECTOR_PATHS = @{
    appearance = "M 7.5,1.8 C 4.2,1.8 1.6,4.3 1.6,7.4 C 1.6,10.5 4.2,13.0 7.1,13.0 C 8.1,13.0 8.7,12.3 8.7,11.5 C 8.7,11.0 8.5,10.7 8.5,10.3 C 8.5,9.7 9.0,9.2 9.7,9.2 L 10.9,9.2 C 12.3,9.2 13.4,8.1 13.4,6.7 C 13.4,3.9 10.7,1.8 7.5,1.8 Z M 4.8,6.2 A 0.55,0.55 0 1 1 4.79,6.2 M 7.3,4.6 A 0.55,0.55 0 1 1 7.29,4.6 M 10.0,5.8 A 0.55,0.55 0 1 1 9.99,5.8"
    pinFloating = "M 9.2,2.2 L 12.8,5.8 L 11.3,7.3 L 10.6,6.6 L 8.2,9.0 L 8.9,10.4 L 7.7,11.6 L 5.6,9.5 L 2.5,12.6 M 5.6,9.5 L 3.5,7.4 L 4.7,6.2 L 6.1,6.9 L 8.5,4.5 L 7.8,3.8 Z"
    pinTop = "M 4.5,2.0 L 10.5,2.0 L 10.5,3.4 L 9.5,4.4 L 9.5,7.5 L 11.3,9.1 L 11.3,9.7 L 3.7,9.7 L 3.7,9.1 L 5.5,7.5 L 5.5,4.4 L 4.5,3.4 Z M 7.5,9.7 L 7.5,13.4"
    pinDesktop = "M 5.0,1.8 L 10.0,1.8 L 9.3,4.1 L 9.3,6.5 L 10.8,7.9 L 4.2,7.9 L 5.7,6.5 L 5.7,4.1 Z M 7.5,7.9 L 7.5,11.1 M 2.0,11.6 L 13.0,11.6 M 4.8,13.3 L 10.2,13.3"
    collapse = "M 3.0,3.3 L 12.0,3.3 M 3.8,10.8 L 7.5,7.0 L 11.2,10.8"
    expand = "M 3.0,3.3 L 12.0,3.3 M 3.8,7.0 L 7.5,10.8 L 11.2,7.0"
    edit = "M 9.8,2.3 L 12.7,5.2 L 5.6,12.3 L 2.3,12.7 L 2.7,9.4 Z M 8.4,3.7 L 11.3,6.6"
    preview = "M 1.7,7.5 C 3.2,4.5 5.3,3.2 7.5,3.2 C 9.7,3.2 11.8,4.5 13.3,7.5 C 11.8,10.5 9.7,11.8 7.5,11.8 C 5.3,11.8 3.2,10.5 1.7,7.5 Z M 7.5,5.7 A 1.8,1.8 0 1 1 7.49,5.7"
    close = "M 4.0,4.0 L 11.0,11.0 M 11.0,4.0 L 4.0,11.0"
    add = "M 7.5,3.2 L 7.5,11.8 M 3.2,7.5 L 11.8,7.5"
    undo = "M 5.5,4.0 L 2.5,7.0 L 5.5,10.0 M 2.8,7.0 L 9.4,7.0 C 11.3,7.0 12.6,8.2 12.6,9.9 C 12.6,11.5 11.3,12.6 9.4,12.6 L 7.2,12.6"
    reset = "M 12.2,4.2 L 12.2,7.6 L 8.8,7.6 M 11.9,7.4 C 11.1,4.8 8.9,3.2 6.5,3.5 C 4.0,3.8 2.3,5.9 2.5,8.4 C 2.7,10.9 4.9,12.6 7.4,12.4 C 9.3,12.2 10.9,11.1 11.6,9.5"
    chevronRight = "M 5.2,3.6 L 9.4,7.5 L 5.2,11.4"
    chevronDown = "M 3.6,5.4 L 7.5,9.6 L 11.4,5.4"
    resizeGrip = "M 11.5,3.5 L 3.5,11.5 M 11.5,7.3 L 7.3,11.5 M 11.5,10.8 L 10.8,11.5"
}

# --- 纯文本 Markdown / Frontmatter / 待办 / 几何 / 三路合并辅助函数 ---

function Get-TextSha256 {
    param([string]$Text)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
        $hash = $sha.ComputeHash($bytes)
        return ([System.BitConverter]::ToString($hash)).Replace("-", "").ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function Normalize-LineEndings {
    param([string]$Text)
    if ($null -eq $Text) { return "" }
    return $Text.Replace("`r`n", "`n").Replace("`r", "`n")
}

function Get-LineEnding {
    param([string]$Text)
    if ($Text -and $Text.Contains("`r`n")) { return "`r`n" }
    return "`n"
}

function Split-StickyMarkdown {
    param([string]$Raw)
    if ($null -eq $Raw) { $Raw = "" }
    $bom = ""
    $content = $Raw
    if ($content.Length -gt 0 -and [int]$content[0] -eq 0xFEFF) {
        $bom = [string][char]0xFEFF
        $content = $content.Substring(1)
    }

    $m = [regex]::Match($content, '^---(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)---[ \t]*(?:\r\n|\n|\r|$)')
    if (-not $m.Success) {
        return @{
            Bom = $bom
            Frontmatter = ""
            Body = $content
            LineEnding = Get-LineEnding $content
        }
    }

    $bodyStart = $m.Length
    if ($content.Substring($bodyStart).StartsWith("`r`n")) {
        $bodyStart += 2
    } elseif ($bodyStart -lt $content.Length -and ($content[$bodyStart] -eq "`n" -or $content[$bodyStart] -eq "`r")) {
        $bodyStart += 1
    }

    return @{
        Bom = $bom
        Frontmatter = $content.Substring(0, $bodyStart)
        Body = $content.Substring($bodyStart)
        LineEnding = Get-LineEnding $content
    }
}

function Parse-StickyFrontmatter {
    param([string]$Frontmatter)
    $map = @{}
    if (-not $Frontmatter) { return $map }

    $m = [regex]::Match($Frontmatter, '^---(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)---')
    if (-not $m.Success) { return $map }

    foreach ($line in ($m.Groups[1].Value -split '\r\n|\n|\r')) {
        $trim = $line.Trim()
        if (-not $trim -or $trim.StartsWith("#") -or $line -match '^[ \t]+') { continue }
        $idx = $line.IndexOf(":")
        if ($idx -le 0) { continue }
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim()
        if (($v.StartsWith('"') -and $v.EndsWith('"') -and $v.Length -ge 2) -or
            ($v.StartsWith("'") -and $v.EndsWith("'") -and $v.Length -ge 2)) {
            $v = $v.Substring(1, $v.Length - 2)
        }
        $map[$k] = $v
    }
    return $map
}

function Format-YamlPair {
    param([string]$Key, $Value)
    if ($Value -is [bool]) {
        return "${Key}: " + ($(if ($Value) { "true" } else { "false" }))
    }
    if ($Value -is [int] -or $Value -is [long]) {
        return "${Key}: $Value"
    }
    if ($Value -is [double] -or $Value -is [float] -or $Value -is [decimal]) {
        $numStr = ([double]$Value).ToString("0.##", [System.Globalization.CultureInfo]::InvariantCulture)
        return "${Key}: $numStr"
    }
    $escaped = ([string]$Value).Replace('\', '\\').Replace('"', '\"')
    return "${Key}: `"$escaped`""
}

function Upsert-StickyFrontmatter {
    param(
        [string]$Frontmatter,
        [hashtable]$Updates,
        [string]$LineEnding = "`r`n"
    )

    if (-not $Frontmatter -or -not $Frontmatter.Trim().StartsWith("---")) {
        $lines = New-Object System.Collections.Generic.List[string]
        $lines.Add("---")
        if (-not $Updates.ContainsKey("sticky")) {
            $lines.Add("sticky: true")
        }
        foreach ($key in $Updates.Keys) {
            $lines.Add((Format-YamlPair $key $Updates[$key]))
        }
        $lines.Add("---")
        $lines.Add("")
        $lines.Add("")
        return ($lines -join $LineEnding)
    }

    $eol = Get-LineEnding $Frontmatter
    $arr = New-Object System.Collections.Generic.List[string]
    foreach ($l in ($Frontmatter -split '\r\n|\n|\r')) { $arr.Add($l) }

    $closingIdx = -1
    for ($i = 1; $i -lt $arr.Count; $i++) {
        if ($arr[$i].Trim() -eq "---") {
            $closingIdx = $i
            break
        }
    }
    if ($closingIdx -le 0) {
        return Upsert-StickyFrontmatter "" $Updates $eol
    }

    foreach ($key in $Updates.Keys) {
        $formatted = Format-YamlPair $key $Updates[$key]
        $escapedKey = [regex]::Escape($key)
        # 仅匹配顶级 0 缩进键，绝不误改 theme:\n  color: blue 等缩进子键
        $pattern = "^(?:$escapedKey|`"$escapedKey`"|'$escapedKey')[ \t]*:"
        $found = -1
        for ($i = 1; $i -lt $closingIdx; $i++) {
            if ($arr[$i] -match $pattern) {
                $found = $i
                break
            }
        }
        if ($found -ne -1) {
            $arr[$found] = $formatted
        } else {
            $arr.Insert($closingIdx, $formatted)
            $closingIdx++
        }
    }

    return ($arr -join $eol)
}

function Split-StickyControls {
    param([string]$Body)
    $eol = Get-LineEnding $Body
    $lines = $Body -split '\r\n|\n|\r'
    $visible = New-Object System.Collections.Generic.List[string]
    $hidden = New-Object System.Collections.Generic.List[string]

    $i = 0
    while ($i -lt $lines.Count) {
        $m = [regex]::Match($lines[$i], '^[ \t]*(`{3,}|~{3,})[ \t]*sticky-controls(?:[ \t].*)?$', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
        if (-not $m.Success) {
            $visible.Add($lines[$i])
            $i++
            continue
        }
        $fence = $m.Groups[1].Value
        $fenceChar = [regex]::Escape($fence[0].ToString())
        $fenceLen = $fence.Length
        $closeRegex = "^[ \t]*${fenceChar}{$fenceLen,}[ \t]*$"
        $block = New-Object System.Collections.Generic.List[string]
        $block.Add($lines[$i])
        $j = $i + 1
        $closed = $false
        while ($j -lt $lines.Count) {
            $block.Add($lines[$j])
            if ($lines[$j] -match $closeRegex) {
                $closed = $true
                break
            }
            $j++
        }
        if ($closed) {
            $hidden.Add(($block -join $eol))
            $i = $j + 1
        } else {
            foreach ($b in $block) { $visible.Add($b) }
            $i = $j
        }
    }

    return @{
        VisibleBody = ($visible -join $eol)
        HiddenBlocks = $hidden.ToArray()
    }
}

function Join-StickyControls {
    param([string]$VisibleBody, [string[]]$HiddenBlocks, [string]$LineEnding = "`r`n")
    if (-not $HiddenBlocks -or $HiddenBlocks.Count -eq 0) {
        return $VisibleBody
    }
    $prefix = ($HiddenBlocks -join $LineEnding) + $LineEnding
    if (-not $VisibleBody) { return $prefix }
    return $prefix + $LineEnding + $VisibleBody
}

function Get-MarkdownTaskSummary {
    param([string]$VisibleBody)
    $total = 0
    $completed = 0
    $activeFence = $null
    foreach ($line in ($VisibleBody -split '\r\n|\n|\r')) {
        if ($null -ne $activeFence) {
            $fc = [regex]::Escape($activeFence[0].ToString())
            if ($line -match "^[ \t]*${fc}{$($activeFence.Length),}[ \t]*$") {
                $activeFence = $null
            }
            continue
        }
        $fm = [regex]::Match($line, '^[ \t]*(`{3,}|~{3,})[ \t]*.*$')
        if ($fm.Success) {
            $activeFence = $fm.Groups[1].Value
            continue
        }
        $tm = [regex]::Match($line, '^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[([^\]]?)\](?=[ \t]|$)')
        if ($tm.Success) {
            $total++
            if ($tm.Groups[1].Value.ToLowerInvariant() -eq "x") {
                $completed++
            }
        }
    }
    return @{ Total = $total; Completed = $completed }
}

function Toggle-MarkdownTaskByIndex {
    param(
        [string]$VisibleBody,
        [int]$TaskIndex,
        [bool]$Checked
    )
    $eol = Get-LineEnding $VisibleBody
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($l in ($VisibleBody -split '\r\n|\n|\r')) { $lines.Add($l) }

    $activeFence = $null
    $currentTask = 0
    $changed = $false

    for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($null -ne $activeFence) {
            $fc = [regex]::Escape($activeFence[0].ToString())
            if ($line -match "^[ \t]*${fc}{$($activeFence.Length),}[ \t]*$") {
                $activeFence = $null
            }
            continue
        }
        $fm = [regex]::Match($line, '^[ \t]*(`{3,}|~{3,})[ \t]*.*$')
        if ($fm.Success) {
            $activeFence = $fm.Groups[1].Value
            continue
        }

        $tm = [regex]::Match($line, '^([ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([^\]]?)(\])(?=[ \t]|$)(.*)$')
        if ($tm.Success) {
            if ($currentTask -eq $TaskIndex) {
                $mark = if ($Checked) { "x" } else { " " }
                $lines[$i] = $tm.Groups[1].Value + $mark + $tm.Groups[3].Value + $tm.Groups[4].Value
                $changed = $true
                break
            }
            $currentTask++
        }
    }

    return @{
        Changed = $changed
        Body = ($lines -join $eol)
    }
}

function Get-IndentVisualWidth {
    param([string]$Indent)
    if (-not $Indent) { return 0 }
    $w = 0
    foreach ($ch in $Indent.ToCharArray()) {
        if ($ch -eq "`t") { $w += 2 } else { $w += 1 }
    }
    return $w
}

function Invoke-TaskEditorCtrlEnter {
    param(
        [string]$Text,
        [int]$CaretIndex
    )
    if ($null -eq $Text) { $Text = "" }
    $safeCaret = [Math]::Max(0, [Math]::Min($Text.Length, $CaretIndex))
    $lineStart = if ($safeCaret -gt 0) { $Text.LastIndexOf("`n", $safeCaret - 1) + 1 } else { 0 }
    $nextNl = $Text.IndexOf("`n", $safeCaret)
    $lineEnd = if ($nextNl -eq -1) { $Text.Length } else { $nextNl }
    $rawLine = $Text.Substring($lineStart, $lineEnd - $lineStart)
    $hasCr = $rawLine.EndsWith("`r")
    $cleanLine = if ($hasCr) { $rawLine.Substring(0, $rawLine.Length - 1) } else { $rawLine }

    $tm = [regex]::Match($cleanLine, '^([ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([^\]]?)(\])(?=[ \t]|$)(.*)$')
    if ($tm.Success) {
        $isDone = $tm.Groups[2].Value.ToLowerInvariant() -eq "x"
        $nextClean = $tm.Groups[1].Value + ($(if ($isDone) { " " } else { "x" })) + $tm.Groups[3].Value + $tm.Groups[4].Value
        $delta = 0
    } else {
        $lm = [regex]::Match($cleanLine, '^([ \t]*)([-*+]|\d+[.)])[ \t]+(.*)$')
        if ($lm.Success) {
            $nextClean = $lm.Groups[1].Value + $lm.Groups[2].Value + " [ ] " + $lm.Groups[3].Value
            $delta = $nextClean.Length - $cleanLine.Length
        } else {
            $im = [regex]::Match($cleanLine, '^([ \t]*)(.*)$')
            $nextClean = $im.Groups[1].Value + "- [ ] " + $im.Groups[2].Value
            $delta = 6
        }
    }

    $nextRaw = if ($hasCr) { $nextClean + "`r" } else { $nextClean }
    $nextText = $Text.Substring(0, $lineStart) + $nextRaw + $Text.Substring($lineEnd)
    $nextCaret = [Math]::Min($nextText.Length, [Math]::Max($lineStart, $safeCaret + $delta))
    return @{
        Text = $nextText
        CaretIndex = $nextCaret
    }
}

function Invoke-TaskEditorEnter {
    param(
        [string]$Text,
        [int]$CaretIndex,
        [string]$PreferredLineEnding = ""
    )
    if ($null -eq $Text) { $Text = "" }
    $safeCaret = [Math]::Max(0, [Math]::Min($Text.Length, $CaretIndex))
    $lineStart = if ($safeCaret -gt 0) { $Text.LastIndexOf("`n", $safeCaret - 1) + 1 } else { 0 }
    $nextNl = $Text.IndexOf("`n", $safeCaret)
    $lineEnd = if ($nextNl -eq -1) { $Text.Length } else { $nextNl }
    $rawLine = $Text.Substring($lineStart, $lineEnd - $lineStart)
    $hasCr = $rawLine.EndsWith("`r")
    $cleanLine = if ($hasCr) { $rawLine.Substring(0, $rawLine.Length - 1) } else { $rawLine }
    $beforeCursor = $Text.Substring($lineStart, $safeCaret - $lineStart)

    $tm = [regex]::Match($cleanLine, '^([ \t]*)([-*+]|\d+[.)])([ \t]+\[[^\]]?\])(?=[ \t]|$)([ \t]*)(.*)$')
    if (-not $tm.Success) {
        return @{ Handled = $false; Text = $Text; CaretIndex = $safeCaret }
    }

    $indent = $tm.Groups[1].Value
    $marker = $tm.Groups[2].Value
    $prefixBeforeGap = $indent.Length + $marker.Length + $tm.Groups[3].Length
    if ($beforeCursor.Length -lt $prefixBeforeGap) {
        return @{ Handled = $false; Text = $Text; CaretIndex = $safeCaret }
    }

    if (-not $tm.Groups[5].Value.Trim()) {
        $newPos = $lineStart + $indent.Length
        $tailCr = if ($hasCr) { "`r" } else { "" }
        $nextText = $Text.Substring(0, $lineStart) + $indent + $tailCr + $Text.Substring($lineEnd)
        return @{ Handled = $true; Text = $nextText; CaretIndex = $newPos }
    }

    $eol = if ($Text.Contains("`r`n")) {
        "`r`n"
    } elseif ($Text.Contains("`n")) {
        "`n"
    } elseif ($PreferredLineEnding -eq "`r`n" -or $PreferredLineEnding -eq "`n") {
        $PreferredLineEnding
    } else {
        "`n"
    }

    $nextMarker = $marker
    $numMatch = [regex]::Match($marker, '^(\d+)([.)])$')
    if ($numMatch.Success) {
        $nextMarker = "$([int]$numMatch.Groups[1].Value + 1)$($numMatch.Groups[2].Value)"
    }

    $insert = $eol + $indent + $nextMarker + " [ ] "
    $nextText = $Text.Substring(0, $safeCaret) + $insert + $Text.Substring($safeCaret)
    return @{ Handled = $true; Text = $nextText; CaretIndex = ($safeCaret + $insert.Length) }
}

function Invoke-SinkCompletedTasks {
    param([string]$VisibleBody)
    if ([string]::IsNullOrEmpty($VisibleBody)) {
        return @{ Changed = $false; Body = $VisibleBody }
    }

    $eol = Get-LineEnding $VisibleBody
    $lines = @($VisibleBody -split '\r\n|\n|\r')
    $output = New-Object System.Collections.Generic.List[string]
    $activeFence = $null
    $i = 0

    while ($i -lt $lines.Count) {
        $line = $lines[$i]
        if ($null -ne $activeFence) {
            $fc = [regex]::Escape($activeFence[0].ToString())
            if ($line -match "^[ \t]*${fc}{$($activeFence.Length),}[ \t]*$") {
                $activeFence = $null
            }
            $output.Add($line)
            $i++
            continue
        }

        $fm = [regex]::Match($line, '^[ \t]*(`{3,}|~{3,})[ \t]*.*$')
        if ($fm.Success) {
            $activeFence = $fm.Groups[1].Value
            $output.Add($line)
            $i++
            continue
        }

        $tm = [regex]::Match($line, '^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+\[([^\]]?)\](?=[ \t]|$)')
        if (-not $tm.Success) {
            $output.Add($line)
            $i++
            continue
        }

        # 进入连续待办列表块：将顶层待办及其子缩进附着行打包为单元并做稳定分区（未完成在前，已完成沉底）
        $rootIndent = Get-IndentVisualWidth $tm.Groups[1].Value
        $units = New-Object System.Collections.Generic.List[object]

        while ($i -lt $lines.Count) {
            $cur = $lines[$i]
            if ($cur.Trim().Length -eq 0) { break }
            if ($cur -match '^[ \t]*(`{3,}|~{3,})[ \t]*.*$') { break }

            $curTask = [regex]::Match($cur, '^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+\[([^\]]?)\](?=[ \t]|$)')
            if ($curTask.Success) {
                $curIndent = Get-IndentVisualWidth $curTask.Groups[1].Value
                if ($units.Count -eq 0 -or $curIndent -le $rootIndent) {
                    if ($curIndent -lt $rootIndent) { $rootIndent = $curIndent }
                    $unitLines = New-Object System.Collections.Generic.List[string]
                    $unitLines.Add($cur)
                    $units.Add([pscustomobject]@{
                        IsChecked = ($curTask.Groups[2].Value.ToLowerInvariant() -eq "x")
                        Indent = $curIndent
                        Lines = $unitLines
                    })
                    $i++
                    continue
                }
            }

            $leadMatch = [regex]::Match($cur, '^([ \t]+)\S')
            if ($units.Count -gt 0 -and $leadMatch.Success) {
                $subIndent = Get-IndentVisualWidth $leadMatch.Groups[1].Value
                if ($subIndent -gt $units[$units.Count - 1].Indent) {
                    $units[$units.Count - 1].Lines.Add($cur)
                    $i++
                    continue
                }
            }

            break
        }

        foreach ($u in $units) {
            if (-not $u.IsChecked) {
                foreach ($ul in $u.Lines) { $output.Add($ul) }
            }
        }
        foreach ($u in $units) {
            if ($u.IsChecked) {
                foreach ($ul in $u.Lines) { $output.Add($ul) }
            }
        }
    }

    $nextBody = ($output -join $eol)
    return @{
        Changed = ($nextBody -cne $VisibleBody)
        Body = $nextBody
    }
}

function Get-TaskCollapseModel {
    param([string]$VisibleBody)
    $activeEntries = New-Object System.Collections.Generic.List[object]
    $completedTasks = New-Object System.Collections.Generic.List[object]

    $lines = @($VisibleBody -split '\r\n|\n|\r')
    $activeFence = $null
    $taskIdx = 0

    for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($null -ne $activeFence) {
            $fc = [regex]::Escape($activeFence[0].ToString())
            if ($line -match "^[ \t]*${fc}{$($activeFence.Length),}[ \t]*$") {
                $activeFence = $null
                continue
            }
            $activeEntries.Add([pscustomobject]@{ Kind = "Code"; Text = $line; LineIndex = $i })
            continue
        }

        $fm = [regex]::Match($line, '^[ \t]*(`{3,}|~{3,})[ \t]*.*$')
        if ($fm.Success) {
            $activeFence = $fm.Groups[1].Value
            continue
        }

        $tm = [regex]::Match($line, '^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+\[([^\]]?)\](?=[ \t]|$)[ \t]*(.*)$')
        if ($tm.Success) {
            $thisIdx = $taskIdx
            $taskIdx++
            $indentPx = [Math]::Min(48, (Get-IndentVisualWidth $tm.Groups[1].Value) * 6)
            $isChecked = ($tm.Groups[2].Value.ToLowerInvariant() -eq "x")
            $label = $tm.Groups[3].Value
            $entry = [pscustomobject]@{
                Kind = "Task"
                TaskIndex = $thisIdx
                LineIndex = $i
                IsChecked = $isChecked
                IndentPx = $indentPx
                Text = $label
            }
            if ($isChecked) {
                $completedTasks.Add($entry)
            } else {
                $activeEntries.Add($entry)
            }
            continue
        }

        $hm = [regex]::Match($line, '^(#{1,6})\s+(.*)$')
        if ($hm.Success) {
            $activeEntries.Add([pscustomobject]@{
                Kind = "Heading"
                Level = $hm.Groups[1].Length
                Text = $hm.Groups[2].Value
                LineIndex = $i
            })
            continue
        }

        if ($line.Trim().Length -gt 0) {
            $activeEntries.Add([pscustomobject]@{
                Kind = "Paragraph"
                Text = $line
                LineIndex = $i
            })
        }
    }

    return @{
        ActiveEntries = $activeEntries.ToArray()
        CompletedTasks = $completedTasks.ToArray()
    }
}

function Merge-ExternalMarkdownBody {
    param(
        [string]$BaseBody,
        [string]$LocalBody,
        [string]$IncomingBody,
        [string]$LineEnding = "`n"
    )
    $res = [StickySmartMerger]::Merge($BaseBody, $LocalBody, $IncomingBody, $LineEnding)
    return @{
        Status = $res.Status
        MergedBody = $res.MergedBody
        ExternalAdded = @($res.ExternalAdded)
        ExternalRemoved = @($res.ExternalRemoved)
        LocalAdded = @($res.LocalAdded)
        LocalRemoved = @($res.LocalRemoved)
        ConflictLines = @($res.ConflictLines)
        SummaryText = $res.SummaryText
    }
}

function Try-NormalizeHexColor {
    param([string]$Color)
    if (-not $Color) { return $null }
    $trim = $Color.Trim().Trim('"', "'")
    switch ($trim.ToLowerInvariant()) {
        "yellow" { return "#FFF3A3" }
        "柠檬黄" { return "#FFF3A3" }
        "黄色"   { return "#FFF3A3" }
        "blue"   { return "#D9EFFF" }
        "天空蓝" { return "#D9EFFF" }
        "蓝色"   { return "#D9EFFF" }
        "green"  { return "#DFF5CF" }
        "薄荷绿" { return "#DFF5CF" }
        "绿色"   { return "#DFF5CF" }
        "pink"   { return "#FFD9E6" }
        "樱花粉" { return "#FFD9E6" }
        "粉色"   { return "#FFD9E6" }
    }
    if ($trim -match '^#?([0-9a-fA-F]{3})$') {
        $c = $Matches[1].ToUpperInvariant()
        return "#" + $c[0] + $c[0] + $c[1] + $c[1] + $c[2] + $c[2]
    }
    if ($trim -match '^#?([0-9a-fA-F]{6})$') {
        return "#" + $Matches[1].ToUpperInvariant()
    }
    return $null
}

function Resolve-HexColor {
    param([string]$Color)
    $norm = Try-NormalizeHexColor $Color
    if ($norm) { return $norm }
    return "#FFF3A3"
}

function Parse-BooleanSetting {
    param($RawValue, [bool]$DefaultValue)
    if ($null -eq $RawValue) { return $DefaultValue }
    if ($RawValue -is [bool]) { return $RawValue }
    if ($RawValue -is [int] -or $RawValue -is [long]) { return ($RawValue -ne 0) }
    $s = ([string]$RawValue).Trim().Trim('"', "'").ToLowerInvariant()
    if ($s -in @("true", "1", "yes", "是", "开启")) { return $true }
    if ($s -in @("false", "0", "no", "否", "关闭")) { return $false }
    return $DefaultValue
}

function Normalize-StickyPinMode {
    param($RawValue, [string]$Fallback = "floating")
    if ($null -eq $RawValue) { return $Fallback }
    $pm = ([string]$RawValue).Trim().Trim('"', "'").ToLowerInvariant()
    if (-not $pm) { return $Fallback }
    if ($pm -in @("floating", "normal", "浮窗", "普通浮窗")) { return "floating" }
    if ($pm -in @("top", "pinned", "always-on-top", "始终置顶", "已置顶", "置顶")) { return "top" }
    if ($pm -in @("desktop", "wallpaper", "widget", "贴桌面", "贴桌面层", "贴桌面壁纸层", "桌面层")) { return "desktop" }
    return $Fallback
}

function Format-PinModeChinese {
    param([string]$Mode)
    switch ($Mode) {
        "top"     { return "始终置顶" }
        "desktop" { return "贴桌面" }
        default   { return "浮窗" }
    }
}

function Normalize-CompletedTaskMode {
    param($RawValue, [string]$Fallback = "keep")
    if ($null -eq $RawValue) { return $Fallback }
    $cm = ([string]$RawValue).Trim().Trim('"', "'").ToLowerInvariant()
    if (-not $cm) { return $Fallback }
    if ($cm -in @("keep", "保持原位")) { return "keep" }
    if ($cm -in @("sink", "自动沉底", "沉底")) { return "sink" }
    if ($cm -in @("collapse", "折叠收纳", "折叠已完成", "折叠")) { return "collapse" }
    return $Fallback
}

function Format-CompletedTaskModeChinese {
    param([string]$Mode)
    switch ($Mode) {
        "sink"     { return "自动沉底" }
        "collapse" { return "折叠收纳" }
        default    { return "保持原位" }
    }
}

function Get-DictFirstValue {
    param([hashtable]$Map, [string[]]$Keys)
    if ($null -eq $Map -or $Map.Count -eq 0) {
        return @{ Found = $false; Value = $null }
    }
    foreach ($k in $Keys) {
        if ($Map.ContainsKey($k)) {
            $val = $Map[$k]
            if ($null -ne $val -and ([string]$val).Trim().Length -gt 0) {
                return @{ Found = $true; Value = $val }
            }
        }
    }
    return @{ Found = $false; Value = $null }
}

function Test-HasStickyFrontmatterFlag {
    param([hashtable]$Fm)
    $hit = Get-DictFirstValue -Map $Fm -Keys @("桌面便签", "便签", "sticky")
    if (-not $hit.Found) { return $false }
    return (Parse-BooleanSetting $hit.Value $false)
}

function Test-ShouldStripStickyFrontmatter {
    param([hashtable]$Fm)
    if ($null -eq $Fm -or $Fm.Count -eq 0) { return $false }
    if (Test-HasStickyFrontmatterFlag $Fm) { return $true }
    foreach ($k in $Fm.Keys) {
        $cleanKey = ([string]$k).Trim().Trim('"', "'")
        if ($script:STICKY_EXCLUSIVE_TECH_KEY_SET.Contains($cleanKey)) {
            return $true
        }
    }
    return $false
}

function Test-HasAnyStickyFrontmatterKeys {
    param([hashtable]$Fm)
    if ($null -eq $Fm -or $Fm.Count -eq 0) { return $false }
    foreach ($k in $Fm.Keys) {
        $cleanKey = ([string]$k).Trim().Trim('"', "'")
        if ($script:STICKY_KEY_SET.Contains($cleanKey)) {
            return $true
        }
    }
    return $false
}

function Remove-StickyKeysFromFrontmatter {
    param(
        [string]$Frontmatter,
        [string]$LineEnding = "`r`n"
    )
    if (-not $Frontmatter) {
        return @{
            UserLines = @()
            HasUserKeys = $false
            CleanedFrontmatter = ""
            RemovedStickyKeys = $false
        }
    }

    $m = [regex]::Match($Frontmatter, '^---(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)---')
    if (-not $m.Success) {
        return @{
            UserLines = @()
            HasUserKeys = $false
            CleanedFrontmatter = $Frontmatter
            RemovedStickyKeys = $false
        }
    }

    $fmMap = Parse-StickyFrontmatter $Frontmatter
    if (-not (Test-ShouldStripStickyFrontmatter $fmMap)) {
        $origLines = New-Object System.Collections.Generic.List[string]
        foreach ($ol in ($m.Groups[1].Value -split '\r\n|\n|\r')) {
            $origLines.Add($ol)
        }
        while ($origLines.Count -gt 0 -and $origLines[0].Trim().Length -eq 0) {
            $origLines.RemoveAt(0)
        }
        while ($origLines.Count -gt 0 -and $origLines[$origLines.Count - 1].Trim().Length -eq 0) {
            $origLines.RemoveAt($origLines.Count - 1)
        }
        return @{
            UserLines = $origLines.ToArray()
            HasUserKeys = ($origLines.Count -gt 0)
            CleanedFrontmatter = $Frontmatter
            RemovedStickyKeys = $false
        }
    }

    $yamlLines = @($m.Groups[1].Value -split '\r\n|\n|\r')
    $kept = New-Object System.Collections.Generic.List[string]
    $hasUserKeys = $false
    $removedSticky = $false
    $skippingStickyBlock = $false

    foreach ($line in $yamlLines) {
        $trim = $line.Trim()
        if ($line -match '^[ \t]+' -and $trim.Length -gt 0) {
            if (-not $skippingStickyBlock) {
                $kept.Add($line)
            }
            continue
        }
        if ($trim.Length -eq 0) {
            if ((-not $skippingStickyBlock) -and $kept.Count -gt 0) {
                $kept.Add($line)
            }
            continue
        }
        if ($trim.StartsWith("#")) {
            $skippingStickyBlock = $false
            $kept.Add($line)
            continue
        }

        $colonIdx = $line.IndexOf(":")
        if ($colonIdx -gt 0) {
            $rawKey = $line.Substring(0, $colonIdx).Trim().Trim('"', "'")
            if ($script:STICKY_KEY_SET.Contains($rawKey)) {
                $skippingStickyBlock = $true
                $removedSticky = $true
                continue
            }
            $skippingStickyBlock = $false
            $hasUserKeys = $true
            $kept.Add($line)
            continue
        }

        $skippingStickyBlock = $false
        $hasUserKeys = $true
        $kept.Add($line)
    }

    while ($kept.Count -gt 0 -and $kept[0].Trim().Length -eq 0) {
        $kept.RemoveAt(0)
    }
    while ($kept.Count -gt 0 -and $kept[$kept.Count - 1].Trim().Length -eq 0) {
        $kept.RemoveAt($kept.Count - 1)
    }

    if (-not $hasUserKeys) {
        return @{
            UserLines = @()
            HasUserKeys = $false
            CleanedFrontmatter = ""
            RemovedStickyKeys = $removedSticky
        }
    }

    $eol = if ($LineEnding) { $LineEnding } else { Get-LineEnding $Frontmatter }
    $tailSep = if ($Frontmatter.EndsWith($eol + $eol)) {
        $eol + $eol
    } elseif ($Frontmatter.EndsWith($eol)) {
        $eol
    } else {
        $eol + $eol
    }

    $outLines = New-Object System.Collections.Generic.List[string]
    $outLines.Add("---")
    foreach ($ul in $kept) { $outLines.Add($ul) }
    $outLines.Add("---")

    return @{
        UserLines = $kept.ToArray()
        HasUserKeys = $true
        CleanedFrontmatter = (($outLines -join $eol) + $tailSep)
        RemovedStickyKeys = $removedSticky
    }
}

function Format-FrontmatterForMetadataMode {
    param(
        [string]$ExistingFrontmatter,
        [string]$Mode = "sidecar",
        [string]$ColorHex = "#FFF3A3",
        [string]$PinMode = "floating",
        [string]$LineEnding = "`r`n"
    )
    $eol = if ($LineEnding) { $LineEnding } else { "`r`n" }
    $stripped = Remove-StickyKeysFromFrontmatter -Frontmatter $ExistingFrontmatter -LineEnding $eol

    if ($Mode -eq "chinese-compact") {
        $tailSep = if ($ExistingFrontmatter -and $ExistingFrontmatter.EndsWith($eol + $eol)) {
            $eol + $eol
        } elseif ($ExistingFrontmatter -and $ExistingFrontmatter.EndsWith($eol)) {
            $eol
        } else {
            $eol + $eol
        }
        $compactReservedKeys = @("桌面便签", "便签配色", "窗口层级")
        $outLines = New-Object System.Collections.Generic.List[string]
        $outLines.Add("---")
        $outLines.Add("桌面便签: true")
        $outLines.Add("便签配色: `"$(Resolve-HexColor $ColorHex)`"")
        $outLines.Add("窗口层级: $(Format-PinModeChinese $PinMode)")
        $skipCompactDup = $false
        foreach ($ul in $stripped.UserLines) {
            $uTrim = $ul.Trim()
            if ($ul -match '^[ \t]+' -and $uTrim.Length -gt 0) {
                if (-not $skipCompactDup) { $outLines.Add($ul) }
                continue
            }
            if ($uTrim.Length -eq 0 -or $uTrim.StartsWith("#")) {
                $skipCompactDup = $false
                $outLines.Add($ul)
                continue
            }
            $cIdx = $ul.IndexOf(":")
            if ($cIdx -gt 0) {
                $rk = $ul.Substring(0, $cIdx).Trim().Trim('"', "'")
                if ($compactReservedKeys -contains $rk) {
                    $skipCompactDup = $true
                    continue
                }
            }
            $skipCompactDup = $false
            $outLines.Add($ul)
        }
        $outLines.Add("---")
        return (($outLines -join $eol) + $tailSep)
    }

    return $stripped.CleanedFrontmatter
}

# --- sticky-state.json 旁路状态共享引擎（与 Obsidian 插件 state-i18n 规范 100% 对齐） ---

function Get-PsObjectPropValue {
    param($Obj, [string]$Name)
    if ($null -eq $Obj) { return $null }
    if ($Obj -is [System.Collections.IDictionary]) {
        if ($Obj.Contains($Name)) { return $Obj[$Name] }
        foreach ($k in $Obj.Keys) {
            if ([string]::Equals([string]$k, $Name, [System.StringComparison]::OrdinalIgnoreCase)) {
                return $Obj[$k]
            }
        }
        return $null
    }
    $prop = $Obj.PSObject.Properties[$Name]
    if ($null -ne $prop) { return $prop.Value }
    foreach ($p in $Obj.PSObject.Properties) {
        if ([string]::Equals($p.Name, $Name, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $p.Value
        }
    }
    return $null
}

function Get-UnixTimeMilliseconds {
    $epoch = New-Object DateTime(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)
    return [long][Math]::Round(([DateTime]::UtcNow - $epoch).TotalMilliseconds)
}

function Get-FileWriteTicksSafe {
    param([string]$PathToCheck)
    if (-not $PathToCheck) { return [long]0 }
    try {
        if ([System.IO.File]::Exists($PathToCheck)) {
            return [System.IO.File]::GetLastWriteTimeUtc($PathToCheck).Ticks
        }
    } catch {}
    return [long]0
}

function Find-VaultRootForPath {
    param([string]$TargetPath)
    if (-not $TargetPath) { return $null }
    $cur = [System.IO.Path]::GetFullPath($TargetPath)
    if ([System.IO.File]::Exists($cur) -or (-not [System.IO.Directory]::Exists($cur))) {
        $cur = [System.IO.Path]::GetDirectoryName($cur)
    }
    while ($cur) {
        $obsDir = Join-Path $cur ".obsidian"
        if ([System.IO.Directory]::Exists($obsDir)) {
            return $cur
        }
        $parent = [System.IO.Directory]::GetParent($cur)
        if ($null -eq $parent) { break }
        $cur = $parent.FullName
    }
    return $null
}

function Resolve-StickyStateLocation {
    param([string]$MarkdownFilePath)
    $fullPath = [System.IO.Path]::GetFullPath($MarkdownFilePath)
    $vaultRoot = Find-VaultRootForPath -TargetPath $fullPath
    if ($vaultRoot) {
        $pluginDir = Join-Path $vaultRoot ".obsidian\plugins\sticky-popout-notes"
        $stateFilePath = Join-Path $pluginDir "sticky-state.json"
        $dataFilePath = Join-Path $pluginDir "data.json"
        $prefix = $vaultRoot.TrimEnd('\', '/') + '\'
        $rel = if ($fullPath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            $fullPath.Substring($prefix.Length).Replace('\', '/')
        } else {
            [System.IO.Path]::GetFileName($fullPath)
        }
        return @{
            StateFilePath = $stateFilePath
            DataFilePath = $dataFilePath
            NoteKey = $rel
            VaultRoot = $vaultRoot
        }
    }

    $noteDir = [System.IO.Path]::GetDirectoryName($fullPath)
    return @{
        StateFilePath = (Join-Path $noteDir ".sticky-notes-state.json")
        DataFilePath = $null
        NoteKey = [System.IO.Path]::GetFileName($fullPath)
        VaultRoot = $null
    }
}

function Get-VaultNoteMetadataMode {
    param([string]$DataFilePath)
    if ($DataFilePath -and [System.IO.File]::Exists($DataFilePath)) {
        try {
            $raw = [System.IO.File]::ReadAllText($DataFilePath, [System.Text.Encoding]::UTF8)
            if ($raw -and $raw.Length -gt 0 -and [int]$raw[0] -eq 0xFEFF) {
                $raw = $raw.Substring(1)
            }
            if ($raw.Trim().Length -gt 0) {
                $parsed = $raw | ConvertFrom-Json
                $modeVal = [string](Get-PsObjectPropValue $parsed "noteMetadataMode")
                if ($modeVal -eq "chinese-compact") {
                    return "chinese-compact"
                }
            }
        } catch {}
    }
    return "sidecar"
}

function Get-VaultDefaultFolder {
    param([string]$VaultRoot)
    if (-not $VaultRoot) { return "" }
    $dataFile = Join-Path $VaultRoot ".obsidian\plugins\sticky-popout-notes\data.json"
    if ([System.IO.File]::Exists($dataFile)) {
        try {
            $raw = [System.IO.File]::ReadAllText($dataFile, [System.Text.Encoding]::UTF8)
            if ($raw -and $raw.Length -gt 0 -and [int]$raw[0] -eq 0xFEFF) {
                $raw = $raw.Substring(1)
            }
            if ($raw.Trim().Length -gt 0) {
                $parsed = $raw | ConvertFrom-Json
                $explicitProp = $parsed.PSObject.Properties["stickyNotesFolder"]
                if ($null -ne $explicitProp) {
                    $snf = [string]$explicitProp.Value
                    if ($snf -and $snf.Trim().Length -gt 0) {
                        return $snf.Trim().Trim('/', '\')
                    }
                    return ""
                }
                $df = [string](Get-PsObjectPropValue $parsed "defaultFolder")
                if ($df -and $df.Trim().Length -gt 0) {
                    return $df.Trim().Trim('/', '\')
                }
            }
        } catch {}
    }
    return ""
}

function Read-StickyStateStore {
    param([string]$StateFilePath)
    $notesDict = [ordered]@{}
    if ($StateFilePath -and [System.IO.File]::Exists($StateFilePath)) {
        try {
            $raw = [System.IO.File]::ReadAllText($StateFilePath, [System.Text.Encoding]::UTF8)
            if ($raw -and $raw.Length -gt 0 -and [int]$raw[0] -eq 0xFEFF) {
                $raw = $raw.Substring(1)
            }
            if ($raw.Trim().Length -gt 0) {
                $parsed = $raw | ConvertFrom-Json
                $notesObj = Get-PsObjectPropValue $parsed "notes"
                if ($null -ne $notesObj) {
                    foreach ($noteProp in $notesObj.PSObject.Properties) {
                        $normKey = ([string]$noteProp.Name).Replace('\', '/')
                        $entryVal = $noteProp.Value
                        if ($null -ne $entryVal) {
                            $entryDict = [ordered]@{}
                            foreach ($fieldProp in $entryVal.PSObject.Properties) {
                                $entryDict[$fieldProp.Name] = $fieldProp.Value
                            }
                            $notesDict[$normKey] = $entryDict
                        }
                    }
                }
            }
        } catch {}
    }
    return [ordered]@{
        version = 1
        notes = $notesDict
    }
}

function Get-StickyNoteSidecarEntry {
    param([string]$StateFilePath, [string]$NoteKey)
    if (-not $StateFilePath -or -not $NoteKey) { return $null }
    $store = Read-StickyStateStore -StateFilePath $StateFilePath
    $normKey = $NoteKey.Replace('\', '/')
    if ($store.notes.Contains($normKey)) {
        return $store.notes[$normKey]
    }
    foreach ($existingKey in @($store.notes.Keys)) {
        if ([string]::Equals([string]$existingKey, $normKey, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $store.notes[$existingKey]
        }
    }
    return $null
}

function Upsert-StickyNoteSidecarState {
    param(
        [string]$StateFilePath,
        [string]$NoteKey,
        [System.Collections.IDictionary]$EntryPatch
    )
    if (-not $StateFilePath -or -not $NoteKey) { return $null }
    $normKey = $NoteKey.Replace('\', '/')
    $stateHash = (Get-TextSha256 $StateFilePath.ToLowerInvariant()).Substring(0, 16)
    $stateMutex = New-Object System.Threading.Mutex($false, "Local\StickyPopoutState_$stateHash")
    $acquired = $false
    try {
        try {
            $acquired = $stateMutex.WaitOne(2000)
        } catch [System.Threading.AbandonedMutexException] {
            $acquired = $true
        }

        $store = Read-StickyStateStore -StateFilePath $StateFilePath
        $matchedKey = $null
        if ($store.notes.Contains($normKey)) {
            $matchedKey = $normKey
        } else {
            foreach ($k in @($store.notes.Keys)) {
                if ([string]::Equals([string]$k, $normKey, [System.StringComparison]::OrdinalIgnoreCase)) {
                    $matchedKey = [string]$k
                    break
                }
            }
        }

        $existing = [ordered]@{}
        if ($null -ne $matchedKey) {
            foreach ($ek in $store.notes[$matchedKey].Keys) {
                $existing[$ek] = $store.notes[$matchedKey][$ek]
            }
            if ($matchedKey -cne $normKey) {
                $store.notes.Remove($matchedKey)
            }
        }

        foreach ($pk in $EntryPatch.Keys) {
            $val = $EntryPatch[$pk]
            if ($null -ne $val) {
                $existing[$pk] = $val
            }
        }
        if (-not $existing.Contains("sticky")) {
            $existing["sticky"] = $true
        }
        $existing["updatedAt"] = Get-UnixTimeMilliseconds

        $orderedFields = @(
            "sticky", "color", "backgroundOpacity", "textTone", "windowOpacity",
            "useTransparentWindow", "pinMode", "previewMode", "fontSize", "lineHeight",
            "completedTaskMode", "autoPreviewOnBlur", "collapsed", "expandedHeight",
            "width", "height", "x", "y", "updatedAt"
        )
        $cleanEntry = [ordered]@{}
        foreach ($f in $orderedFields) {
            if ($existing.Contains($f) -and $null -ne $existing[$f]) {
                $cleanEntry[$f] = $existing[$f]
            }
        }
        foreach ($extraKey in $existing.Keys) {
            if (-not $cleanEntry.Contains($extraKey) -and $null -ne $existing[$extraKey]) {
                $cleanEntry[$extraKey] = $existing[$extraKey]
            }
        }

        $store.notes[$normKey] = $cleanEntry

        $parentDir = [System.IO.Path]::GetDirectoryName($StateFilePath)
        if ($parentDir -and (-not [System.IO.Directory]::Exists($parentDir))) {
            [void][System.IO.Directory]::CreateDirectory($parentDir)
        }

        $jsonText = ($store | ConvertTo-Json -Depth 10)
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        $tmpFile = "$StateFilePath.tmp.$PID.$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
        try {
            [System.IO.File]::WriteAllText($tmpFile, $jsonText, $utf8NoBom)
            if (-not [System.IO.File]::Exists($StateFilePath)) {
                [System.IO.File]::Move($tmpFile, $StateFilePath)
            } else {
                try {
                    [System.IO.File]::Replace($tmpFile, $StateFilePath, $null)
                } catch {
                    [System.IO.File]::WriteAllText($StateFilePath, $jsonText, $utf8NoBom)
                }
            }
        } finally {
            if ([System.IO.File]::Exists($tmpFile)) {
                try { [System.IO.File]::Delete($tmpFile) } catch {}
            }
        }

        return $cleanEntry
    } finally {
        if ($acquired) {
            try { $stateMutex.ReleaseMutex() } catch {}
        }
        $stateMutex.Dispose()
    }
}

function Test-PathInsideOrSame {
    param([string]$CandidatePath, [string]$ScopeDir)
    $candFull = [System.IO.Path]::GetFullPath($CandidatePath).TrimEnd('\', '/')
    $scopeFull = [System.IO.Path]::GetFullPath($ScopeDir).TrimEnd('\', '/')
    if ([string]::Equals($candFull, $scopeFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $true
    }
    return $candFull.StartsWith($scopeFull + '\', [System.StringComparison]::OrdinalIgnoreCase)
}

function Add-StickyFilesFromStateStore {
    param(
        [string]$StateFilePath,
        [string]$BaseDir,
        [string]$ScopeDir,
        [System.Collections.Generic.HashSet[string]]$SeenSet,
        [System.Collections.Generic.List[string]]$ResultList
    )
    if (-not $StateFilePath -or (-not [System.IO.File]::Exists($StateFilePath))) { return }
    $store = Read-StickyStateStore -StateFilePath $StateFilePath
    foreach ($noteKey in $store.notes.Keys) {
        $entry = $store.notes[$noteKey]
        $stickyVal = Get-PsObjectPropValue $entry "sticky"
        if (-not (Parse-BooleanSetting $stickyVal $false)) { continue }

        $relParts = ([string]$noteKey).Replace('/', '\').TrimStart('\')
        if (-not $relParts -or $relParts.Contains("..")) { continue }
        $candidate = [System.IO.Path]::GetFullPath((Join-Path $BaseDir $relParts))
        if (-not $candidate.EndsWith(".md", [System.StringComparison]::OrdinalIgnoreCase)) { continue }
        if (-not (Test-PathInsideOrSame -CandidatePath $candidate -ScopeDir $ScopeDir)) { continue }
        if ([System.IO.File]::Exists($candidate)) {
            if ($SeenSet.Add($candidate)) {
                $ResultList.Add($candidate)
            }
        }
    }
}

function Invoke-ScanStickyDirectoryRecursive {
    param(
        [string]$DirPath,
        [System.Collections.Generic.HashSet[string]]$SeenSet,
        [System.Collections.Generic.List[string]]$ResultList
    )
    $localSidecar = Join-Path $DirPath ".sticky-notes-state.json"
    Add-StickyFilesFromStateStore -StateFilePath $localSidecar -BaseDir $DirPath -ScopeDir $DirPath -SeenSet $SeenSet -ResultList $ResultList

    $subDirs = @()
    $mdFiles = @()
    try {
        $subDirs = [System.IO.Directory]::GetDirectories($DirPath)
        $mdFiles = [System.IO.Directory]::GetFiles($DirPath, "*.md")
    } catch {
        return
    }

    foreach ($md in $mdFiles) {
        $fullMd = [System.IO.Path]::GetFullPath($md)
        if ($SeenSet.Contains($fullMd)) { continue }
        try {
            $rawText = [System.IO.File]::ReadAllText($fullMd, [System.Text.Encoding]::UTF8)
            $headSample = if ($rawText.Length -gt 4096) { $rawText.Substring(0, 4096) } else { $rawText }
            $sp = Split-StickyMarkdown $headSample
            if ($sp.Frontmatter) {
                $fmMap = Parse-StickyFrontmatter $sp.Frontmatter
                if (Test-HasStickyFrontmatterFlag $fmMap) {
                    if ($SeenSet.Add($fullMd)) {
                        $ResultList.Add($fullMd)
                    }
                }
            }
        } catch {}
    }

    foreach ($sub in $subDirs) {
        $dirName = [System.IO.Path]::GetFileName($sub)
        if (-not $dirName) { continue }
        if ($dirName.StartsWith(".") -or ($dirName.ToLowerInvariant() -in @(".obsidian", ".trash", ".git", "node_modules"))) {
            continue
        }
        Invoke-ScanStickyDirectoryRecursive -DirPath $sub -SeenSet $SeenSet -ResultList $ResultList
    }
}

function Expand-StickyInputPathItems {
    param([string[]]$InputPaths)
    $expanded = New-Object System.Collections.Generic.List[string]
    if ($null -eq $InputPaths) { return @() }
    foreach ($item in $InputPaths) {
        if (-not $item) { continue }
        $whole = $item.Trim().Trim('"')
        if (-not $whole -or $whole.StartsWith("--")) { continue }
        # 优先按完整路径检查：若本身指向磁盘上真实存在的含分号文件/文件夹，绝不按 ';' 拆分截断
        if (Test-Path -LiteralPath $whole) {
            $expanded.Add($whole)
            continue
        }
        if ($whole.Contains(";")) {
            foreach ($part in ($whole -split ';')) {
                $p = $part.Trim().Trim('"')
                if ($p -and (-not $p.StartsWith("--"))) {
                    $expanded.Add($p)
                }
            }
        } else {
            $expanded.Add($whole)
        }
    }
    return @($expanded.ToArray())
}

function Resolve-StickyMarkdownFiles {
    param([string[]]$InputPaths)
    $results = New-Object System.Collections.Generic.List[string]
    $seen = New-Object 'System.Collections.Generic.HashSet[string]'([System.StringComparer]::OrdinalIgnoreCase)

    if ($null -eq $InputPaths) { return @() }

    foreach ($p in (Expand-StickyInputPathItems -InputPaths $InputPaths)) {
        if (Test-Path -LiteralPath $p -PathType Leaf) {
            $resolvedLeaf = (Resolve-Path -LiteralPath $p).Path
            if ($resolvedLeaf.EndsWith(".md", [System.StringComparison]::OrdinalIgnoreCase)) {
                if ($seen.Add($resolvedLeaf)) {
                    $results.Add($resolvedLeaf)
                }
            }
        } elseif (Test-Path -LiteralPath $p -PathType Container) {
            $resolvedDir = (Resolve-Path -LiteralPath $p).Path
            $vaultRoot = Find-VaultRootForPath -TargetPath $resolvedDir
            if ($vaultRoot) {
                $vaultState = Join-Path $vaultRoot ".obsidian\plugins\sticky-popout-notes\sticky-state.json"
                Add-StickyFilesFromStateStore -StateFilePath $vaultState -BaseDir $vaultRoot -ScopeDir $resolvedDir -SeenSet $seen -ResultList $results
            }
            Invoke-ScanStickyDirectoryRecursive -DirPath $resolvedDir -SeenSet $seen -ResultList $results
        }
    }

    return @($results.ToArray())
}

function Parse-StickyConfig {
    param(
        [hashtable]$Fm = @{},
        $SidecarEntry = $null
    )
    if ($null -eq $Fm) { $Fm = @{} }

    # 1. 默认基线 + 旁路 sticky-state.json 记录层
    $color = "#FFF3A3"
    $scColor = Get-PsObjectPropValue $SidecarEntry "color"
    if ($null -ne $scColor) { $color = Resolve-HexColor ([string]$scColor) }

    $bgOpacity = 92
    $scBg = Get-PsObjectPropValue $SidecarEntry "backgroundOpacity"
    if ($null -ne $scBg) {
        $tmp = 0.0
        if ([double]::TryParse([string]$scBg, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) {
            $bgOpacity = [Math]::Max(0, [Math]::Min(100, [int][Math]::Round($tmp)))
        }
    }

    $textTone = 100
    $scTone = Get-PsObjectPropValue $SidecarEntry "textTone"
    if ($null -ne $scTone) {
        $tmp = 0.0
        if ([double]::TryParse([string]$scTone, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) {
            $textTone = [Math]::Max(-100, [Math]::Min(100, [int][Math]::Round($tmp)))
        }
    }

    $windowOpacity = 100
    $scWinOp = Get-PsObjectPropValue $SidecarEntry "windowOpacity"
    if ($null -ne $scWinOp) {
        $tmp = 0.0
        if ([double]::TryParse([string]$scWinOp, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) {
            $windowOpacity = [Math]::Max(10, [Math]::Min(100, [int][Math]::Round($tmp)))
        }
    }

    $useTransparentWindow = $true
    $scTrans = Get-PsObjectPropValue $SidecarEntry "useTransparentWindow"
    if ($null -ne $scTrans) {
        $useTransparentWindow = Parse-BooleanSetting $scTrans $true
    }

    $pinMode = "floating"
    $scPin = Get-PsObjectPropValue $SidecarEntry "pinMode"
    if ($null -ne $scPin) {
        $pinMode = Normalize-StickyPinMode $scPin "floating"
    }

    $previewMode = $true
    $scPrev = Get-PsObjectPropValue $SidecarEntry "previewMode"
    if ($null -ne $scPrev) {
        $previewMode = Parse-BooleanSetting $scPrev $true
    }

    $fontSize = 14
    $scFs = Get-PsObjectPropValue $SidecarEntry "fontSize"
    if ($null -ne $scFs) {
        $tmpFs = 0.0
        if ([double]::TryParse([string]$scFs, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmpFs)) {
            $fontSize = [Math]::Max(12, [Math]::Min(20, [int][Math]::Round($tmpFs)))
        }
    }

    $lineHeight = 1.6
    $scLh = Get-PsObjectPropValue $SidecarEntry "lineHeight"
    if ($null -ne $scLh) {
        $tmpLh = 0.0
        if ([double]::TryParse([string]$scLh, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmpLh)) {
            $lineHeight = [Math]::Round([Math]::Max(1.3, [Math]::Min(2.0, $tmpLh)), 2)
        }
    }

    $completedTaskMode = "keep"
    $scTaskMode = Get-PsObjectPropValue $SidecarEntry "completedTaskMode"
    if ($null -ne $scTaskMode) {
        $completedTaskMode = Normalize-CompletedTaskMode $scTaskMode "keep"
    }

    $autoPreviewOnBlur = $true
    $scBlur = Get-PsObjectPropValue $SidecarEntry "autoPreviewOnBlur"
    if ($null -ne $scBlur) {
        $autoPreviewOnBlur = Parse-BooleanSetting $scBlur $true
    }

    $collapsed = $false
    $scCol = Get-PsObjectPropValue $SidecarEntry "collapsed"
    if ($null -ne $scCol) {
        $collapsed = Parse-BooleanSetting $scCol $false
    }

    $width = 340
    $scW = Get-PsObjectPropValue $SidecarEntry "width"
    if ($null -ne $scW) {
        $tmpW = 0
        if ([int]::TryParse([string]$scW, [ref]$tmpW) -and $tmpW -ge $script:MIN_WINDOW_WIDTH) {
            $width = $tmpW
        }
    }

    $rawHeight = 280
    $hasRawHeight = $false
    $scH = Get-PsObjectPropValue $SidecarEntry "height"
    if ($null -ne $scH) {
        $tmpH = 0
        if ([int]::TryParse([string]$scH, [ref]$tmpH) -and $tmpH -gt 0) {
            $rawHeight = $tmpH
            $hasRawHeight = $true
        }
    }

    $expandedHeight = 280
    $hasExplicitExpandedHeight = $false
    $scEh = Get-PsObjectPropValue $SidecarEntry "expandedHeight"
    if ($null -ne $scEh) {
        $tmpEh = 0
        if ([int]::TryParse([string]$scEh, [ref]$tmpEh) -and $tmpEh -ge $script:MIN_WINDOW_HEIGHT) {
            $expandedHeight = $tmpEh
            $hasExplicitExpandedHeight = $true
        }
    }

    $x = $null
    $scX = Get-PsObjectPropValue $SidecarEntry "x"
    if ($null -ne $scX) {
        $tmpX = 0
        if ([int]::TryParse([string]$scX, [ref]$tmpX)) { $x = $tmpX }
    }

    $y = $null
    $scY = Get-PsObjectPropValue $SidecarEntry "y"
    if ($null -ne $scY) {
        $tmpY = 0
        if ([int]::TryParse([string]$scY, [ref]$tmpY)) { $y = $tmpY }
    }

    # 2. 文件内显式 Frontmatter 覆盖层（仅当 Frontmatter 显式含便签标记或插件专属技术键时读取，避免误把普通笔记的 color/width/height/层级 当作便签设置）
    if (Test-ShouldStripStickyFrontmatter $Fm) {
    $fmColor = Get-DictFirstValue $Fm @("便签配色", "便签颜色", "颜色", "color")
    if ($fmColor.Found) {
        $color = Resolve-HexColor ([string]$fmColor.Value)
    }

    $fmBg = Get-DictFirstValue $Fm @("背景不透明度", "背景透明度", "backgroundOpacity")
    if ($fmBg.Found) {
        $tmp = 0.0
        if ([double]::TryParse([string]$fmBg.Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) {
            $bgOpacity = [Math]::Max(0, [Math]::Min(100, [int][Math]::Round($tmp)))
        }
    }

    $fmTone = Get-DictFirstValue $Fm @("文字色调", "textTone")
    $fmLegacyTextColor = Get-DictFirstValue $Fm @("文字颜色", "textColor")
    $fmLegacyTextOpacity = Get-DictFirstValue $Fm @("文字不透明度", "文字透明度", "textOpacity")
    if ($fmTone.Found) {
        $tmp = 0.0
        if ([double]::TryParse([string]$fmTone.Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) {
            $textTone = [Math]::Max(-100, [Math]::Min(100, [int][Math]::Round($tmp)))
        }
    } elseif ($fmLegacyTextColor.Found -or $fmLegacyTextOpacity.Found) {
        $legacyOp = 100
        if ($fmLegacyTextOpacity.Found) {
            $tmpOp = 0
            if ([int]::TryParse([string]$fmLegacyTextOpacity.Value, [ref]$tmpOp)) {
                $legacyOp = [Math]::Max(0, [Math]::Min(100, $tmpOp))
            }
        }
        $legacyHex = Resolve-HexColor ([string]$fmLegacyTextColor.Value)
        $cleanHex = $legacyHex.TrimStart('#')
        $avgRgb = ([Convert]::ToInt32($cleanHex.Substring(0, 2), 16) +
                   [Convert]::ToInt32($cleanHex.Substring(2, 2), 16) +
                   [Convert]::ToInt32($cleanHex.Substring(4, 2), 16)) / 3.0
        $textTone = if ($avgRgb -ge 200) { -$legacyOp } else { $legacyOp }
    }

    $fmWinOp = Get-DictFirstValue $Fm @("窗口不透明度", "窗口透明度", "windowOpacity")
    if ($fmWinOp.Found) {
        $tmp = 0.0
        if ([double]::TryParse([string]$fmWinOp.Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmp)) {
            $windowOpacity = [Math]::Max(10, [Math]::Min(100, [int][Math]::Round($tmp)))
        }
    }

    $fmTrans = Get-DictFirstValue $Fm @("透明窗口", "useTransparentWindow")
    if ($fmTrans.Found) {
        $useTransparentWindow = Parse-BooleanSetting $fmTrans.Value $useTransparentWindow
    }

    $fmPin = Get-DictFirstValue $Fm @("窗口层级", "便签层级", "层级", "pinMode")
    if ($fmPin.Found) {
        $pinMode = Normalize-StickyPinMode $fmPin.Value $pinMode
    } elseif ($Fm.ContainsKey("transparentAlwaysOnTop") -and (Parse-BooleanSetting $Fm["transparentAlwaysOnTop"] $false)) {
        $pinMode = "top"
    }

    $fmFs = Get-DictFirstValue $Fm @("正文字号", "字号", "fontSize")
    if ($fmFs.Found) {
        $tmpFs = 0.0
        if ([double]::TryParse([string]$fmFs.Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmpFs)) {
            $fontSize = [Math]::Max(12, [Math]::Min(20, [int][Math]::Round($tmpFs)))
        }
    }

    $fmLh = Get-DictFirstValue $Fm @("正文行距", "行距", "lineHeight")
    if ($fmLh.Found) {
        $tmpLh = 0.0
        if ([double]::TryParse([string]$fmLh.Value, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$tmpLh)) {
            $lineHeight = [Math]::Round([Math]::Max(1.3, [Math]::Min(2.0, $tmpLh)), 2)
        }
    }

    $fmTaskMode = Get-DictFirstValue $Fm @("已完成待办", "已完成策略", "completedTaskMode")
    if ($fmTaskMode.Found) {
        $completedTaskMode = Normalize-CompletedTaskMode $fmTaskMode.Value $completedTaskMode
    }

    $fmBlur = Get-DictFirstValue $Fm @("失焦自动预览", "autoPreviewOnBlur")
    if ($fmBlur.Found) {
        $autoPreviewOnBlur = Parse-BooleanSetting $fmBlur.Value $autoPreviewOnBlur
    }

    $fmCol = Get-DictFirstValue $Fm @("卷帘折叠", "折叠状态", "collapsed")
    if ($fmCol.Found) {
        $collapsed = Parse-BooleanSetting $fmCol.Value $collapsed
    }

    $fmW = Get-DictFirstValue $Fm @("宽度", "width")
    if ($fmW.Found) {
        $tmpW = 0
        if ([int]::TryParse([string]$fmW.Value, [ref]$tmpW) -and $tmpW -ge $script:MIN_WINDOW_WIDTH) {
            $width = $tmpW
        }
    }

    $fmH = Get-DictFirstValue $Fm @("高度", "height")
    if ($fmH.Found) {
        $tmpH = 0
        if ([int]::TryParse([string]$fmH.Value, [ref]$tmpH) -and $tmpH -gt 0) {
            $rawHeight = $tmpH
            $hasRawHeight = $true
        }
    }

    $fmEh = Get-DictFirstValue $Fm @("展开高度", "expandedHeight")
    if ($fmEh.Found) {
        $tmpEh = 0
        if ([int]::TryParse([string]$fmEh.Value, [ref]$tmpEh) -and $tmpEh -ge $script:MIN_WINDOW_HEIGHT) {
            $expandedHeight = $tmpEh
            $hasExplicitExpandedHeight = $true
        }
    }

    if ((-not $hasExplicitExpandedHeight) -and $hasRawHeight -and $rawHeight -ge $script:MIN_WINDOW_HEIGHT) {
        $expandedHeight = $rawHeight
    }

    $height = if ($collapsed) {
        $script:COLLAPSED_WINDOW_HEIGHT
    } elseif ($hasRawHeight -and $rawHeight -ge $script:MIN_WINDOW_HEIGHT) {
        $rawHeight
    } else {
        $expandedHeight
    }

    $fmX = Get-DictFirstValue $Fm @("横坐标", "x")
    if ($fmX.Found) {
        $tmpX = 0
        if ([int]::TryParse([string]$fmX.Value, [ref]$tmpX)) { $x = $tmpX }
    }

    $fmY = Get-DictFirstValue $Fm @("纵坐标", "y")
    if ($fmY.Found) {
        $tmpY = 0
        if ([int]::TryParse([string]$fmY.Value, [ref]$tmpY)) { $y = $tmpY }
    }

    $fmPrev = Get-DictFirstValue $Fm @("预览模式", "默认预览", "previewMode")
    if ($fmPrev.Found) {
        $previewMode = Parse-BooleanSetting $fmPrev.Value $previewMode
    }
    } else {
        if ((-not $hasExplicitExpandedHeight) -and $hasRawHeight -and $rawHeight -ge $script:MIN_WINDOW_HEIGHT) {
            $expandedHeight = $rawHeight
        }
        $height = if ($collapsed) {
            $script:COLLAPSED_WINDOW_HEIGHT
        } elseif ($hasRawHeight -and $rawHeight -ge $script:MIN_WINDOW_HEIGHT) {
            $rawHeight
        } else {
            $expandedHeight
        }
    }

    return @{
        Color = $color
        BackgroundOpacity = $bgOpacity
        TextTone = $textTone
        WindowOpacity = $windowOpacity
        UseTransparentWindow = $useTransparentWindow
        PinMode = $pinMode
        PreviewMode = $previewMode
        FontSize = $fontSize
        LineHeight = $lineHeight
        CompletedTaskMode = $completedTaskMode
        AutoPreviewOnBlur = $autoPreviewOnBlur
        Collapsed = $collapsed
        ExpandedHeight = $expandedHeight
        Width = $width
        Height = $height
        X = $x
        Y = $y
    }
}

function Resolve-VisibleWindowPosition {
    param(
        [double]$X,
        [double]$Y,
        [double]$Width,
        [double]$Height,
        [double]$VirtualLeft,
        [double]$VirtualTop,
        [double]$VirtualWidth,
        [double]$VirtualHeight,
        [double]$PrimaryWidth = 1280,
        [double]$PrimaryHeight = 720
    )
    $grabH = [Math]::Min(48.0, [Math]::Max(24.0, $Height))
    $minVisX = [Math]::Min(64.0, [Math]::Max(32.0, $Width))
    $overlapX = [Math]::Min($X + $Width, $VirtualLeft + $VirtualWidth) - [Math]::Max($X, $VirtualLeft)
    $overlapY = [Math]::Min($Y + $grabH, $VirtualTop + $VirtualHeight) - [Math]::Max($Y, $VirtualTop)

    if ($overlapX -ge $minVisX -and $overlapY -ge 24.0) {
        return @{ X = [int][Math]::Round($X); Y = [int][Math]::Round($Y); Clamped = $false }
    }

    $margin = 24.0
    $maxX = [Math]::Max($margin, $PrimaryWidth - $Width - $margin)
    $maxY = [Math]::Max($margin, $PrimaryHeight - $Height - $margin)
    $safeX = [Math]::Min($maxX, [Math]::Max($margin, $X))
    $safeY = [Math]::Min($maxY, [Math]::Max($margin, $Y))
    return @{ X = [int][Math]::Round($safeX); Y = [int][Math]::Round($safeY); Clamped = $true }
}

function Resolve-EdgeSnappedPosition {
    param(
        [double]$X,
        [double]$Y,
        [double]$Width,
        [double]$Height,
        [double]$WorkLeft,
        [double]$WorkTop,
        [double]$WorkWidth,
        [double]$WorkHeight,
        [double]$Threshold = 14.0
    )
    $snappedX = $false
    $snappedY = $false
    $nextX = $X
    $nextY = $Y
    $workRight = $WorkLeft + $WorkWidth
    $workBottom = $WorkTop + $WorkHeight

    if ([Math]::Abs($X - $WorkLeft) -le $Threshold) {
        $nextX = $WorkLeft
        $snappedX = $true
    } elseif ([Math]::Abs(($X + $Width) - $workRight) -le $Threshold) {
        $nextX = $workRight - $Width
        $snappedX = $true
    }

    if ([Math]::Abs($Y - $WorkTop) -le $Threshold) {
        $nextY = $WorkTop
        $snappedY = $true
    } elseif ([Math]::Abs(($Y + $Height) - $workBottom) -le $Threshold) {
        $nextY = $workBottom - $Height
        $snappedY = $true
    }

    return @{
        X = [int][Math]::Round($nextX)
        Y = [int][Math]::Round($nextY)
        SnappedX = $snappedX
        SnappedY = $snappedY
    }
}

function Resolve-CollapsedWindowState {
    param(
        [bool]$TargetCollapsed,
        [int]$CurrentHeight,
        [int]$SavedExpandedHeight = 280
    )
    $safeExpanded = if ($CurrentHeight -ge $script:MIN_WINDOW_HEIGHT) {
        $CurrentHeight
    } elseif ($SavedExpandedHeight -ge $script:MIN_WINDOW_HEIGHT) {
        $SavedExpandedHeight
    } else {
        280
    }

    if ($TargetCollapsed) {
        return @{
            Collapsed = $true
            MinHeight = $script:MIN_COLLAPSED_WINDOW_HEIGHT
            WindowHeight = $script:COLLAPSED_WINDOW_HEIGHT
            ExpandedHeight = $safeExpanded
        }
    }

    return @{
        Collapsed = $false
        MinHeight = $script:MIN_WINDOW_HEIGHT
        WindowHeight = $safeExpanded
        ExpandedHeight = $safeExpanded
    }
}

function Get-CardBorderVisualSpec {
    param(
        [int]$BackgroundOpacity,
        [bool]$IsHovered,
        [int]$TextTone
    )
    $enhanced = ($BackgroundOpacity -lt 45) -or $IsHovered
    if ($enhanced) {
        if ($TextTone -lt 0) {
            return @{
                Enhanced = $true
                OuterArgb = @(210, 255, 255, 255)
                InnerTopArgb = @(190, 255, 255, 255)
                InnerBottomArgb = @(95, 125, 211, 252)
                ShadowOpacity = 0.28
            }
        }
        return @{
            Enhanced = $true
            OuterArgb = @(155, 15, 23, 42)
            InnerTopArgb = @(230, 255, 255, 255)
            InnerBottomArgb = @(135, 255, 255, 255)
            ShadowOpacity = 0.26
        }
    }

    if ($TextTone -lt 0) {
        return @{
            Enhanced = $false
            OuterArgb = @(88, 255, 255, 255)
            InnerTopArgb = @(92, 255, 255, 255)
            InnerBottomArgb = @(24, 255, 255, 255)
            ShadowOpacity = 0.20
        }
    }

    return @{
        Enhanced = $false
        OuterArgb = @(52, 15, 23, 42)
        InnerTopArgb = @(145, 255, 255, 255)
        InnerBottomArgb = @(32, 255, 255, 255)
        ShadowOpacity = 0.18
    }
}

function Format-TextToneLabel {
    param([int]$Tone)
    if ($Tone -lt 0) { return "白色 $([Math]::Abs($Tone))%" }
    if ($Tone -eq 0) { return "极淡 0%" }
    return "深色 ${Tone}%"
}

function Get-PinModeTooltip {
    param([string]$Mode)
    switch ($Mode) {
        "top"     { return "当前：始终置顶（点击切换为贴桌面壁纸层）" }
        "desktop" { return "当前：贴桌面壁纸层，防 Win+D（点击切换为普通浮窗）" }
        default   { return "当前：普通浮窗（点击切换为始终置顶）" }
    }
}

function Get-NextPinMode {
    param([string]$Mode)
    switch ($Mode) {
        "floating" { return "top" }
        "top"      { return "desktop" }
        default    { return "floating" }
    }
}

# --- 加载 WPF / GDI+ / WinForms 运行时（供图标、托盘菜单与主窗口共用） ---
# 关键高分屏修复：Windows PowerShell 5.1 宿主默认缺失 .NET 4.6.2+ TargetFramework 清单，
# 必须在加载 PresentationCore/PresentationFramework 前显式开启 WPF Per-Monitor DPI 动态缩放开关，
# 否则与 Win32 PER_MONITOR_AWARE_V2 组合时跨显示器拖动会导致窗口逻辑宽高按新旧 DPI 比值成倍膨胀。
try {
    [System.AppContext]::SetSwitch("Switch.System.Windows.DoNotScaleForDpiChanges", $false)
    [System.AppContext]::SetSwitch("Switch.System.Windows.DoNotUsePresentationDpiCapabilityTier2OrGreater", $false)
} catch {}

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

function New-FallbackStickyIconAsset {
    param([int]$Size = 32)
    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $hIcon = [IntPtr]::Zero
    try {
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.Clear([System.Drawing.Color]::Transparent)

        $s = [float]$Size
        $pad = [Math]::Max(1.5, [float]($s * 0.08))
        $w = $s - ($pad * 2.0)
        $h = $s - ($pad * 2.0)
        $r = [Math]::Max(2.5, [float]($s * 0.19))
        $fold = [Math]::Max(4.0, [float]($s * 0.25))
        $d = $r * 2.0

        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $path.AddArc($pad, $pad, $d, $d, 180, 90)
        $path.AddArc($pad + $w - $d, $pad, $d, $d, 270, 90)
        $path.AddLine($pad + $w, $pad + $r, $pad + $w, $pad + $h - $fold)
        $path.AddLine($pad + $w, $pad + $h - $fold, $pad + $w - $fold, $pad + $h)
        $path.AddLine($pad + $w - $fold, $pad + $h, $pad + $r, $pad + $h)
        $path.AddArc($pad, $pad + $h - $d, $d, $d, 90, 90)
        $path.CloseFigure()

        $rect = New-Object System.Drawing.RectangleF($pad, $pad, $w, $h)
        $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
            $rect,
            [System.Drawing.Color]::FromArgb(255, 255, 243, 163),
            [System.Drawing.Color]::FromArgb(255, 252, 211, 77),
            [System.Drawing.Drawing2D.LinearGradientMode]::Vertical
        )
        $g.FillPath($brush, $path)
        $brush.Dispose()

        $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(225, 180, 83, 9), [Math]::Max(1.2, [float]($s * 0.05)))
        $g.DrawPath($borderPen, $path)
        $borderPen.Dispose()
        $path.Dispose()

        $inkPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(235, 30, 41, 59), [Math]::Max(1.4, [float]($s * 0.075)))
        $inkPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $inkPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
        $inkPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
        $g.DrawLines($inkPen, [System.Drawing.PointF[]]@(
            (New-Object System.Drawing.PointF(($pad + $w * 0.22), ($pad + $h * 0.38))),
            (New-Object System.Drawing.PointF(($pad + $w * 0.33), ($pad + $h * 0.49))),
            (New-Object System.Drawing.PointF(($pad + $w * 0.48), ($pad + $h * 0.30)))
        ))
        $g.DrawLine($inkPen, [float]($pad + $w * 0.56), [float]($pad + $h * 0.40), [float]($pad + $w * 0.78), [float]($pad + $h * 0.40))
        $g.DrawLine($inkPen, [float]($pad + $w * 0.22), [float]($pad + $h * 0.65), [float]($pad + $w * 0.66), [float]($pad + $h * 0.65))
        $inkPen.Dispose()

        $hIcon = $bmp.GetHicon()
        $tempIcon = [System.Drawing.Icon]::FromHandle($hIcon)
        $clonedIcon = [System.Drawing.Icon]$tempIcon.Clone()
        $wpfSource = [System.Windows.Interop.Imaging]::CreateBitmapSourceFromHIcon(
            $hIcon,
            [System.Windows.Int32Rect]::Empty,
            [System.Windows.Media.Imaging.BitmapSizeOptions]::FromEmptyOptions()
        )
        $wpfSource.Freeze()

        return @{
            DrawingIcon = $clonedIcon
            WpfIcon = $wpfSource
            Source = "gdi-fallback"
            FrameCount = 1
        }
    } finally {
        if ($hIcon -ne [IntPtr]::Zero) {
            [void][StickyDesktopNative]::DestroyIcon($hIcon)
        }
        $g.Dispose()
        $bmp.Dispose()
    }
}

function Resolve-StickyAppIconAsset {
    param([string]$ScriptDir = $PSScriptRoot)
    $icoCandidate = if ($ScriptDir) { Join-Path $ScriptDir "sticky-note.ico" } else { "" }
    if ($icoCandidate -and (Test-Path -LiteralPath $icoCandidate -PathType Leaf)) {
        try {
            $drawingIcon = New-Object System.Drawing.Icon($icoCandidate, 32, 32)
            $fs = [System.IO.File]::OpenRead($icoCandidate)
            try {
                $decoder = New-Object System.Windows.Media.Imaging.IconBitmapDecoder(
                    $fs,
                    [System.Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat,
                    [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
                )
                $frameCount = $decoder.Frames.Count
                $bestFrame = $decoder.Frames[0]
                foreach ($fr in $decoder.Frames) {
                    if ($fr.PixelWidth -eq 32) { $bestFrame = $fr; break }
                }
                if ($bestFrame.CanFreeze -and (-not $bestFrame.IsFrozen)) {
                    $bestFrame.Freeze()
                }
                return @{
                    DrawingIcon = $drawingIcon
                    WpfIcon = $bestFrame
                    Source = "ico-file"
                    IcoPath = $icoCandidate
                    FrameCount = $frameCount
                }
            } finally {
                $fs.Close()
                $fs.Dispose()
            }
        } catch {
            # 若 .ico 读取异常则无缝降级到 GDI+ 动态绘制
        }
    }
    return New-FallbackStickyIconAsset -Size 32
}

function New-StickyTrayController {
    param(
        [Parameter(Mandatory = $true)]
        [System.Drawing.Icon]$Icon,
        [switch]$HeadlessTest,
        [scriptblock]$OnShowAll = {},
        [scriptblock]$OnHideAll = {},
        [scriptblock]$OnCreateNew = {},
        [scriptblock]$OnToggleAllLayer = {},
        [scriptblock]$OnOpenFolder = {},
        [scriptblock]$OnExitAll = {},
        [scriptblock]$OnDoubleClick = {}
    )

    $menu = New-Object System.Windows.Forms.ContextMenuStrip
    $itemShow   = $menu.Items.Add("显示并前置全部便签")
    $itemHide   = $menu.Items.Add("隐藏全部便签")
    $itemNew    = $menu.Items.Add("新建独立便签")
    $itemLayer  = $menu.Items.Add("全部切换贴桌面 / 置顶")
    $itemFolder = $menu.Items.Add("打开便签所在文件夹")
    [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
    $itemExit   = $menu.Items.Add("全部退出")

    $itemShow.Add_Click({ & $OnShowAll }.GetNewClosure())
    $itemHide.Add_Click({ & $OnHideAll }.GetNewClosure())
    $itemNew.Add_Click({ & $OnCreateNew }.GetNewClosure())
    $itemLayer.Add_Click({ & $OnToggleAllLayer }.GetNewClosure())
    $itemFolder.Add_Click({ & $OnOpenFolder }.GetNewClosure())
    $itemExit.Add_Click({ & $OnExitAll }.GetNewClosure())

    $notify = New-Object System.Windows.Forms.NotifyIcon
    $notify.Icon = $Icon
    $notify.Text = "桌面透明便签 · 独立常驻模式"
    $notify.ContextMenuStrip = $menu
    $notify.Add_MouseDoubleClick({
        param($s, $e)
        if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
            & $OnDoubleClick
        }
    }.GetNewClosure())

    # 无头自检模式下绝不设为可见，避免打扰用户右下角托盘
    $notify.Visible = (-not [bool]$HeadlessTest)

    return @{
        NotifyIcon = $notify
        ContextMenu = $menu
        MenuTitles = @(
            "显示并前置全部便签",
            "隐藏全部便签",
            "新建独立便签",
            "全部切换贴桌面 / 置顶",
            "打开便签所在文件夹",
            "全部退出"
        )
        Disposed = $false
    }
}

function Dispose-StickyTrayController {
    param([hashtable]$Controller)
    if ($null -eq $Controller -or $Controller.Disposed) { return }
    $Controller.Disposed = $true
    try {
        if ($null -ne $Controller.NotifyIcon) {
            $Controller.NotifyIcon.Visible = $false
            $Controller.NotifyIcon.Dispose()
        }
    } catch {}
    try {
        if ($null -ne $Controller.ContextMenu) {
            $Controller.ContextMenu.Dispose()
        }
    } catch {}
}

# --- WPF 颜色、矢量元素与每窗口闭包绑定辅助函数 ---

function Bind-CtxHandler {
    param($Ctx, [scriptblock]$Action)
    return { param($sender, $e) & $Action $Ctx $sender $e }.GetNewClosure()
}

function Convert-HexToWpfColor {
    param([string]$Hex, [int]$OpacityPercent)
    $clean = (Resolve-HexColor $Hex).TrimStart('#')
    $r = [Convert]::ToByte($clean.Substring(0, 2), 16)
    $g = [Convert]::ToByte($clean.Substring(2, 2), 16)
    $b = [Convert]::ToByte($clean.Substring(4, 2), 16)
    $a = [byte][Math]::Round(([Math]::Max(0, [Math]::Min(100, $OpacityPercent)) / 100.0) * 255)
    # 极低透明度下保持最小 Alpha=8 命中测试，防止鼠标点击穿透无法选中便签
    if ($a -lt 8) { $a = 8 }
    return [System.Windows.Media.Color]::FromArgb($a, $r, $g, $b)
}

function Convert-TextToneToWpfColor {
    param([int]$Tone)
    $clamped = [Math]::Max(-100, [Math]::Min(100, $Tone))
    $alpha = [byte][Math]::Max(24, [Math]::Round(([Math]::Abs($clamped) / 100.0) * 255))
    if ($clamped -lt 0) {
        return [System.Windows.Media.Color]::FromArgb($alpha, 255, 255, 255)
    }
    return [System.Windows.Media.Color]::FromArgb($alpha, 17, 24, 39)
}

function New-ArgbBrush {
    param([int[]]$Argb)
    return New-Object System.Windows.Media.SolidColorBrush(
        [System.Windows.Media.Color]::FromArgb([byte]$Argb[0], [byte]$Argb[1], [byte]$Argb[2], [byte]$Argb[3])
    )
}

function New-VectorIconCanvas {
    param(
        [string]$IconKey,
        [System.Windows.Media.Brush]$StrokeBrush,
        [System.Windows.Media.Brush]$FillBrush = ([System.Windows.Media.Brushes]::Transparent),
        [double]$Size = 15.0,
        [double]$StrokeThickness = 1.6
    )
    $vb = New-Object System.Windows.Controls.Viewbox
    $vb.Width = $Size
    $vb.Height = $Size
    $vb.Stretch = [System.Windows.Media.Stretch]::Uniform

    $canvas = New-Object System.Windows.Controls.Canvas
    $canvas.Width = 15.0
    $canvas.Height = 15.0

    $p = New-Object System.Windows.Shapes.Path
    $p.Data = [System.Windows.Media.Geometry]::Parse($script:STICKY_VECTOR_PATHS[$IconKey])
    $p.Stroke = $StrokeBrush
    $p.Fill = $FillBrush
    $p.StrokeThickness = $StrokeThickness
    $p.StrokeStartLineCap = [System.Windows.Media.PenLineCap]::Round
    $p.StrokeEndLineCap = [System.Windows.Media.PenLineCap]::Round
    $p.StrokeLineJoin = [System.Windows.Media.PenLineJoin]::Round

    [void]$canvas.Children.Add($p)
    $vb.Child = $canvas
    return $vb
}

function Get-WindowMonitorWorkAreaDip {
    param([System.Windows.Window]$Win)
    $cx = [int][Math]::Round($Win.Left + ($Win.Width / 2.0))
    $cy = [int][Math]::Round($Win.Top + ($Win.Height / 2.0))
    $pt = New-Object StickyDesktopNative+POINT
    if ([StickyDesktopNative]::GetCursorPos([ref]$pt)) {
        $cx = $pt.X
        $cy = $pt.Y
    }
    $screen = [System.Windows.Forms.Screen]::FromPoint((New-Object System.Drawing.Point($cx, $cy)))
    $wa = $screen.WorkingArea

    $src = [System.Windows.PresentationSource]::FromVisual($Win)
    if ($null -ne $src -and $null -ne $src.CompositionTarget) {
        $m = $src.CompositionTarget.TransformFromDevice
        $tl = $m.Transform((New-Object System.Windows.Point($wa.Left, $wa.Top)))
        $br = $m.Transform((New-Object System.Windows.Point($wa.Right, $wa.Bottom)))
        return @{
            Left = $tl.X
            Top = $tl.Y
            Width = ($br.X - $tl.X)
            Height = ($br.Y - $tl.Y)
        }
    }

    return @{
        Left = [double]$wa.Left
        Top = [double]$wa.Top
        Width = [double]$wa.Width
        Height = [double]$wa.Height
    }
}

# --- 进程级全局状态（共享图标、单实例托盘、全局快捷键与窗口花名册） ---
$script:AppIconAsset = $null
$script:HeldMutexes = New-Object System.Collections.Generic.List[System.Threading.Mutex]
$script:WindowRecords = New-Object System.Collections.Generic.List[hashtable]
$script:TrayController = $null
$script:HotkeyHwndSource = $null
$script:RegisteredHotkeyIds = New-Object System.Collections.Generic.List[int]
$script:IsShuttingDown = $false
$script:InHeadlessWindowTest = $false
$script:WpfApp = $null
$script:ActiveNotesDirectory = ""

function Stop-StickyApplication {
    if ($script:IsShuttingDown) { return }
    $script:IsShuttingDown = $true

    if ($null -ne $script:HotkeyHwndSource -and $script:HotkeyHwndSource.Handle -ne [IntPtr]::Zero) {
        foreach ($hkId in $script:RegisteredHotkeyIds) {
            try { [void][StickyDesktopNative]::UnregisterHotKey($script:HotkeyHwndSource.Handle, $hkId) } catch {}
        }
        $script:RegisteredHotkeyIds.Clear()
        try { $script:HotkeyHwndSource.Dispose() } catch {}
        $script:HotkeyHwndSource = $null
    }

    if ($null -ne $script:TrayController) {
        Dispose-StickyTrayController $script:TrayController
        $script:TrayController = $null
    }

    $snapshot = @($script:WindowRecords.ToArray())
    foreach ($rec in $snapshot) {
        try {
            if ($null -ne $rec.Window) {
                $rec.Window.Close()
            }
        } catch {}
    }

    foreach ($mtx in @($script:HeldMutexes.ToArray())) {
        try { $mtx.ReleaseMutex() } catch {}
        try { $mtx.Dispose() } catch {}
    }
    $script:HeldMutexes.Clear()

    try {
        if ($null -ne $script:AppIconAsset -and $null -ne $script:AppIconAsset.DrawingIcon) {
            $script:AppIconAsset.DrawingIcon.Dispose()
        }
    } catch {}

    if ($null -ne $script:WpfApp) {
        try { $script:WpfApp.Shutdown() } catch {}
    }
}

function Show-AllStickyWindows {
    foreach ($rec in @($script:WindowRecords.ToArray())) {
        try {
            $w = $rec.Window
            if (-not $w.IsVisible) { $w.Show() }
            if ($w.WindowState -eq [System.Windows.WindowState]::Minimized) {
                $w.WindowState = [System.Windows.WindowState]::Normal
            }
            & $rec.ApplyLayer
            if ($rec.State.PinMode -ne "desktop") {
                [void]$w.Activate()
            }
        } catch {}
    }
}

function Hide-AllStickyWindows {
    foreach ($rec in @($script:WindowRecords.ToArray())) {
        try {
            & $rec.FlushPending
            if ($rec.Window.IsVisible) {
                $rec.Window.Hide()
            }
        } catch {}
    }
}

function Toggle-AllStickyWindowsVisibility {
    $anyVisible = $false
    foreach ($rec in @($script:WindowRecords.ToArray())) {
        if ($rec.Window.IsVisible) { $anyVisible = $true; break }
    }
    if ($anyVisible) {
        Hide-AllStickyWindows
    } else {
        Show-AllStickyWindows
    }
}

function Toggle-AllStickyWindowsPinLayer {
    $allDesktop = $true
    foreach ($rec in @($script:WindowRecords.ToArray())) {
        if ($rec.State.PinMode -ne "desktop") { $allDesktop = $false; break }
    }
    $targetMode = if ($allDesktop) { "top" } else { "desktop" }
    foreach ($rec in @($script:WindowRecords.ToArray())) {
        try {
            & $rec.SetPinMode $targetMode
        } catch {}
    }
}

function Open-ActiveNotesFolder {
    $dir = $script:ActiveNotesDirectory
    if (-not $dir -or (-not (Test-Path -LiteralPath $dir -PathType Container))) {
        if ($script:WindowRecords.Count -gt 0) {
            $dir = [System.IO.Path]::GetDirectoryName($script:WindowRecords[0].State.FilePath)
        }
    }
    if ($dir -and (Test-Path -LiteralPath $dir -PathType Container)) {
        try {
            [void][System.Diagnostics.Process]::Start("explorer.exe", "`"$dir`"")
        } catch {}
    }
}

function New-StandaloneStickyNoteFileAndOpen {
    $dir = $script:ActiveNotesDirectory
    if (-not $dir -or -not (Test-Path -LiteralPath $dir -PathType Container)) {
        $dir = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "桌面便签"
        [void][System.IO.Directory]::CreateDirectory($dir)
    }

    $vaultForNew = Find-VaultRootForPath -TargetPath $dir
    if ($vaultForNew -and ([string]::Equals($dir.TrimEnd('\', '/'), $vaultForNew.TrimEnd('\', '/'), [System.StringComparison]::OrdinalIgnoreCase))) {
        $cfgFolder = Get-VaultDefaultFolder -VaultRoot $vaultForNew
        if ($cfgFolder) {
            $dir = Join-Path $vaultForNew ($cfgFolder.Replace('/', '\'))
            [void][System.IO.Directory]::CreateDirectory($dir)
        }
    }

    $stamp = (Get-Date).ToString("yyyyMMdd-HHmmss")
    $candidate = Join-Path $dir "桌面便签 $stamp.md"
    $suffix = 1
    while (Test-Path -LiteralPath $candidate) {
        $candidate = Join-Path $dir "桌面便签 $stamp-$suffix.md"
        $suffix++
    }

    $offset = ($script:WindowRecords.Count % 8) * 28
    $initX = 300 + $offset
    $initY = 200 + $offset

    $loc = Resolve-StickyStateLocation -MarkdownFilePath $candidate
    $metaMode = Get-VaultNoteMetadataMode -DataFilePath $loc.DataFilePath
    $initEntry = [ordered]@{
        sticky = $true
        color = "#FFF3A3"
        backgroundOpacity = 92
        textTone = 100
        windowOpacity = 100
        useTransparentWindow = $true
        pinMode = "floating"
        previewMode = $true
        fontSize = 14
        lineHeight = 1.6
        completedTaskMode = "keep"
        autoPreviewOnBlur = $true
        collapsed = $false
        expandedHeight = 280
        width = 340
        height = 280
        x = $initX
        y = $initY
    }
    [void](Upsert-StickyNoteSidecarState -StateFilePath $loc.StateFilePath -NoteKey $loc.NoteKey -EntryPatch $initEntry)

    $fmPrefix = Format-FrontmatterForMetadataMode `
        -ExistingFrontmatter "" `
        -Mode $metaMode `
        -ColorHex "#FFF3A3" `
        -PinMode "floating" `
        -LineEnding "`r`n"
    $initContent = $fmPrefix + "- [ ] 新的待办事项`r`n"

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($candidate, $initContent, $utf8NoBom)

    $w = New-StickyNoteWindow -FilePath $candidate
    if ($null -ne $w) {
        $w.Show()
        [void]$w.Activate()
    }
}

# --- 创建单张 WPF 透明桌面便签窗（所有事件均通过 Bind-CtxHandler 隔离每窗口词法上下文） ---
function New-StickyNoteWindow {
    param([string]$FilePath)

    $pathHash = (Get-TextSha256 $FilePath.ToLowerInvariant()).Substring(0, 16)
    $createdNew = $false
    $mutex = New-Object System.Threading.Mutex($true, "Local\StickyPopoutNote_$pathHash", [ref]$createdNew)
    if (-not $createdNew) {
        $mutex.Dispose()
        return $null
    }
    $script:HeldMutexes.Add($mutex)

    $locInit = Resolve-StickyStateLocation -MarkdownFilePath $FilePath
    $sidecarInit = Get-StickyNoteSidecarEntry -StateFilePath $locInit.StateFilePath -NoteKey $locInit.NoteKey
    $metaModeInit = Get-VaultNoteMetadataMode -DataFilePath $locInit.DataFilePath

    $rawInit = [System.IO.File]::ReadAllText($FilePath, [System.Text.Encoding]::UTF8)
    $splitInit = Split-StickyMarkdown $rawInit
    $fmInit = Parse-StickyFrontmatter $splitInit.Frontmatter
    $cfg = Parse-StickyConfig -Fm $fmInit -SidecarEntry $sidecarInit
    $ctrlInit = Split-StickyControls $splitInit.Body

    $expectedCleanFm = Format-FrontmatterForMetadataMode `
        -ExistingFrontmatter $splitInit.Frontmatter `
        -Mode $metaModeInit `
        -ColorHex $cfg.Color `
        -PinMode $cfg.PinMode `
        -LineEnding $splitInit.LineEnding
    $needsFrontmatterCleanupInit = ($expectedCleanFm -cne $splitInit.Frontmatter)
    $needsSidecarInit = ($null -eq $sidecarInit)

    $state = [ordered]@{
        FilePath = $FilePath
        StateFilePath = $locInit.StateFilePath
        DataFilePath = $locInit.DataFilePath
        NoteKey = $locInit.NoteKey
        VaultRoot = $locInit.VaultRoot
        NoteMetadataMode = $metaModeInit
        LastSidecarTicks = (Get-FileWriteTicksSafe $locInit.StateFilePath)
        NeedsFrontmatterCleanup = $needsFrontmatterCleanupInit
        NeedsSidecarInit = $needsSidecarInit
        Bom = $splitInit.Bom
        LineEnding = $splitInit.LineEnding
        Frontmatter = $splitInit.Frontmatter
        HiddenBlocks = $ctrlInit.HiddenBlocks
        VisibleBody = $ctrlInit.VisibleBody
        BaseBody = $ctrlInit.VisibleBody
        LastSyncedBody = $ctrlInit.VisibleBody
        LastWrittenHash = Get-TextSha256 $rawInit
        HasPendingEdit = $false
        SuppressEditEvents = $false
        SuppressControlEvents = $false
        IsReady = $false
        IsInteractingGeometry = $false
        IsWindowHovered = $false
        IsQuickAddExpanded = $false
        IsCompletedSectionExpanded = $false
        IsConflictDetailExpanded = $false
        IsPreviewMode = $cfg.PreviewMode
        Color = $cfg.Color
        BackgroundOpacity = $cfg.BackgroundOpacity
        TextTone = $cfg.TextTone
        WindowOpacity = $cfg.WindowOpacity
        UseTransparentWindow = $cfg.UseTransparentWindow
        PinMode = $cfg.PinMode
        FontSize = $cfg.FontSize
        LineHeight = $cfg.LineHeight
        CompletedTaskMode = $cfg.CompletedTaskMode
        AutoPreviewOnBlur = $cfg.AutoPreviewOnBlur
        Collapsed = $cfg.Collapsed
        ExpandedHeight = $cfg.ExpandedHeight
        Width = $cfg.Width
        Height = $cfg.Height
        X = $cfg.X
        Y = $cfg.Y
        AppearanceSnapshot = $null
        PendingExternalRaw = $null
        PendingConflictSummary = ""
        Mutex = $mutex
    }

    $xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        ResizeMode="NoResize"
        MinWidth="220"
        MinHeight="160"
        ShowInTaskbar="True">
  <Window.Resources>
    <!-- 5px 精致圆角胶囊细滚动条 -->
    <Style TargetType="ScrollBar">
      <Setter Property="Width" Value="6"/>
      <Setter Property="MinWidth" Value="6"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Opacity" Value="0.45"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="ScrollBar">
            <Grid Background="Transparent" Width="6" Margin="0,2">
              <Track x:Name="PART_Track" IsDirectionReversed="True" Focusable="False">
                <Track.Thumb>
                  <Thumb Focusable="False">
                    <Thumb.Template>
                      <ControlTemplate TargetType="Thumb">
                        <Border x:Name="ThumbBd" Width="4.8" CornerRadius="2.4" Background="#520F172A"/>
                        <ControlTemplate.Triggers>
                          <Trigger Property="IsMouseOver" Value="True">
                            <Setter TargetName="ThumbBd" Property="Background" Value="#880F172A"/>
                          </Trigger>
                        </ControlTemplate.Triggers>
                      </ControlTemplate>
                    </Thumb.Template>
                  </Thumb>
                </Track.Thumb>
              </Track>
            </Grid>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter Property="Opacity" Value="0.95"/>
              </Trigger>
              <Trigger Property="Orientation" Value="Horizontal">
                <Setter Property="Height" Value="6"/>
                <Setter Property="MinHeight" Value="6"/>
                <Setter Property="Width" Value="Auto"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <!-- 顶栏 24x24 线性矢量图标胶囊按钮 -->
    <Style x:Key="IconBtnStyle" TargetType="Button">
      <Setter Property="Width" Value="24"/>
      <Setter Property="Height" Value="24"/>
      <Setter Property="Padding" Value="0"/>
      <Setter Property="Margin" Value="2,0,0,0"/>
      <Setter Property="Background" Value="#14FFFFFF"/>
      <Setter Property="BorderBrush" Value="Transparent"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Focusable" Value="False"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="Bd" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="6">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Bd" Property="Background" Value="#48FFFFFF"/>
                <Setter TargetName="Bd" Property="BorderBrush" Value="#30000000"/>
              </Trigger>
              <Trigger Property="IsPressed" Value="True">
                <Setter TargetName="Bd" Property="Opacity" Value="0.82"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <!-- 弹层与冲突条内的精致胶囊按钮 -->
    <Style x:Key="PillButton" TargetType="Button">
      <Setter Property="FontSize" Value="11"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Padding" Value="8,3"/>
      <Setter Property="Margin" Value="2,0"/>
      <Setter Property="Background" Value="#EAFFFFFF"/>
      <Setter Property="Foreground" Value="#1E293B"/>
      <Setter Property="BorderBrush" Value="#2D0F172A"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="Bd" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="6" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="Bd" Property="Background" Value="#FFFFFFFF"/>
                <Setter TargetName="Bd" Property="BorderBrush" Value="#550F172A"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>

  <Grid x:Name="RootMarginGrid" Margin="3">
    <Border x:Name="CardBorder" CornerRadius="12" BorderThickness="1" BorderBrush="#340F172A" Padding="10,7,9,7">
      <Border.Effect>
        <DropShadowEffect x:Name="CardShadow" BlurRadius="10" ShadowDepth="2" Direction="270" Color="#0F172A" Opacity="0.18"/>
      </Border.Effect>
      <Grid>
        <Border x:Name="InnerHighlightBorder" CornerRadius="11" BorderThickness="1" Margin="-9,-6,-8,-6" IsHitTestVisible="False"/>

        <Grid x:Name="MainLayoutGrid">
          <Grid.RowDefinitions>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="*"/>
          </Grid.RowDefinitions>

          <Grid x:Name="HeaderBar" Grid.Row="0" Background="Transparent" Margin="0,0,0,5">
            <Grid.ColumnDefinitions>
              <ColumnDefinition Width="*" MinWidth="34"/>
              <ColumnDefinition Width="Auto"/>
              <ColumnDefinition Width="Auto"/>
            </Grid.ColumnDefinitions>

            <TextBlock x:Name="TitleText" Grid.Column="0" FontSize="13" FontWeight="SemiBold" VerticalAlignment="Center" TextTrimming="CharacterEllipsis" Margin="1,0,2,0"/>

            <Border x:Name="ProgressPill" Grid.Column="1" Visibility="Collapsed" CornerRadius="8" BorderThickness="1" Padding="5,1" Margin="3,0,3,0" VerticalAlignment="Center">
              <TextBlock x:Name="ProgressText" FontSize="10.5" FontWeight="SemiBold"/>
            </Border>

            <StackPanel Grid.Column="2" Orientation="Horizontal" VerticalAlignment="Center">
              <Button x:Name="BtnAppearance" Style="{StaticResource IconBtnStyle}" ToolTip="外观与排版设置"/>
              <Button x:Name="BtnPin" Style="{StaticResource IconBtnStyle}" ToolTip="切换窗口层级"/>
              <Button x:Name="BtnCollapse" Style="{StaticResource IconBtnStyle}" ToolTip="卷帘折叠为标题栏（双击标题栏）"/>
              <Button x:Name="BtnMode" Style="{StaticResource IconBtnStyle}" ToolTip="切换编辑 / 预览模式（Ctrl+E 切换编辑）"/>
              <Button x:Name="BtnClose" Style="{StaticResource IconBtnStyle}" ToolTip="关闭此便签窗口"/>
            </StackPanel>
          </Grid>

          <Border x:Name="SyncBanner" Grid.Row="1" Visibility="Collapsed" Background="#F6FEF3C7" BorderBrush="#99D97706" BorderThickness="1" CornerRadius="8" Padding="7,5" Margin="0,0,0,5">
            <StackPanel>
              <DockPanel>
                <StackPanel DockPanel.Dock="Right" Orientation="Horizontal">
                  <Button x:Name="BtnSyncDiff" Content="改动摘要" Style="{StaticResource PillButton}" FontSize="10" Padding="5,1"/>
                  <Button x:Name="BtnSyncReload" Content="载入最新" Style="{StaticResource PillButton}" FontSize="10" Padding="5,1"/>
                  <Button x:Name="BtnSyncKeep" Content="保留本地" Style="{StaticResource PillButton}" FontSize="10" Padding="5,1"/>
                </StackPanel>
                <TextBlock Text="同行并发修改冲突" FontSize="11" FontWeight="SemiBold" Foreground="#78350F" VerticalAlignment="Center" TextTrimming="CharacterEllipsis"/>
              </DockPanel>
              <Border x:Name="ConflictDetailPanel" Visibility="Collapsed" Background="#99FFFFFF" CornerRadius="6" Padding="6,4" Margin="0,4,0,0" BorderBrush="#44D97706" BorderThickness="1">
                <TextBlock x:Name="ConflictDetailText" FontSize="10.5" Foreground="#78350F" TextWrapping="Wrap"/>
              </Border>
            </StackPanel>
          </Border>

          <Grid x:Name="BodyContainer" Grid.Row="2">
            <ScrollViewer x:Name="TaskScroll" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled" Background="Transparent" Padding="0,0,2,24">
              <StackPanel x:Name="TaskListPanel" Background="Transparent"/>
            </ScrollViewer>

            <TextBox x:Name="EditBox" Visibility="Collapsed"
                     AcceptsReturn="True" TextWrapping="Wrap" VerticalScrollBarVisibility="Auto"
                     Background="Transparent" BorderThickness="0" FontSize="14" Padding="1,1,3,24"/>

            <Grid x:Name="BottomDockZone" VerticalAlignment="Bottom" Background="#02000000" MinHeight="24" Margin="0,2,0,0">
              <DockPanel x:Name="BottomCompactBar" LastChildFill="False" VerticalAlignment="Bottom">
                <Button x:Name="BtnExpandQuickAdd" DockPanel.Dock="Left" Width="22" Height="22" Padding="0" Cursor="Hand" Focusable="False" Opacity="0.72" ToolTip="快速新增待办（悬停或点击展开）">
                  <Button.Template>
                    <ControlTemplate TargetType="Button">
                      <Border x:Name="PlusBd" Background="#36FFFFFF" BorderBrush="#280F172A" BorderThickness="1" CornerRadius="11">
                        <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
                      </Border>
                      <ControlTemplate.Triggers>
                        <Trigger Property="IsMouseOver" Value="True">
                          <Setter Property="Opacity" Value="1.0"/>
                          <Setter TargetName="PlusBd" Property="Background" Value="#78FFFFFF"/>
                        </Trigger>
                      </ControlTemplate.Triggers>
                    </ControlTemplate>
                  </Button.Template>
                </Button>

                <Border x:Name="StatusPill" DockPanel.Dock="Right" CornerRadius="8" Background="#26FFFFFF" Padding="6,1" Margin="0,0,14,1" VerticalAlignment="Center" IsHitTestVisible="False" Opacity="0.0">
                  <TextBlock x:Name="StatusText" Text="已同步" FontSize="10"/>
                </Border>
              </DockPanel>

              <Border x:Name="QuickAddExpandedBar" Visibility="Collapsed" Background="#D8FFFFFF" BorderBrush="#3A0F172A" BorderThickness="1" CornerRadius="8" Padding="5,3" Margin="0,0,12,0">
                <Grid>
                  <Grid.ColumnDefinitions>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="Auto"/>
                  </Grid.ColumnDefinitions>
                  <Grid Grid.Column="0">
                    <TextBlock x:Name="QuickAddPlaceholder" Text="输入新待办，按回车确认…" FontSize="11.5" Foreground="#7A334155" VerticalAlignment="Center" Margin="4,0,0,0" IsHitTestVisible="False"/>
                    <TextBox x:Name="QuickAddInput" FontSize="12" Padding="3,2" Background="Transparent" BorderThickness="0" Foreground="#0F172A" CaretBrush="#0F172A" VerticalContentAlignment="Center"/>
                  </Grid>
                  <Button x:Name="BtnQuickAddSubmit" Grid.Column="1" Width="22" Height="22" Style="{StaticResource IconBtnStyle}" Background="#E80F172A" ToolTip="添加此待办（回车确认）" Margin="4,0,0,0"/>
                </Grid>
              </Border>
            </Grid>
          </Grid>
        </Grid>

        <Thumb x:Name="ResizeThumb" Width="15" Height="15" HorizontalAlignment="Right" VerticalAlignment="Bottom" Margin="0,0,-5,-4" Cursor="SizeNWSE" Opacity="0.0" ToolTip="拖拽调整便签尺寸">
          <Thumb.Template>
            <ControlTemplate TargetType="Thumb">
              <Border Background="#02FFFFFF" Padding="1">
                <ContentControl x:Name="GripHost" Content="{TemplateBinding Tag}"/>
              </Border>
            </ControlTemplate>
          </Thumb.Template>
        </Thumb>

        <Popup x:Name="AppearancePopup" PlacementTarget="{Binding ElementName=BtnAppearance}" Placement="Bottom" HorizontalOffset="-210" VerticalOffset="6" AllowsTransparency="True" StaysOpen="False" PopupAnimation="Fade">
          <Border Width="274" MaxHeight="400" Margin="8" Background="#F9FFFFFF" BorderBrush="#2E0F172A" BorderThickness="1" CornerRadius="12" Padding="11,10">
            <Border.Effect>
              <DropShadowEffect BlurRadius="14" ShadowDepth="4" Direction="270" Color="#0F172A" Opacity="0.22"/>
            </Border.Effect>
            <ScrollViewer VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled">
              <StackPanel>
                <TextBlock Text="便签配色（24 色预设 + 自定义）" FontSize="11" FontWeight="Bold" Foreground="#1E293B" Margin="0,0,0,5"/>
                <UniformGrid x:Name="SwatchGrid" Columns="8" Margin="0,0,0,6"/>

                <Grid Margin="0,0,0,7">
                  <Grid.ColumnDefinitions>
                    <ColumnDefinition Width="64"/>
                    <ColumnDefinition Width="20"/>
                    <ColumnDefinition Width="*"/>
                  </Grid.ColumnDefinitions>
                  <TextBlock Text="自定义色" FontSize="11" Foreground="#475569" VerticalAlignment="Center"/>
                  <Border x:Name="CustomColorDot" Grid.Column="1" Width="15" Height="15" CornerRadius="7.5" BorderBrush="#380F172A" BorderThickness="1" HorizontalAlignment="Left" VerticalAlignment="Center"/>
                  <TextBox x:Name="TxtCustomHex" Grid.Column="2" FontSize="11.5" FontFamily="Consolas" MaxLength="7" Padding="6,2" Background="#F1F5F9" Foreground="#0F172A" BorderBrush="#CBD5E1" BorderThickness="1" ToolTip="输入十六进制色值（如 #FFF3A3）"/>
                </Grid>

                <Grid Margin="0,2">
                  <Grid.ColumnDefinitions><ColumnDefinition Width="64"/><ColumnDefinition Width="*"/><ColumnDefinition Width="46"/></Grid.ColumnDefinitions>
                  <TextBlock Text="不透明度" FontSize="11" Foreground="#334155" VerticalAlignment="Center"/>
                  <Slider x:Name="SliderBgOpacity" Grid.Column="1" Minimum="0" Maximum="100" TickFrequency="1" IsSnapToTickEnabled="True" VerticalAlignment="Center"/>
                  <TextBlock x:Name="LblBgOpacity" Grid.Column="2" FontSize="10.5" Foreground="#475569" HorizontalAlignment="Right" VerticalAlignment="Center"/>
                </Grid>

                <Grid Margin="0,2">
                  <Grid.ColumnDefinitions><ColumnDefinition Width="64"/><ColumnDefinition Width="*"/><ColumnDefinition Width="58"/></Grid.ColumnDefinitions>
                  <TextBlock Text="文字色调" FontSize="11" Foreground="#334155" VerticalAlignment="Center"/>
                  <Slider x:Name="SliderTextTone" Grid.Column="1" Minimum="-100" Maximum="100" TickFrequency="1" IsSnapToTickEnabled="True" VerticalAlignment="Center"/>
                  <TextBlock x:Name="LblTextTone" Grid.Column="2" FontSize="10.5" Foreground="#475569" HorizontalAlignment="Right" VerticalAlignment="Center"/>
                </Grid>

                <Grid Margin="0,2">
                  <Grid.ColumnDefinitions><ColumnDefinition Width="64"/><ColumnDefinition Width="*"/><ColumnDefinition Width="56"/></Grid.ColumnDefinitions>
                  <TextBlock Text="正文字号" FontSize="11" Foreground="#334155" VerticalAlignment="Center"/>
                  <Slider x:Name="SliderFontSize" Grid.Column="1" Minimum="12" Maximum="20" TickFrequency="1" IsSnapToTickEnabled="True" VerticalAlignment="Center"/>
                  <TextBlock x:Name="LblFontSize" Grid.Column="2" FontSize="10.5" Foreground="#475569" HorizontalAlignment="Right" VerticalAlignment="Center"/>
                </Grid>

                <Grid Margin="0,2,0,6">
                  <Grid.ColumnDefinitions><ColumnDefinition Width="64"/><ColumnDefinition Width="*"/><ColumnDefinition Width="56"/></Grid.ColumnDefinitions>
                  <TextBlock Text="正文行距" FontSize="11" Foreground="#334155" VerticalAlignment="Center"/>
                  <Slider x:Name="SliderLineHeight" Grid.Column="1" Minimum="1.3" Maximum="2.0" TickFrequency="0.05" IsSnapToTickEnabled="True" VerticalAlignment="Center"/>
                  <TextBlock x:Name="LblLineHeight" Grid.Column="2" FontSize="10.5" Foreground="#475569" HorizontalAlignment="Right" VerticalAlignment="Center"/>
                </Grid>

                <TextBlock Text="已完成待办" FontSize="11" FontWeight="SemiBold" Foreground="#334155" Margin="0,2,0,4"/>
                <UniformGrid Columns="3" Margin="0,0,0,6">
                  <Button x:Name="BtnTaskModeKeep" Content="保持原位" Style="{StaticResource PillButton}" FontSize="10.5" Padding="4,3"/>
                  <Button x:Name="BtnTaskModeSink" Content="自动沉底" Style="{StaticResource PillButton}" FontSize="10.5" Padding="4,3"/>
                  <Button x:Name="BtnTaskModeCollapse" Content="折叠收纳" Style="{StaticResource PillButton}" FontSize="10.5" Padding="4,3"/>
                </UniformGrid>

                <TextBlock Text="窗口层级" FontSize="11" FontWeight="SemiBold" Foreground="#334155" Margin="0,2,0,4"/>
                <UniformGrid Columns="3" Margin="0,0,0,7">
                  <Button x:Name="BtnLayerFloating" Content="浮窗" Style="{StaticResource PillButton}" FontSize="10.5" Padding="4,3"/>
                  <Button x:Name="BtnLayerTop" Content="始终置顶" Style="{StaticResource PillButton}" FontSize="10.5" Padding="4,3"/>
                  <Button x:Name="BtnLayerDesktop" Content="贴桌面" Style="{StaticResource PillButton}" FontSize="10.5" Padding="4,3"/>
                </UniformGrid>

                <CheckBox x:Name="ChkAutoPreviewBlur" Content="失焦时自动保存并返回待办预览" FontSize="11" Foreground="#1E293B" Margin="1,1,0,8" VerticalContentAlignment="Center"/>

                <UniformGrid Columns="2" Margin="0,2,0,0">
                  <Button x:Name="BtnAppearanceUndo" Style="{StaticResource PillButton}" Padding="6,4" ToolTip="还原为本次打开面板前的样式"/>
                  <Button x:Name="BtnAppearanceReset" Style="{StaticResource PillButton}" Padding="6,4" ToolTip="恢复默认柠檬黄便签外观与字号行距"/>
                </UniformGrid>
              </StackPanel>
            </ScrollViewer>
          </Border>
        </Popup>
      </Grid>
    </Border>
  </Grid>
</Window>
"@

    $reader = New-Object System.Xml.XmlNodeReader ([xml]$xaml)
    $win = [System.Windows.Markup.XamlReader]::Load($reader)
    $win.Title = "桌面便签 · " + [System.IO.Path]::GetFileNameWithoutExtension($FilePath)
    if ($null -ne $script:AppIconAsset -and $null -ne $script:AppIconAsset.WpfIcon) {
        $win.Icon = $script:AppIconAsset.WpfIcon
    }

    $win.Width = $cfg.Width
    if ($cfg.Collapsed) {
        $win.MinHeight = $script:MIN_COLLAPSED_WINDOW_HEIGHT
        $win.Height = $script:COLLAPSED_WINDOW_HEIGHT
    } else {
        $win.MinHeight = $script:MIN_WINDOW_HEIGHT
        $win.Height = $cfg.Height
    }

    if ($null -ne $cfg.X -and $null -ne $cfg.Y) {
        $safePos = Resolve-VisibleWindowPosition `
            -X $cfg.X -Y $cfg.Y -Width $cfg.Width -Height $win.Height `
            -VirtualLeft ([System.Windows.SystemParameters]::VirtualScreenLeft) `
            -VirtualTop ([System.Windows.SystemParameters]::VirtualScreenTop) `
            -VirtualWidth ([System.Windows.SystemParameters]::VirtualScreenWidth) `
            -VirtualHeight ([System.Windows.SystemParameters]::VirtualScreenHeight) `
            -PrimaryWidth ([System.Windows.SystemParameters]::WorkArea.Width) `
            -PrimaryHeight ([System.Windows.SystemParameters]::WorkArea.Height)
        $win.WindowStartupLocation = [System.Windows.WindowStartupLocation]::Manual
        $win.Left = $safePos.X
        $win.Top = $safePos.Y
    }

    $c = @{
        Win = $win
        State = $state
        FileMonitor = (New-Object StickyFileMonitor($FilePath))
        SwatchButtons = (New-Object System.Collections.Generic.List[System.Windows.Controls.Button])
        CardBorder = $win.FindName("CardBorder")
        CardShadow = $win.FindName("CardShadow")
        InnerHighlightBorder = $win.FindName("InnerHighlightBorder")
        HeaderBar = $win.FindName("HeaderBar")
        TitleText = $win.FindName("TitleText")
        ProgressPill = $win.FindName("ProgressPill")
        ProgressText = $win.FindName("ProgressText")
        BtnAppearance = $win.FindName("BtnAppearance")
        BtnPin = $win.FindName("BtnPin")
        BtnCollapse = $win.FindName("BtnCollapse")
        BtnMode = $win.FindName("BtnMode")
        BtnClose = $win.FindName("BtnClose")
        SyncBanner = $win.FindName("SyncBanner")
        BtnSyncDiff = $win.FindName("BtnSyncDiff")
        BtnSyncReload = $win.FindName("BtnSyncReload")
        BtnSyncKeep = $win.FindName("BtnSyncKeep")
        ConflictDetailPanel = $win.FindName("ConflictDetailPanel")
        ConflictDetailText = $win.FindName("ConflictDetailText")
        BodyContainer = $win.FindName("BodyContainer")
        TaskScroll = $win.FindName("TaskScroll")
        TaskListPanel = $win.FindName("TaskListPanel")
        EditBox = $win.FindName("EditBox")
        BottomDockZone = $win.FindName("BottomDockZone")
        BottomCompactBar = $win.FindName("BottomCompactBar")
        BtnExpandQuickAdd = $win.FindName("BtnExpandQuickAdd")
        StatusPill = $win.FindName("StatusPill")
        StatusText = $win.FindName("StatusText")
        QuickAddExpandedBar = $win.FindName("QuickAddExpandedBar")
        QuickAddPlaceholder = $win.FindName("QuickAddPlaceholder")
        QuickAddInput = $win.FindName("QuickAddInput")
        BtnQuickAddSubmit = $win.FindName("BtnQuickAddSubmit")
        ResizeThumb = $win.FindName("ResizeThumb")
        AppearancePopup = $win.FindName("AppearancePopup")
        SwatchGrid = $win.FindName("SwatchGrid")
        CustomColorDot = $win.FindName("CustomColorDot")
        TxtCustomHex = $win.FindName("TxtCustomHex")
        SliderBgOpacity = $win.FindName("SliderBgOpacity")
        LblBgOpacity = $win.FindName("LblBgOpacity")
        SliderTextTone = $win.FindName("SliderTextTone")
        LblTextTone = $win.FindName("LblTextTone")
        SliderFontSize = $win.FindName("SliderFontSize")
        LblFontSize = $win.FindName("LblFontSize")
        SliderLineHeight = $win.FindName("SliderLineHeight")
        LblLineHeight = $win.FindName("LblLineHeight")
        BtnTaskModeKeep = $win.FindName("BtnTaskModeKeep")
        BtnTaskModeSink = $win.FindName("BtnTaskModeSink")
        BtnTaskModeCollapse = $win.FindName("BtnTaskModeCollapse")
        BtnLayerFloating = $win.FindName("BtnLayerFloating")
        BtnLayerTop = $win.FindName("BtnLayerTop")
        BtnLayerDesktop = $win.FindName("BtnLayerDesktop")
        ChkAutoPreviewBlur = $win.FindName("ChkAutoPreviewBlur")
        BtnAppearanceUndo = $win.FindName("BtnAppearanceUndo")
        BtnAppearanceReset = $win.FindName("BtnAppearanceReset")
        StatusFadeTimer = (New-Object System.Windows.Threading.DispatcherTimer)
        SaveTimer = (New-Object System.Windows.Threading.DispatcherTimer)
        AppearanceSaveTimer = (New-Object System.Windows.Threading.DispatcherTimer)
        BoundsTimer = (New-Object System.Windows.Threading.DispatcherTimer)
        QuickAddCollapseTimer = (New-Object System.Windows.Threading.DispatcherTimer)
        SyncDebounce = (New-Object System.Windows.Threading.DispatcherTimer)
        MonitorPollTimer = (New-Object System.Windows.Threading.DispatcherTimer)
        Record = $null
    }
    $win.Tag = $c

    $makeIconLabelPanel = {
        param([string]$IconKey, [string]$LabelText)
        $sp = New-Object System.Windows.Controls.StackPanel
        $sp.Orientation = "Horizontal"
        $brush = New-ArgbBrush @(230, 30, 41, 59)
        $ic = New-VectorIconCanvas -IconKey $IconKey -StrokeBrush $brush -Size 13.0 -StrokeThickness 1.6
        $ic.Margin = New-Object System.Windows.Thickness(0, 0, 4, 0)
        $tb = New-Object System.Windows.Controls.TextBlock
        $tb.Text = $LabelText
        $tb.FontSize = 11
        $tb.VerticalAlignment = "Center"
        [void]$sp.Children.Add($ic)
        [void]$sp.Children.Add($tb)
        return $sp
    }
    $c.BtnAppearanceUndo.Content = & $makeIconLabelPanel "undo" "撤销修改"
    $c.BtnAppearanceReset.Content = & $makeIconLabelPanel "reset" "恢复默认"
    $c.BtnQuickAddSubmit.Content = New-VectorIconCanvas -IconKey "add" -StrokeBrush ([System.Windows.Media.Brushes]::White) -Size 13.0 -StrokeThickness 1.7

    $c.StatusFadeTimer.Interval = [TimeSpan]::FromMilliseconds(2200)
    $c.StatusFadeTimer.Add_Tick((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.StatusFadeTimer.Stop()
        if (-not $c.State.HasPendingEdit) {
            $c.StatusPill.Opacity = 0.0
        }
    }))

    $c.ShowTransientStatus = {
        param($c, [string]$Message, [bool]$KeepVisible = $false)
        $c.StatusText.Text = $Message
        $c.StatusPill.Opacity = 0.86
        $c.StatusFadeTimer.Stop()
        if (-not $KeepVisible) {
            $c.StatusFadeTimer.Start()
        }
    }

    $c.SetEditBoxTextSilent = {
        param($c, [string]$NewText)
        $c.State.SuppressEditEvents = $true
        try {
            $caretBackup = $c.EditBox.CaretIndex
            $c.EditBox.Text = $NewText
            if ($caretBackup -ge 0 -and $caretBackup -le $NewText.Length) {
                $c.EditBox.CaretIndex = $caretBackup
            }
        } finally {
            $c.State.SuppressEditEvents = $false
        }
    }

    $c.UpdateProgressBadge = {
        param($c, [string]$BodyForCount)
        $sum = Get-MarkdownTaskSummary $BodyForCount
        if ($sum.Total -gt 0) {
            $c.ProgressText.Text = "$($sum.Completed)/$($sum.Total)"
            $c.ProgressPill.ToolTip = "待办完成进度：$($sum.Completed) / $($sum.Total)"
            $c.ProgressPill.Visibility = "Visible"
        } else {
            $c.ProgressPill.Visibility = "Collapsed"
        }
    }

    $c.TitleText.Text = [System.IO.Path]::GetFileNameWithoutExtension($FilePath)
    $c.TitleText.ToolTip = $c.TitleText.Text
    & $c.SetEditBoxTextSilent $c $c.State.VisibleBody

    $c.BuildAppearancePatch = {
        param($c)
        $st = $c.State
        return @{
            color = $st.Color
            backgroundOpacity = $st.BackgroundOpacity
            textTone = $st.TextTone
            pinMode = $st.PinMode
            fontSize = $st.FontSize
            lineHeight = $st.LineHeight
            completedTaskMode = $st.CompletedTaskMode
            autoPreviewOnBlur = $st.AutoPreviewOnBlur
        }
    }

    $c.BuildSidecarEntry = {
        param($c)
        $st = $c.State
        $st.Width = [Math]::Max($script:MIN_WINDOW_WIDTH, [int][Math]::Round($st.Width))
        $st.ExpandedHeight = [Math]::Max($script:MIN_WINDOW_HEIGHT, [int][Math]::Round($st.ExpandedHeight))
        $st.Height = if ($st.Collapsed) { $script:COLLAPSED_WINDOW_HEIGHT } else { $st.ExpandedHeight }
        if ($st.IsReady) {
            if (($null -eq $st.X) -and (-not [double]::IsNaN($c.Win.Left)) -and (-not [double]::IsInfinity($c.Win.Left))) {
                $st.X = [int][Math]::Round($c.Win.Left)
            }
            if (($null -eq $st.Y) -and (-not [double]::IsNaN($c.Win.Top)) -and (-not [double]::IsInfinity($c.Win.Top))) {
                $st.Y = [int][Math]::Round($c.Win.Top)
            }
        }

        $entry = [ordered]@{
            sticky = $true
            color = $st.Color
            backgroundOpacity = [int]$st.BackgroundOpacity
            textTone = [int]$st.TextTone
            windowOpacity = [int]$st.WindowOpacity
            useTransparentWindow = [bool]$st.UseTransparentWindow
            pinMode = [string]$st.PinMode
            previewMode = [bool]$st.IsPreviewMode
            fontSize = [int]$st.FontSize
            lineHeight = [double]$st.LineHeight
            completedTaskMode = [string]$st.CompletedTaskMode
            autoPreviewOnBlur = [bool]$st.AutoPreviewOnBlur
            collapsed = [bool]$st.Collapsed
            expandedHeight = [int]$st.ExpandedHeight
            width = [int]$st.Width
            height = [int]$st.Height
        }
        if ($null -ne $st.X) { $entry["x"] = [int]$st.X }
        if ($null -ne $st.Y) { $entry["y"] = [int]$st.Y }
        return $entry
    }

    $c.BuildCurrentBoundsPatch = {
        param($c)
        # 仅持久化权威逻辑宽高，绝不将跨屏或高分屏拖动产生的被动窗口尺寸误差写回状态库
        $wInt = [Math]::Max($script:MIN_WINDOW_WIDTH, [int][Math]::Round($c.State.Width))
        $c.State.Width = $wInt
        $c.State.ExpandedHeight = [Math]::Max($script:MIN_WINDOW_HEIGHT, [int][Math]::Round($c.State.ExpandedHeight))
        $hInt = if ($c.State.Collapsed) { $script:COLLAPSED_WINDOW_HEIGHT } else { $c.State.ExpandedHeight }
        $c.State.Height = $hInt
        $boundsPatch = @{
            width = $wInt
            height = $hInt
            collapsed = [bool]$c.State.Collapsed
            expandedHeight = $c.State.ExpandedHeight
        }
        if ((-not [double]::IsNaN($c.Win.Left)) -and (-not [double]::IsInfinity($c.Win.Left))) {
            $boundsPatch["x"] = [int][Math]::Round($c.Win.Left)
        }
        if ((-not [double]::IsNaN($c.Win.Top)) -and (-not [double]::IsInfinity($c.Win.Top))) {
            $boundsPatch["y"] = [int][Math]::Round($c.Win.Top)
        }
        return $boundsPatch
    }

    $c.SaveSidecarStateOnly = {
        param($c, [hashtable]$ExtraPatch = $null, [string]$CustomStatus = "")
        $st = $c.State
        try {
            if ($null -ne $ExtraPatch -and $ExtraPatch.Count -gt 0) {
                if ($ExtraPatch.ContainsKey("x") -and $null -ne $ExtraPatch["x"]) { $st.X = [int]$ExtraPatch["x"] }
                if ($ExtraPatch.ContainsKey("y") -and $null -ne $ExtraPatch["y"]) { $st.Y = [int]$ExtraPatch["y"] }
                if ($ExtraPatch.ContainsKey("width") -and $null -ne $ExtraPatch["width"]) { $st.Width = [int]$ExtraPatch["width"] }
                if ($ExtraPatch.ContainsKey("height") -and $null -ne $ExtraPatch["height"]) { $st.Height = [int]$ExtraPatch["height"] }
                if ($ExtraPatch.ContainsKey("collapsed")) { $st.Collapsed = [bool]$ExtraPatch["collapsed"] }
                if ($ExtraPatch.ContainsKey("expandedHeight") -and $null -ne $ExtraPatch["expandedHeight"]) { $st.ExpandedHeight = [int]$ExtraPatch["expandedHeight"] }
                if ($ExtraPatch.ContainsKey("pinMode") -and $null -ne $ExtraPatch["pinMode"]) { $st.PinMode = [string]$ExtraPatch["pinMode"] }
                if ($ExtraPatch.ContainsKey("previewMode")) { $st.IsPreviewMode = [bool]$ExtraPatch["previewMode"] }
            }

            $sidecarPatch = & $c.BuildSidecarEntry $c
            [void](Upsert-StickyNoteSidecarState -StateFilePath $st.StateFilePath -NoteKey $st.NoteKey -EntryPatch $sidecarPatch)
            $st.LastSidecarTicks = Get-FileWriteTicksSafe $st.StateFilePath
            $st.NeedsSidecarInit = $false
            if ($CustomStatus) {
                & $c.ShowTransientStatus $c $CustomStatus $false
            }
        } catch {
            & $c.ShowTransientStatus $c "保存失败" $true
        }
    }

    $c.SaveMetadataChange = {
        param($c, [hashtable]$ExtraPatch = $null, [string]$CustomStatus = "外观已保存")
        $st = $c.State
        try {
            & $c.SaveSidecarStateOnly $c $ExtraPatch ""
            $st.NoteMetadataMode = Get-VaultNoteMetadataMode -DataFilePath $st.DataFilePath

            # sidecar 模式下若当前 .md 文件无需净化便签 Frontmatter，则绝不触碰 .md 文件或重置外部监控器
            if ($st.NoteMetadataMode -eq "sidecar" -and (-not $st.NeedsFrontmatterCleanup)) {
                if ($CustomStatus) {
                    & $c.ShowTransientStatus $c $CustomStatus $false
                }
                return
            }

            $diskRaw = [System.IO.File]::ReadAllText($st.FilePath, [System.Text.Encoding]::UTF8)
            $diskHadUnseenExternalChange = ((Get-TextSha256 $diskRaw) -ne $st.LastWrittenHash)
            $diskSplit = Split-StickyMarkdown $diskRaw
            $fmText = Format-FrontmatterForMetadataMode `
                -ExistingFrontmatter $diskSplit.Frontmatter `
                -Mode $st.NoteMetadataMode `
                -ColorHex $st.Color `
                -PinMode $st.PinMode `
                -LineEnding $diskSplit.LineEnding

            # 仅更新 Frontmatter，始终保留磁盘真实正文，绝不拿内存旧正文覆盖外部修改
            $fullText = $diskSplit.Bom + $fmText + $diskSplit.Body
            if ($fullText -cne $diskRaw) {
                $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
                [System.IO.File]::WriteAllText($st.FilePath, $fullText, $utf8NoBom)
                if (-not $diskHadUnseenExternalChange) {
                    $st.LastWrittenHash = Get-TextSha256 $fullText
                    $c.FileMonitor.AcknowledgeCurrentState()
                } else {
                    # 磁盘正文已有外部新改动：绝不吞掉外部事件，立即安排热同步合并
                    $c.SyncDebounce.Stop()
                    $c.SyncDebounce.Start()
                }
            }

            $st.NeedsFrontmatterCleanup = $false
            $st.Frontmatter = $fmText
            if ($CustomStatus) {
                & $c.ShowTransientStatus $c $CustomStatus $false
            }
        } catch {
            & $c.ShowTransientStatus $c "保存失败" $true
        }
    }

    $c.SaveDiskBody = {
        param($c, [string]$NewVisibleBody, [hashtable]$ExtraFrontmatter = $null, [string]$CustomStatus = "已保存")
        $st = $c.State
        try {
            & $c.SaveSidecarStateOnly $c $ExtraFrontmatter ""
            $st.NoteMetadataMode = Get-VaultNoteMetadataMode -DataFilePath $st.DataFilePath

            $diskRaw = [System.IO.File]::ReadAllText($st.FilePath, [System.Text.Encoding]::UTF8)
            $diskSplit = Split-StickyMarkdown $diskRaw
            $fmText = Format-FrontmatterForMetadataMode `
                -ExistingFrontmatter $diskSplit.Frontmatter `
                -Mode $st.NoteMetadataMode `
                -ColorHex $st.Color `
                -PinMode $st.PinMode `
                -LineEnding $diskSplit.LineEnding

            $normalizedBody = if ($diskSplit.LineEnding -eq "`r`n") {
                (Normalize-LineEndings $NewVisibleBody).Replace("`n", "`r`n")
            } else {
                Normalize-LineEndings $NewVisibleBody
            }
            $fullBody = Join-StickyControls $normalizedBody $st.HiddenBlocks $diskSplit.LineEnding
            $fullText = $diskSplit.Bom + $fmText + $fullBody

            if ($fullText -cne $diskRaw) {
                $st.LastWrittenHash = Get-TextSha256 $fullText
                $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
                [System.IO.File]::WriteAllText($st.FilePath, $fullText, $utf8NoBom)
                $c.FileMonitor.AcknowledgeCurrentState()
            } else {
                $st.LastWrittenHash = Get-TextSha256 $diskRaw
            }

            $st.NeedsFrontmatterCleanup = $false
            $st.NeedsSidecarInit = $false
            $st.LineEnding = $diskSplit.LineEnding
            $st.Frontmatter = $fmText
            $st.VisibleBody = $normalizedBody
            $st.BaseBody = $normalizedBody
            $st.LastSyncedBody = $normalizedBody
            $st.HasPendingEdit = $false
            & $c.UpdateProgressBadge $c $normalizedBody
            if ($CustomStatus) {
                & $c.ShowTransientStatus $c $CustomStatus $false
            }
        } catch {
            & $c.ShowTransientStatus $c "保存失败" $true
        }
    }

    $c.SyncAppearanceControls = {
        param($c)
        $st = $c.State
        $st.SuppressControlEvents = $true
        try {
            $c.SliderBgOpacity.Value = $st.BackgroundOpacity
            $c.LblBgOpacity.Text = "$($st.BackgroundOpacity)%"
            $c.SliderTextTone.Value = $st.TextTone
            $c.LblTextTone.Text = Format-TextToneLabel $st.TextTone
            $c.SliderFontSize.Value = $st.FontSize
            $c.LblFontSize.Text = "$($st.FontSize) 像素"
            $c.SliderLineHeight.Value = $st.LineHeight
            $c.LblLineHeight.Text = "$($st.LineHeight.ToString('0.##', [System.Globalization.CultureInfo]::InvariantCulture)) 倍"
            $c.ChkAutoPreviewBlur.IsChecked = $st.AutoPreviewOnBlur
            $c.TxtCustomHex.Text = $st.Color
            $c.CustomColorDot.Background = New-Object System.Windows.Media.SolidColorBrush((Convert-HexToWpfColor $st.Color 100))

            foreach ($swBtn in $c.SwatchButtons) {
                $isActive = ([string]$swBtn.Tag -eq $st.Color)
                $bd = [System.Windows.Controls.Border]$swBtn.Content
                $bd.BorderThickness = if ($isActive) { New-Object System.Windows.Thickness(2) } else { New-Object System.Windows.Thickness(1) }
                $bd.BorderBrush = if ($isActive) { New-ArgbBrush @(255, 15, 23, 42) } else { New-ArgbBrush @(68, 15, 23, 42) }
            }

            $setSegStyle = {
                param([System.Windows.Controls.Button]$Btn, [bool]$Active)
                if ($Active) {
                    $Btn.Background = New-ArgbBrush @(255, 30, 41, 59)
                    $Btn.Foreground = [System.Windows.Media.Brushes]::White
                    $Btn.BorderBrush = New-ArgbBrush @(255, 15, 23, 42)
                } else {
                    $Btn.Background = New-ArgbBrush @(235, 248, 250, 252)
                    $Btn.Foreground = New-ArgbBrush @(255, 51, 65, 85)
                    $Btn.BorderBrush = New-ArgbBrush @(55, 15, 23, 42)
                }
            }

            & $setSegStyle $c.BtnTaskModeKeep ($st.CompletedTaskMode -eq "keep")
            & $setSegStyle $c.BtnTaskModeSink ($st.CompletedTaskMode -eq "sink")
            & $setSegStyle $c.BtnTaskModeCollapse ($st.CompletedTaskMode -eq "collapse")

            & $setSegStyle $c.BtnLayerFloating ($st.PinMode -eq "floating")
            & $setSegStyle $c.BtnLayerTop ($st.PinMode -eq "top")
            & $setSegStyle $c.BtnLayerDesktop ($st.PinMode -eq "desktop")
        } finally {
            $st.SuppressControlEvents = $false
        }
    }

    $c.ApplyToolbarIcons = {
        param($c)
        $st = $c.State
        $fgBrush = New-Object System.Windows.Media.SolidColorBrush((Convert-TextToneToWpfColor $st.TextTone))

        $c.BtnAppearance.Content = New-VectorIconCanvas -IconKey "appearance" -StrokeBrush $fgBrush
        $c.BtnClose.Content = New-VectorIconCanvas -IconKey "close" -StrokeBrush $fgBrush

        if ($st.Collapsed) {
            $c.BtnCollapse.Content = New-VectorIconCanvas -IconKey "expand" -StrokeBrush $fgBrush
            $c.BtnCollapse.ToolTip = "展开便签正文（双击标题栏）"
        } else {
            $c.BtnCollapse.Content = New-VectorIconCanvas -IconKey "collapse" -StrokeBrush $fgBrush
            $c.BtnCollapse.ToolTip = "卷帘折叠为标题栏（双击标题栏）"
        }

        if ($st.IsPreviewMode) {
            $c.BtnMode.Content = New-VectorIconCanvas -IconKey "edit" -StrokeBrush $fgBrush
            $c.BtnMode.ToolTip = "切换到编辑模式（Ctrl+E 切换编辑 / 单击正文）"
        } else {
            $c.BtnMode.Content = New-VectorIconCanvas -IconKey "preview" -StrokeBrush $fgBrush
            $c.BtnMode.ToolTip = "完成编辑并返回预览（Esc 返回预览 / Ctrl+E 切换）"
        }

        $c.BtnExpandQuickAdd.Content = New-VectorIconCanvas -IconKey "add" -StrokeBrush $fgBrush -Size 12.0 -StrokeThickness 1.7
        $c.ResizeThumb.Tag = New-VectorIconCanvas -IconKey "resizeGrip" -StrokeBrush $fgBrush -Size 12.5 -StrokeThickness 1.4

        $c.BtnPin.ToolTip = Get-PinModeTooltip $st.PinMode
        switch ($st.PinMode) {
            "top" {
                $amberStroke = New-ArgbBrush @(255, 180, 83, 9)
                $amberFill   = New-ArgbBrush @(220, 245, 158, 11)
                $c.BtnPin.Background = New-ArgbBrush @(242, 254, 243, 199)
                $c.BtnPin.BorderBrush = New-ArgbBrush @(215, 217, 119, 6)
                $c.BtnPin.Content = New-VectorIconCanvas -IconKey "pinTop" -StrokeBrush $amberStroke -FillBrush $amberFill
            }
            "desktop" {
                $cyanStroke = New-ArgbBrush @(255, 3, 105, 161)
                $cyanFill   = New-ArgbBrush @(185, 56, 189, 248)
                $c.BtnPin.Background = New-ArgbBrush @(242, 224, 242, 254)
                $c.BtnPin.BorderBrush = New-ArgbBrush @(215, 2, 132, 199)
                $c.BtnPin.Content = New-VectorIconCanvas -IconKey "pinDesktop" -StrokeBrush $cyanStroke -FillBrush $cyanFill
            }
            default {
                $c.BtnPin.Background = New-ArgbBrush @(20, 255, 255, 255)
                $c.BtnPin.BorderBrush = [System.Windows.Media.Brushes]::Transparent
                $c.BtnPin.Content = New-VectorIconCanvas -IconKey "pinFloating" -StrokeBrush $fgBrush
            }
        }
    }

    $c.ApplyVisuals = {
        param($c)
        $st = $c.State
        $bgColor = Convert-HexToWpfColor $st.Color $st.BackgroundOpacity
        $fgColor = Convert-TextToneToWpfColor $st.TextTone
        $fgBrush = New-Object System.Windows.Media.SolidColorBrush($fgColor)

        $c.CardBorder.Background = New-Object System.Windows.Media.SolidColorBrush($bgColor)
        $spec = Get-CardBorderVisualSpec -BackgroundOpacity $st.BackgroundOpacity -IsHovered $st.IsWindowHovered -TextTone $st.TextTone
        $c.CardBorder.BorderBrush = New-ArgbBrush $spec.OuterArgb
        $c.CardShadow.Opacity = $spec.ShadowOpacity

        $innerGrad = New-Object System.Windows.Media.LinearGradientBrush(
            [System.Windows.Media.Color]::FromArgb([byte]$spec.InnerTopArgb[0], [byte]$spec.InnerTopArgb[1], [byte]$spec.InnerTopArgb[2], [byte]$spec.InnerTopArgb[3]),
            [System.Windows.Media.Color]::FromArgb([byte]$spec.InnerBottomArgb[0], [byte]$spec.InnerBottomArgb[1], [byte]$spec.InnerBottomArgb[2], [byte]$spec.InnerBottomArgb[3]),
            90.0
        )
        $c.InnerHighlightBorder.BorderBrush = $innerGrad

        $c.TitleText.Foreground = $fgBrush
        $c.ProgressText.Foreground = $fgBrush
        $c.ProgressPill.BorderBrush = New-Object System.Windows.Media.SolidColorBrush(
            [System.Windows.Media.Color]::FromArgb(95, $fgColor.R, $fgColor.G, $fgColor.B)
        )
        $c.ProgressPill.Background = if ($st.TextTone -lt 0) {
            New-ArgbBrush @(42, 0, 0, 0)
        } else {
            New-ArgbBrush @(68, 255, 255, 255)
        }

        $c.EditBox.Foreground = $fgBrush
        $c.EditBox.CaretBrush = $fgBrush
        $c.EditBox.FontSize = [double]$st.FontSize
        $pxLineHeight = [Math]::Round($st.FontSize * $st.LineHeight, 1)
        [System.Windows.Controls.TextBlock]::SetLineStackingStrategy($c.EditBox, [System.Windows.LineStackingStrategy]::BlockLineHeight)
        [System.Windows.Controls.TextBlock]::SetLineHeight($c.EditBox, $pxLineHeight)

        $c.StatusText.Foreground = $fgBrush
        $c.StatusPill.Background = if ($st.TextTone -lt 0) {
            New-ArgbBrush @(75, 0, 0, 0)
        } else {
            New-ArgbBrush @(110, 255, 255, 255)
        }

        if (-not $st.Collapsed) {
            $c.ResizeThumb.Opacity = if ($st.IsWindowHovered) { 0.72 } else { 0.0 }
        }

        & $c.ApplyToolbarIcons $c
        & $c.SyncAppearanceControls $c
    }

    $c.ApplyWindowLayer = {
        param($c)
        $st = $c.State
        $helper = New-Object System.Windows.Interop.WindowInteropHelper($c.Win)
        $hwnd = $helper.Handle
        if ($hwnd -ne [IntPtr]::Zero) {
            $c.Win.Topmost = ($st.PinMode -eq "top")
            $c.Win.ShowInTaskbar = ($st.PinMode -ne "desktop")
            [void][StickyDesktopNative]::ApplyPinMode($hwnd, $st.PinMode, ($st.PinMode -eq "desktop"))
        }
        & $c.ApplyToolbarIcons $c
        & $c.SyncAppearanceControls $c
    }

    $c.SyncQuickAddBarState = {
        param($c)
        $st = $c.State
        if ((-not $st.IsPreviewMode) -or $st.Collapsed) {
            $c.BottomDockZone.Visibility = "Visible"
            $c.QuickAddExpandedBar.Visibility = "Collapsed"
            $c.BtnExpandQuickAdd.Visibility = if ($st.IsPreviewMode) { "Visible" } else { "Hidden" }
            return
        }
        $c.BtnExpandQuickAdd.Visibility = "Visible"
        if ($st.IsQuickAddExpanded) {
            $c.QuickAddExpandedBar.Visibility = "Visible"
            $c.BottomCompactBar.Visibility = "Collapsed"
        } else {
            $c.QuickAddExpandedBar.Visibility = "Collapsed"
            $c.BottomCompactBar.Visibility = "Visible"
        }
    }

    $c.EnterEditModeAndFocus = {
        param($c, [int]$ApproximateLineIndex = -1)
        $st = $c.State
        if ($st.Collapsed -or (-not $st.IsPreviewMode)) { return }
        $st.IsPreviewMode = $false
        $st.IsQuickAddExpanded = $false
        & $c.SyncModeVisibility $c
        [void]$c.EditBox.Focus()
        if ($ApproximateLineIndex -ge 0) {
            $txt = $c.EditBox.Text
            $curLine = 0
            $pos = 0
            while ($curLine -lt $ApproximateLineIndex -and $pos -lt $txt.Length) {
                $nl = $txt.IndexOf("`n", $pos)
                if ($nl -eq -1) { $pos = $txt.Length; break }
                $pos = $nl + 1
                $curLine++
            }
            $lineEnd = $txt.IndexOf("`n", $pos)
            if ($lineEnd -eq -1) { $lineEnd = $txt.Length }
            if ($lineEnd -gt $pos -and $txt[$lineEnd - 1] -eq "`r") { $lineEnd-- }
            $c.EditBox.CaretIndex = $lineEnd
        } else {
            $c.EditBox.CaretIndex = $c.EditBox.Text.Length
        }
    }

    $c.BuildTaskRowElement = {
        param(
            $c,
            [int]$TaskIdx,
            [int]$LineIdx,
            [bool]$IsChecked,
            [int]$IndentPx,
            [string]$LabelText,
            [System.Windows.Media.Brush]$FgBrush,
            [double]$FontSizeVal,
            [double]$LineHeightRatio
        )
        $pxLh = [Math]::Round($FontSizeVal * $LineHeightRatio, 1)
        $vPad = [Math]::Max(1.5, [Math]::Round(($pxLh - $FontSizeVal) * 0.32, 1))

        $rowGrid = New-Object System.Windows.Controls.Grid
        $rowGrid.Margin = New-Object System.Windows.Thickness($IndentPx, $vPad, 2, $vPad)
        $rowGrid.Background = [System.Windows.Media.Brushes]::Transparent
        $col0 = New-Object System.Windows.Controls.ColumnDefinition
        $col0.Width = [System.Windows.GridLength]::Auto
        $col1 = New-Object System.Windows.Controls.ColumnDefinition
        $col1.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star)
        [void]$rowGrid.ColumnDefinitions.Add($col0)
        [void]$rowGrid.ColumnDefinitions.Add($col1)

        $cb = New-Object System.Windows.Controls.CheckBox
        $cb.IsChecked = $IsChecked
        $cb.VerticalAlignment = "Top"
        $cb.Margin = New-Object System.Windows.Thickness(0, [Math]::Max(1.0, ($pxLh - 15.0) * 0.45), 6, 0)
        $cb.Cursor = [System.Windows.Input.Cursors]::Hand
        $cb.Tag = $TaskIdx

        $onToggle = Bind-CtxHandler $c {
            param($c, $sender, $e)
            $idx = [int]$sender.Tag
            $checkedVal = [bool]$sender.IsChecked
            $res = Toggle-MarkdownTaskByIndex $c.State.VisibleBody $idx $checkedVal
            if ($res.Changed) {
                $nextBody = $res.Body
                if ($checkedVal -and $c.State.CompletedTaskMode -eq "sink") {
                    $sunkRes = Invoke-SinkCompletedTasks $nextBody
                    $nextBody = $sunkRes.Body
                }
                & $c.SaveDiskBody $c $nextBody $null "已保存"
                & $c.SetEditBoxTextSilent $c $c.State.VisibleBody
                & $c.RenderTaskView $c
            }
        }
        $cb.Add_Checked($onToggle)
        $cb.Add_Unchecked($onToggle)

        $tb = New-Object System.Windows.Controls.TextBlock
        $tb.Text = if ($LabelText) { $LabelText } else { "(空白待办)" }
        $tb.TextWrapping = "Wrap"
        $tb.FontSize = $FontSizeVal
        $tb.LineStackingStrategy = [System.Windows.LineStackingStrategy]::BlockLineHeight
        $tb.LineHeight = $pxLh
        $tb.Foreground = $FgBrush
        $tb.Cursor = [System.Windows.Input.Cursors]::IBeam
        $tb.Tag = $LineIdx
        if ($IsChecked) {
            $tb.TextDecorations = [System.Windows.TextDecorations]::Strikethrough
            $tb.Opacity = 0.52
        }

        $tb.Add_MouseLeftButtonUp((Bind-CtxHandler $c {
            param($c, $s, $e)
            $e.Handled = $true
            & $c.EnterEditModeAndFocus $c ([int]$s.Tag)
        }))

        [System.Windows.Controls.Grid]::SetColumn($cb, 0)
        [System.Windows.Controls.Grid]::SetColumn($tb, 1)
        [void]$rowGrid.Children.Add($cb)
        [void]$rowGrid.Children.Add($tb)
        return $rowGrid
    }

    $c.RenderTaskView = {
        param($c)
        $st = $c.State
        $c.TaskListPanel.Children.Clear()
        $fgBrush = New-Object System.Windows.Media.SolidColorBrush((Convert-TextToneToWpfColor $st.TextTone))
        $fsVal = [double]$st.FontSize
        $lhVal = [double]$st.LineHeight
        $pxLh = [Math]::Round($fsVal * $lhVal, 1)
        $paraPad = [Math]::Max(1.5, [Math]::Round(($pxLh - $fsVal) * 0.28, 1))
        $onLineClick = Bind-CtxHandler $c {
            param($c, $s, $e)
            $e.Handled = $true
            & $c.EnterEditModeAndFocus $c ([int]$s.Tag)
        }

        if ($st.CompletedTaskMode -eq "collapse") {
            $model = Get-TaskCollapseModel $st.VisibleBody
            foreach ($entry in $model.ActiveEntries) {
                switch ($entry.Kind) {
                    "Code" {
                        $codeTb = New-Object System.Windows.Controls.TextBlock
                        $codeTb.Text = $entry.Text
                        $codeTb.FontFamily = New-Object System.Windows.Media.FontFamily("Consolas")
                        $codeTb.FontSize = [Math]::Max(11.0, $fsVal - 1.5)
                        $codeTb.Foreground = $fgBrush
                        $codeTb.Opacity = 0.85
                        $codeTb.TextWrapping = "Wrap"
                        $codeTb.Tag = $entry.LineIndex
                        $codeTb.Add_MouseLeftButtonUp($onLineClick)
                        [void]$c.TaskListPanel.Children.Add($codeTb)
                    }
                    "Task" {
                        $el = & $c.BuildTaskRowElement $c $entry.TaskIndex $entry.LineIndex $entry.IsChecked $entry.IndentPx $entry.Text $fgBrush $fsVal $lhVal
                        [void]$c.TaskListPanel.Children.Add($el)
                    }
                    "Heading" {
                        $h = New-Object System.Windows.Controls.TextBlock
                        $h.Text = $entry.Text
                        $h.FontWeight = "Bold"
                        $h.FontSize = [Math]::Max($fsVal + 0.5, ($fsVal + 5.0) - $entry.Level)
                        $h.Foreground = $fgBrush
                        $h.Margin = New-Object System.Windows.Thickness(0, 5, 0, 2)
                        $h.TextWrapping = "Wrap"
                        $h.Tag = $entry.LineIndex
                        $h.Add_MouseLeftButtonUp($onLineClick)
                        [void]$c.TaskListPanel.Children.Add($h)
                    }
                    "Paragraph" {
                        $p = New-Object System.Windows.Controls.TextBlock
                        $p.Text = $entry.Text
                        $p.FontSize = $fsVal
                        $p.LineStackingStrategy = [System.Windows.LineStackingStrategy]::BlockLineHeight
                        $p.LineHeight = $pxLh
                        $p.Foreground = $fgBrush
                        $p.Margin = New-Object System.Windows.Thickness(1, $paraPad, 2, $paraPad)
                        $p.TextWrapping = "Wrap"
                        $p.Cursor = [System.Windows.Input.Cursors]::IBeam
                        $p.Tag = $entry.LineIndex
                        $p.Add_MouseLeftButtonUp($onLineClick)
                        [void]$c.TaskListPanel.Children.Add($p)
                    }
                }
            }

            if ($model.CompletedTasks.Count -gt 0) {
                $drawerWrap = New-Object System.Windows.Controls.StackPanel
                $drawerWrap.Margin = New-Object System.Windows.Thickness(0, 6, 0, 2)

                $toggleBtn = New-Object System.Windows.Controls.Button
                $toggleBtn.Cursor = [System.Windows.Input.Cursors]::Hand
                $toggleBtn.HorizontalAlignment = "Left"
                $toggleBtn.Focusable = $false
                $toggleBtn.Background = if ($st.TextTone -lt 0) { New-ArgbBrush @(45, 0, 0, 0) } else { New-ArgbBrush @(68, 255, 255, 255) }
                $toggleBtn.BorderBrush = New-Object System.Windows.Media.SolidColorBrush([System.Windows.Media.Color]::FromArgb(55, 128, 128, 128))
                $toggleBtn.BorderThickness = New-Object System.Windows.Thickness(1)
                $toggleBtn.Padding = New-Object System.Windows.Thickness(7, 2, 8, 2)

                $hdrRow = New-Object System.Windows.Controls.StackPanel
                $hdrRow.Orientation = "Horizontal"
                $chevKey = if ($st.IsCompletedSectionExpanded) { "chevronDown" } else { "chevronRight" }
                $chev = New-VectorIconCanvas -IconKey $chevKey -StrokeBrush $fgBrush -Size 11.5 -StrokeThickness 1.7
                $chev.Margin = New-Object System.Windows.Thickness(0, 0, 4, 0)
                $hdrTb = New-Object System.Windows.Controls.TextBlock
                $hdrTb.Text = "已完成 $($model.CompletedTasks.Count) 项"
                $hdrTb.FontSize = [Math]::Max(11.0, $fsVal - 2.5)
                $hdrTb.FontWeight = "SemiBold"
                $hdrTb.Foreground = $fgBrush
                $hdrTb.Opacity = 0.78
                [void]$hdrRow.Children.Add($chev)
                [void]$hdrRow.Children.Add($hdrTb)
                $toggleBtn.Content = $hdrRow

                $toggleBtn.Add_Click((Bind-CtxHandler $c {
                    param($c, $s, $e)
                    $c.State.IsCompletedSectionExpanded = -not $c.State.IsCompletedSectionExpanded
                    & $c.RenderTaskView $c
                }))
                [void]$drawerWrap.Children.Add($toggleBtn)

                if ($st.IsCompletedSectionExpanded) {
                    $doneList = New-Object System.Windows.Controls.StackPanel
                    $doneList.Margin = New-Object System.Windows.Thickness(4, 3, 0, 0)
                    foreach ($doneItem in $model.CompletedTasks) {
                        $doneEl = & $c.BuildTaskRowElement $c $doneItem.TaskIndex $doneItem.LineIndex $true $doneItem.IndentPx $doneItem.Text $fgBrush $fsVal $lhVal
                        [void]$doneList.Children.Add($doneEl)
                    }
                    [void]$drawerWrap.Children.Add($doneList)
                }

                [void]$c.TaskListPanel.Children.Add($drawerWrap)
            }

            & $c.UpdateProgressBadge $c $st.VisibleBody
            return
        }

        $lines = @($st.VisibleBody -split '\r\n|\n|\r')
        $activeFence = $null
        $taskIdx = 0

        for ($lineIdx = 0; $lineIdx -lt $lines.Count; $lineIdx++) {
            $line = $lines[$lineIdx]
            if ($null -ne $activeFence) {
                $fc = [regex]::Escape($activeFence[0].ToString())
                if ($line -match "^[ \t]*${fc}{$($activeFence.Length),}[ \t]*$") { $activeFence = $null; continue }
                $codeTb = New-Object System.Windows.Controls.TextBlock
                $codeTb.Text = $line
                $codeTb.FontFamily = New-Object System.Windows.Media.FontFamily("Consolas")
                $codeTb.FontSize = [Math]::Max(11.0, $fsVal - 1.5)
                $codeTb.Foreground = $fgBrush
                $codeTb.Opacity = 0.85
                $codeTb.TextWrapping = "Wrap"
                $codeTb.Tag = $lineIdx
                $codeTb.Add_MouseLeftButtonUp($onLineClick)
                [void]$c.TaskListPanel.Children.Add($codeTb)
                continue
            }

            $fm = [regex]::Match($line, '^[ \t]*(`{3,}|~{3,})[ \t]*.*$')
            if ($fm.Success) {
                $activeFence = $fm.Groups[1].Value
                continue
            }

            $tm = [regex]::Match($line, '^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+\[([^\]]?)\](?=[ \t]|$)[ \t]*(.*)$')
            if ($tm.Success) {
                $indentPx = [Math]::Min(48, (Get-IndentVisualWidth $tm.Groups[1].Value) * 6)
                $isChecked = ($tm.Groups[2].Value.ToLowerInvariant() -eq "x")
                $labelText = $tm.Groups[3].Value
                $thisIdx = $taskIdx
                $taskIdx++

                $rowEl = & $c.BuildTaskRowElement $c $thisIdx $lineIdx $isChecked $indentPx $labelText $fgBrush $fsVal $lhVal
                [void]$c.TaskListPanel.Children.Add($rowEl)
                continue
            }

            if ($line -match '^(#{1,6})\s+(.*)$') {
                $h = New-Object System.Windows.Controls.TextBlock
                $h.Text = $Matches[2]
                $h.FontWeight = "Bold"
                $h.FontSize = [Math]::Max($fsVal + 0.5, ($fsVal + 5.0) - $Matches[1].Length)
                $h.Foreground = $fgBrush
                $h.Margin = New-Object System.Windows.Thickness(0, 5, 0, 2)
                $h.TextWrapping = "Wrap"
                $h.Tag = $lineIdx
                $h.Add_MouseLeftButtonUp($onLineClick)
                [void]$c.TaskListPanel.Children.Add($h)
                continue
            }

            if ($line.Trim().Length -gt 0) {
                $p = New-Object System.Windows.Controls.TextBlock
                $p.Text = $line
                $p.FontSize = $fsVal
                $p.LineStackingStrategy = [System.Windows.LineStackingStrategy]::BlockLineHeight
                $p.LineHeight = $pxLh
                $p.Foreground = $fgBrush
                $p.Margin = New-Object System.Windows.Thickness(1, $paraPad, 2, $paraPad)
                $p.TextWrapping = "Wrap"
                $p.Cursor = [System.Windows.Input.Cursors]::IBeam
                $p.Tag = $lineIdx
                $p.Add_MouseLeftButtonUp($onLineClick)
                [void]$c.TaskListPanel.Children.Add($p)
            }
        }
        & $c.UpdateProgressBadge $c $st.VisibleBody
    }

    $c.ApplyCollapsedLayout = {
        param($c)
        $st = $c.State
        if ($st.Collapsed) {
            $c.AppearancePopup.IsOpen = $false
            $c.BodyContainer.Visibility = "Collapsed"
            $c.SyncBanner.Visibility = "Collapsed"
            $c.ResizeThumb.Visibility = "Collapsed"
            $c.HeaderBar.Margin = New-Object System.Windows.Thickness(0)
            $c.CardBorder.Padding = New-Object System.Windows.Thickness(10, 4, 8, 4)
            $c.Win.MinHeight = $script:MIN_COLLAPSED_WINDOW_HEIGHT
            $c.Win.Height = $script:COLLAPSED_WINDOW_HEIGHT
        } else {
            $c.CardBorder.Padding = New-Object System.Windows.Thickness(10, 7, 9, 7)
            $c.HeaderBar.Margin = New-Object System.Windows.Thickness(0, 0, 0, 5)
            $c.BodyContainer.Visibility = "Visible"
            $c.ResizeThumb.Visibility = "Visible"
            if ($null -ne $st.PendingExternalRaw) {
                $c.SyncBanner.Visibility = "Visible"
            }
            $restoreH = [Math]::Max($script:MIN_WINDOW_HEIGHT, $st.ExpandedHeight)
            $c.Win.Height = $restoreH
            $c.Win.MinHeight = $script:MIN_WINDOW_HEIGHT
        }
        & $c.ApplyToolbarIcons $c
        & $c.SyncQuickAddBarState $c
    }

    $c.SyncModeVisibility = {
        param($c)
        if ($c.State.IsPreviewMode) {
            $c.TaskScroll.Visibility = "Visible"
            $c.EditBox.Visibility = "Collapsed"
            & $c.RenderTaskView $c
        } else {
            $c.TaskScroll.Visibility = "Collapsed"
            $c.EditBox.Visibility = "Visible"
            & $c.UpdateProgressBadge $c $c.EditBox.Text
        }
        & $c.ApplyToolbarIcons $c
        & $c.SyncQuickAddBarState $c
    }

    $onSwatchClick = Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.State.Color = [string]$s.Tag
        & $c.ApplyVisuals $c
        $c.AppearanceSaveTimer.Stop()
        $c.AppearanceSaveTimer.Start()
    }
    foreach ($hex in $script:STICKY_PRESET_COLORS) {
        $swBtn = New-Object System.Windows.Controls.Button
        $swBtn.Width = 24
        $swBtn.Height = 22
        $swBtn.Margin = New-Object System.Windows.Thickness(2)
        $swBtn.Padding = New-Object System.Windows.Thickness(0)
        $swBtn.Cursor = [System.Windows.Input.Cursors]::Hand
        $swBtn.ToolTip = $hex
        $swBtn.Tag = $hex
        $swBtn.Background = [System.Windows.Media.Brushes]::Transparent
        $swBtn.BorderThickness = New-Object System.Windows.Thickness(0)

        $dot = New-Object System.Windows.Controls.Border
        $dot.Width = 22
        $dot.Height = 20
        $dot.CornerRadius = New-Object System.Windows.CornerRadius(6)
        $dot.Background = New-Object System.Windows.Media.SolidColorBrush((Convert-HexToWpfColor $hex 100))
        $dot.BorderBrush = New-ArgbBrush @(68, 15, 23, 42)
        $dot.BorderThickness = New-Object System.Windows.Thickness(1)
        $swBtn.Content = $dot

        $swBtn.Add_Click($onSwatchClick)
        $c.SwatchButtons.Add($swBtn)
        [void]$c.SwatchGrid.Children.Add($swBtn)
    }

    $c.SaveTimer.Interval = [TimeSpan]::FromMilliseconds(420)
    $c.SaveTimer.Add_Tick((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.SaveTimer.Stop()
        if ($c.State.HasPendingEdit) {
            & $c.SaveDiskBody $c $c.EditBox.Text $null "已保存"
        }
    }))

    $c.AppearanceSaveTimer.Interval = [TimeSpan]::FromMilliseconds(240)
    $c.AppearanceSaveTimer.Add_Tick((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.AppearanceSaveTimer.Stop()
        $patch = & $c.BuildAppearancePatch $c
        if ($c.State.HasPendingEdit) {
            $bodyToSave = if (-not $c.State.IsPreviewMode) { $c.EditBox.Text } else { $c.State.VisibleBody }
            & $c.SaveDiskBody $c $bodyToSave $patch "外观已保存"
        } else {
            & $c.SaveMetadataChange $c $patch "外观已保存"
        }
    }))

    $c.BoundsTimer.Interval = [TimeSpan]::FromMilliseconds(500)
    $c.BoundsTimer.Add_Tick((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.BoundsTimer.Stop()
        if (-not $c.State.IsReady) { return }
        $boundsPatch = & $c.BuildCurrentBoundsPatch $c
        # 仅保存坐标/尺寸到 sticky-state.json，绝不覆写磁盘 .md 或重置外部监控器
        & $c.SaveSidecarStateOnly $c $boundsPatch ""
    }))

    $c.QuickAddCollapseTimer.Interval = [TimeSpan]::FromMilliseconds(320)
    $c.QuickAddCollapseTimer.Add_Tick((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.QuickAddCollapseTimer.Stop()
        if ((-not $c.BottomDockZone.IsMouseOver) -and (-not $c.QuickAddInput.IsKeyboardFocusWithin) -and ($c.QuickAddInput.Text.Trim().Length -eq 0)) {
            $c.State.IsQuickAddExpanded = $false
            & $c.SyncQuickAddBarState $c
        }
    }))

    $c.FlushAllPending = {
        param($c)
        $c.SaveTimer.Stop()

        $pendingBoundsPatch = $null
        if ($c.BoundsTimer.IsEnabled) {
            # 停止计时器前先抓取最新 (x, y, width, height, collapsed, expandedHeight)，杜绝最后 500ms 内关窗/折叠/切模式丢坐标
            $pendingBoundsPatch = & $c.BuildCurrentBoundsPatch $c
            $c.BoundsTimer.Stop()
        }

        $hadPendingAppearance = $c.AppearanceSaveTimer.IsEnabled
        if ($hadPendingAppearance) {
            $c.AppearanceSaveTimer.Stop()
        }

        $combinedMetaPatch = @{}
        if ($null -ne $pendingBoundsPatch) {
            foreach ($k in $pendingBoundsPatch.Keys) { $combinedMetaPatch[$k] = $pendingBoundsPatch[$k] }
        }
        if ($hadPendingAppearance) {
            $appPatch = & $c.BuildAppearancePatch $c
            foreach ($k in $appPatch.Keys) { $combinedMetaPatch[$k] = $appPatch[$k] }
        }

        if ($c.State.HasPendingEdit) {
            $bodyToSave = if (-not $c.State.IsPreviewMode) { $c.EditBox.Text } else { $c.State.VisibleBody }
            & $c.SaveDiskBody $c $bodyToSave $(if ($combinedMetaPatch.Count -gt 0) { $combinedMetaPatch } else { $null }) "已保存"
            return
        }

        if ($null -ne $pendingBoundsPatch -or $hadPendingAppearance) {
            if ($hadPendingAppearance -or $c.State.NeedsFrontmatterCleanup) {
                & $c.SaveMetadataChange $c $combinedMetaPatch $(if ($hadPendingAppearance) { "已保存" } else { "" })
            } else {
                & $c.SaveSidecarStateOnly $c $pendingBoundsPatch ""
            }
            return
        }

        if ($c.State.NeedsFrontmatterCleanup) {
            & $c.SaveMetadataChange $c $null ""
        } elseif ($c.State.NeedsSidecarInit) {
            & $c.SaveSidecarStateOnly $c $null ""
        }
    }

    $c.ToggleRollUpCollapse = {
        param($c)
        & $c.FlushAllPending $c
        $nextCollapsed = -not $c.State.Collapsed
        $curAuthHeight = if ($c.State.Collapsed) { $script:COLLAPSED_WINDOW_HEIGHT } else { [int][Math]::Round($c.State.ExpandedHeight) }
        $resolved = Resolve-CollapsedWindowState -TargetCollapsed $nextCollapsed -CurrentHeight $curAuthHeight -SavedExpandedHeight $c.State.ExpandedHeight
        $c.State.Collapsed = $resolved.Collapsed
        $c.State.ExpandedHeight = $resolved.ExpandedHeight
        $c.State.Height = $resolved.WindowHeight
        & $c.ApplyCollapsedLayout $c
        & $c.SaveSidecarStateOnly $c @{
            collapsed = $c.State.Collapsed
            expandedHeight = $c.State.ExpandedHeight
            height = $resolved.WindowHeight
        } ""
    }

    $c.SetPinModeExplicit = {
        param($c, [string]$NewPinMode)
        $c.State.PinMode = $NewPinMode
        & $c.ApplyWindowLayer $c
        & $c.SaveMetadataChange $c @{
            pinMode = $c.State.PinMode
            transparentAlwaysOnTop = ($c.State.PinMode -eq "top")
        } "层级已更新"
    }

    $c.ApplyCompletedTaskMode = {
        param($c, [string]$Mode)
        $c.State.CompletedTaskMode = $Mode
        if ($Mode -eq "sink") {
            $curBody = if ($c.State.HasPendingEdit) { $c.EditBox.Text } else { $c.State.VisibleBody }
            $sunk = Invoke-SinkCompletedTasks $curBody
            if ($sunk.Changed) {
                $c.State.VisibleBody = $sunk.Body
                & $c.SetEditBoxTextSilent $c $sunk.Body
                $c.State.HasPendingEdit = $true
            }
        }
        & $c.SyncAppearanceControls $c
        if ($c.State.IsPreviewMode) { & $c.RenderTaskView $c }
        $c.AppearanceSaveTimer.Stop()
        $c.AppearanceSaveTimer.Start()
    }

    $c.AddQuickTodo = {
        param($c)
        $txt = $c.QuickAddInput.Text.Trim()
        if (-not $txt) { return }
        $eol = $c.State.LineEnding
        $nextBody = if ($c.State.VisibleBody.TrimEnd().Length -eq 0) {
            "- [ ] $txt"
        } else {
            $c.State.VisibleBody.TrimEnd("`r", "`n") + $eol + "- [ ] $txt"
        }
        $c.QuickAddInput.Text = ""
        & $c.SaveDiskBody $c $nextBody $null "已添加待办"
        & $c.SetEditBoxTextSilent $c $c.State.VisibleBody
        & $c.RenderTaskView $c
    }

    $c.CardBorder.Add_MouseEnter((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.State.IsWindowHovered = $true
        & $c.ApplyVisuals $c
    }))
    $c.CardBorder.Add_MouseLeave((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.IsInteractingGeometry) { return }
        $c.State.IsWindowHovered = $false
        & $c.ApplyVisuals $c
    }))

    $c.ResizeThumb.Add_DragStarted((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.Collapsed) { return }
        $c.State.IsInteractingGeometry = $true
        # 4K / 高分屏分层透明窗口缩放期间临时卸载软件高斯阴影 Effect，彻底消除逐像素 UpdateLayeredWindow CPU 模糊重绘延迟
        $c.CardBorder.Effect = $null
        if ($c.BoundsTimer.IsEnabled) {
            $c.BoundsTimer.Stop()
        }
    }))

    $c.ResizeThumb.Add_DragDelta((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.Collapsed) { return }
        $nextW = [Math]::Max([double]$script:MIN_WINDOW_WIDTH, $c.Win.Width + $e.HorizontalChange)
        $nextH = [Math]::Max([double]$script:MIN_WINDOW_HEIGHT, $c.Win.Height + $e.VerticalChange)
        $c.Win.Width = $nextW
        $c.Win.Height = $nextH
        $c.State.Width = [int][Math]::Round($nextW)
        $c.State.Height = [int][Math]::Round($nextH)
        $c.State.ExpandedHeight = [int][Math]::Round($nextH)
    }))

    $c.ResizeThumb.Add_DragCompleted((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.State.IsInteractingGeometry = $false
        $c.CardBorder.Effect = $c.CardShadow
        & $c.ApplyVisuals $c
        if ($c.State.IsReady) {
            $c.BoundsTimer.Stop()
            $c.BoundsTimer.Start()
        }
    }))

    $c.HeaderBar.Add_MouseLeftButtonDown((Bind-CtxHandler $c {
        param($c, $s, $e)
        $orig = $e.OriginalSource
        while ($null -ne $orig -and $orig -ne $c.HeaderBar) {
            if ($orig -is [System.Windows.Controls.Button]) { return }
            if ($orig -is [System.Windows.Media.Visual] -or $orig -is [System.Windows.Media.Media3D.Visual3D]) {
                $orig = [System.Windows.Media.VisualTreeHelper]::GetParent($orig)
            } elseif ($orig -is [System.Windows.FrameworkContentElement]) {
                $orig = $orig.Parent
            } else {
                break
            }
        }

        if ($e.ClickCount -eq 2) {
            $e.Handled = $true
            & $c.ToggleRollUpCollapse $c
            return
        }

        $lockedW = [double][Math]::Max($script:MIN_WINDOW_WIDTH, [int][Math]::Round($c.State.Width))
        $lockedH = if ($c.State.Collapsed) {
            [double]$script:COLLAPSED_WINDOW_HEIGHT
        } else {
            [double][Math]::Max($script:MIN_WINDOW_HEIGHT, [int][Math]::Round($c.State.ExpandedHeight))
        }

        $c.State.IsInteractingGeometry = $true
        if ($c.BoundsTimer.IsEnabled) {
            $c.BoundsTimer.Stop()
        }
        $c.CardBorder.Effect = $null
        try {
            $c.Win.DragMove()
            if ([Math]::Abs($c.Win.Width - $lockedW) -gt 0.5) {
                $c.Win.Width = $lockedW
            }
            if ([Math]::Abs($c.Win.Height - $lockedH) -gt 0.5) {
                $c.Win.Height = $lockedH
            }
            $dragHwnd = (New-Object System.Windows.Interop.WindowInteropHelper($c.Win)).Handle
            if ($dragHwnd -ne [IntPtr]::Zero) {
                # 直接在 Win32 内核物理像素空间执行二阶段 SWP_NOSIZE 轻吸附 + SWP_NOMOVE 精确物理宽高锁定，
                # 并在收敛后回写 WPF 逻辑宽高，彻底消除跨 100%/200%/175% 显示器移动时的二次缩放膨胀
                [void][StickyDesktopNative]::SnapAndLockWindowNative(
                    $dragHwnd,
                    [int][Math]::Round($lockedW),
                    [int][Math]::Round($lockedH),
                    [int]$script:EDGE_SNAP_THRESHOLD_PX
                )
                if ([Math]::Abs($c.Win.Width - $lockedW) -gt 0.5) {
                    $c.Win.Width = $lockedW
                }
                if ([Math]::Abs($c.Win.Height - $lockedH) -gt 0.5) {
                    $c.Win.Height = $lockedH
                }
            } else {
                $wa = Get-WindowMonitorWorkAreaDip -Win $c.Win
                $snapped = Resolve-EdgeSnappedPosition `
                    -X $c.Win.Left -Y $c.Win.Top -Width $lockedW -Height $lockedH `
                    -WorkLeft $wa.Left -WorkTop $wa.Top -WorkWidth $wa.Width -WorkHeight $wa.Height `
                    -Threshold $script:EDGE_SNAP_THRESHOLD_PX
                if ($snapped.SnappedX -or $snapped.SnappedY) {
                    $c.Win.Left = $snapped.X
                    $c.Win.Top = $snapped.Y
                }
            }
        } catch {} finally {
            $c.State.IsInteractingGeometry = $false
            $c.CardBorder.Effect = $c.CardShadow
            if ($c.State.IsReady) {
                $c.BoundsTimer.Stop()
                $c.BoundsTimer.Start()
            }
        }
    }))

    $c.BtnAppearance.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.AppearancePopup.IsOpen) {
            $c.AppearancePopup.IsOpen = $false
        } else {
            $st = $c.State
            $st.AppearanceSnapshot = @{
                Color = $st.Color
                BackgroundOpacity = $st.BackgroundOpacity
                TextTone = $st.TextTone
                PinMode = $st.PinMode
                FontSize = $st.FontSize
                LineHeight = $st.LineHeight
                CompletedTaskMode = $st.CompletedTaskMode
                AutoPreviewOnBlur = $st.AutoPreviewOnBlur
            }
            & $c.SyncAppearanceControls $c
            $c.AppearancePopup.IsOpen = $true
        }
    }))

    $c.BtnPin.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        $nextMode = Get-NextPinMode $c.State.PinMode
        & $c.SetPinModeExplicit $c $nextMode
    }))

    $c.BtnCollapse.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        & $c.ToggleRollUpCollapse $c
    }))

    $c.BtnMode.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.Collapsed) {
            & $c.ToggleRollUpCollapse $c
        }
        & $c.FlushAllPending $c
        $c.State.IsPreviewMode = -not $c.State.IsPreviewMode
        & $c.SyncModeVisibility $c
        if (-not $c.State.IsPreviewMode) {
            [void]$c.EditBox.Focus()
            $c.EditBox.CaretIndex = $c.EditBox.Text.Length
        }
        & $c.SaveSidecarStateOnly $c @{ previewMode = $c.State.IsPreviewMode } ""
    }))

    $c.BtnClose.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        & $c.FlushAllPending $c
        $c.Win.Close()
    }))

    $c.TxtCustomHex.Add_TextChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.SuppressControlEvents) { return }
        $parsedHex = Try-NormalizeHexColor $c.TxtCustomHex.Text
        if ($null -ne $parsedHex -and ($c.TxtCustomHex.Text.Trim().TrimStart('#').Length -eq 6)) {
            $c.State.Color = $parsedHex
            $c.CustomColorDot.Background = New-Object System.Windows.Media.SolidColorBrush((Convert-HexToWpfColor $parsedHex 100))
            $bgColor = Convert-HexToWpfColor $c.State.Color $c.State.BackgroundOpacity
            $c.CardBorder.Background = New-Object System.Windows.Media.SolidColorBrush($bgColor)
            $c.AppearanceSaveTimer.Stop()
            $c.AppearanceSaveTimer.Start()
        }
    }))
    $c.TxtCustomHex.Add_LostFocus((Bind-CtxHandler $c {
        param($c, $s, $e)
        $parsedHex = Try-NormalizeHexColor $c.TxtCustomHex.Text
        if ($null -ne $parsedHex) {
            $c.State.Color = $parsedHex
            & $c.ApplyVisuals $c
            $c.AppearanceSaveTimer.Stop()
            $c.AppearanceSaveTimer.Start()
        } else {
            & $c.SyncAppearanceControls $c
        }
    }))

    $c.SliderBgOpacity.Add_ValueChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.SuppressControlEvents) { return }
        $nextVal = [int][Math]::Round($c.SliderBgOpacity.Value)
        if ($nextVal -eq $c.State.BackgroundOpacity) { return }
        $c.State.BackgroundOpacity = $nextVal
        & $c.ApplyVisuals $c
        if ($c.State.IsReady) { $c.AppearanceSaveTimer.Stop(); $c.AppearanceSaveTimer.Start() }
    }))

    $c.SliderTextTone.Add_ValueChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.SuppressControlEvents) { return }
        $nextVal = [int][Math]::Round($c.SliderTextTone.Value)
        if ($nextVal -eq $c.State.TextTone) { return }
        $c.State.TextTone = $nextVal
        & $c.ApplyVisuals $c
        if ($c.State.IsPreviewMode) { & $c.RenderTaskView $c }
        if ($c.State.IsReady) { $c.AppearanceSaveTimer.Stop(); $c.AppearanceSaveTimer.Start() }
    }))

    $c.SliderFontSize.Add_ValueChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.SuppressControlEvents) { return }
        $nextVal = [Math]::Max(12, [Math]::Min(20, [int][Math]::Round($c.SliderFontSize.Value)))
        if ($nextVal -eq $c.State.FontSize) { return }
        $c.State.FontSize = $nextVal
        & $c.ApplyVisuals $c
        if ($c.State.IsPreviewMode) { & $c.RenderTaskView $c }
        if ($c.State.IsReady) { $c.AppearanceSaveTimer.Stop(); $c.AppearanceSaveTimer.Start() }
    }))

    $c.SliderLineHeight.Add_ValueChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.SuppressControlEvents) { return }
        $nextVal = [Math]::Round([Math]::Max(1.3, [Math]::Min(2.0, [double]$c.SliderLineHeight.Value)), 2)
        if ([Math]::Abs($nextVal - $c.State.LineHeight) -lt 0.005) { return }
        $c.State.LineHeight = $nextVal
        & $c.ApplyVisuals $c
        if ($c.State.IsPreviewMode) { & $c.RenderTaskView $c }
        if ($c.State.IsReady) { $c.AppearanceSaveTimer.Stop(); $c.AppearanceSaveTimer.Start() }
    }))

    $c.BtnTaskModeKeep.Add_Click((Bind-CtxHandler $c { param($c, $s, $e) & $c.ApplyCompletedTaskMode $c "keep" }))
    $c.BtnTaskModeSink.Add_Click((Bind-CtxHandler $c { param($c, $s, $e) & $c.ApplyCompletedTaskMode $c "sink" }))
    $c.BtnTaskModeCollapse.Add_Click((Bind-CtxHandler $c { param($c, $s, $e) & $c.ApplyCompletedTaskMode $c "collapse" }))

    $c.BtnLayerFloating.Add_Click((Bind-CtxHandler $c { param($c, $s, $e) & $c.SetPinModeExplicit $c "floating" }))
    $c.BtnLayerTop.Add_Click((Bind-CtxHandler $c { param($c, $s, $e) & $c.SetPinModeExplicit $c "top" }))
    $c.BtnLayerDesktop.Add_Click((Bind-CtxHandler $c { param($c, $s, $e) & $c.SetPinModeExplicit $c "desktop" }))

    $c.ChkAutoPreviewBlur.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.SuppressControlEvents) { return }
        $c.State.AutoPreviewOnBlur = [bool]$c.ChkAutoPreviewBlur.IsChecked
        $c.AppearanceSaveTimer.Stop()
        $c.AppearanceSaveTimer.Start()
    }))

    $c.BtnAppearanceUndo.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        $snap = $c.State.AppearanceSnapshot
        if ($null -eq $snap) { return }
        $pinChanged = ($c.State.PinMode -ne $snap.PinMode)
        $c.State.Color = $snap.Color
        $c.State.BackgroundOpacity = $snap.BackgroundOpacity
        $c.State.TextTone = $snap.TextTone
        $c.State.PinMode = $snap.PinMode
        $c.State.FontSize = $snap.FontSize
        $c.State.LineHeight = $snap.LineHeight
        $c.State.CompletedTaskMode = $snap.CompletedTaskMode
        $c.State.AutoPreviewOnBlur = $snap.AutoPreviewOnBlur
        & $c.ApplyVisuals $c
        if ($pinChanged) { & $c.ApplyWindowLayer $c }
        if ($c.State.IsPreviewMode) { & $c.RenderTaskView $c }
        $patch = & $c.BuildAppearancePatch $c
        & $c.SaveMetadataChange $c $patch "已撤销外观修改"
    }))

    $c.BtnAppearanceReset.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        $pinChanged = ($c.State.PinMode -ne "floating")
        $c.State.Color = "#FFF3A3"
        $c.State.BackgroundOpacity = 92
        $c.State.TextTone = 100
        $c.State.PinMode = "floating"
        $c.State.FontSize = 14
        $c.State.LineHeight = 1.6
        $c.State.CompletedTaskMode = "keep"
        $c.State.AutoPreviewOnBlur = $true
        & $c.ApplyVisuals $c
        if ($pinChanged) { & $c.ApplyWindowLayer $c }
        if ($c.State.IsPreviewMode) { & $c.RenderTaskView $c }
        $patch = & $c.BuildAppearancePatch $c
        & $c.SaveMetadataChange $c $patch "已恢复默认外观"
    }))

    $c.TaskScroll.Add_MouseLeftButtonUp((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($e.Handled -or (-not $c.State.IsPreviewMode)) { return }
        $orig = $e.OriginalSource
        while ($null -ne $orig -and $orig -ne $c.TaskScroll) {
            if ($orig -is [System.Windows.Controls.CheckBox] -or
                $orig -is [System.Windows.Controls.Button] -or
                $orig -is [System.Windows.Controls.Primitives.ScrollBar] -or
                $orig -is [System.Windows.Controls.Primitives.Thumb]) {
                return
            }
            if ($orig -is [System.Windows.Media.Visual] -or $orig -is [System.Windows.Media.Media3D.Visual3D]) {
                $orig = [System.Windows.Media.VisualTreeHelper]::GetParent($orig)
            } elseif ($orig -is [System.Windows.FrameworkContentElement]) {
                $orig = $orig.Parent
            } else {
                break
            }
        }
        & $c.EnterEditModeAndFocus $c -1
    }))

    $c.Win.Add_PreviewKeyDown((Bind-CtxHandler $c {
        param($c, $s, $e)
        $mods = [System.Windows.Input.Keyboard]::Modifiers
        $hasCtrl = ($mods -band [System.Windows.Input.ModifierKeys]::Control) -ne 0

        if ($hasCtrl -and $e.Key -eq [System.Windows.Input.Key]::E) {
            $e.Handled = $true
            if ($c.State.Collapsed) { & $c.ToggleRollUpCollapse $c }
            & $c.FlushAllPending $c
            $c.State.IsPreviewMode = -not $c.State.IsPreviewMode
            & $c.SyncModeVisibility $c
            if (-not $c.State.IsPreviewMode) {
                [void]$c.EditBox.Focus()
                $c.EditBox.CaretIndex = $c.EditBox.Text.Length
            }
            & $c.SaveSidecarStateOnly $c @{ previewMode = $c.State.IsPreviewMode } ""
            return
        }

        if ($e.Key -eq [System.Windows.Input.Key]::Escape) {
            if ($c.AppearancePopup.IsOpen) {
                $e.Handled = $true
                $c.AppearancePopup.IsOpen = $false
                return
            }
            if ($c.QuickAddInput.IsKeyboardFocusWithin) {
                $e.Handled = $true
                $c.QuickAddInput.Text = ""
                $c.State.IsQuickAddExpanded = $false
                & $c.SyncQuickAddBarState $c
                return
            }
            if (-not $c.State.IsPreviewMode) {
                $e.Handled = $true
                & $c.FlushAllPending $c
                $c.State.IsPreviewMode = $true
                & $c.SyncModeVisibility $c
                & $c.SaveSidecarStateOnly $c @{ previewMode = $true } "已保存"
                return
            }
        }
    }))

    $c.EditBox.Add_TextChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.SuppressEditEvents) { return }
        & $c.UpdateProgressBadge $c $c.EditBox.Text
        if ((Normalize-LineEndings $c.EditBox.Text) -cne (Normalize-LineEndings $c.State.LastSyncedBody)) {
            $c.State.HasPendingEdit = $true
            & $c.ShowTransientStatus $c "编辑中…" $true
            $c.SaveTimer.Stop()
            $c.SaveTimer.Start()
        } else {
            $c.State.HasPendingEdit = $false
            $c.SaveTimer.Stop()
            & $c.ShowTransientStatus $c "已同步" $false
        }
    }))

    $c.EditBox.Add_PreviewKeyDown((Bind-CtxHandler $c {
        param($c, $s, $e)
        $mods = [System.Windows.Input.Keyboard]::Modifiers
        $hasCtrl = ($mods -band [System.Windows.Input.ModifierKeys]::Control) -ne 0

        if ($hasCtrl -and $e.Key -eq [System.Windows.Input.Key]::S) {
            $e.Handled = $true
            $c.SaveTimer.Stop()
            & $c.SaveDiskBody $c $c.EditBox.Text $null "已保存"
            return
        }

        if ($hasCtrl -and $e.Key -eq [System.Windows.Input.Key]::Return) {
            $e.Handled = $true
            $ceRes = Invoke-TaskEditorCtrlEnter -Text $c.EditBox.Text -CaretIndex $c.EditBox.CaretIndex
            $c.EditBox.Text = $ceRes.Text
            $c.EditBox.CaretIndex = $ceRes.CaretIndex
            return
        }

        if ((-not $hasCtrl) -and $e.Key -eq [System.Windows.Input.Key]::Return -and $c.EditBox.SelectionLength -eq 0) {
            $enterRes = Invoke-TaskEditorEnter -Text $c.EditBox.Text -CaretIndex $c.EditBox.CaretIndex -PreferredLineEnding $c.State.LineEnding
            if ($enterRes.Handled) {
                $e.Handled = $true
                $c.EditBox.Text = $enterRes.Text
                $c.EditBox.CaretIndex = $enterRes.CaretIndex
            }
        }
    }))

    $c.BottomDockZone.Add_MouseEnter((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.IsPreviewMode -and (-not $c.State.Collapsed)) {
            $c.QuickAddCollapseTimer.Stop()
            $c.State.IsQuickAddExpanded = $true
            & $c.SyncQuickAddBarState $c
        }
    }))
    $c.BottomDockZone.Add_MouseLeave((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.IsQuickAddExpanded) {
            $c.QuickAddCollapseTimer.Stop()
            $c.QuickAddCollapseTimer.Start()
        }
    }))
    $c.BtnExpandQuickAdd.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.State.IsQuickAddExpanded = $true
        & $c.SyncQuickAddBarState $c
        [void]$c.QuickAddInput.Focus()
    }))
    $c.QuickAddInput.Add_TextChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.QuickAddPlaceholder.Visibility = if ($c.QuickAddInput.Text.Length -eq 0) { "Visible" } else { "Collapsed" }
    }))
    $c.QuickAddInput.Add_LostFocus((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.QuickAddCollapseTimer.Stop()
        $c.QuickAddCollapseTimer.Start()
    }))
    $c.BtnQuickAddSubmit.Add_Click((Bind-CtxHandler $c { param($c, $s, $e) & $c.AddQuickTodo $c }))
    $c.QuickAddInput.Add_KeyDown((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($e.Key -eq [System.Windows.Input.Key]::Return) {
            $e.Handled = $true
            & $c.AddQuickTodo $c
        }
    }))

    $c.BtnSyncDiff.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.State.IsConflictDetailExpanded = -not $c.State.IsConflictDetailExpanded
        $c.ConflictDetailPanel.Visibility = if ($c.State.IsConflictDetailExpanded) { "Visible" } else { "Collapsed" }
    }))

    $c.BtnSyncReload.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        $st = $c.State
        if ($null -ne $st.PendingExternalRaw) {
            $c.SaveTimer.Stop()
            $st.HasPendingEdit = $false
            $rawNew = $st.PendingExternalRaw
            $st.PendingExternalRaw = $null
            $st.PendingConflictSummary = ""
            $st.IsConflictDetailExpanded = $false
            $c.ConflictDetailPanel.Visibility = "Collapsed"
            $sp = Split-StickyMarkdown $rawNew
            $ct = Split-StickyControls $sp.Body
            $st.LineEnding = $sp.LineEnding
            $st.Frontmatter = $sp.Frontmatter
            $st.HiddenBlocks = $ct.HiddenBlocks
            $st.VisibleBody = $ct.VisibleBody
            $st.BaseBody = $ct.VisibleBody
            $st.LastSyncedBody = $ct.VisibleBody
            & $c.SetEditBoxTextSilent $c $ct.VisibleBody
            $c.SyncBanner.Visibility = "Collapsed"
            if ($st.IsPreviewMode) { & $c.RenderTaskView $c } else { & $c.UpdateProgressBadge $c $ct.VisibleBody }
            & $c.ShowTransientStatus $c "已载入最新" $false
        }
    }))

    $c.BtnSyncKeep.Add_Click((Bind-CtxHandler $c {
        param($c, $s, $e)
        $st = $c.State
        $st.PendingExternalRaw = $null
        $st.PendingConflictSummary = ""
        $st.IsConflictDetailExpanded = $false
        $c.ConflictDetailPanel.Visibility = "Collapsed"
        $c.SyncBanner.Visibility = "Collapsed"
        $curLocal = if (-not $st.IsPreviewMode) { $c.EditBox.Text } else { $st.VisibleBody }
        & $c.SaveDiskBody $c $curLocal $null "已保留本地修改"
    }))

    $c.Win.Add_ContentRendered((Bind-CtxHandler $c { param($c, $s, $e) $c.State.IsReady = $true }))
    $c.Win.Add_LocationChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.IsReady -and (-not $c.State.IsInteractingGeometry)) { $c.BoundsTimer.Stop(); $c.BoundsTimer.Start() }
    }))
    $c.Win.Add_SizeChanged((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.IsReady -and (-not $c.State.IsInteractingGeometry)) { $c.BoundsTimer.Stop(); $c.BoundsTimer.Start() }
    }))
    $c.Win.Add_SourceInitialized((Bind-CtxHandler $c { param($c, $s, $e) & $c.ApplyWindowLayer $c }))
    $c.Win.Add_Deactivated((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.State.AutoPreviewOnBlur -and (-not $c.State.IsPreviewMode) -and (-not $c.AppearancePopup.IsOpen)) {
            & $c.FlushAllPending $c
            $c.State.IsPreviewMode = $true
            & $c.SyncModeVisibility $c
            & $c.SaveSidecarStateOnly $c @{ previewMode = $true } "已自动保存"
        }
        if ($c.State.PinMode -eq "desktop") {
            $helper = New-Object System.Windows.Interop.WindowInteropHelper($c.Win)
            [StickyDesktopNative]::SendToBottom($helper.Handle)
        }
    }))

    $c.SyncFromSidecarOnly = {
        param($c)
        $st = $c.State
        try {
            $scEntry = Get-StickyNoteSidecarEntry -StateFilePath $st.StateFilePath -NoteKey $st.NoteKey
            if ($null -eq $scEntry) { return }
            $fmNow = Parse-StickyFrontmatter $st.Frontmatter
            $newCfg = Parse-StickyConfig -Fm $fmNow -SidecarEntry $scEntry
            $pinChanged = ($newCfg.PinMode -ne $st.PinMode)
            $collapseChanged = ($newCfg.Collapsed -ne $st.Collapsed)

            $st.Color = $newCfg.Color
            $st.BackgroundOpacity = $newCfg.BackgroundOpacity
            $st.TextTone = $newCfg.TextTone
            $st.WindowOpacity = $newCfg.WindowOpacity
            $st.UseTransparentWindow = $newCfg.UseTransparentWindow
            $st.PinMode = $newCfg.PinMode
            $st.FontSize = $newCfg.FontSize
            $st.LineHeight = $newCfg.LineHeight
            $st.CompletedTaskMode = $newCfg.CompletedTaskMode
            $st.AutoPreviewOnBlur = $newCfg.AutoPreviewOnBlur
            $st.ExpandedHeight = $newCfg.ExpandedHeight
            if ($collapseChanged) {
                $st.Collapsed = $newCfg.Collapsed
                & $c.ApplyCollapsedLayout $c
            }
            & $c.ApplyVisuals $c
            if ($pinChanged) { & $c.ApplyWindowLayer $c }
            if ($st.IsPreviewMode) { & $c.RenderTaskView $c }
        } catch {}
    }

    $c.SyncDebounce.Interval = [TimeSpan]::FromMilliseconds(180)
    $c.SyncDebounce.Add_Tick((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.SyncDebounce.Stop()
        $st = $c.State
        try {
            $diskRaw = [System.IO.File]::ReadAllText($st.FilePath, [System.Text.Encoding]::UTF8)
            $diskHash = Get-TextSha256 $diskRaw
            if ($diskHash -eq $st.LastWrittenHash) { return }
            $st.LastWrittenHash = $diskHash

            $sp = Split-StickyMarkdown $diskRaw
            $ct = Split-StickyControls $sp.Body
            $scEntry = Get-StickyNoteSidecarEntry -StateFilePath $st.StateFilePath -NoteKey $st.NoteKey
            $st.LastSidecarTicks = Get-FileWriteTicksSafe $st.StateFilePath
            $newCfg = Parse-StickyConfig -Fm (Parse-StickyFrontmatter $sp.Frontmatter) -SidecarEntry $scEntry
            $pinChanged = ($newCfg.PinMode -ne $st.PinMode)
            $collapseChanged = ($newCfg.Collapsed -ne $st.Collapsed)

            $st.Color = $newCfg.Color
            $st.BackgroundOpacity = $newCfg.BackgroundOpacity
            $st.TextTone = $newCfg.TextTone
            $st.WindowOpacity = $newCfg.WindowOpacity
            $st.UseTransparentWindow = $newCfg.UseTransparentWindow
            $st.PinMode = $newCfg.PinMode
            $st.FontSize = $newCfg.FontSize
            $st.LineHeight = $newCfg.LineHeight
            $st.CompletedTaskMode = $newCfg.CompletedTaskMode
            $st.AutoPreviewOnBlur = $newCfg.AutoPreviewOnBlur
            $st.ExpandedHeight = $newCfg.ExpandedHeight
            if ($collapseChanged) {
                $st.Collapsed = $newCfg.Collapsed
                & $c.ApplyCollapsedLayout $c
            }
            & $c.ApplyVisuals $c
            if ($pinChanged) { & $c.ApplyWindowLayer $c }

            $currentLocal = if ($st.HasPendingEdit -or (-not $st.IsPreviewMode)) { $c.EditBox.Text } else { $st.VisibleBody }
            $merge = Merge-ExternalMarkdownBody `
                -BaseBody $st.BaseBody `
                -LocalBody $currentLocal `
                -IncomingBody $ct.VisibleBody `
                -LineEnding $sp.LineEnding

            switch ($merge.Status) {
                "noop" {
                    $st.Frontmatter = $sp.Frontmatter
                    $st.HiddenBlocks = $ct.HiddenBlocks
                    $st.BaseBody = $ct.VisibleBody
                    $st.LastSyncedBody = $ct.VisibleBody
                    if ($st.IsPreviewMode) { & $c.RenderTaskView $c }
                }
                "auto_apply" {
                    $st.LineEnding = $sp.LineEnding
                    $st.Frontmatter = $sp.Frontmatter
                    $st.HiddenBlocks = $ct.HiddenBlocks
                    $st.VisibleBody = $merge.MergedBody
                    $st.BaseBody = $merge.MergedBody
                    $st.LastSyncedBody = $merge.MergedBody
                    $st.HasPendingEdit = $false
                    $st.PendingExternalRaw = $null
                    & $c.SetEditBoxTextSilent $c $merge.MergedBody
                    $c.SyncBanner.Visibility = "Collapsed"
                    if ($st.IsPreviewMode) { & $c.RenderTaskView $c } else { & $c.UpdateProgressBadge $c $merge.MergedBody }
                    & $c.ShowTransientStatus $c "已热同步" $false
                }
                "auto_merged" {
                    $c.SaveTimer.Stop()
                    $st.LineEnding = $sp.LineEnding
                    $st.Frontmatter = $sp.Frontmatter
                    $st.HiddenBlocks = $ct.HiddenBlocks
                    $st.PendingExternalRaw = $null
                    $c.SyncBanner.Visibility = "Collapsed"
                    & $c.SaveDiskBody $c $merge.MergedBody $null "已智能合并外部更新"
                    & $c.SetEditBoxTextSilent $c $st.VisibleBody
                    if ($st.IsPreviewMode) { & $c.RenderTaskView $c } else { & $c.UpdateProgressBadge $c $st.VisibleBody }
                }
                "conflict" {
                    $st.PendingExternalRaw = $diskRaw
                    $st.PendingConflictSummary = $merge.SummaryText
                    $c.ConflictDetailText.Text = if ($merge.SummaryText) { $merge.SummaryText } else { "同一行在本地与外部同时被修改为不同内容。" }
                    if (-not $st.Collapsed) {
                        $c.SyncBanner.Visibility = "Visible"
                    }
                    & $c.ShowTransientStatus $c "检测到同行冲突" $true
                }
            }
        } catch {}
    }))

    $c.MonitorPollTimer.Interval = [TimeSpan]::FromMilliseconds(240)
    $c.MonitorPollTimer.Add_Tick((Bind-CtxHandler $c {
        param($c, $s, $e)
        if ($c.FileMonitor.ConsumeChanged()) {
            $c.SyncDebounce.Stop()
            $c.SyncDebounce.Start()
            return
        }
        $curSidecarTicks = Get-FileWriteTicksSafe $c.State.StateFilePath
        if ($curSidecarTicks -ne $c.State.LastSidecarTicks) {
            $c.State.LastSidecarTicks = $curSidecarTicks
            if ((-not $c.AppearanceSaveTimer.IsEnabled) -and (-not $c.BoundsTimer.IsEnabled)) {
                & $c.SyncFromSidecarOnly $c
            }
        }
    }))
    $c.MonitorPollTimer.Start()

    $c.Record = @{
        Window = $win
        State = $state
        FlushPending = ({ & $c.FlushAllPending $c }.GetNewClosure())
        ApplyLayer = ({ & $c.ApplyWindowLayer $c }.GetNewClosure())
        SetPinMode = ({ param($m) & $c.SetPinModeExplicit $c $m }.GetNewClosure())
    }
    $script:WindowRecords.Add($c.Record)

    $c.Win.Add_Closing((Bind-CtxHandler $c {
        param($c, $s, $e)
        & $c.FlushAllPending $c
    }))

    $c.Win.Add_Closed((Bind-CtxHandler $c {
        param($c, $s, $e)
        $c.MonitorPollTimer.Stop()
        $c.SaveTimer.Stop()
        $c.AppearanceSaveTimer.Stop()
        $c.BoundsTimer.Stop()
        $c.SyncDebounce.Stop()
        $c.StatusFadeTimer.Stop()
        $c.QuickAddCollapseTimer.Stop()
        $c.AppearancePopup.IsOpen = $false
        try { $c.FileMonitor.Dispose() } catch {}
        if ($null -ne $c.State.Mutex) {
            try { [void]$script:HeldMutexes.Remove($c.State.Mutex) } catch {}
            try { $c.State.Mutex.ReleaseMutex() } catch {}
            try { $c.State.Mutex.Dispose() } catch {}
            $c.State.Mutex = $null
        }

        [void]$script:WindowRecords.Remove($c.Record)
        if ((-not $script:InHeadlessWindowTest) -and (-not $script:IsShuttingDown) -and $script:WindowRecords.Count -eq 0) {
            Stop-StickyApplication
        }
    }))

    & $c.ApplyVisuals $c
    & $c.ApplyCollapsedLayout $c
    & $c.SyncModeVisibility $c
    return $win
}

# --- 无头自检模式（完全静默、不显示窗口、不抢焦点、不弹托盘气泡，支持 STA 下无头双窗口 XAML 与事件闭包隔离真验） ---
if ($SelfTest) {
    $sample = "---`r`nsticky: true`r`ncolor: `"#D9EFFF`"`r`nbackgroundOpacity: 85`r`npinMode: `"desktop`"`r`nfontSize: 16`r`nlineHeight: 1.75`r`ncompletedTaskMode: `"sink`"`r`nautoPreviewOnBlur: false`r`ncollapsed: true`r`nexpandedHeight: 320`r`n---`r`n`r`n``````sticky-controls`r`nopen`r`n```````r`n- [ ] 第一项`r`n``````md`r`n- [ ] 代码块内不该被改`r`n```````r`n- [ ] 第二项`r`n"
    $split = Split-StickyMarkdown $sample
    $fm = Parse-StickyFrontmatter $split.Frontmatter
    $cfg = Parse-StickyConfig $fm
    $ctrl = Split-StickyControls $split.Body
    $toggled = Toggle-MarkdownTaskByIndex $ctrl.VisibleBody 1 $true
    $summary = Get-MarkdownTaskSummary $toggled.Body
    $upserted = Upsert-StickyFrontmatter $split.Frontmatter @{ x = 120; y = 80; pinMode = "top"; lineHeight = 1.65; collapsed = $false } "`r`n"
    $desktopOwner = [StickyDesktopNative]::FindDesktopOwner().ToInt64()

    $negKept = Resolve-VisibleWindowPosition -X -1200 -Y 120 -Width 340 -Height 280 -VirtualLeft -1920 -VirtualTop 0 -VirtualWidth 3840 -VirtualHeight 1080
    $offRescued = Resolve-VisibleWindowPosition -X 4200 -Y 120 -Width 340 -Height 280 -VirtualLeft 0 -VirtualTop 0 -VirtualWidth 1920 -VirtualHeight 1080 -PrimaryWidth 1920 -PrimaryHeight 1080
    $snapHit = Resolve-EdgeSnappedPosition -X 11 -Y 788 -Width 300 -Height 280 -WorkLeft 0 -WorkTop 0 -WorkWidth 1920 -WorkHeight 1080 -Threshold 14
    $snapMiss = Resolve-EdgeSnappedPosition -X 40 -Y 50 -Width 300 -Height 280 -WorkLeft 0 -WorkTop 0 -WorkWidth 1920 -WorkHeight 1080 -Threshold 14

    $sinkInput = "# 今日清单`r`n- [x] 已完成早会`r`n  - 会议纪要归档`r`n- [ ] 实现矢量图标`r`n- [x] 生成多尺寸图标`r`n- [ ] 跑通单测`r`n``````md`r`n- [x] 代码块保持原位`r`n- [ ] 代码块待办`r`n``````"
    $sunk = Invoke-SinkCompletedTasks $sinkInput
    $sunkLines = @($sunk.Body -split '\r\n')
    $sinkOrderOk = (
        $sunk.Changed -and
        $sunkLines[1] -eq "- [ ] 实现矢量图标" -and
        $sunkLines[2] -eq "- [ ] 跑通单测" -and
        $sunkLines[3] -eq "- [x] 已完成早会" -and
        $sunkLines[4] -eq "  - 会议纪要归档" -and
        $sunkLines[5] -eq "- [x] 生成多尺寸图标" -and
        $sunk.Body.Contains("- [x] 代码块保持原位`r`n- [ ] 代码块待办")
    )
    $collapseModel = Get-TaskCollapseModel $sinkInput
    $collapseOk = (
        $collapseModel.CompletedTasks.Count -eq 2 -and
        $collapseModel.CompletedTasks[0].TaskIndex -eq 0 -and
        $collapseModel.CompletedTasks[1].TaskIndex -eq 2
    )

    $rolledUp = Resolve-CollapsedWindowState -TargetCollapsed $true -CurrentHeight 310 -SavedExpandedHeight 280
    $rolledDown = Resolve-CollapsedWindowState -TargetCollapsed $false -CurrentHeight 42 -SavedExpandedHeight $rolledUp.ExpandedHeight
    $rollUpOk = ($rolledUp.WindowHeight -eq 42 -and $rolledUp.ExpandedHeight -eq 310 -and $rolledDown.WindowHeight -eq 310)
    $borderLowOp = Get-CardBorderVisualSpec -BackgroundOpacity 30 -IsHovered $false -TextTone 100
    $borderNormal = Get-CardBorderVisualSpec -BackgroundOpacity 92 -IsHovered $false -TextTone 100
    $borderHover = Get-CardBorderVisualSpec -BackgroundOpacity 92 -IsHovered $true -TextTone 100

    $baseDoc = "- [ ] 任务 A`n- [ ] 任务 B`n"
    $mergeAppend = Merge-ExternalMarkdownBody -BaseBody $baseDoc -LocalBody "- [ ] 任务 A`n- [ ] 任务 B`n- [ ] 本地新任务" -IncomingBody "- [ ] 任务 A`n- [ ] 任务 B`n- [ ] 外部工具追加任务`n" -LineEnding "`n"
    $mergeDisjoint = Merge-ExternalMarkdownBody -BaseBody $baseDoc -LocalBody "- [x] 任务 A`n- [ ] 任务 B`n" -IncomingBody "- [ ] 任务 A`n- [x] 任务 B`n- [ ] 外部顺手新增`n" -LineEnding "`n"
    $mergeConflict = Merge-ExternalMarkdownBody -BaseBody $baseDoc -LocalBody "- [ ] 任务 A（本地改）`n- [ ] 任务 B`n" -IncomingBody "- [ ] 任务 A（外部改）`n- [ ] 任务 B`n" -LineEnding "`n"
    $mergeEmptyNumbered = Merge-ExternalMarkdownBody -BaseBody "" -LocalBody "1. [ ] 本地编号待办" -IncomingBody "2. [ ] 外部编号待办`n" -LineEnding "`n"
    $mergeEmptyProse = Merge-ExternalMarkdownBody -BaseBody "" -LocalBody "本地自由段落" -IncomingBody "外部不同段落" -LineEnding "`n"

    # --- P0-3 普通笔记自有 YAML 属性保护验证 ---
    $normalNoteFm = "---`r`ntitle: 界面规范`r`ncolor: `"#2563EB`"`r`nwidth: 800`r`nheight: 600`r`n层级: 三级架构`r`n---`r`n`r`n"
    $normalStripped = Remove-StickyKeysFromFrontmatter -Frontmatter $normalNoteFm -LineEnding "`r`n"
    $normalSidecarFm = Format-FrontmatterForMetadataMode -ExistingFrontmatter $normalNoteFm -Mode "sidecar" -ColorHex "#FFF3A3" -PinMode "floating" -LineEnding "`r`n"
    $normalCompactFm = Format-FrontmatterForMetadataMode -ExistingFrontmatter $normalNoteFm -Mode "chinese-compact" -ColorHex "#FFF3A3" -PinMode "top" -LineEnding "`r`n"
    $normalParsedCfg = Parse-StickyConfig -Fm (Parse-StickyFrontmatter $normalNoteFm) -SidecarEntry ([ordered]@{ color = "#DFF5CF"; width = 360; height = 270 })
    $techOnlyFm = "---`r`ntitle: 旧版技术键笔记`r`nbackgroundOpacity: 85`r`ncolor: `"#FFF3A3`"`r`n---`r`n`r`n"
    $techOnlySidecarFm = Format-FrontmatterForMetadataMode -ExistingFrontmatter $techOnlyFm -Mode "sidecar" -LineEnding "`r`n"
    $normalNoteYamlProtected = (
        (-not $normalStripped.RemovedStickyKeys) -and
        ($normalSidecarFm -ceq $normalNoteFm) -and
        $normalCompactFm.Contains("桌面便签: true") -and
        $normalCompactFm.Contains('color: "#2563EB"') -and
        $normalCompactFm.Contains("width: 800") -and
        $normalCompactFm.Contains("height: 600") -and
        $normalCompactFm.Contains("层级: 三级架构") -and
        ($normalParsedCfg.Color -eq "#DFF5CF") -and
        ($normalParsedCfg.Width -eq 360) -and
        $techOnlySidecarFm.Contains("title: 旧版技术键笔记") -and
        (-not $techOnlySidecarFm.Contains("backgroundOpacity")) -and
        (-not $techOnlySidecarFm.Contains("color:"))
    )

    # --- P2 Upsert-StickyFrontmatter 仅匹配顶级 0 缩进键验证 ---
    $nestedFm = "---`r`ntheme:`r`n  color: `"#111111`"`r`n---`r`n`r`n"
    $nestedUpserted = Upsert-StickyFrontmatter $nestedFm @{ color = "#FFF3A3" } "`r`n"
    $upsertTopLevelOnlyVerified = (
        $nestedUpserted.Contains('  color: "#111111"') -and
        $nestedUpserted.Contains('color: "#FFF3A3"')
    )

    # --- P1-6 & P2 待办正则、Ctrl+Enter 列表、LF/CRLF 续行与 Tab 缩进宽度验证 ---
    $linkDoc = "- [A](https://example.com)`n- [x](https://example.com)`n- [ ] 真实待办`n"
    $linkSummary = Get-MarkdownTaskSummary $linkDoc
    $linkToggle = Toggle-MarkdownTaskByIndex $linkDoc 0 $true
    $linkSink = Invoke-SinkCompletedTasks $linkDoc
    $linkCollapse = Get-TaskCollapseModel $linkDoc
    $ceBullet = Invoke-TaskEditorCtrlEnter -Text "- foo" -CaretIndex 5
    $ceStar = Invoke-TaskEditorCtrlEnter -Text "  * bar" -CaretIndex 7
    $ceNum = Invoke-TaskEditorCtrlEnter -Text "1. baz" -CaretIndex 6
    $cePlain = Invoke-TaskEditorCtrlEnter -Text "plain" -CaretIndex 5
    $ceLink = Invoke-TaskEditorCtrlEnter -Text "- [A](https://example.com)" -CaretIndex 10
    $enterLf = Invoke-TaskEditorEnter -Text "- [ ] 第一项" -CaretIndex 9 -PreferredLineEnding "`n"
    $enterCrlf = Invoke-TaskEditorEnter -Text "- [ ] 第一项`r`n- [ ] 第二项" -CaretIndex 9 -PreferredLineEnding "`r`n"
    $enterNum = Invoke-TaskEditorEnter -Text "1. [ ] 编号项" -CaretIndex 10 -PreferredLineEnding "`n"
    $enterLink = Invoke-TaskEditorEnter -Text "- [A](https://example.com)" -CaretIndex 26 -PreferredLineEnding "`n"
    $tabWidthOk = ((Get-IndentVisualWidth "`t") -eq 2 -and (Get-IndentVisualWidth "`t ") -eq 3)
    $taskRegexAndShortcutsVerified = (
        $linkSummary.Total -eq 1 -and
        $linkSummary.Completed -eq 0 -and
        $linkToggle.Changed -and
        $linkToggle.Body.Contains("- [A](https://example.com)") -and
        $linkToggle.Body.Contains("- [x](https://example.com)") -and
        $linkToggle.Body.Contains("- [x] 真实待办") -and
        (-not $linkSink.Changed) -and
        $linkCollapse.CompletedTasks.Count -eq 0 -and
        ($ceBullet.Text -ceq "- [ ] foo") -and
        ($ceStar.Text -ceq "  * [ ] bar") -and
        ($ceNum.Text -ceq "1. [ ] baz") -and
        ($cePlain.Text -ceq "- [ ] plain") -and
        ($ceLink.Text -ceq "- [ ] [A](https://example.com)") -and
        $enterLf.Handled -and
        ($enterLf.Text -ceq "- [ ] 第一项`n- [ ] ") -and
        (-not $enterLf.Text.Contains("`r`n")) -and
        $enterCrlf.Handled -and
        ($enterCrlf.Text -ceq "- [ ] 第一项`r`n- [ ] `r`n- [ ] 第二项") -and
        $enterNum.Handled -and
        ($enterNum.Text -ceq "1. [ ] 编号项`n2. [ ] ") -and
        (-not $enterLink.Handled) -and
        $tabWidthOk
    )

    $icoAsset = Resolve-StickyAppIconAsset -ScriptDir $PSScriptRoot
    $script:AppIconAsset = $icoAsset
    $fallbackAsset = New-FallbackStickyIconAsset -Size 32
    $tray = New-StickyTrayController -Icon $icoAsset.DrawingIcon -HeadlessTest
    $trayHiddenInTest = (-not $tray.NotifyIcon.Visible)
    $trayMenuCount = $tray.MenuTitles.Count
    $trayHasOpenFolder = ($tray.MenuTitles -contains "打开便签所在文件夹")
    $trayTitleChinese = ($tray.NotifyIcon.Text -eq "桌面透明便签 · 独立常驻模式")
    Dispose-StickyTrayController $tray
    $trayDisposedOk = ($tray.Disposed -and (-not $tray.NotifyIcon.Visible))

    $allGeometriesValid = $true
    foreach ($key in $script:STICKY_VECTOR_PATHS.Keys) {
        $geom = [System.Windows.Media.Geometry]::Parse($script:STICKY_VECTOR_PATHS[$key])
        if ($null -eq $geom -or $geom.Bounds.IsEmpty) {
            $allGeometriesValid = $false
            break
        }
    }
    $pinIconsDistinct = (
        $script:STICKY_VECTOR_PATHS["pinFloating"] -ne $script:STICKY_VECTOR_PATHS["pinTop"] -and
        $script:STICKY_VECTOR_PATHS["pinTop"] -ne $script:STICKY_VECTOR_PATHS["pinDesktop"] -and
        $script:STICKY_VECTOR_PATHS["pinFloating"] -ne $script:STICKY_VECTOR_PATHS["pinDesktop"]
    )

    $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("sticky-monitor-test-" + [Guid]::NewGuid().ToString("N"))
    [void][System.IO.Directory]::CreateDirectory($tmpDir)
    $monitorDirectDetected = $false
    $monitorRenameDetected = $false
    $legacy14LineMigrationVerified = $false
    $cleanSidecarDirectoryScanVerified = $false
    $chineseCompactModeVerified = $false
    $semicolonPathPreserved = $false
    $isSta = ([System.Threading.Thread]::CurrentThread.GetApartmentState() -eq [System.Threading.ApartmentState]::STA)
    $wpfHeadlessWindowVerified = (-not $isSta)
    $sidecarNoDiskOverwriteVerified = (-not $isSta)
    $flushBoundsOnCloseVerified = (-not $isSta)
    $heldMutexesCleanedVerified = (-not $isSta)

    try {
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        $tmpNote = Join-Path $tmpDir "note.md"
        [System.IO.File]::WriteAllText($tmpNote, "- [ ] 初始`n", $utf8NoBom)
        $mon = New-Object StickyFileMonitor($tmpNote)
        try {
            Start-Sleep -Milliseconds 60
            [System.IO.File]::WriteAllText($tmpNote, "- [ ] 初始`n- [ ] 外部新增`n", $utf8NoBom)
            Start-Sleep -Milliseconds 120
            $monitorDirectDetected = $mon.ConsumeChanged()

            $tmpAtomic = Join-Path $tmpDir "note.md.tmp"
            [System.IO.File]::WriteAllText($tmpAtomic, "- [x] 初始`n- [ ] 外部新增`n- [ ] 原子替换`n", $utf8NoBom)
            [System.IO.File]::Delete($tmpNote)
            [System.IO.File]::Move($tmpAtomic, $tmpNote)
            Start-Sleep -Milliseconds 120
            $monitorRenameDetected = $mon.ConsumeChanged()
        } finally {
            $mon.Dispose()
        }

        # --- 验证 1 & 2：Vault 旁路 sticky-state.json 共享、工作便签.md 14 行旧版英文 YAML 无损净化与零 Frontmatter 目录批量扫描 ---
        $tmpVault = Join-Path $tmpDir "示例笔记库"
        $tmpPluginDir = Join-Path $tmpVault ".obsidian\plugins\sticky-popout-notes"
        [void][System.IO.Directory]::CreateDirectory($tmpPluginDir)

        # 预置另一张便签，验证保存时绝不覆盖或丢失其他便签记录
        $vaultStatePath = Join-Path $tmpPluginDir "sticky-state.json"
        [void](Upsert-StickyNoteSidecarState -StateFilePath $vaultStatePath -NoteKey "其他便签.md" -EntryPatch ([ordered]@{
            sticky = $true
            color = "#FFD9E6"
            pinMode = "top"
        }))

        $workNoteBody = "- [x] 整理本周周报`r`n- [ ] 核对发布清单`r`n"
        $workNote14Yaml = (@(
            "---",
            "sticky: true",
            'color: "#FFF3A3"',
            "backgroundOpacity: 92",
            "textTone: 100",
            "textOpacity: 100",
            'textColor: "#111111"',
            "useTransparentWindow: true",
            'pinMode: "floating"',
            "transparentAlwaysOnTop: false",
            "windowOpacity: 100",
            "width: 374",
            "height: 312",
            "x: 2301",
            "y: 59",
            "---",
            ""
        ) -join "`r`n") + "`r`n" + $workNoteBody

        $workNotePath = Join-Path $tmpVault "工作便签.md"
        $taggedNotePath = Join-Path $tmpVault "带标签便签.md"
        $normalNotePath = Join-Path $tmpVault "普通笔记.md"
        [System.IO.File]::WriteAllText($workNotePath, $workNote14Yaml, $utf8NoBom)
        [System.IO.File]::WriteAllText($taggedNotePath, "---`r`ntags:`r`n  - 工作`r`n  - 清单`r`nsticky: true`r`ncolor: `"#D9EFFF`"`r`nx: 420`r`ny: 180`r`n---`r`n`r`n- [ ] 保留自定义标签`r`n", $utf8NoBom)
        [System.IO.File]::WriteAllText($normalNotePath, "# 普通笔记`r`n不应被识别为桌面便签`r`n", $utf8NoBom)

        if ($isSta) {
            $script:InHeadlessWindowTest = $true
            $wWork = New-StickyNoteWindow -FilePath $workNotePath
            $wTagged = New-StickyNoteWindow -FilePath $taggedNotePath
            try {
                # 关闭窗口触发 FlushAllPending -> 自动将 14 行英文 YAML 迁移写入 sticky-state.json 并剥离为 100% 纯净正文
                $wWork.Close()
                $wWork = $null
                $wTagged.Close()
                $wTagged = $null
            } finally {
                if ($null -ne $wWork) { $wWork.Close() }
                if ($null -ne $wTagged) { $wTagged.Close() }
                $script:InHeadlessWindowTest = $false
            }
        } else {
            $locW = Resolve-StickyStateLocation -MarkdownFilePath $workNotePath
            $spW = Split-StickyMarkdown $workNote14Yaml
            $cfgW = Parse-StickyConfig -Fm (Parse-StickyFrontmatter $spW.Frontmatter) -SidecarEntry $null
            [void](Upsert-StickyNoteSidecarState -StateFilePath $locW.StateFilePath -NoteKey $locW.NoteKey -EntryPatch ([ordered]@{
                sticky = $true
                color = $cfgW.Color
                backgroundOpacity = $cfgW.BackgroundOpacity
                textTone = $cfgW.TextTone
                pinMode = $cfgW.PinMode
                width = $cfgW.Width
                height = $cfgW.Height
                x = $cfgW.X
                y = $cfgW.Y
            }))
            $cleanFmW = Format-FrontmatterForMetadataMode -ExistingFrontmatter $spW.Frontmatter -Mode "sidecar" -ColorHex $cfgW.Color -PinMode $cfgW.PinMode -LineEnding $spW.LineEnding
            [System.IO.File]::WriteAllText($workNotePath, ($spW.Bom + $cleanFmW + $spW.Body), $utf8NoBom)

            $rawT = [System.IO.File]::ReadAllText($taggedNotePath, [System.Text.Encoding]::UTF8)
            $spT = Split-StickyMarkdown $rawT
            $locT = Resolve-StickyStateLocation -MarkdownFilePath $taggedNotePath
            $cfgT = Parse-StickyConfig -Fm (Parse-StickyFrontmatter $spT.Frontmatter) -SidecarEntry $null
            [void](Upsert-StickyNoteSidecarState -StateFilePath $locT.StateFilePath -NoteKey $locT.NoteKey -EntryPatch ([ordered]@{ sticky = $true; color = $cfgT.Color; x = $cfgT.X; y = $cfgT.Y }))
            $cleanFmT = Format-FrontmatterForMetadataMode -ExistingFrontmatter $spT.Frontmatter -Mode "sidecar" -ColorHex $cfgT.Color -PinMode $cfgT.PinMode -LineEnding $spT.LineEnding
            [System.IO.File]::WriteAllText($taggedNotePath, ($spT.Bom + $cleanFmT + $spT.Body), $utf8NoBom)
        }

        $cleanedWorkDisk = [System.IO.File]::ReadAllText($workNotePath, [System.Text.Encoding]::UTF8)
        $cleanedTaggedDisk = [System.IO.File]::ReadAllText($taggedNotePath, [System.Text.Encoding]::UTF8)
        $savedWorkEntry = Get-StickyNoteSidecarEntry -StateFilePath $vaultStatePath -NoteKey "工作便签.md"
        $savedOtherEntry = Get-StickyNoteSidecarEntry -StateFilePath $vaultStatePath -NoteKey "其他便签.md"

        $legacy14LineMigrationVerified = (
            ($cleanedWorkDisk -ceq $workNoteBody) -and
            (-not $cleanedWorkDisk.Contains("---")) -and
            $cleanedTaggedDisk.Contains("tags:") -and
            $cleanedTaggedDisk.Contains("  - 工作") -and
            (-not $cleanedTaggedDisk.Contains("sticky:")) -and
            (-not $cleanedTaggedDisk.Contains("x: 420")) -and
            $cleanedTaggedDisk.EndsWith("- [ ] 保留自定义标签`r`n") -and
            ($null -ne $savedWorkEntry) -and
            ([bool](Get-PsObjectPropValue $savedWorkEntry "sticky") -eq $true) -and
            ([string](Get-PsObjectPropValue $savedWorkEntry "color") -eq "#FFF3A3") -and
            ([int](Get-PsObjectPropValue $savedWorkEntry "backgroundOpacity") -eq 92) -and
            ([int](Get-PsObjectPropValue $savedWorkEntry "textTone") -eq 100) -and
            ([string](Get-PsObjectPropValue $savedWorkEntry "pinMode") -eq "floating") -and
            ([int](Get-PsObjectPropValue $savedWorkEntry "width") -eq 374) -and
            ([int](Get-PsObjectPropValue $savedWorkEntry "height") -eq 312) -and
            ([int](Get-PsObjectPropValue $savedWorkEntry "x") -eq 2301) -and
            ([int](Get-PsObjectPropValue $savedWorkEntry "y") -eq 59) -and
            ($null -ne $savedOtherEntry) -and
            ([string](Get-PsObjectPropValue $savedOtherEntry "color") -eq "#FFD9E6")
        )

        # 更新 sticky-state.json 中工作便签的颜色为薄荷绿，验证对零 Frontmatter 纯净 .md 目录批量扫描与外观加载
        [void](Upsert-StickyNoteSidecarState -StateFilePath $vaultStatePath -NoteKey "工作便签.md" -EntryPatch ([ordered]@{
            color = "#DFF5CF"
            pinMode = "desktop"
        }))
        $scannedFiles = @(Resolve-StickyMarkdownFiles -InputPaths @($tmpVault))
        $reloadedEntry = Get-StickyNoteSidecarEntry -StateFilePath $vaultStatePath -NoteKey "工作便签.md"
        $reloadedCfg = Parse-StickyConfig -Fm (Parse-StickyFrontmatter ((Split-StickyMarkdown $cleanedWorkDisk).Frontmatter)) -SidecarEntry $reloadedEntry
        $cleanSidecarDirectoryScanVerified = (
            ($scannedFiles -contains ([System.IO.Path]::GetFullPath($workNotePath))) -and
            ($scannedFiles -contains ([System.IO.Path]::GetFullPath($taggedNotePath))) -and
            (-not ($scannedFiles -contains ([System.IO.Path]::GetFullPath($normalNotePath)))) -and
            ($reloadedCfg.Color -eq "#DFF5CF") -and
            ($reloadedCfg.PinMode -eq "desktop") -and
            ($reloadedCfg.Width -eq 374) -and
            ($reloadedCfg.X -eq 2301)
        )

        # --- 验证 3：中文属性模式（桌面便签: true、窗口层级: 贴桌面 等）解析与序列化 ---
        $cnSample = "---`r`n桌面便签: true`r`n便签配色: 天空蓝`r`n背景不透明度: 80`r`n文字色调: -90`r`n窗口层级: 贴桌面`r`n正文字号: 17`r`n正文行距: 1.8`r`n已完成待办: 折叠收纳`r`n---`r`n`r`n- [ ] 中文属性测试`r`n"
        $cnSplit = Split-StickyMarkdown $cnSample
        $cnFmMap = Parse-StickyFrontmatter $cnSplit.Frontmatter
        $cnHasFlag = Test-HasStickyFrontmatterFlag $cnFmMap
        $cnCfg = Parse-StickyConfig -Fm $cnFmMap -SidecarEntry $null

        $dataJsonPath = Join-Path $tmpPluginDir "data.json"
        [System.IO.File]::WriteAllText($dataJsonPath, '{"noteMetadataMode":"chinese-compact","stickyNotesFolder":"便签目录"}', $utf8NoBom)
        $detectedMetaMode = Get-VaultNoteMetadataMode -DataFilePath $dataJsonPath
        $detectedDefaultFolder = Get-VaultDefaultFolder -VaultRoot $tmpVault
        $cnSerializedFm = Format-FrontmatterForMetadataMode `
            -ExistingFrontmatter $cnSplit.Frontmatter `
            -Mode $detectedMetaMode `
            -ColorHex $cnCfg.Color `
            -PinMode $cnCfg.PinMode `
            -LineEnding "`r`n"
        $chineseCompactModeVerified = (
            $cnHasFlag -and
            ($cnCfg.Color -eq "#D9EFFF") -and
            ($cnCfg.BackgroundOpacity -eq 80) -and
            ($cnCfg.TextTone -eq -90) -and
            ($cnCfg.PinMode -eq "desktop") -and
            ($cnCfg.FontSize -eq 17) -and
            ([Math]::Abs($cnCfg.LineHeight - 1.8) -lt 0.001) -and
            ($cnCfg.CompletedTaskMode -eq "collapse") -and
            ($detectedMetaMode -eq "chinese-compact") -and
            ($detectedDefaultFolder -eq "便签目录") -and
            $cnSerializedFm.Contains("桌面便签: true") -and
            $cnSerializedFm.Contains('便签配色: "#D9EFFF"') -and
            $cnSerializedFm.Contains("窗口层级: 贴桌面") -and
            (-not $cnSerializedFm.Contains("backgroundOpacity")) -and
            (-not $cnSerializedFm.Contains("背景不透明度")) -and
            (-not $cnSerializedFm.Contains("pinMode"))
        )

        # --- 验证 4：含分号 ';' 的路径直传不被误拆分，同时兼容旧版分号拼接 ---
        $semiDir = Join-Path $tmpDir "dir;semi"
        [void][System.IO.Directory]::CreateDirectory($semiDir)
        $semiFile1 = Join-Path $semiDir "note;one.md"
        $semiFile2 = Join-Path $semiDir "note;two.md"
        $plainFile1 = Join-Path $tmpDir "plain1.md"
        $plainFile2 = Join-Path $tmpDir "plain2.md"
        [System.IO.File]::WriteAllText($semiFile1, "- [ ] 分号路径一`n", $utf8NoBom)
        [System.IO.File]::WriteAllText($semiFile2, "- [ ] 分号路径二`n", $utf8NoBom)
        [System.IO.File]::WriteAllText($plainFile1, "- [ ] 旧兼容一`n", $utf8NoBom)
        [System.IO.File]::WriteAllText($plainFile2, "- [ ] 旧兼容二`n", $utf8NoBom)
        $resolvedSemi = @(Resolve-StickyMarkdownFiles -InputPaths @($semiFile1, $semiFile2))
        $resolvedLegacyJoin = @(Resolve-StickyMarkdownFiles -InputPaths @("$plainFile1;$plainFile2"))
        $semicolonPathPreserved = (
            $resolvedSemi.Count -eq 2 -and
            ($resolvedSemi -contains ([System.IO.Path]::GetFullPath($semiFile1))) -and
            ($resolvedSemi -contains ([System.IO.Path]::GetFullPath($semiFile2))) -and
            $resolvedLegacyJoin.Count -eq 2 -and
            ($resolvedLegacyJoin -contains ([System.IO.Path]::GetFullPath($plainFile1))) -and
            ($resolvedLegacyJoin -contains ([System.IO.Path]::GetFullPath($plainFile2)))
        )

        # STA 模式下额外在内存中实例化未 Show() 的隐藏 WPF 窗口，验证 XAML 模板、24 色卡与事件闭包多窗隔离、P0-4 防覆写竞态、FlushAllPending 刷盘坐标及 Mutex 清理
        if ($isSta) {
            $script:InHeadlessWindowTest = $true
            $n1 = Join-Path $tmpDir "win1.md"
            $n2 = Join-Path $tmpDir "win2.md"
            $nRace = Join-Path $tmpDir "race-clean.md"
            [System.IO.File]::WriteAllText($n1, "---`r`nsticky: true`r`ncompletedTaskMode: `"collapse`"`r`nheight: 290`r`n---`r`n- [ ] 待办一`r`n- [x] 已完成项`r`n", $utf8NoBom)
            [System.IO.File]::WriteAllText($n2, "---`r`nsticky: true`r`npinMode: `"floating`"`r`nheight: 260`r`n---`r`n- [ ] 待办二`r`n", $utf8NoBom)
            [System.IO.File]::WriteAllText($nRace, "- [ ] 初始任务`n", $utf8NoBom)
            $nRaceLoc = Resolve-StickyStateLocation -MarkdownFilePath $nRace
            [void](Upsert-StickyNoteSidecarState -StateFilePath $nRaceLoc.StateFilePath -NoteKey $nRaceLoc.NoteKey -EntryPatch ([ordered]@{
                sticky = $true
                color = "#FFF3A3"
                width = 340
                height = 280
                expandedHeight = 280
                x = 120
                y = 140
            }))

            $w1 = New-StickyNoteWindow -FilePath $n1
            $w2 = New-StickyNoteWindow -FilePath $n2
            $wRace = New-StickyNoteWindow -FilePath $nRace
            try {
                $clickEvt = [System.Windows.Controls.Primitives.ButtonBase]::ClickEvent
                $w1.FindName("BtnCollapse").RaiseEvent((New-Object System.Windows.RoutedEventArgs($clickEvt)))
                $collapsedH = [int][Math]::Round($w1.Height)
                $w2UntouchedH = [int][Math]::Round($w2.Height)

                $n1Loc = Resolve-StickyStateLocation -MarkdownFilePath $n1
                $n1SidecarCollapsed = [bool](Get-PsObjectPropValue (Get-StickyNoteSidecarEntry -StateFilePath $n1Loc.StateFilePath -NoteKey $n1Loc.NoteKey) "collapsed")
                $n1MarkdownPurified = (-not ([System.IO.File]::ReadAllText($n1, [System.Text.Encoding]::UTF8)).Contains("collapsed:"))

                $w1.FindName("BtnCollapse").RaiseEvent((New-Object System.Windows.RoutedEventArgs($clickEvt)))
                $restoredH = [int][Math]::Round($w1.Height)

                $w2.FindName("BtnPin").RaiseEvent((New-Object System.Windows.RoutedEventArgs($clickEvt)))
                $n2Loc = Resolve-StickyStateLocation -MarkdownFilePath $n2
                $n2SidecarTop = ([string](Get-PsObjectPropValue (Get-StickyNoteSidecarEntry -StateFilePath $n2Loc.StateFilePath -NoteKey $n2Loc.NoteKey) "pinMode") -eq "top")
                $n2MarkdownPurified = (-not ([System.IO.File]::ReadAllText($n2, [System.Text.Encoding]::UTF8)).Contains("pinMode:"))

                $w2.FindName("BtnMode").RaiseEvent((New-Object System.Windows.RoutedEventArgs($clickEvt)))
                $editVisible = ($w2.FindName("EditBox").Visibility -eq [System.Windows.Visibility]::Visible)
                $swatchesBuilt = ($w1.FindName("SwatchGrid").Children.Count -eq 24)
                $winTitleChinese = $w1.Title.StartsWith("桌面便签 · ")

                # P0-4 外部覆写竞态验证：外部先改 .md，随后窗口仅保存外观/坐标，绝不得拿旧内存正文覆盖 .md 或重置外部监控器
                $raceCtx = $wRace.Tag
                $raceCtx.State.IsReady = $true
                $externalNewText = "- [ ] 初始任务`n- [ ] 外部刚追加任务`n"
                Start-Sleep -Milliseconds 40
                [System.IO.File]::WriteAllText($nRace, $externalNewText, $utf8NoBom)
                Start-Sleep -Milliseconds 80

                $raceCtx.State.Color = "#D9EFFF"
                $appPatch = & $raceCtx.BuildAppearancePatch $raceCtx
                & $raceCtx.SaveMetadataChange $raceCtx $appPatch "外观已保存"
                & $raceCtx.SaveSidecarStateOnly $raceCtx @{ x = 410; y = 220; width = 360; height = 290; expandedHeight = 290; collapsed = $false } ""

                $diskAfterSidecarSave = [System.IO.File]::ReadAllText($nRace, [System.Text.Encoding]::UTF8)
                $monitorStillFlagged = $raceCtx.FileMonitor.ConsumeChanged()
                $raceSidecarAfter = Get-StickyNoteSidecarEntry -StateFilePath $nRaceLoc.StateFilePath -NoteKey $nRaceLoc.NoteKey
                $sidecarNoDiskOverwriteVerified = (
                    ($diskAfterSidecarSave -ceq $externalNewText) -and
                    $monitorStillFlagged -and
                    ([string](Get-PsObjectPropValue $raceSidecarAfter "color") -eq "#D9EFFF") -and
                    ([int](Get-PsObjectPropValue $raceSidecarAfter "x") -eq 410) -and
                    ([int](Get-PsObjectPropValue $raceSidecarAfter "y") -eq 220)
                )

                # P1-5 FlushAllPending 关窗前 500ms 拖窗坐标必刷盘验证
                $wRace.Left = 612
                $wRace.Top = 248
                $raceCtx.State.Width = 392
                $raceCtx.State.ExpandedHeight = 336
                $raceCtx.State.Collapsed = $false
                $raceCtx.BoundsTimer.Start()
                $wRace.Close()
                $wRace = $null

                $raceSidecarFlushed = Get-StickyNoteSidecarEntry -StateFilePath $nRaceLoc.StateFilePath -NoteKey $nRaceLoc.NoteKey
                $diskAfterClose = [System.IO.File]::ReadAllText($nRace, [System.Text.Encoding]::UTF8)
                $flushBoundsOnCloseVerified = (
                    ($diskAfterClose -ceq $externalNewText) -and
                    ([int](Get-PsObjectPropValue $raceSidecarFlushed "x") -eq 612) -and
                    ([int](Get-PsObjectPropValue $raceSidecarFlushed "y") -eq 248) -and
                    ([int](Get-PsObjectPropValue $raceSidecarFlushed "width") -eq 392) -and
                    ([int](Get-PsObjectPropValue $raceSidecarFlushed "height") -eq 336) -and
                    ([int](Get-PsObjectPropValue $raceSidecarFlushed "expandedHeight") -eq 336)
                )

                $wpfHeadlessWindowVerified = (
                    $collapsedH -eq 42 -and
                    $w2UntouchedH -eq 260 -and
                    $n1SidecarCollapsed -and
                    $n1MarkdownPurified -and
                    $restoredH -eq 290 -and
                    $n2SidecarTop -and
                    $n2MarkdownPurified -and
                    $editVisible -and
                    $swatchesBuilt -and
                    $winTitleChinese -and
                    ($null -ne $w1.Icon)
                )
            } finally {
                if ($null -ne $w1) { $w1.Close() }
                if ($null -ne $w2) { $w2.Close() }
                if ($null -ne $wRace) { $wRace.Close() }
                $script:InHeadlessWindowTest = $false
            }

            # 验证全部窗口关闭后 $script:HeldMutexes 同步释放清空，且同一文件可立刻重新建窗
            $heldCountAfterClose = $script:HeldMutexes.Count
            $script:InHeadlessWindowTest = $true
            $wReopen = New-StickyNoteWindow -FilePath $nRace
            $reopenAcquired = ($null -ne $wReopen)
            if ($null -ne $wReopen) { $wReopen.Close() }
            $script:InHeadlessWindowTest = $false
            $heldMutexesCleanedVerified = ($heldCountAfterClose -eq 0 -and $reopenAcquired -and $script:HeldMutexes.Count -eq 0)
        }
    } finally {
        $icoAsset.DrawingIcon.Dispose()
        $fallbackAsset.DrawingIcon.Dispose()
        try { Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}
    }

    $smartMergeOk = (
        $mergeAppend.Status -eq "auto_merged" -and
        $mergeAppend.MergedBody.Contains("- [ ] 本地新任务") -and
        $mergeAppend.MergedBody.Contains("- [ ] 外部工具追加任务") -and
        $mergeDisjoint.Status -eq "auto_merged" -and
        $mergeDisjoint.MergedBody.Contains("- [x] 任务 A") -and
        $mergeDisjoint.MergedBody.Contains("- [x] 任务 B") -and
        $mergeDisjoint.MergedBody.Contains("- [ ] 外部顺手新增") -and
        $mergeConflict.Status -eq "conflict" -and
        $mergeConflict.SummaryText.Length -gt 0 -and
        $mergeEmptyNumbered.Status -eq "auto_merged" -and
        $mergeEmptyProse.Status -eq "conflict"
    )

    $icoOk = (
        $icoAsset.Source -eq "ico-file" -and
        $icoAsset.FrameCount -ge 3 -and
        $null -ne $icoAsset.WpfIcon -and
        $fallbackAsset.Source -eq "gdi-fallback" -and
        $null -ne $fallbackAsset.WpfIcon
    )

    $newFieldsOk = (
        $cfg.FontSize -eq 16 -and
        $cfg.LineHeight -eq 1.75 -and
        $cfg.CompletedTaskMode -eq "sink" -and
        ($cfg.AutoPreviewOnBlur -eq $false) -and
        ($cfg.Collapsed -eq $true) -and
        $cfg.Height -eq 42 -and
        $cfg.ExpandedHeight -eq 320 -and
        $upserted.Contains("lineHeight: 1.65")
    )

    $edgeSnapOk = (
        $snapHit.SnappedX -and $snapHit.X -eq 0 -and
        $snapHit.SnappedY -and $snapHit.Y -eq 800 -and
        (-not $snapMiss.SnappedX) -and (-not $snapMiss.SnappedY)
    )

    $borderEnhanceOk = ($borderLowOp.Enhanced -and (-not $borderNormal.Enhanced) -and $borderHover.Enhanced)
    $trayAllOk = ($trayHiddenInTest -and $trayMenuCount -eq 6 -and $trayHasOpenFolder -and $trayTitleChinese -and $trayDisposedOk)

    $report = [ordered]@{
        ok = (
            $cfg.Color -eq "#D9EFFF" -and
            $cfg.BackgroundOpacity -eq 85 -and
            $cfg.PinMode -eq "desktop" -and
            $ctrl.HiddenBlocks.Count -eq 1 -and
            $toggled.Changed -and
            $toggled.Body.Contains("- [x] 第二项") -and
            $toggled.Body.Contains("- [ ] 代码块内不该被改") -and
            $summary.Total -eq 2 -and
            $summary.Completed -eq 1 -and
            $upserted.Contains("x: 120") -and
            $desktopOwner -ne 0 -and
            (-not $negKept.Clamped) -and
            $negKept.X -eq -1200 -and
            $offRescued.Clamped -and
            $offRescued.X -le 1556 -and
            $monitorDirectDetected -and
            $monitorRenameDetected -and
            $script:STICKY_PRESET_COLORS.Count -eq 24 -and
            $newFieldsOk -and
            $sinkOrderOk -and
            $collapseOk -and
            $rollUpOk -and
            $edgeSnapOk -and
            $borderEnhanceOk -and
            $smartMergeOk -and
            $icoOk -and
            $trayAllOk -and
            $allGeometriesValid -and
            $pinIconsDistinct -and
            $wpfHeadlessWindowVerified -and
            $legacy14LineMigrationVerified -and
            $cleanSidecarDirectoryScanVerified -and
            $chineseCompactModeVerified -and
            $normalNoteYamlProtected -and
            $upsertTopLevelOnlyVerified -and
            $taskRegexAndShortcutsVerified -and
            $semicolonPathPreserved -and
            $sidecarNoDiskOverwriteVerified -and
            $flushBoundsOnCloseVerified -and
            $heldMutexesCleanedVerified
        )
        desktopOwnerFound = ($desktopOwner -ne 0)
        pinModeParsed = $cfg.PinMode
        hiddenControlBlocks = $ctrl.HiddenBlocks.Count
        secondTaskToggled = $toggled.Body.Contains("- [x] 第二项")
        codeBlockUntouched = $toggled.Body.Contains("- [ ] 代码块内不该被改")
        taskSummary = "$($summary.Completed)/$($summary.Total)"
        negativeCoordsKept = (-not $negKept.Clamped)
        offscreenRescued = $offRescued.Clamped
        monitorDirectDetected = $monitorDirectDetected
        monitorRenameDetected = $monitorRenameDetected
        presetColorsCount = $script:STICKY_PRESET_COLORS.Count
        newConfigFieldsParsed = $newFieldsOk
        lowOpacityBorderEnhanced = $borderEnhanceOk
        taskSinkVerified = $sinkOrderOk
        taskCollapsePartitionVerified = $collapseOk
        rollUpCollapseVerified = $rollUpOk
        edgeSnapVerified = $edgeSnapOk
        smartMergeConcurrentAppend = ($mergeAppend.Status -eq "auto_merged")
        smartMergeDisjointLineEdit = ($mergeDisjoint.Status -eq "auto_merged")
        smartMergeTrueConflict = ($mergeConflict.Status -eq "conflict" -and $mergeConflict.SummaryText.Length -gt 0)
        icoAndFallbackVerified = $icoOk
        icoFrameCount = $icoAsset.FrameCount
        trayControllerLifecycleVerified = $trayAllOk
        vectorIconsParsed = ($allGeometriesValid -and $pinIconsDistinct)
        wpfHeadlessWindowVerified = $wpfHeadlessWindowVerified
        legacy14LineMigrationVerified = $legacy14LineMigrationVerified
        cleanSidecarDirectoryScanVerified = $cleanSidecarDirectoryScanVerified
        chineseCompactModeVerified = $chineseCompactModeVerified
        normalNoteYamlProtected = $normalNoteYamlProtected
        upsertTopLevelOnlyVerified = $upsertTopLevelOnlyVerified
        taskRegexAndShortcutsVerified = $taskRegexAndShortcutsVerified
        semicolonPathPreserved = $semicolonPathPreserved
        sidecarNoDiskOverwriteVerified = $sidecarNoDiskOverwriteVerified
        flushBoundsOnCloseVerified = $flushBoundsOnCloseVerified
        heldMutexesCleanedVerified = $heldMutexesCleanedVerified
    }
    Write-Output ($report | ConvertTo-Json -Compress)
    if ($report.ok) { exit 0 } else { exit 1 }
}

# --- 无头跨端互操作校验入口（供自动化测试直接通过 -File 调用，不弹窗、不抢焦点） ---
if ($HeadlessVerifyPath) {
    $script:InHeadlessWindowTest = $true
    $script:AppIconAsset = Resolve-StickyAppIconAsset -ScriptDir $PSScriptRoot
    try {
        $hvInputs = New-Object System.Collections.Generic.List[string]
        if ($HeadlessVerifyPath -ne "--from-args") {
            $hvInputs.Add($HeadlessVerifyPath)
        }
        if ($NotePaths) { $hvInputs.Add($NotePaths) }
        if ($null -ne $ExtraArgs) {
            foreach ($ea in $ExtraArgs) {
                if ($ea -and (-not $ea.StartsWith("-"))) {
                    $hvInputs.Add($ea)
                }
            }
        }
        $resolvedTargets = @(Resolve-StickyMarkdownFiles -InputPaths $hvInputs.ToArray())
        $syncedNotes = New-Object System.Collections.Generic.List[object]
        foreach ($tf in $resolvedTargets) {
            $hw = New-StickyNoteWindow -FilePath $tf
            if ($null -ne $hw) {
                try {
                    $st = $hw.Tag.State
                    & $hw.Tag.SaveMetadataChange $hw.Tag $null ""
                    $syncedNotes.Add([ordered]@{
                        filePath = $tf
                        noteKey = $st.NoteKey
                        color = $st.Color
                        pinMode = $st.PinMode
                        fontSize = $st.FontSize
                        width = $st.Width
                        height = $st.Height
                        x = $st.X
                        y = $st.Y
                    })
                } finally {
                    $hw.Close()
                }
            }
        }
        $outPayload = [ordered]@{
            ok = $true
            defaultNotesDir = $DefaultNotesDir
            targets = $resolvedTargets
            notes = $syncedNotes.ToArray()
        }
        Write-Output ($outPayload | ConvertTo-Json -Depth 6 -Compress)
        exit 0
    } finally {
        $script:InHeadlessWindowTest = $false
        if ($null -ne $script:AppIconAsset -and $null -ne $script:AppIconAsset.DrawingIcon) {
            $script:AppIconAsset.DrawingIcon.Dispose()
        }
    }
}

# --- 解析启动目标文件或文件夹列表（支持 -NotePaths / -Path / 独立位置参数与目录批量扫描） ---
$rawInputItems = New-Object System.Collections.Generic.List[string]
if ($NotePaths) { $rawInputItems.Add($NotePaths) }
if ($null -ne $ExtraArgs) {
    foreach ($ea in $ExtraArgs) {
        if ($ea -and (-not $ea.StartsWith("-"))) {
            $rawInputItems.Add($ea)
        }
    }
}

$firstExplicitDirectory = ""
foreach ($candDir in (Expand-StickyInputPathItems -InputPaths $rawInputItems.ToArray())) {
    if ($candDir -and (Test-Path -LiteralPath $candDir -PathType Container)) {
        $firstExplicitDirectory = (Resolve-Path -LiteralPath $candDir).Path
        break
    }
}

$targetFiles = @(Resolve-StickyMarkdownFiles -InputPaths $rawInputItems.ToArray())

if ($targetFiles.Count -eq 0 -and (-not $firstExplicitDirectory)) {
    exit 0
}

$script:AppIconAsset = Resolve-StickyAppIconAsset -ScriptDir $PSScriptRoot
$script:ActiveNotesDirectory = if ($DefaultNotesDir -and (Test-Path -LiteralPath $DefaultNotesDir -PathType Container)) {
    (Resolve-Path -LiteralPath $DefaultNotesDir).Path
} elseif ($firstExplicitDirectory) {
    $firstExplicitDirectory
} else {
    [System.IO.Path]::GetDirectoryName($targetFiles[0])
}

# --- 注册礼貌全局快捷键（若已被其他应用占用则静默降级绝不报错） ---
function Initialize-GlobalHotkeys {
    try {
        $params = New-Object System.Windows.Interop.HwndSourceParameters("StickyPopoutNotesHotkeySink")
        $params.Width = 0
        $params.Height = 0
        $params.ParentWindow = [StickyDesktopNative]::HWND_MESSAGE
        $src = New-Object System.Windows.Interop.HwndSource($params)
        $script:HotkeyHwndSource = $src

        $mods = [uint32]([StickyDesktopNative]::MOD_CONTROL -bor [StickyDesktopNative]::MOD_ALT -bor [StickyDesktopNative]::MOD_SHIFT -bor [StickyDesktopNative]::MOD_NOREPEAT)
        # ID 9101: Ctrl+Alt+Shift+N -> 新建独立桌面便签
        if ([StickyDesktopNative]::RegisterHotKey($src.Handle, 9101, $mods, 0x4E)) {
            $script:RegisteredHotkeyIds.Add(9101)
        }
        # ID 9102: Ctrl+Alt+Shift+S -> 一键显示/隐藏全部独立桌面便签
        if ([StickyDesktopNative]::RegisterHotKey($src.Handle, 9102, $mods, 0x53)) {
            $script:RegisteredHotkeyIds.Add(9102)
        }

        $hook = [System.Windows.Interop.HwndSourceHook]{
            param([IntPtr]$hwnd, [int]$msg, [IntPtr]$wParam, [IntPtr]$lParam, [ref]$handled)
            if ($msg -eq [StickyDesktopNative]::WM_HOTKEY) {
                $id = $wParam.ToInt32()
                if ($id -eq 9101) {
                    $handled.Value = $true
                    New-StandaloneStickyNoteFileAndOpen
                } elseif ($id -eq 9102) {
                    $handled.Value = $true
                    Toggle-AllStickyWindowsVisibility
                }
            }
            return [IntPtr]::Zero
        }
        $src.AddHook($hook)
    } catch {
        # 静默降级，不影响便签主功能
    }
}

# --- 启动 WPF 应用主循环、单实例系统托盘与便签窗口 ---
$script:WpfApp = New-Object System.Windows.Application
$script:WpfApp.ShutdownMode = [System.Windows.ShutdownMode]::OnExplicitShutdown
$script:WpfApp.Add_Exit({
    Stop-StickyApplication
})
[System.AppDomain]::CurrentDomain.add_ProcessExit({
    if ($null -ne $script:TrayController) {
        Dispose-StickyTrayController $script:TrayController
    }
})

if ($targetFiles.Count -gt 0) {
    foreach ($file in $targetFiles) {
        $w = New-StickyNoteWindow -FilePath $file
        if ($null -ne $w) {
            $w.Show()
        }
    }
} elseif ($firstExplicitDirectory) {
    # 当通过桌面快捷方式传入了有效库文件夹但库内尚无已标记桌面便签时，自动新建并打开首张纯净桌面便签
    New-StandaloneStickyNoteFileAndOpen
}

if ($script:WindowRecords.Count -gt 0) {
    $script:TrayController = New-StickyTrayController `
        -Icon $script:AppIconAsset.DrawingIcon `
        -OnShowAll { Show-AllStickyWindows } `
        -OnHideAll { Hide-AllStickyWindows } `
        -OnCreateNew { New-StandaloneStickyNoteFileAndOpen } `
        -OnToggleAllLayer { Toggle-AllStickyWindowsPinLayer } `
        -OnOpenFolder { Open-ActiveNotesFolder } `
        -OnExitAll { Stop-StickyApplication } `
        -OnDoubleClick { Toggle-AllStickyWindowsVisibility }

    Initialize-GlobalHotkeys
    [void]$script:WpfApp.Run()
} else {
    Stop-StickyApplication
}
