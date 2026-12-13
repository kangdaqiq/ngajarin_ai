import { useCallback, useEffect, useRef, useState } from 'react';
import {
  attachAudioElementToAnalyser,
  detachAudioElementFromAnalyser,
} from '../utils/audioAnalyser';
import {
  findMatchingLineIndices,
  isContiguousIndexRange,
} from '../utils/textHighlightMatcher';
import type {
  ActiveHighlightBox,
  CameraFocus,
  CanvasBoardItem,
  ChoiceCardCanvasItem,
  ChoiceOption,
  DiagramCanvasItem,
  DiagramPartAnchor,
  HighlightRegion,
  InkColor,
  LessonArchetype,
  LessonPlan,
  LessonStep,
  MathCardCanvasItem,
  PlaybackSpeed,
  QuranAyahCanvasItem,
  QuranAyahEntry,
  SessionContextPayload,
  SessionTurnEntry,
  SocraticCardCanvasItem,
  SocraticPromptType,
  TeachingStyle,
  ThinkingEvaluationResult,
  ThinkingStage,
} from '../types/lesson';

interface UseLessonPlayerOptions {
  apiBaseUrl: string;
  voiceName?: string;
  teachingStyle?: TeachingStyle;
  onRequestTeachingStyleChange?: (style: TeachingStyle) => void;
}

const VALID_INK_COLORS = new Set<InkColor>(['#1e293b', '#4f46e5', '#dc2626', '#059669']);

function sanitizeInkColor(color: unknown): InkColor {
  if (typeof color === 'string' && VALID_INK_COLORS.has(color as InkColor)) {
    return color as InkColor;
  }
  return '#1e293b';
}

function estimateNarrationDurationMs(narration: string, speed: PlaybackSpeed): number {
  const words = narration.trim().split(/\s+/).filter(Boolean).length;
  const baseMs = Math.max(2200, words * 410);
  return Math.round(baseMs / speed);
}

function estimateHandwritingHeight(text: string, fontSize: number): number {
  const normalized = text.replace(/\\n/g, '\n');
  const approxCharsPerLine = Math.max(20, Math.floor(490 / (fontSize * 0.52)));
  let totalLines = 0;
  for (const line of normalized.split('\n')) {
    totalLines += Math.max(1, Math.ceil(line.length / approxCharsPerLine));
  }
  return Math.round(totalLines * fontSize * 1.48 + 16);
}

function getMeasuredDomBox(itemId: string): { w: number; h: number } | null {
  if (typeof document === 'undefined') return null;
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(itemId)
      : itemId.replace(/["\\]/g, '\\$&');
  const el = document.querySelector<HTMLElement>(`[data-board-item-id="${escaped}"]`);
  if (!el || el.offsetHeight <= 0) return null;
  return { w: el.offsetWidth || 500, h: el.offsetHeight };
}

function estimateFallbackBox(item: CanvasBoardItem): { w: number; h: number } {
  if (item.kind === 'handwriting') {
    return {
      w: 500,
      h: estimateHandwritingHeight(item.text, item.fontSize),
    };
  }
  if (item.kind === 'diagram') {
    return { w: item.width, h: item.height + 64 };
  }
  if (item.kind === 'math_card') {
    return { w: item.width, h: item.height + 16 };
  }
  if (item.kind === 'table') {
    return { w: 520, h: 96 + item.rows.length * 52 };
  }
  if (item.kind === 'quran_ayah') {
    const count = Math.max(1, item.ayahs.length);
    const tajwidExtra = (item.tajwidHighlights?.length ?? 0) * 44;
    const mufrodatExtra = item.mufrodat && item.mufrodat.length > 0 ? 78 : 0;
    return {
      w: 540,
      h: 112 + count * 165 + tajwidExtra + mufrodatExtra + (item.highlightNote ? 54 : 0),
    };
  }
  if (item.kind === 'socratic_card') {
    const hintsH = item.revealedHintsCount * 68;
    const turnsH = item.attempts.length * 220;
    const resolvedH = item.isResolved ? 96 : 0;
    return { w: 500, h: 270 + hintsH + turnsH + resolvedH };
  }
  return { w: 500, h: 135 + item.options.length * 56 };
}

function computeItemBox(item: CanvasBoardItem): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const fallback = estimateFallbackBox(item);
  const measured = getMeasuredDomBox(item.id);
  if (!measured) {
    return { x: item.x, y: item.y, w: fallback.w, h: fallback.h };
  }
  // For handwriting still typing, reserve at least the full estimated final height
  const h =
    item.kind === 'handwriting' && item.syncState !== 'done' && !item.instantComplete
      ? Math.max(measured.h, fallback.h)
      : measured.h;
  return {
    x: item.x,
    y: item.y,
    w: Math.max(measured.w, 120),
    h,
  };
}

function resolveNonOverlappingY(
  existing: CanvasBoardItem[],
  x: number,
  desiredY: number,
  minGap = 32
): number {
  let y = desiredY;
  const sameColumn = existing
    .filter((item) => Math.abs(item.x - x) < 420)
    .sort((a, b) => a.y - b.y);

  for (const item of sameColumn) {
    const box = computeItemBox(item);
    const itemBottom = box.y + box.h;
    if (y < itemBottom + minGap) {
      y = itemBottom + minGap;
    }
  }
  return Math.round(y);
}

function normalizePartAnchorKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectHighlightLabelsForDiagram(allSteps: LessonStep[], diagramId: string): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const s of allSteps) {
    if (s.action.type !== 'highlight_box') continue;
    const targetsThis = !s.action.targetId || s.action.targetId === diagramId;
    if (!targetsThis) continue;
    const raw = (s.action.label || '').trim();
    const key = normalizePartAnchorKey(raw);
    if (!raw || !key || seen.has(key)) continue;
    seen.add(key);
    labels.push(raw);
  }
  return labels.slice(0, 8);
}

function findMatchingDiagramAnchor(
  partAnchors: Record<string, DiagramPartAnchor> | undefined,
  label: string | undefined
): DiagramPartAnchor | null {
  if (!partAnchors || !label) return null;
  const key = normalizePartAnchorKey(label);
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

/**
 * Maps Gemini Vision [ymin, xmin, ymax, xmax] (0..1000) accurately onto the actual
 * rendered <img> rect inside DiagramCard, accounting for CSS `object-fit: contain` letterboxing!
 */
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

/**
 * Measures exact canvas-space bounding box of matched child line/row DOM elements
 * inside a HandwritingText or BoardTable card so text/table highlights wrap ONLY
 * the exact matching lines (never blindly slicing 28%..72%).
 */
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

  // Convert screen-space delta back to unscaled canvas-world coordinates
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

function applyHighlightRegion(
  box: { x: number; y: number; w: number; h: number },
  region?: HighlightRegion
): { targetX: number; targetY: number; width: number; height: number } {
  const pad = 10;
  if (region === 'top') {
    return {
      targetX: box.x - pad,
      targetY: box.y - pad,
      width: box.w + pad * 2,
      height: Math.max(70, Math.round(box.h * 0.42)),
    };
  }
  if (region === 'middle') {
    return {
      targetX: box.x - pad,
      targetY: box.y + Math.round(box.h * 0.28),
      width: box.w + pad * 2,
      height: Math.max(70, Math.round(box.h * 0.44)),
    };
  }
  if (region === 'bottom') {
    const h = Math.max(70, Math.round(box.h * 0.42));
    return {
      targetX: box.x - pad,
      targetY: box.y + box.h - h + pad,
      width: box.w + pad * 2,
      height: h,
    };
  }
  return {
    targetX: box.x - pad,
    targetY: box.y - pad,
    width: box.w + pad * 2,
    height: box.h + pad * 2,
  };
}

function estimateBottomY(items: CanvasBoardItem[]): number {
  let maxBottom = 60;
  for (const item of items) {
    const box = computeItemBox(item);
    maxBottom = Math.max(maxBottom, box.y + box.h);
  }
  return Math.round(maxBottom);
}

const STRICT_ORDINAL_CHOICE_RE =
  /^(?:(?:yang|pilihan|opsi|nomor|no\.?|mau|pilih|lanjut|ke)\s+){0,3}(pertama|kedua|ketiga|satu|dua|tiga|1|2|3)(?:\s+(?:aja|saja|dong|kak|ya|nih)){0,2}$/i;

/**
 * Ultra-safe local fast-path for pure ordinal selections ("1", "2", "yang pertama", "pilihan kedua").
 * All natural language phrasing is delegated to the Context-Aware AI Turn Router so custom
 * questions or debates are never hijacked by keyword matching.
 */
function matchStrictOrdinalChoice(input: string, options: ChoiceOption[]): ChoiceOption | null {
  if (options.length === 0) return null;
  const cleaned = input.toLowerCase().replace(/[?.!,]+$/g, '').trim();
  if (!cleaned) return null;

  const ordinalMatch = cleaned.match(STRICT_ORDINAL_CHOICE_RE);
  if (!ordinalMatch || !ordinalMatch[1]) return null;

  const token = ordinalMatch[1].toLowerCase();
  const ordinalIdx =
    token === 'pertama' || token === 'satu' || token === '1'
      ? 0
      : token === 'kedua' || token === 'dua' || token === '2'
        ? 1
        : token === 'ketiga' || token === 'tiga' || token === '3'
          ? 2
          : -1;
  return ordinalIdx >= 0 && options[ordinalIdx] ? options[ordinalIdx]! : null;
}

const SOCRATIC_HINT_INTENT_RE =
  /\b(minta\s+petunjuk|kasih\s+petunjuk|petunjuk|clue|klu|bantuan|kasih\s+hint|hint)\b/i;

const SOCRATIC_REVEAL_INTENT_RE =
  /\b(buka\s+penjelasan|jelasin\s+aja|jelaskan\s+aja|langsung\s+lanjut|lanjut\s+aja|lewati\s+aja|skip\s+aja|nyerah|menyerah)\b/i;

const SOCRATIC_REPEAT_INTENT_RE =
  /\b(ulang|ulangi|ulangin|diulang|diulangi|baca\s+ulang|bacakan\s+ulang|sebut\s+ulang|apa\s+pertanyaan(?:nya)?|pertanyaan(?:nya)?\s+apa|tadi\s+(?:nanya|tanya|pertanyaan)|nanya\s+apa|tanya\s+apa|kurang\s+(?:jelas|kedengaran|kedengeran)|gak\s+(?:denger|kedengeran|jelas)|tidak\s+(?:terdengar|jelas)|soal(?:nya)?\s+apa)\b/i;

function normalizePromptType(value: unknown): SocraticPromptType {
  if (
    value === 'prediction' ||
    value === 'reasoning' ||
    value === 'what_if' ||
    value === 'feynman'
  ) {
    return value;
  }
  return 'prediction';
}

const FEMALE_VOICE_IDS = new Set([
  'auto',
  'gadis',
  'freetts:id-ID-GadisNeural',
  'Leda',
  'Aoede',
  'Kore',
]);

function pickIndonesianVoice(preferFemale: boolean): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;

  const idVoices = voices.filter((v) => {
    const lang = v.lang.toLowerCase();
    return lang === 'id-id' || lang.startsWith('id');
  });

  if (idVoices.length > 0) {
    const genderRegex = preferFemale
      ? /gadis|damayanti|female|woman|perempuan|siti|putri/i
      : /ardi|andika|male|man|laki|budi|rizki/i;
    const matched = idVoices.find((v) => genderRegex.test(v.name));
    if (matched) return matched;
    return idVoices[0] ?? null;
  }

  return voices.find((v) => v.lang.toLowerCase().startsWith('ms')) ?? null;
}

export interface UseLessonPlayerReturn {
  items: CanvasBoardItem[];
  highlightBox: ActiveHighlightBox | null;
  cameraFocus: CameraFocus;
  subtitle: string;
  topicTitle: string | null;
  archetype: LessonArchetype | null;
  isFromCache: boolean;
  currentStepNumber: number;
  totalSteps: number;
  currentStepActionType: LessonStep['action']['type'] | null;
  isLoadingLesson: boolean;
  isSynthesizingAudio: boolean;
  isProcessingVoice: boolean;
  isPlaying: boolean;
  isAiSpeaking: boolean;
  isPaused: boolean;
  isWaitingChoice: boolean;
  isWaitingSocratic: boolean;
  awaitingResponseTurnKey: string | null;
  activeSocraticCard: SocraticCardCanvasItem | null;
  thinkingStage: ThinkingStage;
  isFollowingTutor: boolean;
  isSpeechMuted: boolean;
  playbackSpeed: PlaybackSpeed;
  activeQuranRecitingKey: string | null;
  error: string | null;
  startTopic: (prompt: string, forceRefresh?: boolean) => Promise<void>;
  askTextFollowUp: (question: string) => Promise<void>;
  regenerateCurrentTopic: () => Promise<void>;
  selectChoiceOption: (cardId: string, option: ChoiceOption) => Promise<void>;
  submitSocraticAnswer: (cardId: string, answer: string) => Promise<void>;
  revealSocraticHint: (cardId: string) => void;
  revealSocraticAndContinue: (cardId: string) => void;
  retrySocraticCard: (cardId: string) => void;
  playQuranAyah: (cardId: string, ayahNumber: number) => void;
  playQuranAll: (cardId: string) => void;
  stopQuranAudio: () => void;
  changeQuranQari: (cardId: string, qariId: string) => void;
  handleVoiceUtterance: (text: string, wasAiSpeaking: boolean) => Promise<boolean>;
  togglePlayPause: () => void;
  prevStep: () => void;
  replayCurrentStep: () => void;
  skipStep: () => void;
  fitAllBoard: () => void;
  followTutor: () => void;
  onManualCameraMove: () => void;
  toggleSpeed: () => void;
  toggleSpeechMute: () => void;
  resetCanvas: () => void;
  dismissError: () => void;
  submitStudentFeedback: (payload: {
    rating: 'up' | 'down';
    category?: string;
    comment?: string;
  }) => Promise<void>;
  logVoiceDropped: (text: string, reason: string) => void;
}

function preloadImageInBrowser(url: string, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || !url) {
      resolve();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    const img = new Image();
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(done).catch(done);
      } else {
        done();
      }
    };
    img.onerror = done;
    img.src = url;
  });
}

function waitNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      resolve();
      return;
    }
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

export function useLessonPlayer({
  apiBaseUrl,
  voiceName = 'auto',
  teachingStyle = 'socratic',
  onRequestTeachingStyleChange,
}: UseLessonPlayerOptions): UseLessonPlayerReturn {
  const [items, setItems] = useState<CanvasBoardItem[]>([]);
  const [highlightBox, setHighlightBox] = useState<ActiveHighlightBox | null>(null);
  const [cameraFocus, setCameraFocus] = useState<CameraFocus>({ x: 520, y: 260, zoom: 1 });
  const [subtitle, setSubtitle] = useState<string>('');
  const [topicTitle, setTopicTitle] = useState<string | null>(null);
  const [archetype, setArchetype] = useState<LessonArchetype | null>(null);
  const [isFromCache, setIsFromCache] = useState<boolean>(false);
  const [steps, setSteps] = useState<LessonStep[]>([]);
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(-1);
  const [isLoadingLesson, setIsLoadingLesson] = useState<boolean>(false);
  const [isSynthesizingAudio, setIsSynthesizingAudio] = useState<boolean>(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isWaitingChoice, setIsWaitingChoice] = useState<boolean>(false);
  const [isWaitingSocratic, setIsWaitingSocratic] = useState<boolean>(false);
  const [awaitingCasualReply, setAwaitingCasualReply] = useState<boolean>(false);
  const [responsePromptSeq, setResponsePromptSeq] = useState<number>(0);
  const [thinkingStage, setThinkingStage] = useState<ThinkingStage>('idle');
  const [isFollowingTutor, setIsFollowingTutor] = useState<boolean>(true);
  const [isSpeechMuted, setIsSpeechMuted] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [activeQuranRecitingKey, setActiveQuranRecitingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const itemsRef = useRef<CanvasBoardItem[]>([]);
  itemsRef.current = items;

  const stepsRef = useRef<LessonStep[]>([]);
  stepsRef.current = steps;

  const currentStepIndexRef = useRef<number>(-1);
  currentStepIndexRef.current = currentStepIndex;

  const playbackSpeedRef = useRef<PlaybackSpeed>(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;

  const isSpeechMutedRef = useRef<boolean>(isSpeechMuted);
  isSpeechMutedRef.current = isSpeechMuted;

  const isPausedRef = useRef<boolean>(isPaused);
  isPausedRef.current = isPaused;

  const voiceNameRef = useRef<string>(voiceName);
  voiceNameRef.current = voiceName;

  const teachingStyleRef = useRef<TeachingStyle>(teachingStyle);
  teachingStyleRef.current = teachingStyle;

  const topicTitleRef = useRef<string | null>(topicTitle);
  topicTitleRef.current = topicTitle;

  const lastRootPromptRef = useRef<string>('');
  const lessonHasDiagramRef = useRef<boolean>(false);
  const syncNonceCounterRef = useRef<number>(1);

  const subtitleRef = useRef<string>(subtitle);
  subtitleRef.current = subtitle;

  const isWaitingSocraticRef = useRef<boolean>(isWaitingSocratic);
  isWaitingSocraticRef.current = isWaitingSocratic;

  const isWaitingChoiceRef = useRef<boolean>(isWaitingChoice);
  isWaitingChoiceRef.current = isWaitingChoice;

  const isPlayingRef = useRef<boolean>(isPlaying);
  isPlayingRef.current = isPlaying;

  const topicsHistoryRef = useRef<string[]>([]);
  const sessionIdRef = useRef<string>(
    `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  );
  const conversationHistoryRef = useRef<SessionTurnEntry[]>([]);
  const masteredConceptsRef = useRef<string[]>([]);
  const showsCriticalThinkingRef = useRef<boolean>(false);
  const weakConceptsRef = useRef<
    Array<{
      cardId: string;
      question: string;
      targetConcept: string;
      revealSummary: string;
      hints: string[];
    }>
  >([]);
  const remedialInjectedForBatchRef = useRef<boolean>(false);
  const runTokenRef = useRef<number>(0);
  const stepExecTokenRef = useRef<number>(0);
  const ttsRequestTokenRef = useRef<number>(0);
  const stepTimerRef = useRef<number | null>(null);
  const pendingResumeNextIndexRef = useRef<number | null>(null);
  const waitingSocraticStepIndexRef = useRef<number | null>(null);
  const skipRemainingSocraticRef = useRef<boolean>(false);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const quranAudioRef = useRef<HTMLAudioElement | null>(null);
  const quranPlayTokenRef = useRef<number>(0);
  const ttsCacheRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const imageCacheRef = useRef<
    Map<
      string,
      Promise<{
        dataUrl: string;
        sourceLabel?: string;
        partAnchors?: Record<string, DiagramPartAnchor>;
      } | null>
    >
  >(new Map());

  const clearStepTimer = useCallback(() => {
    if (stepTimerRef.current !== null) {
      window.clearTimeout(stepTimerRef.current);
      stepTimerRef.current = null;
    }
  }, []);

  const appendConversationTurn = useCallback(
    (role: SessionTurnEntry['role'], kind: SessionTurnEntry['kind'], text: string) => {
      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) return;
      const clipped = clean.length > 220 ? `${clean.slice(0, 217)}...` : clean;
      const list = conversationHistoryRef.current;
      const last = list[list.length - 1];
      if (last && last.role === role && last.text === clipped) return;
      conversationHistoryRef.current = [...list.slice(-13), { role, kind, text: clipped }];
    },
    []
  );

  const buildSessionContext = useCallback(
    (activeChoice?: ChoiceCardCanvasItem | null): SessionContextPayload => {
      const boardSummary: string[] = [];
      for (const item of itemsRef.current.slice(-14)) {
        if (item.kind === 'handwriting') {
          const single = item.text.replace(/\s+/g, ' ').trim();
          if (single) {
            boardSummary.push(
              `Catatan: ${single.length > 150 ? `${single.slice(0, 147)}...` : single}`
            );
          }
        } else if (item.kind === 'table') {
          boardSummary.push(`Tabel "${item.title}" (${item.headers.join(', ')})`);
        } else if (item.kind === 'math_card') {
          boardSummary.push(`Rumus: ${item.title || item.latex}`);
        } else if (item.kind === 'diagram') {
          boardSummary.push(`Diagram: ${item.caption || item.prompt}`);
        } else if (item.kind === 'quran_ayah') {
          boardSummary.push(
            `Al-Qur'an: QS. ${item.surahNameLatin || item.surahNumber} ayat ${item.startAyah}${
              item.endAyah > item.startAyah ? `–${item.endAyah}` : ''
            }`
          );
        } else if (item.kind === 'socratic_card') {
          const status = item.isResolved
            ? item.masteryStatus === 'mastered'
              ? 'tuntas'
              : 'perlu penguatan'
            : 'aktif';
          boardSummary.push(
            `Uji Logika (${status}): ${item.question}${
              item.takeaway ? ` -> Inti: ${item.takeaway}` : ''
            }`
          );
        }
      }

      const weakList = weakConceptsRef.current.map((w) => w.targetConcept);
      const hasProfile =
        masteredConceptsRef.current.length > 0 ||
        weakList.length > 0 ||
        showsCriticalThinkingRef.current;

      return {
        boardSummary: boardSummary.slice(-12),
        conversationHistory: conversationHistoryRef.current.slice(-10),
        ...(hasProfile
          ? {
              studentProfile: {
                masteredConcepts: masteredConceptsRef.current.slice(-8),
                weakConcepts: weakList.slice(-6),
                showsCriticalThinking: showsCriticalThinkingRef.current,
              },
            }
          : {}),
        ...(activeChoice && activeChoice.options.length > 0
          ? {
              activeChoiceOptions: activeChoice.options.map((opt, index) => ({
                index,
                label: opt.label,
                nextPrompt: opt.nextPrompt,
              })),
            }
          : {}),
      };
    },
    []
  );

  const appendDynamicBoardNote = useCallback(
    (noteText: string, color: InkColor = '#059669') => {
      const clean = noteText.trim();
      if (!clean) return;
      const noteId = `note-dyn-${Date.now().toString(36)}`;
      const leftColumnX = lessonHasDiagramRef.current ? 60 : 160;
      const safeY = resolveNonOverlappingY(
        itemsRef.current,
        leftColumnX,
        estimateBottomY(itemsRef.current) + 30,
        28
      );
      const nonce = ++syncNonceCounterRef.current;
      setItems((prev) => [
        ...prev,
        {
          kind: 'handwriting',
          id: noteId,
          text: clean,
          x: leftColumnX,
          y: safeY,
          fontSize: 19,
          color,
          isBold: false,
          underline: false,
          durationMs: 0,
          syncState: 'done',
          syncNonce: nonce,
          isActiveStep: true,
          instantComplete: true,
        },
      ]);
      setIsFollowingTutor(true);
      setCameraFocus({
        x: leftColumnX + 250,
        y: safeY + 70,
        zoom: 1,
      });
    },
    []
  );

  const stopQuranAudio = useCallback(() => {
    quranPlayTokenRef.current += 1;
    const qAudio = quranAudioRef.current;
    if (qAudio) {
      qAudio.onended = null;
      qAudio.onerror = null;
      qAudio.pause();
      qAudio.src = '';
      quranAudioRef.current = null;
      setIsAiSpeaking(false);
    }
    setActiveQuranRecitingKey(null);
  }, []);

  const stopSpeech = useCallback(() => {
    ttsRequestTokenRef.current += 1;
    stopQuranAudio();
    setIsAiSpeaking(false);
    setIsSynthesizingAudio(false);
    const activeAudio = activeAudioRef.current;
    if (activeAudio) {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      detachAudioElementFromAnalyser(activeAudio);
      activeAudio.src = '';
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [stopQuranAudio]);

  const playQuranAyahSequence = useCallback(
    (cardId: string, ayahs: QuranAyahEntry[], qariId: string, onAllFinished?: () => void) => {
      stopQuranAudio();
      const playToken = ++quranPlayTokenRef.current;

      const playable = ayahs
        .map((a) => ({
          number: a.number,
          url: a.audioByQari[qariId] || a.audioUrl,
        }))
        .filter((a) => Boolean(a.url));

      if (playable.length === 0) {
        onAllFinished?.();
        return;
      }

      const playIdx = (idx: number) => {
        if (quranPlayTokenRef.current !== playToken) return;
        const entry = playable[idx];
        if (!entry) {
          setActiveQuranRecitingKey(null);
          setIsAiSpeaking(false);
          onAllFinished?.();
          return;
        }

        const reciteKey = `${cardId}:${entry.number}`;
        setActiveQuranRecitingKey(reciteKey);
        setIsAiSpeaking(true);

        // Smoothly glide camera onto the exact ayah row currently being recited!
        if (typeof document !== 'undefined') {
          const cardItem = itemsRef.current.find(
            (i): i is QuranAyahCanvasItem => i.kind === 'quran_ayah' && i.id === cardId
          );
          if (cardItem) {
            const escKey =
              typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                ? CSS.escape(reciteKey)
                : reciteKey.replace(/["\\]/g, '\\$&');
            const rowEl = document.querySelector<HTMLElement>(`[data-quran-ayah-key="${escKey}"]`);
            const cardBox = getMeasuredDomBox(cardId);
            const focusX = cardItem.x + (cardBox?.w ?? 540) / 2;
            const focusY = rowEl
              ? cardItem.y + rowEl.offsetTop + rowEl.offsetHeight / 2
              : cardItem.y + 130 + idx * 165;
            setCameraFocus({ x: focusX, y: focusY, zoom: 0.98 });
          }
        }

        const audio = new Audio(entry.url);
        audio.preload = 'auto';
        quranAudioRef.current = audio;

        let advanced = false;
        const next = () => {
          if (advanced) return;
          advanced = true;
          if (quranAudioRef.current === audio) {
            quranAudioRef.current = null;
          }
          if (quranPlayTokenRef.current !== playToken) return;
          playIdx(idx + 1);
        };

        audio.onended = next;
        audio.onerror = next;
        audio.play().catch(next);
      };

      playIdx(0);
    },
    [stopQuranAudio]
  );

  const fetchQuranAyahCard = useCallback(
    async (
      cardId: string,
      surah: number,
      ayah: number,
      endAyah: number | undefined,
      qari: string | undefined,
      sessionToken: number
    ) => {
      try {
        const params = new URLSearchParams({
          surah: String(surah),
          ayah: String(ayah),
        });
        if (endAyah !== undefined) params.set('endAyah', String(endAyah));
        if (qari) params.set('qari', qari);

        const res = await fetch(`${apiBaseUrl}/api/quran/ayah?${params.toString()}`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          surahNumber: number;
          surahNameArabic: string;
          surahNameLatin: string;
          surahMeaning: string;
          qariId: string;
          qariName: string;
          ayahs: QuranAyahEntry[];
        };
        if (runTokenRef.current !== sessionToken) return;

        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'quran_ayah' && item.id === cardId
              ? {
                  ...item,
                  status: 'ready',
                  surahNumber: data.surahNumber,
                  surahNameArabic: data.surahNameArabic,
                  surahNameLatin: data.surahNameLatin,
                  surahMeaning: data.surahMeaning,
                  qariId: data.qariId,
                  qariName: data.qariName,
                  startAyah: data.ayahs[0]?.number ?? item.startAyah,
                  endAyah: data.ayahs[data.ayahs.length - 1]?.number ?? item.endAyah,
                  ayahs: data.ayahs,
                }
              : item
          )
        );
        await waitNextPaint();
      } catch (err) {
        if (runTokenRef.current !== sessionToken) return;
        const msg = err instanceof Error ? err.message : 'Gagal memuat ayat dari EQuran.id.';
        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'quran_ayah' && item.id === cardId
              ? { ...item, status: 'error', errorMessage: msg }
              : item
          )
        );
      }
    },
    [apiBaseUrl]
  );

  const getOrFetchNeuralTts = useCallback(
    (text: string): Promise<string | null> => {
      const trimmed = text.trim();
      if (!trimmed) return Promise.resolve(null);
      const voice = voiceNameRef.current || 'Puck';
      const cacheKey = `${voice}::${trimmed}`;
      const existing = ttsCacheRef.current.get(cacheKey);
      if (existing) return existing;

      const promise = fetch(`${apiBaseUrl}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: trimmed, voiceName: voice }),
      })
        .then(async (res) => {
          if (!res.ok) {
            ttsCacheRef.current.delete(cacheKey);
            return null;
          }
          const data = (await res.json()) as { dataUrl?: string };
          if (typeof data.dataUrl === 'string') {
            return data.dataUrl;
          }
          ttsCacheRef.current.delete(cacheKey);
          return null;
        })
        .catch(() => {
          ttsCacheRef.current.delete(cacheKey);
          return null;
        });

      ttsCacheRef.current.set(cacheKey, promise);
      return promise;
    },
    [apiBaseUrl]
  );

  const getOrFetchDiagramImage = useCallback(
    (
      prompt: string,
      searchQuery: string | undefined,
      caption: string,
      width: number,
      height: number,
      highlightLabels?: string[]
    ): Promise<{
      dataUrl: string;
      sourceLabel?: string;
      partAnchors?: Record<string, DiagramPartAnchor>;
    } | null> => {
      const labelsSig =
        highlightLabels && highlightLabels.length > 0
          ? `::${highlightLabels.map((l) => normalizePartAnchorKey(l)).sort().join('|')}`
          : '';
      const key = `${(searchQuery || caption || prompt).toLowerCase().trim()}${labelsSig}`;
      const existing = imageCacheRef.current.get(key);
      if (existing) return existing;

      const promise = fetch(`${apiBaseUrl}/api/generate-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, searchQuery, caption, width, height, highlightLabels }),
      })
        .then(async (res) => {
          if (!res.ok) {
            imageCacheRef.current.delete(key);
            return null;
          }
          const data = (await res.json()) as {
            dataUrl?: string;
            sourceLabel?: string;
            partAnchors?: Record<string, DiagramPartAnchor>;
          };
          if (typeof data.dataUrl === 'string') {
            await preloadImageInBrowser(data.dataUrl, 8000);
            return {
              dataUrl: data.dataUrl,
              sourceLabel: data.sourceLabel,
              partAnchors: data.partAnchors,
            };
          }
          imageCacheRef.current.delete(key);
          return null;
        })
        .catch(() => {
          imageCacheRef.current.delete(key);
          return null;
        });

      imageCacheRef.current.set(key, promise);
      return promise;
    },
    [apiBaseUrl]
  );

  const fetchDiagramImage = useCallback(
    async (
      diagramId: string,
      prompt: string,
      searchQuery: string | undefined,
      caption: string,
      width: number,
      height: number,
      sessionToken: number,
      highlightLabels?: string[]
    ) => {
      const data = await getOrFetchDiagramImage(
        prompt,
        searchQuery,
        caption,
        width,
        height,
        highlightLabels
      );
      if (runTokenRef.current !== sessionToken) return;

      if (data?.dataUrl) {
        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'diagram' && item.id === diagramId
              ? {
                  ...item,
                  status: 'ready',
                  imageUrl: data.dataUrl,
                  sourceLabel: data.sourceLabel,
                  partAnchors: data.partAnchors,
                }
              : item
          )
        );
        await waitNextPaint();
      } else {
        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'diagram' && item.id === diagramId
              ? { ...item, status: 'error', errorMessage: 'Gagal memuat ilustrasi diagram.' }
              : item
          )
        );
      }
    },
    [getOrFetchDiagramImage]
  );

  const fetchMathCardSvg = useCallback(
    async (
      mathId: string,
      latex: string,
      title: string | undefined,
      caption: string | undefined,
      accentColor: string | undefined,
      sessionToken: number
    ) => {
      try {
        const res = await fetch(`${apiBaseUrl}/api/render-math`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ latex, title, caption, accentColor }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as { dataUrl: string; width: number; height: number };
        if (runTokenRef.current !== sessionToken) return;

        await preloadImageInBrowser(data.dataUrl, 4000);
        if (runTokenRef.current !== sessionToken) return;

        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'math_card' && item.id === mathId
              ? {
                  ...item,
                  status: 'ready',
                  imageUrl: data.dataUrl,
                  width: data.width,
                  height: data.height,
                }
              : item
          )
        );
        await waitNextPaint();
      } catch (err) {
        if (runTokenRef.current !== sessionToken) return;
        const msg = err instanceof Error ? err.message : 'Gagal merender rumus LaTeX.';
        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'math_card' && item.id === mathId
              ? { ...item, status: 'error', errorMessage: msg }
              : item
          )
        );
      }
    },
    [apiBaseUrl]
  );

  const speakNarrationText = useCallback(
    (
      text: string,
      sessionToken: number,
      onComplete: () => void,
      onAudioStarted?: (realDurationMs: number) => void
    ) => {
      clearStepTimer();
      stopSpeech();

      const clean = text.trim();
      const fallbackDuration = estimateNarrationDurationMs(clean, playbackSpeedRef.current);

      if (isSpeechMutedRef.current || !clean) {
        setIsSynthesizingAudio(false);
        onAudioStarted?.(Math.min(fallbackDuration, 3200));
        stepTimerRef.current = globalThis.setTimeout(() => {
          if (runTokenRef.current === sessionToken) onComplete();
        }, Math.min(fallbackDuration, 3200));
        return;
      }

      const ttsToken = ++ttsRequestTokenRef.current;
      setIsSynthesizingAudio(true);

      let finished = false;
      let startedNotified = false;
      const notifyStarted = (durMs: number) => {
        if (startedNotified || runTokenRef.current !== sessionToken || ttsRequestTokenRef.current !== ttsToken) {
          return;
        }
        startedNotified = true;
        setIsSynthesizingAudio(false);
        onAudioStarted?.(durMs);
      };

      const finishOnce = () => {
        if (finished || runTokenRef.current !== sessionToken) return;
        finished = true;
        setIsAiSpeaking(false);
        if (ttsRequestTokenRef.current === ttsToken) {
          setIsSynthesizingAudio(false);
        }
        clearStepTimer();
        onComplete();
      };

      const speakBrowserFallback = () => {
        if (runTokenRef.current !== sessionToken || ttsRequestTokenRef.current !== ttsToken || finished) return;
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const preferFemale = FEMALE_VOICE_IDS.has(voiceNameRef.current);
          const utterance = new SpeechSynthesisUtterance(clean);
          const voice = pickIndonesianVoice(preferFemale);
          if (voice) {
            utterance.voice = voice;
            utterance.lang = voice.lang;
          } else {
            utterance.lang = 'id-ID';
          }
          utterance.rate = playbackSpeedRef.current;
          utterance.pitch = preferFemale ? 1.06 : 0.92;
          utterance.onstart = () => {
            notifyStarted(fallbackDuration);
          };
          utterance.onend = finishOnce;
          utterance.onerror = finishOnce;
          setIsAiSpeaking(true);
          window.speechSynthesis.speak(utterance);
          // Safety trigger in case a browser doesn't fire utterance.onstart
          window.setTimeout(() => {
            notifyStarted(fallbackDuration);
          }, 180);
          stepTimerRef.current = globalThis.setTimeout(
            finishOnce,
            Math.max(fallbackDuration + 3500, 7000)
          );
        } else {
          notifyStarted(fallbackDuration);
          stepTimerRef.current = globalThis.setTimeout(finishOnce, fallbackDuration);
        }
      };

      void getOrFetchNeuralTts(clean).then((audioDataUrl) => {
        if (runTokenRef.current !== sessionToken || ttsRequestTokenRef.current !== ttsToken || finished) {
          return;
        }
        if (!audioDataUrl) {
          speakBrowserFallback();
          return;
        }

        const audio = new Audio(audioDataUrl);
        audio.playbackRate = playbackSpeedRef.current;
        activeAudioRef.current = audio;
        attachAudioElementToAnalyser(audio);

        audio.onplaying = () => {
          const realMs =
            Number.isFinite(audio.duration) && audio.duration > 0.2
              ? Math.round((audio.duration * 1000) / playbackSpeedRef.current)
              : fallbackDuration;
          notifyStarted(realMs);
        };

        audio.onended = () => {
          detachAudioElementFromAnalyser(audio);
          if (activeAudioRef.current === audio) {
            activeAudioRef.current = null;
          }
          finishOnce();
        };
        audio.onerror = () => {
          detachAudioElementFromAnalyser(audio);
          if (activeAudioRef.current === audio) {
            activeAudioRef.current = null;
          }
          speakBrowserFallback();
        };

        if (isPausedRef.current) {
          setIsSynthesizingAudio(false);
          return;
        }

        setIsAiSpeaking(true);
        audio
          .play()
          .then(() => {
            const realMs =
              Number.isFinite(audio.duration) && audio.duration > 0.2
                ? Math.round((audio.duration * 1000) / playbackSpeedRef.current)
                : fallbackDuration;
            notifyStarted(realMs);
          })
          .catch(() => {
            speakBrowserFallback();
          });
      });
    },
    [clearStepTimer, getOrFetchNeuralTts, stopSpeech]
  );

  const executeStepAtIndex = useCallback(
    (index: number, allSteps: LessonStep[], sessionToken: number) => {
      if (runTokenRef.current !== sessionToken) return;

      const stepExecToken = ++stepExecTokenRef.current;
      clearStepTimer();
      stopSpeech();

      if (index < 0 || index >= allSteps.length) {
        setIsPlaying(false);
        setIsPaused(false);
        return;
      }

      const step = allSteps[index];
      if (!step) return;
      let effectiveNarration = step.narration;

      setCurrentStepIndex(index);
      currentStepIndexRef.current = index;
      setIsPlaying(true);
      setIsPaused(false);
      setIsWaitingChoice(false);
      setIsWaitingSocratic(false);
      waitingSocraticStepIndexRef.current = null;

      // Mark previous handwriting steps as completed immediately
      setItems((prev) =>
        prev.map((item) =>
          item.kind === 'handwriting'
            ? { ...item, isActiveStep: false, instantComplete: true, syncState: 'done' }
            : item
        )
      );

      const action = step.action;
      let shouldPauseForChoice = false;
      let shouldPauseForSocratic = false;
      let activeHandwritingId: string | null = null;
      let activeQuranAutoReciteId: string | null = null;
      let visualReadyPromise: Promise<void> | null = null;
      let visualWaitingMessage = '';
      // Deferred board commit so text, tables, highlights, Socratic cards, and choice cards
      // appear AT THE EXACT MOMENT TTS audio begins playing (never silently ahead of voice!).
      let commitPendingBoardVisual: (() => void) | null = null;
      const isTwoColumn = lessonHasDiagramRef.current;
      const leftColumnX = isTwoColumn ? 60 : 160;
      const rightColumnX = 630;

      switch (action.type) {
        case 'write_handwriting': {
          if (index === 0) setThinkingStage('explore');
          const itemId = action.id || `${step.stepId}-hw`;
          activeHandwritingId = itemId;
          const nonce = ++syncNonceCounterRef.current;

          commitPendingBoardVisual = () => {
            setHighlightBox(null);
            const existing = itemsRef.current.find(
              (i): i is CanvasBoardItem => i.id === itemId && i.kind === 'handwriting'
            );
            const others = itemsRef.current.filter((i) => i.id !== itemId);
            const targetX = existing ? existing.x : leftColumnX;
            const rawY = existing
              ? existing.y
              : Number.isFinite(action.y)
                ? action.y
                : estimateBottomY(others) + 32;
            const safeY = existing ? existing.y : resolveNonOverlappingY(others, targetX, rawY, 24);
            const fontSize = Number.isFinite(action.fontSize) ? action.fontSize : 21;

            setItems([
              ...others,
              {
                kind: 'handwriting',
                id: itemId,
                text: action.text || '',
                x: targetX,
                y: safeY,
                fontSize,
                color: sanitizeInkColor(action.color),
                isBold: Boolean(action.isBold),
                underline: Boolean(action.underline),
                durationMs: 0,
                syncState: 'done',
                syncNonce: nonce,
                isActiveStep: true,
                instantComplete: true,
              },
            ]);

            setCameraFocus({
              x: targetX + 250,
              y: safeY + Math.round(estimateHandwritingHeight(action.text || '', fontSize) / 2),
              zoom: 1,
            });
          };
          break;
        }

        case 'generate_diagram': {
          setHighlightBox(null);
          setThinkingStage((prev) => (prev === 'idle' ? 'explore' : prev));
          const itemId = action.id || `${step.stepId}-diag`;
          const width = Number.isFinite(action.width) ? Math.max(300, action.width) : 440;
          const height = Number.isFinite(action.height) ? Math.max(240, action.height) : 340;
          const existing = itemsRef.current.find(
            (i): i is DiagramCanvasItem => i.id === itemId && i.kind === 'diagram'
          );
          const others = itemsRef.current.filter((i) => i.id !== itemId);
          const x = existing ? existing.x : rightColumnX;
          const rawY = existing ? existing.y : Number.isFinite(action.y) ? action.y : 110;
          const y = existing ? existing.y : resolveNonOverlappingY(others, x, rawY, 28);

          if (!existing) {
            setItems([
              ...others,
              {
                kind: 'diagram',
                id: itemId,
                prompt: action.prompt || step.narration,
                caption: action.caption || '',
                x,
                y,
                width,
                height,
                status: 'loading',
              },
            ]);
          }

          setCameraFocus({
            x: x + width / 2,
            y: y + height / 2,
            zoom: 1.04,
          });

          if (!existing || existing.status !== 'ready') {
            visualWaitingMessage = 'Menyiapkan gambar diagram & titik sorotan presisi…';
            const diagramHighlightLabels = collectHighlightLabelsForDiagram(allSteps, itemId);
            visualReadyPromise = fetchDiagramImage(
              itemId,
              action.prompt || step.narration,
              action.searchQuery,
              action.caption || '',
              width,
              height,
              sessionToken,
              diagramHighlightLabels
            );
          }
          break;
        }

        case 'render_math': {
          setHighlightBox(null);
          setThinkingStage((prev) => (prev === 'idle' ? 'explore' : prev));
          const itemId = action.id || `${step.stepId}-math`;
          const existing = itemsRef.current.find(
            (i): i is MathCardCanvasItem => i.id === itemId && i.kind === 'math_card'
          );
          const others = itemsRef.current.filter((i) => i.id !== itemId);
          const targetX = existing ? existing.x : leftColumnX;
          const rawY = existing
            ? existing.y
            : Number.isFinite(action.y)
              ? action.y
              : estimateBottomY(others) + 32;
          const safeY = existing ? existing.y : resolveNonOverlappingY(others, targetX, rawY, 26);

          if (!existing) {
            setItems([
              ...others,
              {
                kind: 'math_card',
                id: itemId,
                title: action.title,
                latex: action.latex || '',
                caption: action.caption,
                x: targetX,
                y: safeY,
                width: 440,
                height: 150,
                status: 'loading',
              },
            ]);
          }

          setCameraFocus({
            x: targetX + 230,
            y: safeY + 85,
            zoom: 1.04,
          });

          if (!existing || existing.status !== 'ready') {
            visualWaitingMessage = 'Menyiapkan tampilan rumus sebelum menjelaskan…';
            visualReadyPromise = fetchMathCardSvg(
              itemId,
              action.latex || '',
              action.title,
              action.caption,
              action.color,
              sessionToken
            );
          }
          break;
        }

        case 'draw_table': {
          setThinkingStage('discover');
          const itemId = action.id || `${step.stepId}-tbl`;
          const headers = Array.isArray(action.headers) ? action.headers : [];
          const rows = Array.isArray(action.rows) ? action.rows : [];

          commitPendingBoardVisual = () => {
            setHighlightBox(null);
            const existing = itemsRef.current.find((i) => i.id === itemId && i.kind === 'table');
            const others = itemsRef.current.filter((i) => i.id !== itemId);
            const targetX = existing ? existing.x : leftColumnX;
            const rawY = existing
              ? existing.y
              : Number.isFinite(action.y)
                ? action.y
                : estimateBottomY(others) + 36;
            const safeY = existing ? existing.y : resolveNonOverlappingY(others, targetX, rawY, 28);

            setItems([
              ...others,
              {
                kind: 'table',
                id: itemId,
                title: action.title || '',
                headers,
                rows,
                x: targetX,
                y: safeY,
              },
            ]);

            setCameraFocus({
              x: targetX + 260,
              y: safeY + 75 + rows.length * 22,
              zoom: 0.98,
            });
          };
          break;
        }

        case 'quran_ayah': {
          setHighlightBox(null);
          setThinkingStage((prev) => (prev === 'idle' ? 'explore' : prev));
          const itemId = action.id || `${step.stepId}-quran`;
          const surahNum = Number.isFinite(action.surah)
            ? Math.max(1, Math.min(114, Math.round(action.surah)))
            : 1;
          const startAyah = Number.isFinite(action.ayah) ? Math.max(1, Math.round(action.ayah)) : 1;
          const endAyah =
            typeof action.endAyah === 'number' && Number.isFinite(action.endAyah)
              ? Math.max(startAyah, Math.round(action.endAyah))
              : startAyah;
          const qariId = action.qari || '05';

          const existing = itemsRef.current.find(
            (i): i is QuranAyahCanvasItem => i.id === itemId && i.kind === 'quran_ayah'
          );
          const others = itemsRef.current.filter((i) => i.id !== itemId);
          // Place Quran card in right column on 2-col desktop so student can view it alongside Tajwid/Socratic cards!
          const targetX = existing ? existing.x : rightColumnX;
          const rawY = existing
            ? existing.y
            : typeof action.y === 'number' && Number.isFinite(action.y)
              ? action.y
              : 110;
          const safeY = existing ? existing.y : resolveNonOverlappingY(others, targetX, rawY, 32);

          if (!existing) {
            setItems([
              ...others,
              {
                kind: 'quran_ayah',
                id: itemId,
                surahNumber: surahNum,
                startAyah,
                endAyah,
                qariId,
                highlightNote: action.highlightNote,
                tajwidHighlights: action.tajwidHighlights,
                mufrodat: action.mufrodat,
                ayahs: [],
                status: 'loading',
                x: targetX,
                y: safeY,
              },
            ]);
          }

          setCameraFocus({
            x: targetX + 270,
            y: safeY + 150,
            zoom: 0.98,
          });

          // Always recite Quran ayah audio first before AI narration so student hears authentic Qari recitation
          activeQuranAutoReciteId = itemId;

          if (!existing || existing.status !== 'ready') {
            visualWaitingMessage = 'Memuat ayat Al-Qur’an & audio qari dari EQuran.id…';
            visualReadyPromise = fetchQuranAyahCard(
              itemId,
              surahNum,
              startAyah,
              endAyah,
              qariId,
              sessionToken
            );
          }
          break;
        }

        case 'highlight_box': {
          setThinkingStage('discover');
          commitPendingBoardVisual = () => {
            // Resolve highlight box by exact element ID first so it NEVER floats over blank canvas!
            const targetItem =
              (action.targetId
                ? itemsRef.current.find((i) => i.id === action.targetId)
                : undefined) ??
              [...itemsRef.current]
                .reverse()
                .find(
                  (i) =>
                    i.kind === 'diagram' ||
                    i.kind === 'math_card' ||
                    i.kind === 'quran_ayah' ||
                    i.kind === 'table' ||
                    i.kind === 'handwriting'
                );

            let hlRect: { targetX: number; targetY: number; width: number; height: number };
            let matchedIndices: number[] | undefined;
            let isNonContiguous = false;

            if (targetItem) {
              const visionAnchor =
                targetItem.kind === 'diagram'
                  ? findMatchingDiagramAnchor(targetItem.partAnchors, action.label)
                  : null;
              if (targetItem.kind === 'diagram' && visionAnchor) {
                hlRect = mapBox2dToCanvasRect(targetItem, visionAnchor.box2d);
              } else if (targetItem.kind === 'handwriting') {
                const lines = targetItem.text
                  .replace(/\\r\\n/g, '\n')
                  .replace(/\\n/g, '\n')
                  .replace(/\r\n/g, '\n')
                  .split('\n');
                const hits = findMatchingLineIndices(
                  lines,
                  action.matchText,
                  action.label,
                  step.narration
                );
                if (hits.length > 0) {
                  matchedIndices = hits;
                  isNonContiguous = !isContiguousIndexRange(hits);
                  const measuredRange = measureMatchedChildRangeRect(
                    targetItem.id,
                    targetItem.x,
                    targetItem.y,
                    'data-hw-line-index',
                    hits
                  );
                  hlRect = measuredRange ?? applyHighlightRegion(computeItemBox(targetItem), action.region);
                } else {
                  hlRect = applyHighlightRegion(computeItemBox(targetItem), action.region);
                }
              } else if (targetItem.kind === 'table') {
                const rowTexts = targetItem.rows.map((r) => r.join(' '));
                const hits = findMatchingLineIndices(
                  rowTexts,
                  action.matchText,
                  action.label,
                  step.narration
                );
                if (hits.length > 0) {
                  matchedIndices = hits;
                  isNonContiguous = !isContiguousIndexRange(hits);
                  const measuredRange = measureMatchedChildRangeRect(
                    targetItem.id,
                    targetItem.x,
                    targetItem.y,
                    'data-table-row-index',
                    hits
                  );
                  hlRect = measuredRange ?? applyHighlightRegion(computeItemBox(targetItem), action.region);
                } else {
                  hlRect = applyHighlightRegion(computeItemBox(targetItem), action.region);
                }
              } else {
                hlRect = applyHighlightRegion(computeItemBox(targetItem), action.region);
              }
            } else {
              hlRect = {
                targetX: Number.isFinite(action.targetX) ? Number(action.targetX) : leftColumnX,
                targetY: Number.isFinite(action.targetY) ? Number(action.targetY) : 80,
                width: Number.isFinite(action.width) ? Math.max(80, Number(action.width)) : 320,
                height: Number.isFinite(action.height) ? Math.max(60, Number(action.height)) : 160,
              };
            }

            setHighlightBox({
              id: `${step.stepId}-hl-${Date.now()}`,
              ...hlRect,
              label: action.label,
              targetItemId: targetItem?.id,
              matchedIndices,
              isNonContiguous,
            });

            setCameraFocus({
              x: hlRect.targetX + hlRect.width / 2,
              y: hlRect.targetY + hlRect.height / 2,
              zoom: 1.06,
            });
          };
          break;
        }

        case 'socratic_prompt': {
          // If the student asked to switch to Direct Mode ("jangan tanya terus"), do NOT interrupt
          // with another Socratic quiz pause — show the key summary straight on the board and keep flowing!
          if (skipRemainingSocraticRef.current) {
            const directSummary =
              action.revealSummary ||
              action.targetConcept ||
              step.narration;
            const summaryId = `${step.stepId}-direct-summary`;
            commitPendingBoardVisual = () => {
              setHighlightBox(null);
              const others = itemsRef.current.filter((i) => i.id !== summaryId);
              const targetX = leftColumnX;
              const safeY = resolveNonOverlappingY(others, targetX, estimateBottomY(others) + 28, 24);
              setItems([
                ...others,
                {
                  kind: 'handwriting',
                  id: summaryId,
                  text: `Inti Penting:\n${directSummary}`,
                  x: targetX,
                  y: safeY,
                  fontSize: 20,
                  color: '#059669',
                  isBold: false,
                  underline: false,
                  durationMs: 1200,
                  syncState: 'done',
                  syncNonce: ++syncNonceCounterRef.current,
                  isActiveStep: true,
                  instantComplete: true,
                },
              ]);
              setCameraFocus({ x: targetX + 240, y: safeY + 70, zoom: 1 });
            };
            effectiveNarration = directSummary;
            break;
          }

          shouldPauseForSocratic = true;
          waitingSocraticStepIndexRef.current = index;
          const promptType = normalizePromptType(action.promptType);
          setThinkingStage(promptType === 'prediction' ? 'predict' : 'mastery');

          const itemId = action.id || `${step.stepId}-soc-${Date.now()}`;
          const hints = Array.isArray(action.hints)
            ? action.hints.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
            : [];
          const quickHypotheses = Array.isArray(action.quickHypotheses)
            ? action.quickHypotheses.filter(
                (h): h is string => typeof h === 'string' && h.trim().length > 0
              )
            : [];

          commitPendingBoardVisual = () => {
            setHighlightBox(null);
            const existing = itemsRef.current.find(
              (i): i is SocraticCardCanvasItem => i.id === itemId && i.kind === 'socratic_card'
            );

            if (existing) {
              setCameraFocus({
                x: existing.x + 250,
                y: existing.y + 145,
                zoom: 0.98,
              });
              return;
            }

            const targetX = leftColumnX;
            const rawY =
              typeof action.y === 'number' && Number.isFinite(action.y)
                ? action.y
                : estimateBottomY(itemsRef.current) + 36;
            const safeY = resolveNonOverlappingY(itemsRef.current, targetX, rawY, 28);

            const socraticCard: SocraticCardCanvasItem = {
              kind: 'socratic_card',
              id: itemId,
              promptType,
              question: action.question || step.narration,
              targetConcept: action.targetConcept || action.question || step.narration,
              hints,
              quickHypotheses,
              revealSummary:
                action.revealSummary ||
                action.targetConcept ||
                'Yuk kita lanjutkan ke langkah berikutnya untuk melihat pembuktiannya!',
              x: targetX,
              y: safeY,
              revealedHintsCount: 0,
              attempts: [],
              maxAttempts: promptType === 'prediction' ? 2 : 3,
              isEvaluating: false,
              isResolved: false,
            };

            setItems((prev) => [...prev.filter((i) => i.id !== itemId), socraticCard]);
            setCameraFocus({
              x: targetX + 250,
              y: safeY + 145,
              zoom: 0.98,
            });
          };
          break;
        }

        case 'show_choice_card': {
          // Adaptive Mastery Gate: before finishing with the choice card, if any concept
          // still needs reinforcement, automatically run 1 short Remedial Teach-Back check!
          if (
            !skipRemainingSocraticRef.current &&
            !remedialInjectedForBatchRef.current &&
            weakConceptsRef.current.length > 0
          ) {
            const weak = weakConceptsRef.current.shift()!;
            remedialInjectedForBatchRef.current = true;
            shouldPauseForSocratic = true;
            // Resume right back to this show_choice_card index after remedial finishes
            waitingSocraticStepIndexRef.current = index - 1;
            setThinkingStage('mastery');

            const remedialId = `${step.stepId}-remedial-${Date.now().toString(36)}`;
            const remedialNarration = `Sebelum selesai, yuk kita cek ulang sebentar biar konsep tadi makin nempel! Coba jawab pakai bahasamu sendiri: ${weak.question}`;

            let remedialRevealed = false;
            const revealRemedialCard = () => {
              if (
                remedialRevealed ||
                runTokenRef.current !== sessionToken ||
                stepExecTokenRef.current !== stepExecToken
              ) {
                return;
              }
              remedialRevealed = true;
              setHighlightBox(null);
              const targetX = leftColumnX;
              const rawY = estimateBottomY(itemsRef.current) + 40;
              const safeY = resolveNonOverlappingY(itemsRef.current, targetX, rawY, 32);

              const remedialCard: SocraticCardCanvasItem = {
                kind: 'socratic_card',
                id: remedialId,
                promptType: 'feynman',
                isRemedial: true,
                question: `Cek Ulang Singkat: ${weak.question}`,
                targetConcept: weak.targetConcept,
                hints: weak.hints,
                quickHypotheses: [],
                revealSummary: weak.revealSummary,
                x: targetX,
                y: safeY,
                revealedHintsCount: 0,
                attempts: [],
                maxAttempts: 3,
                isEvaluating: false,
                isResolved: false,
              };

              setItems((prev) => [...prev, remedialCard]);
              setCameraFocus({
                x: targetX + 250,
                y: safeY + 145,
                zoom: 0.98,
              });
              setSubtitle(remedialNarration);
            };

            speakNarrationText(
              remedialNarration,
              sessionToken,
              () => {
                revealRemedialCard();
                if (runTokenRef.current !== sessionToken || stepExecTokenRef.current !== stepExecToken) {
                  return;
                }
                setIsWaitingSocratic(true);
                setIsPlaying(false);
                setResponsePromptSeq((s) => s + 1);
              },
              () => {
                revealRemedialCard();
              }
            );
            return;
          }

          setThinkingStage('mastery');
          shouldPauseForChoice = true;
          const itemId = action.id || `${step.stepId}-choice-${Date.now()}`;
          const options = Array.isArray(action.options) ? action.options : [];

          commitPendingBoardVisual = () => {
            setHighlightBox(null);
            const existing = itemsRef.current.find(
              (i) => i.id === itemId && i.kind === 'choice_card'
            );
            if (existing) {
              setCameraFocus({
                x: existing.x + 250,
                y: existing.y + 110,
                zoom: 0.96,
              });
              return;
            }

            const computedX = leftColumnX;
            const rawY =
              typeof action.y === 'number' && Number.isFinite(action.y)
                ? action.y
                : estimateBottomY(itemsRef.current) + 50;
            const computedY = resolveNonOverlappingY(itemsRef.current, computedX, rawY, 32);

            setItems((prev) => [
              ...prev.filter((i) => i.id !== itemId),
              {
                kind: 'choice_card',
                id: itemId,
                question: action.question || 'Apa yang ingin kamu pelajari selanjutnya?',
                options,
                x: computedX,
                y: computedY,
              },
            ]);
            setCameraFocus({
              x: computedX + 250,
              y: computedY + 110,
              zoom: 0.96,
            });
          };
          break;
        }
      }

      const proceedToNextStep = () => {
        if (runTokenRef.current !== sessionToken || stepExecTokenRef.current !== stepExecToken) {
          return;
        }
        if (isPausedRef.current) {
          pendingResumeNextIndexRef.current = index + 1;
          return;
        }
        if (shouldPauseForSocratic) {
          setIsWaitingSocratic(true);
          setIsPlaying(false);
          setResponsePromptSeq((s) => s + 1);
          return;
        }
        if (shouldPauseForChoice) {
          setIsWaitingChoice(true);
          setIsPlaying(false);
          setResponsePromptSeq((s) => s + 1);
          return;
        }
        if (index + 1 < allSteps.length) {
          stepTimerRef.current = globalThis.setTimeout(() => {
            executeStepAtIndex(index + 1, allSteps, sessionToken);
          }, 550);
        } else {
          setIsPlaying(false);
        }
      };

      let stepVisualRevealed = false;
      const revealStepVisual = () => {
        if (
          stepVisualRevealed ||
          runTokenRef.current !== sessionToken ||
          stepExecTokenRef.current !== stepExecToken
        ) {
          return;
        }
        stepVisualRevealed = true;
        commitPendingBoardVisual?.();
        setSubtitle(effectiveNarration);
      };

      const advanceAfterStep = () => {
        if (runTokenRef.current !== sessionToken || stepExecTokenRef.current !== stepExecToken) {
          return;
        }
        revealStepVisual();
        if (activeHandwritingId) {
          const hwId = activeHandwritingId;
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'handwriting' && item.id === hwId
                ? { ...item, syncState: 'done', instantComplete: true }
                : item
            )
          );
        }

        // For PAI Quran cards: ALWAYS recite authentic Qari audio per ayah after AI intro
        // and WAIT until all ayahs finish reciting before moving to the next step!
        if (activeQuranAutoReciteId && !isSpeechMutedRef.current) {
          if (isPausedRef.current) {
            pendingResumeNextIndexRef.current = index;
            return;
          }
          const qCard = itemsRef.current.find(
            (item): item is QuranAyahCanvasItem =>
              item.kind === 'quran_ayah' && item.id === activeQuranAutoReciteId
          );
          if (qCard && qCard.status === 'ready' && qCard.ayahs.length > 0) {
            setSubtitle(
              `Mendengarkan murattal QS. ${qCard.surahNameLatin || qCard.surahNumber} (${qCard.qariName || 'Qari'})…`
            );
            stepTimerRef.current = globalThis.setTimeout(() => {
              if (
                runTokenRef.current !== sessionToken ||
                stepExecTokenRef.current !== stepExecToken ||
                isPausedRef.current
              ) {
                return;
              }
              playQuranAyahSequence(qCard.id, qCard.ayahs, qCard.qariId, () => {
                if (
                  runTokenRef.current !== sessionToken ||
                  stepExecTokenRef.current !== stepExecToken
                ) {
                  return;
                }
                proceedToNextStep();
              });
            }, 300);
            return;
          }
        }

        proceedToNextStep();
      };

      // Prefetch current step audio (especially while waiting on diagram/math/quran) and immediate next step
      if (!isSpeechMutedRef.current) {
        if (visualReadyPromise && effectiveNarration) {
          void getOrFetchNeuralTts(effectiveNarration);
        }
        const next1 = allSteps[index + 1];
        if (next1?.narration) void getOrFetchNeuralTts(next1.narration);
      }

      const onAudioStarted = (realDurationMs: number) => {
        revealStepVisual();
        if (activeHandwritingId) {
          const hwId = activeHandwritingId;
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'handwriting' && item.id === hwId
                ? {
                    ...item,
                    syncState: 'typing',
                    durationMs: Math.max(900, Math.round(realDurationMs * 0.92)),
                  }
                : item
            )
          );
        }
      };

      const beginStepAudio = () => {
        if (
          runTokenRef.current !== sessionToken ||
          stepExecTokenRef.current !== stepExecToken
        ) {
          return;
        }
        if (isPausedRef.current) {
          pendingResumeNextIndexRef.current = index;
          return;
        }
        speakNarrationText(effectiveNarration, sessionToken, advanceAfterStep, onAudioStarted);
      };

      if (visualReadyPromise) {
        setSubtitle(visualWaitingMessage || 'Menyiapkan visual papan tulis…');
        const safetyTimeout = new Promise<void>((resolve) => {
          window.setTimeout(resolve, 18000);
        });
        void Promise.race([visualReadyPromise, safetyTimeout]).then(beginStepAudio);
      } else {
        beginStepAudio();
      }
    },
    [
      clearStepTimer,
      fetchDiagramImage,
      fetchMathCardSvg,
      fetchQuranAyahCard,
      getOrFetchNeuralTts,
      playQuranAyahSequence,
      speakNarrationText,
      stopSpeech,
    ]
  );

  const requestLesson = useCallback(
    async (prompt: string, appendToExisting: boolean, forceRefresh = false) => {
      const trimmed = prompt.trim();
      if (!trimmed) return;

      clearStepTimer();
      stopSpeech();
      setError(null);
      setIsLoadingLesson(true);
      setIsWaitingChoice(false);
      setIsWaitingSocratic(false);
      setAwaitingCasualReply(false);
      setIsPaused(false);
      setIsFollowingTutor(true);
      pendingResumeNextIndexRef.current = null;
      waitingSocraticStepIndexRef.current = null;
      skipRemainingSocraticRef.current = false;

      const sessionToken = runTokenRef.current + 1;
      runTokenRef.current = sessionToken;

      remedialInjectedForBatchRef.current = false;
      let startY = 60;
      if (appendToExisting) {
        setHighlightBox(null);
        startY = estimateBottomY(itemsRef.current) + 96;
      } else {
        sessionIdRef.current = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        lastRootPromptRef.current = trimmed;
        weakConceptsRef.current = [];
        masteredConceptsRef.current = [];
        conversationHistoryRef.current = [];
        showsCriticalThinkingRef.current = false;
        setItems([]);
        setHighlightBox(null);
        setSteps([]);
        setCurrentStepIndex(-1);
        setThinkingStage('idle');
        setArchetype(null);
        setIsFromCache(false);
        topicsHistoryRef.current = [];
      }

      const sessionContextPayload = appendToExisting ? buildSessionContext(null) : undefined;
      appendConversationTurn('student', 'lesson', trimmed);
      setSubtitle(`Menyusun rencana papan tulis untuk "${trimmed}"…`);

      try {
        const res = await fetch(`${apiBaseUrl}/api/generate-lesson`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: trimmed,
            startY,
            teachingStyle: teachingStyleRef.current,
            forceRefresh,
            isContinuation: appendToExisting,
            previousTopics: appendToExisting ? topicsHistoryRef.current : [],
            sessionContext: sessionContextPayload,
            sessionId: sessionIdRef.current,
          }),
        });

        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) errMsg = errJson.error;
          } catch {
            // Keep HTTP status
          }
          throw new Error(errMsg);
        }

        const plan = (await res.json()) as LessonPlan;
        if (runTokenRef.current !== sessionToken) return;

        // Namespace every element ID & targetId per lesson batch so continuation lessons
        // NEVER collide with old IDs (hw-1, soc-1, quran-1, choice-1, etc.) on the board!
        const batchPrefix = `b${sessionToken}-${Date.now().toString(36)}`;
        const liveStartY = appendToExisting ? estimateBottomY(itemsRef.current) + 96 : 60;
        const idMap = new Map<string, string>();

        plan.steps.forEach((s, idx) => {
          const act = s.action;
          if (act.type !== 'highlight_box') {
            const rawId =
              typeof act.id === 'string' && act.id.trim()
                ? act.id.trim()
                : `${act.type}-${idx + 1}`;
            idMap.set(rawId, `${batchPrefix}-${rawId}`);
          }
        });

        const normalizedSteps: LessonStep[] = plan.steps.map((s, idx) => {
          const stepId = `${batchPrefix}-${s.stepId || `step-${idx + 1}`}`;
          const act = s.action;

          if (act.type === 'highlight_box') {
            const rawTarget = act.targetId?.trim();
            const mappedTarget = rawTarget
              ? idMap.get(rawTarget) ?? `${batchPrefix}-${rawTarget}`
              : undefined;
            const shiftedY =
              appendToExisting &&
              typeof act.targetY === 'number' &&
              Number.isFinite(act.targetY) &&
              act.targetY < liveStartY
                ? liveStartY + Math.max(0, act.targetY - 60)
                : act.targetY;
            return {
              ...s,
              stepId,
              action: {
                ...act,
                targetId: mappedTarget,
                targetY: shiftedY,
              },
            };
          }

          const rawId =
            typeof act.id === 'string' && act.id.trim()
              ? act.id.trim()
              : `${act.type}-${idx + 1}`;
          const namespacedId = idMap.get(rawId) ?? `${batchPrefix}-${rawId}`;

          let nextY = act.y;
          if (appendToExisting) {
            if (typeof nextY === 'number' && Number.isFinite(nextY)) {
              if (nextY < liveStartY) {
                nextY = liveStartY + Math.max(0, nextY - 60);
              }
            } else {
              nextY = liveStartY + idx * 120;
            }
          }

          return {
            ...s,
            stepId,
            action: {
              ...act,
              id: namespacedId,
              y: nextY,
            } as LessonStep['action'],
          };
        });

        topicsHistoryRef.current = [...topicsHistoryRef.current, plan.topicTitle || trimmed];
        appendConversationTurn(
          'tutor',
          'lesson',
          `Menjelaskan materi: ${plan.topicTitle || trimmed}`
        );
        setTopicTitle(plan.topicTitle || trimmed);
        setArchetype(plan.archetype ?? null);
        setIsFromCache(Boolean(plan.fromCache));
        const hasRightColVisual = normalizedSteps.some(
          (s) => s.action.type === 'generate_diagram' || s.action.type === 'quran_ayah'
        );
        lessonHasDiagramRef.current = hasRightColVisual;
        setSteps(normalizedSteps);
        stepsRef.current = normalizedSteps;
        setIsLoadingLesson(false);

        // Immediately prefetch any diagram steps in the lesson so they appear instantaneously!
        for (const s of normalizedSteps) {
          if (s.action.type === 'generate_diagram') {
            const diagId = s.action.id || `${s.stepId}-diag`;
            const diagLabels = collectHighlightLabelsForDiagram(normalizedSteps, diagId);
            void getOrFetchDiagramImage(
              s.action.prompt || s.narration,
              s.action.searchQuery,
              s.action.caption || '',
              Number.isFinite(s.action.width) ? Math.max(280, s.action.width) : 440,
              Number.isFinite(s.action.height) ? Math.max(220, s.action.height) : 340,
              diagLabels
            );
          }
        }

        executeStepAtIndex(0, normalizedSteps, sessionToken);
      } catch (err) {
        if (runTokenRef.current !== sessionToken) return;
        const msg = err instanceof Error ? err.message : 'Gagal menghubungi server tutor.';
        setError(msg);
        setIsLoadingLesson(false);
        setIsPlaying(false);
        setSubtitle('');
      }
    },
    [
      apiBaseUrl,
      appendConversationTurn,
      buildSessionContext,
      clearStepTimer,
      executeStepAtIndex,
      getOrFetchDiagramImage,
      stopSpeech,
    ]
  );

  const startTopic = useCallback(
    async (prompt: string, forceRefresh = false) => {
      await requestLesson(prompt, false, forceRefresh);
    },
    [requestLesson]
  );

  const logClientLearningEvent = useCallback(
    (
      type:
        | 'socratic_hint_opened'
        | 'socratic_revealed'
        | 'socratic_repeat_requested'
        | 'socratic_retried'
        | 'choice_selected'
        | 'student_step_skipped'
        | 'student_step_replayed'
        | 'student_abandoned_lesson'
        | 'voice_dropped_or_cancelled',
      payload: {
        studentInput?: string;
        aiResponse?: string;
        meta?: Record<string, unknown>;
      }
    ) => {
      void fetch(`${apiBaseUrl}/api/learning-logs/event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          type,
          topic: topicTitleRef.current || undefined,
          ...payload,
        }),
      }).catch(() => {
        // Non-blocking telemetry
      });
    },
    [apiBaseUrl]
  );

  const regenerateCurrentTopic = useCallback(async () => {
    const prompt = lastRootPromptRef.current || topicTitleRef.current;
    if (!prompt) return;
    if (itemsRef.current.length > 0) {
      logClientLearningEvent('student_abandoned_lesson', {
        studentInput: 'Klik Refresh / Susun Ulang Materi',
        aiResponse: subtitleRef.current || undefined,
        meta: {
          trigger: 'regenerate',
          stepNumber: currentStepIndexRef.current + 1,
          totalSteps: stepsRef.current.length,
        },
      });
    }
    await requestLesson(prompt, false, true);
  }, [logClientLearningEvent, requestLesson]);

  const logVoiceDropped = useCallback(
    (text: string, reason: string) => {
      const clean = text.trim();
      if (!clean) return;
      logClientLearningEvent('voice_dropped_or_cancelled', {
        studentInput: clean,
        meta: { reason },
      });
    },
    [logClientLearningEvent]
  );

  const submitStudentFeedback = useCallback(
    async (payload: { rating: 'up' | 'down'; category?: string; comment?: string }) => {
      const lastStudentTurn = [...conversationHistoryRef.current]
        .reverse()
        .find((t) => t.role === 'student')?.text;
      try {
        await fetch(`${apiBaseUrl}/api/learning-logs/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: sessionIdRef.current,
            rating: payload.rating,
            category: payload.category,
            comment: payload.comment,
            topic: topicTitleRef.current || undefined,
            lastStudentInput: lastStudentTurn,
            lastAiResponse: subtitleRef.current || undefined,
            stepNumber:
              currentStepIndexRef.current >= 0 ? currentStepIndexRef.current + 1 : undefined,
            totalSteps: stepsRef.current.length || undefined,
          }),
        });
      } catch {
        // Non-blocking feedback
      }
    },
    [apiBaseUrl]
  );

  const selectChoiceOption = useCallback(
    async (cardId: string, option: ChoiceOption, rawStudentInput?: string) => {
      appendConversationTurn('student', 'choice', rawStudentInput || option.label);
      logClientLearningEvent('choice_selected', {
        studentInput: rawStudentInput || option.label,
        aiResponse: option.label,
        meta: {
          selectedLabel: option.label,
          nextPrompt: option.nextPrompt,
          triggeredByVoiceOrText: Boolean(rawStudentInput),
        },
      });
      setItems((prev) =>
        prev.map((item) =>
          item.kind === 'choice_card' && item.id === cardId
            ? { ...item, selectedOptionLabel: option.label }
            : item
        )
      );
      await requestLesson(option.nextPrompt, true);
    },
    [appendConversationTurn, logClientLearningEvent, requestLesson]
  );

  const resumeAfterSocratic = useCallback(
    (sessionToken: number) => {
      if (runTokenRef.current !== sessionToken) return;
      const waitingIdx = waitingSocraticStepIndexRef.current;
      waitingSocraticStepIndexRef.current = null;
      setIsWaitingSocratic(false);
      setThinkingStage('discover');

      if (waitingIdx !== null && waitingIdx + 1 < stepsRef.current.length) {
        stepTimerRef.current = globalThis.setTimeout(() => {
          executeStepAtIndex(waitingIdx + 1, stepsRef.current, sessionToken);
        }, 500);
      } else {
        setIsPlaying(false);
      }
    },
    [executeStepAtIndex]
  );

  const focusSocraticBottom = useCallback((cardId: string) => {
    if (typeof window === 'undefined') return;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const card = itemsRef.current.find(
          (i): i is SocraticCardCanvasItem => i.kind === 'socratic_card' && i.id === cardId
        );
        if (!card) return;
        const box = computeItemBox(card);
        setIsFollowingTutor(true);
        setCameraFocus({
          x: box.x + box.w / 2,
          y: box.y + Math.max(145, box.h - 145),
          zoom: 0.98,
        });
      });
    });
  }, []);

  const revealSocraticHint = useCallback(
    (cardId: string) => {
      const target = itemsRef.current.find(
        (item): item is SocraticCardCanvasItem => item.kind === 'socratic_card' && item.id === cardId
      );
      if (!target || target.isResolved) return;
      const nextCount = Math.min(target.hints.length, target.revealedHintsCount + 1);
      const hintText = target.hints[nextCount - 1];

      logClientLearningEvent('socratic_hint_opened', {
        studentInput: `Minta petunjuk #${nextCount}`,
        aiResponse: hintText || '',
        meta: {
          question: target.question,
          hintNumber: nextCount,
          totalHints: target.hints.length,
        },
      });

      let hintRevealed = false;
      const revealHintOnCard = () => {
        if (hintRevealed) return;
        hintRevealed = true;
        if (hintText) {
          setSubtitle(`Petunjuk ${nextCount}: ${hintText}`);
        }
        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'socratic_card' && item.id === cardId
              ? { ...item, revealedHintsCount: nextCount }
              : item
          )
        );
        focusSocraticBottom(cardId);
      };

      if (hintText) {
        speakNarrationText(
          `Petunjuknya begini: ${hintText}`,
          runTokenRef.current,
          () => {
            revealHintOnCard();
            setResponsePromptSeq((s) => s + 1);
          },
          () => {
            revealHintOnCard();
          }
        );
      } else {
        revealHintOnCard();
      }
    },
    [focusSocraticBottom, logClientLearningEvent, speakNarrationText]
  );

  const focusDiagramPartByLabel = useCallback(
    async (partLabel: string, sessionToken: number) => {
      const cleanLabel = partLabel.trim();
      if (!cleanLabel) return;
      const latestDiagram = [...itemsRef.current]
        .reverse()
        .find((i): i is DiagramCanvasItem => i.kind === 'diagram' && i.status === 'ready');
      if (!latestDiagram) return;

      let anchor = findMatchingDiagramAnchor(latestDiagram.partAnchors, cleanLabel);

      // If this part wasn't grounded yet, ask backend Vision Grounder (reuses cached image, 1 fast Vision call)
      if (!anchor) {
        const fetched = await getOrFetchDiagramImage(
          latestDiagram.prompt,
          undefined,
          latestDiagram.caption,
          latestDiagram.width,
          latestDiagram.height,
          [cleanLabel]
        );
        if (runTokenRef.current !== sessionToken) return;
        if (fetched?.partAnchors) {
          const merged = { ...(latestDiagram.partAnchors ?? {}), ...fetched.partAnchors };
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'diagram' && item.id === latestDiagram.id
                ? { ...item, partAnchors: merged }
                : item
            )
          );
          anchor = findMatchingDiagramAnchor(merged, cleanLabel);
        }
      }

      if (runTokenRef.current !== sessionToken) return;
      const rect = anchor
        ? mapBox2dToCanvasRect(latestDiagram, anchor.box2d)
        : applyHighlightRegion(computeItemBox(latestDiagram), 'full');

      setHighlightBox({
        id: `live-hl-${Date.now()}`,
        ...rect,
        label: cleanLabel,
      });
      setCameraFocus({
        x: rect.targetX + rect.width / 2,
        y: rect.targetY + rect.height / 2,
        zoom: 1.08,
      });
    },
    [getOrFetchDiagramImage]
  );

  const revealSocraticAndContinue = useCallback(
    (cardId: string, spokenOverride?: string) => {
      const target = itemsRef.current.find(
        (item): item is SocraticCardCanvasItem => item.kind === 'socratic_card' && item.id === cardId
      );
      if (!target || target.isResolved) return;

      const sessionToken = runTokenRef.current;
      const summary = target.revealSummary;
      const spokenText = spokenOverride?.trim() || summary;

      logClientLearningEvent('socratic_revealed', {
        studentInput: 'Buka Penjelasan',
        aiResponse: spokenText,
        meta: {
          promptType: target.promptType,
          question: target.question,
          targetConcept: target.targetConcept,
          attemptsCount: target.attempts.length,
        },
      });

      if (
        target.promptType !== 'prediction' &&
        !target.isRemedial &&
        !weakConceptsRef.current.some((w) => w.targetConcept === target.targetConcept)
      ) {
        weakConceptsRef.current.push({
          cardId: target.id,
          question: target.question,
          targetConcept: target.targetConcept,
          revealSummary: target.revealSummary,
          hints: target.hints,
        });
      }

      let summaryRevealed = false;
      const revealSummaryOnCard = () => {
        if (summaryRevealed || runTokenRef.current !== sessionToken) return;
        summaryRevealed = true;
        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'socratic_card' && item.id === cardId
              ? { ...item, isResolved: true, masteryStatus: 'needs_review', takeaway: summary }
              : item
          )
        );
        setSubtitle(spokenText);
      };

      speakNarrationText(
        spokenText,
        sessionToken,
        () => {
          revealSummaryOnCard();
          resumeAfterSocratic(sessionToken);
        },
        () => {
          revealSummaryOnCard();
        }
      );
    },
    [logClientLearningEvent, resumeAfterSocratic, speakNarrationText]
  );

  const submitSocraticAnswer = useCallback(
    async (cardId: string, answer: string) => {
      const trimmed = answer.trim();
      if (!trimmed) return;

      const target = itemsRef.current.find(
        (item): item is SocraticCardCanvasItem => item.kind === 'socratic_card' && item.id === cardId
      );
      if (!target || target.isResolved || target.isEvaluating) return;

      const sessionToken = runTokenRef.current;
      stepExecTokenRef.current += 1;
      stopSpeech();
      clearStepTimer();

      setItems((prev) =>
        prev.map((item) =>
          item.kind === 'socratic_card' && item.id === cardId
            ? { ...item, isEvaluating: true }
            : item
        )
      );
      setSubtitle('Kak Arin sedang menyimak penalaranmu…');
      if (trimmed.split(/\s+/).length >= 14) {
        showsCriticalThinkingRef.current = true;
      }

      try {
        const res = await fetch(`${apiBaseUrl}/api/evaluate-thinking`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topicTitle: topicTitleRef.current || 'Pelajaran',
            promptType: target.promptType,
            question: target.question,
            targetConcept: target.targetConcept,
            studentAnswer: trimmed,
            attemptCount: target.attempts.length + 1,
            revealSummary: target.revealSummary,
            previousTurns: target.attempts.map((a) => ({
              studentAnswer: a.studentAnswer,
              probingQuestion: a.probingQuestion,
              feedback: a.feedback,
              verdict: a.verdict,
            })),
            sessionContext: buildSessionContext(null),
            sessionId: sessionIdRef.current,
          }),
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const evaluation = (await res.json()) as ThinkingEvaluationResult;
        if (runTokenRef.current !== sessionToken) return;

        const intent =
          evaluation.studentIntent ||
          (evaluation.isRepeatRequest ? 'repeat_question' : 'answer');

        // 1. Repeat exact active question without consuming an attempt
        if (intent === 'repeat_question' || evaluation.isRepeatRequest) {
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'socratic_card' && item.id === cardId
                ? { ...item, isEvaluating: false }
                : item
            )
          );
          setSubtitle(evaluation.feedbackNarration);
          focusSocraticBottom(cardId);
          speakNarrationText(evaluation.feedbackNarration, sessionToken, () => {
            setResponsePromptSeq((s) => s + 1);
          });
          return;
        }

        // 2. Natural request for hint (without consuming an attempt!)
        if (intent === 'ask_hint') {
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'socratic_card' && item.id === cardId
                ? { ...item, isEvaluating: false }
                : item
            )
          );
          if (target.revealedHintsCount < target.hints.length) {
            revealSocraticHint(cardId);
          } else {
            const note =
              'Semua petunjuk sudah dibuka nih. Coba tebak pakai bahasamu sendiri, atau bilang buka penjelasan kalau mau lanjut!';
            setSubtitle(note);
            speakNarrationText(note, sessionToken, () => {});
          }
          return;
        }

        // 3. Natural request to reveal explanation & continue (and optionally switch to Direct Mode!)
        if (intent === 'reveal_explanation') {
          if (evaluation.switchToDirectMode) {
            skipRemainingSocraticRef.current = true;
            onRequestTeachingStyleChange?.('direct');
          }
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'socratic_card' && item.id === cardId
                ? { ...item, isEvaluating: false }
                : item
            )
          );
          revealSocraticAndContinue(cardId, evaluation.feedbackNarration || undefined);
          return;
        }

        // 4. Student explicitly wants to switch to a custom subtopic/new topic mid-Socratic!
        if (intent === 'change_topic') {
          showsCriticalThinkingRef.current = true;
          appendConversationTurn('student', 'socratic', trimmed);
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'socratic_card' && item.id === cardId
                ? { ...item, isEvaluating: false }
                : item
            )
          );
          setIsWaitingSocratic(false);
          waitingSocraticStepIndexRef.current = null;
          await requestLesson(
            evaluation.newTopicPrompt || trimmed,
            evaluation.isSubtopic === true && itemsRef.current.length > 0
          );
          return;
        }

        // 5. Student asked to repeat explanation OR asked a clarifying side question / visual pointer mid-Socratic (0 attempts consumed!)
        if (intent === 'side_question_or_debate' || intent === 'repeat_explanation') {
          if (intent === 'side_question_or_debate') {
            showsCriticalThinkingRef.current = true;
          }
          appendConversationTurn('student', 'socratic', trimmed);
          const spokenSide = evaluation.probingQuestion
            ? `${evaluation.feedbackNarration} ${evaluation.probingQuestion}`
            : evaluation.feedbackNarration;
          appendConversationTurn('tutor', 'socratic', spokenSide);

          let sideRevealed = false;
          const revealSideOnBoard = () => {
            if (sideRevealed || runTokenRef.current !== sessionToken) return;
            sideRevealed = true;
            setItems((prev) =>
              prev.map((item) =>
                item.kind === 'socratic_card' && item.id === cardId
                  ? { ...item, isEvaluating: false }
                  : item
              )
            );
            setSubtitle(spokenSide);
            if (evaluation.highlightPartLabel) {
              void focusDiagramPartByLabel(evaluation.highlightPartLabel, sessionToken);
            } else if (evaluation.boardNote) {
              appendDynamicBoardNote(evaluation.boardNote, '#4f46e5');
            } else {
              focusSocraticBottom(cardId);
            }
          };

          speakNarrationText(
            spokenSide,
            sessionToken,
            () => {
              revealSideOnBoard();
              setResponsePromptSeq((s) => s + 1);
            },
            () => {
              revealSideOnBoard();
            }
          );
          return;
        }

        const resolvedMastery: 'mastered' | 'needs_review' | undefined =
          evaluation.shouldContinueTimeline
            ? evaluation.masteryStatus === 'mastered' || evaluation.verdict === 'strong'
              ? 'mastered'
              : 'needs_review'
            : undefined;

        if (resolvedMastery === 'mastered') {
          weakConceptsRef.current = weakConceptsRef.current.filter(
            (w) => w.targetConcept !== target.targetConcept
          );
          if (!masteredConceptsRef.current.includes(target.targetConcept)) {
            masteredConceptsRef.current = [
              ...masteredConceptsRef.current.slice(-7),
              target.targetConcept,
            ];
          }
        } else if (
          resolvedMastery === 'needs_review' &&
          target.promptType !== 'prediction' &&
          !target.isRemedial &&
          !weakConceptsRef.current.some((w) => w.targetConcept === target.targetConcept)
        ) {
          weakConceptsRef.current.push({
            cardId: target.id,
            question: target.question,
            targetConcept: target.targetConcept,
            revealSummary: target.revealSummary,
            hints: target.hints,
          });
        }

        const spokenFeedback = evaluation.probingQuestion
          ? `${evaluation.feedbackNarration} ${evaluation.probingQuestion}`
          : evaluation.feedbackNarration;

        appendConversationTurn('student', 'socratic', trimmed);
        appendConversationTurn('tutor', 'socratic', spokenFeedback);

        // Hold revealing the tutor's probingQuestion / takeaway on the card until the AI voice
        // ACTUALLY starts playing so the student is never confused by text appearing before speech!
        let evaluationRevealed = false;
        const revealEvaluationOnCard = () => {
          if (evaluationRevealed || runTokenRef.current !== sessionToken) return;
          evaluationRevealed = true;
          setSubtitle(spokenFeedback);
          setItems((prev) =>
            prev.map((item) =>
              item.kind === 'socratic_card' && item.id === cardId
                ? {
                    ...item,
                    isEvaluating: false,
                    isResolved: evaluation.shouldContinueTimeline,
                    masteryStatus: resolvedMastery,
                    takeaway:
                      evaluation.boardTakeaway ||
                      (evaluation.shouldContinueTimeline ? item.revealSummary : undefined),
                    attempts: [
                      ...item.attempts,
                      {
                        studentAnswer: trimmed,
                        verdict: evaluation.verdict,
                        feedback: evaluation.feedbackNarration,
                        probingQuestion: evaluation.probingQuestion,
                      },
                    ],
                  }
                : item
            )
          );
          if (evaluation.highlightPartLabel) {
            void focusDiagramPartByLabel(evaluation.highlightPartLabel, sessionToken);
          } else if (evaluation.boardNote) {
            appendDynamicBoardNote(evaluation.boardNote, '#4f46e5');
          } else {
            focusSocraticBottom(cardId);
          }
        };

        speakNarrationText(
          spokenFeedback,
          sessionToken,
          () => {
            revealEvaluationOnCard();
            if (evaluation.shouldContinueTimeline) {
              resumeAfterSocratic(sessionToken);
            } else {
              setResponsePromptSeq((s) => s + 1);
            }
          },
          () => {
            revealEvaluationOnCard();
          }
        );
      } catch (err) {
        if (runTokenRef.current !== sessionToken) return;
        const msg = err instanceof Error ? err.message : 'Gagal mengevaluasi jawaban.';
        setError(msg);
        setItems((prev) =>
          prev.map((item) =>
            item.kind === 'socratic_card' && item.id === cardId
              ? { ...item, isEvaluating: false }
              : item
          )
        );
      }
    },
    [
      apiBaseUrl,
      appendConversationTurn,
      appendDynamicBoardNote,
      buildSessionContext,
      clearStepTimer,
      focusDiagramPartByLabel,
      focusSocraticBottom,
      onRequestTeachingStyleChange,
      requestLesson,
      resumeAfterSocratic,
      revealSocraticAndContinue,
      revealSocraticHint,
      speakNarrationText,
      stopSpeech,
    ]
  );

  const handleSocraticInput = useCallback(
    async (activeSocratic: SocraticCardCanvasItem, rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed) return;
      const wordCount = trimmed.split(/\s+/).length;

      // 1. Repeat exact active question from preserved card history (NEVER hijack requests to repeat EXPLANATION/MATERI!)
      const asksExplanationRepeat =
        /\b(penjelasan|materi|jelasin|jelaskan|bukan\s+.*(?:pertanyaan|nanya|soal))\b/i.test(trimmed);
      if (wordCount <= 12 && !asksExplanationRepeat && SOCRATIC_REPEAT_INTENT_RE.test(trimmed)) {
        const latestProbing = [...activeSocratic.attempts]
          .reverse()
          .find((a) => Boolean(a.probingQuestion))?.probingQuestion;
        const exactQuestion = latestProbing || activeSocratic.question;
        const repeatLine = `Boleh banget! Ini pertanyaannya: ${exactQuestion}`;
        logClientLearningEvent('socratic_repeat_requested', {
          studentInput: trimmed,
          aiResponse: repeatLine,
          meta: {
            question: activeSocratic.question,
            repeatedProbing: Boolean(latestProbing),
            attemptsCount: activeSocratic.attempts.length,
          },
        });
        setSubtitle(repeatLine);
        focusSocraticBottom(activeSocratic.id);
        speakNarrationText(repeatLine, runTokenRef.current, () => {
          setResponsePromptSeq((s) => s + 1);
        });
        return;
      }

      // 2. Ask for hint
      if (wordCount <= 9 && SOCRATIC_HINT_INTENT_RE.test(trimmed)) {
        if (activeSocratic.revealedHintsCount < activeSocratic.hints.length) {
          revealSocraticHint(activeSocratic.id);
        } else {
          const note =
            'Semua petunjuk sudah dibuka nih. Coba tebak pakai bahasamu sendiri, atau bilang buka penjelasan kalau mau lanjut!';
          setSubtitle(note);
          speakNarrationText(note, runTokenRef.current, () => {});
        }
        return;
      }

      // 3. Reveal explanation & continue
      if (wordCount <= 9 && SOCRATIC_REVEAL_INTENT_RE.test(trimmed)) {
        revealSocraticAndContinue(activeSocratic.id);
        return;
      }

      await submitSocraticAnswer(activeSocratic.id, trimmed);
    },
    [
      focusSocraticBottom,
      logClientLearningEvent,
      revealSocraticAndContinue,
      revealSocraticHint,
      speakNarrationText,
      submitSocraticAnswer,
    ]
  );

  const handleVoiceUtterance = useCallback(
    async (text: string, wasAiSpeaking: boolean): Promise<boolean> => {
      const trimmed = text.trim();
      if (!trimmed) return false;
      setAwaitingCasualReply(false);

      // 1. If waiting for student's Socratic reasoning, handle repeat/hint/reveal intents FIRST
      if (isWaitingSocraticRef.current) {
        const activeSocratic = [...itemsRef.current]
          .reverse()
          .find(
            (item): item is SocraticCardCanvasItem =>
              item.kind === 'socratic_card' && !item.isResolved && !item.isEvaluating
          );
        if (activeSocratic) {
          await handleSocraticInput(activeSocratic, trimmed);
          return true;
        }
      }

      // 2. If waiting on a choice card, only fast-path pure ordinals ("1", "2", "pertama", "kedua");
      // all natural language goes to the Context-Aware AI Turn Router with activeChoiceOptions!
      let activeChoice: ChoiceCardCanvasItem | null = null;
      if (isWaitingChoiceRef.current || !isPlayingRef.current) {
        const foundChoice = [...itemsRef.current]
          .reverse()
          .find(
            (item): item is ChoiceCardCanvasItem =>
              item.kind === 'choice_card' && !item.selectedOptionLabel
          );
        if (foundChoice) {
          activeChoice = foundChoice;
          const strictOrdinal = matchStrictOrdinalChoice(trimmed, foundChoice.options);
          if (strictOrdinal) {
            await selectChoiceOption(foundChoice.id, strictOrdinal, trimmed);
            return true;
          }
        }
      }

      // 3. Context-Aware AI Turn Router (sees board summary, conversation memory, and active choices!)
      setIsProcessingVoice(true);
      try {
        const res = await fetch(`${apiBaseUrl}/api/voice-chat-reply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            spokenText: trimmed,
            currentTopic: topicTitleRef.current || '',
            currentSubtitle: subtitleRef.current || '',
            isAiSpeaking: wasAiSpeaking,
            sessionContext: buildSessionContext(activeChoice),
            sessionId: sessionIdRef.current,
          }),
        });

        if (!res.ok) return false;

        const data = (await res.json()) as {
          isClearAndRelevant?: boolean;
          intent?: string;
          selectedChoiceIndex?: number;
          replyNarration?: string;
          boardNote?: string;
          newTopicPrompt?: string;
        };

        if (!data.isClearAndRelevant || data.intent === 'ignore_noise') {
          return false;
        }

        setIsProcessingVoice(false);

        switch (data.intent) {
          case 'select_choice': {
            if (
              activeChoice &&
              typeof data.selectedChoiceIndex === 'number' &&
              activeChoice.options[data.selectedChoiceIndex]
            ) {
              await selectChoiceOption(
                activeChoice.id,
                activeChoice.options[data.selectedChoiceIndex]!,
                trimmed
              );
              return true;
            }
            if (data.newTopicPrompt) {
              await requestLesson(data.newTopicPrompt, itemsRef.current.length > 0);
              return true;
            }
            return false;
          }

          case 'control_pause':
            if (isPlayingRef.current && !isPausedRef.current) {
              setIsPaused(true);
              isPausedRef.current = true;
              clearStepTimer();
              if (activeAudioRef.current && !activeAudioRef.current.paused) {
                activeAudioRef.current.pause();
              }
              setIsAiSpeaking(false);
            }
            return true;

          case 'control_resume':
            if (isPausedRef.current) {
              setIsPaused(false);
              isPausedRef.current = false;
              const nextIdx =
                pendingResumeNextIndexRef.current ?? Math.max(0, currentStepIndexRef.current);
              pendingResumeNextIndexRef.current = null;
              executeStepAtIndex(nextIdx, stepsRef.current, runTokenRef.current);
            }
            return true;

          case 'control_skip': {
            const nextIdx = currentStepIndexRef.current + 1;
            if (nextIdx < stepsRef.current.length) {
              setIsPaused(false);
              isPausedRef.current = false;
              setIsWaitingSocratic(false);
              waitingSocraticStepIndexRef.current = null;
              executeStepAtIndex(nextIdx, stepsRef.current, runTokenRef.current);
            }
            return true;
          }

          case 'subtopic_lesson':
            if (trimmed.split(/\s+/).length >= 12) {
              showsCriticalThinkingRef.current = true;
            }
            await requestLesson(data.newTopicPrompt || trimmed, itemsRef.current.length > 0);
            return true;

          case 'new_topic':
            await startTopic(data.newTopicPrompt || trimmed);
            return true;

          case 'casual_chat': {
            const casualReply =
              data.replyNarration?.trim() ||
              'Halo! Aku Arina, panggil aja Kak Arin dari NgajarIn. Mau belajar materi PAI SMA apa hari ini?';
            const sessionToken = runTokenRef.current;
            stepExecTokenRef.current += 1;
            const resumeStepIndex = currentStepIndexRef.current + 1;
            stopSpeech();
            clearStepTimer();

            appendConversationTurn('student', 'qa', trimmed);
            appendConversationTurn('tutor', 'qa', casualReply);

            // Casual chat / gentle off-topic redirect: speak warmly & show subtitle WITHOUT cluttering the whiteboard!
            let casualRevealed = false;
            const revealCasual = () => {
              if (casualRevealed || runTokenRef.current !== sessionToken) return;
              casualRevealed = true;
              setSubtitle(casualReply);
            };

            speakNarrationText(
              casualReply,
              sessionToken,
              () => {
                revealCasual();
                const shouldPromptVoiceBack =
                  runTokenRef.current === sessionToken &&
                  (casualReply.includes('?') || itemsRef.current.length === 0);
                if (
                  runTokenRef.current === sessionToken &&
                  itemsRef.current.length > 0 &&
                  !isPausedRef.current &&
                  !isWaitingSocraticRef.current &&
                  !isWaitingChoiceRef.current &&
                  resumeStepIndex < stepsRef.current.length
                ) {
                  stepTimerRef.current = globalThis.setTimeout(() => {
                    executeStepAtIndex(resumeStepIndex, stepsRef.current, sessionToken);
                  }, 600);
                } else if (shouldPromptVoiceBack) {
                  setAwaitingCasualReply(true);
                  setResponsePromptSeq((s) => s + 1);
                }
              },
              () => {
                revealCasual();
              }
            );
            return true;
          }

          case 'clarification': {
            if (itemsRef.current.length === 0 && !data.replyNarration) {
              await startTopic(trimmed);
              return true;
            }
            if (data.replyNarration) {
              const sessionToken = runTokenRef.current;
              stepExecTokenRef.current += 1;
              const resumeStepIndex = currentStepIndexRef.current + 1;
              stopSpeech();
              clearStepTimer();

              appendConversationTurn('student', 'qa', trimmed);
              appendConversationTurn('tutor', 'qa', data.replyNarration);

              // Sync board note & subtitle with the exact moment TTS voice begins playing!
              const boardText = data.boardNote
                ? `Catatan Diskusi:\n${data.boardNote}`
                : `Tanya: ${trimmed}\nJawab: ${data.replyNarration}`;
              const spokenReply = data.replyNarration;
              let qaRevealed = false;
              const revealQaOnBoard = () => {
                if (qaRevealed || runTokenRef.current !== sessionToken) return;
                qaRevealed = true;
                appendDynamicBoardNote(boardText, '#059669');
                setSubtitle(spokenReply);
              };

              speakNarrationText(
                spokenReply,
                sessionToken,
                () => {
                  revealQaOnBoard();
                  if (
                    runTokenRef.current === sessionToken &&
                    !isPausedRef.current &&
                    !isWaitingSocraticRef.current &&
                    !isWaitingChoiceRef.current &&
                    resumeStepIndex < stepsRef.current.length
                  ) {
                    stepTimerRef.current = globalThis.setTimeout(() => {
                      executeStepAtIndex(resumeStepIndex, stepsRef.current, sessionToken);
                    }, 600);
                  }
                },
                () => {
                  revealQaOnBoard();
                }
              );
            }
            return true;
          }

          default:
            return false;
        }
      } catch {
        return false;
      } finally {
        setIsProcessingVoice(false);
      }
    },
    [
      apiBaseUrl,
      appendConversationTurn,
      appendDynamicBoardNote,
      buildSessionContext,
      clearStepTimer,
      executeStepAtIndex,
      handleSocraticInput,
      requestLesson,
      selectChoiceOption,
      speakNarrationText,
      startTopic,
      stopSpeech,
    ]
  );

  const askTextFollowUp = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed) return;
      setAwaitingCasualReply(false);

      // If waiting on a Socratic card, support exact repeat/hint/reveal intents via text too!
      if (isWaitingSocraticRef.current) {
        const activeSocratic = [...itemsRef.current]
          .reverse()
          .find(
            (item): item is SocraticCardCanvasItem =>
              item.kind === 'socratic_card' && !item.isResolved && !item.isEvaluating
          );
        if (activeSocratic) {
          await handleSocraticInput(activeSocratic, trimmed);
          return;
        }
      }

      // Only fast-path pure ordinals ("1", "2", "pertama"); let AI Turn Router judge natural language!
      let activeChoice: ChoiceCardCanvasItem | null = null;
      if (isWaitingChoiceRef.current || !isPlayingRef.current) {
        const foundChoice = [...itemsRef.current]
          .reverse()
          .find(
            (item): item is ChoiceCardCanvasItem =>
              item.kind === 'choice_card' && !item.selectedOptionLabel
          );
        if (foundChoice) {
          activeChoice = foundChoice;
          const strictOrdinal = matchStrictOrdinalChoice(trimmed, foundChoice.options);
          if (strictOrdinal) {
            await selectChoiceOption(foundChoice.id, strictOrdinal, trimmed);
            return;
          }
        }
      }

      const sessionToken = runTokenRef.current;
      stepExecTokenRef.current += 1;
      stopSpeech();
      clearStepTimer();
      setIsLoadingLesson(true);
      setSubtitle(`Memahami pertanyaanmu: "${trimmed}"…`);

      try {
        const res = await fetch(`${apiBaseUrl}/api/voice-chat-reply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            spokenText: trimmed,
            currentTopic: topicTitleRef.current || '',
            currentSubtitle: subtitleRef.current || '',
            isAiSpeaking: false,
            sessionContext: buildSessionContext(activeChoice),
            sessionId: sessionIdRef.current,
          }),
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          isClearAndRelevant?: boolean;
          intent?: string;
          selectedChoiceIndex?: number;
          replyNarration?: string;
          boardNote?: string;
          newTopicPrompt?: string;
        };

        if (runTokenRef.current !== sessionToken) return;
        setIsLoadingLesson(false);

        if (
          data.intent === 'select_choice' &&
          activeChoice &&
          typeof data.selectedChoiceIndex === 'number' &&
          activeChoice.options[data.selectedChoiceIndex]
        ) {
          await selectChoiceOption(
            activeChoice.id,
            activeChoice.options[data.selectedChoiceIndex]!,
            trimmed
          );
          return;
        }

        if (data.intent === 'subtopic_lesson') {
          if (trimmed.split(/\s+/).length >= 12) {
            showsCriticalThinkingRef.current = true;
          }
          await requestLesson(data.newTopicPrompt || trimmed, itemsRef.current.length > 0);
          return;
        }

        if (data.intent === 'new_topic') {
          await startTopic(data.newTopicPrompt || trimmed);
          return;
        }

        if (data.intent === 'casual_chat' || itemsRef.current.length === 0) {
          const casualReply =
            data.replyNarration?.trim() ||
            'Halo! Aku Arina, panggil aja Kak Arin dari NgajarIn. Ada materi PAI SMA atau soal yang ingin kita bahas bareng hari ini?';
          appendConversationTurn('student', 'qa', trimmed);
          appendConversationTurn('tutor', 'qa', casualReply);

          let casualRevealed = false;
          const revealCasual = () => {
            if (casualRevealed || runTokenRef.current !== sessionToken) return;
            casualRevealed = true;
            setSubtitle(casualReply);
          };

          const resumeIdx = currentStepIndexRef.current + 1;
          speakNarrationText(
            casualReply,
            sessionToken,
            () => {
              revealCasual();
              const shouldPromptVoiceBack =
                runTokenRef.current === sessionToken &&
                (casualReply.includes('?') || itemsRef.current.length === 0);
              if (
                runTokenRef.current === sessionToken &&
                itemsRef.current.length > 0 &&
                !isPausedRef.current &&
                !isWaitingSocraticRef.current &&
                !isWaitingChoiceRef.current &&
                resumeIdx < stepsRef.current.length
              ) {
                stepTimerRef.current = globalThis.setTimeout(() => {
                  executeStepAtIndex(resumeIdx, stepsRef.current, sessionToken);
                }, 700);
              } else if (shouldPromptVoiceBack) {
                setAwaitingCasualReply(true);
                setResponsePromptSeq((s) => s + 1);
              }
            },
            () => {
              revealCasual();
            }
          );
          return;
        }

        const answerText =
          data.replyNarration?.trim() ||
          'Pertanyaan bagus! Coba perhatikan kembali poin utama di papan tulis, atau klik Topik Baru jika ingin pindah materi.';

        appendConversationTurn('student', 'qa', trimmed);
        appendConversationTurn('tutor', 'qa', answerText);

        const qaDisplay = data.boardNote
          ? `Catatan Diskusi:\n${data.boardNote}`
          : `Tanya: ${trimmed}\nJawab: ${answerText}`;
        const resumeIdx = currentStepIndexRef.current + 1;
        let textQaRevealed = false;
        const revealTextQaOnBoard = () => {
          if (textQaRevealed || runTokenRef.current !== sessionToken) return;
          textQaRevealed = true;
          appendDynamicBoardNote(qaDisplay, '#059669');
          setSubtitle(answerText);
        };

        speakNarrationText(
          answerText,
          sessionToken,
          () => {
            revealTextQaOnBoard();
            if (
              runTokenRef.current === sessionToken &&
              !isPausedRef.current &&
              !isWaitingSocraticRef.current &&
              !isWaitingChoiceRef.current &&
              resumeIdx < stepsRef.current.length
            ) {
              stepTimerRef.current = globalThis.setTimeout(() => {
                executeStepAtIndex(resumeIdx, stepsRef.current, sessionToken);
              }, 700);
            }
          },
          () => {
            revealTextQaOnBoard();
          }
        );
      } catch (err) {
        if (runTokenRef.current !== sessionToken) return;
        setIsLoadingLesson(false);
        const msg = err instanceof Error ? err.message : 'Gagal menjawab pertanyaan lanjutan.';
        setError(msg);
      }
    },
    [
      apiBaseUrl,
      appendConversationTurn,
      appendDynamicBoardNote,
      buildSessionContext,
      clearStepTimer,
      executeStepAtIndex,
      handleSocraticInput,
      requestLesson,
      selectChoiceOption,
      speakNarrationText,
      startTopic,
      stopSpeech,
    ]
  );

  const togglePlayPause = useCallback(() => {
    if (stepsRef.current.length === 0 || isWaitingChoice || isWaitingSocratic) return;

    if (!isPaused && isPlaying) {
      setIsPaused(true);
      isPausedRef.current = true;
      clearStepTimer();
      if (activeAudioRef.current && !activeAudioRef.current.paused) {
        activeAudioRef.current.pause();
      }
      setIsAiSpeaking(false);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.pause();
      }
      return;
    }

    setIsPaused(false);
    isPausedRef.current = false;

    if (pendingResumeNextIndexRef.current !== null) {
      const nextIdx = pendingResumeNextIndexRef.current;
      pendingResumeNextIndexRef.current = null;
      executeStepAtIndex(nextIdx, stepsRef.current, runTokenRef.current);
      return;
    }

    if (activeAudioRef.current && activeAudioRef.current.paused) {
      setIsPlaying(true);
      setIsAiSpeaking(true);
      void activeAudioRef.current.play().catch(() => {
        const idx = Math.max(0, currentStepIndexRef.current);
        executeStepAtIndex(idx, stepsRef.current, runTokenRef.current);
      });
      return;
    }

    if (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      window.speechSynthesis.paused
    ) {
      window.speechSynthesis.resume();
      setIsPlaying(true);
    } else {
      // Restart current or next step cleanly
      const idx = Math.max(0, currentStepIndexRef.current);
      executeStepAtIndex(idx, stepsRef.current, runTokenRef.current);
    }
  }, [clearStepTimer, executeStepAtIndex, isPaused, isPlaying, isWaitingChoice, isWaitingSocratic]);

  const prevStep = useCallback(() => {
    if (stepsRef.current.length === 0) return;
    const prevIdx = Math.max(0, currentStepIndexRef.current - 1);
    setIsPaused(false);
    isPausedRef.current = false;
    setIsWaitingSocratic(false);
    setIsWaitingChoice(false);
    setIsFollowingTutor(true);
    waitingSocraticStepIndexRef.current = null;
    pendingResumeNextIndexRef.current = null;
    executeStepAtIndex(prevIdx, stepsRef.current, runTokenRef.current);
  }, [executeStepAtIndex]);

  const replayCurrentStep = useCallback(() => {
    if (stepsRef.current.length === 0) return;
    const idx = Math.max(0, currentStepIndexRef.current);
    const currentStep = stepsRef.current[idx];
    logClientLearningEvent('student_step_replayed', {
      studentInput: `Klik Ulangi (Langkah ${idx + 1}/${stepsRef.current.length})`,
      aiResponse: currentStep?.narration,
      meta: { stepNumber: idx + 1, totalSteps: stepsRef.current.length, actionType: currentStep?.action.type },
    });
    setIsPaused(false);
    isPausedRef.current = false;
    setIsFollowingTutor(true);
    pendingResumeNextIndexRef.current = null;
    executeStepAtIndex(idx, stepsRef.current, runTokenRef.current);
  }, [executeStepAtIndex, logClientLearningEvent]);

  const skipStep = useCallback(() => {
    if (stepsRef.current.length === 0 || isWaitingChoice) return;
    const currentIdx = Math.max(0, currentStepIndexRef.current);
    const nextIdx = currentStepIndexRef.current + 1;
    if (nextIdx < stepsRef.current.length) {
      const skippedStep = stepsRef.current[currentIdx];
      logClientLearningEvent('student_step_skipped', {
        studentInput: `Klik Skip (Langkah ${currentIdx + 1}/${stepsRef.current.length})`,
        aiResponse: skippedStep?.narration,
        meta: {
          stepNumber: currentIdx + 1,
          totalSteps: stepsRef.current.length,
          actionType: skippedStep?.action.type,
        },
      });
      setIsPaused(false);
      isPausedRef.current = false;
      setIsWaitingSocratic(false);
      setIsFollowingTutor(true);
      waitingSocraticStepIndexRef.current = null;
      pendingResumeNextIndexRef.current = null;
      executeStepAtIndex(nextIdx, stepsRef.current, runTokenRef.current);
    }
  }, [executeStepAtIndex, isWaitingChoice, logClientLearningEvent]);

  const fitAllBoard = useCallback(() => {
    const allItems = itemsRef.current;
    if (allItems.length === 0) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const item of allItems) {
      const box = computeItemBox(item);
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.w);
      maxY = Math.max(maxY, box.y + box.h);
    }

    const boardW = Math.max(300, maxX - minX + 120);
    const boardH = Math.max(250, maxY - minY + 160);
    const rawW = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const rawH = typeof window !== 'undefined' ? window.innerHeight : 760;
    const isMobile = rawW < 640;
    const viewW = Math.max(260, rawW - (isMobile ? 24 : 60));
    const viewH = Math.max(240, rawH - (isMobile ? 250 : 230));
    const zoom = Math.max(0.35, Math.min(1.0, Math.min(viewW / boardW, viewH / boardH)));

    setIsFollowingTutor(true);
    setCameraFocus({
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      zoom,
    });
  }, []);

  const followTutor = useCallback(() => {
    setIsFollowingTutor(true);
    // Re-trigger focus on current step cleanly
    const current = stepsRef.current[currentStepIndexRef.current];
    if (current?.cameraFocus) {
      setCameraFocus({ ...current.cameraFocus });
    }
  }, []);

  const onManualCameraMove = useCallback(() => {
    setIsFollowingTutor(false);
  }, []);

  const toggleSpeed = useCallback(() => {
    setPlaybackSpeed((prev) => {
      const next: PlaybackSpeed = prev === 1 ? 1.25 : 1;
      if (activeAudioRef.current) {
        activeAudioRef.current.playbackRate = next;
      }
      return next;
    });
  }, []);

  const toggleSpeechMute = useCallback(() => {
    setIsSpeechMuted((prev) => {
      const next = !prev;
      if (next) {
        stopSpeech();
      }
      return next;
    });
  }, [stopSpeech]);

  const resetCanvas = useCallback(() => {
    if (itemsRef.current.length > 0 && currentStepIndexRef.current < stepsRef.current.length - 1) {
      logClientLearningEvent('student_abandoned_lesson', {
        studentInput: 'Klik Reset / Topik Baru sebelum selesai',
        aiResponse: subtitleRef.current || undefined,
        meta: {
          trigger: 'reset_or_new_topic',
          stepNumber: currentStepIndexRef.current + 1,
          totalSteps: stepsRef.current.length,
        },
      });
    }
    sessionIdRef.current = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    runTokenRef.current += 1;
    clearStepTimer();
    stopSpeech();
    pendingResumeNextIndexRef.current = null;
    waitingSocraticStepIndexRef.current = null;
    topicsHistoryRef.current = [];
    conversationHistoryRef.current = [];
    masteredConceptsRef.current = [];
    showsCriticalThinkingRef.current = false;
    weakConceptsRef.current = [];
    remedialInjectedForBatchRef.current = false;
    setItems([]);
    setHighlightBox(null);
    setSteps([]);
    setCurrentStepIndex(-1);
    setSubtitle('');
    setTopicTitle(null);
    setArchetype(null);
    setIsFromCache(false);
    lastRootPromptRef.current = '';
    setIsPlaying(false);
    setIsPaused(false);
    setIsWaitingChoice(false);
    setIsWaitingSocratic(false);
    setAwaitingCasualReply(false);
    setThinkingStage('idle');
    setIsLoadingLesson(false);
    setIsSynthesizingAudio(false);
    setIsProcessingVoice(false);
    setIsFollowingTutor(true);
    setCameraFocus({ x: 520, y: 260, zoom: 1 });
    setError(null);
  }, [clearStepTimer, logClientLearningEvent, stopSpeech]);

  const playQuranAyah = useCallback(
    (cardId: string, ayahNumber: number) => {
      const card = itemsRef.current.find(
        (item): item is QuranAyahCanvasItem => item.kind === 'quran_ayah' && item.id === cardId
      );
      if (!card || card.status !== 'ready') return;
      const target = card.ayahs.find((a) => a.number === ayahNumber);
      if (!target) return;
      stopSpeech();
      clearStepTimer();
      playQuranAyahSequence(card.id, [target], card.qariId);
    },
    [clearStepTimer, playQuranAyahSequence, stopSpeech]
  );

  const playQuranAll = useCallback(
    (cardId: string) => {
      const card = itemsRef.current.find(
        (item): item is QuranAyahCanvasItem => item.kind === 'quran_ayah' && item.id === cardId
      );
      if (!card || card.status !== 'ready' || card.ayahs.length === 0) return;
      stopSpeech();
      clearStepTimer();
      playQuranAyahSequence(card.id, card.ayahs, card.qariId);
    },
    [clearStepTimer, playQuranAyahSequence, stopSpeech]
  );

  const changeQuranQari = useCallback(
    (cardId: string, qariId: string) => {
      stopQuranAudio();
      setItems((prev) =>
        prev.map((item) => {
          if (item.kind !== 'quran_ayah' || item.id !== cardId) return item;
          return {
            ...item,
            qariId,
            ayahs: item.ayahs.map((a) => ({
              ...a,
              audioUrl: a.audioByQari[qariId] || a.audioUrl,
            })),
          };
        })
      );
    },
    [stopQuranAudio]
  );

  const retrySocraticCard = useCallback(
    (cardId: string) => {
      const target = itemsRef.current.find(
        (item): item is SocraticCardCanvasItem => item.kind === 'socratic_card' && item.id === cardId
      );
      if (!target) return;

      const sessionToken = runTokenRef.current;
      stepExecTokenRef.current += 1;
      clearStepTimer();
      stopSpeech();

      setIsPaused(false);
      isPausedRef.current = false;
      setIsWaitingChoice(false);
      setIsWaitingSocratic(true);
      setIsPlaying(false);
      setThinkingStage('mastery');
      // If we are retrying mid-lesson or post-lesson, stay paused on this card without jumping back
      waitingSocraticStepIndexRef.current = null;

      setItems((prev) =>
        prev.map((item) =>
          item.kind === 'socratic_card' && item.id === cardId
            ? {
                ...item,
                isResolved: false,
                masteryStatus: undefined,
                isEvaluating: false,
                attempts: [],
                takeaway: undefined,
              }
            : item
        )
      );

      const retryPrompt = `Sip, yuk kita uji ulang pelan-pelan! ${target.question}`;
      logClientLearningEvent('socratic_retried', {
        studentInput: 'Klik Uji Ulang',
        aiResponse: retryPrompt,
        meta: {
          question: target.question,
          previousAttemptsCount: target.attempts.length,
        },
      });
      speakNarrationText(
        retryPrompt,
        sessionToken,
        () => {
          setResponsePromptSeq((s) => s + 1);
        },
        () => {
          setSubtitle(retryPrompt);
          focusSocraticBottom(cardId);
        }
      );
    },
    [clearStepTimer, focusSocraticBottom, logClientLearningEvent, speakNarrationText, stopSpeech]
  );

  const dismissError = useCallback(() => {
    setError(null);
  }, []);

  // Post-render real-DOM collision reflow: guarantees zero overlap even when cards expand dynamically
  useEffect(() => {
    if (items.length < 2 || typeof window === 'undefined') return;
    const rafId = window.requestAnimationFrame(() => {
      const current = itemsRef.current;
      if (current.length < 2) return;

      const measured = current.map((item, idx) => ({
        item,
        idx,
        box: computeItemBox(item),
      }));
      measured.sort((a, b) => (a.item.y !== b.item.y ? a.item.y - b.item.y : a.idx - b.idx));

      const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
      const adjustments = new Map<string, number>();
      const minGap = 32;

      for (const entry of measured) {
        let nextY = entry.item.y;
        for (const prev of placed) {
          const horizOverlap =
            entry.box.x < prev.x + prev.w - 12 && prev.x < entry.box.x + entry.box.w - 12;
          if (horizOverlap && nextY < prev.y + prev.h + minGap) {
            nextY = Math.round(prev.y + prev.h + minGap);
          }
        }
        placed.push({ x: entry.box.x, y: nextY, w: entry.box.w, h: entry.box.h });
        if (nextY - entry.item.y >= 2) {
          adjustments.set(entry.item.id, nextY);
        }
      }

      if (adjustments.size > 0) {
        setItems((prev) =>
          prev.map((it) => {
            const shiftedY = adjustments.get(it.id);
            return shiftedY !== undefined ? { ...it, y: shiftedY } : it;
          })
        );
      }
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [items]);

  // Preload browser speech voices & cleanup on unmount
  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
    return () => {
      runTokenRef.current += 1;
      clearStepTimer();
      stopSpeech();
    };
  }, [clearStepTimer, stopSpeech]);

  const activeSocraticCard = isWaitingSocratic
    ? ([...items]
        .reverse()
        .find(
          (item): item is SocraticCardCanvasItem =>
            item.kind === 'socratic_card' && !item.isResolved
        ) ?? null)
    : null;

  const isAwaitingStudentResponse =
    !isAiSpeaking &&
    !isSynthesizingAudio &&
    !isLoadingLesson &&
    !isProcessingVoice &&
    !isPaused &&
    !activeSocraticCard?.isEvaluating &&
    (isWaitingSocratic || isWaitingChoice || awaitingCasualReply);

  const awaitingResponseTurnKey =
    isAwaitingStudentResponse && responsePromptSeq > 0
      ? `turn-${responsePromptSeq}`
      : null;

  return {
    items,
    highlightBox,
    cameraFocus,
    subtitle,
    topicTitle,
    archetype,
    isFromCache,
    currentStepNumber: currentStepIndex >= 0 ? currentStepIndex + 1 : 0,
    totalSteps: steps.length,
    currentStepActionType: currentStepIndex >= 0 ? (steps[currentStepIndex]?.action.type ?? null) : null,
    isLoadingLesson,
    isSynthesizingAudio,
    isProcessingVoice,
    isPlaying,
    isAiSpeaking,
    isPaused,
    isWaitingChoice,
    isWaitingSocratic,
    awaitingResponseTurnKey,
    activeSocraticCard,
    thinkingStage,
    isFollowingTutor,
    isSpeechMuted,
    playbackSpeed,
    activeQuranRecitingKey,
    error,
    startTopic,
    askTextFollowUp,
    regenerateCurrentTopic,
    selectChoiceOption,
    submitSocraticAnswer,
    revealSocraticHint,
    revealSocraticAndContinue,
    retrySocraticCard,
    playQuranAyah,
    playQuranAll,
    stopQuranAudio,
    changeQuranQari,
    handleVoiceUtterance,
    togglePlayPause,
    prevStep,
    replayCurrentStep,
    skipStep,
    fitAllBoard,
    followTutor,
    onManualCameraMove,
    toggleSpeed,
    toggleSpeechMute,
    resetCanvas,
    dismissError,
    submitStudentFeedback,
    logVoiceDropped,
  };
}
