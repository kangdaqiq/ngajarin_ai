import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  AlertCircle,
  BookOpen,
  Brain,
  CheckCircle2,
  Crosshair,
  Menu,
  MessageCircleQuestion,
  Mic,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipBack,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { InteractiveCanvas } from './components/InteractiveCanvas';
import { FloatingReferenceDock } from './components/FloatingReferenceDock';
import { LiveTutorDock } from './components/LiveTutorDock';
import { ChatInputBar } from './components/ChatInputBar';
import { VoiceEqualizer } from './components/VoiceEqualizer';
import { HistorySidebar } from './components/HistorySidebar';
import {
  useLiveWhiteboardTutor,
  type ModuleLessonCompletedEvent,
} from './hooks/useLiveWhiteboardTutor';
import { useCompiledModulePlayer } from './hooks/useCompiledModulePlayer';
import {
  createStudentSession,
  deleteStudentSession,
  devLoginAsStudent,
  exchangeLmsJwtToken,
  fetchLmsModuleContext,
  fetchStudentSessionDetail,
  fetchStudentSessions,
  initStudentAuth,
  patchStudentSession,
  type ChatMessageItem,
  type ChatSessionListItem,
  type ClientModuleContextSummary,
  type LmsLaunchMode,
  type StoredLayoutState,
  type StudentProfile,
} from './utils/sessionApi';
import ngajarinIcon from './assets/ngajarin-icon.png';
import ngajarinWordmark from './assets/ngajarin-wordmark.png';
import {
  clearGuestChatFromUrlAndStorage,
  ensureGuestChatIdInUrl,
  loadGuestBoardSnapshot,
  readGuestChatIdFromUrl,
  saveGuestBoardSnapshot,
} from './utils/guestSessionStorage';
import type {
  CanvasBoardItem,
  DiagramCanvasItem,
  QuranAyahCanvasItem,
  TeachingStyle,
} from './types/lesson';

export function App() {
  const [teachingStyle, setTeachingStyle] = useState<TeachingStyle>('socratic');
  const [headerBottom, setHeaderBottom] = useState<number>(58);
  const headerRef = useRef<HTMLElement | null>(null);

  // LMS Student Auth & Persistent Chat History state
  const [studentUser, setStudentUser] = useState<StudentProfile | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [devModeEnabled, setDevModeEnabled] = useState(false);
  const [devAccounts, setDevAccounts] = useState<StudentProfile[]>([]);
  const [lmsLoginUrl, setLmsLoginUrl] = useState('https://millatuna.jagattech.my.id/login');
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ChatSessionListItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeLayoutState, setActiveLayoutState] = useState<StoredLayoutState | null>(null);
  const [activeMessages, setActiveMessages] = useState<ChatMessageItem[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // LMS Module Integration & Iframe Embed state
  const [isEmbedMode, setIsEmbedMode] = useState(false);
  const [allowedParentOrigins, setAllowedParentOrigins] = useState<string[]>([]);
  const [moduleContext, setModuleContext] = useState<ClientModuleContextSummary | null>(null);
  const [launchMode, setLaunchMode] = useState<LmsLaunchMode>('free_tutor');
  const [lessonToast, setLessonToast] = useState<string | null>(null);
  const [forceLiveMode, setForceLiveMode] = useState(false);

  const sessionTokenRef = useRef<string | null>(null);
  sessionTokenRef.current = sessionToken;
  const allowedParentOriginsRef = useRef<string[]>([]);
  allowedParentOriginsRef.current = allowedParentOrigins;
  const moduleContextRef = useRef<ClientModuleContextSummary | null>(null);
  moduleContextRef.current = moduleContext;

  const notifyParentLms = useCallback((payload: Record<string, unknown>) => {
    if (typeof window === 'undefined' || window.parent === window) return;
    const origins = allowedParentOriginsRef.current;
    const targetOrigin = origins.length === 1 ? origins[0]! : '*';
    try {
      window.parent.postMessage(payload, targetOrigin);
    } catch {
      // Ignore cross-origin postMessage restrictions
    }
  }, []);

  const refreshSessionsList = useCallback(async (token: string) => {
    setIsLoadingSessions(true);
    try {
      const list = await fetchStudentSessions(token);
      setSessions(list);
    } catch (err) {
      console.warn('[History] Failed to load sessions:', err);
    } finally {
      setIsLoadingSessions(false);
    }
  }, []);

  const ensureActiveSession = useCallback(
    async (initialPrompt?: string): Promise<string | null> => {
      if (activeSessionId) return activeSessionId;
      const token = sessionTokenRef.current;
      if (!token) return null;

      const cleanTitle = initialPrompt
        ?.replace(/\[[^\]]+\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 52);
      const activeMod = moduleContextRef.current;
      const created = await createStudentSession(token, {
        title:
          activeMod?.title ||
          (cleanTitle && cleanTitle.length >= 4 ? cleanTitle : undefined),
        subjectTag: activeMod?.elements[0],
        lmsModuleId: activeMod?.moduleId,
        lmsModuleSlug: activeMod?.moduleSlug,
        lmsLessonId: activeMod?.activeLesson ? String(activeMod.activeLesson.id) : undefined,
        launchMode: activeMod ? activeMod.launchMode : 'free_tutor',
        teachingStyle,
      });
      setActiveSessionId(created.id);
      setActiveMessages([]);
      setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      return created.id;
    },
    [activeSessionId, teachingStyle]
  );

  const handleSessionSynced = useCallback((sessionId: string, title: string) => {
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.id === sessionId);
      if (idx < 0) return prev;
      const existing = prev[idx]!;
      const updated: ChatSessionListItem = {
        ...existing,
        title,
        updatedAt: new Date().toISOString(),
      };
      return [updated, ...prev.filter((s) => s.id !== sessionId)];
    });
    const token = sessionTokenRef.current;
    if (token) {
      void fetchStudentSessionDetail(token, sessionId)
        .then((detail) => {
          setActiveMessages(detail.messages);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === detail.id
                ? {
                  ...s,
                  title: detail.title,
                  messageCount: detail.messageCount,
                  boardItemCount: detail.boardItemCount,
                  masteredCount: detail.masteredCount,
                  updatedAt: detail.updatedAt,
                }
                : s
            )
          );
        })
        .catch(() => undefined);
    }
  }, []);

  const handleModuleLessonCompleted = useCallback(
    (evt: ModuleLessonCompletedEvent) => {
      setModuleContext((prev) => {
        if (!prev || prev.moduleSlug !== evt.moduleSlug) return prev;
        const completedSet = new Set(evt.completedLessonIds ?? [...prev.completedLessonIds, evt.lessonId]);
        return {
          ...prev,
          progressPercent: evt.progressPercent ?? prev.progressPercent,
          completedLessonIds: Array.from(completedSet),
          outline: prev.outline.map((o) =>
            completedSet.has(o.id) ? { ...o, completed: true } : o
          ),
        };
      });
      setLessonToast(
        `Alhamdulillah! Sub-bab "${evt.lessonTitle}" ditandai selesai di LMS (${evt.progressPercent ?? 100}%).`
      );
      window.setTimeout(() => setLessonToast(null), 6500);
      notifyParentLms({
        type: 'NGAJARIN_LESSON_COMPLETED',
        moduleId: evt.moduleId,
        moduleSlug: evt.moduleSlug,
        lessonId: evt.lessonId,
        lessonTitle: evt.lessonTitle,
        progressPercent: evt.progressPercent ?? 0,
        completedLessonIds: evt.completedLessonIds ?? [],
        nextLessonId: evt.nextLessonId ?? null,
      });
    },
    [notifyParentLms]
  );

  const handleModuleLessonSwitched = useCallback(
    (nextContext: ClientModuleContextSummary) => {
      setModuleContext(nextContext);
      setLaunchMode(nextContext.launchMode);
      if (nextContext.activeLesson) {
        setLessonToast(
          `Berpindah ke Sub-bab ${nextContext.activeLesson.orderIndex}: ${nextContext.activeLesson.title}`
        );
        window.setTimeout(() => setLessonToast(null), 4500);
        notifyParentLms({
          type: 'NGAJARIN_LESSON_SWITCHED',
          moduleId: nextContext.moduleId,
          moduleSlug: nextContext.moduleSlug,
          lessonId: nextContext.activeLesson.id,
          lessonTitle: nextContext.activeLesson.title,
          progressPercent: nextContext.progressPercent,
        });
      }
    },
    [notifyParentLms]
  );

  const liveTutor = useLiveWhiteboardTutor({
    teachingStyle,
    sessionToken,
    activeSessionId,
    moduleSlug: moduleContext?.moduleSlug ?? null,
    lessonId: moduleContext?.activeLesson?.id ?? null,
    launchMode,
    onEnsureSession: ensureActiveSession,
    onSessionSynced: handleSessionSynced,
    onModuleLessonCompleted: handleModuleLessonCompleted,
    onModuleLessonSwitched: handleModuleLessonSwitched,
  });

  // Notify parent LMS frame of connection state transitions
  useEffect(() => {
    notifyParentLms({
      type: 'NGAJARIN_SESSION_STATE',
      status: liveTutor.status,
      isConnected: liveTutor.isConnected,
      moduleSlug: moduleContext?.moduleSlug ?? null,
      lessonId: moduleContext?.activeLesson?.id ?? null,
    });
  }, [liveTutor.status, liveTutor.isConnected, moduleContext?.moduleSlug, moduleContext?.activeLesson?.id, notifyParentLms]);

  // Bootstrap LMS SSO / stored Bearer session / dev simulation account on load
  useEffect(() => {
    let cancelled = false;
    void initStudentAuth().then((res) => {
      if (cancelled) return;
      setDevModeEnabled(res.devModeEnabled);
      setDevAccounts(res.devAccounts);
      if (res.lmsLoginUrl) setLmsLoginUrl(res.lmsLoginUrl);
      setIsEmbedMode(res.embedMode);
      if (res.allowedParentOrigins.length > 0) {
        setAllowedParentOrigins(res.allowedParentOrigins);
      }
      if (res.defaultMode) {
        setTeachingStyle(res.defaultMode);
      }
      if (res.launchMode) {
        setLaunchMode(res.launchMode);
      }
      if (res.moduleContext) {
        setModuleContext(res.moduleContext);
      }
      if (res.authError) setAuthError(res.authError);
      if (res.user && res.sessionToken) {
        setStudentUser(res.user);
        setSessionToken(res.sessionToken);
        if (res.activeSession) {
          setActiveSessionId(res.activeSession.id);
          setActiveLayoutState(res.activeSession.layoutState ?? null);
          setActiveMessages(res.activeSession.messages);
          setTeachingStyle(res.defaultMode ?? res.activeSession.teachingStyle);
          liveTutor.restoreSessionSnapshot(res.activeSession);
        }
        void refreshSessionsList(res.sessionToken);
        notifyParentLms({
          type: 'NGAJARIN_READY',
          sessionId: res.activeSession?.id ?? null,
          moduleSlug: res.moduleContext?.moduleSlug ?? null,
          lessonId: res.moduleContext?.activeLesson?.id ?? null,
        });
      } else if (!res.embedMode) {
        // Guest (non-login) URL-scoped session restore (?chat=g-xxxx)
        const guestChatId = readGuestChatIdFromUrl();
        if (guestChatId) {
          const snap = loadGuestBoardSnapshot(guestChatId);
          if (snap && snap.boardItems.length > 0) {
            setTeachingStyle(snap.teachingStyle);
            liveTutor.restoreSessionSnapshot({
              id: snap.id,
              userId: 'guest',
              title: 'Sesi Tamu',
              subjectTag: null,
              lmsModuleId: null,
              lmsModuleSlug: null,
              lmsLessonId: null,
              launchMode: 'free_tutor',
              teachingStyle: snap.teachingStyle,
              masteredCount: 0,
              messageCount: 0,
              boardItemCount: snap.boardItems.length,
              createdAt: snap.updatedAt,
              updatedAt: snap.updatedAt,
              boardItems: snap.boardItems,
              layoutState: { leftY: 64, rightY: 118, lastFocusedItemId: null },
              summaryContext: '',
              messages: (snap.recentMessages ?? []).map((m, idx) => ({
                id: `guest-msg-${idx}`,
                sessionId: snap.id,
                role: m.role,
                kind: 'text' as const,
                content: m.content,
                createdAt: snap.updatedAt,
              })),
            });
          }
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [liveTutor.restoreSessionSnapshot, notifyParentLms, refreshSessionsList]);

  // Listen for Laravel parent iframe `postMessage` (`NGAJARIN_LMS_AUTH`, `NGAJARIN_SWITCH_LESSON`)
  useEffect(() => {
    const handlePostMessage = (event: MessageEvent) => {
      const allowed = allowedParentOriginsRef.current;
      if (allowed.length > 0 && !allowed.includes(event.origin)) {
        return;
      }
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'NGAJARIN_LMS_AUTH' && typeof data.token === 'string' && data.token.trim()) {
        void exchangeLmsJwtToken(data.token.trim())
          .then((res) => {
            setAuthError(null);
            setStudentUser(res.user);
            setSessionToken(res.sessionToken);
            if (Array.isArray(res.allowedParentOrigins) && res.allowedParentOrigins.length > 0) {
              setAllowedParentOrigins(res.allowedParentOrigins);
            }
            if (res.defaultMode) setTeachingStyle(res.defaultMode);
            if (res.launchMode) setLaunchMode(res.launchMode);
            setModuleContext(res.moduleContext ?? null);
            if (res.activeSession) {
              setActiveSessionId(res.activeSession.id);
              setActiveLayoutState(res.activeSession.layoutState ?? null);
              setActiveMessages(res.activeSession.messages);
              liveTutor.restoreSessionSnapshot(res.activeSession);
            } else {
              setActiveSessionId(null);
              setActiveLayoutState(null);
              setActiveMessages([]);
              liveTutor.restoreSessionSnapshot(null);
            }
            void refreshSessionsList(res.sessionToken);
          })
          .catch((err) => {
            setAuthError(err instanceof Error ? err.message : 'Gagal autentikasi SSO LMS.');
          });
        return;
      }

      if (data.type === 'NGAJARIN_SWITCH_LESSON') {
        const token = sessionTokenRef.current;
        const slug =
          typeof data.moduleSlug === 'string' && data.moduleSlug.trim()
            ? data.moduleSlug.trim()
            : moduleContextRef.current?.moduleSlug;
        const lessonId =
          typeof data.lessonId === 'number' || typeof data.lessonId === 'string'
            ? data.lessonId
            : undefined;
        const nextLaunch: LmsLaunchMode =
          data.launchMode === 'lesson_qa' ? 'lesson_qa' : 'module_guided';
        if (!token || !slug) return;
        void fetchLmsModuleContext(token, slug, {
          lessonId,
          launchMode: nextLaunch,
          refresh: true,
        })
          .then((ctx) => {
            setModuleContext(ctx);
            setLaunchMode(nextLaunch);
            if (liveTutor.isConnected && ctx.activeLesson) {
              liveTutor.sendTextMessage(
                `[SISTEM_LMS] Siswa baru saja memilih Sub-bab ${ctx.activeLesson.orderIndex}: "${ctx.activeLesson.title}" (lessonId=${ctx.activeLesson.id}). Panggil switch_module_lesson(lessonId=${ctx.activeLesson.id}) lalu lanjutkan bimbingan sub-bab ini!`
              );
            }
          })
          .catch(() => undefined);
      }
    };
    window.addEventListener('message', handlePostMessage);
    return () => window.removeEventListener('message', handlePostMessage);
  }, [liveTutor.isConnected, liveTutor.restoreSessionSnapshot, liveTutor.sendTextMessage, refreshSessionsList]);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > 0) {
        setHeaderBottom(Math.ceil(rect.bottom));
      }
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  const handleNewSession = useCallback(() => {
    setActiveSessionId(null);
    setActiveMessages([]);
    liveTutor.restoreSessionSnapshot(null);
  }, [liveTutor]);

  const compiledRestoreRef = useRef<(items: CanvasBoardItem[]) => void>(() => undefined);

  const handleSelectSession = useCallback(
    async (sessionId: string) => {
      const token = sessionTokenRef.current;
      if (!token) return;
      try {
        const detail = await fetchStudentSessionDetail(token, sessionId);
        setActiveSessionId(detail.id);
        setActiveLayoutState(detail.layoutState ?? null);
        setActiveMessages(detail.messages);
        setTeachingStyle(detail.teachingStyle);
        liveTutor.restoreSessionSnapshot(detail);
        if (detail.boardItems.length > 0) {
          compiledRestoreRef.current(detail.boardItems);
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Gagal membuka sesi riwayat.');
      }
    },
    [liveTutor]
  );

  const handleRenameSession = useCallback(async (sessionId: string, title: string) => {
    const token = sessionTokenRef.current;
    if (!token) return;
    try {
      const updated = await patchStudentSession(token, sessionId, { title });
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? updated : s)));
    } catch (err) {
      console.warn('[History] Rename failed:', err);
    }
  }, []);

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      const token = sessionTokenRef.current;
      if (!token) return;
      try {
        await deleteStudentSession(token, sessionId);
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        if (activeSessionId === sessionId) {
          setActiveSessionId(null);
          setActiveMessages([]);
          liveTutor.restoreSessionSnapshot(null);
        }
      } catch (err) {
        console.warn('[History] Delete failed:', err);
      }
    },
    [activeSessionId, liveTutor]
  );

  const handleSwitchDevAccount = useCallback(
    async (studentId: string) => {
      try {
        const res = await devLoginAsStudent(studentId);
        setAuthError(null);
        setStudentUser(res.user);
        setSessionToken(res.sessionToken);
        setActiveSessionId(null);
        setActiveMessages([]);
        liveTutor.restoreSessionSnapshot(null);
        void refreshSessionsList(res.sessionToken);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Gagal berpindah akun simulasi.');
      }
    },
    [liveTutor, refreshSessionsList]
  );

  const isCompiledModeActive = Boolean(
    moduleContext?.playbackMode === 'compiled' &&
    moduleContext.compiledPackage &&
    !forceLiveMode
  );

  const compiledPlayer = useCompiledModulePlayer({
    moduleContext,
    sessionToken,
    activeSessionId,
    studentId: studentUser?.id ?? null,
    initialCompiledProgress: activeLayoutState?.compiledProgress,
    enabled: isCompiledModeActive,
    onEnsureSession: ensureActiveSession,
    onLessonCompleted: handleModuleLessonCompleted,
    onSessionBoardSaved: (updated) => {
      setSessions((prev) => {
        const exists = prev.some((s) => s.id === updated.id);
        return exists
          ? prev.map((s) => (s.id === updated.id ? updated : s))
          : [updated, ...prev];
      });
    },
    onMessageAppended: (msg) => {
      setActiveMessages((prev) =>
        prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
      );
      setSessions((prev) =>
        prev.map((s) =>
          s.id === msg.sessionId
            ? { ...s, messageCount: s.messageCount + 1, updatedAt: msg.createdAt }
            : s
        )
      );
    },
  });

  compiledRestoreRef.current = compiledPlayer.restoreBoardItems;

  // Reset forceLiveMode whenever user switches to another sub-bab with a compiled package
  useEffect(() => {
    if (moduleContext?.playbackMode === 'compiled') {
      setForceLiveMode(false);
    }
  }, [moduleContext?.moduleSlug, moduleContext?.activeLesson?.id, moduleContext?.playbackMode]);

  // Persist guest (non-login) board state + recent dialogue into localStorage bound to ?chat=g-xxxx URL
  const guestHasSavedRef = useRef(false);
  useEffect(() => {
    if (studentUser || isEmbedMode || moduleContext) return;
    if (liveTutor.items.length > 0 || liveTutor.recentMessages.length > 0) {
      const chatId = ensureGuestChatIdInUrl();
      if (chatId) {
        guestHasSavedRef.current = true;
        saveGuestBoardSnapshot(chatId, liveTutor.items, teachingStyle, liveTutor.recentMessages);
      }
    } else if (guestHasSavedRef.current) {
      guestHasSavedRef.current = false;
      clearGuestChatFromUrlAndStorage();
    }
  }, [isEmbedMode, liveTutor.items, liveTutor.recentMessages, moduleContext, studentUser, teachingStyle]);

  const activeItems = isCompiledModeActive ? compiledPlayer.items : liveTutor.items;
  const activeSocratic = isCompiledModeActive
    ? compiledPlayer.activeSocraticCard
    : liveTutor.activeSocraticCard;
  const activeQuranKey = isCompiledModeActive
    ? compiledPlayer.activeQuranRecitingKey
    : liveTutor.activeQuranRecitingKey;
  const activeSelection = isCompiledModeActive
    ? compiledPlayer.studentSelection
    : liveTutor.studentSelection;
  const activeHighlight = isCompiledModeActive
    ? compiledPlayer.highlightBox
    : liveTutor.highlightBox;
  const activeCamera = isCompiledModeActive ? compiledPlayer.cameraFocus : liveTutor.cameraFocus;
  const activeFollowing = isCompiledModeActive
    ? compiledPlayer.isFollowingTutor
    : liveTutor.isFollowingTutor;

  const latestQuranCard =
    [...activeItems]
      .reverse()
      .find((i): i is QuranAyahCanvasItem => i.kind === 'quran_ayah' && i.status === 'ready') ??
    null;

  const latestDiagramCard =
    [...activeItems]
      .reverse()
      .find((i): i is DiagramCanvasItem => i.kind === 'diagram' && i.status === 'ready') ?? null;

  const activeReferenceContext = activeSocratic
    ? `${activeSocratic.question} ${activeSocratic.attempts[activeSocratic.attempts.length - 1]?.probingQuestion || ''
    }`
    : isCompiledModeActive
      ? compiledPlayer.subtitle
      : `${liveTutor.aiSubtitle} ${liveTutor.userSubtitle}`;

  const showNarratorStageEq = isCompiledModeActive
    ? compiledPlayer.isSpeaking || Boolean(compiledPlayer.activeQuranRecitingKey)
    : (liveTutor.isAiSpeaking || Boolean(liveTutor.activeQuranRecitingKey)) &&
    !liveTutor.isConnecting;

  const handleStartModuleGuided = useCallback(() => {
    if (isCompiledModeActive) {
      void compiledPlayer.startOrResume();
      return;
    }
    const ctx = moduleContextRef.current;
    if (!ctx) {
      void liveTutor.startLiveSession();
      return;
    }
    const al = ctx.activeLesson;
    const initialPrompt =
      launchMode === 'lesson_qa' && al
        ? `Halo Kak Arin! Aku sedang membaca modul "${ctx.title}" sub-bab ${al.orderIndex}: "${al.title}". Aku ingin bertanya dan diskusi tentang sub-bab ini.`
        : al
          ? `Halo Kak Arin! Yuk mulai pandu aku belajar modul "${ctx.title}", dimulai dari Sub-bab ${al.orderIndex}: "${al.title}".`
          : `Halo Kak Arin! Yuk mulai pandu aku belajar modul "${ctx.title}".`;
    void liveTutor.startLiveSession(initialPrompt);
  }, [compiledPlayer, isCompiledModeActive, launchMode, liveTutor]);

  const handleSwitchToLiveFromCompiled = useCallback(() => {
    compiledPlayer.stopQuranAudio();
    setForceLiveMode(true);
    const ctx = moduleContextRef.current;
    const al = ctx?.activeLesson;
    const prompt =
      compiledPlayer.detourCard?.studentQuestion
        ? `Halo Kak Arin! Aku tadi sedang belajar sub-bab "${al?.title || ctx?.title}" di langkah ${compiledPlayer.currentStepIndex + 1}, dan aku masih ingin diskusi lebih lanjut soal: "${compiledPlayer.detourCard.studentQuestion}".`
        : `Halo Kak Arin! Aku sedang belajar modul "${ctx?.title || ''}" sub-bab "${al?.title || ''}" di langkah ${Math.max(1, compiledPlayer.currentStepIndex + 1)} dan ingin diskusi suara langsung denganmu.`;
    void liveTutor.startLiveSession(prompt);
  }, [compiledPlayer, liveTutor]);

  const combinedError = authError || (isCompiledModeActive ? compiledPlayer.error : liveTutor.error);

  return (
    <main
      className={`app-shell ${isEmbedMode ? 'is-lms-embed' : ''}`}
      style={{ '--header-bottom': `${headerBottom}px` } as CSSProperties}
    >
      <HistorySidebar
        isOpen={isSidebarOpen}
        user={studentUser}
        lmsLoginUrl={lmsLoginUrl}
        devModeEnabled={isEmbedMode ? false : devModeEnabled}
        devAccounts={isEmbedMode ? [] : devAccounts}
        sessions={sessions}
        activeSessionId={activeSessionId}
        activeMessages={activeMessages}
        isLoadingSessions={isLoadingSessions}
        onClose={() => setIsSidebarOpen(false)}
        onNewSession={handleNewSession}
        onSelectSession={(id) => void handleSelectSession(id)}
        onRenameSession={(id, title) => void handleRenameSession(id, title)}
        onDeleteSession={(id) => void handleDeleteSession(id)}
        onSwitchDevAccount={(sid) => void handleSwitchDevAccount(sid)}
      />

      <header
        ref={headerRef}
        className="top-status-bar"
        aria-label="Status NgajarIn — AI Tutor Board"
      >
        <button
          type="button"
          className="history-menu-btn"
          onClick={() => {
            setIsSidebarOpen(true);
            if (sessionToken) void refreshSessionsList(sessionToken);
          }}
          title="Buka Riwayat Belajar & Akun Siswa"
          aria-label="Buka Riwayat Belajar"
        >
          <Menu size={17} />
        </button>

        <div className="brand-chip" title="NgajarIn — AI Tutor Board">
          <img src={ngajarinIcon} alt="NgajarIn" className="brand-app-icon" draggable={false} />
          <img
            src={ngajarinWordmark}
            alt="NgajarIn"
            className="brand-wordmark"
            draggable={false}
          />

        </div>

        <nav className="mode-switcher" aria-label="Pilih gaya mengajar">
          <button
            type="button"
            className={`mode-tab ${teachingStyle === 'socratic' ? 'is-active' : ''}`}
            onClick={() => setTeachingStyle('socratic')}
            title="Guided Socratic: pondasi dulu, lalu Kartu Uji Logika & bimbingan bertahap"
          >
            <Brain size={14} />
            <span>Socratic</span>
          </button>
          <button
            type="button"
            className={`mode-tab ${teachingStyle === 'direct' ? 'is-active' : ''}`}
            onClick={() => setTeachingStyle('direct')}
            title="Mode Normal: penjelasan runtut & mendalam tanpa jeda kuis di tengah"
          >
            <Zap size={14} />
            <span>Normal</span>
          </button>
        </nav>

        <div className="status-indicator" role="status" aria-live="polite">
          {!combinedError &&
            !(isCompiledModeActive ? compiledPlayer.isBusy : liveTutor.isConnecting) &&
            ((isCompiledModeActive ? compiledPlayer.isSpeaking : liveTutor.isAiSpeaking) ||
              Boolean(activeQuranKey)) ? (
            <VoiceEqualizer
              active
              mode={activeQuranKey ? 'quran' : 'tutor'}
              variant="header"
            />
          ) : (
            <span
              className={`status-pulse ${combinedError
                  ? 'error'
                  : (isCompiledModeActive ? compiledPlayer.isBusy : liveTutor.isConnecting)
                    ? 'connecting'
                    : Boolean(activeSocratic) || (!isCompiledModeActive && liveTutor.status === 'drawing')
                      ? 'drawing'
                      : 'listening'
                }`}
            />
          )}
          <span>
            {isCompiledModeActive
              ? compiledPlayer.phase === 'detour_loading'
                ? 'Kak Arin menyiapkan jawaban…'
                : activeQuranKey
                  ? 'Melantunkan ayat Al-Qur’an…'
                  : compiledPlayer.phase === 'detour_speaking'
                    ? 'Kak Arin menjawab pertanyaanmu…'
                    : compiledPlayer.phase === 'detour_waiting_resume'
                      ? 'Jeda Selaan • Siap Lanjut'
                      : compiledPlayer.phase === 'waiting_socratic'
                        ? 'Menunggu jawaban Uji Logikamu…'
                        : compiledPlayer.phase === 'playing'
                          ? `Paket Guru v${compiledPlayer.packageVersion} • Langkah ${compiledPlayer.currentStepIndex + 1}/${compiledPlayer.totalSteps}`
                          : compiledPlayer.phase === 'completed'
                            ? 'Sub-bab Selesai!'
                            : `Siap Putar (${compiledPlayer.totalSteps} langkah)`
              : liveTutor.isConnecting
                ? 'Menghubungkan Kak Arin…'
                : liveTutor.activeQuranRecitingKey
                  ? 'Melantunkan ayat Al-Qur’an…'
                  : liveTutor.status === 'drawing'
                    ? 'Kak Arin sedang menulis di papan…'
                    : liveTutor.isAiSpeaking
                      ? 'Kak Arin berbicara…'
                      : liveTutor.activeSocraticCard
                        ? 'Menunggu jawaban Uji Logikamu…'
                        : liveTutor.isConnected
                          ? 'Terhubung • Mendengarkan'
                          : studentUser
                            ? `Hai, ${studentUser.name.split(' ')[0]}!`
                            : 'Kak Arin'}
          </span>
        </div>
      </header>

      {moduleContext && (
        <section className="lms-module-banner" aria-label="Konteks Modul LMS Aktif">
          <div className="lms-module-banner-info">
            <span className="lms-module-pill">
              <BookOpen size={13} />
              <span>
                {isCompiledModeActive
                  ? `Paket Guru v${compiledPlayer.packageVersion}`
                  : moduleContext.launchMode === 'lesson_qa'
                    ? 'Tanya Sub-bab'
                    : 'Modul Terpandu'}
              </span>
            </span>
            <strong className="lms-module-title" title={moduleContext.title}>
              {moduleContext.title}
            </strong>
            {moduleContext.activeLesson && (
              <span className="lms-module-lesson">
                Sub-bab {moduleContext.activeLesson.orderIndex}: {moduleContext.activeLesson.title}
              </span>
            )}
          </div>
          <div className="lms-module-banner-right">
            <span className="lms-module-progress" title="Progres modul di LMS">
              {moduleContext.progressPercent}%
            </span>
            {forceLiveMode && moduleContext.playbackMode === 'compiled' && (
              <button
                type="button"
                className="lms-module-start-btn"
                onClick={() => {
                  liveTutor.stopLiveSession();
                  setForceLiveMode(false);
                }}
              >
                <Play size={13} />
                <span>
                  Lanjutkan Materi (Langkah{' '}
                  {Math.min(compiledPlayer.totalSteps, Math.max(1, compiledPlayer.currentStepIndex + 1))}/
                  {compiledPlayer.totalSteps})
                </span>
              </button>
            )}
            {!isCompiledModeActive && !liveTutor.isConnected && !liveTutor.isConnecting && (
              <button
                type="button"
                className="lms-module-start-btn"
                onClick={handleStartModuleGuided}
              >
                <Play size={13} />
                <span>{launchMode === 'lesson_qa' ? 'Mulai Tanya' : 'Putar Sub-bab'}</span>
              </button>
            )}
            {isCompiledModeActive && compiledPlayer.phase === 'idle' && (
              <button
                type="button"
                className="lms-module-start-btn"
                onClick={() => void compiledPlayer.startOrResume()}
              >
                <Play size={13} />
                <span>Putar Paket Guru</span>
              </button>
            )}
          </div>
        </section>
      )}

      {lessonToast && (
        <div className="lms-lesson-toast" role="status" aria-live="polite">
          <CheckCircle2 size={16} />
          <span>{lessonToast}</span>
          <button
            type="button"
            className="btn-icon-sm"
            onClick={() => setLessonToast(null)}
            aria-label="Tutup notifikasi"
          >
            <X size={13} />
          </button>
        </div>
      )}

      <FloatingReferenceDock
        quranCard={latestQuranCard}
        diagramCard={latestDiagramCard}
        activeContextText={activeReferenceContext}
        isWaitingSocratic={Boolean(activeSocratic)}
        isCurrentStepReferenceCard={Boolean(
          (latestQuranCard &&
            (activeHighlight?.targetItemId === latestQuranCard.id ||
              (isCompiledModeActive &&
                compiledPlayer.currentStepIndex >= 0 &&
                moduleContext?.compiledPackage?.payload?.steps?.[compiledPlayer.currentStepIndex]
                  ?.action?.type === 'quran_ayah'))) ||
          (latestDiagramCard &&
            activeHighlight?.targetItemId === latestDiagramCard.id)
        )}
        hasLmsBanner={Boolean(moduleContext)}
        activeQuranRecitingKey={activeQuranKey}
        onPlayQuranAyah={isCompiledModeActive ? compiledPlayer.playQuranAyah : liveTutor.playQuranAyah}
        onStopQuranAudio={isCompiledModeActive ? compiledPlayer.stopQuranAudio : liveTutor.stopQuranAudio}
      />

      <InteractiveCanvas
        items={activeItems}
        highlightBox={activeHighlight}
        studentSelection={activeSelection}
        cameraFocus={activeCamera}
        isFollowingTutor={activeFollowing}
        isPaused={isCompiledModeActive && compiledPlayer.phase === 'paused'}
        isBusy={isCompiledModeActive ? compiledPlayer.isBusy : liveTutor.isConnecting}
        activeQuranRecitingKey={activeQuranKey}
        activeSocraticCardId={activeSocratic?.id ?? null}
        isVoiceListening={
          isCompiledModeActive
            ? compiledPlayer.isVoiceListening
            : liveTutor.isConnected && liveTutor.isMicActive && !liveTutor.isMicMuted
        }
        liveVoiceTranscript={isCompiledModeActive ? compiledPlayer.liveTranscript : ''}
        onManualCameraMove={
          isCompiledModeActive ? compiledPlayer.onManualCameraMove : liveTutor.onManualCameraMove
        }
        onSelectBoardTarget={
          isCompiledModeActive ? compiledPlayer.selectBoardTarget : liveTutor.selectBoardTarget
        }
        onSelectChoice={() => undefined}
        onRetrySocraticCard={liveTutor.retrySocraticCard}
        onPlayQuranAyah={isCompiledModeActive ? compiledPlayer.playQuranAyah : liveTutor.playQuranAyah}
        onPlayQuranAll={isCompiledModeActive ? compiledPlayer.playQuranAll : liveTutor.playQuranAll}
        onStopQuranAudio={isCompiledModeActive ? compiledPlayer.stopQuranAudio : liveTutor.stopQuranAudio}
        onChangeQuranQari={
          isCompiledModeActive ? compiledPlayer.changeQuranQari : liveTutor.changeQuranQari
        }
      />

      <div className="solvely-bottom-stack">
        {showNarratorStageEq && (
          <div
            className={`narrator-eq-stage ${activeQuranKey ? 'is-quran' : 'is-tutor'}`}
            role="status"
            aria-live="polite"
          >
            <span className="narrator-eq-dot" aria-hidden="true" />
            <span className="narrator-eq-name">
              {activeQuranKey ? 'Murattal Al-Qur’an' : 'Kak Arin'}
            </span>
            <VoiceEqualizer
              active
              mode={activeQuranKey ? 'quran' : 'tutor'}
              variant="stage"
            />
          </div>
        )}

        {combinedError && (
          <div className="error-banner solvely-error-banner" role="alert">
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span style={{ flex: 1 }}>{combinedError}</span>
            <button
              type="button"
              className="btn-icon-sm"
              onClick={() => {
                setAuthError(null);
                liveTutor.dismissError();
                compiledPlayer.dismissError();
              }}
              aria-label="Tutup pesan error"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {isCompiledModeActive && compiledPlayer.detourCard && (
          <div className="detour-callout-card" role="region" aria-label="Jawaban Selaan Kak Arin">
            <div className="detour-callout-header">
              <span className="detour-badge">
                <MessageCircleQuestion size={14} />
                <span>Jawaban Selaan Kak Arin</span>
              </span>
              <span className="detour-step-tag">
                Dijeda di Langkah {Math.max(1, compiledPlayer.currentStepIndex + 1)}/{compiledPlayer.totalSteps}
              </span>
            </div>
            <p className="detour-question">Kamu bertanya: “{compiledPlayer.detourCard.studentQuestion}”</p>
            <p className="detour-reply">{compiledPlayer.detourCard.replyNarration}</p>
            {compiledPlayer.detourCard.calloutNote && (
              <div className="detour-note-box">{compiledPlayer.detourCard.calloutNote}</div>
            )}
            <div className="detour-actions">
              <button
                type="button"
                className="detour-btn is-primary"
                onClick={() => void compiledPlayer.startOrResume()}
              >
                <Play size={13} />
                <span>
                  Lanjutkan Materi (Langkah{' '}
                  {Math.min(compiledPlayer.totalSteps, Math.max(1, compiledPlayer.currentStepIndex + 2))}/
                  {compiledPlayer.totalSteps})
                </span>
              </button>
              <button
                type="button"
                className="detour-btn"
                onClick={compiledPlayer.repeatCurrentStep}
              >
                <RotateCcw size={13} />
                <span>Ulangi Langkah Ini</span>
              </button>
              <button
                type="button"
                className="detour-btn"
                onClick={handleSwitchToLiveFromCompiled}
              >
                <Radio size={13} />
                <span>Diskusi Suara Live</span>
              </button>
            </div>
          </div>
        )}

        {activeSelection && (
          <div className="student-pointer-bar" role="region" aria-label="Aksi bagian papan yang ditunjuk">
            <div className="student-pointer-top">
              <span className="student-pointer-badge">
                <Crosshair size={13} />
                <span>Ditunjuk:</span>
              </span>
              <span className="student-pointer-label">{activeSelection.label}</span>
              <button
                type="button"
                className="student-pointer-close"
                onClick={() =>
                  isCompiledModeActive
                    ? compiledPlayer.selectBoardTarget(null)
                    : liveTutor.selectBoardTarget(null)
                }
                aria-label="Batalkan pilihan papan"
              >
                <X size={14} />
              </button>
            </div>
            <div className="student-pointer-actions">
              <button
                type="button"
                className="student-pointer-btn is-primary"
                onClick={() =>
                  isCompiledModeActive
                    ? compiledPlayer.askAboutBoardSelection(activeSelection, 'explain')
                    : liveTutor.askAboutBoardSelection(activeSelection, 'explain')
                }
              >
                <Sparkles size={13} />
                <span>Jelaskan ini</span>
              </button>
              <button
                type="button"
                className="student-pointer-btn"
                onClick={() =>
                  isCompiledModeActive
                    ? compiledPlayer.askAboutBoardSelection(activeSelection, 'repeat')
                    : liveTutor.askAboutBoardSelection(activeSelection, 'repeat')
                }
              >
                <RotateCcw size={13} />
                <span>Ulangi bagian ini</span>
              </button>
              <button
                type="button"
                className="student-pointer-btn"
                onClick={() =>
                  isCompiledModeActive
                    ? handleSwitchToLiveFromCompiled()
                    : liveTutor.askAboutBoardSelection(activeSelection, 'point')
                }
              >
                <Mic size={13} />
                <span>Tanya Live</span>
              </button>
            </div>
          </div>
        )}

        {isCompiledModeActive ? (
          <div className="compiled-player-dock" role="region" aria-label="Kontrol Pemutar Paket Modul">
            <div className="compiled-dock-left">
              <button
                type="button"
                className="compiled-play-btn"
                onClick={
                  compiledPlayer.phase === 'playing'
                    ? compiledPlayer.togglePause
                    : () => void compiledPlayer.startOrResume()
                }
                disabled={compiledPlayer.isBusy}
              >
                {compiledPlayer.phase === 'playing' ? <Pause size={15} /> : <Play size={15} />}
                <span>
                  {compiledPlayer.phase === 'playing'
                    ? 'Jeda'
                    : compiledPlayer.phase === 'completed'
                      ? 'Putar Ulang'
                      : compiledPlayer.currentStepIndex >= 0
                        ? 'Lanjutkan'
                        : 'Mulai Materi'}
                </span>
              </button>
              <span className="compiled-step-counter">
                Langkah {Math.max(0, compiledPlayer.currentStepIndex + 1)} / {compiledPlayer.totalSteps}
              </span>
              <button
                type="button"
                className="compiled-ctrl-btn"
                onClick={compiledPlayer.repeatCurrentStep}
                disabled={compiledPlayer.currentStepIndex < 0}
                title="Ulangi langkah saat ini"
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                className="compiled-ctrl-btn"
                onClick={compiledPlayer.goToPreviousStep}
                disabled={compiledPlayer.currentStepIndex <= 0}
                title="Kembali ke langkah sebelumnya"
                aria-label="Kembali ke langkah sebelumnya"
              >
                <SkipBack size={14} />
              </button>
              <button
                type="button"
                className="compiled-ctrl-btn"
                onClick={compiledPlayer.toggleSpeed}
                title="Ubah kecepatan narasi"
              >
                {compiledPlayer.playbackSpeed}×
              </button>
              <button
                type="button"
                className="compiled-ctrl-btn"
                onClick={compiledPlayer.toggleMute}
                title={compiledPlayer.isMuted ? 'Nyalakan suara narasi' : 'Bisukan (mute) suara narasi'}
                aria-label={compiledPlayer.isMuted ? 'Nyalakan suara' : 'Bisukan suara'}
              >
                {compiledPlayer.isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </div>

            <div className="compiled-dock-right">
              <button
                type="button"
                className="compiled-live-btn"
                onClick={handleSwitchToLiveFromCompiled}
                title="Sela materi dan ngobrol suara langsung (Live) dengan Kak Arin"
              >
                <Radio size={14} />
                <span>Tanya Live</span>
              </button>
            </div>
          </div>
        ) : (
          <LiveTutorDock
            status={liveTutor.status}
            teachingStyle={teachingStyle}
            hasActiveSocraticCard={Boolean(liveTutor.activeSocraticCard)}
            isConnected={liveTutor.isConnected}
            isConnecting={liveTutor.isConnecting}
            isMicActive={liveTutor.isMicActive}
            isMicMuted={liveTutor.isMicMuted}
            micLevel={liveTutor.micLevel}
            micNotice={liveTutor.micNotice}
            hasBoardItems={liveTutor.items.length > 0}
            isFollowingTutor={liveTutor.isFollowingTutor}
            onStartLive={moduleContext ? handleStartModuleGuided : () => void liveTutor.startLiveSession()}
            onStopLive={liveTutor.stopLiveSession}
            onToggleMicMute={liveTutor.toggleMicMute}
            onClearBoard={liveTutor.clearBoard}
            onFitAllBoard={liveTutor.fitAllBoard}
            onFollowTutor={liveTutor.followTutor}
          />
        )}

        <ChatInputBar
          isLoading={isCompiledModeActive ? compiledPlayer.isBusy : liveTutor.isConnecting}
          isLiveConnected={isCompiledModeActive ? true : liveTutor.isConnected}
          showSuggestions={!isCompiledModeActive && liveTutor.items.length === 0 && !liveTutor.isConnected}
          activeSocraticCard={activeSocratic}
          onSubmitPrompt={(prompt) =>
            isCompiledModeActive
              ? void compiledPlayer.askDetourQuestion(prompt)
              : void liveTutor.startLiveSession(prompt)
          }
          onAskFollowUp={(question) =>
            isCompiledModeActive
              ? void compiledPlayer.askDetourQuestion(question)
              : liveTutor.sendTextMessage(question)
          }
          onSubmitSocraticAnswer={(cardId, ans) =>
            isCompiledModeActive
              ? void compiledPlayer.submitSocraticAnswer(cardId, ans)
              : liveTutor.submitSocraticAnswer(cardId, ans)
          }
          onRevealSocraticHint={
            isCompiledModeActive ? compiledPlayer.revealSocraticHint : liveTutor.revealSocraticHint
          }
          onRevealSocraticAndContinue={
            isCompiledModeActive
              ? compiledPlayer.revealSocraticAndContinue
              : liveTutor.revealSocraticAndContinue
          }
        />
      </div>
    </main>
  );
}

export default App;
