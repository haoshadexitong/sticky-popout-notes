import type { PinMode } from "./types";

export const STICKY_OBSIDIAN_ICON_ID = "sticky-popout-note";

/**
 * 100x100 viewBox 精致折角便签 + 待办勾选线性矢量图标，供 Obsidian `addIcon` 注册使用。
 */
export const STICKY_OBSIDIAN_ICON_SVG = [
  '<svg viewBox="0 0 100 100" width="100" height="100" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round">',
  '<path d="M26 14H74A12 12 0 0 1 86 26V62L62 86H26A12 12 0 0 1 14 74V26A12 12 0 0 1 26 14Z" fill="none"/>',
  '<path d="M62 86V68A6 6 0 0 1 68 62H86" fill="none"/>',
  '<path d="M30 43L39 52L56 34" fill="none"/>',
  '<path d="M30 65H49" fill="none"/>',
  "</svg>"
].join("");

function wrapToolbarIcon(innerSvg: string): string {
  return `<svg class="sticky-svg-icon" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${innerSvg}</svg>`;
}

/**
 * 统一 16x16 viewBox 极简线性 SVG 图标集合（双端工具栏与外观面板共用）。
 */
export const STICKY_TOOLBAR_ICONS = {
  appearance: wrapToolbarIcon(
    '<path d="M2.5 4.5H4.4M7.6 4.5H13.5"/><circle cx="6" cy="4.5" r="1.6"/><path d="M2.5 8H8.4M11.6 8H13.5"/><circle cx="10" cy="8" r="1.6"/><path d="M2.5 11.5H5.4M8.6 11.5H13.5"/><circle cx="7" cy="11.5" r="1.6"/>'
  ),
  pinFloating: wrapToolbarIcon(
    '<path d="M9.2 2.8L13.2 6.8L11.8 7.5L9.3 10L9.8 11.8L4.2 6.2L6 6.7L8.5 4.2Z"/><path d="M7 9L2.5 13.5"/>'
  ),
  pinTop: wrapToolbarIcon(
    '<path d="M4.8 2.5H11.2"/><path d="M6.2 2.5H9.8V5.7L11.6 8V9.1H4.4V8L6.2 5.7Z" fill="currentColor"/><path d="M8 9.1V13.8"/>'
  ),
  pinDesktop: wrapToolbarIcon(
    '<path d="M5.7 2.2H10.3"/><path d="M6.5 2.2H9.5V4.5L10.8 6.1H5.2L6.5 4.5Z" fill="currentColor"/><path d="M8 6.1V9.7"/><path d="M2.3 8.3V11.6C2.3 12.15 2.75 12.6 3.3 12.6H12.7C13.25 12.6 13.7 12.15 13.7 11.6V8.3"/><path d="M5.4 14.4H10.6"/>'
  ),
  preview: wrapToolbarIcon(
    '<path d="M1.6 8C2.9 5.1 5.3 3.5 8 3.5C10.7 3.5 13.1 5.1 14.4 8C13.1 10.9 10.7 12.5 8 12.5C5.3 12.5 2.9 10.9 1.6 8Z"/><circle cx="8" cy="8" r="2.1"/>'
  ),
  edit: wrapToolbarIcon(
    '<path d="M11.1 2.4A1.6 1.6 0 0 1 13.4 4.7L5.6 12.5L2.5 13.3L3.3 10.2L11.1 2.4Z"/><path d="M9.8 3.7L12.3 6.2"/>'
  ),
  collapse: wrapToolbarIcon(
    '<path d="M3 3.2H13"/><path d="M4.5 11.4L8 7.9L11.5 11.4"/>'
  ),
  expand: wrapToolbarIcon(
    '<path d="M3 3.2H13"/><path d="M4.5 7.6L8 11.1L11.5 7.6"/>'
  ),
  standalone: wrapToolbarIcon(
    '<path d="M9.5 2.5H13.5V6.5"/><path d="M13.5 2.5L7.5 8.5"/><path d="M12.5 9.2V12.3A1.2 1.2 0 0 1 11.3 13.5H3.7A1.2 1.2 0 0 1 2.5 12.3V4.7A1.2 1.2 0 0 1 3.7 3.5H6.8"/>'
  ),
  add: wrapToolbarIcon('<path d="M8 3.2V12.8M3.2 8H12.8"/>'),
  close: wrapToolbarIcon('<path d="M4.2 4.2L11.8 11.8M11.8 4.2L4.2 11.8"/>'),
  undo: wrapToolbarIcon(
    '<path d="M5.2 3.5L2.5 6.2L5.2 8.9"/><path d="M2.8 6.2H9.6A3.6 3.6 0 1 1 9.6 13.4H6.8"/>'
  ),
  reset: wrapToolbarIcon(
    '<path d="M3.7 2.4V5.1H6.4"/><path d="M3.74 5.02A5.2 5.2 0 1 1 2.98 9.35"/>'
  )
} as const;

export type StickyToolbarIconName = keyof typeof STICKY_TOOLBAR_ICONS;

export function getPinModeIconSvg(mode: PinMode): string {
  switch (mode) {
    case "top":
      return STICKY_TOOLBAR_ICONS.pinTop;
    case "desktop":
      return STICKY_TOOLBAR_ICONS.pinDesktop;
    default:
      return STICKY_TOOLBAR_ICONS.pinFloating;
  }
}

export function describePinModeTooltip(
  mode: PinMode,
  supportsDesktop = true
): string {
  switch (mode) {
    case "top":
      return supportsDesktop
        ? "层级：始终置顶（点击切换为贴桌面）"
        : "层级：始终置顶（点击切换为普通浮窗）";
    case "desktop":
      return "层级：贴桌面壁纸层（防 Win+D，点击切换为普通浮窗）";
    default:
      return "层级：普通浮窗（点击切换为始终置顶）";
  }
}
