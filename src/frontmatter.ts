import {
  COLLAPSED_WINDOW_HEIGHT,
  CompletedTaskMode,
  DEFAULT_AUTO_PREVIEW_ON_BLUR,
  DEFAULT_BACKGROUND_OPACITY,
  DEFAULT_COLLAPSED,
  DEFAULT_COLOR_HEX,
  DEFAULT_COMPLETED_TASK_MODE,
  DEFAULT_FONT_SIZE,
  DEFAULT_HEIGHT,
  DEFAULT_LINE_HEIGHT,
  DEFAULT_PIN_MODE,
  DEFAULT_PREVIEW_MODE,
  DEFAULT_TEXT_COLOR_HEX,
  DEFAULT_TEXT_OPACITY,
  DEFAULT_TEXT_TONE,
  DEFAULT_TRANSPARENT_ALWAYS_ON_TOP,
  DEFAULT_USE_TRANSPARENT_WINDOW,
  DEFAULT_WIDTH,
  DEFAULT_WINDOW_OPACITY,
  DisplayWorkArea,
  EDGE_SNAP_THRESHOLD_PX,
  LEGACY_STICKY_NOTE_COLORS,
  MarkdownParts,
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MIN_COLLAPSED_WINDOW_HEIGHT,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_OPACITY,
  MIN_WINDOW_WIDTH,
  PinMode,
  StickyNoteAppearance,
  StickyNoteColor,
  StickyNoteWindowOptions,
  TransparentWindowBounds,
  UTF8_BOM
} from "./types";
import { getPreferredLineEnding } from "./sticky-controls";
import { parseSimpleYaml } from "./yaml-lite";

export type YamlParser = (yaml: string) => unknown;

let activeYamlParser: YamlParser = parseSimpleYaml;

export const STICKY_KEY_ALIASES = {
  sticky: ["桌面便签", "便签", "sticky"],
  color: ["便签配色", "便签颜色", "颜色", "color"],
  backgroundOpacity: ["背景不透明度", "背景透明度", "backgroundOpacity"],
  textTone: ["文字色调", "textTone"],
  textOpacity: ["文字不透明度", "文字透明度", "textOpacity"],
  textColor: ["文字颜色", "textColor"],
  windowOpacity: ["窗口不透明度", "窗口透明度", "windowOpacity"],
  useTransparentWindow: ["透明窗口", "useTransparentWindow"],
  pinMode: ["窗口层级", "便签层级", "层级", "pinMode"],
  transparentAlwaysOnTop: ["transparentAlwaysOnTop"],
  previewMode: ["预览模式", "默认预览", "previewMode"],
  fontSize: ["正文字号", "字号", "fontSize"],
  lineHeight: ["正文行距", "行距", "lineHeight"],
  completedTaskMode: ["已完成待办", "已完成策略", "completedTaskMode"],
  autoPreviewOnBlur: ["失焦自动预览", "autoPreviewOnBlur"],
  collapsed: ["卷帘折叠", "折叠状态", "collapsed"],
  expandedHeight: ["展开高度", "expandedHeight"],
  width: ["宽度", "width"],
  height: ["高度", "height"],
  x: ["横坐标", "x"],
  y: ["纵坐标", "y"]
} as const;

export const LEGACY_ENGLISH_STICKY_FRONTMATTER_KEYS: ReadonlySet<string> = new Set([
  "sticky",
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
]);

export const CHINESE_STICKY_FRONTMATTER_KEYS: ReadonlySet<string> = new Set([
  "桌面便签",
  "便签",
  "便签配色",
  "便签颜色",
  "颜色",
  "背景不透明度",
  "背景透明度",
  "文字色调",
  "文字不透明度",
  "文字透明度",
  "文字颜色",
  "窗口不透明度",
  "窗口透明度",
  "透明窗口",
  "窗口层级",
  "便签层级",
  "层级",
  "预览模式",
  "默认预览",
  "正文字号",
  "字号",
  "正文行距",
  "行距",
  "已完成待办",
  "已完成策略",
  "失焦自动预览",
  "卷帘折叠",
  "折叠状态",
  "展开高度",
  "宽度",
  "高度",
  "横坐标",
  "纵坐标"
]);

export const ALL_STICKY_FRONTMATTER_KEYS: ReadonlySet<string> = new Set([
  ...LEGACY_ENGLISH_STICKY_FRONTMATTER_KEYS,
  ...CHINESE_STICKY_FRONTMATTER_KEYS
]);

/**
 * 明确归属本便签插件的专属技术属性键（刻意排除 `color`、`width`、`height`、`层级` 等普通笔记常见自有属性名）。
 */
export const PLUGIN_EXCLUSIVE_STICKY_FRONTMATTER_KEYS: ReadonlySet<string> =
  new Set([
    "backgroundOpacity",
    "useTransparentWindow",
    "transparentAlwaysOnTop",
    "textTone",
    "textOpacity",
    "windowOpacity",
    "pinMode",
    "completedTaskMode",
    "autoPreviewOnBlur",
    "expandedHeight",
    "便签配色",
    "便签颜色",
    "背景不透明度",
    "背景透明度",
    "文字色调",
    "文字不透明度",
    "文字透明度",
    "窗口不透明度",
    "窗口透明度",
    "透明窗口",
    "窗口层级",
    "便签层级",
    "已完成待办",
    "已完成策略",
    "失焦自动预览",
    "卷帘折叠",
    "展开高度"
  ]);

export const CHINESE_STICKY_COLOR_NAMES: Readonly<Record<string, string>> = {
  柠檬黄: "#FFF3A3",
  黄色: "#FFF3A3",
  天空蓝: "#D9EFFF",
  蓝色: "#D9EFFF",
  薄荷绿: "#DFF5CF",
  绿色: "#DFF5CF",
  樱花粉: "#FFD9E6",
  粉色: "#FFD9E6"
};

export function pickStickyRecordValue(
  record: Record<string, unknown>,
  keys: readonly string[]
): unknown {
  for (const key of keys) {
    if (
      Object.prototype.hasOwnProperty.call(record, key) &&
      record[key] !== undefined &&
      record[key] !== null
    ) {
      return record[key];
    }
  }
  return undefined;
}

export function hasAnyStickyRecordKey(
  record: Record<string, unknown>,
  keys: readonly string[]
): boolean {
  return keys.some(
    (key) =>
      Object.prototype.hasOwnProperty.call(record, key) &&
      record[key] !== undefined &&
      record[key] !== null
  );
}

export function setYamlParser(parser: YamlParser): void {
  activeYamlParser = parser;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function toNumber(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    return Number(value);
  }

  return Number.NaN;
}

export function getFiniteNumber(value: unknown, fallback: number): number {
  const num = toNumber(value);
  return Number.isFinite(num) ? Math.round(num) : fallback;
}

export function getPositiveNumber(value: unknown, fallback: number): number {
  const num = toNumber(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : fallback;
}

export function formatAlpha(value: number): string {
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

export function isStickyNoteColor(value: string): value is StickyNoteColor {
  return value in LEGACY_STICKY_NOTE_COLORS;
}

export function normalizeHexColor(value: string): string | null {
  const trimmed = value.trim();
  const shortMatch = trimmed.match(/^#?([0-9a-fA-F]{3})$/);

  if (shortMatch) {
    const expanded = shortMatch[1]
      .split("")
      .map((char) => `${char}${char}`)
      .join("");
    return `#${expanded.toUpperCase()}`;
  }

  const longMatch = trimmed.match(/^#?([0-9a-fA-F]{6})$/);
  return longMatch ? `#${longMatch[1].toUpperCase()}` : null;
}

export function hexToRgb(
  hex: string
): { r: number; g: number; b: number } | null {
  const normalized = normalizeHexColor(hex);

  if (!normalized) {
    return null;
  }

  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16)
  };
}

function getLineBreakAt(value: string, index: number): string | null {
  if (value.startsWith("\r\n", index)) {
    return "\r\n";
  }

  if (value[index] === "\n" || value[index] === "\r") {
    return value[index];
  }

  return null;
}

function ensureFrontmatterBodySeparator(
  frontmatter: string,
  lineEnding: string
): string {
  const doubleLineEnding = `${lineEnding}${lineEnding}`;

  if (frontmatter.endsWith(doubleLineEnding)) {
    return frontmatter;
  }

  if (frontmatter.endsWith(lineEnding)) {
    return `${frontmatter}${lineEnding}`;
  }

  return `${frontmatter}${doubleLineEnding}`;
}

export function splitFrontmatter(raw: string): MarkdownParts {
  const contentStart = raw.startsWith(UTF8_BOM) ? UTF8_BOM.length : 0;
  const content = raw.slice(contentStart);

  if (!content.startsWith("---")) {
    return {
      frontmatter: "",
      body: content
    };
  }

  const lineEnding = getPreferredLineEnding(content);
  const match = content.match(
    /^---(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)---[ \t]*(?:\r\n|\n|\r|$)/
  );

  if (!match) {
    return {
      frontmatter: "",
      body: content
    };
  }

  let bodyStart = match[0].length;
  const separator = getLineBreakAt(content, bodyStart);

  if (separator) {
    bodyStart += separator.length;
  }

  const absoluteBodyStart = contentStart + bodyStart;
  const frontmatter = raw.slice(0, absoluteBodyStart);
  const body = raw.slice(absoluteBodyStart);

  return {
    frontmatter: body
      ? frontmatter
      : ensureFrontmatterBodySeparator(frontmatter, lineEnding),
    body
  };
}

export function parseFrontmatterRecord(
  frontmatter: string,
  parser: YamlParser = activeYamlParser
): Record<string, unknown> {
  const content = frontmatter.startsWith(UTF8_BOM)
    ? frontmatter.slice(UTF8_BOM.length)
    : frontmatter;

  if (!content) {
    return {};
  }

  const match = content.match(
    /^---(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)---[ \t]*(?:\r\n|\n|\r|$)/
  );

  if (!match) {
    return {};
  }

  const yaml = match[1] ?? "";

  if (!yaml.trim()) {
    return {};
  }

  try {
    const parsed = parser(yaml);
    return isRecord(parsed) ? parsed : {};
  } catch (error) {
    console.error("Failed to parse sticky note frontmatter", error);
    return parseSimpleYaml(yaml);
  }
}

export function normalizeStickyNoteColor(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_COLOR_HEX;
  }

  const trimmed = value.trim();
  if (Object.prototype.hasOwnProperty.call(CHINESE_STICKY_COLOR_NAMES, trimmed)) {
    return CHINESE_STICKY_COLOR_NAMES[trimmed];
  }

  const normalized = trimmed.toLowerCase();

  if (isStickyNoteColor(normalized)) {
    return LEGACY_STICKY_NOTE_COLORS[normalized];
  }

  return normalizeHexColor(trimmed) ?? DEFAULT_COLOR_HEX;
}

export function normalizeStickyNoteBackgroundOpacity(value: unknown): number {
  const opacity = toNumber(value);

  if (!Number.isFinite(opacity)) {
    return DEFAULT_BACKGROUND_OPACITY;
  }

  return Math.min(100, Math.max(0, Math.round(opacity)));
}

export function normalizeStickyNoteTextOpacity(value: unknown): number {
  const opacity = toNumber(value);

  if (!Number.isFinite(opacity)) {
    return DEFAULT_TEXT_OPACITY;
  }

  return Math.min(100, Math.max(0, Math.round(opacity)));
}

export function normalizeStickyNoteTextTone(value: unknown): number {
  const tone = toNumber(value);

  if (!Number.isFinite(tone)) {
    return DEFAULT_TEXT_TONE;
  }

  return Math.min(100, Math.max(-100, Math.round(tone)));
}

export function normalizeStickyNoteTextColor(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_TEXT_COLOR_HEX;
  }

  return normalizeHexColor(value) ?? DEFAULT_TEXT_COLOR_HEX;
}

export function normalizeStickyNoteFontSize(
  value: unknown,
  fallback = DEFAULT_FONT_SIZE
): number {
  const safeFallback = Math.min(
    MAX_FONT_SIZE,
    Math.max(MIN_FONT_SIZE, Math.round(fallback))
  );
  const size = toNumber(value);

  if (!Number.isFinite(size)) {
    return safeFallback;
  }

  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(size)));
}

export function normalizeStickyNoteLineHeight(
  value: unknown,
  fallback = DEFAULT_LINE_HEIGHT
): number {
  const safeFallback =
    Math.round(
      Math.min(MAX_LINE_HEIGHT, Math.max(MIN_LINE_HEIGHT, fallback)) * 100
    ) / 100;
  const lineHeight = toNumber(value);

  if (!Number.isFinite(lineHeight)) {
    return safeFallback;
  }

  const clamped = Math.min(
    MAX_LINE_HEIGHT,
    Math.max(MIN_LINE_HEIGHT, lineHeight)
  );
  return Math.round(clamped * 100) / 100;
}

export function normalizeCompletedTaskMode(
  value: unknown,
  fallback: CompletedTaskMode = DEFAULT_COMPLETED_TASK_MODE
): CompletedTaskMode {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "保持原位") {
      return "keep";
    }
    if (trimmed === "自动沉底" || trimmed === "沉底") {
      return "sink";
    }
    if (
      trimmed === "折叠收纳" ||
      trimmed === "折叠已完成" ||
      trimmed === "折叠"
    ) {
      return "collapse";
    }

    const normalized = trimmed.toLowerCase();
    if (
      normalized === "keep" ||
      normalized === "sink" ||
      normalized === "collapse"
    ) {
      return normalized;
    }
  }

  return fallback;
}

export function formatCompletedTaskModeChinese(
  mode: CompletedTaskMode
): string {
  switch (mode) {
    case "sink":
      return "自动沉底";
    case "collapse":
      return "折叠收纳";
    default:
      return "保持原位";
  }
}

function isLightTextColor(hex: string): boolean {
  const rgb = hexToRgb(hex);

  if (!rgb) {
    return false;
  }

  return (rgb.r + rgb.g + rgb.b) / 3 >= 200;
}

export function getStickyNoteTextTone(frontmatter: string): number {
  const record = parseFrontmatterRecord(frontmatter);
  const rawTone = pickStickyRecordValue(record, STICKY_KEY_ALIASES.textTone);

  if (rawTone !== undefined) {
    return normalizeStickyNoteTextTone(rawTone);
  }

  const textOpacity = normalizeStickyNoteTextOpacity(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.textOpacity)
  );
  const textColor = normalizeStickyNoteTextColor(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.textColor)
  );

  return isLightTextColor(textColor) ? -textOpacity : textOpacity;
}

export function normalizeBooleanFlag(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) {
    return fallback;
  }

  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return value !== 0;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "否" || trimmed === "关闭" || trimmed === "禁用") {
      return false;
    }
    if (trimmed === "是" || trimmed === "开启" || trimmed === "启用") {
      return true;
    }

    const normalized = trimmed.toLowerCase();

    if (normalized === "false" || normalized === "0" || normalized === "no") {
      return false;
    }

    if (normalized === "true" || normalized === "1" || normalized === "yes") {
      return true;
    }
  }

  return fallback;
}

export function hasStickyFrontmatterFlag(frontmatter: string): boolean {
  if (!frontmatter || !frontmatter.trim()) {
    return false;
  }
  const record = parseFrontmatterRecord(frontmatter);
  const rawSticky = pickStickyRecordValue(record, STICKY_KEY_ALIASES.sticky);
  return normalizeBooleanFlag(rawSticky, false);
}

/**
 * 判断笔记 Frontmatter 是否真正包含由本便签插件管理的属性：
 * 仅当显式声明便签标记（`sticky: true` / `桌面便签: true` / `便签: true`）
 * 或包含插件专属技术键（如 `backgroundOpacity`、`pinMode` 等）时返回 `true`；
 * 普通笔记若仅有 `title`、`color`、`width`、`height`、`层级` 等用户自有属性，返回 `false`。
 */
export function hasManagedStickyFrontmatter(
  frontmatterOrMarkdown: string
): boolean {
  if (!frontmatterOrMarkdown || !frontmatterOrMarkdown.trim()) {
    return false;
  }
  const fm =
    splitFrontmatter(frontmatterOrMarkdown).frontmatter || frontmatterOrMarkdown;
  if (hasStickyFrontmatterFlag(fm)) {
    return true;
  }
  const record = parseFrontmatterRecord(fm);
  return Object.keys(record).some((key) =>
    PLUGIN_EXCLUSIVE_STICKY_FRONTMATTER_KEYS.has(key)
  );
}

export function hasLegacyEnglishStickyFrontmatter(frontmatter: string): boolean {
  if (!frontmatter || !frontmatter.trim()) {
    return false;
  }
  const record = parseFrontmatterRecord(frontmatter);
  return Object.keys(record).some((key) =>
    LEGACY_ENGLISH_STICKY_FRONTMATTER_KEYS.has(key)
  );
}

export function normalizeStickyNoteUseTransparentWindow(
  value: unknown,
  fallback = DEFAULT_USE_TRANSPARENT_WINDOW
): boolean {
  return normalizeBooleanFlag(value, fallback);
}

export function normalizeStickyNoteTransparentAlwaysOnTop(
  value: unknown
): boolean {
  return normalizeBooleanFlag(value, DEFAULT_TRANSPARENT_ALWAYS_ON_TOP);
}

export function normalizePinMode(
  value: unknown,
  legacyAlwaysOnTop?: unknown,
  fallback: PinMode = DEFAULT_PIN_MODE
): PinMode {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      trimmed === "浮窗" ||
      trimmed === "普通浮窗" ||
      trimmed === "普通"
    ) {
      return "floating";
    }
    if (
      trimmed === "始终置顶" ||
      trimmed === "已置顶" ||
      trimmed === "置顶"
    ) {
      return "top";
    }
    if (
      trimmed === "贴桌面" ||
      trimmed === "贴桌面壁纸层" ||
      trimmed === "桌面层" ||
      trimmed === "壁纸层"
    ) {
      return "desktop";
    }

    const normalized = trimmed.toLowerCase();
    if (
      normalized === "floating" ||
      normalized === "top" ||
      normalized === "desktop"
    ) {
      return normalized;
    }
    if (normalized === "pinned" || normalized === "always-on-top") {
      return "top";
    }
    if (normalized === "wallpaper" || normalized === "widget") {
      return "desktop";
    }
  }

  if (legacyAlwaysOnTop !== undefined && legacyAlwaysOnTop !== null) {
    return normalizeStickyNoteTransparentAlwaysOnTop(legacyAlwaysOnTop)
      ? "top"
      : "floating";
  }

  return fallback;
}

export function formatPinModeChinese(mode: PinMode): string {
  switch (mode) {
    case "top":
      return "始终置顶";
    case "desktop":
      return "贴桌面";
    default:
      return "浮窗";
  }
}

export function getNextPinMode(current: PinMode, supportsDesktop = true): PinMode {
  if (current === "floating") {
    return "top";
  }
  if (current === "top") {
    return supportsDesktop ? "desktop" : "floating";
  }
  return "floating";
}

export function describePinMode(mode: PinMode): string {
  switch (mode) {
    case "top":
      return "已置顶";
    case "desktop":
      return "贴桌面";
    default:
      return "浮窗";
  }
}

export function getStickyNotePinMode(
  frontmatter: string,
  fallback: PinMode = DEFAULT_PIN_MODE
): PinMode {
  const record = parseFrontmatterRecord(frontmatter);
  return normalizePinMode(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.pinMode),
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.transparentAlwaysOnTop),
    fallback
  );
}

export function getStickyNoteTransparentAlwaysOnTop(frontmatter: string): boolean {
  return getStickyNotePinMode(frontmatter) === "top";
}

export function getStickyNoteUseTransparentWindow(
  frontmatter: string,
  fallback = DEFAULT_USE_TRANSPARENT_WINDOW
): boolean {
  const record = parseFrontmatterRecord(frontmatter);
  return normalizeStickyNoteUseTransparentWindow(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.useTransparentWindow),
    fallback
  );
}

export function getStickyNotePreviewMode(
  frontmatter: string,
  fallback = DEFAULT_PREVIEW_MODE
): boolean {
  const record = parseFrontmatterRecord(frontmatter);
  return normalizeBooleanFlag(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.previewMode),
    fallback
  );
}

export function getStickyNoteCollapsed(
  frontmatter: string,
  fallback = DEFAULT_COLLAPSED
): boolean {
  const record = parseFrontmatterRecord(frontmatter);
  return normalizeBooleanFlag(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.collapsed),
    fallback
  );
}

export function getStickyNoteExpandedHeight(
  frontmatter: string,
  fallback = DEFAULT_HEIGHT
): number {
  const record = parseFrontmatterRecord(frontmatter);
  const safeFallback = Math.max(MIN_WINDOW_HEIGHT, Math.round(fallback));
  const rawExpanded = toNumber(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.expandedHeight)
  );

  if (Number.isFinite(rawExpanded) && rawExpanded > 0) {
    return Math.max(MIN_WINDOW_HEIGHT, Math.round(rawExpanded));
  }

  const collapsed = normalizeBooleanFlag(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.collapsed),
    DEFAULT_COLLAPSED
  );
  const rawHeight = toNumber(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.height)
  );

  if (Number.isFinite(rawHeight) && rawHeight >= MIN_WINDOW_HEIGHT) {
    return Math.round(rawHeight);
  }

  if (!collapsed && Number.isFinite(rawHeight) && rawHeight > 0) {
    return Math.max(MIN_WINDOW_HEIGHT, Math.round(rawHeight));
  }

  return safeFallback;
}

export function getStickyNoteFontSize(
  frontmatter: string,
  fallback = DEFAULT_FONT_SIZE
): number {
  const record = parseFrontmatterRecord(frontmatter);
  return normalizeStickyNoteFontSize(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.fontSize),
    fallback
  );
}

export function getStickyNoteLineHeight(
  frontmatter: string,
  fallback = DEFAULT_LINE_HEIGHT
): number {
  const record = parseFrontmatterRecord(frontmatter);
  return normalizeStickyNoteLineHeight(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.lineHeight),
    fallback
  );
}

export function getStickyNoteCompletedTaskMode(
  frontmatter: string,
  fallback: CompletedTaskMode = DEFAULT_COMPLETED_TASK_MODE
): CompletedTaskMode {
  const record = parseFrontmatterRecord(frontmatter);
  return normalizeCompletedTaskMode(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.completedTaskMode),
    fallback
  );
}

export function getStickyNoteAutoPreviewOnBlur(
  frontmatter: string,
  fallback = DEFAULT_AUTO_PREVIEW_ON_BLUR
): boolean {
  const record = parseFrontmatterRecord(frontmatter);
  return normalizeBooleanFlag(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.autoPreviewOnBlur),
    fallback
  );
}

export function normalizeStickyNoteWindowOpacity(value: unknown): number {
  const opacity = toNumber(value);

  if (!Number.isFinite(opacity)) {
    return DEFAULT_WINDOW_OPACITY;
  }

  return Math.min(100, Math.max(MIN_WINDOW_OPACITY, Math.round(opacity)));
}

export function buildStickyNoteBackground(color: string, opacity: number): string {
  const normalizedOpacity = normalizeStickyNoteBackgroundOpacity(opacity);

  if (normalizedOpacity === 0) {
    return "transparent";
  }

  const rgb = hexToRgb(color) ?? hexToRgb(DEFAULT_COLOR_HEX);

  if (!rgb) {
    return DEFAULT_COLOR_HEX;
  }

  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${formatAlpha(
    normalizedOpacity / 100
  )})`;
}

export function buildStickyNoteTextColorFromTone(textTone: unknown): string {
  const normalizedTone = normalizeStickyNoteTextTone(textTone);
  const opacity = Math.abs(normalizedTone) / 100;

  if (normalizedTone < 0) {
    return `rgba(255, 255, 255, ${formatAlpha(opacity)})`;
  }

  if (normalizedTone === 0) {
    return "rgba(0, 0, 0, 0)";
  }

  return `rgba(0, 0, 0, ${formatAlpha(opacity)})`;
}

export function buildStickyNoteTextColorHexFromTone(textTone: unknown): string {
  return normalizeStickyNoteTextTone(textTone) < 0 ? "#FFFFFF" : "#000000";
}

export function buildStickyNoteCaretColorFromTone(textTone: unknown): string {
  return normalizeStickyNoteTextTone(textTone) < 0 ? "#FFFFFF" : "#000000";
}

export function describeTextTone(textTone: unknown): string {
  const normalizedTone = normalizeStickyNoteTextTone(textTone);

  if (normalizedTone < 0) {
    return `白色 ${Math.abs(normalizedTone)}%`;
  }

  if (normalizedTone === 0) {
    return "透明";
  }

  return `黑色 ${normalizedTone}%`;
}

export function buildTextReadabilityShadowFromTone(textTone: unknown): string {
  const normalizedTone = normalizeStickyNoteTextTone(textTone);

  if (normalizedTone === 0) {
    return "none";
  }

  if (normalizedTone < 0) {
    return "0 1px 2px rgba(0, 0, 0, 0.75), 0 -1px 2px rgba(0, 0, 0, 0.55), 0 0 1px rgba(255, 255, 255, 0.25)";
  }

  return "0 1px 2px rgba(255, 255, 255, 0.85), 0 -1px 2px rgba(255, 255, 255, 0.65), 0 0 1px rgba(0, 0, 0, 0.28)";
}

export interface StickyNoteAppearanceExtra {
  fontSize: number;
  lineHeight: number;
  completedTaskMode: CompletedTaskMode;
  autoPreviewOnBlur: boolean;
  collapsed: boolean;
  expandedHeight: number;
}

export function buildStickyNoteAppearance(
  color: unknown,
  backgroundOpacity: unknown,
  textTone: unknown = DEFAULT_TEXT_TONE,
  windowOpacity: unknown = DEFAULT_WINDOW_OPACITY,
  useTransparentWindow: unknown = DEFAULT_USE_TRANSPARENT_WINDOW,
  pinMode: unknown = DEFAULT_PIN_MODE,
  previewMode: unknown = DEFAULT_PREVIEW_MODE,
  extra?: Partial<StickyNoteAppearanceExtra>
): StickyNoteAppearance {
  const normalizedColor = normalizeStickyNoteColor(color);
  const normalizedOpacity =
    normalizeStickyNoteBackgroundOpacity(backgroundOpacity);
  const normalizedTextTone = normalizeStickyNoteTextTone(textTone);
  const normalizedWindowOpacity = normalizeStickyNoteWindowOpacity(windowOpacity);
  const normalizedUseTransparentWindow =
    normalizeStickyNoteUseTransparentWindow(useTransparentWindow);
  const normalizedPinMode = normalizePinMode(pinMode);
  const normalizedPreviewMode = normalizeBooleanFlag(
    previewMode,
    DEFAULT_PREVIEW_MODE
  );
  const normalizedFontSize = normalizeStickyNoteFontSize(extra?.fontSize);
  const normalizedLineHeight = normalizeStickyNoteLineHeight(extra?.lineHeight);
  const normalizedCompletedTaskMode = normalizeCompletedTaskMode(
    extra?.completedTaskMode
  );
  const normalizedAutoPreviewOnBlur = normalizeBooleanFlag(
    extra?.autoPreviewOnBlur,
    DEFAULT_AUTO_PREVIEW_ON_BLUR
  );
  const normalizedCollapsed = normalizeBooleanFlag(
    extra?.collapsed,
    DEFAULT_COLLAPSED
  );
  const normalizedExpandedHeight = Math.max(
    MIN_WINDOW_HEIGHT,
    getPositiveNumber(extra?.expandedHeight, DEFAULT_HEIGHT)
  );

  return {
    color: normalizedColor,
    backgroundOpacity: normalizedOpacity,
    textOpacity: Math.abs(normalizedTextTone),
    textTone: normalizedTextTone,
    windowOpacity: normalizedWindowOpacity,
    useTransparentWindow: normalizedUseTransparentWindow,
    pinMode: normalizedPinMode,
    previewMode: normalizedPreviewMode,
    fontSize: normalizedFontSize,
    lineHeight: normalizedLineHeight,
    completedTaskMode: normalizedCompletedTaskMode,
    autoPreviewOnBlur: normalizedAutoPreviewOnBlur,
    collapsed: normalizedCollapsed,
    expandedHeight: normalizedExpandedHeight,
    background: buildStickyNoteBackground(normalizedColor, normalizedOpacity),
    textColor: buildStickyNoteTextColorFromTone(normalizedTextTone),
    caretColor: buildStickyNoteCaretColorFromTone(normalizedTextTone),
    textColorHex: buildStickyNoteTextColorHexFromTone(normalizedTextTone)
  };
}

export interface StickyNoteAppearanceDefaults {
  useTransparentWindow?: boolean;
  pinMode?: PinMode;
  previewMode?: boolean;
  fontSize?: number;
  lineHeight?: number;
  completedTaskMode?: CompletedTaskMode;
  autoPreviewOnBlur?: boolean;
  collapsed?: boolean;
  expandedHeight?: number;
}

export function getStickyNoteAppearance(
  frontmatter: string,
  defaults?: StickyNoteAppearanceDefaults
): StickyNoteAppearance {
  const record = parseFrontmatterRecord(frontmatter);
  const color = normalizeStickyNoteColor(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.color)
  );
  const backgroundOpacity = normalizeStickyNoteBackgroundOpacity(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.backgroundOpacity)
  );
  const textTone = getStickyNoteTextTone(frontmatter);
  const windowOpacity = normalizeStickyNoteWindowOpacity(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.windowOpacity)
  );
  const useTransparentWindow = normalizeStickyNoteUseTransparentWindow(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.useTransparentWindow),
    defaults?.useTransparentWindow ?? DEFAULT_USE_TRANSPARENT_WINDOW
  );
  const pinMode = normalizePinMode(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.pinMode),
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.transparentAlwaysOnTop),
    defaults?.pinMode ?? DEFAULT_PIN_MODE
  );
  const previewMode = normalizeBooleanFlag(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.previewMode),
    defaults?.previewMode ?? DEFAULT_PREVIEW_MODE
  );
  const fontSize = normalizeStickyNoteFontSize(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.fontSize),
    defaults?.fontSize ?? DEFAULT_FONT_SIZE
  );
  const lineHeight = normalizeStickyNoteLineHeight(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.lineHeight),
    defaults?.lineHeight ?? DEFAULT_LINE_HEIGHT
  );
  const completedTaskMode = normalizeCompletedTaskMode(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.completedTaskMode),
    defaults?.completedTaskMode ?? DEFAULT_COMPLETED_TASK_MODE
  );
  const autoPreviewOnBlur = normalizeBooleanFlag(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.autoPreviewOnBlur),
    defaults?.autoPreviewOnBlur ?? DEFAULT_AUTO_PREVIEW_ON_BLUR
  );
  const collapsed = normalizeBooleanFlag(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.collapsed),
    defaults?.collapsed ?? DEFAULT_COLLAPSED
  );
  const expandedHeight = getStickyNoteExpandedHeight(
    frontmatter,
    defaults?.expandedHeight ?? DEFAULT_HEIGHT
  );

  return buildStickyNoteAppearance(
    color,
    backgroundOpacity,
    textTone,
    windowOpacity,
    useTransparentWindow,
    pinMode,
    previewMode,
    {
      fontSize,
      lineHeight,
      completedTaskMode,
      autoPreviewOnBlur,
      collapsed,
      expandedHeight
    }
  );
}

/**
 * 读取持久化窗口几何信息（兼容多显示器负坐标 x/y 与卷帘折叠高度，支持中英文属性键）。
 */
export function getStickyWindowGeometry(
  frontmatter: string
): StickyNoteWindowOptions & {
  width: number;
  height: number;
  collapsed: boolean;
  expandedHeight: number;
} {
  const record = parseFrontmatterRecord(frontmatter);
  const x = toNumber(pickStickyRecordValue(record, STICKY_KEY_ALIASES.x));
  const y = toNumber(pickStickyRecordValue(record, STICKY_KEY_ALIASES.y));
  const rawWidth = getPositiveNumber(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.width),
    DEFAULT_WIDTH
  );
  const collapsed = normalizeBooleanFlag(
    pickStickyRecordValue(record, STICKY_KEY_ALIASES.collapsed),
    DEFAULT_COLLAPSED
  );
  const expandedHeight = getStickyNoteExpandedHeight(frontmatter, DEFAULT_HEIGHT);

  let height: number;
  if (collapsed) {
    const rawHeight = toNumber(
      pickStickyRecordValue(record, STICKY_KEY_ALIASES.height)
    );
    if (
      Number.isFinite(rawHeight) &&
      rawHeight > 0 &&
      rawHeight < MIN_WINDOW_HEIGHT
    ) {
      height = Math.max(MIN_COLLAPSED_WINDOW_HEIGHT, Math.round(rawHeight));
    } else {
      height = COLLAPSED_WINDOW_HEIGHT;
    }
  } else {
    const rawHeight = getPositiveNumber(
      pickStickyRecordValue(record, STICKY_KEY_ALIASES.height),
      DEFAULT_HEIGHT
    );
    height = Math.max(MIN_WINDOW_HEIGHT, rawHeight);
  }

  const geometry: StickyNoteWindowOptions & {
    width: number;
    height: number;
    collapsed: boolean;
    expandedHeight: number;
  } = {
    width: Math.max(MIN_WINDOW_WIDTH, rawWidth),
    height,
    collapsed,
    expandedHeight
  };

  if (Number.isFinite(x)) {
    geometry.x = Math.round(x);
  }

  if (Number.isFinite(y)) {
    geometry.y = Math.round(y);
  }

  return geometry;
}

/**
 * 校验持久化坐标在当前已连接显示器集合中是否可见：
 * - 多显示器（含左/上方负坐标）只要窗口顶栏有足够区域落在任意显示器内即原样保留；
 * - 若外接屏已断开导致窗口完全越界，则自动回收到主屏可见区域内，避免“窗口打开却看不见”；
 * - 当处于卷帘折叠态或显式指定 `allowCollapsedHeight: true` 时允许高度低至 `MIN_COLLAPSED_WINDOW_HEIGHT`。
 */
export function clampWindowBoundsToDisplays(
  bounds: StickyNoteWindowOptions & {
    width: number;
    height: number;
    collapsed?: boolean;
    expandedHeight?: number;
  },
  displays: DisplayWorkArea[],
  options?: { allowCollapsedHeight?: boolean }
): StickyNoteWindowOptions & { width: number; height: number } {
  const allowCollapsed =
    Boolean(options?.allowCollapsedHeight) || Boolean(bounds.collapsed);
  const minHeight = allowCollapsed
    ? MIN_COLLAPSED_WINDOW_HEIGHT
    : MIN_WINDOW_HEIGHT;
  const width = Math.max(MIN_WINDOW_WIDTH, Math.round(bounds.width));
  const height = Math.max(minHeight, Math.round(bounds.height));
  const extraFields: { collapsed?: boolean; expandedHeight?: number } = {};

  if (bounds.collapsed !== undefined) {
    extraFields.collapsed = Boolean(bounds.collapsed);
  }
  if (bounds.expandedHeight !== undefined) {
    extraFields.expandedHeight = Math.max(
      MIN_WINDOW_HEIGHT,
      getPositiveNumber(bounds.expandedHeight, DEFAULT_HEIGHT)
    );
  }

  if (
    typeof bounds.x !== "number" ||
    !Number.isFinite(bounds.x) ||
    typeof bounds.y !== "number" ||
    !Number.isFinite(bounds.y) ||
    !Array.isArray(displays) ||
    displays.length === 0
  ) {
    return { ...bounds, width, height, ...extraFields };
  }

  const x = Math.round(bounds.x);
  const y = Math.round(bounds.y);
  const grabBarHeight = Math.min(48, height);
  const minVisibleX = Math.min(64, width);
  const minVisibleY = Math.min(24, grabBarHeight);

  const isVisibleOnAnyDisplay = displays.some((area) => {
    const overlapX =
      Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const overlapY =
      Math.min(y + grabBarHeight, area.y + area.height) - Math.max(y, area.y);
    return overlapX >= minVisibleX && overlapY >= minVisibleY;
  });

  if (isVisibleOnAnyDisplay) {
    return { x, y, width, height, ...extraFields };
  }

  const primary = displays[0];
  const margin = 24;
  const maxX = Math.max(primary.x + margin, primary.x + primary.width - width - margin);
  const maxY = Math.max(primary.y + margin, primary.y + primary.height - height - margin);
  const clampedX = Math.min(maxX, Math.max(primary.x + margin, x));
  const clampedY = Math.min(maxY, Math.max(primary.y + margin, y));

  return {
    x: Math.round(clampedX),
    y: Math.round(clampedY),
    width,
    height,
    ...extraFields
  };
}

/**
 * 窗口贴近当前显示器工作区四边 `<= thresholdPx` 时执行轻柔边缘吸附对齐。
 */
export function snapBoundsToWorkAreaEdges(
  bounds: TransparentWindowBounds,
  workArea: DisplayWorkArea,
  thresholdPx = EDGE_SNAP_THRESHOLD_PX
): { bounds: TransparentWindowBounds; snappedX: boolean; snappedY: boolean } {
  const width = Math.round(bounds.width);
  const height = Math.round(bounds.height);
  let nextX = Math.round(bounds.x);
  let nextY = Math.round(bounds.y);

  if (
    !workArea ||
    !Number.isFinite(workArea.x) ||
    !Number.isFinite(workArea.y) ||
    !Number.isFinite(workArea.width) ||
    !Number.isFinite(workArea.height) ||
    workArea.width <= 0 ||
    workArea.height <= 0 ||
    !Number.isFinite(thresholdPx) ||
    thresholdPx < 0
  ) {
    return {
      bounds: { x: nextX, y: nextY, width, height },
      snappedX: false,
      snappedY: false
    };
  }

  const leftEdge = Math.round(workArea.x);
  const rightEdge = Math.round(workArea.x + workArea.width);
  const topEdge = Math.round(workArea.y);
  const bottomEdge = Math.round(workArea.y + workArea.height);

  const distLeft = Math.abs(nextX - leftEdge);
  const distRight = Math.abs(nextX + width - rightEdge);
  let snappedX = false;

  if (distLeft <= thresholdPx && distRight <= thresholdPx) {
    nextX = distLeft <= distRight ? leftEdge : rightEdge - width;
    snappedX = true;
  } else if (distLeft <= thresholdPx) {
    nextX = leftEdge;
    snappedX = true;
  } else if (distRight <= thresholdPx) {
    nextX = rightEdge - width;
    snappedX = true;
  }

  const distTop = Math.abs(nextY - topEdge);
  const distBottom = Math.abs(nextY + height - bottomEdge);
  let snappedY = false;

  if (distTop <= thresholdPx && distBottom <= thresholdPx) {
    nextY = distTop <= distBottom ? topEdge : bottomEdge - height;
    snappedY = true;
  } else if (distTop <= thresholdPx) {
    nextY = topEdge;
    snappedY = true;
  } else if (distBottom <= thresholdPx) {
    nextY = bottomEdge - height;
    snappedY = true;
  }

  return {
    bounds: { x: nextX, y: nextY, width, height },
    snappedX,
    snappedY
  };
}

export function formatTimestamp(date: Date): string {
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());

  return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function getBasename(filePath: string): string {
  const parts = filePath.split("/");
  const fileName = parts[parts.length - 1] ?? filePath;
  return fileName.replace(/\.md$/i, "");
}

function unquoteYamlTopLevelKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function extractTopLevelYamlKeyFromLine(rawLine: string): string | null {
  if (!rawLine || /^[ \t]/.test(rawLine)) {
    return null;
  }
  const trimmed = rawLine.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }
  const colonIndex = rawLine.indexOf(":");
  if (colonIndex <= 0) {
    return null;
  }
  const key = unquoteYamlTopLevelKey(rawLine.slice(0, colonIndex));
  return key.length > 0 ? key : null;
}

/**
 * 精准剥离笔记 Frontmatter 中的便签技术属性（含 21 项旧版英文属性与全部中文别名属性）：
 * - 若 Frontmatter 仅包含便签属性（如 14+ 行旧版英文属性），彻底移除整个 `--- ... ---` 块及分隔空行，
 *   保留 UTF-8 BOM（若有）且确保正文逐字节 100% 一致；
 * - 若 Frontmatter 还包含用户自定义属性（如 tags、aliases、created、分类 等），
 *   仅移除便签属性行及其缩进子块，100% 原样保留用户自定义属性、列表缩进、注释与换行格式。
 */
export function stripStickyPropertiesFromFrontmatter(rawMarkdown: string): {
  cleanedMarkdown: string;
  changed: boolean;
  remainingKeys: string[];
} {
  const hasBom = rawMarkdown.startsWith(UTF8_BOM);
  const bomPrefix = hasBom ? UTF8_BOM : "";
  const parts = splitFrontmatter(rawMarkdown);

  if (!parts.frontmatter) {
    return {
      cleanedMarkdown: rawMarkdown,
      changed: false,
      remainingKeys: []
    };
  }

  const fmWithoutBom = parts.frontmatter.startsWith(UTF8_BOM)
    ? parts.frontmatter.slice(UTF8_BOM.length)
    : parts.frontmatter;

  const envelopeMatch = fmWithoutBom.match(
    /^---(\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)(---[ \t]*(?:\r\n|\n|\r)*)$/
  );

  if (!envelopeMatch) {
    // 处理空 Frontmatter（如 ---\n---）场景
    return {
      cleanedMarkdown: rawMarkdown,
      changed: false,
      remainingKeys: []
    };
  }

  const lineEnding = envelopeMatch[1];
  const yamlBody = envelopeMatch[2];
  const closingAndTrailing = envelopeMatch[3];
  const yamlLines = yamlBody.split(/\r\n|\n|\r/);

  // 保护普通笔记自有 YAML 属性：仅当显式含便签标记或插件专属技术键时才执行剥离
  if (!hasManagedStickyFrontmatter(parts.frontmatter)) {
    const allTopLevelKeys: string[] = [];
    for (const rawLine of yamlLines) {
      const topLevelKey = extractTopLevelYamlKeyFromLine(rawLine);
      if (topLevelKey !== null && !allTopLevelKeys.includes(topLevelKey)) {
        allTopLevelKeys.push(topLevelKey);
      }
    }
    return {
      cleanedMarkdown: rawMarkdown,
      changed: false,
      remainingKeys: allTopLevelKeys
    };
  }

  const keptLines: string[] = [];
  const remainingKeys: string[] = [];
  let removingStickyBlock = false;
  let removedAnyStickyKey = false;

  for (const rawLine of yamlLines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (!removingStickyBlock) {
        keptLines.push(rawLine);
      }
      continue;
    }

    if (trimmed.startsWith("#")) {
      const isIndentedComment = /^[ \t]+#/.test(rawLine);
      if (isIndentedComment && removingStickyBlock) {
        continue;
      }
      removingStickyBlock = false;
      keptLines.push(rawLine);
      continue;
    }

    const topLevelKey = extractTopLevelYamlKeyFromLine(rawLine);
    if (topLevelKey !== null) {
      if (ALL_STICKY_FRONTMATTER_KEYS.has(topLevelKey)) {
        removingStickyBlock = true;
        removedAnyStickyKey = true;
        continue;
      }

      removingStickyBlock = false;
      if (!remainingKeys.includes(topLevelKey)) {
        remainingKeys.push(topLevelKey);
      }
      keptLines.push(rawLine);
      continue;
    }

    // 缩进续行或列表项（如 tags 下的 "  - work"）
    if (removingStickyBlock) {
      continue;
    }
    keptLines.push(rawLine);
  }

  if (!removedAnyStickyKey) {
    return {
      cleanedMarkdown: rawMarkdown,
      changed: false,
      remainingKeys
    };
  }

  if (remainingKeys.length === 0) {
    const pureMarkdown = `${bomPrefix}${parts.body}`;
    return {
      cleanedMarkdown: pureMarkdown,
      changed: pureMarkdown !== rawMarkdown,
      remainingKeys: []
    };
  }

  // 清理因剥离首尾属性后残留的多余空行（但保留用户属性之间的内部空行）
  while (keptLines.length > 0 && keptLines[0].trim() === "") {
    keptLines.shift();
  }
  while (keptLines.length > 0 && keptLines[keptLines.length - 1].trim() === "") {
    keptLines.pop();
  }

  const rebuiltFrontmatter = `${bomPrefix}---${lineEnding}${keptLines.join(
    lineEnding
  )}${lineEnding}${closingAndTrailing}`;
  const cleanedMarkdown = `${rebuiltFrontmatter}${parts.body}`;

  return {
    cleanedMarkdown,
    changed: cleanedMarkdown !== rawMarkdown,
    remainingKeys
  };
}
