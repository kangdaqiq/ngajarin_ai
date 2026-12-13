import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { getLocalDateKey } from './ttsQuotaTracker.js';

export type LearningEventType =
  | 'lesson_generated'
  | 'socratic_evaluation'
  | 'voice_or_followup_chat'
  | 'diagram_resolved'
  | 'quran_loaded'
  | 'socratic_hint_opened'
  | 'socratic_revealed'
  | 'socratic_repeat_requested'
  | 'socratic_retried'
  | 'choice_selected'
  | 'student_feedback'
  | 'student_step_skipped'
  | 'student_step_replayed'
  | 'student_abandoned_lesson'
  | 'voice_dropped_or_cancelled';

export interface LearningLogEntry {
  id: string;
  timestamp: string;
  date: string;
  sessionId?: string;
  type: LearningEventType;
  topic?: string;
  studentInput?: string;
  aiResponse?: string;
  modelUsed?: string;
  fromCache?: boolean;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

const LOGS_DIR = path.resolve(process.cwd(), '.cache', 'learning-logs');
const FEEDBACK_ARCHIVE_PATH = path.join(LOGS_DIR, 'feedback-archive.jsonl');

function getLocalIsoTimestamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(
    now.getHours()
  )}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function getLogFilePath(dateKey: string): string {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : getLocalDateKey();
  return path.join(LOGS_DIR, `learning-${safeDate}.jsonl`);
}

let seqCounter = 0;

export function recordLearningLog(
  input: Omit<LearningLogEntry, 'id' | 'timestamp' | 'date'>
): LearningLogEntry {
  const now = new Date();
  const date = getLocalDateKey(now);
  const timestamp = getLocalIsoTimestamp(now);
  seqCounter += 1;

  const entry: LearningLogEntry = {
    id: `${date.replace(/-/g, '')}-${now.getTime().toString(36)}-${seqCounter}`,
    timestamp,
    date,
    ...input,
  };

  const filePath = getLogFilePath(date);
  const line = JSON.stringify(entry) + '\n';

  void fsPromises
    .mkdir(LOGS_DIR, { recursive: true })
    .then(async () => {
      await fsPromises.appendFile(filePath, line, 'utf8');
      if (entry.type === 'student_feedback') {
        await fsPromises.appendFile(FEEDBACK_ARCHIVE_PATH, line, 'utf8');
      }
    })
    .catch((err) => {
      console.warn(
        '[LearningLog] Gagal menulis log:',
        err instanceof Error ? err.message : String(err)
      );
    });

  return entry;
}

export async function listAvailableLogDates(): Promise<string[]> {
  try {
    const files = await fsPromises.readdir(LOGS_DIR);
    return files
      .map((f) => f.match(/^learning-(\d{4}-\d{2}-\d{2})\.jsonl$/)?.[1] || '')
      .filter(Boolean)
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

export interface LearningLogQueryResult {
  date: string;
  logFile: string;
  availableDates: string[];
  summary: {
    totalEvents: number;
    lessonsGenerated: number;
    socraticEvaluations: number;
    verdictCounts: Record<string, number>;
    masteryCounts: Record<string, number>;
    hintsOpened: number;
    revealedWithoutMastery: number;
    repeatRequests: number;
    followUpChats: number;
    thumbsUp: number;
    thumbsDown: number;
    stepsSkipped: number;
    stepsReplayed: number;
    lessonsAbandoned: number;
    voiceDropped: number;
  };
  events: LearningLogEntry[];
}

export async function readLearningLogs(options?: {
  date?: string;
  type?: string;
  limit?: number;
}): Promise<LearningLogQueryResult> {
  const date =
    options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date)
      ? options.date
      : getLocalDateKey();
  const logFile = getLogFilePath(date);
  const availableDates = await listAvailableLogDates();

  let allEntries: LearningLogEntry[] = [];
  try {
    const raw = await fsPromises.readFile(logFile, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as LearningLogEntry;
        if (parsed && parsed.type) {
          allEntries.push(parsed);
        }
      } catch {
        // Skip malformed line
      }
    }
  } catch {
    allEntries = [];
  }

  const verdictCounts: Record<string, number> = {};
  const masteryCounts: Record<string, number> = {};
  let lessonsGenerated = 0;
  let socraticEvaluations = 0;
  let hintsOpened = 0;
  let revealedWithoutMastery = 0;
  let repeatRequests = 0;
  let followUpChats = 0;
  let thumbsUp = 0;
  let thumbsDown = 0;
  let stepsSkipped = 0;
  let stepsReplayed = 0;
  let lessonsAbandoned = 0;
  let voiceDropped = 0;

  for (const e of allEntries) {
    if (e.type === 'lesson_generated') lessonsGenerated += 1;
    if (e.type === 'socratic_evaluation') {
      socraticEvaluations += 1;
      const v = typeof e.meta?.verdict === 'string' ? e.meta.verdict : '';
      const m = typeof e.meta?.masteryStatus === 'string' ? e.meta.masteryStatus : '';
      if (v) verdictCounts[v] = (verdictCounts[v] ?? 0) + 1;
      if (m) masteryCounts[m] = (masteryCounts[m] ?? 0) + 1;
      if (e.meta?.isRepeatRequest === true) repeatRequests += 1;
    }
    if (e.type === 'socratic_hint_opened') hintsOpened += 1;
    if (e.type === 'socratic_revealed') revealedWithoutMastery += 1;
    if (e.type === 'socratic_repeat_requested') repeatRequests += 1;
    if (e.type === 'voice_or_followup_chat') followUpChats += 1;
    if (e.type === 'student_feedback') {
      if (e.meta?.rating === 'up') thumbsUp += 1;
      if (e.meta?.rating === 'down') thumbsDown += 1;
    }
    if (e.type === 'student_step_skipped') stepsSkipped += 1;
    if (e.type === 'student_step_replayed') stepsReplayed += 1;
    if (e.type === 'student_abandoned_lesson') lessonsAbandoned += 1;
    if (e.type === 'voice_dropped_or_cancelled') voiceDropped += 1;
  }

  const filtered =
    options?.type && options.type.trim()
      ? allEntries.filter((e) => e.type === options.type!.trim())
      : allEntries;

  const limit = Math.max(1, Math.min(500, Math.round(options?.limit || 120)));
  const sliced = filtered.slice(-limit);

  return {
    date,
    logFile,
    availableDates,
    summary: {
      totalEvents: allEntries.length,
      lessonsGenerated,
      socraticEvaluations,
      verdictCounts,
      masteryCounts,
      hintsOpened,
      revealedWithoutMastery,
      repeatRequests,
      followUpChats,
      thumbsUp,
      thumbsDown,
      stepsSkipped,
      stepsReplayed,
      lessonsAbandoned,
      voiceDropped,
    },
    events: sliced,
  };
}

export function isIssueEvent(e: LearningLogEntry): boolean {
  if (e.type === 'student_feedback' && e.meta?.rating === 'down') return true;
  if (e.type === 'student_abandoned_lesson') return true;
  if (e.type === 'socratic_revealed') return true;
  if (e.type === 'voice_dropped_or_cancelled') return true;
  if (e.type === 'student_step_skipped') return true;
  if (e.type === 'socratic_repeat_requested') return true;
  if (
    e.type === 'socratic_evaluation' &&
    (e.meta?.verdict === 'misconception' ||
      e.meta?.verdict === 'stuck' ||
      e.meta?.isRepeatRequest === true)
  ) {
    return true;
  }
  return false;
}

export async function readLearningIssues(options?: {
  date?: string;
  limit?: number;
}): Promise<{
  date: string;
  feedbackArchiveFile: string;
  totalIssues: number;
  summary: LearningLogQueryResult['summary'];
  issues: LearningLogEntry[];
}> {
  const full = await readLearningLogs({ date: options?.date, limit: 500 });
  const issues = full.events.filter(isIssueEvent);
  const limit = Math.max(1, Math.min(300, Math.round(options?.limit || 100)));
  return {
    date: full.date,
    feedbackArchiveFile: FEEDBACK_ARCHIVE_PATH,
    totalIssues: issues.length,
    summary: full.summary,
    issues: issues.slice(-limit),
  };
}

export function formatLearningLogsReadable(result: LearningLogQueryResult): string {
  const s = result.summary;
  const header = [
    `=== LOG PEMBELAJARAN NGAJARIN (${result.date}) ===`,
    `File: ${result.logFile}`,
    `Total Event: ${s.totalEvents} | Materi: ${s.lessonsGenerated} | Evaluasi Socratic: ${s.socraticEvaluations} | Follow-up: ${s.followUpChats}`,
    `Verdict: ${JSON.stringify(s.verdictCounts)} | Mastery: ${JSON.stringify(s.masteryCounts)}`,
    `Feedback Siswa: 👍 ${s.thumbsUp} / 👎 ${s.thumbsDown} | Ditinggal Tengah Jalan: ${s.lessonsAbandoned} | Skip: ${s.stepsSkipped} | Ulangi: ${s.stepsReplayed}`,
    `Petunjuk Dibuka: ${s.hintsOpened} | Buka Penjelasan: ${s.revealedWithoutMastery} | Minta Ulangi: ${s.repeatRequests} | Suara Ditolak/Batal: ${s.voiceDropped}`,
    '============================================================',
  ];

  const body = result.events.map((e) => {
    const lines = [
      `[${e.timestamp}]${e.sessionId ? ` [Sesi:${e.sessionId}]` : ''} ${e.type.toUpperCase()}${
        e.topic ? ` | Topik: ${e.topic}` : ''
      }${e.modelUsed ? ` | Model: ${e.modelUsed}` : ''}${
        typeof e.durationMs === 'number' ? ` (${e.durationMs}ms)` : ''
      }`,
    ];
    if (e.studentInput) lines.push(`  Siswa : ${e.studentInput}`);
    if (e.aiResponse) lines.push(`  AI    : ${e.aiResponse}`);
    if (e.meta && Object.keys(e.meta).length > 0) {
      const compactMeta = { ...e.meta };
      if (Array.isArray(compactMeta.stepsSummary)) {
        lines.push(`  Langkah (${compactMeta.stepsSummary.length}):`);
        for (const st of compactMeta.stepsSummary as Array<{
          actionType?: string;
          narration?: string;
          boardPreview?: string;
        }>) {
          lines.push(
            `    - [${st.actionType}] Suara: "${st.narration || ''}"${
              st.boardPreview ? ` | Papan: "${st.boardPreview}"` : ''
            }`
          );
        }
        delete compactMeta.stepsSummary;
      }
      if (Object.keys(compactMeta).length > 0) {
        lines.push(`  Meta  : ${JSON.stringify(compactMeta)}`);
      }
    }
    return lines.join('\n');
  });

  return `${header.join('\n')}\n\n${body.join('\n\n')}`;
}
