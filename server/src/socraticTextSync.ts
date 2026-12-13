/**
 * Deterministic Single-Source-of-Truth synchronizer between Kak Arin's spoken narration
 * and the exact question displayed on the Socratic ("Uji Logika") whiteboard card.
 *
 * Prevents LLMs from paraphrasing a different question in `step.narration` or duplicating
 * a mismatched question inside `feedbackNarration` before `probingQuestion`.
 */

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”"'`’.,?!:;()\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const INTERROGATIVE_LEAD_RE =
  /^(?:nah,?\s*)?(?:coba\s+(?:kamu\s+)?(?:tebak|pikirkan|bayangkan|sebutkan|jelaskan|jawab)|menurutmu|menurut\s+kamu|kira[\-\s]?kira|bagaimana|mengapa|kenapa|apakah|apa\s+(?:sih|yang|bedanya|dampaknya|maksud)|siapa|kapan|di\s+mana|berapakah|berapa)\b/i;

function isQuestionLikeSentence(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (!trimmed) return false;
  if (trimmed.endsWith('?')) return true;
  return INTERROGATIVE_LEAD_RE.test(trimmed);
}

/**
 * Ensures a `socratic_prompt` step's spoken `narration` ALWAYS asks the exact verbatim
 * `action.question` displayed on the whiteboard card — keeping any warm non-question
 * intro sentence while eliminating paraphrased/mismatched spoken questions.
 */
export function syncSocraticStepNarration(narration: string, exactQuestion: string): string {
  const cleanQ = exactQuestion.replace(/\s+/g, ' ').trim();
  const cleanNar = narration.replace(/\s+/g, ' ').trim();
  if (!cleanQ) return cleanNar;
  if (!cleanNar) return cleanQ;

  const normQ = normalizeForMatch(cleanQ);
  const normNar = normalizeForMatch(cleanNar);
  if (normQ.length >= 12 && normNar.includes(normQ)) {
    return cleanNar;
  }

  const sentences = splitSentences(cleanNar);
  const leadIns: string[] = [];
  let charBudget = 0;

  for (const s of sentences) {
    // Stop collecting lead-ins as soon as the narration enters its own paraphrased question
    if (isQuestionLikeSentence(s)) break;
    if (leadIns.length >= 2 || charBudget + s.length > 175) break;
    leadIns.push(s);
    charBudget += s.length + 1;
  }

  if (leadIns.length === 0) {
    return cleanQ;
  }
  return `${leadIns.join(' ')} ${cleanQ}`;
}

/**
 * Ensures `feedbackNarration` contains ONLY feedback/response (no extra paraphrased question)
 * whenever a `probingQuestion` will be appended and spoken immediately after it.
 */
export function cleanFeedbackBeforeProbing(feedbackNarration: string, probingQuestion: string): string {
  const cleanFb = feedbackNarration.replace(/\s+/g, ' ').trim();
  const cleanProbe = probingQuestion.replace(/\s+/g, ' ').trim();
  if (!cleanFb || !cleanProbe) return cleanFb;

  const normProbe = normalizeForMatch(cleanProbe);
  const sentences = splitSentences(cleanFb);
  const kept: string[] = [];

  for (const s of sentences) {
    const normS = normalizeForMatch(s);
    if (normProbe.length >= 10 && (normS.includes(normProbe) || normProbe.includes(normS))) {
      continue;
    }
    if (s.endsWith('?')) {
      continue;
    }
    kept.push(s);
  }

  return kept.join(' ').trim() || 'Oke, kita telusuri pelan-pelan bareng ya!';
}
