/**
 * Deterministic 0ms line/row matcher for precision whiteboard text & table highlighting.
 *
 * Replaces blind percentage slicing (`region: "middle"` = 28%..72%) by matching actual
 * lines in `HandwritingText` or rows in `BoardTable` against `matchText`, `label`, or
 * distinctive keywords in Kak Arin's narration.
 */

const STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'dari', 'pada', 'dalam', 'untuk', 'dengan', 'adalah', 'akan',
  'bisa', 'dapat', 'harus', 'wajib', 'tidak', 'nggak', 'bukan', 'juga', 'karena', 'sebab',
  'kalau', 'jika', 'saat', 'ketika', 'agar', 'supaya', 'seperti', 'sebagai', 'semua',
  'setiap', 'bagian', 'poin', 'penting', 'pentingnya', 'kunci', 'utama', 'intinya',
  'inti', 'catatan', 'daftar', 'tabel', 'lengkap', 'penjelasan', 'contoh', 'konsep',
  'materi', 'langkah', 'perhatikan', 'fokus', 'lihat', 'disini', 'sini', 'mari', 'kita',
  'kamu', 'kak', 'arin', 'nah', 'jadi', 'yaitu', 'yakni', 'bahwa', 'hanya', 'tetap',
  'tanpa', 'secara', 'lebih', 'sangat', 'paling', 'lain', 'lainnya', 'berikut',
]);

export function normalizeForTextMatch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’`‘]/g, '') // tuma'ninah === tumaninah, i'tidal === itidal, ruku' === ruku
    .replace(/[^a-z0-9\u0600-\u06ff]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDistinctiveTokens(raw?: string): string[] {
  if (!raw) return [];
  const norm = normalizeForTextMatch(raw);
  if (!norm) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const tok of norm.split(' ')) {
    if (tok.length < 3 || STOPWORDS.has(tok) || /^\d+$/.test(tok)) continue;
    if (!seen.has(tok)) {
      seen.add(tok);
      tokens.push(tok);
    }
  }
  return tokens;
}

function tokenMatchesText(normLine: string, token: string): boolean {
  if (!normLine || !token) return false;
  if (normLine.includes(token)) return true;
  // Stem tolerance for minor spelling variations (e.g. "tumanina" vs "tumaninah", "sholat" vs "shalat")
  if (token.length >= 6) {
    const stem = token.slice(0, -1);
    if (normLine.includes(stem)) return true;
  }
  if (token.includes('sholat') && normLine.includes(token.replace('sholat', 'shalat'))) return true;
  if (token.includes('shalat') && normLine.includes(token.replace('shalat', 'sholat'))) return true;
  return false;
}

/**
 * Returns sorted 0-based indices of lines (or table rows) that match the target highlight.
 */
export function findMatchingLineIndices(
  lines: string[],
  matchText?: string,
  label?: string,
  narration?: string
): number[] {
  if (lines.length === 0) return [];

  const normLines = lines.map((l) => normalizeForTextMatch(l));
  const isHeadingLine = (idx: number): boolean =>
    idx === 0 && lines.length > 2 && lines[0]!.trim().endsWith(':');

  const filterOutHeading = (indices: number[]): number[] => {
    const nonHead = indices.filter((i) => !isHeadingLine(i));
    return nonHead.length > 0 ? nonHead : indices;
  };

  // 1. Exact normalized phrase match on `matchText`
  const normMatchText = matchText ? normalizeForTextMatch(matchText) : '';
  if (normMatchText.length >= 3) {
    const phraseHits: number[] = [];
    for (let i = 0; i < normLines.length; i += 1) {
      if (tokenMatchesText(normLines[i]!, normMatchText)) {
        phraseHits.push(i);
      }
    }
    if (phraseHits.length > 0) return filterOutHeading(phraseHits);
  }

  // 2. Distinctive tokens from `matchText` then `label`
  for (const source of [matchText, label]) {
    const tokens = extractDistinctiveTokens(source);
    if (tokens.length === 0) continue;

    // 2a. Prefer lines matching ALL distinctive tokens (e.g. "syarat" + "sah")
    if (tokens.length >= 2) {
      const allHits: number[] = [];
      for (let i = 0; i < normLines.length; i += 1) {
        if (tokens.every((tok) => tokenMatchesText(normLines[i]!, tok))) {
          allHits.push(i);
        }
      }
      if (allHits.length > 0) return filterOutHeading(allHits);
    }

    // 2b. Any distinctive token match
    const anyHits: number[] = [];
    for (let i = 0; i < normLines.length; i += 1) {
      if (tokens.some((tok) => tokenMatchesText(normLines[i]!, tok))) {
        anyHits.push(i);
      }
    }
    if (anyHits.length > 0 && anyHits.length < lines.length) {
      return filterOutHeading(anyHits);
    }
  }

  // 3. Fallback: pick the most selective keyword(s) from narration that match 1..65% of lines
  const narTokens = extractDistinctiveTokens(narration).filter((t) => t.length >= 5);
  if (narTokens.length > 0 && lines.length >= 3) {
    const lineScores = new Array<number>(lines.length).fill(0);
    for (const tok of narTokens) {
      const hits: number[] = [];
      for (let i = 0; i < normLines.length; i += 1) {
        if (!isHeadingLine(i) && tokenMatchesText(normLines[i]!, tok)) {
          hits.push(i);
        }
      }
      if (hits.length > 0 && hits.length <= Math.max(1, Math.floor(lines.length * 0.65))) {
        for (const h of hits) {
          lineScores[h] = (lineScores[h] ?? 0) + 1;
        }
      }
    }
    const maxScore = Math.max(...lineScores);
    if (maxScore > 0) {
      const bestHits: number[] = [];
      for (let i = 0; i < lineScores.length; i += 1) {
        if (lineScores[i] === maxScore) bestHits.push(i);
      }
      if (bestHits.length > 0) return filterOutHeading(bestHits);
    }
  }

  return [];
}

export function isContiguousIndexRange(indices: number[]): boolean {
  if (indices.length <= 1) return true;
  for (let i = 1; i < indices.length; i += 1) {
    if (indices[i]! !== indices[i - 1]! + 1) return false;
  }
  return true;
}
