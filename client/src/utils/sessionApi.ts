import type {
  CanvasBoardItem,
  DiagramPartAnchor,
  QuranAyahEntry,
  QuranTajwidHighlight,
  TeachingStyle,
  ThinkingEvaluationResult,
} from '../types/lesson';

export type LmsLaunchMode = 'module_guided' | 'lesson_qa' | 'free_tutor';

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
    ayahs: QuranAyahEntry[];
    tajwidHighlights?: QuranTajwidHighlight[];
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
  teachingStyle: TeachingStyle;
  moduleSlug: string;
  lessonId: number;
  lessonTitle: string;
  stepsCount: number;
  estimatedDurationSec: number;
  modelUsed: string;
  compiledAt: string;
  steps: CompiledLessonStep[];
}

export interface ModuleDetourResponse {
  intent: 'answered' | 'repeat_current_step' | 'resume_lesson' | 'needs_followup';
  replyNarration: string;
  calloutNote?: string;
  highlightTargetId?: string;
  matchText?: string;
  shouldLogStruggle: boolean;
  struggleTopic?: string;
  matchedMisconception?: string;
  audioDataUrl?: string;
  audioMimeType?: string;
  modelUsed: string;
}

export interface StudentProfile {
  id: string;
  studentKey?: string;
  name: string;
  className?: string;
  role: 'student' | 'teacher' | 'admin';
  schoolId?: string;
  authSource: 'lms' | 'dev';
}

export interface ClientModuleContextSummary {
  moduleId: string;
  moduleSlug: string;
  title: string;
  gradeLevel: string;
  semester: string;
  teacherName: string;
  elements: string[];
  defaultMode: TeachingStyle;
  launchMode: LmsLaunchMode;
  playbackMode?: 'compiled' | 'live';
  compiledPackage?: {
    id: number;
    version: number;
    teachingStyle: TeachingStyle;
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

export interface CompiledLessonCheckpoint {
  packageVersion: number;
  lastStepIndex: number;
  completed?: boolean;
  updatedAt?: string;
}

export interface StoredLayoutState {
  leftY: number;
  rightY: number;
  lastFocusedItemId?: string | null;
  compiledProgress?: Record<string, CompiledLessonCheckpoint>;
}

export interface ChatSessionListItem {
  id: string;
  userId: string;
  title: string;
  subjectTag: string | null;
  lmsModuleId?: string | null;
  lmsModuleSlug?: string | null;
  lmsLessonId?: string | null;
  launchMode?: LmsLaunchMode;
  teachingStyle: TeachingStyle;
  masteredCount: number;
  messageCount: number;
  boardItemCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageItem {
  id: string;
  sessionId: string;
  role: 'student' | 'tutor' | 'system';
  kind: 'voice' | 'text' | 'board_action' | 'socratic_eval';
  content: string;
  createdAt: string;
}

export interface ChatSessionDetail extends ChatSessionListItem {
  boardItems: CanvasBoardItem[];
  layoutState: StoredLayoutState;
  summaryContext: string;
  messages: ChatMessageItem[];
}

export interface AuthInitResult {
  user: StudentProfile | null;
  sessionToken: string | null;
  devAccounts: StudentProfile[];
  devModeEnabled: boolean;
  lmsLoginUrl: string;
  initialTopicPrompt?: string;
  launchMode?: LmsLaunchMode;
  defaultMode?: TeachingStyle;
  embedMode: boolean;
  allowedParentOrigins: string[];
  moduleContext: ClientModuleContextSummary | null;
  activeSession: ChatSessionDetail | null;
  authError?: string;
}

export interface LmsExchangeResponse {
  user: StudentProfile;
  sessionToken: string;
  courseId?: string;
  topicTitle?: string;
  launchMode?: LmsLaunchMode;
  moduleId?: string;
  moduleSlug?: string;
  lessonId?: string;
  defaultMode?: TeachingStyle;
  embed?: boolean;
  allowedParentOrigins?: string[];
  moduleContext?: ClientModuleContextSummary | null;
  activeSession?: ChatSessionDetail | null;
}

const STORAGE_TOKEN_KEY = 'ngajarin_session_token_v1';
const STORAGE_MODULE_CTX_KEY = 'ngajarin_active_module_ctx_v1';

interface StoredModuleRef {
  moduleSlug: string;
  lessonId?: number;
  launchMode: LmsLaunchMode;
}

export function saveStoredModuleRef(ref: StoredModuleRef | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (ref?.moduleSlug) {
      window.sessionStorage.setItem(STORAGE_MODULE_CTX_KEY, JSON.stringify(ref));
    } else {
      window.sessionStorage.removeItem(STORAGE_MODULE_CTX_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function readStoredModuleRef(): StoredModuleRef | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_MODULE_CTX_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredModuleRef>;
    if (typeof parsed.moduleSlug === 'string' && parsed.moduleSlug.trim()) {
      return {
        moduleSlug: parsed.moduleSlug.trim(),
        lessonId: typeof parsed.lessonId === 'number' ? parsed.lessonId : undefined,
        launchMode:
          parsed.launchMode === 'lesson_qa' || parsed.launchMode === 'free_tutor'
            ? parsed.launchMode
            : 'module_guided',
      };
    }
  } catch {
    // Ignore
  }
  return null;
}

function isPrivateDevHostname(hostname: string): boolean {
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

export function resolveApiBaseUrl(): string {
  const explicitApi = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';

  if (explicitApi) {
    const clean = explicitApi.replace(/\/$/, '');
    if (isPrivateDevHostname(host) && host !== 'localhost' && host !== '127.0.0.1') {
      return clean.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1)(?=[:/]|$)/i, `$1${host}`);
    }
    return clean;
  }

  if (typeof window !== 'undefined' && !isPrivateDevHostname(host)) {
    return '';
  }

  const wsUrl = (import.meta.env.VITE_WS_URL as string | undefined)?.trim() || 'ws://localhost:8081';
  const httpUrl = wsUrl
    .replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://')
    .replace(/\/$/, '');

  if (typeof window !== 'undefined' && host !== 'localhost' && host !== '127.0.0.1') {
    return httpUrl.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1)(?=[:/]|$)/i, `$1${host}`);
  }
  return httpUrl;
}

const API_BASE = resolveApiBaseUrl();

function isInIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function saveStoredSessionToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
      if (!isInIframe()) {
        window.localStorage.setItem(STORAGE_TOKEN_KEY, token);
      }
    } else {
      window.sessionStorage.removeItem(STORAGE_TOKEN_KEY);
      window.localStorage.removeItem(STORAGE_TOKEN_KEY);
    }
  } catch {
    // Ignore storage restriction inside strict sandboxed iframes
  }
}

export function readStoredSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return (
      window.sessionStorage.getItem(STORAGE_TOKEN_KEY) ||
      (!isInIframe() ? window.localStorage.getItem(STORAGE_TOKEN_KEY) : null)
    );
  } catch {
    return null;
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string> | undefined) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg = typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

const inFlightLmsExchanges = new Map<string, Promise<LmsExchangeResponse>>();

export async function exchangeLmsJwtToken(lmsToken: string): Promise<LmsExchangeResponse> {
  const cleanToken = lmsToken.trim();
  const existing = inFlightLmsExchanges.get(cleanToken);
  if (existing) return existing;

  const promise = (async () => {
    const res = await apiFetch<LmsExchangeResponse>('/api/auth/lms-exchange', {
      method: 'POST',
      body: JSON.stringify({ token: cleanToken }),
    });
    saveStoredSessionToken(res.sessionToken);
    if (res.moduleContext?.moduleSlug) {
      saveStoredModuleRef({
        moduleSlug: res.moduleContext.moduleSlug,
        lessonId: res.moduleContext.activeLesson?.id,
        launchMode: res.launchMode ?? res.moduleContext.launchMode ?? 'module_guided',
      });
    } else if (!res.moduleSlug) {
      saveStoredModuleRef(null);
    }
    return res;
  })();

  inFlightLmsExchanges.set(cleanToken, promise);
  try {
    return await promise;
  } finally {
    inFlightLmsExchanges.delete(cleanToken);
  }
}

export async function fetchLmsModuleContext(
  token: string,
  slug: string,
  options?: { lessonId?: number | string; launchMode?: LmsLaunchMode; refresh?: boolean }
): Promise<ClientModuleContextSummary> {
  const params = new URLSearchParams();
  if (options?.lessonId !== undefined) params.set('lessonId', String(options.lessonId));
  if (options?.launchMode) params.set('launchMode', options.launchMode);
  if (options?.refresh) params.set('refresh', '1');
  const qs = params.toString();
  const res = await apiFetch<{ moduleContext: ClientModuleContextSummary }>(
    `/api/lms/modules/${encodeURIComponent(slug)}/context${qs ? `?${qs}` : ''}`,
    {},
    token
  );
  return res.moduleContext;
}

export async function completeLmsModuleLesson(
  token: string,
  slug: string,
  lessonId: number,
  sessionId?: string | null
): Promise<{
  ok: boolean;
  progressPercent: number;
  completedLessonIds: number[];
  moduleContext: ClientModuleContextSummary | null;
}> {
  return apiFetch(
    `/api/lms/modules/${encodeURIComponent(slug)}/lessons/${lessonId}/complete`,
    {
      method: 'POST',
      body: JSON.stringify({ sessionId: sessionId ?? undefined }),
    },
    token
  );
}

export async function sendModuleDetourQuestion(
  token: string,
  payload: {
    moduleSlug: string;
    lessonId?: number;
    sessionId?: string | null;
    studentMessage: string;
    currentStepIndex: number;
    totalSteps: number;
    stepsSummarySoFar: string[];
    currentStepNarration?: string;
    boardSelection?: {
      itemId?: string;
      label?: string;
      detailText?: string;
      action?: 'explain' | 'repeat' | 'point';
    };
    recentDetourTurns?: Array<{ role: 'student' | 'tutor'; text: string }>;
  }
): Promise<ModuleDetourResponse> {
  return apiFetch<ModuleDetourResponse>(
    '/api/lms/module-detour',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}

export async function evaluateSocraticThinkingApi(
  payload: {
    topicTitle: string;
    promptType?: string;
    question: string;
    targetConcept: string;
    studentAnswer: string;
    revealSummary?: string;
    attemptCount: number;
    hintsUsed?: number;
    cardId?: string;
    moduleSlug?: string;
    lessonId?: number;
    previousTurns?: Array<{
      studentAnswer: string;
      probingQuestion?: string;
      feedback?: string;
      verdict?: string;
    }>;
    sessionId?: string | null;
  },
  token?: string | null
): Promise<ThinkingEvaluationResult> {
  return apiFetch<ThinkingEvaluationResult>(
    '/api/evaluate-thinking',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}

export async function reportSocraticRevealedApi(
  token: string,
  payload: {
    moduleSlug: string;
    lessonId?: number;
    cardId: string;
    sessionId?: string | null;
    attemptCount: number;
    hintsUsed: number;
    revealSummary?: string;
  }
): Promise<void> {
  try {
    await apiFetch<{ ok: boolean }>(
      '/api/lms/socratic-revealed',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    );
  } catch {
    // Non-fatal
  }
}

export async function synthesizeTtsApi(text: string): Promise<{
  dataUrl: string;
  mimeType: string;
} | null> {
  try {
    return await apiFetch<{ dataUrl: string; mimeType: string }>('/api/tts', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  } catch {
    return null;
  }
}

export async function devLoginAsStudent(studentId: string): Promise<{
  user: StudentProfile;
  sessionToken: string;
}> {
  const res = await apiFetch<{ user: StudentProfile; sessionToken: string }>(
    '/api/auth/dev-login',
    {
      method: 'POST',
      body: JSON.stringify({ studentId }),
    }
  );
  saveStoredSessionToken(res.sessionToken);
  return res;
}

export async function initStudentAuth(): Promise<AuthInitResult> {
  let devAccounts: StudentProfile[] = [];
  let devModeEnabled = false;
  let embedFromUrl = false;
  let lmsLoginUrl = 'https://millatuna.jagattech.my.id/login';

  if (typeof window !== 'undefined') {
    const urlCheck = new URL(window.location.href);
    embedFromUrl = urlCheck.searchParams.get('embed') === '1' || isInIframe();
  }

  try {
    const devRes = await apiFetch<{
      enabled: boolean;
      accounts: StudentProfile[];
      lmsLoginUrl?: string;
    }>('/api/auth/dev-accounts');
    devModeEnabled = Boolean(devRes.enabled);
    devAccounts = Array.isArray(devRes.accounts) ? devRes.accounts : [];
    if (typeof devRes.lmsLoginUrl === 'string' && devRes.lmsLoginUrl.trim()) {
      lmsLoginUrl = devRes.lmsLoginUrl.trim();
    }
  } catch {
    // Non-fatal
  }

  // 1. Check ?lms_token=<JWT> from Laravel LMS redirect or iframe src
  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href);
    const lmsToken = url.searchParams.get('lms_token')?.trim();
    if (lmsToken) {
      url.searchParams.delete('lms_token');
      try {
        window.history.replaceState({}, document.title, url.toString());
      } catch {
        // Ignore inside restricted iframe
      }
      try {
        const exchanged = await exchangeLmsJwtToken(lmsToken);
        return {
          user: exchanged.user,
          sessionToken: exchanged.sessionToken,
          devAccounts,
          devModeEnabled,
          lmsLoginUrl,
          initialTopicPrompt: exchanged.topicTitle,
          launchMode: exchanged.launchMode,
          defaultMode: exchanged.defaultMode,
          embedMode: Boolean(exchanged.embed || embedFromUrl),
          allowedParentOrigins: Array.isArray(exchanged.allowedParentOrigins)
            ? exchanged.allowedParentOrigins
            : [],
          moduleContext: exchanged.moduleContext ?? null,
          activeSession: exchanged.activeSession ?? null,
        };
      } catch (err) {
        return {
          user: null,
          sessionToken: null,
          devAccounts,
          devModeEnabled,
          lmsLoginUrl,
          embedMode: embedFromUrl,
          allowedParentOrigins: [],
          moduleContext: null,
          activeSession: null,
          authError:
            err instanceof Error
              ? err.message
              : 'Token SSO LMS tidak valid atau sudah kedaluwarsa.',
        };
      }
    }
  }

  // 2. Restore existing valid session token (and active LMS module context if reloaded!)
  const existingToken = readStoredSessionToken();
  if (existingToken) {
    try {
      const me = await apiFetch<{ user: StudentProfile }>('/api/auth/me', {}, existingToken);
      if (me.user.authSource !== 'lms') {
        saveStoredSessionToken(null);
        saveStoredModuleRef(null);
      } else {
        let restoredModuleContext: ClientModuleContextSummary | null = null;
        const savedMod = readStoredModuleRef();
        if (savedMod) {
          try {
            restoredModuleContext = await fetchLmsModuleContext(existingToken, savedMod.moduleSlug, {
              lessonId: savedMod.lessonId,
              launchMode: savedMod.launchMode,
            });
          } catch {
            // Non-fatal
          }
        }
        return {
          user: me.user,
          sessionToken: existingToken,
          devAccounts,
          devModeEnabled,
          lmsLoginUrl,
          launchMode: savedMod?.launchMode,
          defaultMode: restoredModuleContext?.defaultMode,
          embedMode: embedFromUrl,
          allowedParentOrigins: [],
          moduleContext: restoredModuleContext,
          activeSession: null,
        };
      }
    } catch {
      saveStoredSessionToken(null);
      saveStoredModuleRef(null);
    }
  }

  // No LMS credentials -> guest mode (no user profile, no saved history)
  return {
    user: null,
    sessionToken: null,
    devAccounts,
    devModeEnabled,
    lmsLoginUrl,
    embedMode: embedFromUrl,
    allowedParentOrigins: [],
    moduleContext: null,
    activeSession: null,
  };
}

export async function fetchStudentSessions(token: string): Promise<ChatSessionListItem[]> {
  const res = await apiFetch<{ sessions: ChatSessionListItem[] }>('/api/sessions', {}, token);
  return Array.isArray(res.sessions) ? res.sessions : [];
}

export async function createStudentSession(
  token: string,
  payload?: {
    title?: string;
    subjectTag?: string;
    lmsModuleId?: string;
    lmsModuleSlug?: string;
    lmsLessonId?: string;
    launchMode?: LmsLaunchMode;
    teachingStyle?: TeachingStyle;
  }
): Promise<ChatSessionDetail> {
  const res = await apiFetch<{ session: ChatSessionDetail }>(
    '/api/sessions',
    {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    },
    token
  );
  return res.session;
}

export async function fetchStudentSessionDetail(
  token: string,
  sessionId: string
): Promise<ChatSessionDetail> {
  const res = await apiFetch<{ session: ChatSessionDetail }>(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    {},
    token
  );
  return res.session;
}

export async function patchStudentSession(
  token: string,
  sessionId: string,
  patch: {
    title?: string;
    teachingStyle?: TeachingStyle;
    boardItems?: CanvasBoardItem[];
    layoutState?: StoredLayoutState;
  }
): Promise<ChatSessionListItem> {
  const res = await apiFetch<{ session: ChatSessionListItem }>(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
    token
  );
  return res.session;
}

export async function deleteStudentSession(token: string, sessionId: string): Promise<void> {
  await apiFetch<{ ok: boolean }>(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' },
    token
  );
}

export async function appendStudentSessionMessage(
  token: string,
  sessionId: string,
  payload: {
    role: 'student' | 'tutor' | 'system';
    kind: 'voice' | 'text' | 'board_action' | 'socratic_eval';
    content: string;
    meta?: Record<string, unknown>;
  }
): Promise<ChatMessageItem> {
  const res = await apiFetch<{ message: ChatMessageItem }>(
    `/api/sessions/${encodeURIComponent(sessionId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
  return res.message;
}
