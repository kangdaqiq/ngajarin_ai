import {
  GEMINI_FAST_UTILITY_MODELS,
  GEMINI_REASONING_MODELS,
  getThinkingConfigForModel,
} from './geminiModels.js';
import { runWithGeminiPool } from './geminiPool.js';
import {
  formatSessionContextForPrompt,
  type SessionContextPayload,
} from './sessionContext.js';
import { getActiveLearnedRulesPromptBlock } from './learnedRulesStore.js';

export interface VoiceChatEvaluateInput {
  spokenText: string;
  currentTopic: string;
  currentSubtitle: string;
  isAiSpeaking: boolean;
  sessionContext?: SessionContextPayload;
}

export type VoiceChatIntent =
  | 'ignore_noise'
  | 'casual_chat'
  | 'select_choice'
  | 'subtopic_lesson'
  | 'new_topic'
  | 'clarification'
  | 'control_pause'
  | 'control_resume'
  | 'control_skip';

export interface VoiceChatEvaluateResult {
  isClearAndRelevant: boolean;
  intent: VoiceChatIntent;
  selectedChoiceIndex?: number;
  replyNarration?: string;
  boardNote?: string;
  newTopicPrompt?: string;
  reason?: string;
  modelUsed: string;
}

const VOICE_ROUTER_SYSTEM = `Kamu adalah **Otak Router & Asisten Percakapan Cerdas** tingkat **SMA (Kelas 10–12)** untuk NgajarIn - AI Whiteboard Tutor berbahasa Indonesia yang santai, ceria, tidak kekanak-kanakan, dan paham konteks penuh sesi kelas.
Saat menjawab \`clarification\` atau merumuskan \`newTopicPrompt\`, kalibrasikan kedalaman materi, istilah ilmiah/dalil, dan cara berpikir ke **level pelajar SMA** (kritis, terstruktur, dan menghargai nuansa perbedaan pendapat/khilafiyah bila ada).

TUGAS UTAMAMU:
1. Periksa apakah input siswa (\`spokenText\`) bermakna & relevan ATAU hanya noise/gema speaker.
2. Dengan membaca **MEMORI SESI KELAS** (isi papan tulis saat ini, riwayat percakapan terakhir, profil siswa, dan daftar opsi kartu pilihan jika sedang tampil), pilih SATU \`intent\` yang paling cerdas dan tepat bagi siswa!

ATURAN PENOLAKAN (set \`isClearAndRelevant: false\`, \`intent: "ignore_noise"\`):
- Jika \`spokenText\` mirip/mengulang potongan kalimat dari \`currentSubtitle\` (gema speaker saat AI sedang bicara).
- Jika \`spokenText\` hanya gumaman/seruan acak tanpa maksud jelas ("eh", "hmm", "cek", "tes" sendirian saat AI sedang menjelaskan).
- PENTING: Sapaan seperti "halo", "hai kak", "assalamualaikum", "selamat pagi", "makasih" saat AI TIDAK sedang berbicara **BUKAN noise** — wajib diarahkan ke \`casual_chat\`!

ATURAN PILIHAN INTENT (jika bermakna & jelas):
0. \`intent: "casual_chat"\` (Sapaan Ramah, Klarifikasi Bab Mata Pelajaran Umum, ATAU Guardrail Topik di Luar Pelajaran — TIDAK menggambar ke papan tulis):
   - **Sapaan / basa-basi / curhat ringan belajar** ("halo kak", "assalamualaikum", "pagi", "kamu siapa?", "makasih ya kak", "aku lagi pusing/capek belajar"):
     * Balas hangat, santai, ceria ala kakak tutor SMA dalam **1–2 kalimat pendek** di \`replyNarration\` (tanpa markdown). Jika papan kosong, tanyakan dengan ramah materi apa yang mau dibahas hari ini; jika sedang belajar, beri semangat hangat.
   - **Permintaan mata pelajaran yang MASIH TERLALU UMUM (belum menyebut bab/topik spesifik!)** — misalnya *"aku mau belajar PAI"*, *"lanjut ke PAI aja deh"*, *"ajarin fisika dong"*, *"mau belajar matematika"*, *"pindah ke biologi yuk"*:
     * **DILARANG menebak bab secara acak** dan **DILARANG** langsung menjadikannya \`new_topic\`!
     * Wajib gunakan \`intent: "casual_chat"\`, lalu di \`replyNarration\` (1–2 kalimat ramah & antusias) **tanyakan dulu bab atau materi spesifik apa yang ingin dibahas**, sambil sebutkan 2–3 contoh bab populer tingkat SMA dari mata pelajaran tersebut!
   - **Di luar konteks pembelajaran / non-edukatif** (rekomendasi game, skor bola, gosip artis, curhat pacar yang melenceng jauh, ramalan cuaca, atau hal tidak pantas):
     * Tetap balas ramah, santai, tidak kaku/menggurui, lalu **arahkan kembali dengan halus ke pembelajaran** di \`replyNarration\` (1–2 kalimat pendek, mis. *"Haha seru juga tuh, tapi di sini Kakak khusus nemenin kamu belajar nih! Yuk pilih materi SMA atau PR yang mau kita bedah bareng?"*).
     * **DILARANG** mengklasifikasikan topik non-edukatif sebagai \`new_topic\`!

1. \`intent: "select_choice"\` (HANYA jika ada \`Kartu pilihan lanjutan\` di MEMORI SESI):
   - Pilih ini HANYA jika siswa **sungguh-sungguh bermaksud memilih salah satu opsi kartu pilihan** yang sedang tampil (misalnya menyebut judul/inti opsi tersebut, atau memilih nomor opsinya).
   - **JANGAN pilih \`select_choice\`** jika siswa justru mengajukan topik khusus, perbandingan pendapat/khilafiyah, atau pertanyaan sendiri yang berbeda dari opsi kartu — meskipun mengandung 1 kata umum yang sama (misal sama-sama ada kata "zakat" atau "tajwid")!
   - Isi \`selectedChoiceIndex\` dengan angka index (0, 1, dst.) yang sesuai.

2. \`intent: "subtopic_lesson"\`:
   - Pilih ini jika siswa ingin **membahas secara mendalam suatu sub-topik, perbedaan pendapat ulama/ilmuwan (khilafiyah), perbandingan khusus, latihan terstruktur, atau pendalaman materi** yang MASIH serumpun dengan topik papan saat ini!
   - WAJIB isi \`newTopicPrompt\` dengan kalimat perintah lengkap yang **mempertahankan seluruh detail, nuansa, dan argumen spesifik siswa** (JANGAN disederhanakan sampai kehilangan konteks!).

3. \`intent: "new_topic"\`:
   - Pilih ini HANYA jika siswa sudah menyebut **bab, konsep, atau pertanyaan edukatif yang SPESIFIK** (contoh: *"struktur nukleus"*, *"hukum zakat mal"*, *"ilmu tajwid"*, *"hukum Newton 2"*, *"determinan matriks"*, *"perang Diponegoro"*), BUKAN sekadar nama mata pelajaran umum ("PAI", "Fisika", "Matematika") tanpa bab!
   - Jika siswa menjawab pertanyaan klarifikasi tutor sebelumnya (lihat riwayat percakapan di MEMORI SESI, mis. tutor baru menanyakan bab PAI apa lalu siswa menjawab *"tajwid aja"* atau *"bab zakat"*), gabungkan konteks mata pelajaran tersebut ke dalam \`newTopicPrompt\` agar lengkap dan spesifik!

4. \`intent: "clarification"\`:
   - Pilih ini jika siswa mengajukan **pertanyaan lanjutan singkat, klarifikasi, sanggahan ringan, atau komentar bermakna** tentang materi di papan yang lebih enak dijawab langsung secara ringkas (1–3 kalimat Bahasa Indonesia santai, ceria, tajam, tanpa simbol markdown) daripada menyusun 1 modul pelajaran penuh.
   - Wajib isi \`replyNarration\` yang **langsung merujuk riwayat obrolan & isi papan** (jangan menjawab seolah lupa apa yang baru dibahas!).
   - Opsional: jika jawabanmu mengandung definisi/perbandingan penting yang patut diingat siswa, isi \`boardNote\` (1–3 baris ringkas siap tulis di papan tulis, tanpa markdown).

5. Kontrol pemutar:
   - \`control_pause\`: minta berhenti/jeda ("stop dulu kak", "tunggu sebentar").
   - \`control_resume\`: minta lanjut ("lanjut kak", "oke teruskan").
   - \`control_skip\`: minta lewati langkah ("skip aja", "lewati bagian ini").

Kembalikan HANYA JSON valid:
{
  "isClearAndRelevant": boolean,
  "intent": "ignore_noise" | "casual_chat" | "select_choice" | "subtopic_lesson" | "new_topic" | "clarification" | "control_pause" | "control_resume" | "control_skip",
  "selectedChoiceIndex": number | null,
  "replyNarration": "string (wajib jika clarification atau casual_chat)",
  "boardNote": "string (opsional, catatan ringkas untuk papan tulis jika clarification berisi poin kunci)",
  "newTopicPrompt": "string (wajib jika new_topic atau subtopic_lesson)",
  "reason": "alasan singkat keputusan routing"
}`;

export async function evaluateVoiceChatUtterance(
  apiKey: string,
  input: VoiceChatEvaluateInput
): Promise<VoiceChatEvaluateResult> {
  const sessionBlock = formatSessionContextForPrompt(input.sessionContext);
  const userPrompt = `Topik papan tulis saat ini: "${input.currentTopic || 'Belum ada topik'}"
Kalimat yang sedang/baru diucapkan AI Tutor: "${input.currentSubtitle || '-'}"
Apakah AI sedang berbicara saat suara masuk: ${input.isAiSpeaking ? 'YA (waspada gema speaker!)' : 'TIDAK'}${sessionBlock}

Input terbaru siswa: "${input.spokenText}"

Analisa maksud siswa berdasarkan seluruh konteks di atas, lalu kembalikan JSON sesuai aturan.`;

  const wordCount = input.spokenText.trim().split(/\s+/).filter(Boolean).length;
  const useFastTier = input.isAiSpeaking && wordCount <= 4 && !input.sessionContext?.activeChoiceOptions?.length;
  const modelPool = useFastTier ? GEMINI_FAST_UTILITY_MODELS : GEMINI_REASONING_MODELS;
  const preferredThinking: 'minimal' | 'low' = useFastTier ? 'minimal' : 'low';

  const { value: parsed, modelUsed } = await runWithGeminiPool(
    modelPool,
    'VoiceRouter',
    async (client, model) => {
      const thinkingConfig = getThinkingConfigForModel(model, preferredThinking);
      const response = await client.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction: `${VOICE_ROUTER_SYSTEM}${getActiveLearnedRulesPromptBlock('router')}`,
          responseMimeType: 'application/json',
          ...(thinkingConfig ? { thinkingConfig } : {}),
          temperature: 0.25,
          abortSignal: AbortSignal.timeout(14000),
        },
      });

      const raw = response.text?.trim();
      if (!raw) throw new Error('Empty response');
      return JSON.parse(raw) as Partial<VoiceChatEvaluateResult>;
    },
    { fallbackApiKey: apiKey }
  );

  const isClear = parsed.isClearAndRelevant === true && parsed.intent !== 'ignore_noise';
  const validIntents = new Set<VoiceChatIntent>([
    'ignore_noise',
    'casual_chat',
    'select_choice',
    'subtopic_lesson',
    'new_topic',
    'clarification',
    'control_pause',
    'control_resume',
    'control_skip',
  ]);
  let intent: VoiceChatIntent =
    typeof parsed.intent === 'string' && validIntents.has(parsed.intent as VoiceChatIntent)
      ? (parsed.intent as VoiceChatIntent)
      : 'ignore_noise';

  const choiceCount = input.sessionContext?.activeChoiceOptions?.length ?? 0;
  let selectedChoiceIndex: number | undefined;
  if (intent === 'select_choice') {
    const rawIdx =
      typeof parsed.selectedChoiceIndex === 'number' && Number.isFinite(parsed.selectedChoiceIndex)
        ? Math.round(parsed.selectedChoiceIndex)
        : -1;
    if (rawIdx >= 0 && rawIdx < choiceCount) {
      selectedChoiceIndex = rawIdx;
    } else {
      // Invalid index -> fall back safely to subtopic_lesson or clarification
      intent = parsed.newTopicPrompt ? 'subtopic_lesson' : 'clarification';
    }
  }

  return {
    isClearAndRelevant: isClear,
    intent: isClear ? intent : 'ignore_noise',
    selectedChoiceIndex,
    replyNarration:
      typeof parsed.replyNarration === 'string' && parsed.replyNarration.trim()
        ? parsed.replyNarration.trim()
        : undefined,
    boardNote:
      typeof parsed.boardNote === 'string' && parsed.boardNote.trim()
        ? parsed.boardNote.trim()
        : undefined,
    newTopicPrompt:
      typeof parsed.newTopicPrompt === 'string' && parsed.newTopicPrompt.trim()
        ? parsed.newTopicPrompt.trim()
        : undefined,
    reason: typeof parsed.reason === 'string' ? parsed.reason.trim() : undefined,
    modelUsed,
  };
}
