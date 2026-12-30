export function getPreferredLineEnding(value: string): string {
  if (value.includes("\r\n")) {
    return "\r\n";
  }

  if (value.includes("\r")) {
    return "\r";
  }

  return "\n";
}

export function splitLinesPreserveEndings(value: string): string[] {
  const lines = value.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g) ?? [];

  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  return lines;
}

export function stripTrailingLineEnding(value: string): string {
  return value.replace(/\r\n$|\n$|\r$/, "");
}

export function ensureTrailingLineEnding(value: string, lineEnding: string): string {
  return value.match(/\r\n$|\n$|\r$/) ? value : `${value}${lineEnding}`;
}

export function startsWithLineEnding(value: string): boolean {
  return value.startsWith("\r\n") || value.startsWith("\n") || value.startsWith("\r");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function getFenceOpeningInfo(
  line: string
): { fence: string; info: string } | null {
  const content = stripTrailingLineEnding(line);
  const match = content.match(/^[ \t]*(`{3,}|~{3,})[ \t]*(.*)$/);
  if (!match) {
    return null;
  }
  return {
    fence: match[1],
    info: (match[2] ?? "").trim()
  };
}

export function isClosingFenceLine(line: string, openingFence: string): boolean {
  const content = stripTrailingLineEnding(line);
  const fenceChar = openingFence[0];
  const fenceLength = openingFence.length;
  const pattern = new RegExp(
    `^[ \\t]*${escapeRegExp(fenceChar)}{${fenceLength},}[ \\t]*$`
  );

  return pattern.test(content);
}

function getStickyControlsOpeningFence(line: string): string | null {
  const content = stripTrailingLineEnding(line);
  const match = content.match(
    /^[ \t]*(`{3,}|~{3,})[ \t]*sticky-controls(?:[ \t].*)?$/i
  );
  return match?.[1] ?? null;
}

export function extractStickyControlsBlocks(body: string): {
  visibleBody: string;
  hiddenBlocks: string[];
} {
  const lines = splitLinesPreserveEndings(body);
  const visibleLines: string[] = [];
  const hiddenBlocks: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const openingFence = getStickyControlsOpeningFence(lines[index]);

    if (!openingFence) {
      visibleLines.push(lines[index]);
      index += 1;
      continue;
    }

    const blockLines = [lines[index]];
    let cursor = index + 1;
    let foundClosingFence = false;

    while (cursor < lines.length) {
      blockLines.push(lines[cursor]);

      if (isClosingFenceLine(lines[cursor], openingFence)) {
        foundClosingFence = true;
        break;
      }

      cursor += 1;
    }

    if (!foundClosingFence) {
      visibleLines.push(...blockLines);
      index = cursor;
      continue;
    }

    hiddenBlocks.push(blockLines.join(""));
    index = cursor + 1;
  }

  return {
    visibleBody: visibleLines.join(""),
    hiddenBlocks
  };
}

export function restoreStickyControlsBlocks(
  visibleBody: string,
  hiddenBlocks: string[]
): string {
  if (hiddenBlocks.length === 0) {
    return visibleBody;
  }

  const lineEnding = getPreferredLineEnding(
    visibleBody || hiddenBlocks.join("") || "\n"
  );
  const hiddenBody = hiddenBlocks
    .map((block) => ensureTrailingLineEnding(block, lineEnding))
    .join("");

  if (!visibleBody) {
    return hiddenBody;
  }

  return `${hiddenBody}${
    startsWithLineEnding(visibleBody) ? "" : lineEnding
  }${visibleBody}`;
}
