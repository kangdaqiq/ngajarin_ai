import {
  getAllowedLmsOrigins,
  getLmsApiKey,
  getLmsInternalApiUrl,
  isDevLmsLoginEnabled,
  type LmsLaunchMode,
  type LmsTeachingMode,
} from './auth/lmsAuth.js';
import type { CompiledModuleLessonPackage } from './lmsLessonCompiler.js';

export interface LmsModuleOutlineItem {
  id: number;
  order_index: number;
  type: string;
  type_label: string;
  title: string;
  duration_minutes: number;
  completed: boolean;
}

export interface LmsLessonCheckpointBrief {
  id: number;
  order_index: number;
  question: string;
  options: string[];
  correct_index: number;
  explanation?: string | null;
}

export interface LmsActiveLessonBrief {
  id: number;
  order_index: number;
  type: string;
  type_label: string;
  title: string;
  duration_minutes: number;
  content_body?: string | null;
  key_points: string[];
  dalil_reference?: {
    source?: string;
    arabic?: string;
    translation?: string;
  } | null;
  case_study?: {
    title?: string;
    description?: string;
  } | null;
  socratic_prompts: string[];
  checkpoints: LmsLessonCheckpointBrief[];
  attachment_names: string[];
  attachment_excerpts: Array<{
    id: number;
    filename: string;
    excerpt: string;
  }>;
}

export interface LmsModuleBrief {
  version: string;
  module: {
    id: number;
    slug: string;
    title: string;
    summary?: string | null;
    grade_level: string;
    semester: string;
    teacher_name: string;
    estimated_minutes: number;
    elements: string[];
    default_mode: LmsTeachingMode;
    learning_objectives: string[];
    ai_scope_guidelines?: string | null;
    ai_misconceptions: Array<{
      misconception?: string;
      correction?: string;
    }>;
  };
  student_context: {
    student_key?: string | null;
    progress_percent: number;
    completed_lesson_ids: number[];
    current_lesson_id?: number | null;
    active_lesson_note?: string | null;
  };
  outline: LmsModuleOutlineItem[];
  active_lesson: LmsActiveLessonBrief | null;
  playback_mode?: 'compiled' | 'live';
  compiled_package?: {
    id: number;
    version: number;
    teaching_style: LmsTeachingMode;
    status: string;
    steps_count: number;
    estimated_duration_sec: number;
    payload: CompiledModuleLessonPackage;
  } | null;
}

export interface ClientModuleContextSummary {
  moduleId: string;
  moduleSlug: string;
  title: string;
  gradeLevel: string;
  semester: string;
  teacherName: string;
  elements: string[];
  defaultMode: LmsTeachingMode;
  launchMode: LmsLaunchMode;
  playbackMode: 'compiled' | 'live';
  compiledPackage: {
    id: number;
    version: number;
    teachingStyle: LmsTeachingMode;
    status: string;
    stepsCount: number;
    estimatedDurationSec: number;
    payload: CompiledModuleLessonPackage;
  } | null;
  progressPercent: number;
  completedLessonIds: number[];
  activeLesson: {
    id: number;
    orderIndex: number;
    title: string;
    typeLabel: string;
    hasStudentNote: boolean;
  } | null;
  outline: Array<{
    id: number;
    orderIndex: number;
    title: string;
    typeLabel: string;
    completed: boolean;
  }>;
}

interface CacheEntry {
  brief: LmsModuleBrief;
  expiresAt: number;
}

const BRIEF_CACHE_TTL_MS = 60_000;
const briefCache = new Map<string, CacheEntry>();

function buildCacheKey(slug: string, studentKey?: string, lessonId?: string | number): string {
  return `${slug}::${studentKey || ''}::${lessonId ?? ''}`;
}

export function invalidateModuleBriefCache(slug: string, studentKey?: string): void {
  const prefix = `${slug}::${studentKey || ''}`;
  for (const key of briefCache.keys()) {
    if (studentKey ? key.startsWith(prefix) : key.startsWith(`${slug}::`)) {
      briefCache.delete(key);
    }
  }
}

let dynamicLmsOriginOverride = '';

const DEV_LAN_ORIGIN_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|[^/]+\.local)(:\d+)?$/i;

export function rememberTrustedLmsOrigin(origin?: string): void {
  if (!origin) return;
  const clean = origin.trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^/\s]+$/i.test(clean)) return;
  const allowed = getAllowedLmsOrigins();
  if (
    allowed.includes(clean) ||
    (isDevLmsLoginEnabled() && DEV_LAN_ORIGIN_RE.test(clean))
  ) {
    dynamicLmsOriginOverride = clean;
  }
}

export function getCandidateLmsApiBaseUrls(): string[] {
  const candidates: string[] = [];
  const configured = getLmsInternalApiUrl();
  if (configured) candidates.push(configured);
  if (dynamicLmsOriginOverride && !candidates.includes(dynamicLmsOriginOverride)) {
    candidates.push(dynamicLmsOriginOverride);
  }
  return candidates;
}

export function resolveActiveLmsApiBaseUrl(): string {
  return getCandidateLmsApiBaseUrls()[0] || '';
}

export async function fetchLmsModuleBrief(
  slug: string,
  options?: {
    studentKey?: string;
    lessonId?: string | number;
    includeDraft?: boolean;
    forceRefresh?: boolean;
  }
): Promise<LmsModuleBrief | null> {
  const cleanSlug = slug.trim();
  const baseUrls = getCandidateLmsApiBaseUrls();
  const apiKey = getLmsApiKey();
  if (!cleanSlug || baseUrls.length === 0 || !apiKey) {
    return null;
  }

  const cacheKey = `${buildCacheKey(cleanSlug, options?.studentKey, options?.lessonId)}::${
    options?.includeDraft ? 'draft' : 'pub'
  }`;
  if (!options?.forceRefresh) {
    const cached = briefCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.brief;
    }
  }

  const params = new URLSearchParams();
  if (options?.studentKey) params.set('student_key', options.studentKey);
  if (options?.lessonId !== undefined && options.lessonId !== null && String(options.lessonId).trim()) {
    params.set('lesson_id', String(options.lessonId).trim());
  }
  if (options?.includeDraft) {
    params.set('include_draft', '1');
  }

  const qs = params.toString();

  for (const baseUrl of baseUrls) {
    const url = `${baseUrl}/api/v1/internal/modules/${encodeURIComponent(cleanSlug)}/ai-brief${qs ? `?${qs}` : ''}`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'X-LMS-API-Key': apiKey,
          },
          signal: controller.signal,
        });
        if (!res.ok) {
          console.warn(`[LMS Brief] HTTP ${res.status} fetching "${cleanSlug}" from ${url}`);
          continue;
        }
        const data = (await res.json()) as LmsModuleBrief;
        if (!data?.module?.slug) continue;
        briefCache.set(cacheKey, {
          brief: data,
          expiresAt: Date.now() + BRIEF_CACHE_TTL_MS,
        });
        return data;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      console.warn(
        `[LMS Brief] Failed to fetch "${cleanSlug}" from ${baseUrl}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return null;
}

export function buildClientModuleSummary(
  brief: LmsModuleBrief,
  launchMode: LmsLaunchMode = 'module_guided'
): ClientModuleContextSummary {
  const pkg = brief.compiled_package;
  const hasCompiled = Boolean(
    pkg && pkg.payload && Array.isArray(pkg.payload.steps) && pkg.payload.steps.length > 0
  );
  return {
    moduleId: String(brief.module.id),
    moduleSlug: brief.module.slug,
    title: brief.module.title,
    gradeLevel: brief.module.grade_level,
    semester: brief.module.semester,
    teacherName: brief.module.teacher_name,
    elements: brief.module.elements ?? [],
    defaultMode: brief.module.default_mode === 'direct' ? 'direct' : 'socratic',
    launchMode,
    playbackMode:
      launchMode === 'module_guided' && hasCompiled ? 'compiled' : 'live',
    compiledPackage: hasCompiled && pkg
      ? {
          id: pkg.id,
          version: pkg.version,
          teachingStyle: pkg.teaching_style === 'direct' ? 'direct' : 'socratic',
          status: pkg.status,
          stepsCount: pkg.steps_count,
          estimatedDurationSec: pkg.estimated_duration_sec,
          payload: pkg.payload,
        }
      : null,
    progressPercent: brief.student_context?.progress_percent ?? 0,
    completedLessonIds: brief.student_context?.completed_lesson_ids ?? [],
    activeLesson: brief.active_lesson
      ? {
          id: brief.active_lesson.id,
          orderIndex: brief.active_lesson.order_index,
          title: brief.active_lesson.title,
          typeLabel: brief.active_lesson.type_label,
          hasStudentNote: Boolean(brief.student_context?.active_lesson_note),
        }
      : null,
    outline: (brief.outline ?? []).map((item) => ({
      id: item.id,
      orderIndex: item.order_index,
      title: item.title,
      typeLabel: item.type_label,
      completed: Boolean(item.completed),
    })),
  };
}

function clamp(text: string | null | undefined, maxLen: number): string {
  if (!text) return '';
  const cleaned = text.trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3)}...`;
}

/**
 * Formats the LMS Module Knowledge Brief into a crisp, high-signal curriculum grounding block
 * injected into Kak Arin's Gemini Live systemInstruction.
 */
export function buildModuleCurriculumPromptBlock(
  brief: LmsModuleBrief,
  launchMode: LmsLaunchMode = 'module_guided'
): string {
  const m = brief.module;
  const lesson = brief.active_lesson;
  const sc = brief.student_context;

  const lines: string[] = [];
  lines.push('=================================================================');
  lines.push('KONTEKS MODUL KURIKULUM RESMI DARI LMS MILLATUNA PAI');
  lines.push('=================================================================');
  lines.push(`- Judul Modul: **${m.title}**`);
  lines.push(
    `- Jenjang: Kelas ${m.grade_level} • Semester ${m.semester} | Elemen PAI: ${
      m.elements.join(', ') || 'PAI'
    } | Pengampu: ${m.teacher_name}`
  );
  lines.push(
    `- Mode Peluncuran: **${
      launchMode === 'lesson_qa'
        ? 'TANYA-JAWAB SUB-BAB (LESSON_QA)'
        : 'PEMBELAJARAN MODUL TERPANDU (MODULE_GUIDED)'
    }**`
  );
  lines.push(`- Progres Siswa di Modul Ini: ${sc.progress_percent}%`);

  lines.push(
    '\nPAGAR FOKUS KETAT SESI MODUL LMS (WAJIB DIPATUHI!):\n' +
      `- Sesi ini dibuka langsung dari modul PAI LMS **"${m.title}"**${
        lesson ? ` (Sub-bab aktif: **${lesson.order_index}. ${lesson.title}**)` : ''
      }.\n` +
      '- Kamu **HANYA** boleh melayani pertanyaan dan pembahasan seputar **PAI & Budi Pekerti yang berkaitan dengan modul/sub-bab aktif ini**.\n' +
      '- Jika siswa bertanya hal di luar modul/sub-bab (baik topik non-pelajaran seperti resep masak/game/hiburan, **maupun mata pelajaran lain** yang tidak terkait materi PAI ini), **DILARANG menjawab isinya dan DILARANG menulisnya ke papan tulis!** Tolak dengan ramah dalam 1–2 kalimat lalu arahkan kembali fokus ke sub-bab aktif.'
  );

  if (m.learning_objectives.length > 0) {
    lines.push('\nTUJUAN PEMBELAJARAN GURU (TARGET CAPAIAN):');
    m.learning_objectives.forEach((obj, idx) => {
      lines.push(`${idx + 1}. ${obj}`);
    });
  }

  if (m.ai_scope_guidelines) {
    lines.push('\nPAGAR RUANG LINGKUP & BATASAN PENJELASAN GURU (WAJIB DIPATUHI):');
    lines.push(clamp(m.ai_scope_guidelines, 1200));
  }

  if (m.ai_misconceptions.length > 0) {
    lines.push('\nRADAR ANTISIPASI MISKONSEPSI GURU (LURUSKAN SESUAI STANDAR GURU JIKA MUNCUL):');
    m.ai_misconceptions.forEach((item, idx) => {
      if (item.misconception || item.correction) {
        lines.push(
          `${idx + 1}. Salah paham: "${item.misconception || '-'}" -> Pelurusan guru: "${
            item.correction || '-'
          }"`
        );
      }
    });
  }

  if (brief.outline.length > 0) {
    lines.push('\nPETA SUB-BAB MODUL:');
    brief.outline.forEach((item) => {
      const isCurrent = lesson && item.id === lesson.id;
      const tag = isCurrent ? '[SEDANG AKTIF]' : item.completed ? '[SELESAI]' : '[BELUM]';
      lines.push(
        `- Sub-bab ${item.order_index} (lessonId=${item.id}) ${tag}: ${item.title} (${item.type_label})`
      );
    });
  }

  if (lesson) {
    lines.push(`\n--- MATERI SUB-BAB AKTIF: ${lesson.order_index}. ${lesson.title} (lessonId=${lesson.id}) ---`);
    if (lesson.content_body) {
      lines.push(`Uraian Materi:\n${clamp(lesson.content_body, 2800)}`);
    }
    if (lesson.key_points.length > 0) {
      lines.push('\nPoin Inti Sub-bab:');
      lesson.key_points.forEach((pt, idx) => lines.push(`${idx + 1}. ${pt}`));
    }
    if (lesson.dalil_reference && (lesson.dalil_reference.source || lesson.dalil_reference.translation)) {
      lines.push('\nDalil Rujukan Resmi Sub-bab:');
      if (lesson.dalil_reference.source) {
        lines.push(`- Sumber: ${lesson.dalil_reference.source}`);
      }
      if (lesson.dalil_reference.arabic) {
        lines.push(`- Arab: ${clamp(lesson.dalil_reference.arabic, 600)}`);
      }
      if (lesson.dalil_reference.translation) {
        lines.push(`- Terjemah: "${clamp(lesson.dalil_reference.translation, 700)}"`);
      }
      lines.push(
        '  *Catatan tool:* Jika dalil adalah ayat Al-Qur\'an (QS. ...), WAJIB tampilkan memakai tool `show_quran_ayah` agar kartu resmi Kemenag + Murattal + Tajwid terverifikasi tampil di papan! Jika Hadits, tulis rapi memakai `write_board_note(style: "key_point")`.'
      );
    }
    if (lesson.case_study && (lesson.case_study.title || lesson.case_study.description)) {
      lines.push(
        `\nStudi Kasus Sub-bab: **${lesson.case_study.title || 'Kasus Kontekstual'}**\n${clamp(
          lesson.case_study.description,
          800
        )}`
      );
    }
    if (lesson.socratic_prompts.length > 0) {
      lines.push('\nPertanyaan Socratic Pilihan Guru (PRIORITASKAN saat memanggil `show_socratic_card`):');
      lesson.socratic_prompts.forEach((q, idx) => lines.push(`${idx + 1}. ${q}`));
    }
    if (lesson.checkpoints.length > 0) {
      lines.push('\nCek Pemahaman (Checkpoint) Sub-bab:');
      lesson.checkpoints.forEach((cp, idx) => {
        const ans = cp.options[cp.correct_index] ?? '';
        lines.push(
          `${idx + 1}. Tanya: ${cp.question} | Opsi: ${cp.options.join(' / ')} | Kunci: ${ans}${
            cp.explanation ? ` (${cp.explanation})` : ''
          }`
        );
      });
    }
    if (lesson.attachment_excerpts.length > 0) {
      lines.push('\nRingkasan Lampiran Bahan Ajar Guru:');
      lesson.attachment_excerpts.slice(0, 2).forEach((att) => {
        lines.push(`[${att.filename}]: ${clamp(att.excerpt, 1500)}`);
      });
    }
  }

  if (sc.active_lesson_note) {
    lines.push(
      `\nCATATAN PRIBADI SISWA DI SUB-BAB INI:\n"${clamp(sc.active_lesson_note, 600)}"`
    );
  }

  lines.push('\nATURAN PELAKSANAAN MODUL LMS (WAJIB IKUTI):');
  if (launchMode === 'lesson_qa') {
    lines.push(
      '1. Siswa membuka mode TANYA-JAWAB SUB-BAB. Sapa hangat, sebutkan judul sub-bab aktif (serta singgung catatan pribadinya jika ada), lalu tanyakan bagian mana yang ingin dibahas atau langsung jawab pertanyaan pertamanya tetap dalam koridor kurikulum guru.'
    );
  } else {
    lines.push(
      '1. Siswa membuka mode PUTAR MODUL TERPANDU. Pandu sub-bab aktif secara bertahap: tulis judul & poin inti ke papan tulis -> tampilkan dalil (pakai `show_quran_ayah` jika Al-Qur\'an) & studi kasus -> uji pemahaman memakai `show_socratic_card` (ambil dari Pertanyaan Socratic/Checkpoint guru).'
    );
  }
  lines.push(
    '2. **OTOMATIS TANDAI SELESAI SUB-BAB:** Begitu siswa telah memahami poin inti sub-bab aktif dan berhasil menyelesaikan cek pemahaman/Socratic (atau menyatakan paham penuh setelah pembahasan tuntas), **WAJIB panggil tool `complete_module_lesson(lessonId, masterySummary)`** agar progres siswa di LMS langsung terupdate!'
  );
  lines.push(
    '3. **PINDAH SUB-BAB:** Setelah sub-bab selesai dan masih ada sub-bab berikutnya di PETA SUB-BAB MODUL, tawarkan dengan antusias untuk lanjut. Jika siswa setuju (atau meminta pindah ke sub-bab lain), panggil tool `switch_module_lesson(lessonId)`!'
  );
  lines.push(
    '4. **CATAT KESULITAN / SELAAN PENTING UNTUK MONITORING GURU:** Jika siswa menyela karena bingung konsep penting atau menunjukkan salah satu miskonsepsi di atas, panggil tool `log_student_struggle(lessonId, topic, studentQuestion, tutorExplanation, matchedMisconception?)` secara senyap setelah/sambil meluruskannya agar guru bisa melihat titik kesulitan siswa di Dashboard Monitoring.'
  );

  return `\n\n${lines.join('\n')}`;
}
