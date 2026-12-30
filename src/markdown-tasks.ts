import {
  getFenceOpeningInfo,
  getPreferredLineEnding,
  isClosingFenceLine,
  splitLinesPreserveEndings,
  stripTrailingLineEnding
} from "./sticky-controls";

export interface ParsedMarkdownTask {
  taskIndex: number;
  lineIndex: number;
  checked: boolean;
  statusChar: string;
  text: string;
}

export interface ToggleTaskResult {
  changed: boolean;
  checked: boolean;
  body: string;
  lineIndex: number;
}

export interface MarkdownTaskSummary {
  total: number;
  completed: number;
}

export interface AppendTaskResult {
  changed: boolean;
  body: string;
}

export interface SinkCompletedTasksResult {
  changed: boolean;
  body: string;
}

export interface PartitionedCompletedTasks {
  activeLines: string[];
  completedTasks: ParsedMarkdownTask[];
  activeBody: string;
  completedLines: string[];
  activeTaskIndices: number[];
}

export interface EditorTextEdit {
  text: string;
  selectionStart: number;
  selectionEnd: number;
  handled: boolean;
}

const TASK_LINE_REGEX =
  /^([ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([^\]]?)(\])(?=[ \t]|$)(.*)$/;

function getLineIndentWidth(cleanLine: string): number {
  let width = 0;
  for (let i = 0; i < cleanLine.length; i += 1) {
    const ch = cleanLine[i];
    if (ch === " ") {
      width += 1;
    } else if (ch === "\t") {
      width += 2;
    } else {
      break;
    }
  }
  return width;
}

function getLineEndingSuffix(rawLine: string): string {
  const match = rawLine.match(/\r\n$|\n$|\r$/);
  return match ? match[0] : "";
}

function sinkTasksInCleanSlice(cleanLines: string[]): string[] {
  const result: string[] = [];
  let cursor = 0;

  while (cursor < cleanLines.length) {
    const line = cleanLines[cursor];
    const taskMatch = line.match(TASK_LINE_REGEX);

    if (!taskMatch) {
      result.push(line);
      cursor += 1;
      continue;
    }

    const baseIndent = getLineIndentWidth(line);
    const items: Array<{ checked: boolean; lines: string[] }> = [];

    while (cursor < cleanLines.length) {
      const itemHeader = cleanLines[cursor];
      if (!itemHeader.trim()) {
        break;
      }

      const itemIndent = getLineIndentWidth(itemHeader);
      const headerTaskMatch = itemHeader.match(TASK_LINE_REGEX);

      if (itemIndent !== baseIndent || !headerTaskMatch) {
        break;
      }

      const checked = (headerTaskMatch[2] || " ").toLowerCase() === "x";
      const childLines: string[] = [];
      cursor += 1;

      while (cursor < cleanLines.length) {
        const candidate = cleanLines[cursor];
        if (!candidate.trim()) {
          break;
        }
        const candidateIndent = getLineIndentWidth(candidate);
        if (candidateIndent <= baseIndent) {
          break;
        }
        childLines.push(candidate);
        cursor += 1;
      }

      const processedChildren =
        childLines.length > 0 ? sinkTasksInCleanSlice(childLines) : [];
      items.push({
        checked,
        lines: [itemHeader, ...processedChildren]
      });
    }

    const activeItems = items.filter((item) => !item.checked);
    const completedItems = items.filter((item) => item.checked);

    for (const item of activeItems) {
      result.push(...item.lines);
    }
    for (const item of completedItems) {
      result.push(...item.lines);
    }
  }

  return result;
}

/**
 * 将每个连续待办列表块中的已完成项 `- [x]` 自动沉底到该连续待办块末尾：
 * - 保留各自子缩进块（并对子任务块递归沉底）；
 * - 严格跳过围栏代码块（``` / ~~~）；
 * - 保留标题、空行与普通段落的相对结构及原始 CRLF/LF 换行符。
 */
export function sinkCompletedMarkdownTasks(
  visibleBody: string
): SinkCompletedTasksResult {
  if (!visibleBody) {
    return { changed: false, body: visibleBody };
  }

  const rawLines = splitLinesPreserveEndings(visibleBody);
  if (rawLines.length <= 1) {
    return { changed: false, body: visibleBody };
  }

  const cleanLines = rawLines.map((line) => stripTrailingLineEnding(line));
  const slotEndings = rawLines.map((line) => getLineEndingSuffix(line));
  const nextCleanLines: string[] = [];

  let index = 0;
  while (index < rawLines.length) {
    const fenceInfo = getFenceOpeningInfo(rawLines[index]);
    if (fenceInfo) {
      const fenceStart = index;
      index += 1;
      while (
        index < rawLines.length &&
        !isClosingFenceLine(rawLines[index], fenceInfo.fence)
      ) {
        index += 1;
      }
      if (index < rawLines.length) {
        index += 1;
      }
      for (let f = fenceStart; f < index; f += 1) {
        nextCleanLines.push(cleanLines[f]);
      }
      continue;
    }

    const sliceStart = index;
    while (index < rawLines.length && !getFenceOpeningInfo(rawLines[index])) {
      index += 1;
    }

    const slice = cleanLines.slice(sliceStart, index);
    nextCleanLines.push(...sinkTasksInCleanSlice(slice));
  }

  let didMove = false;
  for (let i = 0; i < cleanLines.length; i += 1) {
    if (nextCleanLines[i] !== cleanLines[i]) {
      didMove = true;
      break;
    }
  }

  if (!didMove) {
    return { changed: false, body: visibleBody };
  }

  const rebuilt = nextCleanLines
    .map((clean, idx) => `${clean}${slotEndings[idx] ?? ""}`)
    .join("");

  return {
    changed: true,
    body: rebuilt
  };
}

/**
 * 拆分未完成正文行与已完成待办项（严格跳过围栏代码块），供前端「折叠已完成」抽屉渲染与反向取消勾选使用。
 */
export function partitionCompletedTasks(
  visibleBody: string
): PartitionedCompletedTasks {
  if (!visibleBody) {
    return {
      activeLines: [],
      completedTasks: [],
      activeBody: "",
      completedLines: [],
      activeTaskIndices: []
    };
  }

  const rawLines = splitLinesPreserveEndings(visibleBody);
  const cleanLines = rawLines.map((line) => stripTrailingLineEnding(line));
  const tasks = parseMarkdownTasks(visibleBody);
  const taskByLine = new Map<number, ParsedMarkdownTask>();
  for (const task of tasks) {
    taskByLine.set(task.lineIndex, task);
  }

  const hiddenLineIndices = new Set<number>();
  const completedTasks: ParsedMarkdownTask[] = [];
  let activeFence: string | null = null;

  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
    const rawLine = rawLines[lineIndex];
    if (activeFence) {
      if (isClosingFenceLine(rawLine, activeFence)) {
        activeFence = null;
      }
      continue;
    }

    const fenceInfo = getFenceOpeningInfo(rawLine);
    if (fenceInfo) {
      activeFence = fenceInfo.fence;
      continue;
    }

    const task = taskByLine.get(lineIndex);
    if (!task || !task.checked) {
      continue;
    }

    completedTasks.push(task);
    hiddenLineIndices.add(lineIndex);

    // 若已完成待办下方紧跟纯缩进补充文本（且内部不含未完成子待办），一并折叠收纳避免残留孤立缩进行
    const parentIndent = getLineIndentWidth(cleanLines[lineIndex]);
    const attachedDetailIndices: number[] = [];
    let hasActiveSubTask = false;
    let probe = lineIndex + 1;

    while (probe < rawLines.length) {
      if (getFenceOpeningInfo(rawLines[probe])) {
        break;
      }
      const probeClean = cleanLines[probe];
      if (!probeClean.trim()) {
        break;
      }
      const probeIndent = getLineIndentWidth(probeClean);
      if (probeIndent <= parentIndent) {
        break;
      }
      const subTask = taskByLine.get(probe);
      if (subTask) {
        if (!subTask.checked) {
          hasActiveSubTask = true;
          break;
        }
      } else {
        attachedDetailIndices.push(probe);
      }
      probe += 1;
    }

    if (!hasActiveSubTask) {
      for (const detailIdx of attachedDetailIndices) {
        hiddenLineIndices.add(detailIdx);
      }
    }
  }

  const activeLines: string[] = [];
  const completedLines: string[] = [];
  const activeTaskIndices: number[] = [];

  for (let lineIndex = 0; lineIndex < cleanLines.length; lineIndex += 1) {
    if (hiddenLineIndices.has(lineIndex)) {
      completedLines.push(cleanLines[lineIndex]);
      continue;
    }
    activeLines.push(cleanLines[lineIndex]);
    const task = taskByLine.get(lineIndex);
    if (task && !task.checked) {
      activeTaskIndices.push(task.taskIndex);
    }
  }

  const eol = getPreferredLineEnding(visibleBody);
  const hadTrailingNewline = /(?:\r\n|\n|\r)$/.test(visibleBody);
  let activeBody = activeLines.join(eol);
  if (activeLines.length > 0 && hadTrailingNewline) {
    activeBody += eol;
  }

  return {
    activeLines,
    completedTasks,
    activeBody,
    completedLines,
    activeTaskIndices
  };
}

/**
 * 解析 Markdown 正文中的任务复选框（自动跳过围栏代码块内的伪复选框），
 * 返回顺序与 Obsidian MarkdownRenderer 渲染的复选框完全一致。
 */
export function parseMarkdownTasks(visibleBody: string): ParsedMarkdownTask[] {
  const lines = splitLinesPreserveEndings(visibleBody);
  const tasks: ParsedMarkdownTask[] = [];
  let activeFence: string | null = null;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];

    if (activeFence) {
      if (isClosingFenceLine(line, activeFence)) {
        activeFence = null;
      }
      continue;
    }

    const fenceInfo = getFenceOpeningInfo(line);
    if (fenceInfo) {
      activeFence = fenceInfo.fence;
      continue;
    }

    const clean = stripTrailingLineEnding(line);
    const match = clean.match(TASK_LINE_REGEX);
    if (!match) {
      continue;
    }

    const statusChar = match[2] || " ";
    tasks.push({
      taskIndex: tasks.length,
      lineIndex,
      checked: statusChar.toLowerCase() === "x",
      statusChar,
      text: (match[4] ?? "").trim()
    });
  }

  return tasks;
}

/**
 * 统计 Markdown 正文中的待办总数与已完成数（自动忽略围栏代码块内的文本）。
 */
export function summarizeMarkdownTasks(visibleBody: string): MarkdownTaskSummary {
  const tasks = parseMarkdownTasks(visibleBody);
  let completed = 0;
  for (const task of tasks) {
    if (task.checked) {
      completed += 1;
    }
  }
  return { total: tasks.length, completed };
}

/**
 * 在便签正文末尾追加一条未完成待办，保留原有换行风格（CRLF / LF）。
 */
export function appendMarkdownTask(
  visibleBody: string,
  taskText: string
): AppendTaskResult {
  const cleanText = String(taskText ?? "").replace(/\r?\n/g, " ").trim();
  if (!cleanText) {
    return { changed: false, body: visibleBody };
  }

  const eol = visibleBody.includes("\r\n") ? "\r\n" : "\n";
  const trimmedEnd = visibleBody.replace(/(?:\r\n|\n|\r)+$/, "");
  const taskLine = `- [ ] ${cleanText}`;

  if (!trimmedEnd) {
    return { changed: true, body: taskLine };
  }

  return {
    changed: true,
    body: `${trimmedEnd}${eol}${taskLine}`
  };
}

/**
 * 按文档顺序索引切换对应任务行的勾选状态，保留原始缩进、列表符号、尾随文本与换行符。
 */
export function toggleMarkdownTaskAtIndex(
  visibleBody: string,
  taskIndex: number,
  explicitChecked?: boolean
): ToggleTaskResult {
  if (!Number.isInteger(taskIndex) || taskIndex < 0) {
    return {
      changed: false,
      checked: false,
      body: visibleBody,
      lineIndex: -1
    };
  }

  const tasks = parseMarkdownTasks(visibleBody);
  const target = tasks[taskIndex];
  if (!target) {
    return {
      changed: false,
      checked: false,
      body: visibleBody,
      lineIndex: -1
    };
  }

  const lines = splitLinesPreserveEndings(visibleBody);
  const rawLine = lines[target.lineIndex];
  const lineEndingMatch = rawLine.match(/\r\n$|\n$|\r$/);
  const lineEnding = lineEndingMatch ? lineEndingMatch[0] : "";
  const cleanLine = stripTrailingLineEnding(rawLine);
  const match = cleanLine.match(TASK_LINE_REGEX);

  if (!match) {
    return {
      changed: false,
      checked: target.checked,
      body: visibleBody,
      lineIndex: target.lineIndex
    };
  }

  const nextChecked =
    typeof explicitChecked === "boolean" ? explicitChecked : !target.checked;
  const nextStatusChar = nextChecked ? "x" : " ";
  const updatedLine = `${match[1]}${nextStatusChar}${match[3]}${match[4]}${lineEnding}`;

  if (updatedLine === rawLine) {
    return {
      changed: false,
      checked: nextChecked,
      body: visibleBody,
      lineIndex: target.lineIndex
    };
  }

  lines[target.lineIndex] = updatedLine;
  return {
    changed: true,
    checked: nextChecked,
    body: lines.join(""),
    lineIndex: target.lineIndex
  };
}

/**
 * 编辑模式回车智能续行：在 `- [ ] 任务` 或 `1. [ ] 任务` 后回车自动续下一条未完成待办；
 * 若当前行本身为空待办（如 `- [ ] ` / `1. [ ] `）则回车清除前缀退出列表；
 * 严格要求 `]` 后必须为空白或行尾，绝不误伤 `- [A](https://example.com)` 等普通链接列表项。
 */
export function handleTaskEditorEnter(
  text: string,
  selectionStart: number,
  selectionEnd: number
): EditorTextEdit {
  if (selectionStart !== selectionEnd) {
    return { text, selectionStart, selectionEnd, handled: false };
  }

  const lineStart = text.lastIndexOf("\n", selectionStart - 1) + 1;
  const nextNewline = text.indexOf("\n", selectionStart);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;
  const currentLine = text.slice(lineStart, lineEnd).replace(/\r$/, "");
  const beforeCursor = text.slice(lineStart, selectionStart);

  const taskMatch = currentLine.match(
    /^([ \t]*)([-*+]|(\d+)([.)]))([ \t]+\[[^\]]?\])(?=[ \t]|$)([ \t]*)(.*)$/
  );
  if (!taskMatch) {
    return { text, selectionStart, selectionEnd, handled: false };
  }

  const indent = taskMatch[1];
  const marker = taskMatch[2];
  const orderedNum = taskMatch[3];
  const orderedPunct = taskMatch[4];
  const boxSegment = taskMatch[5];
  const bodyAfterBox = taskMatch[7];
  const boxEndOffset = indent.length + marker.length + boxSegment.length;

  // 如果光标在前缀之前，交由浏览器默认回车
  if (beforeCursor.length < boxEndOffset) {
    return { text, selectionStart, selectionEnd, handled: false };
  }

  // 空待办项上按回车：退出待办列表
  if (!bodyAfterBox.trim()) {
    const updated = `${text.slice(0, lineStart)}${indent}${text.slice(lineEnd)}`;
    const nextCursor = lineStart + indent.length;
    return {
      text: updated,
      selectionStart: nextCursor,
      selectionEnd: nextCursor,
      handled: true
    };
  }

  const nextMarker = orderedNum
    ? `${Number.parseInt(orderedNum, 10) + 1}${orderedPunct ?? "."}`
    : marker;
  const insert = `\n${indent}${nextMarker} [ ] `;
  const updated = `${text.slice(0, selectionStart)}${insert}${text.slice(selectionEnd)}`;
  const nextCursor = selectionStart + insert.length;

  return {
    text: updated,
    selectionStart: nextCursor,
    selectionEnd: nextCursor,
    handled: true
  };
}

/**
 * 编辑模式 Ctrl+Enter 快捷切换当前行待办状态：
 * 普通行 -> `- [ ] 行`；`- [ ] 行` -> `- [x] 行`；`- [x] 行` -> `- [ ] 行`。
 */
export function toggleTaskAtCursorLine(
  text: string,
  selectionStart: number,
  selectionEnd: number
): EditorTextEdit {
  const lineStart = text.lastIndexOf("\n", selectionStart - 1) + 1;
  const nextNewline = text.indexOf("\n", selectionStart);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;
  const rawLine = text.slice(lineStart, lineEnd);
  const hasCr = rawLine.endsWith("\r");
  const cleanLine = hasCr ? rawLine.slice(0, -1) : rawLine;

  let nextCleanLine: string;
  let cursorDelta = 0;

  const taskMatch = cleanLine.match(TASK_LINE_REGEX);
  if (taskMatch) {
    const isChecked = (taskMatch[2] || " ").toLowerCase() === "x";
    nextCleanLine = `${taskMatch[1]}${isChecked ? " " : "x"}${taskMatch[3]}${taskMatch[4]}`;
  } else {
    const listMatch = cleanLine.match(/^([ \t]*)([-*+]|\d+[.)])[ \t]+(.*)$/);
    if (listMatch) {
      nextCleanLine = `${listMatch[1]}${listMatch[2]} [ ] ${listMatch[3]}`;
      cursorDelta = 4;
    } else {
      const indentMatch = cleanLine.match(/^([ \t]*)(.*)$/);
      const indent = indentMatch?.[1] ?? "";
      const rest = indentMatch?.[2] ?? cleanLine;
      nextCleanLine = `${indent}- [ ] ${rest}`;
      cursorDelta = 6;
    }
  }

  const replacement = `${nextCleanLine}${hasCr ? "\r" : ""}`;
  const updated = `${text.slice(0, lineStart)}${replacement}${text.slice(lineEnd)}`;

  return {
    text: updated,
    selectionStart: Math.max(lineStart, selectionStart + cursorDelta),
    selectionEnd: Math.max(lineStart, selectionEnd + cursorDelta),
    handled: true
  };
}
