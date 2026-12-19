/**
 * Shared DOM-native highlight matcher for whiteboard text notes, tables, schemas, and charts.
 * Ensures consistent line/row selection and inline phrase highlighting across Live Mode and
 * Compiled 1x Module Player without misaligned floating overlay boxes.
 */

export function normalizeBoardNewlines(raw: string): string {
  return String(raw ?? '')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n');
}

function normalizeForSearch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'yang',
  'dan',
  'atau',
  'dari',
  'pada',
  'dalam',
  'untuk',
  'dengan',
  'adalah',
  'yaitu',
  'bagian',
  'poin',
  'fokus',
  'penting',
  'materi',
  'tentang',
  'adalah',
  'akan',
  'oleh',
]);

function extractSearchTokens(raw?: string): string[] {
  if (!raw) return [];
  return normalizeForSearch(raw)
    .split(' ')
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

/**
 * Finds the best matching line/row indices inside a list of lines (HandwritingText)
 * or table rows (BoardTable).
 */
export function findMatchedLineIndices(
  lines: string[],
  matchText?: string,
  label?: string,
  contextHint?: string
): number[] {
  if (lines.length === 0) return [];
  const normLines = lines.map((l) => normalizeForSearch(l));

  // 1. Direct substring match on matchText (highest precision)
  const cleanMatch = matchText ? normalizeForSearch(matchText) : '';
  if (cleanMatch.length >= 2) {
    const exactMatches: number[] = [];
    normLines.forEach((nl, idx) => {
      if (nl && nl.includes(cleanMatch)) {
        exactMatches.push(idx);
      }
    });
    if (exactMatches.length > 0) return exactMatches;
  }

  // 2. Direct substring match on label
  const cleanLabel = label ? normalizeForSearch(label) : '';
  if (cleanLabel.length >= 3) {
    const labelMatches: number[] = [];
    normLines.forEach((nl, idx) => {
      if (nl && nl.includes(cleanLabel)) {
        labelMatches.push(idx);
      }
    });
    if (labelMatches.length > 0) return labelMatches;
  }

  // 3. Token overlap scoring on matchText + label (+ optional contextHint)
  const primaryTokens = extractSearchTokens(`${matchText || ''} ${label || ''}`);
  const tokens = primaryTokens.length > 0 ? primaryTokens : extractSearchTokens(contextHint);
  if (tokens.length === 0) return [];

  let bestScore = 0;
  const scores = normLines.map((nl) => {
    if (!nl) return 0;
    let score = 0;
    for (const tok of tokens) {
      if (nl.includes(tok)) score += tok.length >= 5 ? 2 : 1;
    }
    if (score > bestScore) bestScore = score;
    return score;
  });

  if (bestScore <= 0) return [];
  const threshold = Math.max(1, bestScore - 1);
  const hits: number[] = [];
  scores.forEach((s, idx) => {
    if (s >= threshold) hits.push(idx);
  });
  return hits.slice(0, 4);
}

export interface HighlightedTextPart {
  text: string;
  highlighted: boolean;
}

/**
 * Splits a single line/cell string into plain vs inline-highlighted segments
 * matching the tutor's `matchText` phrase (case-insensitive).
 */
export function splitTextByHighlightPhrase(
  text: string,
  matchText?: string
): HighlightedTextPart[] {
  const cleanQuery = matchText?.trim();
  if (!text || !cleanQuery || cleanQuery.length < 2) {
    return [{ text, highlighted: false }];
  }

  const escaped = cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    const regex = new RegExp(`(${escaped})`, 'gi');
    const parts = text.split(regex);
    if (parts.length <= 1) {
      return [{ text, highlighted: false }];
    }
    return parts
      .filter((p) => p.length > 0)
      .map((p) => ({
        text: p,
        highlighted: p.toLowerCase() === cleanQuery.toLowerCase(),
      }));
  } catch {
    return [{ text, highlighted: false }];
  }
}
