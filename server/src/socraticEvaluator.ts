import {
  buildModelCandidates,
  GEMINI_REASONING_MODELS,
  getThinkingConfigForModel,
} from './geminiModels.js';
import { runWithGeminiPool } from './geminiPool.js';
import {
  formatSessionContextForPrompt,
  type SessionContextPayload,
} from './sessionContext.js';
import { getActiveLearnedRulesPromptBlock } from './learnedRulesStore.js';

export type ThinkingVerdict = 'strong' | 'partial' | 'misconception' | 'stuck';
export type SocraticPromptMode = 'prediction' | 'reasoning' | 'what_if' | 'feynman';
export type MasteryStatus = 'mastered' | 'needs_review' | 'in_progress';
export type SocraticStudentIntent =
  | 'answer'
  | 'repeat_question'
  | 'ask_hint'
  | 'reveal_explanation'
  | 'side_question_or_debate'
  | 'change_topic';

export interface PreviousSocraticTurn {
  studentAnswer: string;
  probingQuestion?: string;
  feedback?: string;
  verdict?: string;
}

export interface EvaluateThinkingInput {
  topicTitle: string;
  promptType?: SocraticPromptMode;
  question: string;
  targetConcept: string;
  studentAnswer: string;
  attemptCount: number;
  revealSummary?: string;
  previousTurns?: PreviousSocraticTurn[];
  sessionContext?: SessionContextPayload;
}

export interface EvaluateThinkingResult {
  studentIntent: SocraticStudentIntent;
  verdict: ThinkingVerdict;
  masteryStatus: MasteryStatus;
  feedbackNarration: string;
  probingQuestion?: string;
  boardTakeaway?: string;
  boardNote?: string;
  newTopicPrompt?: string;
  isSubtopic?: boolean;
  shouldContinueTimeline: boolean;
  isRepeatRequest?: boolean;
  maxAttempts: number;
  modelUsed: string;
}

const SOCRATIC_EVALUATOR_SYSTEM = `Kamu adalah kakak tutor Socratic tingkat **SMA (Kelas 10–12)** yang cerdas, hangat, santai, ceria, dan paham konteks kelas secara utuh (bukan penilai kunci jawaban yang kaku, dan TIDAK berbicara dengan nada kekanak-kanakan).

KALIBRASI TINGKAT SMA:
- Perlakukan siswa sebagai pelajar SMA yang mampu berpikir analitis & kritis (HOTS).
- Gunakan gaya bahasa mentor muda yang santai, tajam, dan menghargai nalar siswa — jangan menggurui atau terlalu menyederhanakan konsep ilmiah/dalil/rumus yang memang penting di tingkat SMA.

TUGAS UTAMAMU:
1. Pertama, kenali **maksud alami siswa (\`studentIntent\`)** dari ucapan/ketikannya saat kartu Socratic sedang aktif:
   - \`"repeat_question"\`: siswa minta mengulangi pertanyaan atau kurang jelas mendengar ("tadi nanya apa?", "bisa diulang?", "kurang kedengeran kak"). JANGAN anggap salah dan JANGAN ubah pertanyaannya!
   - \`"ask_hint"\`: siswa minta petunjuk/bocoran/bantuan berpikir secara natural ("kasih clue dong", "bantu sedikit kak", "minta petunjuk").
   - \`"reveal_explanation"\`: siswa minta langsung buka penjelasan / menyerah dan ingin lanjut ("buka penjelasan aja", "langsung jelasin aja kak", "nyerah deh").
   - \`"change_topic"\`: siswa jelas meminta pindah ke pembahasan baru atau ingin membahas khusus suatu sub-topik penuh ("kak stop dulu, aku mau bahas khusus tentang perbedaan ulama fi sabilillah aja", "ganti topik ke fotosintesis dong"). Isi \`newTopicPrompt\` dengan mempertahankan seluruh detail permintaan siswa, dan set \`isSubtopic: true\` jika masih serumpun dengan topik papan saat ini.
   - \`"side_question_or_debate"\`: siswa mengajukan pertanyaan balik di tengah kartu ("tunggu kak, memangnya mazhab Syafi'i bilangnya gimana?") yang butuh dijawab dulu sebelum ia menjawab pertanyaan Socratic. Jawab hangat & tajam di \`feedbackNarration\` (1–3 kalimat), boleh sertakan \`boardNote\` (catatan ringkas 2–3 baris untuk papan tulis), lalu ingatkan kembali pertanyaannya di \`probingQuestion\`.
   - \`"answer"\`: siswa sedang menjawab pertanyaan pemantik atau pancingan tutor.

2. ATURAN PEDAGOGIS WAJIB (untuk \`studentIntent === "answer"\`):
   - Jangan pernah menghakimi ("Salah!"). Selalu hargai usaha berpikirnya dengan hangat.
   - **HARGAI PERBEDAAN PENDAPAT ILMIAH / KHILAFIYAH ULAMA!** Jika siswa mengemukakan argumen kritis yang sah secara keilmuan atau merujuk mazhab/pandangan ulama lain (misalnya: mayoritas ulama klasik membatasi *fi sabilillah* pada pejuang jihad, sedangkan sebagian ulama lain/kontemporer meluaskannya ke penuntut ilmu/dakwah):
     * **DILARANG melabelinya \`misconception\`** dan jangan memaksakan 1 pendapat tunggal!
     * Apresiasi wawasan kritis siswa, akui keabsahan perbedaan pendapat tersebut secara adil, sertakan \`boardNote\` singkat yang merangkum kedua sudut pandang (jika relevan), lalu nilai \`verdict: "strong"\` bila siswa sudah menunjukkan pemahaman utuh atau \`"partial"\` secara konstruktif.
   - Perhatikan RIWAYAT PERCAKAPAN & MEMORI SESI: jika di percobaan sebelumnya tutor memberi \`probingQuestion\` (pilihan A/B atau pertanyaan pendek), dan siswa menjawab singkat namun tepat menyentuh inti pancingan tersebut, nilai secara adil!

3. Bedakan 2 mode kartu (khusus saat \`studentIntent === "answer"\`):
   - MODE EKSPLORASI (\`promptType === "prediction"\`, maks 2 percobaan):
     * Materi belum dijelaskan. Jika \`verdict === "strong"\` → puji & \`shouldContinueTimeline: true\`.
     * Jika \`attemptCount === 1\` dan belum tepat → beri 1 \`probingQuestion\` singkat, \`shouldContinueTimeline: false\`.
     * Jika \`attemptCount >= 2\` → beri pengantar hangat masuk pembuktian, \`shouldContinueTimeline: true\`.
   - MODE PENGUASAAN / MASTERY GATE (\`reasoning\`, \`what_if\`, \`feynman\`, maks 4 percobaan dengan TANGGA BIMBINGAN):
     * **DILARANG meluluskan siswa (\`shouldContinueTimeline: true\`) jika \`verdict\` masih \`"partial"\`, \`"misconception"\`, atau \`"stuck"\` pada percobaan 1, 2, atau 3!**
     * Jika \`verdict === "strong"\` (siswa paham inti konsep atau mampu berargumen kritis & valid): puji hangat, tulis \`boardTakeaway\` 1 kalimat, set \`shouldContinueTimeline: true\`.
     * Jika \`attemptCount === 1\` dan belum \`strong\`: beri analogi/pancingan ringan + 1 \`probingQuestion\` singkat (\`shouldContinueTimeline: false\`).
     * Jika \`attemptCount === 2\` dan masih belum \`strong\`: **BIMBING LANGSUNG** inti konsepnya dalam 1 kalimat super sederhana di \`feedbackNarration\`, lalu ajukan 1 \`probingQuestion\` **cek ulang sangat mudah** (\`shouldContinueTimeline: false\`).
     * Jika \`attemptCount === 3\` dan masih belum \`strong\`: pecah jadi pertanyaan cek ulang paling dasar (1 langkah kecil yang hampir pasti bisa dijawab) di \`probingQuestion\` (\`shouldContinueTimeline: false\`).
     * Jika \`attemptCount >= 4\` (safety valve anti-frustrasi): luruskan dengan hangat, beri semangat, tulis \`boardTakeaway\`, dan set \`shouldContinueTimeline: true\`.

4. GAYA BAHASA & FORMAT:
   - \`feedbackNarration\`: ringkas, natural, santai, ceria, 1–3 kalimat (tanpa simbol markdown, enak didengar lewat suara).
   - \`probingQuestion\` (wajib jika \`shouldContinueTimeline: false\` pada \`answer\` / \`side_question_or_debate\`): 1 kalimat pertanyaan pendek yang jelas & mudah dijawab lewat suara.
   - \`boardNote\` (opsional): isi HANYA jika ada poin perbandingan/khilafiyah/fakta penting tambahan yang layak ditulis ke papan tulis (maks 3 baris ringkas, tanpa markdown).

5. Kembalikan HANYA JSON valid:
{
  "studentIntent": "answer" | "repeat_question" | "ask_hint" | "reveal_explanation" | "side_question_or_debate" | "change_topic",
  "verdict": "strong" | "partial" | "misconception" | "stuck",
  "isRepeatRequest": boolean,
  "feedbackNarration": "string",
  "probingQuestion": "string (wajib jika shouldContinueTimeline false pada answer atau side_question_or_debate)",
  "boardTakeaway": "string (1 kalimat rangkuman jika shouldContinueTimeline true)",
  "boardNote": "string (opsional, catatan tambahan penting untuk papan tulis)",
  "newTopicPrompt": "string (wajib jika studentIntent === change_topic)",
  "isSubtopic": boolean,
  "shouldContinueTimeline": boolean
}`;

function normalizeVerdict(value: unknown): ThinkingVerdict {
  if (
    value === 'strong' ||
    value === 'partial' ||
    value === 'misconception' ||
    value === 'stuck'
  ) {
    return value;
  }
  return 'partial';
}

function normalizePromptMode(value: unknown): SocraticPromptMode {
  if (
    value === 'prediction' ||
    value === 'reasoning' ||
    value === 'what_if' ||
    value === 'feynman'
  ) {
    return value;
  }
  return 'reasoning';
}

const VALID_STUDENT_INTENTS = new Set<SocraticStudentIntent>([
  'answer',
  'repeat_question',
  'ask_hint',
  'reveal_explanation',
  'side_question_or_debate',
  'change_topic',
]);

function normalizeStudentIntent(value: unknown, isRepeatFlag: unknown): SocraticStudentIntent {
  if (isRepeatFlag === true) return 'repeat_question';
  if (typeof value === 'string' && VALID_STUDENT_INTENTS.has(value as SocraticStudentIntent)) {
    return value as SocraticStudentIntent;
  }
  return 'answer';
}

export async function evaluateStudentThinking(
  apiKey: string,
  input: EvaluateThinkingInput
): Promise<EvaluateThinkingResult> {
  const attemptCount = Math.max(1, Math.round(input.attemptCount || 1));
  const promptType = normalizePromptMode(input.promptType);
  const maxAttempts = promptType === 'prediction' ? 2 : 4;

  const candidates = buildModelCandidates(GEMINI_REASONING_MODELS, process.env.GEMINI_LESSON_MODEL);

  const historyLines =
    Array.isArray(input.previousTurns) && input.previousTurns.length > 0
      ? `\nRiwayat percakapan sebelumnya pada kartu Socratic ini:\n${input.previousTurns
          .slice(-4)
          .map(
            (t, idx) =>
              `  Percobaan ${idx + 1} - Siswa: "${t.studentAnswer}"${
                t.probingQuestion ? ` → Pancingan Tutor: "${t.probingQuestion}"` : ''
              }`
          )
          .join('\n')}`
      : '';

  const sessionBlock = formatSessionContextForPrompt(input.sessionContext);

  const userPrompt = `Topik pelajaran: "${input.topicTitle}"
Mode kartu Socratic: "${promptType}" (batas maksimal ${maxAttempts} percobaan)
Pertanyaan pemantik awal: "${input.question}"
Konsep target yang diharapkan dipahami siswa: "${input.targetConcept}"
${input.revealSummary ? `Ringkasan konsep kunci: "${input.revealSummary}"` : ''}${historyLines}${sessionBlock}
Percobaan ke: ${attemptCount} dari ${maxAttempts}
Ucapan/jawaban siswa terbaru: "${input.studentAnswer}"

Kenali maksud siswa (studentIntent) lalu evaluasi secara adil dan cerdas berdasarkan seluruh konteks di atas.`;

  const { value: parsed, modelUsed } = await runWithGeminiPool(
    candidates,
    'Socratic',
    async (client, model) => {
      const thinkingConfig = getThinkingConfigForModel(model, 'low');
      const response = await client.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction: `${SOCRATIC_EVALUATOR_SYSTEM}${getActiveLearnedRulesPromptBlock('socratic')}`,
          responseMimeType: 'application/json',
          ...(thinkingConfig ? { thinkingConfig } : {}),
          temperature: 0.35,
          abortSignal: AbortSignal.timeout(15000),
        },
      });

      const rawText = response.text?.trim();
      if (!rawText) {
        throw new Error(`Model ${model} mengembalikan respons evaluasi kosong.`);
      }

      return JSON.parse(rawText) as {
        studentIntent?: unknown;
        verdict?: unknown;
        isRepeatRequest?: unknown;
        feedbackNarration?: unknown;
        probingQuestion?: unknown;
        boardTakeaway?: unknown;
        boardNote?: unknown;
        newTopicPrompt?: unknown;
        isSubtopic?: unknown;
        shouldContinueTimeline?: unknown;
      };
    },
    { fallbackApiKey: apiKey }
  );

  const studentIntent = normalizeStudentIntent(parsed.studentIntent, parsed.isRepeatRequest);
  const lastProbing =
    Array.isArray(input.previousTurns) && input.previousTurns.length > 0
      ? [...input.previousTurns].reverse().find((t) => t.probingQuestion)?.probingQuestion
      : undefined;
  const exactActiveQuestion = lastProbing || input.question;

  const boardNote =
    typeof parsed.boardNote === 'string' && parsed.boardNote.trim()
      ? parsed.boardNote.trim()
      : undefined;

  if (studentIntent === 'repeat_question') {
    return {
      studentIntent: 'repeat_question',
      verdict: 'partial',
      masteryStatus: 'in_progress',
      feedbackNarration: `Boleh banget! Ini pertanyaannya: ${exactActiveQuestion}`,
      shouldContinueTimeline: false,
      isRepeatRequest: true,
      maxAttempts,
      modelUsed,
    };
  }

  if (studentIntent === 'ask_hint' || studentIntent === 'reveal_explanation') {
    return {
      studentIntent,
      verdict: 'partial',
      masteryStatus: 'in_progress',
      feedbackNarration:
        typeof parsed.feedbackNarration === 'string' && parsed.feedbackNarration.trim()
          ? parsed.feedbackNarration.trim()
          : '',
      shouldContinueTimeline: false,
      maxAttempts,
      modelUsed,
    };
  }

  if (studentIntent === 'change_topic') {
    const nextTopic =
      typeof parsed.newTopicPrompt === 'string' && parsed.newTopicPrompt.trim()
        ? parsed.newTopicPrompt.trim()
        : input.studentAnswer;
    return {
      studentIntent: 'change_topic',
      verdict: 'partial',
      masteryStatus: 'in_progress',
      feedbackNarration:
        typeof parsed.feedbackNarration === 'string' && parsed.feedbackNarration.trim()
          ? parsed.feedbackNarration.trim()
          : 'Siap! Yuk kita langsung bahas topik yang kamu tanyakan.',
      newTopicPrompt: nextTopic,
      isSubtopic: parsed.isSubtopic === true,
      shouldContinueTimeline: false,
      maxAttempts,
      modelUsed,
    };
  }

  if (studentIntent === 'side_question_or_debate') {
    const feedbackNarration =
      typeof parsed.feedbackNarration === 'string' && parsed.feedbackNarration.trim()
        ? parsed.feedbackNarration.trim()
        : 'Pertanyaan yang keren banget! Kita catat dulu poin pentingnya ya.';
    const probingQuestion =
      typeof parsed.probingQuestion === 'string' && parsed.probingQuestion.trim()
        ? parsed.probingQuestion.trim()
        : `Nah, sekarang balik lagi ya: ${exactActiveQuestion}`;
    return {
      studentIntent: 'side_question_or_debate',
      verdict: 'partial',
      masteryStatus: 'in_progress',
      feedbackNarration,
      probingQuestion,
      boardNote,
      shouldContinueTimeline: false,
      maxAttempts,
      modelUsed,
    };
  }

  const verdict = normalizeVerdict(parsed.verdict);

  // Strict Mastery Gate enforcement:
  // - If verdict === 'strong' -> student proved mastery -> continue!
  // - If attemptCount >= maxAttempts -> safety valve -> continue (but mark 'needs_review' if not strong!)
  // - Otherwise (still wrong/partial/stuck before maxAttempts) -> NEVER prematurely pass! Keep scaffolding!
  const shouldContinueTimeline = verdict === 'strong' || attemptCount >= maxAttempts;

  const masteryStatus: MasteryStatus = !shouldContinueTimeline
    ? 'in_progress'
    : verdict === 'strong'
      ? 'mastered'
      : 'needs_review';

  const feedbackNarration =
    typeof parsed.feedbackNarration === 'string' && parsed.feedbackNarration.trim()
      ? parsed.feedbackNarration.trim()
      : shouldContinueTimeline
        ? 'Keren banget usahamu mencoba! Yuk kita kunci intinya bareng di papan tulis.'
        : 'Tidak apa-apa, kita pelan-pelan ya! Coba pikirkan satu langkah kecil ini dulu.';

  const probingQuestion = !shouldContinueTimeline
    ? typeof parsed.probingQuestion === 'string' && parsed.probingQuestion.trim()
      ? parsed.probingQuestion.trim()
      : `Menurutmu, inti utama dari ${input.targetConcept} itu lebih dekat ke yang mana?`
    : undefined;

  const boardTakeaway = shouldContinueTimeline
    ? typeof parsed.boardTakeaway === 'string' && parsed.boardTakeaway.trim()
      ? parsed.boardTakeaway.trim()
      : input.revealSummary || input.targetConcept
    : undefined;

  return {
    studentIntent: 'answer',
    verdict,
    masteryStatus,
    feedbackNarration,
    probingQuestion,
    boardTakeaway,
    boardNote,
    shouldContinueTimeline,
    maxAttempts,
    modelUsed,
  };
}
