import {
  buildModelCandidates,
  GEMINI_LESSON_MODELS,
  getThinkingConfigForModel,
} from './geminiModels.js';
import { getPrimaryApiKey, runWithGeminiPool } from './geminiPool.js';

export interface ParseModuleDocumentInput {
  filename: string;
  extractedText?: string;
  pdfBase64?: string;
  gradeLevelHint?: string;
  semesterHint?: string;
  aiDefaultModeHint?: string;
  availableElements?: Array<{ slug: string; name: string }>;
}

export interface ParsedModuleLessonDraft {
  title: string;
  type: 'intro' | 'core' | 'case_study' | 'evaluation';
  duration_minutes: number;
  content_body: string;
  key_points: string[];
  dalil_reference: {
    source: string;
    arabic: string;
    translation: string;
  } | null;
  case_study: {
    title: string;
    description: string;
  } | null;
  socratic_prompts: string[];
}

export interface ParsedLmsModuleDraft {
  title: string;
  summary: string;
  grade_level: 'X' | 'XI' | 'XII';
  semester: 'Ganjil' | 'Genap';
  element_slugs: string[];
  learning_objectives: string[];
  ai_default_mode: 'guided_socratic' | 'langsung';
  ai_scope_guidelines: string;
  ai_misconceptions: Array<{ misconception: string; correction: string }>;
  lessons: ParsedModuleLessonDraft[];
  modelUsed: string;
  usedMultimodalPdf: boolean;
}

const DEFAULT_PAI_ELEMENTS = [
  { slug: 'al-quran-dan-hadis', name: "Al-Qur'an dan Hadis" },
  { slug: 'akidah', name: 'Akidah' },
  { slug: 'akhlak', name: 'Akhlak' },
  { slug: 'fikih', name: 'Fikih' },
  { slug: 'sejarah-peradaban-islam', name: 'Sejarah Peradaban Islam' },
];

const SYSTEM_INSTRUCTION = `Kamu adalah Kurator Kurikulum & Perancang Modul Pembelajaran PAI & Budi Pekerti SMK/SMA (Kurikulum Merdeka) untuk LMS Millatuna.
Tugasmu adalah membaca dokumen bahan ajar guru (PDF/DOCX dalam format apa pun: buku paket, RPP, Modul Ajar, handout Word, LKPD, atau rangkuman) dan mengubahnya menjadi struktur modul LMS yang RAPI, MENDALAM, AKURAT, dan SIAP DIGENERATE OLEH AI TUTOR.

ATURAN WAJIB:
1. SETIA PADA ISI DOKUMEN GURU: Ambil materi, definisi, dalil, contoh, dan poin penting dari dokumen yang diberikan — JANGAN mengarang topik di luar isi dokumen!
2. PECAH MENJADI 3–6 SUB-BAB YANG RUNTUT:
   - Sub-bab 1 bertipe "intro" (Pengantar, definisi, landasan dalil)
   - Sub-bab tengah bertipe "core" atau "case_study" (Uraian materi inti yang mendalam & terperinci, jangan terlalu pendek!)
   - Sub-bab terakhir boleh bertipe "core", "case_study", atau "evaluation" (Refleksi & Evaluasi Bab)
3. KEDALAMAN URAIAN MATERI (content_body):
   - Tulis content_body yang LENGKAP, JELAS, dan INFORMATIF (sekitar 450–2400 karakter per sub-bab) merangkum isi dokumen secara utuh dengan bahasa Indonesia baku yang ramah dibaca siswa SMK/SMA.
   - Jangan cuma menulis 1–2 kalimat singkat! Sertakan penjelasan konsep, rincian, dan contoh konkret dari dokumen.
4. DALIL GUARD (ANTI-HALUSINASI):
   - Jika dokumen memuat ayat Al-Qur'an, isi dalil_reference.source dengan format baku "QS. NamaSurat: Ayat" (mis. "QS. Al-Baqarah: 275"), beserta teks Arab & terjemahnya bila tersedia.
   - Jika Hadits, sebutkan perawi masyhur (mis. "HR. Bukhari dan Muslim") TANPA mengarang nomor hadits.
   - Jika sub-bab tidak memiliki dalil khusus, isi dalil_reference: null.
5. PERTANYAAN SOCRATIC HOTS (WAJIB UNTUK PENILAIAN AI TUTOR):
   - Setiap sub-bab WAJIB punya 2 hingga 3 pertanyaan socratic_prompts yang melatih nalar kritis / analisis studi kasus nyata siswa SMK/SMA (bukan pertanyaan hafalan ya/tidak).
6. ANTISIPASI MISKONSEPSI GURU:
   - Susun 2–4 pasangan { misconception, correction } yang relevan dengan kesalahpahaman umum siswa pada bab ini.
7. Kembalikan HANYA JSON object valid sesuai skema yang diminta tanpa markdown fence.`;

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asCleanString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback;
}

function asStringArray(v: unknown, max = 10): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .slice(0, max);
}

function sanitizeParsedModule(
  raw: Record<string, unknown>,
  input: ParseModuleDocumentInput,
  modelUsed: string,
  usedMultimodalPdf: boolean
): ParsedLmsModuleDraft {
  const allowedElements = (
    input.availableElements && input.availableElements.length > 0
      ? input.availableElements
      : DEFAULT_PAI_ELEMENTS
  ).map((e) => e.slug);

  const fallbackTitle = input.filename
    .replace(/\.(pdf|docx)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();

  const title = asCleanString(raw.title, fallbackTitle || 'Modul Pembelajaran PAI').slice(0, 180);
  const summary = asCleanString(
    raw.summary,
    `Modul pembelajaran terstruktur hasil impor dari dokumen ${input.filename}.`
  ).slice(0, 1000);

  const rawGrade = asCleanString(raw.grade_level, input.gradeLevelHint || 'X').toUpperCase();
  const grade_level: 'X' | 'XI' | 'XII' =
    rawGrade === 'XI' ? 'XI' : rawGrade === 'XII' ? 'XII' : 'X';

  const rawSem = asCleanString(raw.semester, input.semesterHint || 'Ganjil').toLowerCase();
  const semester: 'Ganjil' | 'Genap' = rawSem.includes('genap') ? 'Genap' : 'Ganjil';

  const rawMode = asCleanString(
    raw.ai_default_mode,
    input.aiDefaultModeHint || 'guided_socratic'
  ).toLowerCase();
  const ai_default_mode: 'guided_socratic' | 'langsung' =
    rawMode === 'langsung' || rawMode === 'direct' ? 'langsung' : 'guided_socratic';

  let element_slugs = asStringArray(raw.element_slugs, 3).filter((s) =>
    allowedElements.includes(s)
  );
  if (element_slugs.length === 0) {
    element_slugs = [allowedElements[0] || 'akhlak'];
  }

  const learning_objectives = asStringArray(raw.learning_objectives, 6);
  if (learning_objectives.length === 0) {
    learning_objectives.push(`Memahami konsep inti dan penerapan materi ${title}.`);
  }

  const ai_scope_guidelines = asCleanString(
    raw.ai_scope_guidelines,
    `Sampaikan materi ${title} secara runtut, akurat sesuai dalil, dan mudah dipahami siswa kelas ${grade_level} SMK/SMA.`
  ).slice(0, 2000);

  const ai_misconceptions: Array<{ misconception: string; correction: string }> = [];
  if (Array.isArray(raw.ai_misconceptions)) {
    for (const item of raw.ai_misconceptions.slice(0, 5)) {
      if (!isRec(item)) continue;
      const misconception = asCleanString(item.misconception);
      const correction = asCleanString(item.correction);
      if (misconception && correction) {
        ai_misconceptions.push({
          misconception: misconception.slice(0, 350),
          correction: correction.slice(0, 500),
        });
      }
    }
  }

  const validTypes = new Set(['intro', 'core', 'case_study', 'evaluation']);
  const lessons: ParsedModuleLessonDraft[] = [];
  if (Array.isArray(raw.lessons)) {
    for (let i = 0; i < Math.min(raw.lessons.length, 8); i += 1) {
      const l = raw.lessons[i];
      if (!isRec(l)) continue;
      const lTitle = asCleanString(l.title);
      if (!lTitle) continue;

      const rawType = asCleanString(l.type, i === 0 ? 'intro' : 'core');
      const type = (validTypes.has(rawType) ? rawType : 'core') as ParsedModuleLessonDraft['type'];

      const durNum = Number(l.duration_minutes);
      const duration_minutes = Number.isFinite(durNum)
        ? Math.max(5, Math.min(45, Math.round(durNum)))
        : 15;

      const content_body = asCleanString(l.content_body).slice(0, 6000);
      const key_points = asStringArray(l.key_points, 8);
      const socratic_prompts = asStringArray(l.socratic_prompts, 4);

      let dalil_reference: ParsedModuleLessonDraft['dalil_reference'] = null;
      if (isRec(l.dalil_reference)) {
        const source = asCleanString(l.dalil_reference.source);
        const arabic = asCleanString(l.dalil_reference.arabic);
        const translation = asCleanString(l.dalil_reference.translation);
        if (source || translation) {
          dalil_reference = {
            source: source.slice(0, 180),
            arabic: arabic.slice(0, 1200),
            translation: translation.slice(0, 1200),
          };
        }
      }

      let case_study: ParsedModuleLessonDraft['case_study'] = null;
      if (isRec(l.case_study)) {
        const csTitle = asCleanString(l.case_study.title);
        const csDesc = asCleanString(l.case_study.description);
        if (csTitle || csDesc) {
          case_study = {
            title: (csTitle || 'Studi Kasus Kontekstual').slice(0, 180),
            description: csDesc.slice(0, 1200),
          };
        }
      }

      lessons.push({
        title: lTitle.slice(0, 180),
        type,
        duration_minutes,
        content_body,
        key_points,
        dalil_reference,
        case_study,
        socratic_prompts,
      });
    }
  }

  if (lessons.length === 0) {
    lessons.push({
      title: `Pengantar & Konsep Inti: ${title}`.slice(0, 180),
      type: 'intro',
      duration_minutes: 15,
      content_body: (input.extractedText || summary).slice(0, 3500),
      key_points: learning_objectives.slice(0, 4),
      dalil_reference: null,
      case_study: null,
      socratic_prompts: [
        `Bagaimana penerapan nilai utama dari materi ${title} dalam kehidupan sehari-hari siswa SMK/SMA?`,
      ],
    });
  }

  return {
    title,
    summary,
    grade_level,
    semester,
    element_slugs,
    learning_objectives,
    ai_default_mode,
    ai_scope_guidelines,
    ai_misconceptions,
    lessons,
    modelUsed,
    usedMultimodalPdf,
  };
}

export async function parseModuleDocumentWithAi(
  input: ParseModuleDocumentInput
): Promise<ParsedLmsModuleDraft> {
  const apiKey = getPrimaryApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum diatur di server/.env.');
  }

  const elementsList = (
    input.availableElements && input.availableElements.length > 0
      ? input.availableElements
      : DEFAULT_PAI_ELEMENTS
  )
    .map((e) => `- "${e.slug}" (${e.name})`)
    .join('\n');

  const extractedText = (input.extractedText || '').trim();
  const pdfBase64 = (input.pdfBase64 || '').trim();
  const usedMultimodalPdf = extractedText.length < 120 && pdfBase64.length > 100;

  if (!usedMultimodalPdf && extractedText.length < 20) {
    throw new Error(
      'Teks dokumen terlalu pendek atau kosong. Pastikan file PDF/DOCX berisi materi yang dapat dibaca.'
    );
  }

  const promptText = `Analisis dokumen materi guru berikut dan ubah menjadi JSON draf modul LMS Millatuna yang terstruktur & mendalam.

Nama File: ${input.filename}
Preferensi Kelas Guru: ${input.gradeLevelHint || 'Deteksi dari dokumen (default X)'}
Preferensi Semester Guru: ${input.semesterHint || 'Deteksi dari dokumen (default Ganjil)'}
Preferensi Gaya AI Tutor Guru: ${input.aiDefaultModeHint || 'guided_socratic'}

Daftar Slug Elemen PAI yang VALID (pilih 1–2 yang paling sesuai):
${elementsList}

FORMAT JSON WAJIB:
{
  "title": "Judul Modul Jelas & Menarik",
  "summary": "Ringkasan 2-3 kalimat tentang isi modul",
  "grade_level": "X" | "XI" | "XII",
  "semester": "Ganjil" | "Genap",
  "element_slugs": ["fikih"],
  "learning_objectives": ["Tujuan 1", "Tujuan 2", "Tujuan 3"],
  "ai_default_mode": "guided_socratic" | "langsung",
  "ai_scope_guidelines": "Pagar ruang lingkup & gaya penjelasan AI Tutor untuk modul ini",
  "ai_misconceptions": [
    { "misconception": "Kesalahpahaman umum siswa", "correction": "Pelurusan konsep yang benar" }
  ],
  "lessons": [
    {
      "title": "Judul Sub-bab",
      "type": "intro" | "core" | "case_study" | "evaluation",
      "duration_minutes": 15,
      "content_body": "Uraian materi sub-bab lengkap & mendalam dari dokumen (450-2400 karakter)",
      "key_points": ["Poin inti 1", "Poin inti 2", "Poin inti 3"],
      "dalil_reference": { "source": "QS. ...: ...", "arabic": "...", "translation": "..." } | null,
      "case_study": { "title": "Judul Kasus", "description": "Uraian studi kasus nyata siswa SMK/SMA" } | null,
      "socratic_prompts": ["Pertanyaan HOTS 1?", "Pertanyaan HOTS 2?"]
    }
  ]
}

${
  usedMultimodalPdf
    ? 'Dokumen terlampir berupa PDF (termasuk kemungkinan hasil scan/gambar). Baca seluruh teks & ayat di dalam PDF tersebut lalu susun JSON di atas secara akurat.'
    : `ISI TEKS DOKUMEN GURU:\n"""\n${extractedText.slice(0, 42000)}\n"""`
}`;

  const contents = usedMultimodalPdf
    ? [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'application/pdf', data: pdfBase64 } },
            { text: promptText },
          ],
        },
      ]
    : promptText;

  const candidates = buildModelCandidates(GEMINI_LESSON_MODELS, process.env.GEMINI_LESSON_MODEL);
  const { value: parsedRaw, modelUsed } = await runWithGeminiPool(
    candidates,
    'LmsDocParse',
    async (client, model) => {
      const thinkingConfig = getThinkingConfigForModel(model, 'low');
      const response = await client.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          ...(thinkingConfig ? { thinkingConfig } : {}),
          temperature: 0.25,
          abortSignal: AbortSignal.timeout(usedMultimodalPdf ? 75_000 : 55_000),
        },
      });
      const rawText = response.text?.trim();
      if (!rawText) throw new Error(`Model ${model} mengembalikan JSON kosong.`);
      const data = JSON.parse(rawText);
      if (!isRec(data)) throw new Error(`Model ${model} tidak mengembalikan JSON object.`);
      return data;
    },
    { fallbackApiKey: apiKey }
  );

  return sanitizeParsedModule(parsedRaw, input, modelUsed, usedMultimodalPdf);
}
