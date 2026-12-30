export interface SelfWriteRecord {
  fingerprint: string;
  writtenAt: number;
}

export type ExternalModifyDecision = "ignore_self" | "external_change";

export type WindowSyncResolution = "noop" | "auto_apply" | "conflict";

export interface SmartMergeDiffSummary {
  externalAdded: string[];
  externalRemoved: string[];
  localAdded: string[];
  localRemoved: string[];
  conflictLines: string[];
}

export interface SmartMergeResult {
  status: "noop" | "auto_apply" | "auto_merged" | "conflict";
  mergedBody: string;
  summary: SmartMergeDiffSummary;
}

/**
 * 确定性 64-bit FNV-1a 文本指纹（无 Node/WebCrypto 依赖，跨进程与测试一致）。
 */
export function computeContentFingerprint(content: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;

  for (let i = 0; i < content.length; i += 1) {
    const code = content.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }

  return `${(h1 >>> 0).toString(16).padStart(8, "0")}-${(h2 >>> 0)
    .toString(16)
    .padStart(8, "0")}-${content.length}`;
}

/**
 * 管理外部文件热同步与自身写入防回环：
 * 只有当磁盘新内容与最近一次本插件写入的精确指纹一致且在冷却窗内，才判定为自写事件；
 * 即使外部编辑器或自动化工具紧随其后写入不同内容，也绝不会被误忽略。
 */
export class ExternalSyncCoordinator {
  private readonly selfWrites = new Map<string, SelfWriteRecord[]>();
  private revisionCounter = 0;

  constructor(private readonly selfWriteGraceMs = 2000) {}

  recordSelfWrite(fileKey: string, fullContent: string, now = Date.now()): void {
    const fingerprint = computeContentFingerprint(fullContent);
    const list = this.pruneExpired(fileKey, now);
    list.push({ fingerprint, writtenAt: now });
    // 仅保留最近 5 条，防止高频保存堆积
    if (list.length > 5) {
      list.splice(0, list.length - 5);
    }
    this.selfWrites.set(fileKey, list);
  }

  evaluateExternalModify(
    fileKey: string,
    diskContent: string,
    now = Date.now()
  ): ExternalModifyDecision {
    const list = this.pruneExpired(fileKey, now);
    const fingerprint = computeContentFingerprint(diskContent);
    const matchIndex = list.findIndex((item) => item.fingerprint === fingerprint);

    if (matchIndex !== -1) {
      // 命中自写回环：移除已消费记录并返回忽略
      list.splice(matchIndex, 1);
      if (list.length === 0) {
        this.selfWrites.delete(fileKey);
      } else {
        this.selfWrites.set(fileKey, list);
      }
      return "ignore_self";
    }

    return "external_change";
  }

  nextRevision(): number {
    this.revisionCounter += 1;
    return this.revisionCounter;
  }

  clear(fileKey: string): void {
    this.selfWrites.delete(fileKey);
  }

  clearAll(): void {
    this.selfWrites.clear();
  }

  private pruneExpired(fileKey: string, now: number): SelfWriteRecord[] {
    const existing = this.selfWrites.get(fileKey) ?? [];
    const active = existing.filter(
      (entry) => now - entry.writtenAt <= this.selfWriteGraceMs
    );
    if (active.length === 0) {
      this.selfWrites.delete(fileKey);
    } else {
      this.selfWrites.set(fileKey, active);
    }
    return active;
  }
}

/**
 * 决策窗口收到外部同步内容时应采取的动作，避免覆盖用户正在输入的未保存文字（向后兼容接口）。
 */
export function resolveWindowSyncAction(params: {
  currentEditorBody: string;
  lastSyncedBody: string;
  incomingBody: string;
  hasPendingLocalSave: boolean;
}): WindowSyncResolution {
  const {
    currentEditorBody,
    lastSyncedBody,
    incomingBody,
    hasPendingLocalSave
  } = params;

  if (incomingBody === currentEditorBody) {
    return "noop";
  }

  if (!hasPendingLocalSave && currentEditorBody === lastSyncedBody) {
    return "auto_apply";
  }

  return "conflict";
}

interface ParsedBodyLines {
  lines: string[];
  hasTrailingNewline: boolean;
}

interface SlotEditInterval {
  startSlot: number;
  endSlot: number;
  pureInsert: boolean;
  rep: string[];
}

function createEmptyMergeSummary(): SmartMergeDiffSummary {
  return {
    externalAdded: [],
    externalRemoved: [],
    localAdded: [],
    localRemoved: [],
    conflictLines: []
  };
}

function normalizeLineEndingsToLf(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function detectPreferredEol(...sources: string[]): string {
  for (const source of sources) {
    if (source.includes("\r\n")) {
      return "\r\n";
    }
    if (source.includes("\r")) {
      return "\r";
    }
  }
  return "\n";
}

function parseLogicalLines(text: string): ParsedBodyLines {
  if (!text) {
    return { lines: [], hasTrailingNewline: false };
  }

  const normalized = normalizeLineEndingsToLf(text);
  const hasTrailingNewline = normalized.endsWith("\n");
  const stripped = hasTrailingNewline ? normalized.slice(0, -1) : normalized;

  return {
    lines: stripped.split("\n"),
    hasTrailingNewline
  };
}

function arraysEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

/**
 * LCS 动态规划矩阵单元格上限（约 1 MB Int32Array），超出上限时安全降级为首尾公共前后缀对齐（块级冲突），
 * 防止超大文件触发百 MB 级内存暴涨。
 */
export const MAX_LCS_DP_CELLS = 250_000;

/**
 * 计算基准行序列 `base` 与目标行序列 `target` 的最长公共子序列（LCS）对齐索引对。
 */
function computeLineLcsMatches(
  base: string[],
  target: string[]
): Array<[number, number]> {
  const n = base.length;
  const m = target.length;
  if (n === 0 || m === 0) {
    return [];
  }

  let prefix = 0;
  while (prefix < n && prefix < m && base[prefix] === target[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    base[n - 1 - suffix] === target[m - 1 - suffix]
  ) {
    suffix += 1;
  }

  const matches: Array<[number, number]> = [];
  for (let i = 0; i < prefix; i += 1) {
    matches.push([i, i]);
  }

  const midN = n - prefix - suffix;
  const midM = m - prefix - suffix;

  if (midN > 0 && midM > 0 && midN * midM <= MAX_LCS_DP_CELLS) {
    const width = midM + 1;
    const dp = new Int32Array((midN + 1) * width);

    for (let i = midN - 1; i >= 0; i -= 1) {
      const baseLine = base[prefix + i];
      const rowOffset = i * width;
      const nextRowOffset = (i + 1) * width;

      for (let j = midM - 1; j >= 0; j -= 1) {
        if (baseLine === target[prefix + j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < midN && j < midM) {
      if (base[prefix + i] === target[prefix + j]) {
        matches.push([prefix + i, prefix + j]);
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
        i += 1;
      } else {
        j += 1;
      }
    }
  }

  for (let k = suffix - 1; k >= 0; k -= 1) {
    matches.push([n - 1 - k, m - 1 - k]);
  }

  return matches;
}

function extractDiffLines(
  base: string[],
  target: string[],
  matches: Array<[number, number]>
): { added: string[]; removed: string[] } {
  const matchedBase = new Set<number>();
  const matchedTarget = new Set<number>();

  for (const [bIdx, tIdx] of matches) {
    matchedBase.add(bIdx);
    matchedTarget.add(tIdx);
  }

  const removed: string[] = [];
  for (let i = 0; i < base.length; i += 1) {
    if (!matchedBase.has(i) && base[i].trim().length > 0) {
      removed.push(base[i]);
    }
  }

  const added: string[] = [];
  for (let j = 0; j < target.length; j += 1) {
    if (!matchedTarget.has(j) && target[j].trim().length > 0) {
      added.push(target[j]);
    }
  }

  return { added, removed };
}

function stripListTaskPrefix(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]]?\](?=[ \t]|$)[ \t]*)?/, "")
    .trim();
}

function scoreLineSimilarity(baseLine: string, candidateLine: string): number {
  if (baseLine === candidateLine) {
    return 1;
  }
  const baseCore = stripListTaskPrefix(baseLine);
  const candidateCore = stripListTaskPrefix(candidateLine);
  if (baseCore.length > 0 && baseCore === candidateCore) {
    return 0.95;
  }
  if (
    baseCore.length > 0 &&
    candidateCore.length > 0 &&
    (candidateCore.includes(baseCore) || baseCore.includes(candidateCore))
  ) {
    return 0.6;
  }
  return 0;
}

function buildSlotIntervals(
  base: string[],
  target: string[],
  matches: Array<[number, number]>
): SlotEditInterval[] {
  const baseLength = base.length;
  const intervals: SlotEditInterval[] = [];
  const anchors: Array<[number, number]> = [
    [-1, -1],
    ...matches,
    [baseLength, target.length]
  ];

  for (let k = 0; k < anchors.length - 1; k += 1) {
    const [bPrev, tPrev] = anchors[k];
    const [bNext, tNext] = anchors[k + 1];
    const bStart = bPrev + 1;
    const bEnd = bNext - 1;
    const bCount = bEnd - bStart + 1;
    const rep = target.slice(tPrev + 1, tNext);

    if (bStart > bEnd) {
      if (rep.length > 0) {
        const gapSlot = 2 * bNext;
        intervals.push({
          startSlot: gapSlot,
          endSlot: gapSlot,
          pureInsert: true,
          rep
        });
      }
    } else if (rep.length > bCount) {
      let headScore = 0;
      let tailScore = 0;
      const offset = rep.length - bCount;
      for (let idx = 0; idx < bCount; idx += 1) {
        headScore += scoreLineSimilarity(base[bStart + idx], rep[idx]);
        tailScore += scoreLineSimilarity(base[bStart + idx], rep[offset + idx]);
      }

      if (tailScore > headScore) {
        const leadingGapSlot = 2 * bStart;
        intervals.push({
          startSlot: leadingGapSlot,
          endSlot: leadingGapSlot,
          pureInsert: true,
          rep: rep.slice(0, offset)
        });
        intervals.push({
          startSlot: 2 * bStart + 1,
          endSlot: 2 * bEnd + 1,
          pureInsert: false,
          rep: rep.slice(offset)
        });
      } else {
        intervals.push({
          startSlot: 2 * bStart + 1,
          endSlot: 2 * bEnd + 1,
          pureInsert: false,
          rep: rep.slice(0, bCount)
        });
        const trailingGapSlot = 2 * (bEnd + 1);
        intervals.push({
          startSlot: trailingGapSlot,
          endSlot: trailingGapSlot,
          pureInsert: true,
          rep: rep.slice(bCount)
        });
      }
    } else {
      intervals.push({
        startSlot: 2 * bStart + 1,
        endSlot: 2 * bEnd + 1,
        pureInsert: false,
        rep
      });
    }
  }

  return intervals;
}

function reconstructSideClusterLines(
  base: string[],
  clusterStart: number,
  clusterEnd: number,
  sideIntervals: SlotEditInterval[]
): string[] {
  const out: string[] = [];
  const byStart = new Map<number, SlotEditInterval>();
  for (const interval of sideIntervals) {
    byStart.set(interval.startSlot, interval);
  }

  let slot = clusterStart;
  while (slot <= clusterEnd) {
    const interval = byStart.get(slot);
    if (interval) {
      out.push(...interval.rep);
      slot = interval.endSlot + 1;
      continue;
    }
    if (slot % 2 === 1) {
      out.push(base[(slot - 1) >> 1]);
    }
    slot += 1;
  }

  return out;
}

/**
 * 合并同一间隙处的双端纯新增行（保留本地顺序在前，对完全相同的并发新增非空行自动去重）。
 */
function mergeConcurrentInsertions(
  localLines: string[],
  remoteLines: string[]
): string[] {
  const merged = [...localLines];
  const existingNonEmpty = new Set<string>();

  for (const line of localLines) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      existingNonEmpty.add(trimmed);
    }
  }

  for (const line of remoteLines) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      if (existingNonEmpty.has(trimmed)) {
        continue;
      }
      existingNonEmpty.add(trimmed);
      merged.push(line);
    } else if (
      merged.length > 0 &&
      merged[merged.length - 1].trim().length > 0
    ) {
      merged.push(line);
    }
  }

  return merged;
}

/**
 * 基于 `baseBody` 执行三路行级 LCS 智能合并：
 * - 当外部编辑器或自动化工具在列表/文件末尾追加待办，而本地同时追加不同待办或修改其他不重叠行时，
 *   无损合并并返回 `status: "auto_merged"`（保留原有 CRLF/LF 风格并对并发相同新增行自动去重）；
 * - 仅当同一基准行被双端改成不同内容（或紧邻删除与修改/插入交叉冲突，或超大文件触发块级安全降级）时，
 *   返回 `status: "conflict"` 及改动摘要。
 */
export function mergeExternalMarkdownUpdate(params: {
  baseBody: string;
  currentEditorBody: string;
  incomingBody: string;
  hasPendingLocalSave?: boolean;
}): SmartMergeResult {
  const { baseBody, currentEditorBody, incomingBody } = params;

  const normBase = normalizeLineEndingsToLf(baseBody);
  const normLocal = normalizeLineEndingsToLf(currentEditorBody);
  const normIncoming = normalizeLineEndingsToLf(incomingBody);

  if (normIncoming === normLocal || normIncoming === normBase) {
    return {
      status: "noop",
      mergedBody: currentEditorBody,
      summary: createEmptyMergeSummary()
    };
  }

  const parsedBase = parseLogicalLines(baseBody);
  const parsedRemote = parseLogicalLines(incomingBody);
  const matchBR = computeLineLcsMatches(parsedBase.lines, parsedRemote.lines);
  const remoteDiff = extractDiffLines(
    parsedBase.lines,
    parsedRemote.lines,
    matchBR
  );

  if (normLocal === normBase) {
    return {
      status: "auto_apply",
      mergedBody: incomingBody,
      summary: {
        externalAdded: remoteDiff.added,
        externalRemoved: remoteDiff.removed,
        localAdded: [],
        localRemoved: [],
        conflictLines: []
      }
    };
  }

  const parsedLocal = parseLogicalLines(currentEditorBody);
  const matchBL = computeLineLcsMatches(parsedBase.lines, parsedLocal.lines);
  const localDiff = extractDiffLines(parsedBase.lines, parsedLocal.lines, matchBL);

  // 当空白初始笔记（base 为空）双端各自写入非待办自由段落且内容不同，判定冲突；若为待办/列表项则自动合并
  const isTaskOrListOrBlank = (line: string): boolean =>
    line.trim().length === 0 ||
    /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/.test(line);

  if (
    parsedBase.lines.length === 0 &&
    parsedLocal.lines.length > 0 &&
    parsedRemote.lines.length > 0 &&
    (!parsedLocal.lines.every(isTaskOrListOrBlank) ||
      !parsedRemote.lines.every(isTaskOrListOrBlank))
  ) {
    const conflictSet = new Set<string>();
    for (const line of [...parsedLocal.lines, ...parsedRemote.lines]) {
      if (line.trim().length > 0) {
        conflictSet.add(line);
      }
    }
    return {
      status: "conflict",
      mergedBody: currentEditorBody,
      summary: {
        externalAdded: remoteDiff.added,
        externalRemoved: remoteDiff.removed,
        localAdded: localDiff.added,
        localRemoved: localDiff.removed,
        conflictLines: Array.from(conflictSet)
      }
    };
  }

  const baseLen = parsedBase.lines.length;
  const maxSlot = 2 * baseLen;
  const localIntervals = buildSlotIntervals(
    parsedBase.lines,
    parsedLocal.lines,
    matchBL
  );
  const remoteIntervals = buildSlotIntervals(
    parsedBase.lines,
    parsedRemote.lines,
    matchBR
  );

  const mergedLines: string[] = [];
  const conflictLineSet = new Set<string>();
  let hasConflict = false;

  let lPtr = 0;
  let rPtr = 0;
  let slot = 0;

  while (slot <= maxSlot) {
    while (lPtr < localIntervals.length && localIntervals[lPtr].endSlot < slot) {
      lPtr += 1;
    }
    while (
      rPtr < remoteIntervals.length &&
      remoteIntervals[rPtr].endSlot < slot
    ) {
      rPtr += 1;
    }

    const activeL =
      lPtr < localIntervals.length && localIntervals[lPtr].startSlot <= slot
        ? localIntervals[lPtr]
        : null;
    const activeR =
      rPtr < remoteIntervals.length && remoteIntervals[rPtr].startSlot <= slot
        ? remoteIntervals[rPtr]
        : null;

    if (!activeL && !activeR) {
      if (slot % 2 === 1) {
        mergedLines.push(parsedBase.lines[(slot - 1) >> 1]);
      }
      slot += 1;
      continue;
    }

    const clusterStart = slot;
    let clusterEnd = Math.max(
      activeL ? activeL.endSlot : slot,
      activeR ? activeR.endSlot : slot
    );

    // 扩展连通重叠簇，直至不再跨越新的双端编辑区间
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (let i = lPtr; i < localIntervals.length; i += 1) {
        const iv = localIntervals[i];
        if (iv.startSlot > clusterEnd) {
          break;
        }
        if (iv.endSlot > clusterEnd) {
          clusterEnd = iv.endSlot;
          expanded = true;
        }
      }
      for (let j = rPtr; j < remoteIntervals.length; j += 1) {
        const iv = remoteIntervals[j];
        if (iv.startSlot > clusterEnd) {
          break;
        }
        if (iv.endSlot > clusterEnd) {
          clusterEnd = iv.endSlot;
          expanded = true;
        }
      }
    }

    const clusterLocal: SlotEditInterval[] = [];
    for (let i = lPtr; i < localIntervals.length; i += 1) {
      if (localIntervals[i].startSlot > clusterEnd) {
        break;
      }
      if (localIntervals[i].endSlot >= clusterStart) {
        clusterLocal.push(localIntervals[i]);
      }
    }

    const clusterRemote: SlotEditInterval[] = [];
    for (let j = rPtr; j < remoteIntervals.length; j += 1) {
      if (remoteIntervals[j].startSlot > clusterEnd) {
        break;
      }
      if (remoteIntervals[j].endSlot >= clusterStart) {
        clusterRemote.push(remoteIntervals[j]);
      }
    }

    if (clusterRemote.length === 0) {
      mergedLines.push(
        ...reconstructSideClusterLines(
          parsedBase.lines,
          clusterStart,
          clusterEnd,
          clusterLocal
        )
      );
    } else if (clusterLocal.length === 0) {
      mergedLines.push(
        ...reconstructSideClusterLines(
          parsedBase.lines,
          clusterStart,
          clusterEnd,
          clusterRemote
        )
      );
    } else if (
      clusterStart === clusterEnd &&
      clusterStart % 2 === 0 &&
      clusterLocal.length === 1 &&
      clusterRemote.length === 1 &&
      clusterLocal[0].pureInsert &&
      clusterRemote[0].pureInsert
    ) {
      mergedLines.push(
        ...mergeConcurrentInsertions(clusterLocal[0].rep, clusterRemote[0].rep)
      );
    } else {
      const localClusterLines = reconstructSideClusterLines(
        parsedBase.lines,
        clusterStart,
        clusterEnd,
        clusterLocal
      );
      const remoteClusterLines = reconstructSideClusterLines(
        parsedBase.lines,
        clusterStart,
        clusterEnd,
        clusterRemote
      );

      if (arraysEqual(localClusterLines, remoteClusterLines)) {
        mergedLines.push(...localClusterLines);
      } else {
        hasConflict = true;
        const candidates = [...localClusterLines, ...remoteClusterLines];
        let addedAny = false;
        for (const line of candidates) {
          if (line.trim().length > 0) {
            conflictLineSet.add(line);
            addedAny = true;
          }
        }
        if (!addedAny) {
          for (let s = clusterStart; s <= clusterEnd; s += 1) {
            if (s % 2 === 1) {
              const baseLine = parsedBase.lines[(s - 1) >> 1];
              if (baseLine.trim().length > 0) {
                conflictLineSet.add(baseLine);
              }
            }
          }
        }
      }
    }

    slot = clusterEnd + 1;
  }

  const summary: SmartMergeDiffSummary = {
    externalAdded: remoteDiff.added,
    externalRemoved: remoteDiff.removed,
    localAdded: localDiff.added,
    localRemoved: localDiff.removed,
    conflictLines: Array.from(conflictLineSet)
  };

  if (hasConflict) {
    return {
      status: "conflict",
      mergedBody: currentEditorBody,
      summary
    };
  }

  const eol = detectPreferredEol(incomingBody, baseBody, currentEditorBody);
  const keepTrailingNewline =
    mergedLines.length > 0 &&
    (parsedRemote.hasTrailingNewline || parsedLocal.hasTrailingNewline);
  const mergedBody =
    mergedLines.join(eol) + (keepTrailingNewline ? eol : "");

  return {
    status: "auto_merged",
    mergedBody,
    summary
  };
}
