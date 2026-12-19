import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AuthenticatedStudentUser, LmsLaunchMode, LmsUserRole } from '../auth/lmsAuth.js';
import type { LiveTeachingStyle } from '../liveTutorPrompt.js';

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
  lmsModuleId: string | null;
  lmsModuleSlug: string | null;
  lmsLessonId: string | null;
  launchMode: LmsLaunchMode;
  teachingStyle: LiveTeachingStyle;
  masteredCount: number;
  messageCount: number;
  boardItemCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageRecord {
  id: string;
  sessionId: string;
  role: 'student' | 'tutor' | 'system';
  kind: 'voice' | 'text' | 'board_action' | 'socratic_eval';
  content: string;
  meta?: Record<string, unknown>;
  createdAt: string;
}

export interface ChatSessionDetail extends ChatSessionListItem {
  boardItems: unknown[];
  layoutState: StoredLayoutState;
  summaryContext: string;
  messages: ChatMessageRecord[];
}

export interface StudentProgressSummary {
  student: {
    id: string;
    name: string;
    className?: string;
    role: LmsUserRole;
    schoolId?: string;
    lastSeenAt: string;
  } | null;
  totalSessions: number;
  totalMessages: number;
  totalMasteredCards: number;
  recentSessions: ChatSessionListItem[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = path.join(DATA_DIR, 'ngajarin.db');
const DEFAULT_SESSION_TITLE = 'Sesi Belajar Baru';
const DEFAULT_LAYOUT_STATE: StoredLayoutState = { leftY: 64, rightY: 118, lastFocusedItemId: null };

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      class_name TEXT,
      role TEXT NOT NULL DEFAULT 'student',
      school_id TEXT,
      auth_source TEXT NOT NULL DEFAULT 'lms',
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      subject_tag TEXT,
      teaching_style TEXT NOT NULL DEFAULT 'socratic',
      board_items_json TEXT NOT NULL DEFAULT '[]',
      layout_state_json TEXT NOT NULL DEFAULT '{"leftY":64,"rightY":118}',
      summary_context TEXT NOT NULL DEFAULT '',
      mastered_count INTEGER NOT NULL DEFAULT 0,
      message_count INTEGER NOT NULL DEFAULT 0,
      board_item_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      kind TEXT NOT NULL,
      content TEXT NOT NULL,
      meta_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_updated
      ON chat_sessions (user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_session_created
      ON chat_messages (session_id, created_at ASC);
  `);

  // Safe idempotent migration for LMS module linkage columns
  const cols = db.prepare('PRAGMA table_info(chat_sessions)').all() as Array<Record<string, unknown>>;
  const existingCols = new Set(cols.map((c) => String(c.name)));
  if (!existingCols.has('lms_module_id')) {
    db.exec('ALTER TABLE chat_sessions ADD COLUMN lms_module_id TEXT');
  }
  if (!existingCols.has('lms_module_slug')) {
    db.exec('ALTER TABLE chat_sessions ADD COLUMN lms_module_slug TEXT');
  }
  if (!existingCols.has('lms_lesson_id')) {
    db.exec('ALTER TABLE chat_sessions ADD COLUMN lms_lesson_id TEXT');
  }
  if (!existingCols.has('launch_mode')) {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN launch_mode TEXT NOT NULL DEFAULT 'free_tutor'");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_user_module
      ON chat_sessions (user_id, lms_module_slug, updated_at DESC);
  `);

  dbInstance = db;
  return db;
}

function nowIso(): string {
  return new Date().toISOString();
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function deriveAutoTitle(rawText: string): string | null {
  const cleaned = rawText
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/^(halo|hai|assalamu'?alaikum|kak arin|kak|tolong|coba|jelaskan|ajarin|ajari|aku mau belajar|saya mau belajar)\s+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 4) return null;
  const maxLen = 52;
  if (cleaned.length <= maxLen) {
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1, maxLen - 1).trim()}…`;
}

export function upsertUser(user: AuthenticatedStudentUser): void {
  const db = getDb();
  const ts = nowIso();
  db.prepare(`
    INSERT INTO users (id, name, class_name, role, school_id, auth_source, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      class_name = COALESCE(excluded.class_name, users.class_name),
      role = excluded.role,
      school_id = COALESCE(excluded.school_id, users.school_id),
      auth_source = excluded.auth_source,
      last_seen_at = excluded.last_seen_at
  `).run(
    user.id,
    user.name,
    user.className ?? null,
    user.role,
    user.schoolId ?? null,
    user.authSource,
    ts,
    ts
  );
}

function normalizeLaunchModeCol(raw: unknown): LmsLaunchMode {
  if (raw === 'module_guided' || raw === 'lesson_qa') return raw;
  return 'free_tutor';
}

function rowToSessionListItem(row: Record<string, unknown>): ChatSessionListItem {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title || DEFAULT_SESSION_TITLE),
    subjectTag: typeof row.subject_tag === 'string' ? row.subject_tag : null,
    lmsModuleId: typeof row.lms_module_id === 'string' && row.lms_module_id ? row.lms_module_id : null,
    lmsModuleSlug:
      typeof row.lms_module_slug === 'string' && row.lms_module_slug ? row.lms_module_slug : null,
    lmsLessonId: typeof row.lms_lesson_id === 'string' && row.lms_lesson_id ? row.lms_lesson_id : null,
    launchMode: normalizeLaunchModeCol(row.launch_mode),
    teachingStyle: row.teaching_style === 'direct' ? 'direct' : 'socratic',
    masteredCount: Number(row.mastered_count) || 0,
    messageCount: Number(row.message_count) || 0,
    boardItemCount: Number(row.board_item_count) || 0,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listSessionsForUser(userId: string, limit = 50): ChatSessionListItem[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT id, user_id, title, subject_tag, lms_module_id, lms_module_slug, lms_lesson_id,
             launch_mode, teaching_style, mastered_count, message_count, board_item_count,
             created_at, updated_at
      FROM chat_sessions
      WHERE user_id = ?
      ORDER BY updated_at DESC
      LIMIT ?
    `)
    .all(userId, Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;

  return rows.map(rowToSessionListItem);
}

export function findLatestSessionForModule(
  userId: string,
  moduleSlug: string
): ChatSessionDetail | null {
  const cleanSlug = moduleSlug.trim();
  if (!cleanSlug) return null;
  const db = getDb();
  const row = db
    .prepare(`
      SELECT id FROM chat_sessions
      WHERE user_id = ? AND lms_module_slug = ?
      ORDER BY
        CASE WHEN board_item_count > 0 OR message_count > 0 THEN 0 ELSE 1 END ASC,
        updated_at DESC
      LIMIT 1
    `)
    .get(userId, cleanSlug) as Record<string, unknown> | undefined;
  if (!row?.id) return null;
  return getSessionDetailForUser(String(row.id), userId);
}

/**
 * Removes redundant empty duplicate sessions for the same (user, moduleSlug)
 * while keeping the active/primary session intact.
 */
export function dedupeEmptyModuleSessions(
  userId: string,
  moduleSlug: string,
  keepSessionId: string
): number {
  const cleanSlug = moduleSlug.trim();
  if (!cleanSlug || !keepSessionId) return 0;
  const db = getDb();
  const res = db
    .prepare(`
      DELETE FROM chat_sessions
      WHERE user_id = ?
        AND lms_module_slug = ?
        AND id != ?
        AND board_item_count = 0
        AND message_count = 0
    `)
    .run(userId, cleanSlug, keepSessionId);
  return Number(res.changes) || 0;
}

export function createSession(
  userId: string,
  options?: {
    title?: string;
    subjectTag?: string;
    lmsModuleId?: string;
    lmsModuleSlug?: string;
    lmsLessonId?: string;
    launchMode?: LmsLaunchMode;
    teachingStyle?: LiveTeachingStyle;
  }
): ChatSessionDetail {
  const db = getDb();
  const id = `ses-${crypto.randomUUID()}`;
  const ts = nowIso();
  const title = options?.title?.trim().slice(0, 120) || DEFAULT_SESSION_TITLE;
  const subjectTag = options?.subjectTag?.trim().slice(0, 64) || null;
  const lmsModuleId = options?.lmsModuleId?.trim().slice(0, 64) || null;
  const lmsModuleSlug = options?.lmsModuleSlug?.trim().slice(0, 160) || null;
  const lmsLessonId = options?.lmsLessonId?.trim().slice(0, 64) || null;
  const launchMode: LmsLaunchMode = normalizeLaunchModeCol(options?.launchMode);
  const teachingStyle: LiveTeachingStyle = options?.teachingStyle === 'direct' ? 'direct' : 'socratic';

  db.prepare(`
    INSERT INTO chat_sessions (
      id, user_id, title, subject_tag, lms_module_id, lms_module_slug, lms_lesson_id,
      launch_mode, teaching_style, board_items_json, layout_state_json, summary_context,
      mastered_count, message_count, board_item_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, '', 0, 0, 0, ?, ?)
  `).run(
    id,
    userId,
    title,
    subjectTag,
    lmsModuleId,
    lmsModuleSlug,
    lmsLessonId,
    launchMode,
    teachingStyle,
    JSON.stringify(DEFAULT_LAYOUT_STATE),
    ts,
    ts
  );

  return {
    id,
    userId,
    title,
    subjectTag,
    lmsModuleId,
    lmsModuleSlug,
    lmsLessonId,
    launchMode,
    teachingStyle,
    masteredCount: 0,
    messageCount: 0,
    boardItemCount: 0,
    createdAt: ts,
    updatedAt: ts,
    boardItems: [],
    layoutState: { ...DEFAULT_LAYOUT_STATE },
    summaryContext: '',
    messages: [],
  };
}

export function getSessionDetailForUser(
  sessionId: string,
  userId: string
): ChatSessionDetail | null {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?
    `)
    .get(sessionId, userId) as Record<string, unknown> | undefined;

  if (!row) return null;

  const msgRows = db
    .prepare(`
      SELECT id, session_id, role, kind, content, meta_json, created_at
      FROM chat_messages
      WHERE session_id = ?
      ORDER BY created_at ASC
      LIMIT 200
    `)
    .all(sessionId) as Array<Record<string, unknown>>;

  const messages: ChatMessageRecord[] = msgRows.map((m) => ({
    id: String(m.id),
    sessionId: String(m.session_id),
    role:
      m.role === 'student' || m.role === 'tutor' || m.role === 'system' ? m.role : 'system',
    kind:
      m.kind === 'voice' ||
      m.kind === 'text' ||
      m.kind === 'board_action' ||
      m.kind === 'socratic_eval'
        ? m.kind
        : 'text',
    content: String(m.content || ''),
    meta: safeParseJson<Record<string, unknown> | undefined>(m.meta_json, undefined),
    createdAt: String(m.created_at),
  }));

  const boardItems = safeParseJson<unknown[]>(row.board_items_json, []);
  const layoutState = safeParseJson<StoredLayoutState>(row.layout_state_json, {
    ...DEFAULT_LAYOUT_STATE,
  });

  return {
    ...rowToSessionListItem(row),
    boardItems: Array.isArray(boardItems) ? boardItems : [],
    layoutState,
    summaryContext: typeof row.summary_context === 'string' ? row.summary_context : '',
    messages,
  };
}

export function updateSessionForUser(
  sessionId: string,
  userId: string,
  patch: {
    title?: string;
    subjectTag?: string | null;
    lmsModuleId?: string | null;
    lmsModuleSlug?: string | null;
    lmsLessonId?: string | null;
    launchMode?: LmsLaunchMode;
    teachingStyle?: LiveTeachingStyle;
    boardItems?: unknown[];
    layoutState?: StoredLayoutState;
    summaryContext?: string;
    masteredCount?: number;
  }
): ChatSessionListItem | null {
  const db = getDb();
  const existing = db
    .prepare('SELECT id, board_items_json FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, userId) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const sets: string[] = [];
  const params: Array<string | number | null> = [];

  if (typeof patch.title === 'string' && patch.title.trim()) {
    sets.push('title = ?');
    params.push(patch.title.trim().slice(0, 120));
  }
  if (patch.subjectTag !== undefined) {
    sets.push('subject_tag = ?');
    params.push(patch.subjectTag ? patch.subjectTag.trim().slice(0, 64) : null);
  }
  if (patch.lmsModuleId !== undefined) {
    sets.push('lms_module_id = ?');
    params.push(patch.lmsModuleId ? patch.lmsModuleId.trim().slice(0, 64) : null);
  }
  if (patch.lmsModuleSlug !== undefined) {
    sets.push('lms_module_slug = ?');
    params.push(patch.lmsModuleSlug ? patch.lmsModuleSlug.trim().slice(0, 160) : null);
  }
  if (patch.lmsLessonId !== undefined) {
    sets.push('lms_lesson_id = ?');
    params.push(patch.lmsLessonId ? patch.lmsLessonId.trim().slice(0, 64) : null);
  }
  if (
    patch.launchMode === 'module_guided' ||
    patch.launchMode === 'lesson_qa' ||
    patch.launchMode === 'free_tutor'
  ) {
    sets.push('launch_mode = ?');
    params.push(patch.launchMode);
  }
  if (patch.teachingStyle === 'socratic' || patch.teachingStyle === 'direct') {
    sets.push('teaching_style = ?');
    params.push(patch.teachingStyle);
  }
  if (Array.isArray(patch.boardItems)) {
    sets.push('board_items_json = ?');
    params.push(JSON.stringify(patch.boardItems));
    sets.push('board_item_count = ?');
    params.push(patch.boardItems.length);

    // Derive masteredCount automatically from socratic_card items if not explicitly provided
    if (patch.masteredCount === undefined) {
      let mastered = 0;
      for (const item of patch.boardItems) {
        if (
          typeof item === 'object' &&
          item !== null &&
          (item as Record<string, unknown>).kind === 'socratic_card' &&
          (item as Record<string, unknown>).masteryStatus === 'mastered'
        ) {
          mastered += 1;
        }
      }
      sets.push('mastered_count = ?');
      params.push(mastered);
    }
  }
  if (patch.layoutState) {
    sets.push('layout_state_json = ?');
    params.push(JSON.stringify(patch.layoutState));
  }
  if (typeof patch.summaryContext === 'string') {
    sets.push('summary_context = ?');
    params.push(patch.summaryContext.slice(0, 3000));
  }
  if (typeof patch.masteredCount === 'number' && Number.isFinite(patch.masteredCount)) {
    sets.push('mastered_count = ?');
    params.push(Math.max(0, Math.floor(patch.masteredCount)));
  }

  if (sets.length === 0) {
    const row = db
      .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, userId) as Record<string, unknown> | undefined;
    return row ? rowToSessionListItem(row) : null;
  }

  sets.push('updated_at = ?');
  params.push(nowIso());
  params.push(sessionId, userId);

  db.prepare(`UPDATE chat_sessions SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
    ...params
  );

  const updated = db
    .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, userId) as Record<string, unknown> | undefined;
  return updated ? rowToSessionListItem(updated) : null;
}

export function deleteSessionForUser(sessionId: string, userId: string): boolean {
  const db = getDb();
  const res = db
    .prepare('DELETE FROM chat_sessions WHERE id = ? AND user_id = ?')
    .run(sessionId, userId);
  return Number(res.changes) > 0;
}

export function appendSessionMessage(
  sessionId: string,
  userId: string,
  input: {
    role: 'student' | 'tutor' | 'system';
    kind: 'voice' | 'text' | 'board_action' | 'socratic_eval';
    content: string;
    meta?: Record<string, unknown>;
  }
): ChatMessageRecord | null {
  const content = input.content.trim();
  if (!content) return null;

  const db = getDb();
  const sessionRow = db
    .prepare('SELECT id, title FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, userId) as Record<string, unknown> | undefined;
  if (!sessionRow) return null;

  const id = `msg-${crypto.randomUUID()}`;
  const ts = nowIso();
  db.prepare(`
    INSERT INTO chat_messages (id, session_id, role, kind, content, meta_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    sessionId,
    input.role,
    input.kind,
    content.slice(0, 4000),
    input.meta ? JSON.stringify(input.meta) : null,
    ts
  );

  // Auto-generate clean title on first meaningful student prompt or board title
  let nextTitle: string | null = null;
  if (sessionRow.title === DEFAULT_SESSION_TITLE) {
    if (input.role === 'student' && (input.kind === 'text' || input.kind === 'voice')) {
      nextTitle = deriveAutoTitle(content);
    } else if (input.kind === 'board_action' && input.meta?.style === 'title') {
      nextTitle = deriveAutoTitle(content);
    }
  }

  if (nextTitle) {
    db.prepare(`
      UPDATE chat_sessions
      SET title = ?, message_count = message_count + 1, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(nextTitle, ts, sessionId, userId);
  } else {
    db.prepare(`
      UPDATE chat_sessions
      SET message_count = message_count + 1, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(ts, sessionId, userId);
  }

  return {
    id,
    sessionId,
    role: input.role,
    kind: input.kind,
    content,
    meta: input.meta,
    createdAt: ts,
  };
}

export function getStudentProgressSummary(studentId: string): StudentProgressSummary {
  const db = getDb();
  const userRow = db
    .prepare('SELECT id, name, class_name, role, school_id, last_seen_at FROM users WHERE id = ?')
    .get(studentId) as Record<string, unknown> | undefined;

  const sessions = listSessionsForUser(studentId, 20);
  const statsRow = db
    .prepare(`
      SELECT COUNT(*) AS total_sessions,
             COALESCE(SUM(message_count), 0) AS total_messages,
             COALESCE(SUM(mastered_count), 0) AS total_mastered
      FROM chat_sessions
      WHERE user_id = ?
    `)
    .get(studentId) as Record<string, unknown> | undefined;

  return {
    student: userRow
      ? {
          id: String(userRow.id),
          name: String(userRow.name),
          className: typeof userRow.class_name === 'string' ? userRow.class_name : undefined,
          role:
            userRow.role === 'teacher' || userRow.role === 'admin' ? userRow.role : 'student',
          schoolId: typeof userRow.school_id === 'string' ? userRow.school_id : undefined,
          lastSeenAt: String(userRow.last_seen_at),
        }
      : null,
    totalSessions: Number(statsRow?.total_sessions) || 0,
    totalMessages: Number(statsRow?.total_messages) || 0,
    totalMasteredCards: Number(statsRow?.total_mastered) || 0,
    recentSessions: sessions,
  };
}

export interface ClientLiveResumeSnapshot {
  boardItems?: unknown[];
  recentMessages?: Array<{ role: 'student' | 'tutor'; content: string }>;
}

/**
 * Formats compact, high-signal session memory for Gemini Live systemInstruction
 * so Kak Arin seamlessly continues an existing student or guest session with full awareness
 * of the student's name, current whiteboard elements (including IDs!), and recent turns.
 */
export function buildLiveResumePromptBlock(
  user: AuthenticatedStudentUser | null,
  session: ChatSessionDetail | null,
  clientSnapshot?: ClientLiveResumeSnapshot | null
): string {
  const sections: string[] = [];

  if (user) {
    sections.push(
      `PROFIL SISWA AKTIF DARI LMS:\n- Nama siswa: **${user.name}**${
        user.className ? ` (Kelas ${user.className})` : ''
      }. Sapa dengan akrab menggunakan namanya sesekali (tetap panggil "kamu", jangan "Kak").`
    );
  }

  const dbItems = session?.boardItems ?? [];
  const localItems = Array.isArray(clientSnapshot?.boardItems) ? clientSnapshot.boardItems : [];
  const effectiveItems = localItems.length > dbItems.length ? localItems : dbItems;

  const dbMessages = (session?.messages ?? [])
    .filter((m) => m.kind !== 'board_action')
    .map((m) => ({
      role: m.role === 'student' ? ('student' as const) : ('tutor' as const),
      content: m.content,
    }));
  const localMessages = Array.isArray(clientSnapshot?.recentMessages)
    ? clientSnapshot.recentMessages.filter(
        (m) =>
          (m.role === 'student' || m.role === 'tutor') &&
          typeof m.content === 'string' &&
          m.content.trim().length > 0
      )
    : [];
  const effectiveMessages =
    localMessages.length > dbMessages.length ? localMessages : dbMessages;

  if (effectiveItems.length > 0 || effectiveMessages.length > 0) {
    const boardLines: string[] = [];
    for (const raw of effectiveItems.slice(-14)) {
      if (typeof raw !== 'object' || raw === null) continue;
      const it = raw as Record<string, unknown>;
      const id = String(it.id || '');
      const kind = String(it.kind || '');
      if (kind === 'handwriting') {
        const preview = String(it.text || '').replace(/\s+/g, ' ').slice(0, 110);
        boardLines.push(`- [${id}] Catatan: "${preview}"`);
      } else if (kind === 'quran_ayah') {
        boardLines.push(
          `- [${id}] Ayat Al-Qur'an: QS. ${String(it.surahNameLatin || it.surahNumber)} ayat ${String(it.startAyah)}–${String(it.endAyah)}`
        );
      } else if (kind === 'dalil_card') {
        boardLines.push(
          `- [${id}] Kartu Dalil (${String(it.source || '')}): "${String(it.title || '').slice(0, 90)}"`
        );
      } else if (kind === 'schema') {
        boardLines.push(`- [${id}] Skema (${String(it.schemaType || 'flowchart')}): "${String(it.title || 'Skema')}"`);
      } else if (kind === 'chart') {
        boardLines.push(`- [${id}] Grafik (${String(it.chartType || 'donut')}): "${String(it.title || 'Grafik')}"`);
      } else if (kind === 'table') {
        boardLines.push(`- [${id}] Tabel: "${String(it.title || 'Tabel')}"`);
      } else if (kind === 'math_card') {
        boardLines.push(`- [${id}] Rumus: "${String(it.title || it.latex || '')}"`);
      } else if (kind === 'diagram') {
        boardLines.push(`- [${id}] Diagram: "${String(it.caption || '')}"`);
      } else if (kind === 'socratic_card') {
        const resolved = Boolean(it.isResolved);
        const status = resolved
          ? `selesai:${String(it.masteryStatus || 'done')}`
          : 'MASIH AKTIF MENUNGGU JAWABAN';
        boardLines.push(
          `- [${id}] Kartu Uji Logika (${status}): "${String(it.question || '').slice(0, 110)}"`
        );
      }
    }

    const recentDialogue = effectiveMessages
      .slice(-12)
      .map((m) => `${m.role === 'student' ? 'Siswa' : 'Kak Arin'}: ${m.content.slice(0, 220)}`);

    const sessionLabel = session?.title || 'Sesi Belajar Berjalan';
    sections.push(
      `KONTEKS LANJUTAN SESI SEBELUMNYA (Judul: "${sessionLabel}"):
Siswa baru saja MENYAMBUNG ULANG / MEMBUKA KEMBALI sesi belajar ini untuk MELANJUTKAN pembahasan yang sudah ada di papan tulis.
**ATURAN RESUME:**
- JANGAN mengulang dari nol atau menghapus papan (\`clear_board\`) kecuali siswa minta ganti topik baru!
- Kamu SUDAH TAHU semua isi papan dan percakapan terakhir di bawah ini — langsung sambung dengan natural dan rujuk kartu yang sudah ada memakai ID-nya (\`highlight_board_item\`, \`control_camera\`, atau \`update_socratic_card\`).
${boardLines.length > 0 ? `\nISI PAPAN TULIS SAAT INI:\n${boardLines.join('\n')}` : ''}
${recentDialogue.length > 0 ? `\nRINGKASAN PERCAKAPAN TERAKHIR:\n${recentDialogue.join('\n')}` : ''}`
    );
  }

  if (sections.length === 0) return '';
  return `\n\n${sections.join('\n\n')}`;
}
