import { resolveEducationalDiagram } from './diagramResolver.js';
import type { DiagramPartAnchor } from './diagramVisionGrounder.js';
import { renderLatexToSvgCard } from './mathRenderer.js';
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
    }
  | {
      kind: 'draw_table';
      id: string;
      title: string;
      headers: string[];
      rows: string[][];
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
      kind: 'clear_board';
      reason?: string;
    };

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
  args: Record<string, unknown>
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
          },
          toolResponse: {
            ok: true,
            id,
            surah: `QS. ${range.surahNameLatin} (${range.surahNumber})`,
            translations: translationsSummary,
            verifiedTajwidGroundTruth: groundTruth,
            instruction:
              'Kartu ayat resmi Kemenag & badge Tajwid terverifikasi sudah tampil di papan. Jelaskan isi/tajwidnya WAJIB 100% mengikuti verifiedTajwidGroundTruth di atas (DILARANG mengarang hukum/huruf di luar daftar itu!). Beri tahu siswa bahwa ia bisa klik tombol Dengar di kartu ayat untuk mendengar murattal Qari.',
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

      case 'clear_board': {
        const reason = typeof args.reason === 'string' ? args.reason.trim() : undefined;
        return {
          boardAction: { kind: 'clear_board', reason },
          toolResponse: { ok: true, message: 'Papan tulis sudah dibersihkan.' },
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
