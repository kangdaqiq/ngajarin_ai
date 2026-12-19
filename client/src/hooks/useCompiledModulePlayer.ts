import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  appendStudentSessionMessage,
  completeLmsModuleLesson,
  evaluateSocraticThinkingApi,
  patchStudentSession,
  reportSocraticRevealedApi,
  resolveApiBaseUrl,
  sendModuleDetourQuestion,
  synthesizeTtsApi,
  type ChatMessageItem,
  type ChatSessionListItem,
  type ClientModuleContextSummary,
  type CompiledLessonCheckpoint,
  type CompiledLessonStep,
  type ModuleDetourResponse,
  type StoredLayoutState,
} from '../utils/sessionApi';
import type {
  ActiveHighlightBox,
  CameraFocus,
  CanvasBoardItem,
  ChartCanvasItem,
  DalilCanvasItem,
  DiagramCanvasItem,
  HandwritingCanvasItem,
  InkColor,
  MathCardCanvasItem,
  PlaybackSpeed,
  QuranAyahCanvasItem,
  SchemaCanvasItem,
  SocraticCardCanvasItem,
  StudentBoardSelection,
  StudentPointAction,
  TableCanvasItem,
} from '../types/lesson';
import {
  findMatchedLineIndices,
  normalizeBoardNewlines,
} from '../utils/boardHighlightMatcher';
import type { ModuleLessonCompletedEvent } from './useLiveWhiteboardTutor';

export type CompiledPlayerPhase =
  | 'idle'
  | 'playing'
  | 'paused'
  | 'waiting_quran'
  | 'waiting_socratic'
  | 'detour_loading'
  | 'detour_speaking'
  | 'detour_waiting_resume'
  | 'completed';

export interface ActiveDetourCard {
  studentQuestion: string;
  replyNarration: string;
  calloutNote?: string;
  intent: ModuleDetourResponse['intent'];
}

export interface UseCompiledModulePlayerOptions {
  moduleContext: ClientModuleContextSummary | null;
  sessionToken: string | null;
  activeSessionId: string | null;
  studentId?: string | null;
  initialCompiledProgress?: StoredLayoutState['compiledProgress'];
  enabled: boolean;
  onEnsureSession: (initialPrompt?: string) => Promise<string | null>;
  onLessonCompleted?: (event: ModuleLessonCompletedEvent) => void;
  onSessionBoardSaved?: (updated: ChatSessionListItem) => void;
  onMessageAppended?: (message: ChatMessageItem) => void;
}

const DEFAULT_CAMERA: CameraFocus = { x: 420, y: 260, zoom: 1 };

interface SpeechRecognitionResultItem {
  isFinal?: boolean;
  0: { transcript: string };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<SpeechRecognitionResultItem> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function createSpeechRecognition(): SpeechRecognitionLike | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as
    | (new () => SpeechRecognitionLike)
    | undefined;
  if (!Ctor) return null;
  try {
    const rec = new Ctor();
    rec.lang = 'id-ID';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    return rec;
  } catch {
    return null;
  }
}

function summarizeStep(step: CompiledLessonStep): string {
  const act = step.action || {};
  const type = String(act.type || '');
  if (type === 'write_handwriting') {
    return `Catatan: ${String(act.text || step.narration).slice(0, 90)}`;
  }
  if (type === 'quran_ayah') {
    return `Ayat QS. ${step.prebakedQuran?.surahNameLatin || act.surah} ayat ${act.ayah}`;
  }
  if (type === 'draw_table') {
    return `Tabel: ${String(act.title || 'Perbandingan')}`;
  }
  if (type === 'render_math') {
    return `Rumus: ${String(act.title || act.latex || '')}`;
  }
  if (type === 'socratic_prompt') {
    return `Uji Logika: ${String(act.question || '').slice(0, 90)}`;
  }
  return step.narration.slice(0, 90);
}

export function useCompiledModulePlayer(options: UseCompiledModulePlayerOptions) {
  const {
    moduleContext,
    sessionToken,
    activeSessionId,
    studentId,
    initialCompiledProgress,
    enabled,
    onEnsureSession,
    onLessonCompleted,
    onSessionBoardSaved,
    onMessageAppended,
  } = options;

  const pkg = moduleContext?.compiledPackage ?? null;
  const steps: CompiledLessonStep[] = useMemo(
    () => (pkg?.payload?.steps ? pkg.payload.steps : []),
    [pkg]
  );

  const [phase, setPhase] = useState<CompiledPlayerPhase>('idle');
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(-1);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [isMuted, setIsMuted] = useState(false);
  const [items, setItems] = useState<CanvasBoardItem[]>([]);
  const [highlightBox, setHighlightBox] = useState<ActiveHighlightBox | null>(null);
  const [studentSelection, setStudentSelection] = useState<StudentBoardSelection | null>(null);
  const [cameraFocus, setCameraFocus] = useState<CameraFocus>(DEFAULT_CAMERA);
  const [isFollowingTutor, setIsFollowingTutor] = useState(true);
  const [subtitle, setSubtitle] = useState('');
  const [activeQuranRecitingKey, setActiveQuranRecitingKey] = useState<string | null>(null);
  const [detourCard, setDetourCard] = useState<ActiveDetourCard | null>(null);
  const [isVoiceListening, setIsVoiceListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);

  const itemsRef = useRef<CanvasBoardItem[]>([]);
  itemsRef.current = items;
  const phaseRef = useRef<CompiledPlayerPhase>(phase);
  phaseRef.current = phase;
  const currentStepIdxRef = useRef<number>(currentStepIndex);
  currentStepIdxRef.current = currentStepIndex;
  const speedRef = useRef<PlaybackSpeed>(playbackSpeed);
  speedRef.current = playbackSpeed;
  const mutedRef = useRef<boolean>(isMuted);
  mutedRef.current = isMuted;
  const isFollowingRef = useRef<boolean>(isFollowingTutor);
  isFollowingRef.current = isFollowingTutor;

  const narrationAudioRef = useRef<HTMLAudioElement | null>(null);
  const quranAudioRef = useRef<HTMLAudioElement | null>(null);
  const persistBoardTimerRef = useRef<number | null>(null);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const sessionTokenRef = useRef<string | null>(sessionToken);
  sessionTokenRef.current = sessionToken;
  const persistedStepKeysRef = useRef<Set<string>>(new Set());
  const lastFocusedItemIdRef = useRef<string | null>(null);
  const compiledProgressMapRef = useRef<Record<string, CompiledLessonCheckpoint>>({});
  if (initialCompiledProgress) {
    for (const [k, v] of Object.entries(initialCompiledProgress)) {
      const cur = compiledProgressMapRef.current[k];
      if (!cur || (v.updatedAt || '') > (cur.updatedAt || '')) {
        compiledProgressMapRef.current[k] = v;
      }
    }
  }

  const getLocalCheckpointKey = useCallback((): string | null => {
    const slug = moduleContext?.moduleSlug;
    const lessonId = moduleContext?.activeLesson?.id;
    if (!slug || !lessonId) return null;
    return `ngajarin_cp:${studentId || 'anon'}:${slug}:${lessonId}`;
  }, [moduleContext?.activeLesson?.id, moduleContext?.moduleSlug, studentId]);

  const readBestCheckpoint = useCallback((): CompiledLessonCheckpoint | null => {
    const lessonId = moduleContext?.activeLesson?.id;
    const pkgVer = pkg?.version ?? 1;
    if (!lessonId || steps.length === 0) return null;

    let localCp: CompiledLessonCheckpoint | null = null;
    const localKey = getLocalCheckpointKey();
    if (localKey && typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(localKey);
        if (raw) {
          const parsed = JSON.parse(raw) as CompiledLessonCheckpoint;
          if (
            parsed &&
            typeof parsed.lastStepIndex === 'number' &&
            parsed.packageVersion === pkgVer &&
            parsed.lastStepIndex >= 0 &&
            parsed.lastStepIndex < steps.length
          ) {
            localCp = parsed;
          }
        }
      } catch {
        // Ignore storage read errors
      }
    }

    const remoteRaw = compiledProgressMapRef.current[String(lessonId)] ?? null;
    const remoteCp =
      remoteRaw &&
      remoteRaw.packageVersion === pkgVer &&
      remoteRaw.lastStepIndex >= 0 &&
      remoteRaw.lastStepIndex < steps.length
        ? remoteRaw
        : null;

    if (localCp && remoteCp) {
      return (remoteCp.updatedAt || '') > (localCp.updatedAt || '') ? remoteCp : localCp;
    }
    return remoteCp || localCp;
  }, [getLocalCheckpointKey, moduleContext?.activeLesson?.id, pkg?.version, steps.length]);

  const saveStepCheckpoint = useCallback(
    (stepIndex: number, completed: boolean) => {
      const lessonId = moduleContext?.activeLesson?.id;
      const pkgVer = pkg?.version ?? 1;
      if (!lessonId || stepIndex < 0) return;

      const cp: CompiledLessonCheckpoint = {
        packageVersion: pkgVer,
        lastStepIndex: stepIndex,
        completed,
        updatedAt: new Date().toISOString(),
      };
      compiledProgressMapRef.current = {
        ...compiledProgressMapRef.current,
        [String(lessonId)]: cp,
      };

      const localKey = getLocalCheckpointKey();
      if (localKey && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(localKey, JSON.stringify(cp));
        } catch {
          // Ignore quota/storage errors
        }
      }
    },
    [getLocalCheckpointKey, moduleContext?.activeLesson?.id, pkg?.version]
  );

  const measureBoardItemHeight = useCallback((it: CanvasBoardItem): number => {
    if (typeof document !== 'undefined') {
      const el = document.querySelector<HTMLElement>(
        `[data-board-item-id="${CSS.escape(it.id)}"]`
      );
      if (el && el.offsetHeight > 20) {
        return el.offsetHeight;
      }
    }
    if (it.kind === 'socratic_card') return 260;
    if (it.kind === 'quran_ayah') return 360;
    if (it.kind === 'dalil_card') return 260;
    if (it.kind === 'schema') return 340;
    if (it.kind === 'chart') return 300;
    if (it.kind === 'table') return 140 + it.rows.length * 44;
    if (it.kind === 'diagram') return (it.height || 340) + 56;
    if (it.kind === 'math_card') return 180;
    if (it.kind === 'handwriting') {
      const lines = Math.max(1, it.text.split('\n').length);
      return lines * ((it.fontSize || 20) * 1.55) + 32;
    }
    return 180;
  }, []);

  const scheduleColumnReflow = useCallback(
    (focusItemId?: string) => {
      if (focusItemId) {
        lastFocusedItemIdRef.current = focusItemId;
      }
      if (typeof window === 'undefined') return;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const current = itemsRef.current;
          if (current.length === 0) return;

          const GAP = 32;
          const yOverrides = new Map<string, number>();

          for (const col of ['left', 'right'] as const) {
            const colItems = current
              .filter((it) => (col === 'right' ? it.x >= 560 : it.x < 560))
              .sort((a, b) => a.y - b.y);

            let cursorBottom = col === 'left' ? 52 : 96;
            for (let idx = 0; idx < colItems.length; idx += 1) {
              const it = colItems[idx]!;
              const desiredY = idx === 0 ? it.y : Math.max(it.y, cursorBottom + GAP);
              if (desiredY > it.y + 1) {
                yOverrides.set(it.id, desiredY);
              }
              cursorBottom = desiredY + measureBoardItemHeight(it);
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
          if (targetId && isFollowingRef.current) {
            const focused = finalItems.find((it) => it.id === targetId);
            if (focused) {
              const h = measureBoardItemHeight(focused);
              const w = focused.kind === 'diagram' ? focused.width || 440 : 520;
              setCameraFocus({
                x: focused.x + w / 2,
                y: focused.y + Math.min(h / 2, 220),
                zoom: 0.98,
              });
            }
          }
        });
      });
    },
    [measureBoardItemHeight]
  );

  const resolvePersistSessionId = useCallback(async (): Promise<string | null> => {
    if (activeSessionIdRef.current) return activeSessionIdRef.current;
    const ensured = await onEnsureSession(moduleContext?.title || undefined);
    if (ensured) {
      activeSessionIdRef.current = ensured;
    }
    return ensured;
  }, [moduleContext?.title, onEnsureSession]);

  const schedulePersistBoard = useCallback(
    (snapshot: CanvasBoardItem[]) => {
      if (!sessionTokenRef.current || snapshot.length === 0) return;
      if (persistBoardTimerRef.current) {
        window.clearTimeout(persistBoardTimerRef.current);
      }
      persistBoardTimerRef.current = window.setTimeout(() => {
        persistBoardTimerRef.current = null;
        const token = sessionTokenRef.current;
        if (!token) return;
        void resolvePersistSessionId().then((sid) => {
          if (!sid) return;
          const settled = snapshot.map((it) =>
            it.kind === 'handwriting'
              ? { ...it, isActiveStep: false, syncState: 'done' as const, instantComplete: true }
              : it
          );
          return patchStudentSession(token, sid, {
            boardItems: settled,
            layoutState: {
              leftY: 64,
              rightY: 118,
              lastFocusedItemId: lastFocusedItemIdRef.current,
              compiledProgress: compiledProgressMapRef.current,
            },
          })
            .then((updated) => onSessionBoardSaved?.(updated))
            .catch(() => undefined);
        });
      }, 350);
    },
    [onSessionBoardSaved, resolvePersistSessionId]
  );

  const persistDialogMessage = useCallback(
    (
      role: 'student' | 'tutor' | 'system',
      kind: 'voice' | 'text' | 'board_action' | 'socratic_eval',
      content: string,
      meta?: Record<string, unknown>
    ) => {
      const clean = content.trim();
      const token = sessionTokenRef.current;
      if (!clean || !token) return;
      void resolvePersistSessionId().then((sid) => {
        if (!sid) return;
        return appendStudentSessionMessage(token, sid, { role, kind, content: clean, meta })
          .then((saved) => onMessageAppended?.(saved))
          .catch(() => undefined);
      });
    },
    [onMessageAppended, resolvePersistSessionId]
  );
  const quranQueueRef = useRef<Array<{ cardId: string; ayahNumber: number; url: string }>>([]);
  const stepTimerRef = useRef<number | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const detourTurnsRef = useRef<Array<{ role: 'student' | 'tutor'; text: string }>>([]);
  const completedSentForPkgRef = useRef<string | null>(null);
  const activeRunNonceRef = useRef<number>(0);

  const stopAllAudio = useCallback(() => {
    if (stepTimerRef.current) {
      window.clearTimeout(stepTimerRef.current);
      stepTimerRef.current = null;
    }
    if (narrationAudioRef.current) {
      narrationAudioRef.current.onended = null;
      narrationAudioRef.current.onerror = null;
      narrationAudioRef.current.pause();
      narrationAudioRef.current = null;
    }
    if (quranAudioRef.current) {
      quranAudioRef.current.onended = null;
      quranAudioRef.current.onerror = null;
      quranAudioRef.current.pause();
      quranAudioRef.current = null;
    }
    quranQueueRef.current = [];
    setActiveQuranRecitingKey(null);
    if (speechRecRef.current) {
      try {
        speechRecRef.current.onresult = null;
        speechRecRef.current.onerror = null;
        speechRecRef.current.onend = null;
        speechRecRef.current.stop();
      } catch {
        // Ignore
      }
      speechRecRef.current = null;
    }
    setIsVoiceListening(false);
    setLiveTranscript('');
  }, []);

  // Reset or restore player ONLY when active compiled package (pkgKey) actually changes
  const pkgKey = pkg ? `${pkg.id}:${pkg.version}:${moduleContext?.activeLesson?.id ?? ''}` : '';
  const lastInitializedPkgKeyRef = useRef<string>('__init__');
  const upsertStepItemOnCanvasRef = useRef<
    (step: CompiledLessonStep, durationMs: number, skipPersist?: boolean) => CanvasBoardItem | null
  >(() => null);

  useEffect(() => {
    if (lastInitializedPkgKeyRef.current === pkgKey) {
      return;
    }
    lastInitializedPkgKeyRef.current = pkgKey;

    activeRunNonceRef.current += 1;
    stopAllAudio();
    setHighlightBox(null);
    setStudentSelection(null);
    setDetourCard(null);
    setError(null);
    detourTurnsRef.current = [];
    persistedStepKeysRef.current.clear();

    const cp = readBestCheckpoint();
    if (cp && steps.length > 0) {
      setItems([]);
      itemsRef.current = [];
      let lastRenderedId: string | undefined;
      for (let i = 0; i <= cp.lastStepIndex; i += 1) {
        const st = steps[i];
        if (!st) continue;
        const item = upsertStepItemOnCanvasRef.current(st, 1000, true);
        if (item) lastRenderedId = item.id;
      }
      setItems((prev) => {
        const settled = prev.map((it) =>
          it.kind === 'handwriting'
            ? { ...it, isActiveStep: false, syncState: 'done' as const, instantComplete: true }
            : it
        );
        itemsRef.current = settled;
        return settled;
      });
      setCurrentStepIndex(cp.lastStepIndex);
      currentStepIdxRef.current = cp.lastStepIndex;
      setPhase(cp.completed ? 'completed' : 'paused');
      setSubtitle(
        cp.completed
          ? 'Sub-bab ini sudah selesai dipelajari. Klik Putar Ulang jika ingin mengulang.'
          : `Melanjutkan dari Langkah ${cp.lastStepIndex + 1} / ${steps.length} — klik Lanjutkan untuk meneruskan.`
      );
      if (lastRenderedId) {
        scheduleColumnReflow(lastRenderedId);
      }
      return;
    }

    setPhase('idle');
    setCurrentStepIndex(-1);
    currentStepIdxRef.current = -1;
    setItems([]);
    itemsRef.current = [];
    setCameraFocus(DEFAULT_CAMERA);
    setSubtitle('');
  }, [pkgKey, readBestCheckpoint, scheduleColumnReflow, steps, stopAllAudio]);

  useEffect(() => {
    if (!enabled) {
      activeRunNonceRef.current += 1;
      stopAllAudio();
    }
  }, [enabled, stopAllAudio]);

  useEffect(() => {
    return () => {
      activeRunNonceRef.current += 1;
      stopAllAudio();
      speechRecRef.current?.stop();
    };
  }, [stopAllAudio]);

  const activeSocraticCard = useMemo(
    () =>
      [...items]
        .reverse()
        .find((it): it is SocraticCardCanvasItem => it.kind === 'socratic_card' && !it.isResolved) ??
      null,
    [items]
  );

  const finishLessonAndSyncLms = useCallback(async () => {
    saveStepCheckpoint(Math.max(0, steps.length - 1), true);
    schedulePersistBoard(itemsRef.current);
    setPhase('completed');
    setSubtitle('Alhamdulillah! Sub-bab ini selesai dipelajari.');
    if (!moduleContext || !moduleContext.activeLesson || !sessionToken) return;
    const key = `${moduleContext.moduleSlug}:${moduleContext.activeLesson.id}`;
    if (completedSentForPkgRef.current === key) return;
    completedSentForPkgRef.current = key;

    try {
      const res = await completeLmsModuleLesson(
        sessionToken,
        moduleContext.moduleSlug,
        moduleContext.activeLesson.id,
        activeSessionId
      );
      const curOrder = moduleContext.activeLesson.orderIndex;
      const nextOutline = moduleContext.outline.find((o) => o.orderIndex > curOrder);
      onLessonCompleted?.({
        moduleId: moduleContext.moduleId,
        moduleSlug: moduleContext.moduleSlug,
        lessonId: moduleContext.activeLesson.id,
        lessonTitle: moduleContext.activeLesson.title,
        masterySummary: `Menyelesaikan seluruh ${steps.length} langkah terpandu pada sub-bab ${moduleContext.activeLesson.title}.`,
        progressPercent: res.progressPercent,
        completedLessonIds: res.completedLessonIds,
        nextLessonId: nextOutline?.id ?? null,
        nextLessonTitle: nextOutline?.title,
      });
    } catch {
      // Non-fatal
    }
  }, [activeSessionId, moduleContext, onLessonCompleted, sessionToken, steps.length]);

  const playAudioUrl = useCallback(
    (url: string, fallbackDurationMs: number, runNonce: number, onDone: () => void) => {
      if (narrationAudioRef.current) {
        narrationAudioRef.current.onended = null;
        narrationAudioRef.current.onerror = null;
        narrationAudioRef.current.pause();
      }
      const audio = new Audio(url);
      audio.playbackRate = speedRef.current;
      audio.muted = mutedRef.current;
      narrationAudioRef.current = audio;

      let finished = false;
      const completeOnce = () => {
        if (finished || activeRunNonceRef.current !== runNonce) return;
        finished = true;
        narrationAudioRef.current = null;
        onDone();
      };

      audio.onended = completeOnce;
      audio.onerror = () => {
        if (finished || activeRunNonceRef.current !== runNonce) return;
        stepTimerRef.current = window.setTimeout(
          completeOnce,
          Math.max(1800, fallbackDurationMs / speedRef.current)
        );
      };

      void audio.play().catch(() => {
        if (finished || activeRunNonceRef.current !== runNonce) return;
        stepTimerRef.current = window.setTimeout(
          completeOnce,
          Math.max(1800, fallbackDurationMs / speedRef.current)
        );
      });
    },
    []
  );

  const playQuranQueue = useCallback(
    (
      queue: Array<{ cardId: string; ayahNumber: number; url: string }>,
      runNonce: number,
      onComplete: () => void
    ) => {
      quranQueueRef.current = [...queue];
      const next = () => {
        if (activeRunNonceRef.current !== runNonce) return;
        const entry = quranQueueRef.current.shift();
        if (!entry) {
          setActiveQuranRecitingKey(null);
          onComplete();
          return;
        }
        setActiveQuranRecitingKey(`${entry.cardId}:${entry.ayahNumber}`);
        const audio = new Audio(entry.url);
        audio.muted = mutedRef.current;
        quranAudioRef.current = audio;
        audio.onended = next;
        audio.onerror = next;
        void audio.play().catch(next);
      };
      next();
    },
    []
  );

  const upsertStepItemOnCanvas = useCallback(
    (step: CompiledLessonStep, durationMs: number, skipPersist = false): CanvasBoardItem | null => {
      const act = step.action || {};
      const type = String(act.type || '');
      const id = String(act.id || `compiled-${step.stepId}`);

      if (type === 'highlight_box') {
        const targetId = typeof act.targetId === 'string' ? act.targetId : undefined;
        const targetItem = targetId
          ? itemsRef.current.find((i) => i.id === targetId)
          : itemsRef.current[itemsRef.current.length - 1];
        const matchText = typeof act.matchText === 'string' ? act.matchText : undefined;
        const label = typeof act.label === 'string' ? act.label : 'Fokus Penting';
        let matchedIndices: number[] | undefined;

        if (targetItem?.kind === 'handwriting') {
          const lines = normalizeBoardNewlines(targetItem.text).split('\n');
          const hits = findMatchedLineIndices(lines, matchText, label, step.narration);
          if (hits.length > 0) matchedIndices = hits;
        } else if (targetItem?.kind === 'table') {
          const rowTexts = targetItem.rows.map((r) => r.join(' '));
          const hits = findMatchedLineIndices(rowTexts, matchText, label, step.narration);
          if (hits.length > 0) matchedIndices = hits;
        }

        setHighlightBox({
          id: `hl-${step.stepId}-${Date.now()}`,
          targetX: Number(act.targetX) || targetItem?.x || 60,
          targetY: Number(act.targetY) || targetItem?.y || 100,
          width: Number(act.width) || 460,
          height: Number(act.height) || 120,
          label,
          matchText,
          targetItemId: targetItem?.id,
          matchedIndices,
        });
        return null;
      }

      setHighlightBox(null);
      let nextItem: CanvasBoardItem | null = null;

      if (type === 'write_handwriting') {
        const rawColor = act.color;
        const color: InkColor =
          rawColor === '#4f46e5' ||
          rawColor === '#dc2626' ||
          rawColor === '#059669' ||
          rawColor === '#1e293b'
            ? rawColor
            : '#1e293b';
        const hw: HandwritingCanvasItem = {
          kind: 'handwriting',
          id,
          text: String(act.text || step.narration),
          x: Number(act.x) || 60,
          y: Number(act.y) || 64,
          fontSize: Number(act.fontSize) || 22,
          color,
          isBold: Boolean(act.isBold),
          underline: Boolean(act.underline),
          durationMs: Math.max(900, Math.min(durationMs, 9000)),
          syncState: 'typing',
          syncNonce: Date.now(),
          isActiveStep: true,
          instantComplete: false,
        };
        nextItem = hw;
      } else if (type === 'show_dalil_card') {
        const dalilItem: DalilCanvasItem = {
          kind: 'dalil_card',
          id,
          category:
            act.category === 'ulama' || act.category === 'kaidah' ? act.category : 'hadith',
          title: String(act.title || 'Dalil Hadits & Ulama'),
          source: String(act.source || 'Sumber Masyhur'),
          arabic: typeof act.arabic === 'string' && act.arabic.trim() ? act.arabic.trim() : undefined,
          latin: typeof act.latin === 'string' && act.latin.trim() ? act.latin.trim() : undefined,
          translation: String(act.translation || ''),
          note: typeof act.note === 'string' && act.note.trim() ? act.note.trim() : undefined,
          x: Number(act.x) || 620,
          y: Number(act.y) || 110,
        };
        nextItem = dalilItem;
      } else if (type === 'draw_schema') {
        const schemaItem: SchemaCanvasItem = {
          kind: 'schema',
          id,
          title: String(act.title || 'Skema Materi'),
          schemaType:
            act.schemaType === 'mindmap' ||
            act.schemaType === 'sequence' ||
            act.schemaType === 'timeline'
              ? act.schemaType
              : 'flowchart',
          mermaidCode: String(act.mermaidCode || ''),
          caption: typeof act.caption === 'string' ? act.caption : undefined,
          x: Number(act.x) || 60,
          y: Number(act.y) || 220,
        };
        nextItem = schemaItem;
      } else if (type === 'draw_chart') {
        const rawChartItems = Array.isArray(act.items) ? act.items : [];
        const chartItem: ChartCanvasItem = {
          kind: 'chart',
          id,
          title: String(act.title || 'Diagram Proporsi'),
          chartType: act.chartType === 'bar' ? 'bar' : 'donut',
          unit: typeof act.unit === 'string' ? act.unit : undefined,
          items: rawChartItems
            .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
            .map((x) => ({
              label: String(x.label ?? ''),
              value: Number(x.value) || 0,
              note: typeof x.note === 'string' ? x.note : undefined,
            }))
            .filter((x) => x.label && x.value > 0),
          caption: typeof act.caption === 'string' ? act.caption : undefined,
          x: Number(act.x) || 60,
          y: Number(act.y) || 220,
        };
        nextItem = chartItem;
      } else if (type === 'draw_table') {
        const tbl: TableCanvasItem = {
          kind: 'table',
          id,
          title: String(act.title || 'Tabel'),
          headers: Array.isArray(act.headers) ? act.headers.map(String) : [],
          rows: Array.isArray(act.rows)
            ? act.rows.filter(Array.isArray).map((r) => r.map(String))
            : [],
          x: Number(act.x) || 60,
          y: Number(act.y) || 160,
        };
        nextItem = tbl;
      } else if (type === 'render_math') {
        const math: MathCardCanvasItem = {
          kind: 'math_card',
          id,
          title: typeof act.title === 'string' ? act.title : undefined,
          latex: String(act.latex || ''),
          caption: typeof act.caption === 'string' ? act.caption : undefined,
          x: Number(act.x) || 60,
          y: Number(act.y) || 160,
          width: step.prebakedMath?.width || 440,
          height: step.prebakedMath?.height || 150,
          status: step.prebakedMath?.dataUrl ? 'ready' : 'error',
          imageUrl: step.prebakedMath?.dataUrl,
        };
        nextItem = math;
      } else if (type === 'generate_diagram') {
        const diag: DiagramCanvasItem = {
          kind: 'diagram',
          id,
          prompt: String(act.prompt || act.caption || ''),
          caption: String(act.caption || ''),
          x: Number(act.x) || 620,
          y: Number(act.y) || 110,
          width: step.prebakedDiagram?.width || 440,
          height: step.prebakedDiagram?.height || 340,
          status: step.prebakedDiagram?.dataUrl ? 'ready' : 'error',
          imageUrl: step.prebakedDiagram?.dataUrl,
          sourceLabel: step.prebakedDiagram?.sourceLabel,
          partAnchors: step.prebakedDiagram?.partAnchors,
        };
        nextItem = diag;
      } else if (type === 'quran_ayah' && step.prebakedQuran) {
        const q = step.prebakedQuran;
        const qItem: QuranAyahCanvasItem = {
          kind: 'quran_ayah',
          id,
          surahNumber: q.surahNumber,
          startAyah: q.startAyah,
          endAyah: q.endAyah,
          surahNameArabic: q.surahNameArabic,
          surahNameLatin: q.surahNameLatin,
          surahMeaning: q.surahMeaning,
          qariId: q.qariId,
          qariName: q.qariName,
          highlightNote: typeof act.highlightNote === 'string' ? act.highlightNote : undefined,
          tajwidHighlights: q.tajwidHighlights,
          mufrodat: Array.isArray(act.mufrodat)
            ? (act.mufrodat as QuranAyahCanvasItem['mufrodat'])
            : undefined,
          ayahs: q.ayahs,
          status: 'ready',
          x: Number(act.x) || 620,
          y: Number(act.y) || 96,
        };
        nextItem = qItem;
      } else if (type === 'socratic_prompt') {
        const existingSoc = itemsRef.current.find(
          (it): it is SocraticCardCanvasItem => it.kind === 'socratic_card' && it.id === id
        );
        const soc: SocraticCardCanvasItem = {
          kind: 'socratic_card',
          id,
          promptType:
            act.promptType === 'prediction' ||
            act.promptType === 'what_if' ||
            act.promptType === 'feynman'
              ? act.promptType
              : 'reasoning',
          question: String(act.question || ''),
          targetConcept: String(act.targetConcept || ''),
          hints: Array.isArray(act.hints) ? act.hints.map(String) : [],
          quickHypotheses: Array.isArray(act.quickHypotheses)
            ? act.quickHypotheses.map(String)
            : [],
          revealSummary: String(act.revealSummary || ''),
          x: Number(act.x) || 60,
          y: Number(act.y) || 260,
          revealedHintsCount: existingSoc?.revealedHintsCount ?? 0,
          attempts: existingSoc?.attempts ?? [],
          maxAttempts: existingSoc?.maxAttempts ?? 3,
          isEvaluating: false,
          isResolved: existingSoc?.isResolved ?? false,
          masteryStatus: existingSoc?.masteryStatus,
          takeaway: existingSoc?.takeaway,
        };
        nextItem = soc;
      }

      if (nextItem) {
        setItems((prev) => {
          const settled = prev.map((it) =>
            it.kind === 'handwriting'
              ? { ...it, isActiveStep: false, syncState: 'done' as const, instantComplete: true }
              : it
          );
          const idx = settled.findIndex((it) => it.id === nextItem!.id);
          const merged =
            idx >= 0
              ? settled.map((it, i) => (i === idx ? nextItem! : it))
              : [...settled, nextItem!];
          itemsRef.current = merged;
          if (!skipPersist) {
            schedulePersistBoard(merged);
          }
          return merged;
        });
        if (!skipPersist) {
          scheduleColumnReflow(nextItem.id);
        }
      }

      return nextItem;
    },
    [scheduleColumnReflow, schedulePersistBoard]
  );

  upsertStepItemOnCanvasRef.current = upsertStepItemOnCanvas;

  const playStepRef = useRef<(index: number) => void>(() => undefined);

  const playStep = useCallback(
    (index: number) => {
      if (steps.length === 0) return;
      if (index >= steps.length) {
        void finishLessonAndSyncLms();
        return;
      }
      const clampedIdx = Math.max(0, index);
      const step = steps[clampedIdx]!;
      activeRunNonceRef.current += 1;
      const runNonce = activeRunNonceRef.current;

      stopAllAudio();
      setError(null);
      setDetourCard(null);
      setStudentSelection(null);
      setCurrentStepIndex(clampedIdx);
      currentStepIdxRef.current = clampedIdx;
      saveStepCheckpoint(clampedIdx, false);
      setPhase('playing');
      setSubtitle(step.narration);

      if (step.cameraFocus) {
        if (!isFollowingRef.current) {
          isFollowingRef.current = true;
          setIsFollowingTutor(true);
        }
        setCameraFocus({ ...step.cameraFocus });
      }

      const estMs = Math.max(2500, (step.estimatedDurationSec || 5) * 1000);
      const renderedItem = upsertStepItemOnCanvas(step, estMs);
      const stepPersistKey = `${pkgKey}:${step.stepId}`;
      if (step.narration && !persistedStepKeysRef.current.has(stepPersistKey)) {
        persistedStepKeysRef.current.add(stepPersistKey);
        persistDialogMessage('tutor', 'voice', step.narration, {
          stepId: step.stepId,
          lessonId: moduleContext?.activeLesson?.id,
        });
      }

      const onNarrationFinished = () => {
        if (activeRunNonceRef.current !== runNonce) return;
        setItems((prev) =>
          prev.map((it) =>
            it.kind === 'handwriting'
              ? { ...it, isActiveStep: false, syncState: 'done' as const, instantComplete: true }
              : it
          )
        );

        const actType = String(step.action?.type || '');
        if (actType === 'socratic_prompt') {
          setPhase('waiting_socratic');
          return;
        }

        if (
          actType === 'quran_ayah' &&
          renderedItem?.kind === 'quran_ayah' &&
          step.action?.autoRecite !== false
        ) {
          const queue = renderedItem.ayahs
            .map((a) => ({
              cardId: renderedItem.id,
              ayahNumber: a.number,
              url: a.audioByQari[renderedItem.qariId] || a.audioUrl,
            }))
            .filter((q) => Boolean(q.url));
          if (queue.length > 0) {
            setPhase('waiting_quran');
            playQuranQueue(queue, runNonce, () => {
              if (activeRunNonceRef.current !== runNonce) return;
              playStepRef.current(clampedIdx + 1);
            });
            return;
          }
        }

        // Smooth short breath before advancing to next step
        stepTimerRef.current = window.setTimeout(() => {
          if (activeRunNonceRef.current !== runNonce) return;
          playStepRef.current(clampedIdx + 1);
        }, 550);
      };

      const apiBase = resolveApiBaseUrl();
      if (step.audioUrl) {
        const resolvedUrl = step.audioUrl.startsWith('http')
          ? step.audioUrl
          : `${apiBase}${step.audioUrl}`;
        playAudioUrl(resolvedUrl, estMs, runNonce, onNarrationFinished);
      } else {
        stepTimerRef.current = window.setTimeout(
          onNarrationFinished,
          Math.max(2000, estMs / speedRef.current)
        );
      }
    },
    [finishLessonAndSyncLms, playAudioUrl, playQuranQueue, steps, stopAllAudio, upsertStepItemOnCanvas]
  );

  playStepRef.current = playStep;

  const startOrResume = useCallback(async () => {
    if (steps.length === 0) return;
    await onEnsureSession(moduleContext?.title);

    if (phaseRef.current === 'paused') {
      if (narrationAudioRef.current) {
        setPhase('playing');
        void narrationAudioRef.current.play().catch(() => {
          playStep(Math.max(0, currentStepIdxRef.current));
        });
        return;
      }
      playStep(Math.max(0, currentStepIdxRef.current));
      return;
    }

    if (phaseRef.current === 'detour_waiting_resume' || phaseRef.current === 'detour_speaking') {
      stopAllAudio();
      setDetourCard(null);
      const nextIdx = Math.min(steps.length, Math.max(0, currentStepIdxRef.current) + 1);
      playStep(nextIdx);
      return;
    }

    if (phaseRef.current === 'completed') {
      completedSentForPkgRef.current = null;
      setItems([]);
      itemsRef.current = [];
      playStep(0);
      return;
    }

    playStep(Math.max(0, currentStepIdxRef.current < 0 ? 0 : currentStepIdxRef.current));
  }, [moduleContext?.title, onEnsureSession, playStep, steps.length, stopAllAudio]);

  const togglePause = useCallback(() => {
    if (phaseRef.current === 'playing') {
      if (narrationAudioRef.current) {
        narrationAudioRef.current.pause();
      }
      if (stepTimerRef.current) {
        window.clearTimeout(stepTimerRef.current);
        stepTimerRef.current = null;
      }
      setPhase('paused');
    } else if (phaseRef.current === 'paused' || phaseRef.current === 'idle') {
      void startOrResume();
    }
  }, [startOrResume]);

  const repeatCurrentStep = useCallback(() => {
    const idx = Math.max(0, currentStepIdxRef.current);
    playStep(idx);
  }, [playStep]);

  const goToPreviousStep = useCallback(() => {
    const prevIdx = currentStepIdxRef.current - 1;
    if (prevIdx >= 0) {
      playStep(prevIdx);
    }
  }, [playStep]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (narrationAudioRef.current) {
        narrationAudioRef.current.muted = next;
      }
      if (quranAudioRef.current) {
        quranAudioRef.current.muted = next;
      }
      return next;
    });
  }, []);

  const toggleSpeed = useCallback(() => {
    setPlaybackSpeed((prev) => {
      const next: PlaybackSpeed = prev === 1 ? 1.25 : 1;
      speedRef.current = next;
      if (narrationAudioRef.current) {
        narrationAudioRef.current.playbackRate = next;
      }
      return next;
    });
  }, []);

  const startSocraticVoiceListenRef = useRef<() => void>(() => undefined);

  const startSocraticVoiceListen = useCallback(() => {
    if (phaseRef.current !== 'waiting_socratic') return;
    const rec = createSpeechRecognition();
    if (!rec) return;

    if (speechRecRef.current) {
      try {
        speechRecRef.current.onresult = null;
        speechRecRef.current.onend = null;
        speechRecRef.current.stop();
      } catch {
        // Ignore
      }
    }

    let submitted = false;
    speechRecRef.current = rec;
    setIsVoiceListening(true);
    setLiveTranscript('');

    rec.onresult = (ev) => {
      let interim = '';
      let finalText = '';
      for (let i = 0; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        if (!res) continue;
        const txt = res[0]?.transcript?.trim() || '';
        if (!txt) continue;
        if (res.isFinal) {
          finalText += (finalText ? ' ' : '') + txt;
        } else {
          interim += (interim ? ' ' : '') + txt;
        }
      }
      const combined = (finalText || interim).trim();
      setLiveTranscript(combined);

      if (finalText.trim() && !submitted) {
        submitted = true;
        try {
          rec.stop();
        } catch {
          // Ignore
        }
        setIsVoiceListening(false);
        const activeCard = [...itemsRef.current]
          .reverse()
          .find((it): it is SocraticCardCanvasItem => it.kind === 'socratic_card' && !it.isResolved);
        if (activeCard) {
          void submitSocraticAnswerRef.current(activeCard.id, finalText.trim());
        }
      }
    };

    rec.onerror = () => {
      setIsVoiceListening(false);
    };

    rec.onend = () => {
      setIsVoiceListening(false);
      // If browser stopped due to short pause while still waiting for Socratic answer, auto-rearm gently
      if (!submitted && phaseRef.current === 'waiting_socratic' && speechRecRef.current === rec) {
        window.setTimeout(() => {
          if (phaseRef.current === 'waiting_socratic' && !submitted) {
            startSocraticVoiceListenRef.current();
          }
        }, 450);
      }
    };

    try {
      rec.start();
    } catch {
      setIsVoiceListening(false);
    }
  }, []);

  startSocraticVoiceListenRef.current = startSocraticVoiceListen;

  const submitSocraticAnswerRef = useRef<(cardId: string, answerText: string) => Promise<void>>(
    async () => undefined
  );

  // Auto-start microphone listening whenever Kak Arin finishes asking a Socratic question!
  useEffect(() => {
    if (enabled && phase === 'waiting_socratic') {
      const t = window.setTimeout(() => {
        startSocraticVoiceListenRef.current();
      }, 280);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [enabled, phase]);

  // Personal Socratic Evaluation (uses existing /api/evaluate-thinking + /api/tts!)
  const submitSocraticAnswer = useCallback(
    async (cardId: string, answerText: string) => {
      const card = itemsRef.current.find(
        (it): it is SocraticCardCanvasItem => it.kind === 'socratic_card' && it.id === cardId
      );
      if (!card || !answerText.trim()) return;

      activeRunNonceRef.current += 1;
      const runNonce = activeRunNonceRef.current;
      stopAllAudio();

      setItems((prev) =>
        prev.map((it) =>
          it.kind === 'socratic_card' && it.id === cardId ? { ...it, isEvaluating: true } : it
        )
      );

      try {
        const evalRes = await evaluateSocraticThinkingApi(
          {
            topicTitle: moduleContext?.title || pkg?.payload.topicTitle || 'Pelajaran',
            promptType: card.promptType,
            question: card.question,
            targetConcept: card.targetConcept,
            studentAnswer: answerText.trim(),
            revealSummary: card.revealSummary,
            attemptCount: card.attempts.length + 1,
            hintsUsed: card.revealedHintsCount,
            cardId: card.id,
            moduleSlug: moduleContext?.moduleSlug,
            lessonId: moduleContext?.activeLesson?.id,
            previousTurns: card.attempts,
            sessionId: activeSessionId,
          },
          sessionToken
        );

        const isDone = Boolean(evalRes.shouldContinueTimeline);
        const masteryStatus: 'mastered' | 'needs_review' | undefined = isDone
          ? evalRes.masteryStatus === 'needs_review'
            ? 'needs_review'
            : 'mastered'
          : undefined;

        const spokenFeedback = evalRes.probingQuestion
          ? `${evalRes.feedbackNarration} ${evalRes.probingQuestion}`
          : evalRes.feedbackNarration;

        // Synthesize narrator audio FIRST so the Socratic feedback text & verdict appear
        // in exact sync with Kak Arin's voice (instead of spoiling text 2-4s before audio!)
        const tts = await synthesizeTtsApi(spokenFeedback);
        if (activeRunNonceRef.current !== runNonce) return;

        setItems((prev) => {
          const updated = prev.map((it) => {
            if (it.kind !== 'socratic_card' || it.id !== cardId) return it;
            return {
              ...it,
              isEvaluating: false,
              isResolved: isDone,
              masteryStatus,
              takeaway: isDone ? evalRes.boardTakeaway || it.revealSummary : it.takeaway,
              attempts: [
                ...it.attempts,
                {
                  studentAnswer: answerText.trim(),
                  verdict: evalRes.verdict,
                  feedback: evalRes.feedbackNarration,
                  probingQuestion: evalRes.probingQuestion,
                },
              ],
            };
          });
          itemsRef.current = updated;
          schedulePersistBoard(updated);
          return updated;
        });
        scheduleColumnReflow(cardId);

        persistDialogMessage('student', 'text', answerText.trim(), { cardId });
        persistDialogMessage('tutor', 'socratic_eval', spokenFeedback, {
          cardId,
          verdict: evalRes.verdict,
        });
        setSubtitle(spokenFeedback);

        const afterFeedback = () => {
          if (activeRunNonceRef.current !== runNonce) return;
          if (isDone) {
            playStepRef.current(Math.max(0, currentStepIdxRef.current) + 1);
          } else {
            setPhase('waiting_socratic');
          }
        };

        if (tts?.dataUrl) {
          playAudioUrl(tts.dataUrl, 4000, runNonce, afterFeedback);
        } else {
          stepTimerRef.current = window.setTimeout(afterFeedback, 2600);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal mengevaluasi jawaban.');
        setItems((prev) =>
          prev.map((it) =>
            it.kind === 'socratic_card' && it.id === cardId ? { ...it, isEvaluating: false } : it
          )
        );
      }
    },
    [activeSessionId, moduleContext?.title, pkg?.payload.topicTitle, playAudioUrl, stopAllAudio]
  );

  submitSocraticAnswerRef.current = submitSocraticAnswer;

  const revealSocraticHint = useCallback(
    (cardId: string) => {
      setItems((prev) =>
        prev.map((it) =>
          it.kind === 'socratic_card' && it.id === cardId
            ? { ...it, revealedHintsCount: Math.min(it.hints.length, it.revealedHintsCount + 1) }
            : it
        )
      );
      scheduleColumnReflow(cardId);
    },
    [scheduleColumnReflow]
  );

  const revealSocraticAndContinue = useCallback(
    (cardId: string) => {
      const card = itemsRef.current.find(
        (it): it is SocraticCardCanvasItem => it.kind === 'socratic_card' && it.id === cardId
      );
      if (card && sessionToken && moduleContext?.moduleSlug) {
        void reportSocraticRevealedApi(sessionToken, {
          moduleSlug: moduleContext.moduleSlug,
          lessonId: moduleContext.activeLesson?.id,
          cardId: card.id,
          sessionId: activeSessionId,
          attemptCount: Math.max(1, card.attempts.length + 1),
          hintsUsed: card.revealedHintsCount,
          revealSummary: card.revealSummary,
        });
      }
      setItems((prev) => {
        const updated = prev.map((it) =>
          it.kind === 'socratic_card' && it.id === cardId
            ? {
                ...it,
                isResolved: true,
                isEvaluating: false,
                masteryStatus: 'needs_review' as const,
                takeaway: it.revealSummary,
              }
            : it
        );
        itemsRef.current = updated;
        schedulePersistBoard(updated);
        return updated;
      });
      scheduleColumnReflow(cardId);
      playStep(Math.max(0, currentStepIdxRef.current) + 1);
    },
    [
      activeSessionId,
      moduleContext?.activeLesson?.id,
      moduleContext?.moduleSlug,
      playStep,
      scheduleColumnReflow,
      schedulePersistBoard,
      sessionToken,
    ]
  );

  // Interactive Detour Engine (Pause -> Contextual AI Answer + Callout + TTS -> Auto-Resume!)
  const askDetourQuestion = useCallback(
    async (
      studentMessage: string,
      boardSelection?: {
        itemId?: string;
        label?: string;
        detailText?: string;
        action?: StudentPointAction;
      }
    ) => {
      const cleanMsg = studentMessage.trim();
      if (!cleanMsg || !moduleContext || !sessionToken) return;

      activeRunNonceRef.current += 1;
      const runNonce = activeRunNonceRef.current;
      stopAllAudio();
      setError(null);
      setStudentSelection(null);
      setPhase('detour_loading');

      const curIdx = Math.max(0, currentStepIdxRef.current);
      const summarySoFar = steps.slice(0, curIdx + 1).map(summarizeStep);
      const curNarration = steps[curIdx]?.narration;

      try {
        const res = await sendModuleDetourQuestion(sessionToken, {
          moduleSlug: moduleContext.moduleSlug,
          lessonId: moduleContext.activeLesson?.id,
          sessionId: activeSessionId,
          studentMessage: cleanMsg,
          currentStepIndex: curIdx,
          totalSteps: Math.max(1, steps.length),
          stepsSummarySoFar: summarySoFar,
          currentStepNarration: curNarration,
          boardSelection,
          recentDetourTurns: detourTurnsRef.current.slice(-6),
        });

        if (activeRunNonceRef.current !== runNonce) return;

        detourTurnsRef.current = [
          ...detourTurnsRef.current.slice(-6),
          { role: 'student', text: cleanMsg },
          { role: 'tutor', text: res.replyNarration },
        ];
        persistDialogMessage('student', 'text', cleanMsg, { detour: true });
        persistDialogMessage('tutor', 'voice', res.replyNarration, {
          detour: true,
          intent: res.intent,
        });

        setSubtitle(res.replyNarration);
        setDetourCard({
          studentQuestion: cleanMsg,
          replyNarration: res.replyNarration,
          calloutNote: res.calloutNote,
          intent: res.intent,
        });

        if (res.highlightTargetId) {
          const target = itemsRef.current.find((i) => i.id === res.highlightTargetId);
          if (target) {
            setHighlightBox({
              id: `detour-hl-${Date.now()}`,
              targetX: target.x,
              targetY: target.y,
              width: 460,
              height: 120,
              label: res.struggleTopic || 'Sorotan Jawaban',
              targetItemId: target.id,
            });
          }
        }

        const afterReplyAudio = () => {
          if (activeRunNonceRef.current !== runNonce) return;
          if (res.intent === 'resume_lesson') {
            setDetourCard(null);
            playStepRef.current(curIdx + 1);
          } else if (res.intent === 'repeat_current_step') {
            setDetourCard(null);
            playStepRef.current(curIdx);
          } else {
            setPhase('detour_waiting_resume');
          }
        };

        setPhase('detour_speaking');
        if (res.audioDataUrl) {
          playAudioUrl(res.audioDataUrl, 4500, runNonce, afterReplyAudio);
        } else {
          stepTimerRef.current = window.setTimeout(afterReplyAudio, 2500);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal menjawab pertanyaan selaan.');
        setPhase('detour_waiting_resume');
      }
    },
    [activeSessionId, moduleContext, playAudioUrl, sessionToken, steps, stopAllAudio]
  );

  const askAboutBoardSelection = useCallback(
    (selection: StudentBoardSelection, action: StudentPointAction) => {
      const prompt =
        action === 'repeat'
          ? `Kak, tolong ulangi penjelasan bagian "${selection.label}" dengan lebih sederhana dong.`
          : `Kak, aku masih bingung di bagian "${selection.label}". Tolong jelaskan bagian ini ya!`;
      void askDetourQuestion(prompt, {
        itemId: selection.itemId,
        label: selection.label,
        detailText: selection.detailText,
        action,
      });
    },
    [askDetourQuestion]
  );

  const toggleVoiceDetourMic = useCallback(() => {
    if (isVoiceListening) {
      speechRecRef.current?.stop();
      setIsVoiceListening(false);
      return;
    }
    const rec = createSpeechRecognition();
    if (!rec) {
      setError('Browser belum mendukung input suara cepat (STT). Silakan ketik pertanyaanmu di bawah.');
      return;
    }
    // Pause playback immediately so mic doesn't hear Kak Arin's audio!
    if (phaseRef.current === 'playing' || phaseRef.current === 'waiting_quran') {
      stopAllAudio();
      setPhase('paused');
    }
    speechRecRef.current = rec;
    setIsVoiceListening(true);
    rec.onresult = (ev) => {
      setIsVoiceListening(false);
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        if (activeSocraticCard && phaseRef.current === 'waiting_socratic') {
          void submitSocraticAnswer(activeSocraticCard.id, transcript);
        } else {
          void askDetourQuestion(transcript);
        }
      }
    };
    rec.onerror = () => {
      setIsVoiceListening(false);
    };
    rec.onend = () => {
      setIsVoiceListening(false);
    };
    try {
      rec.start();
    } catch {
      setIsVoiceListening(false);
    }
  }, [activeSocraticCard, askDetourQuestion, isVoiceListening, stopAllAudio, submitSocraticAnswer]);

  const playQuranAyahManual = useCallback(
    (cardId: string, ayahNumber: number) => {
      const card = itemsRef.current.find(
        (i): i is QuranAyahCanvasItem => i.kind === 'quran_ayah' && i.id === cardId
      );
      const ayah = card?.ayahs.find((a) => a.number === ayahNumber);
      const url = ayah ? ayah.audioByQari[card!.qariId] || ayah.audioUrl : '';
      if (!card || !url) return;
      activeRunNonceRef.current += 1;
      playQuranQueue([{ cardId, ayahNumber, url }], activeRunNonceRef.current, () => undefined);
    },
    [playQuranQueue]
  );

  const playQuranAllManual = useCallback(
    (cardId: string) => {
      const card = itemsRef.current.find(
        (i): i is QuranAyahCanvasItem => i.kind === 'quran_ayah' && i.id === cardId
      );
      if (!card) return;
      const queue = card.ayahs
        .map((a) => ({ cardId, ayahNumber: a.number, url: a.audioByQari[card.qariId] || a.audioUrl }))
        .filter((q) => Boolean(q.url));
      if (queue.length === 0) return;
      activeRunNonceRef.current += 1;
      playQuranQueue(queue, activeRunNonceRef.current, () => undefined);
    },
    [playQuranQueue]
  );

  const changeQuranQari = useCallback((cardId: string, qariId: string) => {
    setItems((prev) =>
      prev.map((it) => (it.kind === 'quran_ayah' && it.id === cardId ? { ...it, qariId } : it))
    );
  }, []);

  const fitAllBoard = useCallback(() => {
    setIsFollowingTutor(false);
    setCameraFocus({ x: 460, y: 280, zoom: 0.78 });
  }, []);

  const followTutor = useCallback(() => {
    setIsFollowingTutor(true);
    const cur = steps[Math.max(0, currentStepIdxRef.current)];
    if (cur?.cameraFocus) setCameraFocus(cur.cameraFocus);
  }, [steps]);

  const onManualCameraMove = useCallback(() => {
    setIsFollowingTutor(false);
  }, []);

  const restoreBoardItems = useCallback((savedItems: CanvasBoardItem[]) => {
    if (!Array.isArray(savedItems) || savedItems.length === 0) return;
    const settled = savedItems.map((it) =>
      it.kind === 'handwriting'
        ? { ...it, isActiveStep: false, syncState: 'done' as const, instantComplete: true }
        : it
    );
    itemsRef.current = settled;
    setItems(settled);
    const last = settled[settled.length - 1];
    scheduleColumnReflow(last?.id);
  }, [scheduleColumnReflow]);

  return {
    hasCompiledPackage: steps.length > 0,
    packageVersion: pkg?.version ?? 1,
    totalSteps: steps.length,
    currentStepIndex,
    phase,
    playbackSpeed,
    isMuted,
    items,
    activeSocraticCard,
    highlightBox,
    studentSelection,
    cameraFocus,
    isFollowingTutor,
    subtitle,
    activeQuranRecitingKey,
    detourCard,
    isVoiceListening,
    liveTranscript,
    isSpeaking: phase === 'playing' || phase === 'detour_speaking',
    isBusy: phase === 'detour_loading',
    error,
    startOrResume,
    togglePause,
    repeatCurrentStep,
    goToPreviousStep,
    toggleSpeed,
    toggleMute,
    submitSocraticAnswer,
    revealSocraticHint,
    revealSocraticAndContinue,
    askDetourQuestion,
    askAboutBoardSelection,
    toggleVoiceDetourMic,
    selectBoardTarget: setStudentSelection,
    onManualCameraMove,
    fitAllBoard,
    followTutor,
    dismissError: () => setError(null),
    playQuranAyah: playQuranAyahManual,
    playQuranAll: playQuranAllManual,
    stopQuranAudio: stopAllAudio,
    changeQuranQari,
    restoreBoardItems,
  };
}
