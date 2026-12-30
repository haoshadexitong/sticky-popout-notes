import { UTF8_BOM } from "./types";

/**
 * 轻量级无依赖 YAML Frontmatter 标量解析器，
 * 用于单元测试环境及无 Obsidian parseYaml 时的兜底。
 */
export function parseSimpleYaml(yamlText: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = yamlText.split(/\r\n|\n|\r/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    // 跳过缩进列表项或嵌套结构行，只处理顶层 key: value
    if (/^[ \t]+/.test(rawLine)) {
      continue;
    }

    const colonIndex = rawLine.indexOf(":");
    if (colonIndex <= 0) {
      continue;
    }

    const key = rawLine.slice(0, colonIndex).trim();
    if (!key) {
      continue;
    }

    const valuePart = rawLine.slice(colonIndex + 1).trim();
    result[key] = parseYamlScalar(valuePart);
  }

  return result;
}

function parseYamlScalar(rawValue: string): unknown {
  if (!rawValue || rawValue === "~" || rawValue === "null") {
    return null;
  }

  if (
    (rawValue.startsWith('"') && rawValue.endsWith('"') && rawValue.length >= 2) ||
    (rawValue.startsWith("'") && rawValue.endsWith("'") && rawValue.length >= 2)
  ) {
    const quote = rawValue[0];
    const inner = rawValue.slice(1, -1);
    return quote === '"'
      ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\")
      : inner.replace(/''/g, "'");
  }

  // 去掉未加引号值后面的行内注释
  const commentIndex = rawValue.indexOf(" #");
  const clean = (commentIndex >= 0 ? rawValue.slice(0, commentIndex) : rawValue).trim();

  if (clean === "true") {
    return true;
  }
  if (clean === "false") {
    return false;
  }
  if (/^-?\d+(?:\.\d+)?$/.test(clean)) {
    const num = Number(clean);
    if (Number.isFinite(num)) {
      return num;
    }
  }

  return clean;
}

function formatYamlValue(value: unknown): string {
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  const str = String(value ?? "");
  const escaped = str.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * 保留既有注释、自定义属性、UTF-8 BOM 与原始换行符，
 * 按键原地更新或追加 YAML Frontmatter 字段。
 */
export function upsertFrontmatterFields(
  frontmatter: string,
  updates: Record<string, string | number | boolean>
): string {
  const entries = Object.entries(updates).filter(
    ([, value]) => value !== undefined && value !== null
  );
  if (entries.length === 0) {
    return frontmatter;
  }

  const hasBom = frontmatter.startsWith(UTF8_BOM);
  const source = hasBom ? frontmatter.slice(UTF8_BOM.length) : frontmatter;
  const lineEnding = source.includes("\r\n")
    ? "\r\n"
    : source.includes("\r")
      ? "\r"
      : "\n";

  if (!source.trim()) {
    const bodyLines = entries.map(([key, value]) => `${key}: ${formatYamlValue(value)}`);
    return `${hasBom ? UTF8_BOM : ""}---${lineEnding}${bodyLines.join(lineEnding)}${lineEnding}---${lineEnding}${lineEnding}`;
  }

  const lines = source.split(/\r\n|\n|\r/);
  const closingIndex = lines.findIndex((line, idx) => idx > 0 && line.trim() === "---");

  if (lines[0]?.trim() !== "---" || closingIndex <= 0) {
    const bodyLines = entries.map(([key, value]) => `${key}: ${formatYamlValue(value)}`);
    return `${hasBom ? UTF8_BOM : ""}---${lineEnding}${bodyLines.join(lineEnding)}${lineEnding}---${lineEnding}${lineEnding}`;
  }

  let currentClosingIndex = closingIndex;

  for (const [key, value] of entries) {
    // 仅匹配行首 0 缩进顶级键，避免误改 theme:\n  color: blue 等缩进子键
    const keyRegex = new RegExp(
      `^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ \\t]*:`
    );
    const formatted = `${key}: ${formatYamlValue(value)}`;
    let existingIndex = -1;

    for (let i = 1; i < currentClosingIndex; i += 1) {
      if (keyRegex.test(lines[i])) {
        existingIndex = i;
        break;
      }
    }

    if (existingIndex !== -1) {
      lines[existingIndex] = formatted;
    } else {
      lines.splice(currentClosingIndex, 0, formatted);
      currentClosingIndex += 1;
    }
  }

  return `${hasBom ? UTF8_BOM : ""}${lines.join(lineEnding)}`;
}
