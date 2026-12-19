import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveEducationalDiagram } from './diagramResolver.js';
import type { DiagramPartAnchor } from './diagramVisionGrounder.js';
import {
  buildModelCandidates,
  GEMINI_LESSON_MODELS,
  getThinkingConfigForModel,
} from './geminiModels.js';
import { getPrimaryApiKey, runWithGeminiPool } from './geminiPool.js';
import { getActiveLearnedRulesPromptBlock } from './learnedRulesStore.js';
import { LESSON_JSON_CONTRACT } from './lessonSchema.js';
import type { LiveTeachingStyle } from './liveTutorPrompt.js';
import type { LmsModuleBrief } from './lmsModuleContext.js';
import { renderLatexToSvgCard } from './mathRenderer.js';
import { normalizeSchemaType, sanitizeMermaidCode } from './mermaidSanitizer.js';
import { fetchQuranAyahRange, type QuranAyahItem } from './quranService.js';
import {
  analyzeAyahTajwid,
  extractQuranRefsFromText,
  formatVerifiedTajwidGroundTruth,
  selectBalancedTajwidHighlights,
  type TajwidCategory,
} from './tajwidAnalyzer.js';
import { synthesizeCheerfulSpeech } from './ttsGenerator.js';
import { GUIDED_TUTOR_PROMPT, SOCRATIC_TUTOR_PROMPT } from './tutorPrompt.js';

export interface CompiledAudioAsset {
  audioFile: string;
  audioUrl: string;
  mimeType: string;
  estimatedDurationSec: number;
  voiceName?: string;
  modelUsed?: string;
}

export interface CompiledLessonStep {
  stepId: string;
  narration: string;
  cameraFocus: { x: number; y: number; zoom: number };
  action: Record<string, unknown>;
  audioUrl?: string;
  audioFile?: string;
  audioMimeType?: string;
  estimatedDurationSec: number;
  prebakedQuran?: {
    surahNumber: number;
    surahNameArabic: string;
    surahNameLatin: string;
    surahMeaning: string;
    startAyah: number;
    endAyah: number;
    qariId: string;
    qariName: string;
    ayahs: QuranAyahItem[];
    tajwidHighlights?: Array<{
      ayahNumber: number;
      arabicSnippet: string;
      ruleName: string;
      category: TajwidCategory;
      explanation: string;
    }>;
  };
  prebakedMath?: {
    dataUrl: string;
    width: number;
    height: number;
  };
  prebakedDiagram?: {
    dataUrl: string;
    width: number;
    height: number;
    sourceLabel?: string;
    partAnchors?: Record<string, DiagramPartAnchor>;
  };
}

export interface CompiledModuleLessonPackage {
  topicTitle: string;
  archetype: string;
  keywords: string[];
  teachingStyle: LiveTeachingStyle;
  moduleSlug: string;
  lessonId: number;
  lessonTitle: string;
  stepsCount: number;
  estimatedDurationSec: number;
  modelUsed: string;
  compiledAt: string;
  steps: CompiledLessonStep[];
}

export interface CompileProgressUpdate {
  stage: 'preparing' | 'generating_plan' | 'baking_steps' | 'completed' | 'failed';
  percent: number;
  stageLabel: string;
  completedSteps: number;
  totalSteps: number;
}

export interface CompileJobRecord {
  jobId: string;
  moduleSlug: string;
  lessonId: number;
  lessonTitle: string;
  teachingStyle: LiveTeachingStyle;
  status: 'running' | 'completed' | 'failed';
  stage: CompileProgressUpdate['stage'];
  percent: number;
  stageLabel: string;
  completedSteps: number;
  totalSteps: number;
  startedAt: number;
  updatedAt: number;
  compiled?: CompiledModuleLessonPackage;
  error?: string;
}

const COMPILED_AUDIO_DIR = path.resolve(process.cwd(), '.data', 'compiled-audio');
const SAFE_AUDIO_FILE_RE = /^[a-f0-9]{16,64}\.(wav|mp3|ogg)$/;
const compileJobs = new Map<string, CompileJobRecord>();
const COMPILE_JOB_TTL_MS = 30 * 60 * 1000;

function pruneOldCompileJobs(): void {
  const cutoff = Date.now() - COMPILE_JOB_TTL_MS;
  for (const [id, job] of compileJobs.entries()) {
    if (job.updatedAt < cutoff) {
      compileJobs.delete(id);
    }
  }
}

export function getCompileLessonJob(jobId: string): CompileJobRecord | null {
  pruneOldCompileJobs();
  return compileJobs.get(jobId.trim()) ?? null;
}

export function startCompileLessonJob(
  brief: LmsModuleBrief,
  teachingStyle: LiveTeachingStyle = 'socratic'
): CompileJobRecord {
  pruneOldCompileJobs();
  const jobId = `cmp-${crypto.randomUUID()}`;
  const now = Date.now();
  const lesson = brief.active_lesson;
  const record: CompileJobRecord = {
    jobId,
    moduleSlug: brief.module.slug,
    lessonId: lesson?.id ?? 0,
    lessonTitle: lesson?.title ?? brief.module.title,
    teachingStyle,
    status: 'running',
    stage: 'preparing',
    percent: 5,
    stageLabel: 'Memulai penyusunan paket pelajaran AI...',
    completedSteps: 0,
    totalSteps: 0,
    startedAt: now,
    updatedAt: now,
  };
  compileJobs.set(jobId, record);

  void compileLmsModuleLesson(brief, teachingStyle, (update) => {
    record.stage = update.stage;
    record.percent = update.percent;
    record.stageLabel = update.stageLabel;
    record.completedSteps = update.completedSteps;
    record.totalSteps = update.totalSteps;
    record.updatedAt = Date.now();
  })
    .then((compiled) => {
      record.status = 'completed';
      record.stage = 'completed';
      record.percent = 100;
      record.stageLabel = `Selesai! ${compiled.stepsCount} langkah & audio siap digunakan.`;
      record.completedSteps = compiled.stepsCount;
      record.totalSteps = compiled.stepsCount;
      record.compiled = compiled;
      record.updatedAt = Date.now();
    })
    .catch((err) => {
      record.status = 'failed';
      record.stage = 'failed';
      record.error = err instanceof Error ? err.message : String(err);
      record.stageLabel = `Gagal: ${record.error}`;
      record.updatedAt = Date.now();
    });

  return record;
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function estimateDurationFromBuffer(buf: Buffer, mimeType: string, fallbackText: string): number {
  const lower = mimeType.toLowerCase();
  // Try exact WAV header calculation: dataSize / byteRate
  if (lower.includes('wav') && buf.length > 44 && buf.toString('ascii', 0, 4) === 'RIFF') {
    const byteRate = buf.readUInt32LE(28);
    const dataSize = buf.readUInt32LE(40);
    if (byteRate > 0 && dataSize > 0) {
      return Math.max(2, Math.round(dataSize / byteRate));
    }
  }
  const words = fallbackText.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(3, Math.round(words / 2.4));
}

export function resolveCompiledAudioFilePath(filename: string): string | null {
  const clean = filename.trim();
  if (!SAFE_AUDIO_FILE_RE.test(clean)) return null;
  return path.join(COMPILED_AUDIO_DIR, clean);
}

export async function deleteCompiledAudioFiles(
  files: string[]
): Promise<{ deleted: string[]; skipped: string[] }> {
  const deleted: string[] = [];
  const skipped: string[] = [];
  const unique = Array.from(new Set(files.map((f) => String(f || '').trim()).filter(Boolean))).slice(
    0,
    500
  );

  for (const file of unique) {
    const fullPath = resolveCompiledAudioFilePath(file);
    if (!fullPath) {
      skipped.push(file);
      continue;
    }
    try {
      await fs.unlink(fullPath);
      deleted.push(file);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT') {
        skipped.push(file);
      }
    }
  }

  return { deleted, skipped };
}

export async function persistCompiledAudio(
  dataUrl: string,
  mimeType: string,
  narrationText: string,
  meta?: { voiceName?: string; modelUsed?: string }
): Promise<CompiledAudioAsset | null> {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/i);
  if (!match?.[2]) return null;
  const effectiveMime = (mimeType || match[1] || 'audio/wav').toLowerCase();
  const ext = effectiveMime.includes('mpeg') || effectiveMime.includes('mp3')
    ? 'mp3'
    : effectiveMime.includes('ogg')
      ? 'ogg'
      : 'wav';

  const buf = Buffer.from(match[2], 'base64');
  if (buf.length < 128) return null;

  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
  const audioFile = `${hash}.${ext}`;

  await fs.mkdir(COMPILED_AUDIO_DIR, { recursive: true });
  const fullPath = path.join(COMPILED_AUDIO_DIR, audioFile);
  try {
    await fs.access(fullPath);
  } catch {
    await fs.writeFile(fullPath, buf);
  }

  return {
    audioFile,
    audioUrl: `/api/compiled-audio/${audioFile}`,
    mimeType: effectiveMime,
    estimatedDurationSec: estimateDurationFromBuffer(buf, effectiveMime, narrationText),
    voiceName: meta?.voiceName,
    modelUsed: meta?.modelUsed,
  };
}

export async function resynthesizeSingleStepAudio(
  narration: string
): Promise<CompiledAudioAsset | null> {
  const clean = narration.trim();
  if (!clean) return null;
  const apiKey = getPrimaryApiKey();
  try {
    const audio = await synthesizeCheerfulSpeech(apiKey, { text: clean });
    return await persistCompiledAudio(audio.dataUrl, audio.mimeType, clean, {
      voiceName: audio.voiceName,
      modelUsed: audio.modelUsed,
    });
  } catch (err) {
    console.warn(
      '[Compiler:TTS] Failed to synthesize step audio:',
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

async function buildTajwidGroundTruthForBrief(brief: LmsModuleBrief): Promise<string> {
  const al = brief.active_lesson;
  if (!al) return '';
  const combinedText = [
    brief.module.title,
    al.title,
    al.content_body || '',
    al.dalil_reference?.source || '',
    al.key_points.join(' '),
  ].join(' ');

  const refs = extractQuranRefsFromText(combinedText);
  if (refs.length === 0) return '';

  const blocks: string[] = [];
  for (const ref of refs.slice(0, 2)) {
    try {
      const range = await fetchQuranAyahRange({
        surah: ref.surah,
        ayah: ref.ayah,
        endAyah: ref.endAyah,
      });
      const rules = range.ayahs.flatMap((ay) => analyzeAyahTajwid(ay.number, ay.arabic));
      if (rules.length > 0) {
        blocks.push(
          formatVerifiedTajwidGroundTruth(
            range.surahNameLatin,
            range.surahNumber,
            range.ayahs,
            rules
          )
        );
      }
    } catch {
      // Non-fatal
    }
  }
  return blocks.join('\n\n');
}

function buildCurriculumCompilePrompt(
  brief: LmsModuleBrief,
  teachingStyle: LiveTeachingStyle,
  verifiedTajwidBlock: string
): string {
  const m = brief.module;
  const al = brief.active_lesson!;
  const lines: string[] = [];

  lines.push(`Susun paket pembelajaran papan tulis interaktif TERSTRUKTUR & DETERMINISTIK untuk 1 sub-bab modul LMS berikut (akan diputar identik oleh seluruh siswa kelas ${m.grade_level}):`);
  lines.push(`\n- Modul: ${m.title} (Kelas ${m.grade_level}, Semester ${m.semester}, Elemen: ${m.elements.join(', ') || 'PAI'})`);
  lines.push(`- Sub-bab ${al.order_index}: ${al.title} (${al.type_label}, estimasi ${al.duration_minutes} menit)`);

  if (m.learning_objectives.length > 0) {
    lines.push(`\nTujuan Pembelajaran Guru:\n${m.learning_objectives.map((o, i) => `${i + 1}. ${o}`).join('\n')}`);
  }
  if (m.ai_scope_guidelines) {
    lines.push(`\nPAGAR BATASAN GURU (WAJIB DIPATUHI):\n${m.ai_scope_guidelines}`);
  }
  if (m.ai_misconceptions.length > 0) {
    lines.push(
      `\nAntisipasi Miskonsepsi Guru (tekankan pelurusannya di catatan/narasi/Socratic):\n${m.ai_misconceptions
        .map((x, i) => `${i + 1}. Salah paham: "${x.misconception}" -> Benar: "${x.correction}"`)
        .join('\n')}`
    );
  }
  const isDirectMode = teachingStyle === 'direct';
  if (al.content_body) {
    lines.push(`\nUraian Materi Sub-bab:\n${al.content_body.slice(0, isDirectMode ? 6000 : 3200)}`);
  }
  if (al.key_points.length > 0) {
    lines.push(`\nPoin Inti Sub-bab:\n${al.key_points.map((p, i) => `${i + 1}. ${p}`).join('\n')}`);
  }
  if (al.dalil_reference && (al.dalil_reference.source || al.dalil_reference.translation)) {
    lines.push(
      `\nDalil Rujukan Sub-bab:\n- Sumber: ${al.dalil_reference.source || '-'}\n- Terjemah: ${al.dalil_reference.translation || '-'}`
    );
    lines.push(
      '  (WAJIB: Jika sumber adalah ayat Al-Qur\'an QS. ..., buat langkah action "quran_ayah" dengan nomor surah & ayat tepat! Jika Hadits, Qaul Ulama, atau Kaidah Fikih, buat langkah "show_dalil_card" yang rapi tanpa mengarang nomor hadits.)'
    );
  }
  if (al.case_study && (al.case_study.title || al.case_study.description)) {
    lines.push(
      `\nStudi Kasus:\n- Judul: ${al.case_study.title || 'Kasus'}\n- Uraian: ${al.case_study.description || ''}`
    );
  }
  if (al.socratic_prompts.length > 0) {
    lines.push(
      `\nPertanyaan Socratic Pilihan Guru (WAJIB pakai untuk kartu socratic_prompt!):\n${al.socratic_prompts
        .map((q, i) => `${i + 1}. ${q}`)
        .join('\n')}`
    );
  }
  if (al.checkpoints.length > 0) {
    lines.push(
      `\nCek Pemahaman Guru:\n${al.checkpoints
        .map(
          (cp, i) =>
            `${i + 1}. "${cp.question}" | Opsi: ${cp.options.join(' / ')} | Kunci: ${cp.options[cp.correct_index] ?? ''} (${cp.explanation || ''})`
        )
        .join('\n')}`
    );
  }
  if (al.attachment_excerpts.length > 0) {
    lines.push(
      `\nRingkasan Bahan Ajar Tambahan:\n${al.attachment_excerpts
        .slice(0, 2)
        .map((a) => `[${a.filename}]: ${a.excerpt.slice(0, isDirectMode ? 2200 : 1200)}`)
        .join('\n')}`
    );
  }

  if (verifiedTajwidBlock) {
    lines.push(`\n${verifiedTajwidBlock}`);
  }

  lines.push('\nATURAN STRUKTUR PAKET KOMPILASI:');
  lines.push('- **SALAM PEMBUKA WAJIB:** Pada narasi langkah pertama (`step-1`), WAJIB awali dengan mengucapkan *"Assalamu\'alaikum warahmatullahi wabarakatuh"* secara hangat dan ramah sebelum masuk ke pengantar materi!');
  lines.push(
    '- **ATURAN MUTLAK SINKRONISASI PAPAN ↔ SUARA (ANTI-HEMAT BICARA):**\n' +
      '  * **DILARANG KERAS** menulis `narration` hanya 1–2 kalimat pengantar umum sementara di papan tulis ada daftar poin, istilah Arab/PAI, isi hadis, rumus, atau tabel yang TIDAK dibacakan!\n' +
      '  * **SETIAP poin, istilah kunci, definisi, terjemah hadis, baris tabel, atau rumus yang tertulis di `action` pada langkah tersebut WAJIB disebutkan satu per satu dan dijelaskan maknanya di `narration` langkah itu juga!**\n' +
      '  * Contoh SALAH (dilarang): Papan menulis *Tashdiq bil qalb*, *Iqrar bil lisan*, *Amal bil arkan*, tapi narasi cuma bilang *"Mari kita bedah definisi iman. Iman adalah keyakinan aktif."* → GAGAL!\n' +
      '  * Contoh BENAR (wajib diikuti): *"Mari kita bedah tiga unsur utama iman yang tertulis di papan. Pertama, Tashdiq bil qalb, artinya membenarkan dengan hati secara mutlak bahwa Allah itu Esa dan segala ajaran-Nya benar. Kedua, Iqrar bil lisan, yaitu mengikrarkan keyakinan tersebut lewat ucapan lisan seperti syahadat dan dzikir. Ketiga, Amal bil arkan, yakni membuktikan iman lewat perbuatan nyata seperti shalat, jujur, dan membantu sesama. Ketiganya wajib menyatu agar iman kita tidak hanya berhenti di ucapan."*\n' +
      '  * Untuk langkah isi (`write_handwriting`, `draw_table`, `render_math`, hadis, studi kasus), tulis `narration` **4 sampai 7 kalimat penuh** (sekitar 380–750 karakter) yang menguraikan SEMUA poin di papan + alasan/contoh nyatanya!'
  );
  lines.push('- JANGAN buat action "show_choice_card" (navigasi antar sub-bab sudah ditangani LMS).');
  lines.push('- Tata letak 2 kolom bersih: kolom kiri x=60 untuk write_handwriting / draw_table / draw_schema / draw_chart / render_math / socratic_prompt; kolom kanan x=620 untuk quran_ayah / generate_diagram.');
  lines.push('- **PALET VISUAL BEBAS:** Gunakan `draw_schema` (Mermaid: flowchart/mindmap/sequence/timeline) kapan pun materi memiliki alur proses, transaksi akad (mis. Murabahah/Mudharabah/Takaful), peta konsep cabang, atau kronologi sejarah — JANGAN paksakan skema ke `draw_table`! Gunakan `draw_chart` (donut/bar) untuk proporsi waris, bagi hasil, atau zakat. Untuk PAI non-anatomi, JANGAN pakai `generate_diagram`.');
  if (teachingStyle === 'socratic') {
    lines.push('- Buat 6 hingga 10 langkah yang runtut, jelas, dan nyaman diputar secara berurutan.');
    lines.push(
      '- MODE GUIDED SOCRATIC (PENILAIAN PENUH DI AI TUTOR): Mulai dengan 2–3 langkah pondasi tertulis (Judul, Poin Inti, Dalil/Tabel), lalu sisipkan **2 hingga 3 kartu `socratic_prompt`** secara merata (Kartu 1 di tengah untuk cek konsep/dalil, Kartu 2–3 di bagian pendalaman/studi kasus; prioritaskan Pertanyaan Socratic Guru di atas lengkap dengan 2–3 hints, quickHypotheses, dan revealSummary), dan akhiri dengan 1 langkah `write_handwriting` rangkuman penutup.'
    );
  } else {
    lines.push('- Buat **9 hingga 12 langkah** yang komprehensif, sistematis, dan benar-benar MENDALAM.');
    lines.push(
      '- **MODE LANGSUNG MENDALAM (PENJELASAN TUNTAS + PENILAIAN PENUH DI AI TUTOR):**\n' +
        '  1. **Step 1 (Pembukaan & Peta Materi):** Salam wajib + judul besar + jelaskan konteks, relevansi, dan tujuan pembelajaran sub-bab ini.\n' +
        '  2. **Pondasi & Latar Belakang Mendalam:** Tuliskan definisi (bahasa & istilah jika ada), konteks sejarah/syariat, atau kerangka dasar secara utuh di papan tulis (`write_handwriting`) dan uraikan panjang lebar di narasi.\n' +
        '  3. **Bedah Tuntas Poin Inti (Pecah 2–3 Langkah):** JANGAN padatkan semua poin inti ke dalam 1 catatan singkat! Pecah pembahasan poin-poin inti menjadi beberapa langkah terpisah yang saling menyambung — kupas tuntas rinciannya, hubungan sebab-akibat, serta **contoh konkret kehidupan sehari-hari siswa SMK/SMA**.\n' +
        '  4. **Dalil & Bedah Kandungan Ayat/Hadits:** Jika ada dalil Al-Qur\'an, sajikan kartu `quran_ayah` lengkap dengan `mufrodat` (3–4 kosakata kunci) & `highlightNote`, lalu tambahkan **1 langkah khusus** setelahnya untuk membedah isi kandungan ayat, hikmah, dan hukum tajwid penting (100% sesuai kunci fakta terverifikasi jika tersedia). Jika dalil Hadits, tulis rapi di papan dan kupas maknanya.\n' +
        '  5. **Tabel Perbandingan / Klasifikasi / Hitungan:** Bila materi memuat tokoh, metode, pembagian jenis, perbandingan, atau perhitungan, WAJIB gunakan `draw_table` atau `render_math` dan jelaskan **setiap isi baris/kolomnya** secara tuntas di narasi.\n' +
        '  6. **Pelurusan Miskonsepsi & Bedah Studi Kasus:** Jika guru menyediakan daftar miskonsepsi atau studi kasus, bahas secara eksplisit di papan tulis — luruskan kesalahpahaman umum dan analisis studi kasusnya sampai ke akar hikmah & langkah praktiknya.\n' +
        '  7. **Kedalaman Narasi Lisan (`narration`):** Pada setiap langkah penjelasan inti, buat narasi yang kaya, mengalir, hangat, dan tuntas (**4 hingga 7 kalimat penuh**, sekitar 400–750 karakter): WAJIB sebutkan & jelaskan SATU PER SATU seluruh poin/istilah/hadis/baris tabel yang tertulis di papan tulis pada langkah itu, lalu lengkapi dengan *"mengapa"*, *"bagaimana"*, dan contoh nyatanya!\n' +
        '  8. **Evaluasi & Rangkuman di Akhir:** JANGAN sisipkan `socratic_prompt` di awal/tengah! Setelah seluruh materi tuntas dibedah, tutup dengan **2 kartu `socratic_prompt`** evaluasi (Kartu 1: pemahaman konsep/dalil, Kartu 2: analisis penerapan studi kasus; prioritaskan Pertanyaan Socratic Guru lengkap dengan `hints` dan `revealSummary`), lalu akhiri dengan **1 langkah `write_handwriting` rangkuman menyeluruh & hikmah penutup**.'
    );
  }
  lines.push(`\n${LESSON_JSON_CONTRACT}`);
  return lines.join('\n');
}

function sanitizeCompiledSteps(rawSteps: unknown[], fallbackTitle: string): CompiledLessonStep[] {
  const validTypes = new Set([
    'write_handwriting',
    'generate_diagram',
    'render_math',
    'draw_table',
    'draw_schema',
    'draw_chart',
    'quran_ayah',
    'show_dalil_card',
    'highlight_box',
    'socratic_prompt',
  ]);

  let leftY = 64;
  let rightY = 96;
  const steps: CompiledLessonStep[] = [];

  for (let i = 0; i < rawSteps.length; i += 1) {
    const raw = rawSteps[i];
    if (!isRec(raw)) continue;

    const rawAction = isRec(raw.action) ? { ...raw.action } : {};
    const actionType = typeof rawAction.type === 'string' ? rawAction.type : 'write_handwriting';
    if (actionType === 'show_choice_card') continue;
    const normalizedType = validTypes.has(actionType) ? actionType : 'write_handwriting';

    const narration =
      typeof raw.narration === 'string' && raw.narration.trim()
        ? raw.narration.trim()
        : `Mari kita pelajari poin berikutnya dari ${fallbackTitle}.`;
    const stepId =
      typeof raw.stepId === 'string' && raw.stepId.trim() ? raw.stepId.trim() : `step-${steps.length + 1}`;

    rawAction.type = normalizedType;
    if (normalizedType !== 'highlight_box' && (typeof rawAction.id !== 'string' || !rawAction.id.trim())) {
      rawAction.id = `mod-${normalizedType}-${steps.length + 1}`;
    }

    let camX = 340;
    let camY = leftY + 80;
    let camZoom = 1.0;

    if (normalizedType === 'write_handwriting') {
      const text = typeof rawAction.text === 'string' && rawAction.text.trim()
        ? rawAction.text.trim()
        : narration;
      const isTitle = steps.length === 0 || Boolean(rawAction.underline);
      const fontSize = isTitle ? 30 : Math.max(19, Math.min(26, Number(rawAction.fontSize) || 22));
      const color =
        rawAction.color === '#4f46e5' ||
        rawAction.color === '#dc2626' ||
        rawAction.color === '#059669' ||
        rawAction.color === '#1e293b'
          ? rawAction.color
          : isTitle
            ? '#4f46e5'
            : '#1e293b';
      const linesCount = Math.max(1, text.split('\n').reduce((acc, ln) => acc + Math.max(1, Math.ceil(ln.length / 44)), 0));
      const estH = linesCount * Math.round(fontSize * 1.45) + 28;
      rawAction.text = text;
      rawAction.x = 60;
      rawAction.y = leftY;
      rawAction.fontSize = fontSize;
      rawAction.color = color;
      rawAction.isBold = isTitle || Boolean(rawAction.isBold);
      rawAction.underline = isTitle;
      camX = 330;
      camY = leftY + Math.min(estH / 2, 160);
      leftY += estH + 26;
    } else if (normalizedType === 'draw_table') {
      const headers = Array.isArray(rawAction.headers)
        ? rawAction.headers.map((h) => String(h ?? '').trim()).filter(Boolean).slice(0, 5)
        : [];
      const rows = Array.isArray(rawAction.rows)
        ? rawAction.rows
            .filter(Array.isArray)
            .map((r) => r.map((c) => String(c ?? '').trim()))
            .filter((r) => r.some(Boolean))
            .slice(0, 12)
        : [];
      if (headers.length === 0 || rows.length === 0) continue;
      rawAction.title = typeof rawAction.title === 'string' && rawAction.title.trim() ? rawAction.title.trim() : 'Ringkasan Tabel';
      rawAction.headers = headers;
      rawAction.rows = rows;
      rawAction.x = 60;
      rawAction.y = leftY;
      const estH = 100 + rows.length * 46;
      camX = 330;
      camY = leftY + Math.min(estH / 2, 180);
      camZoom = 0.96;
      leftY += estH + 30;
    } else if (normalizedType === 'draw_schema') {
      const rawCode = typeof rawAction.mermaidCode === 'string' ? rawAction.mermaidCode : '';
      const schemaType = normalizeSchemaType(rawAction.schemaType, rawCode);
      const mermaidCode = sanitizeMermaidCode(rawCode, schemaType);
      if (!mermaidCode) continue;
      rawAction.title =
        typeof rawAction.title === 'string' && rawAction.title.trim()
          ? rawAction.title.trim().slice(0, 140)
          : 'Skema Materi';
      rawAction.schemaType = schemaType;
      rawAction.mermaidCode = mermaidCode;
      rawAction.x = 60;
      rawAction.y = leftY;
      camX = 330;
      camY = leftY + 170;
      camZoom = 0.96;
      leftY += 360;
    } else if (normalizedType === 'draw_chart') {
      const rawItems = Array.isArray(rawAction.items) ? rawAction.items : [];
      const items = rawItems
        .filter((x): x is Record<string, unknown> => isRec(x))
        .map((x) => ({
          label: String(x.label ?? '').trim().slice(0, 80),
          value: Number(x.value),
          note: typeof x.note === 'string' && x.note.trim() ? x.note.trim().slice(0, 100) : undefined,
        }))
        .filter((x) => x.label.length > 0 && Number.isFinite(x.value) && x.value > 0)
        .slice(0, 8);
      if (items.length === 0) continue;
      rawAction.title =
        typeof rawAction.title === 'string' && rawAction.title.trim()
          ? rawAction.title.trim().slice(0, 140)
          : 'Diagram Proporsi';
      rawAction.chartType = rawAction.chartType === 'bar' ? 'bar' : 'donut';
      rawAction.items = items;
      rawAction.x = 60;
      rawAction.y = leftY;
      camX = 330;
      camY = leftY + 150;
      camZoom = 0.96;
      leftY += 320;
    } else if (normalizedType === 'render_math') {
      const latex = typeof rawAction.latex === 'string' ? rawAction.latex.trim() : '';
      if (!latex) continue;
      rawAction.latex = latex;
      rawAction.x = 60;
      rawAction.y = leftY;
      camX = 280;
      camY = leftY + 80;
      leftY += 185;
    } else if (normalizedType === 'socratic_prompt') {
      const question = typeof rawAction.question === 'string' ? rawAction.question.trim() : '';
      if (!question) continue;
      rawAction.question = question;
      rawAction.targetConcept =
        typeof rawAction.targetConcept === 'string' && rawAction.targetConcept.trim()
          ? rawAction.targetConcept.trim()
          : fallbackTitle;
      rawAction.promptType =
        rawAction.promptType === 'prediction' ||
        rawAction.promptType === 'reasoning' ||
        rawAction.promptType === 'what_if' ||
        rawAction.promptType === 'feynman'
          ? rawAction.promptType
          : 'reasoning';
      rawAction.hints = Array.isArray(rawAction.hints)
        ? rawAction.hints.filter((h): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 3)
        : [];
      rawAction.quickHypotheses = Array.isArray(rawAction.quickHypotheses)
        ? rawAction.quickHypotheses.filter((h): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 3)
        : [];
      rawAction.revealSummary =
        typeof rawAction.revealSummary === 'string' && rawAction.revealSummary.trim()
          ? rawAction.revealSummary.trim()
          : `Konsep kunci: ${String(rawAction.targetConcept)}.`;
      rawAction.x = 60;
      rawAction.y = leftY;
      camX = 330;
      camY = leftY + 140;
      camZoom = 0.98;
      leftY += 320;
    } else if (normalizedType === 'quran_ayah') {
      const surah = Math.round(Number(rawAction.surah));
      const ayah = Math.round(Number(rawAction.ayah));
      if (!Number.isFinite(surah) || surah < 1 || surah > 114 || !Number.isFinite(ayah) || ayah < 1) {
        continue;
      }
      rawAction.surah = surah;
      rawAction.ayah = ayah;
      if (rawAction.endAyah !== undefined) {
        const end = Math.round(Number(rawAction.endAyah));
        rawAction.endAyah = Number.isFinite(end) ? Math.min(ayah + 3, Math.max(ayah, end)) : ayah;
      }
      rawAction.autoRecite = true;
      rawAction.x = 620;
      rawAction.y = rightY;
      camX = 880;
      camY = rightY + 170;
      camZoom = 0.96;
      rightY += 390;
    } else if (normalizedType === 'generate_diagram') {
      rawAction.x = 620;
      rawAction.y = rightY;
      rawAction.width = 440;
      rawAction.height = 340;
      camX = 840;
      camY = rightY + 170;
      camZoom = 0.98;
      rightY += 390;
    } else if (normalizedType === 'show_dalil_card') {
      const translation =
        typeof rawAction.translation === 'string' ? rawAction.translation.trim().slice(0, 1200) : '';
      if (!translation) continue;
      rawAction.category =
        rawAction.category === 'ulama' || rawAction.category === 'kaidah'
          ? rawAction.category
          : 'hadith';
      rawAction.title =
        typeof rawAction.title === 'string' && rawAction.title.trim()
          ? rawAction.title.trim().slice(0, 140)
          : 'Dalil Hadits & Ulama';
      rawAction.source =
        typeof rawAction.source === 'string' && rawAction.source.trim()
          ? rawAction.source.trim().slice(0, 140)
          : 'Sumber Masyhur';
      rawAction.translation = translation;
      rawAction.x = 620;
      rawAction.y = rightY;
      camX = 880;
      camY = rightY + 140;
      camZoom = 0.98;
      rightY += 320;
    } else if (normalizedType === 'highlight_box') {
      camX = Number(isRec(raw.cameraFocus) ? raw.cameraFocus.x : 340) || 340;
      camY = Number(isRec(raw.cameraFocus) ? raw.cameraFocus.y : leftY - 80) || 200;
    }

    const words = narration.split(/\s+/).filter(Boolean).length;
    steps.push({
      stepId,
      narration,
      cameraFocus: { x: camX, y: camY, zoom: camZoom },
      action: rawAction,
      estimatedDurationSec: Math.max(3, Math.round(words / 2.4)),
    });
  }

  return steps;
}

/**
 * Compiles 1 LMS ModuleLesson once (1x) into a deterministic, pre-baked package containing:
 * - Structured board steps aligned 100% with teacher curriculum
 * - Pre-baked EQuran.id ayahs & deterministic Tajwid analysis
 * - Pre-baked Math SVGs / Diagrams
 * - Pre-baked Kak Arin TTS audio files served statically from compiled-audio
 */
export async function compileLmsModuleLesson(
  brief: LmsModuleBrief,
  teachingStyle: LiveTeachingStyle = 'socratic',
  onProgress?: (update: CompileProgressUpdate) => void
): Promise<CompiledModuleLessonPackage> {
  const apiKey = getPrimaryApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum diatur di server/.env.');
  }
  const activeLesson = brief.active_lesson;
  if (!activeLesson) {
    throw new Error('Sub-bab aktif tidak ditemukan dalam Module Brief.');
  }

  onProgress?.({
    stage: 'preparing',
    percent: 8,
    stageLabel: 'Menganalisis kurikulum guru & verifikasi dalil Al-Qur\'an...',
    completedSteps: 0,
    totalSteps: 0,
  });

  const verifiedTajwidBlock = await buildTajwidGroundTruthForBrief(brief);
  const userPrompt = buildCurriculumCompilePrompt(brief, teachingStyle, verifiedTajwidBlock);
  const baseSystemInstruction =
    teachingStyle === 'socratic' ? SOCRATIC_TUTOR_PROMPT : GUIDED_TUTOR_PROMPT;
  const systemInstruction = `${baseSystemInstruction}${getActiveLearnedRulesPromptBlock('tutor')}`;

  onProgress?.({
    stage: 'generating_plan',
    percent: 18,
    stageLabel: 'Menyusun alur papan tulis, dalil & naskah Kak Arin dengan Gemini AI...',
    completedSteps: 0,
    totalSteps: 0,
  });

  const candidates = buildModelCandidates(GEMINI_LESSON_MODELS, process.env.GEMINI_LESSON_MODEL);
  const { value: parsed, modelUsed } = await runWithGeminiPool(
    candidates,
    'LmsCompile',
    async (client, model) => {
      const thinkingConfig = getThinkingConfigForModel(model, 'low');
      const response = await client.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          ...(thinkingConfig ? { thinkingConfig } : {}),
          temperature: 0.35,
          abortSignal: AbortSignal.timeout(teachingStyle === 'direct' ? 55_000 : 40_000),
        },
      });
      const rawText = response.text?.trim();
      if (!rawText) throw new Error(`Model ${model} mengembalikan JSON kosong.`);
      const data = JSON.parse(rawText) as {
        topicTitle?: unknown;
        archetype?: unknown;
        keywords?: unknown;
        steps?: unknown;
      };
      if (!Array.isArray(data.steps) || data.steps.length === 0) {
        throw new Error(`Model ${model} tidak mengembalikan steps[] yang valid.`);
      }
      return data;
    },
    { fallbackApiKey: apiKey }
  );

  const topicTitle =
    typeof parsed.topicTitle === 'string' && parsed.topicTitle.trim()
      ? parsed.topicTitle.trim()
      : `${brief.module.title} — ${activeLesson.title}`;
  const archetype = typeof parsed.archetype === 'string' ? parsed.archetype : 'concept_process';
  const keywords = Array.isArray(parsed.keywords)
    ? parsed.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0).slice(0, 8)
    : [];

  const steps = sanitizeCompiledSteps(parsed.steps as unknown[], activeLesson.title);
  if (steps.length === 0) {
    throw new Error('Tidak ada langkah pelajaran valid yang dihasilkan.');
  }

  onProgress?.({
    stage: 'baking_steps',
    percent: 35,
    stageLabel: `Alur tersusun (${steps.length} langkah). Menyiapkan visual & suara Kak Arin...`,
    completedSteps: 0,
    totalSteps: steps.length,
  });

  // Pre-bake deterministic assets + TTS audio 1x with bounded concurrency (2x faster!)
  let completedCount = 0;
  let nextIdx = 0;
  const workerCount = Math.min(2, steps.length);

  const bakeOneStep = async (stepIndex: number): Promise<void> => {
    const step = steps[stepIndex]!;
    const act = step.action;
    if (act.type === 'quran_ayah') {
      try {
        const range = await fetchQuranAyahRange({
          surah: Number(act.surah),
          ayah: Number(act.ayah),
          endAyah: act.endAyah !== undefined ? Number(act.endAyah) : undefined,
        });
        const allRules = range.ayahs.flatMap((ay) => analyzeAyahTajwid(ay.number, ay.arabic));
        const verifiedHighlights = selectBalancedTajwidHighlights(allRules, 6);
        step.prebakedQuran = {
          surahNumber: range.surahNumber,
          surahNameArabic: range.surahNameArabic,
          surahNameLatin: range.surahNameLatin,
          surahMeaning: range.surahMeaning,
          startAyah: range.ayahs[0]?.number ?? Number(act.ayah),
          endAyah: range.ayahs[range.ayahs.length - 1]?.number ?? Number(act.ayah),
          qariId: range.qariId,
          qariName: range.qariName,
          ayahs: range.ayahs,
          tajwidHighlights: verifiedHighlights.length > 0 ? verifiedHighlights : undefined,
        };
      } catch (err) {
        console.warn('[Compiler:Quran] Pre-bake failed:', err instanceof Error ? err.message : String(err));
      }
    } else if (act.type === 'render_math') {
      try {
        const rendered = renderLatexToSvgCard({
          latex: String(act.latex || ''),
          title: typeof act.title === 'string' ? act.title : undefined,
          caption: typeof act.caption === 'string' ? act.caption : undefined,
          accentColor: typeof act.color === 'string' ? act.color : 'blue',
        });
        step.prebakedMath = {
          dataUrl: rendered.dataUrl,
          width: rendered.width,
          height: rendered.height,
        };
      } catch (err) {
        console.warn('[Compiler:Math] Pre-bake failed:', err instanceof Error ? err.message : String(err));
      }
    } else if (act.type === 'generate_diagram') {
      try {
        const resolved = await resolveEducationalDiagram(apiKey, {
          prompt: String(act.prompt || act.caption || activeLesson.title),
          searchQuery: typeof act.searchQuery === 'string' ? act.searchQuery : String(act.caption || ''),
          caption: String(act.caption || activeLesson.title),
          width: 440,
          height: 340,
        });
        step.prebakedDiagram = {
          dataUrl: resolved.dataUrl,
          width: resolved.width,
          height: resolved.height,
          sourceLabel: resolved.sourceLabel,
          partAnchors: resolved.partAnchors,
        };
      } catch (err) {
        console.warn('[Compiler:Diagram] Pre-bake failed:', err instanceof Error ? err.message : String(err));
      }
    }

    // Pre-bake Kak Arin TTS narration audio once for all students!
    const audioAsset = await resynthesizeSingleStepAudio(step.narration);
    if (audioAsset) {
      step.audioUrl = audioAsset.audioUrl;
      step.audioFile = audioAsset.audioFile;
      step.audioMimeType = audioAsset.mimeType;
      step.estimatedDurationSec = audioAsset.estimatedDurationSec;
    }

    completedCount += 1;
    const pct = Math.min(96, 35 + Math.round((completedCount / steps.length) * 60));
    onProgress?.({
      stage: 'baking_steps',
      percent: pct,
      stageLabel: `Menyiapkan audio & papan: Langkah ${completedCount} dari ${steps.length} selesai...`,
      completedSteps: completedCount,
      totalSteps: steps.length,
    });
  };

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < steps.length) {
        const idx = nextIdx;
        nextIdx += 1;
        await bakeOneStep(idx);
      }
    })
  );

  const totalSec = steps.reduce((sum, s) => sum + Math.max(3, s.estimatedDurationSec), 0);

  return {
    topicTitle,
    archetype,
    keywords,
    teachingStyle,
    moduleSlug: brief.module.slug,
    lessonId: activeLesson.id,
    lessonTitle: activeLesson.title,
    stepsCount: steps.length,
    estimatedDurationSec: totalSec,
    modelUsed,
    compiledAt: new Date().toISOString(),
    steps,
  };
}
