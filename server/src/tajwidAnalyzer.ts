/**
 * Deterministic Rule-Based Tajwid Engine for EQuran.id (Mushaf Standar Kemenag RI).
 *
 * Eliminates LLM Tajwid hallucinations by analyzing actual Arabic Unicode letters
 * and diacritics (harakat) directly from EQuran.id's official Kemenag Rasm Utsmani text:
 *   - Nun Sukun & Tanwin: Izhar Halqi, Idgham Bighunnah, Idgham Bilaghunnah, Iqlab, Ikhfa Haqiqi, Izhar Wajib
 *   - Mim Sukun: Idgham Mimi (Mislain), Ikhfa Syafawi, Izhar Syafawi
 *   - Ghunnah Musyaddadah (نّ / مّ non-idgham)
 *   - Qalqalah: Qalqalah Sughra, Qalqalah Kubra, Qalqalah Akbar
 *   - Lam: Alif Lam Qamariyah, Alif Lam Syamsiyah, Lam Jalalah Tafkhim, Lam Jalalah Tarqiq
 *   - Mad: Mad Wajib Muttasil, Mad Jaiz Munfasil, Mad Arid Lissukun, Mad Iwadh
 */

export type TajwidCategory =
  | 'nun_tanwin'
  | 'mim'
  | 'qalqalah'
  | 'mad'
  | 'ghunnah'
  | 'lam'
  | 'waqaf';

export interface VerifiedTajwidRule {
  ayahNumber: number;
  arabicSnippet: string;
  ruleName: string;
  category: TajwidCategory;
  explanation: string;
  /** Pedagogical priority (higher = surfaced first when picking highlights for cards) */
  priority: number;
}

export interface ParsedQuranReference {
  surah: number;
  ayah: number;
  endAyah?: number;
}

// Unicode constants for EQuran.id Kemenag Mushaf
const FATHATAN = '\u064B'; // ً
const DAMMATAN = '\u064C'; // ٌ
const KASRATAN = '\u064D'; // ٍ
const FATHA = '\u064E'; // َ
const DAMMA = '\u064F'; // ُ
const KASRA = '\u0650'; // ِ
const SHADDA = '\u0651'; // ّ
const SUKUN = '\u0652'; // ْ
const MADDA_JAIZ = '\u0653'; // ٓ
const MADDA_WAJIB = '\u06E4'; // ۤ
const SUPERSCRIPT_ALEF = '\u0670'; // ٰ
const SMALL_HIGH_MEEM = '\u06E2'; // ۢ (Kemenag Iqlab marker)

// Strong waqaf marks (reciter normally pauses here, so cross-stop sandhi is not applied)
const WAQAF_STOP_MARKS = new Set([
  '\u06D6', // ۖ
  '\u06D7', // ۗ
  '\u06D8', // ۘ
  '\u06D9', // ۙ
  '\u06DA', // ۚ
  '\u06DB', // ۛ
  '\u06DC', // ۜ
  '\u08D6', // ࣖ
]);

const ARABIC_BASE_LETTERS = new Set([
  'ء', 'أ', 'إ', 'آ', 'ؤ', 'ئ', 'ا', 'ب', 'ة', 'ت', 'ث', 'ج', 'ح', 'خ',
  'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق',
  'ك', 'ل', 'م', 'ن', 'ه', 'و', 'ى', 'ي',
]);

const IZHAR_HALQI_LETTERS = new Set(['ء', 'أ', 'إ', 'آ', 'ؤ', 'ئ', 'ه', 'ع', 'ح', 'غ', 'خ']);
const IDGHAM_BIGHUNNAH_LETTERS = new Set(['ي', 'ن', 'م', 'و']);
const IDGHAM_BILAGHUNNAH_LETTERS = new Set(['ل', 'ر']);
const IKHFA_HAQIQI_LETTERS = new Set([
  'ت', 'ث', 'ج', 'د', 'ذ', 'ز', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ف', 'ق', 'ك',
]);
const QALQALAH_LETTERS = new Set(['ق', 'ط', 'ب', 'ج', 'د']);
const QAMARIYAH_LETTERS = new Set([
  'ا', 'أ', 'إ', 'ء', 'ب', 'غ', 'ح', 'ج', 'ك', 'و', 'خ', 'ف', 'ع', 'ق', 'ي', 'م', 'ه',
]);
const SYAMSIYAH_LETTERS = new Set([
  'ت', 'ث', 'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ل', 'ن',
]);

const LETTER_NAMES_ID: Record<string, string> = {
  'ء': 'Hamzah', 'أ': 'Hamzah', 'إ': 'Hamzah', 'آ': 'Hamzah', 'ؤ': 'Hamzah', 'ئ': 'Hamzah',
  'ا': 'Alif/Hamzah', 'ب': "Ba'", 'ة': "Ta' Marbuthah", 'ت': "Ta'", 'ث': "Tsa'",
  'ج': 'Jim', 'ح': "Ha'", 'خ': "Kha'", 'د': 'Dal', 'ذ': 'Dzal', 'ر': "Ra'", 'ز': 'Zay',
  'س': 'Sin', 'ش': 'Syin', 'ص': 'Shad', 'ض': 'Dhad', 'ط': "Tha'", 'ظ': "Zha'",
  'ع': "'Ain", 'غ': 'Ghain', 'ف': "Fa'", 'ق': 'Qaf', 'ك': 'Kaf', 'ل': 'Lam',
  'م': 'Mim', 'ن': 'Nun', 'ه': "Ha'", 'و': 'Wawu', 'ى': 'Alif Maqsurah', 'ي': "Ya'",
};

interface ArabicToken {
  letter: string;
  marks: string;
  wordIndex: number;
  startOffset: number;
  endOffset: number;
  hasWaqafAfter: boolean;
}

interface ParsedWord {
  text: string;
  cleanText: string;
  tokens: ArabicToken[];
  endsWithWaqaf: boolean;
}

function isDiacriticOrMark(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x064b && cp <= 0x065f) ||
    cp === 0x0670 ||
    (cp >= 0x06d6 && cp <= 0x06ed) ||
    (cp >= 0x08d4 && cp <= 0x08ff)
  );
}

function parseAyahIntoWords(arabicText: string): ParsedWord[] {
  // Normalize standalone or leading waqaf marks (e.g. "مُّصِيْبَةٌ ۗ قَالُوْٓا" or "ۗوَلَوْ")
  // so every waqaf mark stays attached to the end of its preceding word.
  const normalized = arabicText
    .replace(/۞/g, '')
    .replace(/\s*([\u06D6-\u06DC\u08D6])\s*/g, '$1 ')
    .trim();

  const rawWords = normalized.split(/\s+/).filter(Boolean);

  const words: ParsedWord[] = [];

  for (let wIdx = 0; wIdx < rawWords.length; wIdx += 1) {
    const word = rawWords[wIdx]!;
    const tokens: ArabicToken[] = [];
    let endsWithWaqaf = false;

    let i = 0;
    while (i < word.length) {
      const ch = word[i]!;
      if (WAQAF_STOP_MARKS.has(ch)) {
        if (tokens.length > 0) {
          tokens[tokens.length - 1]!.hasWaqafAfter = true;
        }
        endsWithWaqaf = true;
        i += 1;
        continue;
      }
      if (!ARABIC_BASE_LETTERS.has(ch)) {
        i += 1;
        continue;
      }

      const startOffset = i;
      i += 1;
      let marks = '';
      let hasWaqafAfter = false;
      while (i < word.length && isDiacriticOrMark(word[i]!)) {
        const m = word[i]!;
        if (WAQAF_STOP_MARKS.has(m)) {
          hasWaqafAfter = true;
          endsWithWaqaf = true;
        } else {
          marks += m;
        }
        i += 1;
      }
      tokens.push({
        letter: ch,
        marks,
        wordIndex: wIdx,
        startOffset,
        endOffset: i,
        hasWaqafAfter,
      });
    }

    const cleanText = word.replace(/[\u06D6-\u06DC\u08D6]/g, '').trim();
    if (tokens.length > 0) {
      words.push({ text: word, cleanText, tokens, endsWithWaqaf });
    }
  }

  return words;
}

function hasTanwin(marks: string): boolean {
  return marks.includes(FATHATAN) || marks.includes(DAMMATAN) || marks.includes(KASRATAN);
}

function hasSukun(marks: string): boolean {
  return marks.includes(SUKUN);
}

function hasShadda(marks: string): boolean {
  return marks.includes(SHADDA);
}

function isVocalizedHamzahAlef(token: ArabicToken): boolean {
  // In Kemenag Mushaf, hamzah qatha' at start of a word is written as bare Alif (ا) + vowel (َ / ِ / ُ / ٰ)
  if (token.letter !== 'ا') return false;
  return (
    token.marks.includes(FATHA) ||
    token.marks.includes(KASRA) ||
    token.marks.includes(DAMMA) ||
    token.marks.includes(SUPERSCRIPT_ALEF)
  );
}

function isSilentFathatanAlif(token: ArabicToken, prevToken: ArabicToken | undefined): boolean {
  const strippedMarks = token.marks.replace(SMALL_HIGH_MEEM, '');
  return (
    token.letter === 'ا' &&
    strippedMarks.length === 0 &&
    Boolean(prevToken && prevToken.marks.includes(FATHATAN))
  );
}

function getLetterDisplayName(token: ArabicToken): string {
  if (token.letter === 'ا' && isVocalizedHamzahAlef(token)) {
    return 'Hamzah';
  }
  return LETTER_NAMES_ID[token.letter] || token.letter;
}

function getEffectiveConsonantForRule(token: ArabicToken): string {
  if (token.letter === 'ا' && isVocalizedHamzahAlef(token)) {
    return 'ء';
  }
  return token.letter;
}

function isLafzulJalalah(word: ParsedWord): boolean {
  // Matches اللّٰه / اَللّٰهُ / لِلّٰهِ / وَاللّٰهُ / بِاللّٰهِ
  const letters = word.tokens.map((t) => t.letter).join('');
  if (!letters.endsWith('لله')) return false;
  const secondLam = word.tokens[word.tokens.length - 2];
  return Boolean(secondLam && secondLam.letter === 'ل' && hasShadda(secondLam.marks));
}

function isIsimMaushulAlladzi(word: ParsedWord): boolean {
  const letters = word.tokens.map((t) => t.letter).join('');
  return /^(?:و|ف|ب|ل)?الذ(?:ي|ين|ان)|^(?:و|ف|ب|ل)?الت(?:ي|ين)/.test(letters);
}

function stripBaseLetters(word: ParsedWord): string {
  return word.tokens.map((t) => t.letter).join('');
}

const IZHAR_WAJIB_WORDS = new Set(['الدنيا', 'دنيا', 'بنيان', 'صنوان', 'قنوان']);

/**
 * Analyzes a single EQuran.id Kemenag Arabic ayah and returns all verified Tajwid rules.
 */
export function analyzeAyahTajwid(ayahNumber: number, arabicText: string): VerifiedTajwidRule[] {
  const words = parseAyahIntoWords(arabicText);
  if (words.length === 0) return [];

  const rules: VerifiedTajwidRule[] = [];
  const seenKeys = new Set<string>();
  // Track target tokens that already received a tasydid because of Idgham (so we don't double-count as standalone Ghunnah)
  const idghamTargetKeys = new Set<string>();

  const addRule = (rule: VerifiedTajwidRule) => {
    const key = `${rule.ruleName}::${rule.arabicSnippet}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    rules.push(rule);
  };

  // Flatten tokens with word/token coordinates for lookahead & lookbehind
  interface FlatEntry {
    wIdx: number;
    tIdx: number;
    token: ArabicToken;
  }
  const flat: FlatEntry[] = [];
  for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
    const w = words[wIdx]!;
    for (let tIdx = 0; tIdx < w.tokens.length; tIdx += 1) {
      flat.push({ wIdx, tIdx, token: w.tokens[tIdx]! });
    }
  }

  const getSnippet = (wIdxA: number, wIdxB?: number): string => {
    const a = words[wIdxA]?.cleanText ?? '';
    if (wIdxB !== undefined && wIdxB !== wIdxA) {
      const b = words[wIdxB]?.cleanText ?? '';
      return `${a} ${b}`.trim();
    }
    return a;
  };

  // Helper: find next real sounded consonant after flat[fIdx] (skipping silent fathatan alif & silent waqaf)
  const findNextSounded = (
    fIdx: number
  ): { entry: FlatEntry; crossedWord: boolean; crossedWaqaf: boolean } | null => {
    const curr = flat[fIdx]!;
    let crossedWaqaf = curr.token.hasWaqafAfter;
    for (let k = fIdx + 1; k < flat.length; k += 1) {
      const cand = flat[k]!;
      const prev = flat[k - 1]!;
      if (isSilentFathatanAlif(cand.token, prev.token)) {
        if (cand.token.hasWaqafAfter) crossedWaqaf = true;
        continue;
      }
      // Skip bare hamzah washal alif (ا without vowel) when crossing into "ال..." (e.g., مِنَ الْكِتٰبِ -> lam)
      if (cand.token.letter === 'ا' && cand.token.marks.length === 0 && k + 1 < flat.length) {
        const afterAlif = flat[k + 1]!;
        if (afterAlif.wIdx === cand.wIdx && afterAlif.token.letter === 'ل') {
          continue;
        }
      }
      return {
        entry: cand,
        crossedWord: cand.wIdx !== curr.wIdx,
        crossedWaqaf,
      };
    }
    return null;
  };

  // --- PASS 1: Nun Sukun & Tanwin + Mim Sukun ---
  for (let fIdx = 0; fIdx < flat.length; fIdx += 1) {
    const { wIdx, tIdx, token } = flat[fIdx]!;
    const word = words[wIdx]!;

    // A) Nun Sukun (نْ) or Tanwin (ً ٍ ٌ)
    const isNunSukun = token.letter === 'ن' && hasSukun(token.marks);
    const isTanwin = hasTanwin(token.marks);
    if (isNunSukun || isTanwin) {
      const next = findNextSounded(fIdx);
      const isAtStop =
        !next ||
        next.crossedWaqaf ||
        (word.endsWithWaqaf && tIdx >= word.tokens.length - 2);

      // Fathatain at stop (non-ta marbuthah) -> Mad Iwadh
      if (isAtStop && token.marks.includes(FATHATAN) && token.letter !== 'ة') {
        addRule({
          ayahNumber,
          arabicSnippet: getSnippet(wIdx),
          ruleName: 'Mad Iwadh',
          category: 'mad',
          explanation:
            'Tanwin fathah (fathatain) dibaca waqaf/berhenti menjadi bunyi fathah panjang 2 harakat.',
          priority: 68,
        });
        continue;
      }

      if (!next || next.crossedWaqaf) continue;

      const nextToken = next.entry.token;
      const nextLetter = getEffectiveConsonantForRule(nextToken);
      const nextName = getLetterDisplayName(nextToken);
      const sourceLabel = isNunSukun ? 'Nun sukun' : 'Tanwin';
      const snippet = getSnippet(wIdx, next.entry.wIdx);

      // Iqlab (ب or explicit Kemenag small high meem ۢ)
      if (nextLetter === 'ب' || token.marks.includes(SMALL_HIGH_MEEM)) {
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Iqlab',
          category: 'nun_tanwin',
          explanation: `${sourceLabel} bertemu huruf Ba' (ب), bunyi nun berubah menjadi mim samar disertai dengung 2 harakat.`,
          priority: 95,
        });
        continue;
      }

      // Izhar Halqi
      if (IZHAR_HALQI_LETTERS.has(nextLetter)) {
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Izhar Halqi',
          category: 'nun_tanwin',
          explanation: `${sourceLabel} bertemu huruf tenggorokan ${nextName} (${nextToken.letter}), dibaca jelas tanpa dengung.`,
          priority: 88,
        });
        continue;
      }

      // Idgham Bighunnah vs Izhar Wajib (1 word like الدنيا)
      if (IDGHAM_BIGHUNNAH_LETTERS.has(nextLetter)) {
        if (!next.crossedWord && IZHAR_WAJIB_WORDS.has(stripBaseLetters(word))) {
          addRule({
            ayahNumber,
            arabicSnippet: getSnippet(wIdx),
            ruleName: 'Izhar Wajib',
            category: 'nun_tanwin',
            explanation: `Nun sukun bertemu huruf ${nextName} dalam satu kata, dibaca jelas tanpa dilebur.`,
            priority: 92,
          });
        } else if (next.crossedWord) {
          idghamTargetKeys.add(`${next.entry.wIdx}:${next.entry.tIdx}`);
          addRule({
            ayahNumber,
            arabicSnippet: snippet,
            ruleName: 'Idgham Bighunnah',
            category: 'nun_tanwin',
            explanation: `${sourceLabel} bertemu huruf ${nextName} (${nextToken.letter}), dilebur disertai dengung 2 harakat.`,
            priority: 93,
          });
        }
        continue;
      }

      // Idgham Bilaghunnah
      if (IDGHAM_BILAGHUNNAH_LETTERS.has(nextLetter) && next.crossedWord) {
        idghamTargetKeys.add(`${next.entry.wIdx}:${next.entry.tIdx}`);
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Idgham Bilaghunnah',
          category: 'nun_tanwin',
          explanation: `${sourceLabel} bertemu huruf ${nextName} (${nextToken.letter}), dilebur sempurna tanpa dengung.`,
          priority: 94,
        });
        continue;
      }

      // Ikhfa Haqiqi
      if (IKHFA_HAQIQI_LETTERS.has(nextLetter)) {
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Ikhfa Haqiqi',
          category: 'nun_tanwin',
          explanation: `${sourceLabel} bertemu huruf ${nextName} (${nextToken.letter}), dibaca samar antara jelas dan dengung selama 2 harakat.`,
          priority: 91,
        });
        continue;
      }
    }

    // B) Mim Sukun (مْ)
    if (token.letter === 'م' && hasSukun(token.marks)) {
      const next = findNextSounded(fIdx);
      if (!next || next.crossedWaqaf) continue;

      const nextToken = next.entry.token;
      const nextLetter = getEffectiveConsonantForRule(nextToken);
      const nextName = getLetterDisplayName(nextToken);
      const snippet = getSnippet(wIdx, next.entry.wIdx);

      if (nextLetter === 'م') {
        idghamTargetKeys.add(`${next.entry.wIdx}:${next.entry.tIdx}`);
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Idgham Mimi',
          category: 'mim',
          explanation: 'Mim sukun bertemu huruf Mim (م), dilebur menjadi satu dengan dengung 2 harakat.',
          priority: 93,
        });
      } else if (nextLetter === 'ب') {
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Ikhfa Syafawi',
          category: 'mim',
          explanation: "Mim sukun bertemu huruf Ba' (ب), dibaca samar di bibir disertai dengung 2 harakat.",
          priority: 94,
        });
      } else {
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Izhar Syafawi',
          category: 'mim',
          explanation: `Mim sukun bertemu huruf ${nextName} (${nextToken.letter}), dibaca jelas di bibir tanpa dengung.`,
          priority: 76,
        });
      }
    }
  }

  // --- PASS 2: Ghunnah, Mad Wajib/Jaiz, Qalqalah, Alif Lam, Lam Jalalah, Mad Arid ---
  for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
    const word = words[wIdx]!;
    const isLastWordOfAyah = wIdx === words.length - 1;
    const isWordStop = isLastWordOfAyah || word.endsWithWaqaf;

    // 1. Lam Jalalah (اللّٰه / لِلّٰهِ / وَاللّٰهُ / بِاللّٰهِ)
    if (isLafzulJalalah(word)) {
      // Find the vowel immediately preceding the doubled Lam (tokens[len - 2]) of Lafzul Jalalah.
      // For لِلّٰهِ (tokens: [لِ, لّٰ, هِ]), the prefix لِ IS tokens[len - 3] and carries KASRA!
      const secondLamIdx = word.tokens.length - 2;
      const firstLamIdx = word.tokens.length - 3;
      let prevVowel: 'fatha_damma' | 'kasra' | null = null;

      // Case A: لِلّٰهِ (word starts directly with لِ + لّٰ + ه) -> Kasrah -> Tarqiq!
      if (
        firstLamIdx >= 0 &&
        word.tokens[firstLamIdx]!.letter === 'ل' &&
        word.tokens[firstLamIdx]!.marks.includes(KASRA)
      ) {
        prevVowel = 'kasra';
      }

      // Case B: prefix letters inside the same word (e.g. وَاللّٰهُ, بِاللّٰهِ, فَاللّٰهُ, تَاللّٰهِ)
      if (!prevVowel) {
        for (let k = firstLamIdx - 1; k >= 0; k -= 1) {
          const pt = word.tokens[k]!;
          if (pt.marks.includes(KASRA)) {
            prevVowel = 'kasra';
            break;
          }
          if (pt.marks.includes(FATHA) || pt.marks.includes(DAMMA)) {
            prevVowel = 'fatha_damma';
            break;
          }
        }
      }

      // Case C: preceding word (only if the preceding word does NOT end with a waqaf stop!)
      const hasInWordPrefix = secondLamIdx >= 2 && (prevVowel !== null || firstLamIdx > 1);
      if (!prevVowel && wIdx > 0) {
        const prevWord = words[wIdx - 1]!;
        if (!prevWord.endsWithWaqaf) {
          for (let k = prevWord.tokens.length - 1; k >= 0; k -= 1) {
            const pt = prevWord.tokens[k]!;
            if (pt.marks.includes(KASRA)) {
              prevVowel = 'kasra';
              break;
            }
            if (
              pt.marks.includes(FATHA) ||
              pt.marks.includes(DAMMA) ||
              pt.marks.includes(SUPERSCRIPT_ALEF) ||
              pt.letter === 'ى'
            ) {
              prevVowel = 'fatha_damma';
              break;
            }
          }
        }
      }

      const snippet =
        !hasInWordPrefix && wIdx > 0 && !words[wIdx - 1]!.endsWithWaqaf
          ? getSnippet(wIdx - 1, wIdx)
          : getSnippet(wIdx);

      if (prevVowel === 'kasra') {
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Lam Jalalah Tarqiq',
          category: 'lam',
          explanation: 'Lafaz Allah didahului harakat kasrah, sehingga huruf Lam dibaca tipis.',
          priority: 82,
        });
      } else {
        addRule({
          ayahNumber,
          arabicSnippet: snippet,
          ruleName: 'Lam Jalalah Tafkhim',
          category: 'lam',
          explanation:
            wIdx === 0 || (wIdx > 0 && words[wIdx - 1]!.endsWithWaqaf)
              ? 'Lafaz Allah berada di awal bacaan, sehingga huruf Lam dibaca tebal.'
              : 'Lafaz Allah didahului harakat fathah atau dhammah, sehingga huruf Lam dibaca tebal.',
          priority: 80,
        });
      }
    }

    // 2. Alif Lam Qamariyah vs Alif Lam Syamsiyah (skip Allah & Alladzi)
    if (!isLafzulJalalah(word) && !isIsimMaushulAlladzi(word)) {
      for (let tIdx = 0; tIdx + 2 < word.tokens.length; tIdx += 1) {
        const tAlif = word.tokens[tIdx]!;
        const tLam = word.tokens[tIdx + 1]!;
        const tNext = word.tokens[tIdx + 2]!;
        const validPrefix =
          tIdx === 0 ||
          (tIdx === 1 && ['و', 'ف', 'ب', 'ك'].includes(word.tokens[0]!.letter));
        if (!validPrefix || tAlif.letter !== 'ا' || tLam.letter !== 'ل') continue;

        if (hasSukun(tLam.marks) && QAMARIYAH_LETTERS.has(tNext.letter)) {
          addRule({
            ayahNumber,
            arabicSnippet: getSnippet(wIdx),
            ruleName: 'Alif Lam Qamariyah',
            category: 'lam',
            explanation: `Alif Lam bertemu huruf Qamariyah ${getLetterDisplayName(tNext)} (${tNext.letter}), huruf Lam dibaca jelas.`,
            priority: 72,
          });
          break;
        }
        if (
          !hasSukun(tLam.marks) &&
          tLam.marks.length === 0 &&
          hasShadda(tNext.marks) &&
          SYAMSIYAH_LETTERS.has(tNext.letter)
        ) {
          addRule({
            ayahNumber,
            arabicSnippet: getSnippet(wIdx),
            ruleName: 'Alif Lam Syamsiyah',
            category: 'lam',
            explanation: `Alif Lam bertemu huruf Syamsiyah ${getLetterDisplayName(tNext)} (${tNext.letter}), bunyi Lam dilebur langsung ke huruf berikutnya.`,
            priority: 74,
          });
          break;
        }
      }
    }

    // 3. Per-token rules inside the word: Ghunnah, Mad Wajib, Mad Jaiz, Qalqalah
    for (let tIdx = 0; tIdx < word.tokens.length; tIdx += 1) {
      const token = word.tokens[tIdx]!;
      const isLastTokenOfWord = tIdx === word.tokens.length - 1;

      // Ghunnah Musyaddadah (نّ or مّ NOT coming from Idgham)
      if (
        (token.letter === 'ن' || token.letter === 'م') &&
        hasShadda(token.marks) &&
        !idghamTargetKeys.has(`${wIdx}:${tIdx}`)
      ) {
        addRule({
          ayahNumber,
          arabicSnippet: getSnippet(wIdx),
          ruleName: 'Ghunnah',
          category: 'ghunnah',
          explanation: `Huruf ${token.letter === 'ن' ? 'Nun' : 'Mim'} bertasydid (${token.letter}ّ), wajib dibaca dengung dan ditahan 2 harakat.`,
          priority: 86,
        });
      }

      // Mad Wajib Muttasil (explicit Kemenag U+06E4 ۤ before Hamzah in same word)
      if (token.marks.includes(MADDA_WAJIB)) {
        addRule({
          ayahNumber,
          arabicSnippet: getSnippet(wIdx),
          ruleName: 'Mad Wajib Muttasil',
          category: 'mad',
          explanation:
            'Huruf mad bertemu Hamzah (ء) dalam satu kata, wajib dibaca panjang 4–5 harakat.',
          priority: 95,
        });
      }

      // Mad Jaiz Munfasil (explicit Kemenag U+0653 ٓ at word boundary or يٰٓاَيُّهَا)
      if (token.marks.includes(MADDA_JAIZ)) {
        const nextWord = wIdx + 1 < words.length && !word.endsWithWaqaf ? words[wIdx + 1] : undefined;
        const nextStartsWithHamzah = Boolean(
          nextWord && nextWord.tokens[0] && isVocalizedHamzahAlef(nextWord.tokens[0])
        );
        const isYaAyyuha = word.cleanText.startsWith('يٰٓاَيُّهَا');
        if (nextStartsWithHamzah || isYaAyyuha) {
          addRule({
            ayahNumber,
            arabicSnippet: nextStartsWithHamzah ? getSnippet(wIdx, wIdx + 1) : getSnippet(wIdx),
            ruleName: 'Mad Jaiz Munfasil',
            category: 'mad',
            explanation:
              'Huruf mad di akhir kata bertemu Hamzah di awal kata berikutnya, dibaca panjang 4–5 harakat (boleh 2 harakat menurut sebagian riwayat).',
            priority: 92,
          });
        }
      }

      // Qalqalah Sughra (qalqalah letter with explicit sukun in middle of word or non-stop position)
      if (QALQALAH_LETTERS.has(token.letter) && hasSukun(token.marks)) {
        if (isLastTokenOfWord && isWordStop) {
          addRule({
            ayahNumber,
            arabicSnippet: getSnippet(wIdx),
            ruleName: 'Qalqalah Kubra',
            category: 'qalqalah',
            explanation: `Huruf Qalqalah ${getLetterDisplayName(token)} (${token.letter}) berada di akhir bacaan/waqaf, dibaca memantul kuat dan jelas.`,
            priority: 93,
          });
        } else {
          addRule({
            ayahNumber,
            arabicSnippet: getSnippet(wIdx),
            ruleName: 'Qalqalah Sughra',
            category: 'qalqalah',
            explanation: `Huruf Qalqalah ${getLetterDisplayName(token)} (${token.letter}) bersukun asli di tengah bacaan, dibaca memantul ringan.`,
            priority: 87,
          });
        }
      }
    }

    // 4. End-of-ayah / Waqaf Qalqalah Kubra (voweled qalqalah letter made sukun on waqaf!) & Mad Arid Lissukun
    if (isWordStop && word.tokens.length >= 2) {
      const lastTok = word.tokens[word.tokens.length - 1]!;
      const prevTok = word.tokens[word.tokens.length - 2]!;

      // Voweled Qalqalah letter at waqaf (e.g. اَحَدٌۚ, الصَّمَدُۚ, الْاَلْبَابِۙ, بِالْحَقِّۗ)
      if (QALQALAH_LETTERS.has(lastTok.letter) && !hasSukun(lastTok.marks)) {
        const isAkbar = hasShadda(lastTok.marks);
        addRule({
          ayahNumber,
          arabicSnippet: getSnippet(wIdx),
          ruleName: isAkbar ? 'Qalqalah Akbar' : 'Qalqalah Kubra',
          category: 'qalqalah',
          explanation: isAkbar
            ? `Huruf Qalqalah ${getLetterDisplayName(lastTok)} (${lastTok.letter}) bertasydid di akhir waqaf, ditahan sebentar lalu dipantulkan kuat.`
            : `Huruf Qalqalah ${getLetterDisplayName(lastTok)} (${lastTok.letter}) dihentikan (waqaf) di akhir ayat, dibaca memantul kuat dan jelas.`,
          priority: 92,
        });
      }

      // Mad Arid Lissukun: penultimate letter is a mad letter (ا/ٰ/يْ/وْ) before 1 final waqaf consonant
      const isPenultimateMad =
        (prevTok.letter === 'ا' && prevTok.marks.length === 0) ||
        prevTok.marks.includes(SUPERSCRIPT_ALEF) ||
        (prevTok.letter === 'ي' && hasSukun(prevTok.marks)) ||
        (prevTok.letter === 'و' && hasSukun(prevTok.marks));
      if (isPenultimateMad && isLastWordOfAyah && lastTok.letter !== 'ا') {
        addRule({
          ayahNumber,
          arabicSnippet: getSnippet(wIdx),
          ruleName: 'Mad Arid Lissukun',
          category: 'mad',
          explanation:
            'Mad Thabi’i bertemu huruf hidup yang disukunkan karena waqaf di akhir ayat, boleh dibaca panjang 2, 4, atau 6 harakat.',
          priority: 84,
        });
      }
    }
  }

  return rules;
}

/**
 * Selects a balanced, diverse, pedagogically rich subset of verified Tajwid rules
 * across one or more ayahs so QuranAyahCard badges stay clean & varied.
 */
export function selectBalancedTajwidHighlights(
  allRules: VerifiedTajwidRule[],
  maxTotal = 6
): Array<Omit<VerifiedTajwidRule, 'priority'>> {
  if (allRules.length === 0) return [];

  const sorted = [...allRules].sort((a, b) => b.priority - a.priority);
  const picked: VerifiedTajwidRule[] = [];
  const usedRuleNames = new Set<string>();
  const usedCategories = new Set<TajwidCategory>();
  const countPerAyah = new Map<number, number>();

  // Pass 1: maximize category & rule diversity across ayahs
  for (const r of sorted) {
    if (picked.length >= maxTotal) break;
    if (usedRuleNames.has(r.ruleName)) continue;
    const ayCount = countPerAyah.get(r.ayahNumber) ?? 0;
    if (ayCount >= 3) continue;
    if (!usedCategories.has(r.category) || picked.length < 3) {
      picked.push(r);
      usedRuleNames.add(r.ruleName);
      usedCategories.add(r.category);
      countPerAyah.set(r.ayahNumber, ayCount + 1);
    }
  }

  // Pass 2: fill remaining slots with highest-priority unique rules
  for (const r of sorted) {
    if (picked.length >= maxTotal) break;
    if (picked.includes(r) || usedRuleNames.has(r.ruleName)) continue;
    const ayCount = countPerAyah.get(r.ayahNumber) ?? 0;
    if (ayCount >= 4) continue;
    picked.push(r);
    usedRuleNames.add(r.ruleName);
    countPerAyah.set(r.ayahNumber, ayCount + 1);
  }

  const originalOrder = new Map<VerifiedTajwidRule, number>();
  allRules.forEach((r, idx) => originalOrder.set(r, idx));

  // Sort final output in natural reading order (by ayahNumber, then earliest position in ayah)
  return picked
    .sort((a, b) => {
      if (a.ayahNumber !== b.ayahNumber) return a.ayahNumber - b.ayahNumber;
      return (originalOrder.get(a) ?? 0) - (originalOrder.get(b) ?? 0);
    })
    .map(({ priority: _p, ...rest }) => rest);
}

/**
 * Formats verified Tajwid rules into a compact ground-truth prompt block so Gemini
 * (Lesson Generator & Socratic Evaluator) NEVER hallucinates Tajwid facts!
 */
export function formatVerifiedTajwidGroundTruth(
  surahNameLatin: string,
  surahNumber: number,
  ayahs: Array<{ number: number; arabic: string; translation?: string }>,
  rules: VerifiedTajwidRule[]
): string {
  const ayahLines = ayahs
    .map((a) => `- Ayat ${a.number}: ${a.arabic}`)
    .join('\n');

  const topRules = selectBalancedTajwidHighlights(rules, 10);
  const ruleLines =
    topRules.length > 0
      ? topRules
          .map(
            (r) =>
              `- Ayat ${r.ayahNumber} | "${r.arabicSnippet}" → **${r.ruleName}**: ${r.explanation}`
          )
          .join('\n')
      : '- (Tidak ada hukum tajwid khusus di luar bacaan dasar.)';

  return `KUNCI FAKTA AL-QUR'AN & TAJWID TERVERIFIKASI (GROUND TRUTH RESMI KEMENAG — WAJIB 100% DIIKUTI!):
QS. ${surahNameLatin} (${surahNumber}):
${ayahLines}

Daftar Hukum Tajwid Terverifikasi oleh Engine (DILARANG mengarang hukum/huruf di luar daftar fakta ini atau menukar nomor ayat!):
${ruleLines}`;
}

// =====================================================================
// Surah Name / Reference Extractor for Pre-Fetch Grounding (114 Surahs)
// =====================================================================
const SURAH_ALIASES: Array<[number, string[]]> = [
  [1, ['al-fatihah', 'alfatihah', 'fatihah']],
  [2, ['al-baqarah', 'albaqarah', 'baqarah', 'al-baqoroh']],
  [3, ['ali imran', "ali 'imran", 'al-imran', 'ali-imran', 'alimran']],
  [4, ['an-nisa', "an-nisa'", 'annisa', 'nisa']],
  [5, ["al-ma'idah", 'al-maidah', 'almaidah', 'maidah']],
  [6, ["al-an'am", 'al-anam', 'alanam']],
  [7, ["al-a'raf", 'al-araf', 'alaraf']],
  [8, ['al-anfal', 'alanfal']],
  [9, ['at-taubah', 'attaubah', 'taubah', 'at-tawbah']],
  [10, ['yunus']],
  [11, ['hud']],
  [12, ['yusuf']],
  [13, ["ar-ra'd", 'ar-rad', 'arrad']],
  [14, ['ibrahim']],
  [15, ['al-hijr', 'alhijr']],
  [16, ['an-nahl', 'annahl']],
  [17, ["al-isra'", 'al-isra', 'alisra', 'isra']],
  [18, ['al-kahf', 'al-kahfi', 'alkahfi', 'kahfi']],
  [19, ['maryam']],
  [20, ['taha', 'thaha']],
  [21, ['al-anbiya', 'alanbiya']],
  [22, ['al-hajj', 'alhajj']],
  [23, ["al-mu'minun", 'al-muminun', 'almuminun']],
  [24, ['an-nur', 'annur']],
  [25, ['al-furqan', 'alfurqan']],
  [26, ["asy-syu'ara", 'as-syuara', 'asy-syuara']],
  [27, ['an-naml', 'annaml']],
  [28, ['al-qasas', 'al-qashash']],
  [29, ['al-ankabut', 'alankabut']],
  [30, ['ar-rum', 'arrum']],
  [31, ['luqman', 'lukman']],
  [32, ['as-sajdah', 'assajdah']],
  [33, ['al-ahzab', 'alahzab']],
  [34, ['saba']],
  [35, ['fatir', 'fathir']],
  [36, ['yasin', 'yaasin']],
  [37, ['as-saffat', 'ash-shaffat']],
  [38, ['sad', 'shad']],
  [39, ['az-zumar', 'azzumar']],
  [40, ['ghafir', 'al-mumin']],
  [41, ['fussilat', 'fushshilat']],
  [42, ['asy-syura', 'as-syura']],
  [43, ['az-zukhruf']],
  [44, ['ad-dukhan']],
  [45, ['al-jasiyah', 'al-jatsiyah']],
  [46, ['al-ahqaf']],
  [47, ['muhammad']],
  [48, ['al-fath', 'alfath']],
  [49, ['al-hujurat', 'alhujurat', 'hujurat']],
  [50, ['qaf']],
  [51, ['az-zariyat', 'adz-dzariyat']],
  [52, ['at-tur', 'ath-thur']],
  [53, ['an-najm']],
  [54, ['al-qamar']],
  [55, ['ar-rahman', 'arrahman']],
  [56, ["al-waqi'ah", 'al-waqiah', 'waqiah']],
  [57, ['al-hadid']],
  [58, ['al-mujadilah', 'al-mujadalah']],
  [59, ['al-hasyr', 'alhasyr']],
  [60, ['al-mumtahanah']],
  [61, ['as-saff', 'ash-shaff']],
  [62, ["al-jumu'ah", 'al-jumuah']],
  [63, ['al-munafiqun']],
  [64, ['at-taghabun']],
  [65, ['at-talaq', 'ath-thalaq']],
  [66, ['at-tahrim']],
  [67, ['al-mulk', 'almulk']],
  [68, ['al-qalam']],
  [69, ['al-haqqah']],
  [70, ["al-ma'arij", 'al-maarij']],
  [71, ['nuh']],
  [72, ['al-jinn', 'al-jin']],
  [73, ['al-muzzammil']],
  [74, ['al-muddassir', 'al-muddatstsir']],
  [75, ['al-qiyamah']],
  [76, ['al-insan']],
  [77, ['al-mursalat']],
  [78, ["an-naba'", 'an-naba', 'annaba']],
  [79, ["an-nazi'at", 'an-naziat']],
  [80, ['abasa', "'abasa"]],
  [81, ['at-takwir']],
  [82, ['al-infitar']],
  [83, ['al-mutaffifin']],
  [84, ['al-insyiqaq']],
  [85, ['al-buruj']],
  [86, ['at-tariq', 'ath-thariq']],
  [87, ["al-a'la", 'al-ala']],
  [88, ['al-ghasyiyah']],
  [89, ['al-fajr']],
  [90, ['al-balad']],
  [91, ['asy-syams', 'as-syams']],
  [92, ['al-lail', 'allail']],
  [93, ['ad-duha', 'adh-dhuha', 'ad-dhuha']],
  [94, ['asy-syarh', 'al-insyirah', 'al-alam nasyrah']],
  [95, ['at-tin', 'attin']],
  [96, ["al-'alaq", 'al-alaq', 'alalaq']],
  [97, ['al-qadr', 'alqadr']],
  [98, ['al-bayyinah']],
  [99, ['az-zalzalah']],
  [100, ["al-'adiyat", 'al-adiyat']],
  [101, ["al-qari'ah", 'al-qariah']],
  [102, ['at-takasur', 'at-takatsur']],
  [103, ["al-'asr", 'al-asr', 'al-ashr', 'alashr']],
  [104, ['al-humazah']],
  [105, ['al-fil', 'alfil']],
  [106, ['quraisy', 'quraish']],
  [107, ["al-ma'un", 'al-maun', 'almaun']],
  [108, ['al-kausar', 'al-kautsar', 'alkautsar']],
  [109, ['al-kafirun', 'alkafirun']],
  [110, ['an-nasr', 'an-nashr', 'annasr']],
  [111, ['al-lahab', 'al-masad']],
  [112, ['al-ikhlas', 'alikhlas', 'ikhlas']],
  [113, ['al-falaq', 'alfalaq', 'falaq']],
  [114, ['an-nas', 'annas']],
];

/**
 * Extracts explicit Surah/Ayah references mentioned in a student prompt or context
 * (e.g. "QS. Ali Imran ayat 190-191", "Al-Ma'idah: 48", "surat Al-Ikhlas")
 * so the backend can pre-fetch official EQuran.id text + verified Tajwid ground truth!
 */
export function extractQuranRefsFromText(text: string): ParsedQuranReference[] {
  const lower = text.toLowerCase();
  const refs: ParsedQuranReference[] = [];
  const seenSurahs = new Set<number>();

  // 1. Numeric "QS. 5:48" or "QS 3:190-191"
  const numRe = /\b(?:qs\.?|q\.s\.?|surat|surah)\s*(\d{1,3})\s*[:/]\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?/gi;
  let m: RegExpExecArray | null;
  while ((m = numRe.exec(lower)) !== null) {
    const surah = Number(m[1]);
    const ayah = Number(m[2]);
    const endAyah = m[3] ? Number(m[3]) : undefined;
    if (surah >= 1 && surah <= 114 && ayah >= 1 && !seenSurahs.has(surah)) {
      seenSurahs.add(surah);
      refs.push({ surah, ayah, endAyah });
    }
  }

  // 2. Named surahs (prefer longer aliases first)
  for (const [surahNum, aliases] of SURAH_ALIASES) {
    if (seenSurahs.has(surahNum)) continue;
    for (const alias of aliases) {
      const esc = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // For short ambiguous names (like 'nuh', 'hud', 'yusuf', 'ibrahim', 'muhammad', 'luqman', 'ikhlas', 'saba', 'qaf'),
      // require a Quran cue nearby ("qs", "surah", "surat", "ayat", or ":<num>") so mentioning "Nabi Ibrahim" doesn't trigger Surah Ibrahim!
      const isAmbiguousShort =
        alias.length <= 8 &&
        !alias.startsWith('al-') &&
        !alias.startsWith('an-') &&
        !alias.startsWith('as') &&
        !alias.startsWith('at-') &&
        !alias.startsWith('az-') &&
        !alias.startsWith('ar-') &&
        !alias.startsWith('ad-') &&
        !alias.startsWith('ali');

      const pattern = isAmbiguousShort
        ? new RegExp(
            `(?:(?:qs\\.?|q\\.s\\.?|surat|surah)\\s+${esc}|\\b${esc}\\s*(?:ayat\\s*\\d+|:\\s*\\d+))(?:\\s*(?:\\(\\d+\\))?\\s*(?::|ayat)\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,3}))?)?`,
            'i'
          )
        : new RegExp(
            `\\b${esc}\\b(?:\\s*(?:\\(\\d+\\))?\\s*(?::|ayat)\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,3}))?)?`,
            'i'
          );

      const match = lower.match(pattern);
      if (match) {
        // Also extract ayah/endAyah if matched via the ambiguous branch
        const tailMatch = match[0].match(/(?::|ayat)\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?/i);
        const startAyah = tailMatch?.[1] ? Number(tailMatch[1]) : match[1] ? Number(match[1]) : 1;
        const endAyah = tailMatch?.[2]
          ? Number(tailMatch[2])
          : match[2]
            ? Number(match[2])
            : surahNum >= 103
              ? 4 // Short Juz Amma surahs default to ayahs 1-4 when no ayah specified
              : undefined;
        seenSurahs.add(surahNum);
        refs.push({ surah: surahNum, ayah: Math.max(1, startAyah), endAyah });
        break;
      }
    }
  }

  return refs.slice(0, 2);
}
