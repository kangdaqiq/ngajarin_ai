import {
  buildModelCandidates,
  GEMINI_LESSON_MODELS,
  getThinkingConfigForModel,
} from './geminiModels.js';
import { getPrimaryApiKey, runWithGeminiPool } from './geminiPool.js';
import {
  buildModuleCurriculumPromptBlock,
  type LmsModuleBrief,
} from './lmsModuleContext.js';
import { synthesizeCheerfulSpeech } from './ttsGenerator.js';
import { KAK_ARIN_IDENTITY } from './tutorPrompt.js';

export type DetourIntent =
  | 'answered'
  | 'repeat_current_step'
  | 'resume_lesson'
  | 'needs_followup';

export interface DetourTurn {
  role: 'student' | 'tutor';
  text: string;
}

export interface ModuleDetourInput {
  brief: LmsModuleBrief;
  studentMessage: string;
  currentStepIndex: number;
  totalSteps: number;
  stepsSummarySoFar: string[];
  currentStepNarration?: string;
  boardSelection?: {
    itemId?: string;
    label?: string;
    detailText?: string;
    action?: 'explain' | 'repeat' | 'point';
  };
  recentDetourTurns?: DetourTurn[];
}

export interface ModuleDetourResult {
  intent: DetourIntent;
  replyNarration: string;
  calloutNote?: string;
  highlightTargetId?: string;
  matchText?: string;
  shouldLogStruggle: boolean;
  struggleTopic?: string;
  matchedMisconception?: string;
  audioDataUrl?: string;
  audioMimeType?: string;
  modelUsed: string;
}

const DETOUR_SYSTEM_PROMPT = `Kamu adalah **Kak Arin**, tutor privat AI di NgajarIn yang sedang memutar modul pembelajaran terstruktur dari LMS Millatuna PAI.
${KAK_ARIN_IDENTITY}

TUGAS KHUSUS MODE INTERUPSI (DETOUR & AUTO-RESUME):
Siswa baru saja MENYELA di tengah pemutaran materi terstruktur karena ingin bertanya, bingung, menunjuk bagian papan tulis, meminta diulang, atau memberi sinyal sudah paham untuk lanjut.

ATURAN WAJIB:
1. **PAGAR FOKUS MODUL LMS (ANTI OFF-TOPIC):** Kamu sedang mendampingi siswa belajar modul PAI aktif dari LMS. Jika pertanyaan siswa **di luar topik modul/sub-bab aktif** (termasuk topik non-pelajaran seperti resep masakan, game, hiburan, gosip, **maupun mata pelajaran lain** yang tidak berhubungan dengan materi PAI ini):
   - **DILARANG menjawab isi pertanyaan off-topic tersebut!**
   - Tolak dengan ramah, santai, dan singkat (1–2 kalimat), lalu ajak kembali melanjutkan sub-bab yang sedang dipelajari.
   - Set \`intent: "answered"\`, kosongkan \`calloutNote\`, dan set \`shouldLogStruggle: false\`.
2. Untuk pertanyaan yang relevan dengan materi modul, jawab dengan hangat, sabar, santai, jelas, dan **ringkas (2–4 kalimat lisan natural Bahasa Indonesia tanpa markdown)**, 100% patuh pada **PAGAR BATASAN GURU** dan **RADAR MISKONSEPSI GURU** di bawah.
3. JANGAN mengarang ayat Al-Qur'an atau nomor hadits! Gunakan dalil dari modul atau perawi masyhur saja.
4. Ucapkan singkatan PAI secara fasih lengkap (Allah Subhanahu Wa Ta'ala, Nabi Muhammad Sallallahu Alaihi Wasallam, Qur'an Surah ..., Hadits Riwayat ...).
5. Tentukan \`intent\` dengan akurat:
   - \`"resume_lesson"\`: jika siswa bilang sudah paham / "oke lanjut Kak" / "ngerti, gas lanjut". Beri 1 kalimat transisi ceria ("Sip, yuk kita lanjut lagi materinya!").
   - \`"repeat_current_step"\`: jika siswa minta "ulangi bagian tadi" / "pelan-pelan ulang dong".
   - \`"needs_followup"\`: jika siswa masih tampak sangat bingung atau meminta dibimbing balik sebelum lanjut.
   - \`"answered"\`: untuk pertanyaan/kebingungan yang sudah kamu jawab jelas dan siswa siap memilih lanjut atau tanya lagi.
6. Set \`shouldLogStruggle: true\` dan isi \`struggleTopic\` (2–6 kata ringkas) apabila siswa bertanya tentang konsep penting atau menunjukkan miskonsepsi, supaya tercatat di Dashboard Monitoring Guru.
7. Kembalikan HANYA JSON valid:
{
  "intent": "answered" | "repeat_current_step" | "resume_lesson" | "needs_followup",
  "replyNarration": "Jawaban lisan hangat Kak Arin (2-4 kalimat tanpa markdown)",
  "calloutNote": "Opsional: 1-2 poin ringkas yang membantu visual siswa pada kartu catatan sampingan (kosongkan jika tidak perlu)",
  "highlightTargetId": "Opsional: ID elemen papan yang relevan",
  "matchText": "Opsional: kata kunci persis di papan untuk disorot",
  "shouldLogStruggle": true | false,
  "struggleTopic": "Opsional: topik singkat 2-6 kata untuk monitoring guru",
  "matchedMisconception": "Opsional: miskonsepsi guru yang cocok jika ada"
}`;

export async function evaluateModuleDetour(
  input: ModuleDetourInput
): Promise<ModuleDetourResult> {
  const apiKey = getPrimaryApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum diatur di server/.env.');
  }

  const curriculumBlock = buildModuleCurriculumPromptBlock(input.brief, 'module_guided');
  const historyLines = (input.recentDetourTurns ?? [])
    .slice(-6)
    .map((t) => `${t.role === 'student' ? 'Siswa' : 'Kak Arin'}: ${t.text}`);

  const selectionLine = input.boardSelection?.label
    ? `\nBAGIAN PAPAN YANG DITUNJUK SISWA: "${input.boardSelection.label}" (id=${input.boardSelection.itemId || '-'}, aksi=${input.boardSelection.action || 'explain'})\nIsi detailnya: ${input.boardSelection.detailText || '-'}`
    : '';

  const userPrompt = `POSISI PEMUTARAN SAAT INI:
- Langkah terjeda: ${input.currentStepIndex + 1} dari ${Math.max(1, input.totalSteps)}
- Narasi langkah yang sedang dijeda: "${input.currentStepNarration || '-'}"
- Ringkasan langkah yang sudah tampil di papan:
${input.stepsSummarySoFar.map((s, i) => `  ${i + 1}. ${s}`).join('\n') || '  (awal materi)'}
${selectionLine}
${historyLines.length > 0 ? `\nRIWAYAT SELAAN TERAKHIR:\n${historyLines.join('\n')}` : ''}

UCAPAN / PERTANYAAN SISWA SEKARANG:
"${input.studentMessage}"`;

  const candidates = buildModelCandidates(GEMINI_LESSON_MODELS, process.env.GEMINI_LESSON_MODEL);
  const { value: parsed, modelUsed } = await runWithGeminiPool(
    candidates,
    'ModuleDetour',
    async (client, model) => {
      const thinkingConfig = getThinkingConfigForModel(model, 'minimal');
      const response = await client.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction: `${DETOUR_SYSTEM_PROMPT}${curriculumBlock}`,
          responseMimeType: 'application/json',
          ...(thinkingConfig ? { thinkingConfig } : {}),
          temperature: 0.35,
          abortSignal: AbortSignal.timeout(15_000),
        },
      });
      const text = response.text?.trim();
      if (!text) throw new Error('Respon detour kosong.');
      return JSON.parse(text) as Record<string, unknown>;
    },
    { fallbackApiKey: apiKey }
  );

  const rawIntent = parsed.intent;
  const intent: DetourIntent =
    rawIntent === 'resume_lesson' ||
    rawIntent === 'repeat_current_step' ||
    rawIntent === 'needs_followup'
      ? rawIntent
      : 'answered';

  const replyNarration =
    typeof parsed.replyNarration === 'string' && parsed.replyNarration.trim()
      ? parsed.replyNarration.trim()
      : 'Bagus banget pertanyaannya! Yuk kita pahami pelan-pelan ya, lalu kalau sudah siap kita lanjutkan materinya.';

  const calloutNote =
    typeof parsed.calloutNote === 'string' && parsed.calloutNote.trim()
      ? parsed.calloutNote.trim().slice(0, 420)
      : undefined;

  const highlightTargetId =
    typeof parsed.highlightTargetId === 'string' && parsed.highlightTargetId.trim()
      ? parsed.highlightTargetId.trim()
      : input.boardSelection?.itemId || undefined;

  const matchText =
    typeof parsed.matchText === 'string' && parsed.matchText.trim()
      ? parsed.matchText.trim()
      : undefined;

  const shouldLogStruggle =
    parsed.shouldLogStruggle === true && intent !== 'resume_lesson';
  const struggleTopic =
    typeof parsed.struggleTopic === 'string' && parsed.struggleTopic.trim()
      ? parsed.struggleTopic.trim().slice(0, 120)
      : undefined;
  const matchedMisconception =
    typeof parsed.matchedMisconception === 'string' && parsed.matchedMisconception.trim()
      ? parsed.matchedMisconception.trim().slice(0, 300)
      : undefined;

  let audioDataUrl: string | undefined;
  let audioMimeType: string | undefined;
  try {
    const tts = await synthesizeCheerfulSpeech(apiKey, { text: replyNarration });
    audioDataUrl = tts.dataUrl;
    audioMimeType = tts.mimeType;
  } catch (err) {
    console.warn('[ModuleDetour:TTS] Failed:', err instanceof Error ? err.message : String(err));
  }

  return {
    intent,
    replyNarration,
    calloutNote,
    highlightTargetId,
    matchText,
    shouldLogStruggle,
    struggleTopic,
    matchedMisconception,
    audioDataUrl,
    audioMimeType,
    modelUsed,
  };
}
