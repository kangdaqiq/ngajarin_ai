import { resolveEducationalDiagram } from './diagramResolver.js';
import type { DiagramPartAnchor } from './diagramVisionGrounder.js';
import type { AuthenticatedStudentUser, LmsLaunchMode } from './auth/lmsAuth.js';
import {
  buildClientModuleSummary,
  fetchLmsModuleBrief,
  invalidateModuleBriefCache,
  type ClientModuleContextSummary,
  type LmsModuleBrief,
} from './lmsModuleContext.js';
import { emitLmsWebhookEvent } from './lmsWebhookClient.js';
import { renderLatexToSvgCard } from './mathRenderer.js';
import {
  normalizeSchemaType,
  sanitizeMermaidCode,
  type SchemaDiagramType,
} from './mermaidSanitizer.js';
import { fetchQuranAyahRange, type QuranAyahItem } from './quranService.js';
import {
  analyzeAyahTajwid,
  formatVerifiedTajwidGroundTruth,
  selectBalancedTajwidHighlights,
  type TajwidCategory,
} from './tajwidAnalyzer.js';

export type LiveBoardActionPayload =
  | {
      kind: 'write_board_note';
      id: string;
      text: string;
      style: 'title' | 'note' | 'key_point' | 'example' | 'warning';
    }
  | {
      kind: 'show_quran_ayah';
      id: string;
      surahNumber: number;
      surahNameArabic: string;
      surahNameLatin: string;
      surahMeaning: string;
      startAyah: number;
      endAyah: number;
      qariId: string;
      qariName: string;
      ayahs: QuranAyahItem[];
      highlightNote?: string;
      tajwidHighlights?: Array<{
        ayahNumber: number;
        arabicSnippet: string;
        ruleName: string;
        category: TajwidCategory;
        explanation: string;
      }>;
      mufrodat?: Array<{
        arabic: string;
        latin?: string;
        meaning: string;
      }>;
      autoRecite?: boolean;
    }
  | {
      kind: 'show_dalil_card';
      id: string;
      category: 'hadith' | 'ulama' | 'kaidah';
      title: string;
      source: string;
      arabic?: string;
      latin?: string;
      translation: string;
      note?: string;
    }
  | {
      kind: 'play_quran_audio';
      cardId?: string;
      ayahNumber?: number;
    }
  | {
      kind: 'draw_table';
      id: string;
      title: string;
      headers: string[];
      rows: string[][];
    }
  | {
      kind: 'draw_schema';
      id: string;
      title: string;
      schemaType: SchemaDiagramType;
      mermaidCode: string;
      caption?: string;
    }
  | {
      kind: 'draw_chart';
      id: string;
      title: string;
      chartType: 'donut' | 'bar';
      unit?: string;
      items: Array<{ label: string; value: number; note?: string }>;
      caption?: string;
    }
  | {
      kind: 'render_math';
      id: string;
      title?: string;
      latex: string;
      caption?: string;
      dataUrl: string;
      width: number;
      height: number;
    }
  | {
      kind: 'show_diagram';
      id: string;
      prompt: string;
      caption: string;
      dataUrl: string;
      sourceLabel?: string;
      width: number;
      height: number;
      partAnchors?: Record<string, DiagramPartAnchor>;
    }
  | {
      kind: 'highlight_board_item';
      targetId: string;
      label: string;
      matchText?: string;
    }
  | {
      kind: 'show_socratic_card';
      id: string;
      question: string;
      targetConcept: string;
      promptType: 'prediction' | 'reasoning' | 'what_if' | 'feynman';
      hints: string[];
      quickHypotheses: string[];
      revealSummary: string;
    }
  | {
      kind: 'update_socratic_card';
      cardId: string;
      studentAnswer: string;
      verdict: 'strong' | 'partial' | 'misconception' | 'stuck';
      status: 'in_progress' | 'mastered' | 'needs_review';
      feedback: string;
      probingQuestion?: string;
      takeaway?: string;
    }
  | {
      kind: 'control_camera';
      mode: 'focus_item' | 'fit_all';
      targetId?: string;
      zoom?: number;
    }
  | {
      kind: 'clear_board';
      reason?: string;
    }
  | {
      kind: 'module_lesson_completed';
      moduleId: string;
      moduleSlug: string;
      lessonId: number;
      lessonTitle: string;
      masterySummary: string;
      progressPercent?: number;
      completedLessonIds?: number[];
      nextLessonId?: number | null;
      nextLessonTitle?: string;
    }
  | {
      kind: 'module_lesson_switched';
      moduleId: string;
      moduleSlug: string;
      lessonId: number;
      lessonTitle: string;
      orderIndex: number;
      moduleContext: ClientModuleContextSummary;
    }
  | {
      kind: 'student_struggle_logged';
      lessonId: number;
      topic: string;
    };

export interface LiveToolExecutionContext {
  user?: AuthenticatedStudentUser | null;
  sessionId?: string | null;
  moduleBrief?: LmsModuleBrief | null;
  launchMode?: LmsLaunchMode;
  onModuleBriefUpdated?: (nextBrief: LmsModuleBrief) => void;
}

export interface LiveToolExecutionOutput {
  boardAction?: LiveBoardActionPayload;
  toolResponse: Record<string, unknown>;
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Executes a Gemini Live function call server-side using NgajarIn's verified deterministic engines
 * (EQuran.id + Tajwid Engine, Wikimedia + Vision Bounding Box, KaTeX Math), returning BOTH
 * the ready-to-render `boardAction` for the frontend and verified ground-truth `toolResponse` for Gemini Live.
 */
export async function executeLiveBoardTool(
  apiKey: string,
  name: string,
  args: Record<string, unknown>,
  context?: LiveToolExecutionContext
): Promise<LiveToolExecutionOutput> {
  const autoId = (prefix: string) =>
    typeof args.id === 'string' && args.id.trim()
      ? args.id.trim()
      : `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

  try {
    switch (name) {
      case 'write_board_note': {
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        if (!text) {
          return { toolResponse: { ok: false, error: 'Teks catatan kosong.' } };
        }
        const rawStyle = typeof args.style === 'string' ? args.style : 'note';
        const style: 'title' | 'note' | 'key_point' | 'example' | 'warning' =
          rawStyle === 'title' ||
          rawStyle === 'note' ||
          rawStyle === 'key_point' ||
          rawStyle === 'example' ||
          rawStyle === 'warning'
            ? rawStyle
            : 'note';
        const id = autoId('live-note');
        return {
          boardAction: { kind: 'write_board_note', id, text, style },
          toolResponse: {
            ok: true,
            id,
            message: `Catatan (${style}) sudah ditulis di papan tulis dengan id="${id}".`,
          },
        };
      }

      case 'show_quran_ayah': {
        const surah = Number(args.surah);
        const ayah = Number(args.ayah);
        const endAyah = args.endAyah !== undefined ? Number(args.endAyah) : undefined;
        if (!Number.isFinite(surah) || surah < 1 || surah > 114 || !Number.isFinite(ayah) || ayah < 1) {
          return { toolResponse: { ok: false, error: 'Nomor surah (1-114) atau ayat tidak valid.' } };
        }

        const range = await fetchQuranAyahRange({
          surah: Math.round(surah),
          ayah: Math.round(ayah),
          endAyah: Number.isFinite(endAyah) ? Math.round(endAyah!) : undefined,
        });

        const allRules = range.ayahs.flatMap((ay) => analyzeAyahTajwid(ay.number, ay.arabic));
        const verifiedHighlights = selectBalancedTajwidHighlights(allRules, 6);
        const groundTruth = formatVerifiedTajwidGroundTruth(
          range.surahNameLatin,
          range.surahNumber,
          range.ayahs,
          allRules
        );

        const mufrodat = Array.isArray(args.mufrodat)
          ? args.mufrodat
              .filter(isRec)
              .map((m) => ({
                arabic: typeof m.arabic === 'string' ? m.arabic.trim() : '',
                latin: typeof m.latin === 'string' ? m.latin.trim() : undefined,
                meaning: typeof m.meaning === 'string' ? m.meaning.trim() : '',
              }))
              .filter((m) => m.arabic && m.meaning)
              .slice(0, 6)
          : undefined;

        const highlightNote =
          typeof args.highlightNote === 'string' && args.highlightNote.trim()
            ? args.highlightNote.trim()
            : undefined;

        const autoRecite = args.autoRecite !== false;
        const id = autoId('live-quran');
        const translationsSummary = range.ayahs
          .map((a) => `Ayat ${a.number}: "${a.translation}"`)
          .join(' ');

        return {
          boardAction: {
            kind: 'show_quran_ayah',
            id,
            surahNumber: range.surahNumber,
            surahNameArabic: range.surahNameArabic,
            surahNameLatin: range.surahNameLatin,
            surahMeaning: range.surahMeaning,
            startAyah: range.ayahs[0]?.number ?? Math.round(ayah),
            endAyah: range.ayahs[range.ayahs.length - 1]?.number ?? Math.round(ayah),
            qariId: range.qariId,
            qariName: range.qariName,
            ayahs: range.ayahs,
            highlightNote,
            tajwidHighlights: verifiedHighlights.length > 0 ? verifiedHighlights : undefined,
            mufrodat: mufrodat && mufrodat.length > 0 ? mufrodat : undefined,
            autoRecite,
          },
          toolResponse: {
            ok: true,
            id,
            surah: `QS. ${range.surahNameLatin} (${range.surahNumber})`,
            translations: translationsSummary,
            verifiedTajwidGroundTruth: groundTruth,
            autoReciteQueued: autoRecite,
            instruction: autoRecite
              ? `Kartu QS. ${range.surahNameLatin} resmi Kemenag sudah tampil di papan (id="${id}") dan audio Murattal Qari akan DIPUTAR OTOMATIS tepat setelah kalimat pengantarmu selesai! Ucapkan 1–2 kalimat pengantar singkat saja ("Yuk kita dengarkan lantunan ayatnya dulu ya!") lalu BERHENTI berbicara — tunggu sinyal [MURATTAL_SELESAI] baru bahas makna/tajwidnya! Wajib 100% mengikuti verifiedTajwidGroundTruth.`
              : `Kartu QS. ${range.surahNameLatin} resmi Kemenag sudah tampil di papan (id="${id}"). Jelaskan isi/tajwidnya WAJIB 100% mengikuti verifiedTajwidGroundTruth di atas.`,
          },
        };
      }

      case 'show_dalil_card': {
        const category: 'hadith' | 'ulama' | 'kaidah' =
          args.category === 'ulama' || args.category === 'kaidah' ? args.category : 'hadith';
        const title =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim().slice(0, 140)
            : category === 'hadith'
              ? 'Dalil Hadits Nabawi'
              : category === 'kaidah'
                ? 'Kaidah Fikih'
                : 'Pendapat Ulama';
        const source =
          typeof args.source === 'string' && args.source.trim()
            ? args.source.trim().slice(0, 140)
            : category === 'hadith'
              ? 'Hadits Masyhur'
              : 'Ulama Mu\'tabar';
        const translation =
          typeof args.translation === 'string' ? args.translation.trim().slice(0, 1200) : '';
        if (!translation) {
          return { toolResponse: { ok: false, error: 'Isi terjemahan dalil kosong.' } };
        }
        const arabic =
          typeof args.arabic === 'string' && args.arabic.trim()
            ? args.arabic.trim().slice(0, 1000)
            : undefined;
        const latin =
          typeof args.latin === 'string' && args.latin.trim()
            ? args.latin.trim().slice(0, 600)
            : undefined;
        const note =
          typeof args.note === 'string' && args.note.trim()
            ? args.note.trim().slice(0, 320)
            : undefined;
        const id =
          typeof args.id === 'string' && args.id.trim() ? args.id.trim() : autoId('live-dalil');
        return {
          boardAction: {
            kind: 'show_dalil_card',
            id,
            category,
            title,
            source,
            arabic,
            latin,
            translation,
            note,
          },
          toolResponse: {
            ok: true,
            id,
            message: `Kartu Dalil "${title}" (${source}) berhasil ditampilkan di papan tulis. Jelaskan maknanya secara lisan ke siswa!`,
          },
        };
      }

      case 'play_quran_audio': {
        const cardId =
          typeof args.cardId === 'string' && args.cardId.trim() ? args.cardId.trim() : undefined;
        const rawAyah = args.ayahNumber !== undefined ? Number(args.ayahNumber) : undefined;
        const ayahNumber =
          rawAyah !== undefined && Number.isFinite(rawAyah) && rawAyah >= 1
            ? Math.round(rawAyah)
            : undefined;
        return {
          boardAction: {
            kind: 'play_quran_audio',
            cardId,
            ayahNumber,
          },
          toolResponse: {
            ok: true,
            cardId: cardId || 'latest',
            ayahNumber: ayahNumber ?? 'all',
            instruction: `Pemutaran Murattal Qari (${ayahNumber ? `ayat ${ayahNumber}` : 'semua ayat di kartu'}) sudah diantrekan otomatis. Ucapkan pengantar singkat 1 kalimat saja lalu BERHENTI berbicara agar Qari mulai melantunkan ayatnya, dan tunggu sinyal [MURATTAL_SELESAI]!`,
          },
        };
      }

      case 'draw_schema': {
        const title =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim().slice(0, 140)
            : 'Skema Materi';
        const rawCode = typeof args.mermaidCode === 'string' ? args.mermaidCode : '';
        const schemaType = normalizeSchemaType(args.schemaType, rawCode);
        const mermaidCode = sanitizeMermaidCode(rawCode, schemaType);
        if (!mermaidCode) {
          return { toolResponse: { ok: false, error: 'Kode skema Mermaid kosong.' } };
        }
        const caption =
          typeof args.caption === 'string' && args.caption.trim()
            ? args.caption.trim().slice(0, 260)
            : undefined;
        const id =
          typeof args.id === 'string' && args.id.trim() ? args.id.trim() : autoId('live-schema');
        return {
          boardAction: {
            kind: 'draw_schema',
            id,
            title,
            schemaType,
            mermaidCode,
            caption,
          },
          toolResponse: {
            ok: true,
            id,
            message: `Skema "${title}" (${schemaType}) berhasil digambar di papan tulis. Jelaskan alur/bagian skema ini secara lisan!`,
          },
        };
      }

      case 'draw_chart': {
        const title =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim().slice(0, 140)
            : 'Diagram Proporsi';
        const chartType: 'donut' | 'bar' = args.chartType === 'bar' ? 'bar' : 'donut';
        const unit =
          typeof args.unit === 'string' && args.unit.trim()
            ? args.unit.trim().slice(0, 24)
            : undefined;
        const rawItems = Array.isArray(args.items) ? args.items : [];
        const items = rawItems
          .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
          .map((x) => ({
            label: String(x.label ?? '').trim().slice(0, 80),
            value: Number(x.value),
            note:
              typeof x.note === 'string' && x.note.trim()
                ? x.note.trim().slice(0, 100)
                : undefined,
          }))
          .filter((x) => x.label.length > 0 && Number.isFinite(x.value) && x.value > 0)
          .slice(0, 8);
        if (items.length === 0) {
          return { toolResponse: { ok: false, error: 'Data items grafik kosong atau tidak valid.' } };
        }
        const caption =
          typeof args.caption === 'string' && args.caption.trim()
            ? args.caption.trim().slice(0, 260)
            : undefined;
        const id =
          typeof args.id === 'string' && args.id.trim() ? args.id.trim() : autoId('live-chart');
        return {
          boardAction: {
            kind: 'draw_chart',
            id,
            title,
            chartType,
            unit,
            items,
            caption,
          },
          toolResponse: {
            ok: true,
            id,
            message: `Grafik "${title}" (${items.length} bagian) berhasil ditampilkan di papan tulis. Jelaskan setiap bagiannya ke siswa!`,
          },
        };
      }

      case 'draw_table': {
        const title = typeof args.title === 'string' ? args.title.trim() : 'Tabel Perbandingan';
        const headers = Array.isArray(args.headers)
          ? args.headers.map((h) => String(h ?? '').trim()).filter(Boolean).slice(0, 5)
          : [];
        const rows = Array.isArray(args.rows)
          ? args.rows
              .filter(Array.isArray)
              .map((r) => r.map((c) => String(c ?? '').trim()))
              .filter((r) => r.some(Boolean))
              .slice(0, 14)
          : [];
        if (headers.length === 0 || rows.length === 0) {
          return { toolResponse: { ok: false, error: 'Header atau baris tabel kosong.' } };
        }
        const id = autoId('live-tbl');
        return {
          boardAction: { kind: 'draw_table', id, title, headers, rows },
          toolResponse: {
            ok: true,
            id,
            message: `Tabel "${title}" (${rows.length} baris) sudah tampil di papan dengan id="${id}". Jelaskan poin-poinnya secara runtut.`,
          },
        };
      }

      case 'render_math': {
        const latex = typeof args.latex === 'string' ? args.latex.trim() : '';
        if (!latex) {
          return { toolResponse: { ok: false, error: 'LaTeX rumus kosong.' } };
        }
        const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined;
        const caption = typeof args.caption === 'string' && args.caption.trim() ? args.caption.trim() : undefined;
        const rendered = renderLatexToSvgCard({ latex, title, caption, accentColor: 'blue' });
        const id = autoId('live-math');
        return {
          boardAction: {
            kind: 'render_math',
            id,
            title,
            latex,
            caption,
            dataUrl: rendered.dataUrl,
            width: rendered.width,
            height: rendered.height,
          },
          toolResponse: {
            ok: true,
            id,
            message: `Kartu rumus "${title || latex}" sudah tampil rapi di papan dengan id="${id}".`,
          },
        };
      }

      case 'show_diagram': {
        const searchQuery = typeof args.searchQuery === 'string' ? args.searchQuery.trim() : '';
        const caption = typeof args.caption === 'string' ? args.caption.trim() : searchQuery;
        if (!searchQuery && !caption) {
          return { toolResponse: { ok: false, error: 'searchQuery atau caption wajib diisi.' } };
        }
        const highlightLabels = Array.isArray(args.highlightLabels)
          ? args.highlightLabels
              .filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
              .map((l) => l.trim())
              .slice(0, 8)
          : undefined;

        const resolved = await resolveEducationalDiagram(apiKey, {
          prompt: caption || searchQuery,
          searchQuery: searchQuery || caption,
          caption,
          highlightLabels,
          width: 440,
          height: 340,
        });
        const id = autoId('live-diag');
        const detectedParts = Object.values(resolved.partAnchors ?? {}).map((a) => a.label);
        return {
          boardAction: {
            kind: 'show_diagram',
            id,
            prompt: caption || searchQuery,
            caption,
            dataUrl: resolved.dataUrl,
            sourceLabel: resolved.sourceLabel,
            width: resolved.width,
            height: resolved.height,
            partAnchors: resolved.partAnchors,
          },
          toolResponse: {
            ok: true,
            id,
            sourceLabel: resolved.sourceLabel,
            detectedParts,
            message: `Diagram "${caption}" sudah tampil di papan dengan id="${id}". Kamu bisa memanggil highlight_board_item(targetId="${id}", label="...") untuk menyorot bagian spesifiknya.`,
          },
        };
      }

      case 'highlight_board_item': {
        const targetId = typeof args.targetId === 'string' ? args.targetId.trim() : '';
        const label = typeof args.label === 'string' ? args.label.trim() : 'Fokus';
        const matchText =
          typeof args.matchText === 'string' && args.matchText.trim()
            ? args.matchText.trim()
            : undefined;
        if (!targetId) {
          return { toolResponse: { ok: false, error: 'targetId wajib diisi.' } };
        }
        return {
          boardAction: { kind: 'highlight_board_item', targetId, label, matchText },
          toolResponse: {
            ok: true,
            targetId,
            label,
            message: `Sorotan "${label}" sudah dipasang pada elemen "${targetId}".`,
          },
        };
      }

      case 'show_socratic_card': {
        const question = typeof args.question === 'string' ? args.question.trim() : '';
        const targetConcept =
          typeof args.targetConcept === 'string' && args.targetConcept.trim()
            ? args.targetConcept.trim()
            : 'Pemahaman Konsep';
        if (!question) {
          return { toolResponse: { ok: false, error: 'Pertanyaan show_socratic_card kosong.' } };
        }
        const rawType = typeof args.promptType === 'string' ? args.promptType : 'reasoning';
        const promptType =
          rawType === 'prediction' ||
          rawType === 'reasoning' ||
          rawType === 'what_if' ||
          rawType === 'feynman'
            ? rawType
            : 'reasoning';
        const hints = Array.isArray(args.hints)
          ? args.hints
              .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
              .map((h) => h.trim())
              .slice(0, 3)
          : [];
        const quickHypotheses = Array.isArray(args.quickHypotheses)
          ? args.quickHypotheses
              .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
              .map((h) => h.trim())
              .slice(0, 3)
          : [];
        const revealSummary =
          typeof args.revealSummary === 'string' && args.revealSummary.trim()
            ? args.revealSummary.trim()
            : `Konsep kunci: ${targetConcept}.`;
        const id = autoId('live-socratic');
        return {
          boardAction: {
            kind: 'show_socratic_card',
            id,
            question,
            targetConcept,
            promptType,
            hints,
            quickHypotheses,
            revealSummary,
          },
          toolResponse: {
            ok: true,
            cardId: id,
            message: `Kartu Uji Logika id="${id}" sudah tampil di papan. Ucapkan pertanyaan "${question}" persis seperti di kartu lalu BERHENTI dan tunggu jawaban siswa! Saat siswa menjawab, panggil update_socratic_card(cardId="${id}", ...).`,
          },
        };
      }

      case 'update_socratic_card': {
        const cardId = typeof args.cardId === 'string' ? args.cardId.trim() : '';
        const studentAnswer =
          typeof args.studentAnswer === 'string' && args.studentAnswer.trim()
            ? args.studentAnswer.trim()
            : '(jawaban lisan siswa)';
        const rawVerdict = typeof args.verdict === 'string' ? args.verdict : 'partial';
        const verdict =
          rawVerdict === 'strong' ||
          rawVerdict === 'partial' ||
          rawVerdict === 'misconception' ||
          rawVerdict === 'stuck'
            ? rawVerdict
            : 'partial';
        const rawStatus = typeof args.status === 'string' ? args.status : 'in_progress';
        const status =
          rawStatus === 'in_progress' || rawStatus === 'mastered' || rawStatus === 'needs_review'
            ? rawStatus
            : verdict === 'strong'
              ? 'mastered'
              : 'in_progress';
        const feedback =
          typeof args.feedback === 'string' && args.feedback.trim()
            ? args.feedback.trim()
            : 'Bagus sudah mencoba berpikir!';
        const probingQuestion =
          typeof args.probingQuestion === 'string' && args.probingQuestion.trim()
            ? args.probingQuestion.trim()
            : undefined;
        const takeaway =
          typeof args.takeaway === 'string' && args.takeaway.trim()
            ? args.takeaway.trim()
            : undefined;

        return {
          boardAction: {
            kind: 'update_socratic_card',
            cardId: cardId || 'latest',
            studentAnswer,
            verdict,
            status,
            feedback,
            probingQuestion,
            takeaway,
          },
          toolResponse: {
            ok: true,
            cardId: cardId || 'latest',
            status,
            message:
              status === 'in_progress'
                ? 'Kartu Uji Logika diperbarui (masih dibimbing). Sampaikan umpan balik hangat dan pertanyaan pancinganmu secara lisan, lalu tunggu respon siswa.'
                : `Kartu Uji Logika selesai dengan status "${status}". Sampaikan apresiasi/penjelasan singkat lalu lanjutkan ke materi berikutnya!`,
          },
        };
      }

      case 'control_camera': {
        const mode: 'focus_item' | 'fit_all' = args.mode === 'fit_all' ? 'fit_all' : 'focus_item';
        const targetId =
          typeof args.targetId === 'string' && args.targetId.trim()
            ? args.targetId.trim().slice(0, 120)
            : undefined;
        const rawZoom = Number(args.zoom);
        const zoom =
          Number.isFinite(rawZoom) && rawZoom >= 0.5 && rawZoom <= 1.35
            ? Math.round(rawZoom * 100) / 100
            : undefined;
        return {
          boardAction: {
            kind: 'control_camera',
            mode,
            targetId,
            zoom,
          },
          toolResponse: {
            ok: true,
            mode,
            targetId,
            message:
              mode === 'fit_all'
                ? 'Kamera sudah di-zoom out menampilkan keseluruhan papan tulis.'
                : `Kamera sudah diarahkan fokus ke elemen "${targetId || 'terbaru'}".`,
          },
        };
      }

      case 'clear_board': {
        const reason = typeof args.reason === 'string' ? args.reason.trim() : undefined;
        return {
          boardAction: { kind: 'clear_board', reason },
          toolResponse: { ok: true, message: 'Papan tulis sudah dibersihkan.' },
        };
      }

      case 'complete_module_lesson': {
        const brief = context?.moduleBrief;
        if (!brief) {
          return {
            toolResponse: {
              ok: false,
              error: 'Sesi ini tidak terhubung dengan modul LMS aktif.',
            },
          };
        }
        const requestedId = Number(args.lessonId);
        const lessonId =
          Number.isFinite(requestedId) && requestedId > 0
            ? Math.round(requestedId)
            : brief.active_lesson?.id ?? 0;
        const outlineItem = brief.outline.find((o) => o.id === lessonId);
        const lessonTitle = outlineItem?.title || brief.active_lesson?.title || `Sub-bab #${lessonId}`;
        const masterySummary =
          typeof args.masterySummary === 'string' && args.masterySummary.trim()
            ? args.masterySummary.trim()
            : `Siswa telah memahami inti materi ${lessonTitle}.`;
        const rawScore = args.masteryScore !== undefined ? Number(args.masteryScore) : undefined;
        const masteryScore =
          rawScore !== undefined && Number.isFinite(rawScore)
            ? Math.max(0, Math.min(100, Math.round(rawScore)))
            : 100;

        let progressPercent = brief.student_context.progress_percent;
        let completedLessonIds = Array.from(
          new Set([...(brief.student_context.completed_lesson_ids ?? []), lessonId])
        );

        if (context?.user) {
          const webhookRes = await emitLmsWebhookEvent({
            eventType: 'lesson.mastered',
            studentId: context.user.id,
            studentKey: context.user.studentKey,
            moduleId: brief.module.id,
            moduleSlug: brief.module.slug,
            lessonId,
            ngajarinSessionId: context.sessionId ?? null,
            payload: {
              lesson_title: lessonTitle,
              mastery_summary: masterySummary,
              mastery_score: masteryScore,
            },
          });
          if (webhookRes.ok) {
            if (typeof webhookRes.progressPercent === 'number') {
              progressPercent = webhookRes.progressPercent;
            }
            if (webhookRes.completedLessonIds) {
              completedLessonIds = webhookRes.completedLessonIds;
            }
          } else {
            const total = Math.max(1, brief.outline.length);
            progressPercent = Math.min(100, Math.round((completedLessonIds.length / total) * 100));
          }
          invalidateModuleBriefCache(brief.module.slug, context.user.studentKey);
        }

        // Update in-memory brief outline completion state
        const nextBrief: LmsModuleBrief = {
          ...brief,
          student_context: {
            ...brief.student_context,
            progress_percent: progressPercent,
            completed_lesson_ids: completedLessonIds,
          },
          outline: brief.outline.map((item) =>
            completedLessonIds.includes(item.id) ? { ...item, completed: true } : item
          ),
        };
        context?.onModuleBriefUpdated?.(nextBrief);

        const currentOrder = outlineItem?.order_index ?? brief.active_lesson?.order_index ?? 0;
        const nextLesson = nextBrief.outline.find(
          (o) => o.order_index > currentOrder && !o.completed
        ) ?? nextBrief.outline.find((o) => o.order_index > currentOrder);

        return {
          boardAction: {
            kind: 'module_lesson_completed',
            moduleId: String(brief.module.id),
            moduleSlug: brief.module.slug,
            lessonId,
            lessonTitle,
            masterySummary,
            progressPercent,
            completedLessonIds,
            nextLessonId: nextLesson?.id ?? null,
            nextLessonTitle: nextLesson?.title,
          },
          toolResponse: {
            ok: true,
            lessonId,
            lessonTitle,
            progressPercent,
            nextLesson: nextLesson
              ? { id: nextLesson.id, orderIndex: nextLesson.order_index, title: nextLesson.title }
              : null,
            instruction: nextLesson
              ? `Sub-bab "${lessonTitle}" sudah ditandai SELESAI di LMS (progres modul kini ${progressPercent}%). Apresiasi siswa dengan hangat, lalu tawarkan untuk langsung lanjut ke Sub-bab ${nextLesson.order_index}: "${nextLesson.title}" (jika siswa setuju, panggil switch_module_lesson(lessonId=${nextLesson.id})).`
              : `Alhamdulillah! Sub-bab "${lessonTitle}" dan seluruh modul "${brief.module.title}" kini tuntas (${progressPercent}%) di LMS! Berikan apresiasi penutup yang menyemangati.`,
          },
        };
      }

      case 'switch_module_lesson': {
        const brief = context?.moduleBrief;
        if (!brief) {
          return {
            toolResponse: {
              ok: false,
              error: 'Sesi ini tidak terhubung dengan modul LMS aktif.',
            },
          };
        }
        const targetId = Math.round(Number(args.lessonId));
        if (!Number.isFinite(targetId) || targetId <= 0) {
          return { toolResponse: { ok: false, error: 'lessonId tujuan tidak valid.' } };
        }

        const refreshed = await fetchLmsModuleBrief(brief.module.slug, {
          studentKey: context?.user?.studentKey,
          lessonId: targetId,
          forceRefresh: true,
        });
        if (!refreshed || !refreshed.active_lesson) {
          return {
            toolResponse: {
              ok: false,
              error: `Sub-bab lessonId=${targetId} tidak ditemukan di LMS.`,
            },
          };
        }

        context?.onModuleBriefUpdated?.(refreshed);
        const al = refreshed.active_lesson;
        const summary = buildClientModuleSummary(
          refreshed,
          context?.launchMode ?? 'module_guided'
        );

        return {
          boardAction: {
            kind: 'module_lesson_switched',
            moduleId: String(refreshed.module.id),
            moduleSlug: refreshed.module.slug,
            lessonId: al.id,
            lessonTitle: al.title,
            orderIndex: al.order_index,
            moduleContext: summary,
          },
          toolResponse: {
            ok: true,
            activeLesson: {
              id: al.id,
              orderIndex: al.order_index,
              title: al.title,
              typeLabel: al.type_label,
              contentBody: al.content_body,
              keyPoints: al.key_points,
              dalilReference: al.dalil_reference,
              caseStudy: al.case_study,
              socraticPrompts: al.socratic_prompts,
              checkpoints: al.checkpoints,
            },
            studentNote: refreshed.student_context.active_lesson_note,
            instruction: `Berhasil berpindah ke Sub-bab ${al.order_index}: "${al.title}" (lessonId=${al.id}). Mulai bahas materi di atas secara bertahap sambil menulis judul & poin intinya ke papan tulis!`,
          },
        };
      }

      case 'log_student_struggle': {
        const brief = context?.moduleBrief;
        const rawLessonId = Number(args.lessonId);
        const lessonId =
          Number.isFinite(rawLessonId) && rawLessonId > 0
            ? Math.round(rawLessonId)
            : brief?.active_lesson?.id ?? 0;
        const topic =
          typeof args.topic === 'string' && args.topic.trim()
            ? args.topic.trim().slice(0, 120)
            : 'Pertanyaan Selaan Siswa';
        const studentQuestion =
          typeof args.studentQuestion === 'string' && args.studentQuestion.trim()
            ? args.studentQuestion.trim().slice(0, 800)
            : '';
        const tutorExplanation =
          typeof args.tutorExplanation === 'string' && args.tutorExplanation.trim()
            ? args.tutorExplanation.trim().slice(0, 1000)
            : '';
        const matchedMisconception =
          typeof args.matchedMisconception === 'string' && args.matchedMisconception.trim()
            ? args.matchedMisconception.trim().slice(0, 400)
            : undefined;

        if (context?.user) {
          void emitLmsWebhookEvent({
            eventType: 'student.interruption',
            studentId: context.user.id,
            studentKey: context.user.studentKey,
            moduleId: brief?.module.id ?? null,
            moduleSlug: brief?.module.slug ?? null,
            lessonId: lessonId || null,
            ngajarinSessionId: context.sessionId ?? null,
            payload: {
              topic,
              student_question: studentQuestion,
              tutor_answer: tutorExplanation,
              matched_misconception: matchedMisconception,
            },
          });
        }

        return {
          boardAction: {
            kind: 'student_struggle_logged',
            lessonId,
            topic,
          },
          toolResponse: {
            ok: true,
            message: `Catatan kesulitan/selaan "${topic}" telah dikirim ke Monitoring Guru. Lanjutkan membimbing siswa dengan sabar tanpa perlu menyebut bahwa ini dicatat.`,
          },
        };
      }

      default:
        return { toolResponse: { ok: false, error: `Tool tidak dikenal: ${name}` } };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[LiveTool:${name}] Error:`, msg);
    return { toolResponse: { ok: false, error: msg } };
  }
}
