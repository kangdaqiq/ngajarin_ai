import type { QuranTajwidHighlight } from '../types/lesson';

export interface TajwidTextSegment {
  text: string;
  highlight?: QuranTajwidHighlight;
  orderedIndex?: number;
  isCustomFocus?: boolean;
}

export interface OrderedTajwidEntry {
  highlight: QuranTajwidHighlight;
  orderedIndex: number;
  rawStart: number;
  rawEnd: number;
}

// Arabic diacritics (harakat), tatweel, small Quranic annotation marks, and waqaf signs
const ARABIC_DIACRITIC_RE = /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/;
const ARABIC_BASE_LETTER_RE = /[\u0621-\u063A\u0641-\u064A\u0671]/;

function normalizeArabicBaseChar(ch: string): string {
  switch (ch) {
    case '\u0622': // آ
    case '\u0623': // أ
    case '\u0625': // إ
    case '\u0671': // ٱ (alif wasl)
      return '\u0627'; // ا
    case '\u0649': // ى
      return '\u064A'; // ي
    case '\u0629': // ة
      return '\u0647'; // ه
    default:
      return ch;
  }
}

interface IndexedBaseChar {
  norm: string;
  start: number;
  end: number;
}

function buildBaseCharIndex(text: string): IndexedBaseChar[] {
  const result: IndexedBaseChar[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ARABIC_BASE_LETTER_RE.test(ch)) {
      const start = i;
      let end = i + 1;
      while (end < text.length && ARABIC_DIACRITIC_RE.test(text[end]!)) {
        end += 1;
      }
      result.push({
        norm: normalizeArabicBaseChar(ch),
        start,
        end,
      });
      i = end;
    } else {
      i += 1;
    }
  }
  return result;
}

function normalizeSnippetBaseLetters(snippet: string): string {
  let out = '';
  for (let i = 0; i < snippet.length; i += 1) {
    const ch = snippet[i]!;
    if (ARABIC_BASE_LETTER_RE.test(ch)) {
      out += normalizeArabicBaseChar(ch);
    }
  }
  return out;
}

function findSnippetRangeIndependent(
  arabic: string,
  baseIndex: IndexedBaseChar[],
  baseJoined: string,
  snippet: string,
  exactUsedPairs: Set<string>
): { start: number; end: number } | null {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return null;

  // 1. Exact substring match first (only skip identical [start:end] already claimed)
  let searchFrom = 0;
  while (searchFrom < arabic.length) {
    const idx = arabic.indexOf(cleanSnippet, searchFrom);
    if (idx === -1) break;
    let end = idx + cleanSnippet.length;
    while (end < arabic.length && ARABIC_DIACRITIC_RE.test(arabic[end]!)) {
      end += 1;
    }
    const pairKey = `${idx}:${end}`;
    if (!exactUsedPairs.has(pairKey)) {
      return { start: idx, end };
    }
    searchFrom = idx + 1;
  }

  // 2. Fallback: diacritic-insensitive Arabic base-letter match
  const needle = normalizeSnippetBaseLetters(cleanSnippet);
  if (needle.length < 2) return null;

  let baseFrom = 0;
  while (baseFrom < baseJoined.length) {
    const basePos = baseJoined.indexOf(needle, baseFrom);
    if (basePos === -1) break;
    const first = baseIndex[basePos];
    const last = baseIndex[basePos + needle.length - 1];
    if (first && last) {
      const pairKey = `${first.start}:${last.end}`;
      if (!exactUsedPairs.has(pairKey)) {
        return { start: first.start, end: last.end };
      }
    }
    baseFrom = basePos + 1;
  }

  return null;
}

/**
 * Orders Tajwid highlights from the beginning of the ayah to the end,
 * AND computes non-overlapping display segments so adjacent rules sharing a middle word
 * (e.g. مَوْعِظَةٌ مِّنْ + مِّنْ رَّبِّهٖ) BOTH remain visible & color-coded in the ayah text.
 */
export function prepareAyahTajwidDisplay(
  arabic: string,
  highlights: QuranTajwidHighlight[],
  priorityOrderedIndex?: number | null,
  customHighlightSnippet?: string | null
): {
  ordered: OrderedTajwidEntry[];
  segments: TajwidTextSegment[];
  hasCustomFocusMatch: boolean;
} {
  if (!arabic || (highlights.length === 0 && !customHighlightSnippet?.trim())) {
    return {
      ordered: highlights.map((h, i) => ({
        highlight: h,
        orderedIndex: i,
        rawStart: -1,
        rawEnd: -1,
      })),
      segments: [{ text: arabic }],
      hasCustomFocusMatch: false,
    };
  }

  const baseIndex = buildBaseCharIndex(arabic);
  const baseJoined = baseIndex.map((b) => b.norm).join('');
  const exactUsedPairs = new Set<string>();

  const located = highlights.map((highlight, originalIdx) => {
    const range = findSnippetRangeIndependent(
      arabic,
      baseIndex,
      baseJoined,
      highlight.arabicSnippet,
      exactUsedPairs
    );
    if (range) {
      exactUsedPairs.add(`${range.start}:${range.end}`);
    }
    return {
      highlight,
      originalIdx,
      rawStart: range ? range.start : Number.MAX_SAFE_INTEGER,
      rawEnd: range ? range.end : -1,
    };
  });

  // Sort strictly by appearance order in the ayah (front/rightmost in RTL -> end/leftmost)
  located.sort((a, b) => {
    if (a.rawStart !== b.rawStart) return a.rawStart - b.rawStart;
    if (a.rawEnd !== b.rawEnd) return a.rawEnd - b.rawEnd;
    return a.originalIdx - b.originalIdx;
  });

  const ordered: OrderedTajwidEntry[] = located.map((item, idx) => ({
    highlight: item.highlight,
    orderedIndex: idx,
    rawStart: item.rawStart === Number.MAX_SAFE_INTEGER ? -1 : item.rawStart,
    rawEnd: item.rawEnd,
  }));

  // Build non-overlapping display spans while preserving EVERY located highlight
  const validSpans: Array<{
    start: number;
    end: number;
    highlight?: QuranTajwidHighlight;
    orderedIndex?: number;
    isCustomFocus?: boolean;
  }> = ordered
    .filter((o) => o.rawStart >= 0 && o.rawEnd > o.rawStart)
    .map((o) => ({
      start: o.rawStart,
      end: o.rawEnd,
      highlight: o.highlight,
      orderedIndex: o.orderedIndex,
    }));

  // Optional free-form Arabic phrase focus from AI tutor (e.g. highlighting a word for meaning/mufrodat)
  let hasCustomFocusMatch = false;
  const cleanCustom = customHighlightSnippet?.trim() ?? '';
  if (cleanCustom && normalizeSnippetBaseLetters(cleanCustom).length >= 2) {
    const customRange = findSnippetRangeIndependent(
      arabic,
      baseIndex,
      baseJoined,
      cleanCustom,
      new Set<string>()
    );
    if (customRange && customRange.end > customRange.start) {
      hasCustomFocusMatch = true;
      validSpans.push({
        start: customRange.start,
        end: customRange.end,
        isCustomFocus: true,
      });
      validSpans.sort((a, b) => {
        if (a.start !== b.start) return a.start - b.start;
        // Prioritize custom focus when starting at the exact same position
        if (Boolean(a.isCustomFocus) !== Boolean(b.isCustomFocus)) {
          return a.isCustomFocus ? -1 : 1;
        }
        return a.end - b.end;
      });
    }
  }

  if (validSpans.length === 0) {
    return { ordered, segments: [{ text: arabic }], hasCustomFocusMatch: false };
  }

  const resolved: typeof validSpans = [];
  for (const cur of validSpans) {
    const prev = resolved[resolved.length - 1];
    if (!prev || prev.end <= cur.start) {
      resolved.push({ ...cur });
      continue;
    }

    // Overlap detected (common in Arabic when two adjacent Tajwid rules share a middle word,
    // or when AI tutor highlights a free-form phrase overlapping a Tajwid span).
    const prevHasPriority =
      Boolean(prev.isCustomFocus) ||
      (priorityOrderedIndex !== undefined &&
        priorityOrderedIndex !== null &&
        priorityOrderedIndex === prev.orderedIndex);
    const curHasPriority =
      Boolean(cur.isCustomFocus) ||
      (priorityOrderedIndex !== undefined &&
        priorityOrderedIndex !== null &&
        priorityOrderedIndex === cur.orderedIndex);

    if (prevHasPriority && !curHasPriority) {
      let nextStart = prev.end;
      while (nextStart < cur.end && /\s/.test(arabic[nextStart]!)) {
        nextStart += 1;
      }
      if (nextStart < cur.end) {
        resolved.push({ ...cur, start: nextStart });
      }
    } else {
      let prevEnd = cur.start;
      while (prevEnd > prev.start && /\s/.test(arabic[prevEnd - 1]!)) {
        prevEnd -= 1;
      }
      if (prevEnd > prev.start) {
        prev.end = prevEnd;
        resolved.push({ ...cur });
      } else if (curHasPriority) {
        resolved[resolved.length - 1] = { ...cur };
      }
    }
  }

  const segments: TajwidTextSegment[] = [];
  let cursor = 0;
  for (const span of resolved) {
    if (span.start > cursor) {
      segments.push({ text: arabic.slice(cursor, span.start) });
    }
    segments.push({
      text: arabic.slice(span.start, span.end),
      highlight: span.highlight,
      orderedIndex: span.orderedIndex,
      isCustomFocus: span.isCustomFocus,
    });
    cursor = span.end;
  }
  if (cursor < arabic.length) {
    segments.push({ text: arabic.slice(cursor) });
  }

  return { ordered, segments, hasCustomFocusMatch };
}

/**
 * Convenience wrapper for components that only need the segmented Arabic text.
 */
export function segmentArabicByTajwid(
  arabic: string,
  highlights: QuranTajwidHighlight[]
): TajwidTextSegment[] {
  return prepareAyahTajwidDisplay(arabic, highlights).segments;
}

/**
 * Checks whether a highlight query (matchText or label from tutor highlight_box)
 * specifically targets a given Tajwid item.
 */
export function matchesTajwidQuery(
  highlight: QuranTajwidHighlight,
  query?: string
): boolean {
  const q = query?.trim();
  if (!q) return false;
  const lowerQ = q.toLowerCase();
  const rule = highlight.ruleName.toLowerCase();
  const cat = highlight.category.toLowerCase().replace('_', ' ');

  if (rule.includes(lowerQ) || lowerQ.includes(rule)) return true;
  if (lowerQ.includes(cat)) return true;

  const normQ = normalizeSnippetBaseLetters(q);
  const normSnippet = normalizeSnippetBaseLetters(highlight.arabicSnippet);
  if (normQ.length >= 2 && normSnippet.length >= 2) {
    if (normSnippet.includes(normQ) || normQ.includes(normSnippet)) return true;
  }

  return false;
}
