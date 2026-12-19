import { useCallback, useEffect, useRef, useState } from 'react';
import { setLiveAudioLevelProvider } from '../utils/audioAnalyser';
import { AudioStreamer } from '../utils/audioStreamer';
import {
  patchStudentSession,
  type ChatSessionDetail,
  type ClientModuleContextSummary,
  type LmsLaunchMode,
} from '../utils/sessionApi';
import {
  findMatchingLineIndices,
  isContiguousIndexRange,
} from '../utils/textHighlightMatcher';
import type {
  ActiveHighlightBox,
  BoardChartType,
  CameraFocus,
  CanvasBoardItem,
  ChartCanvasItem,
  ChartDataEntry,
  DalilCanvasItem,
  DalilCardCategory,
  DiagramCanvasItem,
  DiagramPartAnchor,
  HandwritingCanvasItem,
  InkColor,
  MathCardCanvasItem,
  QuranAyahCanvasItem,
  QuranAyahEntry,
  QuranMufrodatItem,
  QuranTajwidHighlight,
  SchemaCanvasItem,
  SchemaDiagramType,
  SocraticCardCanvasItem,
  SocraticPromptType,
  StudentBoardSelection,
  StudentPointAction,
  TableCanvasItem,
  TeachingStyle,
  ThinkingVerdict,
} from '../types/lesson';
import { normalizeBoardNewlines } from '../utils/boardHighlightMatcher';

export type LiveTutorStatus =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'drawing'
  | 'error';

type LiveBoardActionPayload =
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
      ayahs: QuranAyahEntry[];
      highlightNote?: string;
      tajwidHighlights?: QuranTajwidHighlight[];
      mufrodat?: QuranMufrodatItem[];
      autoRecite?: boolean;
    }
  | {
      kind: 'show_dalil_card';
      id: string;
      category: DalilCardCategory;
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
      chartType: BoardChartType;
      unit?: string;
      items: ChartDataEntry[];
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
      promptType: SocraticPromptType;
      hints: string[];
      quickHypotheses: string[];
      revealSummary: string;
    }
  | {
      kind: 'update_socratic_card';
      cardId: string;
      studentAnswer: string;
      verdict: ThinkingVerdict;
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

type ServerWsMessage =
  | { type: 'ready'; model?: string; voiceName?: string }
  | { type: 'audio'; data: string; mimeType?: string }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string; finished?: boolean }
  | { type: 'board_action'; action: LiveBoardActionPayload }
  | { type: 'session_synced'; sessionId: string; title: string }
  | { type: 'interrupted' }
  | { type: 'turn_complete' }
  | { type: 'session_closed'; reason?: string }
  | { type: 'error'; message: string };

const DEFAULT_CAMERA: CameraFocus = { x: 420, y: 260, zoom: 1 };
const LIVE_IDLE_TIMEOUT_MS = 3 * 60 * 1000; // 3 menit tanpa aktivitas -> putus otomatis

function isPrivateDevHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h.endsWith('.local') ||
    /^192\.168\.\d+\.\d+$/.test(h) ||
    /^10\.\d+\.\d+\.\d+$/.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(h)
  );
}

function resolveLiveWsUrl(): string {
  const explicitWs = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';

  if (explicitWs && isPrivateDevHost(host)) {
    let clean = explicitWs.replace(/\/$/, '');
    if (host !== 'localhost' && host !== '127.0.0.1') {
      clean = clean.replace(/^(wss?:\/\/)(localhost|127\.0\.0\.1)(?=[:/]|$)/i, `$1${host}`);
    }
    return clean.endsWith('/ws') ? clean : `${clean}/ws`;
  }
  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }
  return 'ws://localhost:8081/ws';
}

function normalizeAnchorKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findMatchingDiagramAnchor(
  partAnchors: Record<string, DiagramPartAnchor> | undefined,
  label: string | undefined
): DiagramPartAnchor | null {
  if (!partAnchors || !label) return null;
  const key = normalizeAnchorKey(label);
  if (!key) return null;
  if (partAnchors[key]) return partAnchors[key]!;

  const entries = Object.entries(partAnchors);
  for (const [k, anchor] of entries) {
    if (k.includes(key) || key.includes(k)) {
      return anchor;
    }
  }

  const tokens = key.split(' ').filter((t) => t.length >= 3);
  let bestAnchor: DiagramPartAnchor | null = null;
  let bestOverlap = 0;
  for (const [k, anchor] of entries) {
    const kTokens = new Set(k.split(' ').filter((t) => t.length >= 3));
    const overlap = tokens.filter((t) => kTokens.has(t)).length;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestAnchor = anchor;
    }
  }
  return bestOverlap > 0 ? bestAnchor : null;
}

function mapBox2dToCanvasRect(
  diagramItem: DiagramCanvasItem,
  box2d: [number, number, number, number]
): { targetX: number; targetY: number; width: number; height: number } {
  const frameW = diagramItem.width;
  const frameH = diagramItem.height;
  let renderedW = frameW;
  let renderedH = frameH;
  let padLeft = 0;
  let padTop = 0;

  if (typeof document !== 'undefined') {
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(diagramItem.id)
        : diagramItem.id.replace(/["\\]/g, '\\$&');
    const cardEl = document.querySelector<HTMLElement>(`[data-board-item-id="${escaped}"]`);
    const imgEl = cardEl?.querySelector<HTMLImageElement>('img.solvely-diagram-img');
    if (imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      const boxW = imgEl.clientWidth || frameW;
      const boxH = imgEl.clientHeight || frameH;
      const scale = Math.min(boxW / imgEl.naturalWidth, boxH / imgEl.naturalHeight);
      renderedW = imgEl.naturalWidth * scale;
      renderedH = imgEl.naturalHeight * scale;
      padLeft = (boxW - renderedW) / 2;
      padTop = (boxH - renderedH) / 2;
    }
  }

  const [ymin, xmin, ymax, xmax] = box2d;
  const pad = 6;
  const rawX = diagramItem.x + padLeft + (xmin / 1000) * renderedW;
  const rawY = diagramItem.y + padTop + (ymin / 1000) * renderedH;
  const rawW = ((xmax - xmin) / 1000) * renderedW;
  const rawH = ((ymax - ymin) / 1000) * renderedH;

  return {
    targetX: Math.round(rawX - pad),
    targetY: Math.round(rawY - pad),
    width: Math.max(36, Math.round(rawW + pad * 2)),
    height: Math.max(36, Math.round(rawH + pad * 2)),
  };
}

function measureMatchedChildRangeRect(
  itemId: string,
  itemX: number,
  itemY: number,
  attrName: 'data-hw-line-index' | 'data-table-row-index',
  matchedIndices: number[]
): { targetX: number; targetY: number; width: number; height: number } | null {
  if (typeof document === 'undefined' || matchedIndices.length === 0) return null;
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(itemId)
      : itemId.replace(/["\\]/g, '\\$&');
  const cardEl = document.querySelector<HTMLElement>(`[data-board-item-id="${escaped}"]`);
  if (!cardEl) return null;

  const firstIdx = matchedIndices[0]!;
  const lastIdx = matchedIndices[matchedIndices.length - 1]!;
  const firstEl = cardEl.querySelector<HTMLElement>(`[${attrName}="${firstIdx}"]`);
  const lastEl = cardEl.querySelector<HTMLElement>(`[${attrName}="${lastIdx}"]`);
  if (!firstEl || !lastEl) return null;

  const cardRect = cardEl.getBoundingClientRect();
  const firstRect = firstEl.getBoundingClientRect();
  const lastRect = lastEl.getBoundingClientRect();
  if (cardRect.width <= 0 || firstRect.height <= 0) return null;

  const scaleX = cardEl.offsetWidth > 0 ? cardRect.width / cardEl.offsetWidth : 1;
  const scaleY = cardEl.offsetHeight > 0 ? cardRect.height / cardEl.offsetHeight : 1;
  const relTop = (firstRect.top - cardRect.top) / scaleY;
  const relBottom = (lastRect.bottom - cardRect.top) / scaleY;
  const relLeft = (firstRect.left - cardRect.left) / scaleX;
  const relWidth = Math.max(firstEl.offsetWidth, lastEl.offsetWidth, cardEl.offsetWidth);

  const padX = 10;
  const padY = 5;
  return {
    targetX: Math.round(itemX + relLeft - padX),
    targetY: Math.round(itemY + relTop - padY),
    width: Math.max(120, Math.round(relWidth + padX * 2)),
    height: Math.max(32, Math.round(relBottom - relTop + padY * 2)),
  };
}

function stripArabicHarakatSimple(input: string): string {
  return input
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectAyahNumberForHighlight(
  item: QuranAyahCanvasItem,
  matchText?: string,
  label?: string
): number | null {
  if (item.ayahs.length === 0) return null;
  if (item.ayahs.length === 1) return item.ayahs[0]!.number;

  const combined = `${label ?? ''} ${matchText ?? ''}`.trim();
  const lower = combined.toLowerCase();

  // 1. Explicit ayah number mention ("ayat 2", "ayat ke-3", "ayat pertama", etc.)
  const explicitMatch = lower.match(/ayat\s*(?:ke-?)?\s*(\d+)/);
  if (explicitMatch?.[1]) {
    const num = Number(explicitMatch[1]);
    if (item.ayahs.some((a) => a.number === num)) return num;
  }
  const ordinalMap: Array<[RegExp, number]> = [
    [/\bayat\s+(pertama|kesatu|satu)\b/, 1],
    [/\bayat\s+(kedua|dua)\b/, 2],
    [/\bayat\s+(ketiga|tiga)\b/, 3],
    [/\bayat\s+(keempat|empat)\b/, 4],
    [/\bayat\s+(kelima|lima)\b/, 5],
  ];
  for (const [re, ord] of ordinalMap) {
    if (re.test(lower)) {
      const byIdx = item.ayahs[ord - 1]?.number;
      const byNum = item.ayahs.find((a) => a.number === ord)?.number;
      if (byNum !== undefined) return byNum;
      if (byIdx !== undefined) return byIdx;
    }
  }

  const strippedQuery = stripArabicHarakatSimple(matchText || label || '');

  // 2. Match against verified tajwid highlights on this card
  if (item.tajwidHighlights && item.tajwidHighlights.length > 0 && combined) {
    for (const hl of item.tajwidHighlights) {
      const ruleLower = hl.ruleName.toLowerCase();
      const snippetStripped = stripArabicHarakatSimple(hl.arabicSnippet);
      if (
        (strippedQuery && snippetStripped && (snippetStripped.includes(strippedQuery) || strippedQuery.includes(snippetStripped))) ||
        (lower && ruleLower && (lower.includes(ruleLower) || ruleLower.includes(lower)))
      ) {
        if (item.ayahs.some((a) => a.number === hl.ayahNumber)) {
          return hl.ayahNumber;
        }
      }
    }
  }

  // 3. Match Arabic phrase directly inside ayah text
  if (strippedQuery && /[\u0600-\u06FF]/.test(strippedQuery)) {
    for (const ay of item.ayahs) {
      if (stripArabicHarakatSimple(ay.arabic).includes(strippedQuery)) {
        return ay.number;
      }
    }
  }

  // 4. Match Latin/Indonesian translation phrase
  if (lower.length >= 4) {
    for (const ay of item.ayahs) {
      if (ay.translation.toLowerCase().includes(lower)) {
        return ay.number;
      }
    }
  }

  return item.ayahs[0]!.number;
}

function measureQuranAyahRowRect(
  item: QuranAyahCanvasItem,
  matchText?: string,
  label?: string
): { targetX: number; targetY: number; width: number; height: number } | null {
  if (typeof document === 'undefined') return null;
  const ayahNumber = detectAyahNumberForHighlight(item, matchText, label);
  if (ayahNumber === null) return null;

  const escapedId =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(item.id)
      : item.id.replace(/["\\]/g, '\\$&');
  const cardEl = document.querySelector<HTMLElement>(`[data-board-item-id="${escapedId}"]`);
  if (!cardEl) return null;

  const key = `${item.id}:${ayahNumber}`;
  const escapedKey =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(key)
      : key.replace(/["\\]/g, '\\$&');
  const rowEl = cardEl.querySelector<HTMLElement>(`[data-quran-ayah-key="${escapedKey}"]`);
  if (!rowEl) return null;

  const cardRect = cardEl.getBoundingClientRect();
  const rowRect = rowEl.getBoundingClientRect();
  if (cardRect.width <= 0 || rowRect.height <= 0) return null;

  const scaleX = cardEl.offsetWidth > 0 ? cardRect.width / cardEl.offsetWidth : 1;
  const scaleY = cardEl.offsetHeight > 0 ? cardRect.height / cardEl.offsetHeight : 1;
  const relTop = (rowRect.top - cardRect.top) / scaleY;
  const relLeft = (rowRect.left - cardRect.left) / scaleX;
  const relWidth = Math.max(rowEl.offsetWidth, cardEl.offsetWidth - 24);
  const relHeight = rowEl.offsetHeight || rowRect.height / scaleY;

  return {
    targetX: Math.round(item.x + relLeft),
    targetY: Math.round(item.y + relTop),
    width: Math.max(260, Math.round(relWidth)),
    height: Math.max(60, Math.round(relHeight)),
  };
}

function buildCompactResumeSnapshot(
  items: CanvasBoardItem[],
  recentMessages: Array<{ role: 'student' | 'tutor'; content: string }>
): {
  boardItems: Array<Record<string, unknown>>;
  recentMessages: Array<{ role: 'student' | 'tutor'; content: string }>;
} {
  const compactItems = items.slice(-14).map((it) => {
    switch (it.kind) {
      case 'handwriting':
        return { id: it.id, kind: it.kind, text: it.text.slice(0, 140) };
      case 'quran_ayah':
        return {
          id: it.id,
          kind: it.kind,
          surahNumber: it.surahNumber,
          surahNameLatin: it.surahNameLatin,
          startAyah: it.startAyah,
          endAyah: it.endAyah,
        };
      case 'dalil_card':
        return { id: it.id, kind: it.kind, title: it.title, source: it.source };
      case 'schema':
        return { id: it.id, kind: it.kind, title: it.title, schemaType: it.schemaType };
      case 'chart':
        return { id: it.id, kind: it.kind, title: it.title, chartType: it.chartType };
      case 'table':
        return { id: it.id, kind: it.kind, title: it.title };
      case 'math_card':
        return { id: it.id, kind: it.kind, title: it.title, latex: it.latex };
      case 'diagram':
        return { id: it.id, kind: it.kind, caption: it.caption };
      case 'socratic_card':
        return {
          id: it.id,
          kind: it.kind,
          question: it.question.slice(0, 140),
          isResolved: it.isResolved,
          masteryStatus: it.masteryStatus,
        };
      default:
        return { id: (it as { id?: string }).id ?? '', kind: (it as { kind?: string }).kind ?? '' };
    }
  });
  return {
    boardItems: compactItems,
    recentMessages: recentMessages.slice(-14).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 320),
    })),
  };
}

function estimateHandwritingHeight(text: string, fontSize: number): number {
  const rawLines = text.split('\n');
  let visualLines = 0;
  const charsPerLine = Math.max(22, Math.floor(540 / (fontSize * 0.54)));
  for (const line of rawLines) {
    visualLines += Math.max(1, Math.ceil(line.length / charsPerLine));
  }
  return Math.max(44, Math.round(visualLines * fontSize * 1.56) + 26);
}

function estimateItemBox(item: CanvasBoardItem): { x: number; y: number; w: number; h: number } {
  switch (item.kind) {
    case 'handwriting':
      return {
        x: item.x,
        y: item.y,
        w: 540,
        h: estimateHandwritingHeight(item.text, item.fontSize),
      };
    case 'table':
      return {
        x: item.x,
        y: item.y,
        w: 540,
        h: 96 + item.rows.length * 44,
      };
    case 'schema':
      return {
        x: item.x,
        y: item.y,
        w: 560,
        h: 340,
      };
    case 'chart':
      return {
        x: item.x,
        y: item.y,
        w: 540,
        h: 300,
      };
    case 'dalil_card':
      return {
        x: item.x,
        y: item.y,
        w: 520,
        h: item.arabic ? 300 : 230,
      };
    case 'math_card':
      return {
        x: item.x,
        y: item.y,
        w: item.width || 440,
        h: item.height || 150,
      };
    case 'diagram':
      return {
        x: item.x,
        y: item.y,
        w: item.width || 460,
        h: item.height + 54,
      };
    case 'quran_ayah': {
      const tajwidH = item.tajwidHighlights?.length ? 150 : 0;
      const mufrodatH = item.mufrodat?.length ? 90 : 0;
      return {
        x: item.x,
        y: item.y,
        w: 540,
        h: 140 + item.ayahs.length * 145 + tajwidH + mufrodatH,
      };
    }
    case 'socratic_card': {
      const attemptsH = item.attempts.length * 155;
      const hintsH = item.revealedHintsCount * 62;
      const takeawayH = item.takeaway ? 74 : 0;
      return {
        x: item.x,
        y: item.y,
        w: 520,
        h: 250 + attemptsH + hintsH + takeawayH,
      };
    }
    default:
      return { x: item.x, y: item.y, w: 480, h: 180 };
  }
}

/**
 * Measures an item's TRUE rendered unscaled canvas-world height from the DOM (`offsetHeight`),
 * falling back to `estimateItemBox` if the element hasn't mounted yet.
 */
function measureItemActualHeight(item: CanvasBoardItem): number {
  const est = estimateItemBox(item).h;
  if (typeof document === 'undefined') return est;
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(item.id)
      : item.id.replace(/["\\]/g, '\\$&');
  const el = document.querySelector<HTMLElement>(`[data-board-item-id="${escaped}"]`);
  if (el && el.offsetHeight > 20) {
    return el.offsetHeight;
  }
  return est;
}

function getColumnActualBottom(
  items: CanvasBoardItem[],
  column: 'left' | 'right',
  minY: number
): number {
  let maxBottom = minY;
  for (const item of items) {
    const isRight = item.x >= 560;
    if ((column === 'right') !== isRight) continue;
    const bottom = item.y + measureItemActualHeight(item);
    if (bottom > maxBottom) {
      maxBottom = bottom;
    }
  }
  return maxBottom;
}

function styleToHandwritingProps(style: 'title' | 'note' | 'key_point' | 'example' | 'warning'): {
  fontSize: number;
  color: InkColor;
  isBold: boolean;
  underline: boolean;
} {
  switch (style) {
    case 'title':
      return { fontSize: 28, color: '#4f46e5', isBold: true, underline: true };
    case 'key_point':
      return { fontSize: 21, color: '#4f46e5', isBold: true, underline: false };
    case 'example':
      return { fontSize: 20, color: '#059669', isBold: false, underline: false };
    case 'warning':
      return { fontSize: 20, color: '#dc2626', isBold: true, underline: false };
    default:
      return { fontSize: 20, color: '#1e293b', isBold: false, underline: false };
  }
}

export interface ModuleLessonCompletedEvent {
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

export interface UseLiveWhiteboardTutorOptions {
  teachingStyle: TeachingStyle;
  sessionToken: string | null;
  activeSessionId: string | null;
  moduleSlug?: string | null;
  lessonId?: number | string | null;
  launchMode?: LmsLaunchMode;
  onEnsureSession: (initialPrompt?: string) => Promise<string | null>;
  onSessionSynced?: (sessionId: string, title: string) => void;
  onModuleLessonCompleted?: (event: ModuleLessonCompletedEvent) => void;
  onModuleLessonSwitched?: (context: ClientModuleContextSummary) => void;
}

export interface LiveWhiteboardTutorState {
  status: LiveTutorStatus;
  isConnected: boolean;
  isConnecting: boolean;
  isMicActive: boolean;
  isMicMuted: boolean;
  micLevel: number;
  isAiSpeaking: boolean;
  activeModel: string;
  aiSubtitle: string;
  userSubtitle: string;
  recentMessages: Array<{ role: 'student' | 'tutor'; content: string }>;
  items: CanvasBoardItem[];
  activeSocraticCard: SocraticCardCanvasItem | null;
  highlightBox: ActiveHighlightBox | null;
  studentSelection: StudentBoardSelection | null;
  cameraFocus: CameraFocus;
  isFollowingTutor: boolean;
  activeQuranRecitingKey: string | null;
  error: string | null;
  micNotice: string | null;
  startLiveSession: (initialPrompt?: string) => Promise<void>;
  stopLiveSession: () => void;
  restoreSessionSnapshot: (detail: ChatSessionDetail | null) => void;
  sendTextMessage: (text: string) => void;
  selectBoardTarget: (selection: StudentBoardSelection | null) => void;
  askAboutBoardSelection: (selection: StudentBoardSelection, action: StudentPointAction) => void;
  submitSocraticAnswer: (cardId: string, answer: string) => void;
  revealSocraticHint: (cardId: string) => void;
  revealSocraticAndContinue: (cardId: string) => void;
  retrySocraticCard: (cardId: string) => void;
  toggleMicMute: () => void;
  clearBoard: () => void;
  fitAllBoard: () => void;
  followTutor: () => void;
  onManualCameraMove: () => void;
  dismissError: () => void;
  playQuranAyah: (cardId: string, ayahNumber: number) => void;
  playQuranAll: (cardId: string) => void;
  stopQuranAudio: () => void;
  changeQuranQari: (cardId: string, qariId: string) => void;
}

export function useLiveWhiteboardTutor(
  options: UseLiveWhiteboardTutorOptions
): LiveWhiteboardTutorState {
  const {
    teachingStyle,
    sessionToken,
    activeSessionId,
    moduleSlug,
    lessonId,
    launchMode,
    onEnsureSession,
    onSessionSynced,
    onModuleLessonCompleted,
    onModuleLessonSwitched,
  } = options;
  const [status, setStatus] = useState<LiveTutorStatus>('idle');
  const [isMicActive, setIsMicActive] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [activeModel, setActiveModel] = useState('');
  const [aiSubtitle, setAiSubtitle] = useState('');
  const [userSubtitle, setUserSubtitle] = useState('');
  const [recentMessages, setRecentMessages] = useState<
    Array<{ role: 'student' | 'tutor'; content: string }>
  >([]);
  const [items, setItems] = useState<CanvasBoardItem[]>([]);
  const [highlightBox, setHighlightBox] = useState<ActiveHighlightBox | null>(null);
  const [studentSelection, setStudentSelection] = useState<StudentBoardSelection | null>(null);
  const [cameraFocus, setCameraFocus] = useState<CameraFocus>(DEFAULT_CAMERA);
  const [isFollowingTutor, setIsFollowingTutor] = useState(true);
  const [activeQuranRecitingKey, setActiveQuranRecitingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [micNotice, setMicNotice] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const streamerRef = useRef<AudioStreamer | null>(null);
  const itemsRef = useRef<CanvasBoardItem[]>([]);
  const teachingStyleRef = useRef<TeachingStyle>(teachingStyle);
  const lastSentStyleRef = useRef<TeachingStyle>(teachingStyle);
  const sessionTokenRef = useRef<string | null>(sessionToken);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const moduleSlugRef = useRef<string | null>(moduleSlug ?? null);
  const lessonIdRef = useRef<number | string | null>(lessonId ?? null);
  const launchModeRef = useRef<LmsLaunchMode>(launchMode ?? 'free_tutor');
  const onEnsureSessionRef = useRef(onEnsureSession);
  const onSessionSyncedRef = useRef(onSessionSynced);
  const onModuleLessonCompletedRef = useRef(onModuleLessonCompleted);
  const onModuleLessonSwitchedRef = useRef(onModuleLessonSwitched);
  const saveDebounceRef = useRef<number | null>(null);
  const isRestoringSnapshotRef = useRef(false);
  const layoutRef = useRef({ leftY: 64, rightY: 118 });
  const pendingInitialPromptRef = useRef<string | null>(null);
  const isFollowingRef = useRef(true);
  const lastFocusRef = useRef<CameraFocus>(DEFAULT_CAMERA);
  const lastFocusedItemIdRef = useRef<string | null>(null);
  const isAiTurnDoneRef = useRef(true);
  const micMutedRef = useRef(false);
  const aiSubtitleRef = useRef('');
  const userSubtitleRef = useRef('');
  const recentMessagesRef = useRef<Array<{ role: 'student' | 'tutor'; content: string }>>([]);
  const quranAudioRef = useRef<HTMLAudioElement | null>(null);
  const quranQueueRef = useRef<Array<{ cardId: string; ayahNumber: number; url: string }>>([]);
  const autoMutedForQuranRef = useRef(false);
  const pendingAutoReciteRef = useRef<{
    cardId?: string;
    ayahNumber?: number;
    notifyAfter: boolean;
  } | null>(null);
  const activeAutoReciteMetaRef = useRef<{
    cardId: string;
    surahLabel: string;
    notifyAfter: boolean;
  } | null>(null);
  const autoReciteTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const isAiSpeakingRef = useRef(false);
  const isQuranRecitingRef = useRef(false);

  const markLiveActivity = useCallback(() => {
    lastActivityAtRef.current = Date.now();
  }, []);

  const pushLocalMessage = useCallback((role: 'student' | 'tutor', rawContent: string) => {
    const content = rawContent.trim();
    if (!content || /^\[SISTEM_|^\[MURATTAL_|^\[PENGINGAT_/i.test(content)) return;
    const prev = recentMessagesRef.current;
    const last = prev[prev.length - 1];
    if (last && last.role === role && last.content === content) return;
    const next = [...prev, { role, content: content.slice(0, 400) }].slice(-16);
    recentMessagesRef.current = next;
    setRecentMessages(next);
  }, []);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    sessionTokenRef.current = sessionToken;
  }, [sessionToken]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    onEnsureSessionRef.current = onEnsureSession;
  }, [onEnsureSession]);

  useEffect(() => {
    onSessionSyncedRef.current = onSessionSynced;
  }, [onSessionSynced]);

  useEffect(() => {
    moduleSlugRef.current = moduleSlug ?? null;
  }, [moduleSlug]);

  useEffect(() => {
    lessonIdRef.current = lessonId ?? null;
  }, [lessonId]);

  useEffect(() => {
    launchModeRef.current = launchMode ?? 'free_tutor';
  }, [launchMode]);

  useEffect(() => {
    onModuleLessonCompletedRef.current = onModuleLessonCompleted;
  }, [onModuleLessonCompleted]);

  useEffect(() => {
    onModuleLessonSwitchedRef.current = onModuleLessonSwitched;
  }, [onModuleLessonSwitched]);

  // Auto-save board state snapshot (debounced 800ms) whenever board items change on an active session
  useEffect(() => {
    if (isRestoringSnapshotRef.current) {
      isRestoringSnapshotRef.current = false;
      return;
    }
    const token = sessionTokenRef.current;
    const sid = activeSessionIdRef.current;
    if (!token || !sid) return;

    if (saveDebounceRef.current) {
      window.clearTimeout(saveDebounceRef.current);
    }
    saveDebounceRef.current = window.setTimeout(() => {
      void patchStudentSession(token, sid, {
        boardItems: itemsRef.current,
        teachingStyle: teachingStyleRef.current,
        layoutState: {
          leftY: layoutRef.current.leftY,
          rightY: layoutRef.current.rightY,
          lastFocusedItemId: lastFocusedItemIdRef.current,
        },
      }).catch((err) => {
        console.warn('[SessionSync] Failed to persist board snapshot:', err);
      });
    }, 800);

    return () => {
      if (saveDebounceRef.current) {
        window.clearTimeout(saveDebounceRef.current);
      }
    };
  }, [items]);

  useEffect(() => {
    isAiSpeakingRef.current = isAiSpeaking;
    if (isAiSpeaking) {
      lastActivityAtRef.current = Date.now();
    }
  }, [isAiSpeaking]);

  useEffect(() => {
    isQuranRecitingRef.current = Boolean(activeQuranRecitingKey);
    if (activeQuranRecitingKey) {
      lastActivityAtRef.current = Date.now();
    }
  }, [activeQuranRecitingKey]);

  // Seamlessly adapt Kak Arin Live if student toggles Socratic <-> Langsung mid-session!
  useEffect(() => {
    teachingStyleRef.current = teachingStyle;
    const socket = wsRef.current;
    if (
      socket &&
      socket.readyState === WebSocket.OPEN &&
      lastSentStyleRef.current !== teachingStyle
    ) {
      lastSentStyleRef.current = teachingStyle;
      const directive =
        teachingStyle === 'direct'
          ? '[SISTEM_GAYA_MENGAJAR] Siswa baru saja mengganti gaya belajar ke MODE LANGSUNG. Jelaskan materi secara runtut dan jelas tanpa memunculkan Kartu Uji Logika otomatis kecuali siswa meminta latihan.'
          : '[SISTEM_GAYA_MENGAJAR] Siswa baru saja mengganti gaya belajar ke MODE GUIDED SOCRATIC. Setelah menjelaskan pondasi dasar, munculkan Kartu Uji Logika via show_socratic_card dan bimbing siswa bertahap.';
      socket.send(JSON.stringify({ type: 'text', text: directive }));
    }
  }, [teachingStyle]);

  useEffect(() => {
    isFollowingRef.current = isFollowingTutor;
  }, [isFollowingTutor]);

  const updateCameraIfFollowing = useCallback((focus: CameraFocus) => {
    lastFocusRef.current = focus;
    if (isFollowingRef.current) {
      setCameraFocus({ ...focus });
    }
  }, []);

  const computeItemFocusPoint = useCallback((item: CanvasBoardItem, preferLower = false): CameraFocus => {
    const est = estimateItemBox(item);
    let actualW = est.w;
    let actualH = est.h;
    if (typeof document !== 'undefined') {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(item.id)
          : item.id.replace(/["\\]/g, '\\$&');
      const el = document.querySelector<HTMLElement>(`[data-board-item-id="${escaped}"]`);
      if (el) {
        if (el.offsetWidth > 40) actualW = el.offsetWidth;
        if (el.offsetHeight > 20) actualH = el.offsetHeight;
      }
    }
    const centerX = item.x + actualW / 2;
    // For tall growing cards (e.g. multi-turn Socratic card), anchor slightly toward the newest bottom part
    const centerY =
      preferLower && actualH > 260
        ? item.y + actualH - Math.min(actualH * 0.42, 175)
        : item.y + Math.min(actualH / 2, 185);
    const zoom = item.kind === 'handwriting' ? 1 : 0.97;
    return { x: centerX, y: centerY, zoom };
  }, []);

  /**
   * Anti-overlap DOM reflow pass:
   * After React commits newly added/expanded items (like a growing Socratic card),
   * measures actual `offsetHeight` of every board card in each column, pushes any
   * overlapping lower items cleanly down with a generous 28px vertical gap, AND
   * re-centers the Follow Tutor camera onto the true rendered rect of the active item!
   */
  const scheduleColumnReflow = useCallback(
    (focusItemId?: string, preferLower = false) => {
      if (focusItemId) {
        lastFocusedItemIdRef.current = focusItemId;
      }
      if (typeof window === 'undefined') return;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const current = itemsRef.current;
          if (current.length === 0) return;

          const GAP = 28;
          const yOverrides = new Map<string, number>();

          for (const col of ['left', 'right'] as const) {
            const colItems = current
              .filter((it) => (col === 'right' ? it.x >= 560 : it.x < 560))
              .sort((a, b) => a.y - b.y);

            let cursorBottom = col === 'left' ? 52 : 110;
            for (let idx = 0; idx < colItems.length; idx += 1) {
              const it = colItems[idx]!;
              const desiredY = idx === 0 ? it.y : Math.max(it.y, cursorBottom + GAP);
              if (desiredY > it.y + 1) {
                yOverrides.set(it.id, desiredY);
              }
              const actualH = measureItemActualHeight(it);
              cursorBottom = desiredY + actualH;
            }

            if (col === 'left') {
              layoutRef.current.leftY = Math.max(layoutRef.current.leftY, cursorBottom + GAP);
            } else {
              layoutRef.current.rightY = Math.max(layoutRef.current.rightY, cursorBottom + GAP);
            }
          }

          let finalItems = current;
          if (yOverrides.size > 0) {
            finalItems = current.map((it) => {
              const nextY = yOverrides.get(it.id);
              return nextY !== undefined ? { ...it, y: nextY } : it;
            });
            itemsRef.current = finalItems;
            setItems(finalItems);
          }

          const targetId = focusItemId || lastFocusedItemIdRef.current;
          if (targetId) {
            const focusedItem = finalItems.find((it) => it.id === targetId);
            if (focusedItem) {
              updateCameraIfFollowing(computeItemFocusPoint(focusedItem, preferLower));
            }
          }
        });
      });
    },
    [computeItemFocusPoint, updateCameraIfFollowing]
  );

  const stopQuranAudio = useCallback(() => {
    quranQueueRef.current = [];
    activeAutoReciteMetaRef.current = null;
    pendingAutoReciteRef.current = null;
    if (autoReciteTimerRef.current) {
      window.clearTimeout(autoReciteTimerRef.current);
      autoReciteTimerRef.current = null;
    }
    if (quranAudioRef.current) {
      quranAudioRef.current.onended = null;
      quranAudioRef.current.onerror = null;
      quranAudioRef.current.pause();
      quranAudioRef.current.src = '';
      quranAudioRef.current = null;
    }
    setActiveQuranRecitingKey(null);
    if (autoMutedForQuranRef.current) {
      autoMutedForQuranRef.current = false;
      if (!micMutedRef.current) {
        streamerRef.current?.setMuted(false);
      }
    }
  }, []);

  const playNextQuranInQueue = useCallback(() => {
    const next = quranQueueRef.current.shift();
    if (!next) {
      const completedMeta = activeAutoReciteMetaRef.current;
      stopQuranAudio();
      if (completedMeta?.notifyAfter) {
        const socket = wsRef.current;
        if (socket && socket.readyState === WebSocket.OPEN) {
          markLiveActivity();
          isAiTurnDoneRef.current = true;
          socket.send(
            JSON.stringify({
              type: 'text',
              text: `[MURATTAL_SELESAI] Lantunan audio Qari untuk ${completedMeta.surahLabel} (id="${completedMeta.cardId}") baru saja selesai didengarkan siswa. Sekarang lanjutkan penjelasan makna, mufrodat, atau tajwidnya secara hangat!`,
            })
          );
        }
      }
      return;
    }

    if (quranAudioRef.current) {
      quranAudioRef.current.onended = null;
      quranAudioRef.current.onerror = null;
      quranAudioRef.current.pause();
    }

    // Temporarily pause Live mic & AI speech so Qari murattal doesn't collide with Kak Arin
    streamerRef.current?.stopPlayback();
    if (streamerRef.current && !micMutedRef.current) {
      streamerRef.current.setMuted(true);
      autoMutedForQuranRef.current = true;
    }

    const audio = new Audio(next.url);
    quranAudioRef.current = audio;
    setActiveQuranRecitingKey(`${next.cardId}:${next.ayahNumber}`);

    // Gently focus the Quran card while reciting if Follow Tutor is on
    const recitingCard = itemsRef.current.find((i) => i.id === next.cardId);
    if (recitingCard && isFollowingRef.current) {
      updateCameraIfFollowing(computeItemFocusPoint(recitingCard, false));
    }

    audio.onended = () => {
      playNextQuranInQueue();
    };
    audio.onerror = () => {
      playNextQuranInQueue();
    };
    void audio.play().catch(() => {
      playNextQuranInQueue();
    });
  }, [computeItemFocusPoint, markLiveActivity, stopQuranAudio, updateCameraIfFollowing]);

  const startQuranPlayback = useCallback(
    (cardId: string | undefined, ayahNumber: number | undefined, notifyAfter: boolean) => {
      const card =
        (cardId
          ? itemsRef.current.find(
              (it): it is QuranAyahCanvasItem => it.kind === 'quran_ayah' && it.id === cardId
            )
          : undefined) ??
        [...itemsRef.current]
          .reverse()
          .find((it): it is QuranAyahCanvasItem => it.kind === 'quran_ayah' && it.status === 'ready');
      if (!card) return;

      const entries =
        ayahNumber !== undefined
          ? card.ayahs.filter((a) => a.number === ayahNumber)
          : card.ayahs;
      const queue = entries
        .map((a) => ({
          cardId: card.id,
          ayahNumber: a.number,
          url: a.audioByQari[card.qariId] || a.audioUrl,
        }))
        .filter((e) => Boolean(e.url));
      if (queue.length === 0) return;

      const surahLabel = `QS. ${card.surahNameLatin || card.surahNumber} ayat ${
        ayahNumber ?? `${card.startAyah}${card.endAyah > card.startAyah ? `–${card.endAyah}` : ''}`
      }`;
      activeAutoReciteMetaRef.current = { cardId: card.id, surahLabel, notifyAfter };
      quranQueueRef.current = queue;
      playNextQuranInQueue();
    },
    [playNextQuranInQueue]
  );

  const playQuranAyah = useCallback(
    (cardId: string, ayahNumber: number) => {
      startQuranPlayback(cardId, ayahNumber, false);
    },
    [startQuranPlayback]
  );

  const playQuranAll = useCallback(
    (cardId: string) => {
      startQuranPlayback(cardId, undefined, false);
    },
    [startQuranPlayback]
  );

  const triggerPendingAutoReciteIfReady = useCallback(() => {
    const pending = pendingAutoReciteRef.current;
    if (!pending) return;
    if (!isAiTurnDoneRef.current || isAiSpeakingRef.current) return;

    pendingAutoReciteRef.current = null;
    if (autoReciteTimerRef.current) {
      window.clearTimeout(autoReciteTimerRef.current);
      autoReciteTimerRef.current = null;
    }
    startQuranPlayback(pending.cardId, pending.ayahNumber, pending.notifyAfter);
  }, [startQuranPlayback]);

  const changeQuranQari = useCallback((cardId: string, qariId: string) => {
    setItems((prev) =>
      prev.map((it) =>
        it.kind === 'quran_ayah' && it.id === cardId ? { ...it, qariId } : it
      )
    );
  }, []);

  const applyBoardAction = useCallback(
    (action: LiveBoardActionPayload) => {
      if (action.kind === 'module_lesson_completed') {
        onModuleLessonCompletedRef.current?.({
          moduleId: action.moduleId,
          moduleSlug: action.moduleSlug,
          lessonId: action.lessonId,
          lessonTitle: action.lessonTitle,
          masterySummary: action.masterySummary,
          progressPercent: action.progressPercent,
          completedLessonIds: action.completedLessonIds,
          nextLessonId: action.nextLessonId,
          nextLessonTitle: action.nextLessonTitle,
        });
        return;
      }

      if (action.kind === 'module_lesson_switched') {
        onModuleLessonSwitchedRef.current?.(action.moduleContext);
        return;
      }

      if (action.kind === 'student_struggle_logged') {
        return;
      }

      // Auto-enable Follow Tutor whenever Kak Arin writes or updates content on the board
      if (!isFollowingRef.current) {
        isFollowingRef.current = true;
        setIsFollowingTutor(true);
      }

      if (action.kind === 'control_camera') {
        if (action.mode === 'fit_all') {
          const all = itemsRef.current;
          if (all.length === 0) {
            updateCameraIfFollowing(DEFAULT_CAMERA);
            return;
          }
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const it of all) {
            const box = estimateItemBox(it);
            const h = measureItemActualHeight(it);
            minX = Math.min(minX, box.x);
            minY = Math.min(minY, box.y);
            maxX = Math.max(maxX, box.x + box.w);
            maxY = Math.max(maxY, box.y + h);
          }
          const spanW = Math.max(480, maxX - minX + 80);
          const spanH = Math.max(360, maxY - minY + 120);
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
          const vh = typeof window !== 'undefined' ? Math.max(420, window.innerHeight - 240) : 640;
          const fitZoom = Math.max(0.45, Math.min(0.92, Math.min(vw / spanW, vh / spanH)));
          updateCameraIfFollowing({
            x: (minX + maxX) / 2,
            y: (minY + maxY) / 2,
            zoom: fitZoom,
          });
          return;
        }

        const target =
          (action.targetId
            ? itemsRef.current.find((it) => it.id === action.targetId)
            : undefined) ?? itemsRef.current[itemsRef.current.length - 1];
        if (target) {
          const focus = computeItemFocusPoint(target, false);
          updateCameraIfFollowing({
            ...focus,
            zoom: action.zoom ?? focus.zoom,
          });
        }
        return;
      }

      if (action.kind === 'clear_board') {
        stopQuranAudio();
        setItems([]);
        itemsRef.current = [];
        setHighlightBox(null);
        setStudentSelection(null);
        layoutRef.current = { leftY: 64, rightY: 118 };
        updateCameraIfFollowing(DEFAULT_CAMERA);
        return;
      }

      if (action.kind === 'write_board_note') {
        const props = styleToHandwritingProps(action.style);
        const isFirstOrTitle = action.style === 'title';
        const actualBottom = getColumnActualBottom(itemsRef.current, 'left', 52);
        const baseLeftY = Math.max(layoutRef.current.leftY, itemsRef.current.length === 0 ? 52 : actualBottom + 28);
        const y = isFirstOrTitle
          ? Math.max(baseLeftY, itemsRef.current.length === 0 ? 52 : baseLeftY + 10)
          : baseLeftY;
        const x = 60;
        const estH = estimateHandwritingHeight(action.text, props.fontSize);

        const newItem: HandwritingCanvasItem = {
          kind: 'handwriting',
          id: action.id,
          text: action.text,
          x,
          y,
          fontSize: props.fontSize,
          color: props.color,
          isBold: props.isBold,
          underline: props.underline,
          durationMs: 650,
          syncState: 'done',
          syncNonce: Date.now(),
          isActiveStep: false,
          instantComplete: true,
        };

        layoutRef.current.leftY = y + estH + 24;
        if (isFirstOrTitle && itemsRef.current.length === 0) {
          layoutRef.current.rightY = Math.max(layoutRef.current.rightY, y + estH + 20);
        }

        const nextItems = [...itemsRef.current, newItem];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newItem.id);
        updateCameraIfFollowing({
          x: x + 270,
          y: y + Math.min(estH / 2, 160),
          zoom: 1,
        });
        return;
      }

      if (action.kind === 'show_dalil_card') {
        const x = 60;
        const actualBottom = getColumnActualBottom(itemsRef.current, 'left', 52);
        const y = Math.max(layoutRef.current.leftY, itemsRef.current.length === 0 ? 64 : actualBottom + 28);
        const estH = action.arabic ? 300 : 230;
        const newItem: DalilCanvasItem = {
          kind: 'dalil_card',
          id: action.id,
          category: action.category,
          title: action.title,
          source: action.source,
          arabic: action.arabic,
          latin: action.latin,
          translation: action.translation,
          note: action.note,
          x,
          y,
        };
        layoutRef.current.leftY = y + estH + 28;
        const nextItems = [...itemsRef.current, newItem];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newItem.id);
        updateCameraIfFollowing({
          x: x + 260,
          y: y + estH / 2,
          zoom: 0.98,
        });
        return;
      }

      if (action.kind === 'draw_schema') {
        const x = 60;
        const actualBottom = getColumnActualBottom(itemsRef.current, 'left', 52);
        const y = Math.max(layoutRef.current.leftY, itemsRef.current.length === 0 ? 64 : actualBottom + 28);
        const estH = 340;
        const newItem: SchemaCanvasItem = {
          kind: 'schema',
          id: action.id,
          title: action.title,
          schemaType: action.schemaType,
          mermaidCode: action.mermaidCode,
          caption: action.caption,
          x,
          y,
        };
        layoutRef.current.leftY = y + estH + 28;
        const nextItems = [...itemsRef.current, newItem];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newItem.id);
        updateCameraIfFollowing({
          x: x + 280,
          y: y + estH / 2,
          zoom: 0.96,
        });
        return;
      }

      if (action.kind === 'draw_chart') {
        const x = 60;
        const actualBottom = getColumnActualBottom(itemsRef.current, 'left', 52);
        const y = Math.max(layoutRef.current.leftY, itemsRef.current.length === 0 ? 64 : actualBottom + 28);
        const estH = 300;
        const newItem: ChartCanvasItem = {
          kind: 'chart',
          id: action.id,
          title: action.title,
          chartType: action.chartType,
          unit: action.unit,
          items: action.items,
          caption: action.caption,
          x,
          y,
        };
        layoutRef.current.leftY = y + estH + 28;
        const nextItems = [...itemsRef.current, newItem];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newItem.id);
        updateCameraIfFollowing({
          x: x + 270,
          y: y + estH / 2,
          zoom: 0.96,
        });
        return;
      }

      if (action.kind === 'draw_table') {
        const x = 60;
        const actualBottom = getColumnActualBottom(itemsRef.current, 'left', 52);
        const y = Math.max(layoutRef.current.leftY, itemsRef.current.length === 0 ? 64 : actualBottom + 28);
        const estH = 100 + action.rows.length * 46;
        const newItem: TableCanvasItem = {
          kind: 'table',
          id: action.id,
          title: action.title,
          headers: action.headers,
          rows: action.rows,
          x,
          y,
        };
        layoutRef.current.leftY = y + estH + 28;
        const nextItems = [...itemsRef.current, newItem];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newItem.id);
        updateCameraIfFollowing({
          x: x + 270,
          y: y + Math.min(estH / 2, 190),
          zoom: 0.96,
        });
        return;
      }

      if (action.kind === 'render_math') {
        const x = 60;
        const actualBottom = getColumnActualBottom(itemsRef.current, 'left', 52);
        const y = Math.max(layoutRef.current.leftY, itemsRef.current.length === 0 ? 64 : actualBottom + 28);
        const w = Math.max(280, Math.min(540, action.width || 440));
        const h = Math.max(110, action.height || 150);
        const newItem: MathCardCanvasItem = {
          kind: 'math_card',
          id: action.id,
          title: action.title,
          latex: action.latex,
          caption: action.caption,
          x,
          y,
          width: w,
          height: h,
          status: 'ready',
          imageUrl: action.dataUrl,
        };
        layoutRef.current.leftY = y + h + 28;
        const nextItems = [...itemsRef.current, newItem];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newItem.id);
        updateCameraIfFollowing({
          x: x + w / 2,
          y: y + h / 2,
          zoom: 1.02,
        });
        return;
      }

      if (action.kind === 'show_quran_ayah') {
        const x = 60;
        const actualLeftBottom = getColumnActualBottom(itemsRef.current, 'left', 52);
        const y = Math.max(
          layoutRef.current.leftY,
          itemsRef.current.length === 0 ? 64 : actualLeftBottom + 28
        );

        const newItem: QuranAyahCanvasItem = {
          kind: 'quran_ayah',
          id: action.id,
          surahNumber: action.surahNumber,
          startAyah: action.startAyah,
          endAyah: action.endAyah,
          surahNameArabic: action.surahNameArabic,
          surahNameLatin: action.surahNameLatin,
          surahMeaning: action.surahMeaning,
          qariId: action.qariId || '05',
          qariName: action.qariName,
          highlightNote: action.highlightNote,
          tajwidHighlights: action.tajwidHighlights,
          mufrodat: action.mufrodat,
          ayahs: action.ayahs,
          status: 'ready',
          x,
          y,
        };

        const estH = estimateItemBox(newItem).h;
        layoutRef.current.leftY = y + estH + 32;

        const nextItems = [...itemsRef.current, newItem];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newItem.id);
        updateCameraIfFollowing({
          x: x + 270,
          y: y + Math.min(200, estH / 2),
          zoom: 0.96,
        });
        if (action.autoRecite !== false) {
          pendingAutoReciteRef.current = {
            cardId: newItem.id,
            notifyAfter: true,
          };
        }
        return;
      }

      if (action.kind === 'play_quran_audio') {
        pendingAutoReciteRef.current = {
          cardId: action.cardId,
          ayahNumber: action.ayahNumber,
          notifyAfter: true,
        };
        return;
      }

      if (action.kind === 'show_diagram') {
        const hasLeft = itemsRef.current.some((i) => i.x < 560);
        const x = hasLeft ? 650 : 120;
        const actualRightBottom = getColumnActualBottom(itemsRef.current, 'right', 118);
        const actualLeftBottom = getColumnActualBottom(itemsRef.current, 'left', 64);
        const y = hasLeft
          ? Math.max(layoutRef.current.rightY, actualRightBottom === 118 ? 118 : actualRightBottom + 28)
          : Math.max(layoutRef.current.leftY, actualLeftBottom === 64 ? 64 : actualLeftBottom + 28);
        const w = Math.max(300, Math.min(520, action.width || 460));
        const h = Math.max(210, Math.min(390, action.height || 300));

        const newItem: DiagramCanvasItem = {
          kind: 'diagram',
          id: action.id,
          prompt: action.prompt,
          caption: action.caption,
          x,
          y,
          width: w,
          height: h,
          status: 'ready',
          imageUrl: action.dataUrl,
          sourceLabel: action.sourceLabel,
          partAnchors: action.partAnchors,
        };

        if (hasLeft) {
          layoutRef.current.rightY = y + h + 86;
        } else {
          layoutRef.current.leftY = y + h + 86;
        }

        const nextItems = [...itemsRef.current, newItem];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newItem.id);
        updateCameraIfFollowing({
          x: x + w / 2,
          y: y + h / 2,
          zoom: 0.98,
        });
        return;
      }

      if (action.kind === 'show_socratic_card') {
        const x = 60;
        const actualBottom = getColumnActualBottom(itemsRef.current, 'left', 52);
        const y = Math.max(layoutRef.current.leftY, itemsRef.current.length === 0 ? 72 : actualBottom + 32);
        const newCard: SocraticCardCanvasItem = {
          kind: 'socratic_card',
          id: action.id,
          promptType: action.promptType,
          question: action.question,
          targetConcept: action.targetConcept,
          hints: action.hints,
          quickHypotheses: action.quickHypotheses,
          revealSummary: action.revealSummary,
          x,
          y,
          revealedHintsCount: 0,
          attempts: [],
          maxAttempts: 3,
          isEvaluating: false,
          isResolved: false,
        };
        layoutRef.current.leftY = y + 360;

        // Auto-close any older open socratic card so only 1 card is active at a time
        const nextItems: CanvasBoardItem[] = [
          ...itemsRef.current.map((it) =>
            it.kind === 'socratic_card' && !it.isResolved
              ? { ...it, isResolved: true, isEvaluating: false }
              : it
          ),
          newCard,
        ];
        itemsRef.current = nextItems;
        setItems(nextItems);
        setHighlightBox(null);
        scheduleColumnReflow(newCard.id, false);
        updateCameraIfFollowing({
          x: x + 260,
          y: y + 150,
          zoom: 0.98,
        });
        return;
      }

      if (action.kind === 'update_socratic_card') {
        const allItems = itemsRef.current;
        const targetCard =
          allItems.find(
            (i): i is SocraticCardCanvasItem =>
              i.kind === 'socratic_card' && i.id === action.cardId
          ) ||
          [...allItems]
            .reverse()
            .find((i): i is SocraticCardCanvasItem => i.kind === 'socratic_card' && !i.isResolved) ||
          [...allItems]
            .reverse()
            .find((i): i is SocraticCardCanvasItem => i.kind === 'socratic_card');
        if (!targetCard) return;

        const resolvedMastery: 'mastered' | 'needs_review' | undefined =
          action.status === 'mastered'
            ? 'mastered'
            : action.status === 'needs_review'
              ? 'needs_review'
              : undefined;
        const isDone = resolvedMastery !== undefined;
        const nextItems: CanvasBoardItem[] = allItems.map((it) => {
          if (it.kind !== 'socratic_card' || it.id !== targetCard.id) return it;
          return {
            ...it,
            isEvaluating: false,
            isResolved: isDone,
            masteryStatus: resolvedMastery,
            takeaway: isDone ? action.takeaway || it.revealSummary : it.takeaway,
            attempts: [
              ...it.attempts,
              {
                studentAnswer: action.studentAnswer,
                verdict: action.verdict,
                feedback: action.feedback,
                probingQuestion: action.probingQuestion,
              },
            ],
          };
        });
        itemsRef.current = nextItems;
        setItems(nextItems);
        scheduleColumnReflow(targetCard.id, true);
        const updatedItem = nextItems.find((i) => i.id === targetCard.id) ?? targetCard;
        const updatedBox = estimateItemBox(updatedItem);
        layoutRef.current.leftY = Math.max(layoutRef.current.leftY, updatedBox.y + updatedBox.h + 36);
        updateCameraIfFollowing({
          x: updatedBox.x + updatedBox.w / 2,
          y: updatedBox.y + Math.min(updatedBox.h * 0.68, 300),
          zoom: 0.98,
        });
        return;
      }

      if (action.kind === 'highlight_board_item') {
        const allItems = itemsRef.current;
        if (allItems.length === 0) return;
        const queryHint = `${action.label ?? ''} ${action.matchText ?? ''}`;
        const looksLikeQuranOrTajwid =
          /[\u0600-\u06FF]/.test(queryHint) ||
          /\b(tajwid|mad\b|idgham|ikhfa|izhar|iqlab|qalqalah|ghunnah|ayat|surah|qs\.)/i.test(
            queryHint
          );
        const target =
          allItems.find((i) => i.id === action.targetId) ||
          (looksLikeQuranOrTajwid
            ? [...allItems].reverse().find((i) => i.kind === 'quran_ayah')
            : undefined) ||
          [...allItems]
            .reverse()
            .find(
              (i) =>
                i.kind === 'quran_ayah' ||
                i.kind === 'diagram' ||
                i.kind === 'handwriting' ||
                i.kind === 'table' ||
                i.kind === 'schema' ||
                i.kind === 'chart' ||
                i.kind === 'dalil_card'
            ) ||
          allItems[allItems.length - 1];
        if (!target) return;

        let nextHighlight: ActiveHighlightBox | null = null;
        let preferredZoom = 1.02;

        if (target.kind === 'quran_ayah') {
          const ayahRect = measureQuranAyahRowRect(target, action.matchText, action.label);
          const fallbackBox = estimateItemBox(target);
          nextHighlight = {
            id: `live-hl-${Date.now()}`,
            targetX: ayahRect?.targetX ?? fallbackBox.x,
            targetY: ayahRect?.targetY ?? fallbackBox.y,
            width: ayahRect?.width ?? fallbackBox.w,
            height: ayahRect?.height ?? Math.min(fallbackBox.h, 240),
            label: action.label,
            matchText: action.matchText,
            targetItemId: target.id,
          };
          preferredZoom = ayahRect ? 1.04 : 0.98;
        } else if (target.kind === 'diagram') {
          const anchor = findMatchingDiagramAnchor(
            target.partAnchors,
            action.matchText || action.label
          );
          if (anchor) {
            const rect = mapBox2dToCanvasRect(target, anchor.box2d);
            nextHighlight = {
              id: `live-hl-${Date.now()}`,
              ...rect,
              label: action.label || anchor.label,
              targetItemId: target.id,
            };
          }
        } else if (target.kind === 'handwriting') {
          const lines = normalizeBoardNewlines(target.text).split('\n');
          const matched = findMatchingLineIndices(
            lines,
            action.matchText,
            action.label,
            aiSubtitleRef.current
          );
          if (matched.length > 0) {
            const contiguous = isContiguousIndexRange(matched);
            const measured = measureMatchedChildRangeRect(
              target.id,
              target.x,
              target.y,
              'data-hw-line-index',
              matched
            );
            const fallbackBox = estimateItemBox(target);
            nextHighlight = {
              id: `live-hl-${Date.now()}`,
              targetX: measured?.targetX ?? fallbackBox.x - 10,
              targetY: measured?.targetY ?? fallbackBox.y - 6,
              width: measured?.width ?? fallbackBox.w + 20,
              height: measured?.height ?? fallbackBox.h + 12,
              label: action.label,
              matchText: action.matchText,
              targetItemId: target.id,
              matchedIndices: matched,
              isNonContiguous: !contiguous,
            };
          }
        } else if (target.kind === 'table') {
          const rowTexts = target.rows.map((r) => r.join(' '));
          const matched = findMatchingLineIndices(
            rowTexts,
            action.matchText,
            action.label,
            aiSubtitleRef.current
          );
          if (matched.length > 0) {
            const contiguous = isContiguousIndexRange(matched);
            const measured = measureMatchedChildRangeRect(
              target.id,
              target.x,
              target.y,
              'data-table-row-index',
              matched
            );
            const fallbackBox = estimateItemBox(target);
            nextHighlight = {
              id: `live-hl-${Date.now()}`,
              targetX: measured?.targetX ?? fallbackBox.x - 10,
              targetY: measured?.targetY ?? fallbackBox.y - 6,
              width: measured?.width ?? fallbackBox.w + 20,
              height: measured?.height ?? fallbackBox.h + 12,
              label: action.label,
              matchText: action.matchText,
              targetItemId: target.id,
              matchedIndices: matched,
              isNonContiguous: !contiguous,
            };
          }
        }

        if (!nextHighlight) {
          const box = estimateItemBox(target);
          nextHighlight = {
            id: `live-hl-${Date.now()}`,
            targetX: box.x - 10,
            targetY: box.y - 8,
            width: box.w + 20,
            height: box.h + 16,
            label: action.label,
            matchText: action.matchText,
            targetItemId: target.id,
          };
        }

        lastFocusedItemIdRef.current = target.id;
        setHighlightBox(nextHighlight);
        updateCameraIfFollowing({
          x: nextHighlight.targetX + nextHighlight.width / 2,
          y: nextHighlight.targetY + nextHighlight.height / 2,
          zoom: preferredZoom,
        });

        if (highlightTimerRef.current) {
          window.clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = window.setTimeout(() => {
          setHighlightBox((cur) => (cur?.id === nextHighlight?.id ? null : cur));
        }, 12000);
      }
    },
    [scheduleColumnReflow, stopQuranAudio, updateCameraIfFollowing]
  );

  const cleanupSessionResources = useCallback(() => {
    stopQuranAudio();
    setLiveAudioLevelProvider(null);
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onopen = null;
      wsRef.current.onmessage = null;
      wsRef.current.onerror = null;
      wsRef.current.onclose = null;
      if (wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'end_session' }));
        } catch {
          // ignore
        }
      }
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (streamerRef.current) {
      streamerRef.current.dispose();
      streamerRef.current = null;
    }
    setIsMicActive(false);
    setIsAiSpeaking(false);
    setMicLevel(0);
  }, [stopQuranAudio]);

  const stopLiveSession = useCallback(() => {
    cleanupSessionResources();
    setStatus('idle');
    setUserSubtitle('');
    setMicNotice(null);
  }, [cleanupSessionResources]);

  const restoreSessionSnapshot = useCallback(
    (detail: ChatSessionDetail | null) => {
      cleanupSessionResources();
      setStatus('idle');
      setError(null);
      setMicNotice(null);
      setUserSubtitle('');
      userSubtitleRef.current = '';
      setAiSubtitle('');
      aiSubtitleRef.current = '';
      setHighlightBox(null);
      setStudentSelection(null);

      if (!detail) {
        isRestoringSnapshotRef.current = true;
        itemsRef.current = [];
        setItems([]);
        recentMessagesRef.current = [];
        setRecentMessages([]);
        layoutRef.current = { leftY: 64, rightY: 118 };
        lastFocusedItemIdRef.current = null;
        setIsFollowingTutor(true);
        setCameraFocus({ ...DEFAULT_CAMERA });
        return;
      }

      isRestoringSnapshotRef.current = true;
      const restoredItems = Array.isArray(detail.boardItems) ? detail.boardItems : [];
      itemsRef.current = restoredItems;
      setItems(restoredItems);
      const restoredMsgs = Array.isArray(detail.messages)
        ? detail.messages
            .filter((m) => m.kind !== 'board_action' && m.content.trim().length > 0)
            .slice(-16)
            .map((m) => ({
              role: m.role === 'student' ? ('student' as const) : ('tutor' as const),
              content: m.content.trim().slice(0, 400),
            }))
        : [];
      recentMessagesRef.current = restoredMsgs;
      setRecentMessages(restoredMsgs);
      layoutRef.current = {
        leftY: detail.layoutState?.leftY ?? 64,
        rightY: detail.layoutState?.rightY ?? 118,
      };
      const focusId =
        detail.layoutState?.lastFocusedItemId ??
        restoredItems[restoredItems.length - 1]?.id ??
        null;
      lastFocusedItemIdRef.current = focusId;
      setIsFollowingTutor(true);
      if (focusId) {
        scheduleColumnReflow(focusId, false);
      } else {
        setCameraFocus({ ...DEFAULT_CAMERA });
      }
    },
    [cleanupSessionResources, scheduleColumnReflow]
  );

  const startLiveSession = useCallback(
    async (initialPrompt?: string) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        if (initialPrompt && initialPrompt.trim()) {
          wsRef.current.send(JSON.stringify({ type: 'text', text: initialPrompt.trim() }));
          setUserSubtitle(initialPrompt.trim());
        }
        return;
      }

      cleanupSessionResources();
      setError(null);
      setMicNotice(null);
      setStatus('connecting');
      setAiSubtitle('');
      aiSubtitleRef.current = '';
      setUserSubtitle(initialPrompt?.trim() || '');
      pendingInitialPromptRef.current = initialPrompt?.trim() || null;

      // Ensure a persistent student chat session exists in SQLite before opening WebSocket
      let resolvedSessionId = activeSessionIdRef.current;
      if (!resolvedSessionId && sessionTokenRef.current) {
        try {
          resolvedSessionId = await onEnsureSessionRef.current(initialPrompt);
          if (resolvedSessionId) {
            activeSessionIdRef.current = resolvedSessionId;
          }
        } catch (err) {
          console.warn('[SessionSync] Failed to pre-create session:', err);
        }
      }

      const streamer = new AudioStreamer({
        onAudioChunk: (base64Pcm16k, level) => {
          setMicLevel(level);
          if (level > 0.08) {
            markLiveActivity();
          }
          const socket = wsRef.current;
          if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                type: 'audio',
                data: base64Pcm16k,
                mimeType: 'audio/pcm;rate=16000',
              })
            );
          }
        },
        onPlaybackStateChange: (playing) => {
          isAiSpeakingRef.current = playing;
          setIsAiSpeaking(playing);
          setStatus((prev) => {
            if (prev === 'idle' || prev === 'error' || prev === 'connecting') return prev;
            return playing ? 'speaking' : 'listening';
          });
          if (!playing && pendingAutoReciteRef.current) {
            window.setTimeout(() => {
              triggerPendingAutoReciteIfReady();
            }, 180);
          }
        },
        onError: (err) => {
          console.warn('[LiveTutor] AudioStreamer error:', err.message);
        },
      });
      streamerRef.current = streamer;
      setLiveAudioLevelProvider(() => streamer.getCurrentPlaybackLevel());

      // Pre-unlock playback AudioContext inside user gesture!
      try {
        await streamer.ensurePlaybackReady();
      } catch {
        // Will resume on first audio chunk
      }

      const wsUrl = resolveLiveWsUrl();
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        lastSentStyleRef.current = teachingStyleRef.current;
        const hasLocalResume =
          itemsRef.current.length > 0 || recentMessagesRef.current.length > 0;
        ws.send(
          JSON.stringify({
            type: 'setup',
            config: {
              preset: 'ngajarin_live',
              teachingStyle: teachingStyleRef.current,
              sessionToken: sessionTokenRef.current ?? undefined,
              sessionId: resolvedSessionId ?? activeSessionIdRef.current ?? undefined,
              moduleSlug: moduleSlugRef.current ?? undefined,
              lessonId:
                lessonIdRef.current !== null && lessonIdRef.current !== undefined
                  ? String(lessonIdRef.current)
                  : undefined,
              launchMode: launchModeRef.current,
              resumeSnapshot: hasLocalResume
                ? buildCompactResumeSnapshot(itemsRef.current, recentMessagesRef.current)
                : undefined,
            },
          })
        );
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        let msg: ServerWsMessage;
        try {
          msg = JSON.parse(event.data) as ServerWsMessage;
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          markLiveActivity();
          setActiveModel(msg.model || 'gemini-live');
          setStatus('listening');
          isAiTurnDoneRef.current = true;

          // Start mic capture cleanly (non-fatal if user denies mic)
          void streamer
            .startCapture()
            .then(() => {
              streamer.setMuted(micMutedRef.current);
              setIsMicActive(true);
              setMicNotice(null);
            })
            .catch(() => {
              setIsMicActive(false);
              setMicNotice(
                'Mikrofon belum aktif — kamu tetap bisa mengetik di bawah & mendengar Kak Arin Live.'
              );
            });

          // Send initial prompt if triggered from a topic chip or text input
          const queuedPrompt = pendingInitialPromptRef.current;
          pendingInitialPromptRef.current = null;
          if (queuedPrompt && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'text', text: queuedPrompt }));
          }
          return;
        }

        if (msg.type === 'audio' && msg.data) {
          markLiveActivity();
          streamer.enqueuePcm24kBase64(msg.data);
          return;
        }

        if (msg.type === 'interrupted') {
          markLiveActivity();
          streamer.stopPlayback();
          setIsAiSpeaking(false);
          setStatus('listening');
          isAiTurnDoneRef.current = true;
          return;
        }

        if (msg.type === 'transcript') {
          markLiveActivity();
          if (msg.role === 'user') {
            setUserSubtitle((prev) => {
              const incoming = msg.text;
              const next = !prev || isAiTurnDoneRef.current ? incoming.trim() : `${prev}${incoming}`.trim();
              userSubtitleRef.current = next;
              return next;
            });
          } else {
            if (isAiTurnDoneRef.current) {
              isAiTurnDoneRef.current = false;
              aiSubtitleRef.current = msg.text;
              setAiSubtitle(msg.text);
            } else {
              aiSubtitleRef.current = `${aiSubtitleRef.current}${msg.text}`;
              setAiSubtitle(aiSubtitleRef.current);
            }
          }
          return;
        }

        if (msg.type === 'board_action') {
          markLiveActivity();
          setStatus('drawing');
          applyBoardAction(msg.action);
          window.setTimeout(() => {
            setStatus((prev) => (prev === 'drawing' ? (streamer.getCurrentPlaybackLevel() ? 'speaking' : 'listening') : prev));
          }, 900);
          return;
        }

        if (msg.type === 'session_synced') {
          onSessionSyncedRef.current?.(msg.sessionId, msg.title);
          return;
        }

        if (msg.type === 'turn_complete') {
          isAiTurnDoneRef.current = true;
          if (userSubtitleRef.current.trim()) {
            pushLocalMessage('student', userSubtitleRef.current);
            userSubtitleRef.current = '';
          }
          if (aiSubtitleRef.current.trim()) {
            pushLocalMessage('tutor', aiSubtitleRef.current);
          }
          // Clear any lingering evaluating spinner on active socratic card
          setItems((prev) =>
            prev.some((i) => i.kind === 'socratic_card' && i.isEvaluating)
              ? prev.map((i) =>
                  i.kind === 'socratic_card' && i.isEvaluating ? { ...i, isEvaluating: false } : i
                )
              : prev
          );
          if (pendingAutoReciteRef.current) {
            if (autoReciteTimerRef.current) {
              window.clearTimeout(autoReciteTimerRef.current);
            }
            autoReciteTimerRef.current = window.setTimeout(() => {
              triggerPendingAutoReciteIfReady();
            }, 350);
          }
          return;
        }

        if (msg.type === 'error') {
          setError(msg.message || 'Koneksi Mode Live terputus.');
          setStatus('error');
          return;
        }

        if (msg.type === 'session_closed') {
          cleanupSessionResources();
          const reason = msg.reason?.trim();
          if (reason && !/code 1000|normal/i.test(reason)) {
            setError(
              `Sesi Live terputus (${reason}). Klik "Mulai Sesi Live" untuk menyambung kembali.`
            );
            setStatus('error');
          } else {
            setStatus('idle');
          }
        }
      };

      ws.onerror = () => {
        setError('Gagal terhubung ke server Mode Live. Pastikan server aktif lalu coba lagi.');
        setStatus('error');
        cleanupSessionResources();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          setIsMicActive(false);
          setIsAiSpeaking(false);
          setLiveAudioLevelProvider(null);
          setStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
        }
      };
    },
    [applyBoardAction, cleanupSessionResources]
  );

  const sendTextMessage = useCallback(
    (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      stopQuranAudio();

      const socket = wsRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        void startLiveSession(cleaned);
        return;
      }

      // Interrupt ongoing AI audio cleanly when student types a follow-up
      markLiveActivity();
      streamerRef.current?.stopPlayback();
      setUserSubtitle(cleaned);
      userSubtitleRef.current = '';
      pushLocalMessage('student', cleaned);
      aiSubtitleRef.current = '';
      setAiSubtitle('');
      isAiTurnDoneRef.current = true;
      socket.send(JSON.stringify({ type: 'text', text: cleaned }));
    },
    [pushLocalMessage, startLiveSession, stopQuranAudio]
  );

  const selectBoardTarget = useCallback(
    (selection: StudentBoardSelection | null) => {
      markLiveActivity();
      setStudentSelection(selection);
    },
    [markLiveActivity]
  );

  const askAboutBoardSelection = useCallback(
    (selection: StudentBoardSelection, action: StudentPointAction) => {
      markLiveActivity();
      stopQuranAudio();
      setStudentSelection(null);

      // Show a crisp teal student-pointer highlight right on the pointed line/row/ayah/card
      const pointerHighlight: ActiveHighlightBox = {
        id: `student-ptr-${Date.now()}`,
        targetX: selection.rect.x,
        targetY: selection.rect.y,
        width: selection.rect.width,
        height: selection.rect.height,
        label: 'Ditunjuk olehmu',
        targetItemId: selection.itemId,
        variant: 'student',
      };
      setHighlightBox(pointerHighlight);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightBox((cur) => (cur?.id === pointerHighlight.id ? null : cur));
      }, 11000);

      const directive =
        action === 'explain'
          ? `[SISWA_MENUNJUK_PAPAN mode="explain"] Siswa baru saja mengetuk bagian papan ini untuk dijelaskan: ${selection.detailText}. Jelaskan bagian tersebut secara jelas dan mudah dipahami!`
          : action === 'repeat'
            ? `[SISWA_MENUNJUK_PAPAN mode="repeat"] Siswa meminta kamu mengulangi penjelasan bagian papan ini dengan bahasa yang lebih sederhana: ${selection.detailText}.`
            : `[SISWA_MENUNJUK_PAPAN mode="point"] Siswa baru saja menunjuk bagian papan ini untuk ditanyakan lewat suara: ${selection.detailText}. Konfirmasi singkat bahwa kamu melihat bagian itu lalu dengarkan pertanyaan siswa.`;

      const socket = wsRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        void startLiveSession(directive);
        return;
      }

      streamerRef.current?.stopPlayback();
      aiSubtitleRef.current = '';
      setAiSubtitle('');
      isAiTurnDoneRef.current = true;
      socket.send(JSON.stringify({ type: 'text', text: directive }));
    },
    [markLiveActivity, startLiveSession, stopQuranAudio]
  );

  const submitSocraticAnswer = useCallback(
    (cardId: string, answer: string) => {
      const cleaned = answer.trim();
      if (!cleaned) return;
      stopQuranAudio();

      setItems((prev) =>
        prev.map((it) =>
          it.kind === 'socratic_card' && it.id === cardId ? { ...it, isEvaluating: true } : it
        )
      );

      const socket = wsRef.current;
      const prompt = `Jawaban saya untuk Kartu Uji Logika id="${cardId}": ${cleaned}`;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        void startLiveSession(prompt);
        return;
      }

      streamerRef.current?.stopPlayback();
      setUserSubtitle(cleaned);
      aiSubtitleRef.current = '';
      setAiSubtitle('');
      isAiTurnDoneRef.current = true;
      socket.send(JSON.stringify({ type: 'text', text: prompt }));
    },
    [startLiveSession, stopQuranAudio]
  );

  const revealSocraticHint = useCallback(
    (cardId: string) => {
      const card = itemsRef.current.find(
        (it): it is SocraticCardCanvasItem => it.kind === 'socratic_card' && it.id === cardId
      );
      if (!card || card.revealedHintsCount >= card.hints.length) return;
      const hintIdx = card.revealedHintsCount;
      const hintText = card.hints[hintIdx] || '';

      setItems((prev) =>
        prev.map((it) =>
          it.kind === 'socratic_card' && it.id === cardId
            ? { ...it, revealedHintsCount: Math.min(it.hints.length, it.revealedHintsCount + 1) }
            : it
        )
      );
      scheduleColumnReflow(cardId, true);

      const socket = wsRef.current;
      if (socket && socket.readyState === WebSocket.OPEN && hintText) {
        streamerRef.current?.stopPlayback();
        isAiTurnDoneRef.current = true;
        socket.send(
          JSON.stringify({
            type: 'text',
            text: `[SISWA_MINTA_PETUNJUK] Siswa baru saja membuka petunjuk ke-${hintIdx + 1} pada kartu id="${cardId}": "${hintText}". Jelaskan petunjuk ini secara lisan dengan hangat untuk menuntun siswa tanpa membocorkan jawaban final.`,
          })
        );
      }
    },
    [scheduleColumnReflow]
  );

  const revealSocraticAndContinue = useCallback((cardId: string) => {
    const card = itemsRef.current.find(
      (it): it is SocraticCardCanvasItem => it.kind === 'socratic_card' && it.id === cardId
    );
    if (!card) return;

    setItems((prev) =>
      prev.map((it) =>
        it.kind === 'socratic_card' && it.id === cardId
          ? {
              ...it,
              isEvaluating: false,
              isResolved: true,
              masteryStatus: 'needs_review',
              takeaway: it.revealSummary,
            }
          : it
      )
    );
    scheduleColumnReflow();

    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      streamerRef.current?.stopPlayback();
      isAiTurnDoneRef.current = true;
      socket.send(
        JSON.stringify({
          type: 'text',
          text: `[SISWA_BUKA_PENJELASAN] Siswa memilih membuka penjelasan untuk kartu id="${cardId}" (konsep: "${card.targetConcept}"). Jelaskan jawabannya dengan hangat dan ringkas tanpa menghakimi, lalu tawarkan lanjut ke poin berikutnya.`,
        })
      );
    }
  }, [scheduleColumnReflow]);

  const retrySocraticCard = useCallback((cardId: string) => {
    const card = itemsRef.current.find(
      (it): it is SocraticCardCanvasItem => it.kind === 'socratic_card' && it.id === cardId
    );
    if (!card) return;

    setItems((prev) =>
      prev.map((it) =>
        it.kind === 'socratic_card' && it.id === cardId
          ? {
              ...it,
              isResolved: false,
              isEvaluating: false,
              masteryStatus: undefined,
              attempts: [],
            }
          : it
      )
    );

    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      streamerRef.current?.stopPlayback();
      isAiTurnDoneRef.current = true;
      socket.send(
        JSON.stringify({
          type: 'text',
          text: `[SISWA_ULANG_SOAL] Siswa ingin mencoba menjawab ulang Kartu Uji Logika id="${cardId}": "${card.question}". Semangati siswa dan ajak mencoba lagi!`,
        })
      );
    }
  }, []);

  const toggleMicMute = useCallback(() => {
    const nextMuted = !micMutedRef.current;
    micMutedRef.current = nextMuted;
    setIsMicMuted(nextMuted);
    streamerRef.current?.setMuted(nextMuted);
    if (nextMuted) {
      setMicLevel(0);
    }
  }, []);

  const clearBoard = useCallback(() => {
    stopQuranAudio();
    lastFocusedItemIdRef.current = null;
    setItems([]);
    itemsRef.current = [];
    recentMessagesRef.current = [];
    setRecentMessages([]);
    setHighlightBox(null);
    setStudentSelection(null);
    layoutRef.current = { leftY: 64, rightY: 118 };
    setIsFollowingTutor(true);
    setCameraFocus({ ...DEFAULT_CAMERA });
  }, [stopQuranAudio]);

  const fitAllBoard = useCallback(() => {
    const all = itemsRef.current;
    if (all.length === 0) {
      setCameraFocus({ ...DEFAULT_CAMERA });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of all) {
      const box = estimateItemBox(item);
      const actualH = measureItemActualHeight(item);
      let actualW = box.w;
      if (typeof document !== 'undefined') {
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(item.id)
            : item.id.replace(/["\\]/g, '\\$&');
        const el = document.querySelector<HTMLElement>(`[data-board-item-id="${escaped}"]`);
        if (el && el.offsetWidth > 40) actualW = el.offsetWidth;
      }
      minX = Math.min(minX, item.x);
      minY = Math.min(minY, item.y);
      maxX = Math.max(maxX, item.x + actualW);
      maxY = Math.max(maxY, item.y + actualH);
    }
    const spanX = Math.max(400, maxX - minX + 100);
    const spanY = Math.max(300, maxY - minY + 120);
    const vw = typeof window !== 'undefined' ? window.innerWidth - 24 : 1200;
    const vh = typeof window !== 'undefined' ? Math.max(260, window.innerHeight - 290) : 650;
    const zoom = Math.max(0.24, Math.min(0.95, Math.min(vw / spanX, vh / spanY)));

    setIsFollowingTutor(false);
    setCameraFocus({
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      zoom,
    });
  }, []);

  const followTutor = useCallback(() => {
    setIsFollowingTutor(true);
    const targetId = lastFocusedItemIdRef.current;
    const target =
      (targetId ? itemsRef.current.find((it) => it.id === targetId) : undefined) ??
      itemsRef.current[itemsRef.current.length - 1];
    if (target) {
      const freshFocus = computeItemFocusPoint(target, target.kind === 'socratic_card');
      lastFocusRef.current = freshFocus;
      setCameraFocus({ ...freshFocus });
      return;
    }
    setCameraFocus({ ...lastFocusRef.current });
  }, [computeItemFocusPoint]);

  const onManualCameraMove = useCallback(() => {
    setIsFollowingTutor(false);
  }, []);

  const dismissError = useCallback(() => {
    setError(null);
    if (status === 'error') {
      setStatus('idle');
    }
  }, [status]);

  useEffect(() => {
    return () => {
      cleanupSessionResources();
    };
  }, [cleanupSessionResources]);

  const isConnected =
    status === 'listening' || status === 'speaking' || status === 'drawing';

  // Auto-disconnect Live session after 3 minutes of complete inactivity
  useEffect(() => {
    if (!isConnected) return;
    lastActivityAtRef.current = Date.now();
    const timer = window.setInterval(() => {
      if (isAiSpeakingRef.current || isQuranRecitingRef.current) {
        lastActivityAtRef.current = Date.now();
        return;
      }
      if (Date.now() - lastActivityAtRef.current >= LIVE_IDLE_TIMEOUT_MS) {
        cleanupSessionResources();
        setStatus('idle');
        setUserSubtitle('');
        setMicNotice(null);
        setError(
          'Sesi Live dihentikan otomatis setelah 3 menit tanpa aktivitas. Klik "Mulai Sesi Live" kapan saja untuk lanjut belajar.'
        );
      }
    }, 10000);
    return () => window.clearInterval(timer);
  }, [cleanupSessionResources, isConnected]);

  const activeSocraticCard =
    [...items]
      .reverse()
      .find((i): i is SocraticCardCanvasItem => i.kind === 'socratic_card' && !i.isResolved) ??
    null;

  return {
    status,
    isConnected,
    isConnecting: status === 'connecting',
    isMicActive,
    isMicMuted,
    micLevel,
    isAiSpeaking,
    activeModel,
    aiSubtitle,
    userSubtitle,
    recentMessages,
    items,
    activeSocraticCard,
    highlightBox,
    studentSelection,
    cameraFocus,
    isFollowingTutor,
    activeQuranRecitingKey,
    error,
    micNotice,
    startLiveSession,
    stopLiveSession,
    restoreSessionSnapshot,
    sendTextMessage,
    selectBoardTarget,
    askAboutBoardSelection,
    submitSocraticAnswer,
    revealSocraticHint,
    revealSocraticAndContinue,
    retrySocraticCard,
    toggleMicMute,
    clearBoard,
    fitAllBoard,
    followTutor,
    onManualCameraMove,
    dismissError,
    playQuranAyah,
    playQuranAll,
    stopQuranAudio,
    changeQuranQari,
  };
}
