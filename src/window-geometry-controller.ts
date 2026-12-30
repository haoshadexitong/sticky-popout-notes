import {
  COLLAPSED_WINDOW_HEIGHT,
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  DEFAULT_X,
  DEFAULT_Y,
  MIN_COLLAPSED_WINDOW_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  type TransparentWindowBounds
} from "./types";

export type WindowGeometryInteractionPhase =
  | "idle"
  | "dragging"
  | "resizing"
  | "collapsing"
  | "programmatic";

export interface StickyWindowGeometryInit {
  x?: number;
  y?: number;
  width?: number;
  expandedHeight?: number;
  collapsed?: boolean;
}

function clampLogicalWidth(width: unknown, fallback = DEFAULT_WIDTH): number {
  if (width === undefined || width === null || width === "") {
    return Math.max(MIN_WINDOW_WIDTH, Math.round(fallback));
  }
  const num = Number(width);
  if (!Number.isFinite(num)) {
    return Math.max(MIN_WINDOW_WIDTH, Math.round(fallback));
  }
  return Math.max(MIN_WINDOW_WIDTH, Math.round(num));
}

function clampExpandedHeight(height: unknown, fallback = DEFAULT_HEIGHT): number {
  if (height === undefined || height === null || height === "") {
    return Math.max(MIN_WINDOW_HEIGHT, Math.round(fallback));
  }
  const num = Number(height);
  if (!Number.isFinite(num)) {
    return Math.max(MIN_WINDOW_HEIGHT, Math.round(fallback));
  }
  return Math.max(MIN_WINDOW_HEIGHT, Math.round(num));
}

function normalizeCoord(coord: unknown, fallback: number): number {
  const num = Number(coord);
  return Number.isFinite(num) ? Math.round(num) : Math.round(fallback);
}

/**
 * 便签窗口权威逻辑几何状态机（Authoritative Logical Geometry State Machine）：
 *
 * 设计目的：
 * 1. 将「窗口位置移动 (x, y)」与「窗口尺寸变更 (width, height)」在架构层彻底解耦；
 * 2. 彻底根除 Windows 高分屏（125%/150%/175%/200%）及跨多显示器不同 DPI 拖动时，
 *    Chromium DIPToScreenRect (ScaleToEnclosingRect) 取整误差与无边框 WS_THICKFRAME 隐形边框补偿
 *    在 move/resize 事件回环中被累加写回导致窗口不断膨胀的顽疾；
 * 3. 仅允许显式用户拖拽右下角缩放手柄 (applyExplicitResize) 或显式卷帘折叠切换 (applyCollapseChange)
 *    修改权威逻辑宽高，任何窗口拖动、边缘吸附或系统 DPI 切换均严格锁定逻辑尺寸不变。
 */
export class StickyWindowGeometryController {
  private x: number;
  private y: number;
  private lockedWidth: number;
  private expandedHeight: number;
  private collapsed: boolean;
  private phase: WindowGeometryInteractionPhase = "idle";

  constructor(init: StickyWindowGeometryInit = {}) {
    this.x = normalizeCoord(init.x, DEFAULT_X);
    this.y = normalizeCoord(init.y, DEFAULT_Y);
    this.lockedWidth = clampLogicalWidth(init.width, DEFAULT_WIDTH);
    this.expandedHeight = clampExpandedHeight(
      init.expandedHeight,
      DEFAULT_HEIGHT
    );
    this.collapsed = Boolean(init.collapsed);
  }

  getPhase(): WindowGeometryInteractionPhase {
    return this.phase;
  }

  isDragging(): boolean {
    return this.phase === "dragging";
  }

  isSuppressedForAutoPersist(): boolean {
    return (
      this.phase === "dragging" ||
      this.phase === "collapsing" ||
      this.phase === "programmatic"
    );
  }

  beginDrag(): void {
    this.phase = "dragging";
  }

  endDrag(): void {
    if (this.phase === "dragging") {
      this.phase = "idle";
    }
  }

  beginProgrammaticUpdate(): void {
    if (this.phase !== "dragging") {
      this.phase = "programmatic";
    }
  }

  endProgrammaticUpdate(): void {
    if (this.phase === "programmatic") {
      this.phase = "idle";
    }
  }

  getLockedWidth(): number {
    return this.lockedWidth;
  }

  getExpandedHeight(): number {
    return this.expandedHeight;
  }

  isCollapsed(): boolean {
    return this.collapsed;
  }

  getAuthoritativeHeight(): number {
    return this.collapsed ? COLLAPSED_WINDOW_HEIGHT : this.expandedHeight;
  }

  getAuthoritativeMinHeight(): number {
    return this.collapsed ? MIN_COLLAPSED_WINDOW_HEIGHT : MIN_WINDOW_HEIGHT;
  }

  getSnapshot(): TransparentWindowBounds {
    return {
      x: this.x,
      y: this.y,
      width: this.lockedWidth,
      height: this.getAuthoritativeHeight()
    };
  }

  /**
   * 处理移动或被动 OS 事件观察到的窗口矩形：
   * 仅采纳新的 (x, y) 位置，强制保留权威逻辑宽高，绝不允许高 DPI 舍入误差反向污染逻辑尺寸。
   */
  resolveMoveBounds(
    observed: Partial<TransparentWindowBounds> | null | undefined
  ): TransparentWindowBounds {
    if (observed) {
      if (typeof observed.x === "number" && Number.isFinite(observed.x)) {
        this.x = Math.round(observed.x);
      }
      if (typeof observed.y === "number" && Number.isFinite(observed.y)) {
        this.y = Math.round(observed.y);
      }
    }
    return {
      x: this.x,
      y: this.y,
      width: this.lockedWidth,
      height: this.getAuthoritativeHeight()
    };
  }

  /**
   * 仅由用户主动拖动右下角缩放手柄触发的显式尺寸变更。
   */
  applyExplicitResize(
    nextWidth: number,
    nextHeight: number,
    anchorX?: number,
    anchorY?: number
  ): TransparentWindowBounds {
    this.phase = "resizing";
    if (typeof anchorX === "number" && Number.isFinite(anchorX)) {
      this.x = Math.round(anchorX);
    }
    if (typeof anchorY === "number" && Number.isFinite(anchorY)) {
      this.y = Math.round(anchorY);
    }
    this.lockedWidth = clampLogicalWidth(nextWidth, this.lockedWidth);
    this.expandedHeight = clampExpandedHeight(nextHeight, this.expandedHeight);
    this.collapsed = false;
    this.phase = "idle";
    return this.getSnapshot();
  }

  /**
   * 显式切换 42px 卷帘折叠与展开状态，严格保护 expandedHeight 与 lockedWidth。
   */
  applyCollapseChange(
    targetCollapsed: boolean,
    options?: {
      hintExpandedHeight?: number;
      anchorX?: number;
      anchorY?: number;
      anchorWidth?: number;
    }
  ): TransparentWindowBounds {
    this.phase = "collapsing";
    if (
      typeof options?.anchorX === "number" &&
      Number.isFinite(options.anchorX)
    ) {
      this.x = Math.round(options.anchorX);
    }
    if (
      typeof options?.anchorY === "number" &&
      Number.isFinite(options.anchorY)
    ) {
      this.y = Math.round(options.anchorY);
    }
    if (
      typeof options?.anchorWidth === "number" &&
      Number.isFinite(options.anchorWidth) &&
      options.anchorWidth >= MIN_WINDOW_WIDTH
    ) {
      this.lockedWidth = clampLogicalWidth(
        options.anchorWidth,
        this.lockedWidth
      );
    }
    if (
      typeof options?.hintExpandedHeight === "number" &&
      Number.isFinite(options.hintExpandedHeight) &&
      options.hintExpandedHeight >= MIN_WINDOW_HEIGHT
    ) {
      this.expandedHeight = clampExpandedHeight(
        options.hintExpandedHeight,
        this.expandedHeight
      );
    }
    this.collapsed = Boolean(targetCollapsed);
    this.phase = "idle";
    return this.getSnapshot();
  }
}
