import crypto from 'node:crypto';
import {
  getLmsApiKey,
  getLmsWebhookSecret,
} from './auth/lmsAuth.js';
import { getCandidateLmsApiBaseUrls } from './lmsModuleContext.js';

export type LmsWebhookEventType =
  | 'session.started'
  | 'lesson.mastered'
  | 'student.interruption'
  | 'socratic.evaluated'
  | 'session.ended';

export interface LmsWebhookEventInput {
  eventType: LmsWebhookEventType;
  studentId: string;
  studentKey?: string;
  moduleId?: string | number | null;
  moduleSlug?: string | null;
  lessonId?: string | number | null;
  ngajarinSessionId?: string | null;
  payload?: Record<string, unknown>;
}

export interface LmsWebhookResult {
  ok: boolean;
  eventId: string;
  progressPercent?: number;
  completedLessonIds?: number[];
  nextLessonId?: number | null;
  error?: string;
}

/**
 * Sends a signed server-to-server webhook event from NgajarIn back to Millatuna PAI LMS.
 * Never throws; returns structured status so live tutoring stays resilient even if LMS is unreachable.
 */
export async function emitLmsWebhookEvent(
  input: LmsWebhookEventInput
): Promise<LmsWebhookResult> {
  const eventId = `evt-${crypto.randomUUID()}`;
  const baseUrls = getCandidateLmsApiBaseUrls();
  const apiKey = getLmsApiKey();
  const webhookSecret = getLmsWebhookSecret();

  if (baseUrls.length === 0 || !apiKey) {
    return { ok: false, eventId, error: 'LMS_INTERNAL_API_URL atau LMS_API_KEY belum diatur.' };
  }

  const bodyObj = {
    event_id: eventId,
    event_type: input.eventType,
    occurred_at: new Date().toISOString(),
    student_id: String(input.studentId),
    student_key: input.studentKey || `user-${input.studentId}`,
    module_id:
      input.moduleId !== undefined && input.moduleId !== null && String(input.moduleId).trim() !== ''
        ? Number(input.moduleId) || null
        : null,
    module_slug: input.moduleSlug || null,
    lesson_id:
      input.lessonId !== undefined && input.lessonId !== null && String(input.lessonId).trim() !== ''
        ? Number(input.lessonId) || null
        : null,
    ngajarin_session_id: input.ngajarinSessionId || null,
    payload: input.payload ?? {},
  };

  const rawBody = JSON.stringify(bodyObj);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-LMS-API-Key': apiKey,
  };

  if (webhookSecret) {
    const signature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody, 'utf8')
      .digest('hex');
    headers['X-NgajarIn-Signature'] = `sha256=${signature}`;
  }

  let lastErr = 'Gagal menghubungi LMS.';
  for (const baseUrl of baseUrls) {
    const url = `${baseUrl}/api/v1/internal/ngajarin/events`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: rawBody,
          signal: controller.signal,
        });

        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) {
          lastErr = typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
          console.warn(`[LMS Webhook:${input.eventType}] Rejected (${res.status}) at ${baseUrl}: ${lastErr}`);
          continue;
        }

        return {
          ok: true,
          eventId,
          progressPercent:
            typeof data.progress_percent === 'number' ? data.progress_percent : undefined,
          completedLessonIds: Array.isArray(data.completed_lesson_ids)
            ? data.completed_lesson_ids.map((n) => Number(n)).filter((n) => Number.isFinite(n))
            : undefined,
          nextLessonId:
            typeof data.next_lesson_id === 'number' ? data.next_lesson_id : null,
        };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      console.warn(`[LMS Webhook:${input.eventType}] Network error at ${baseUrl}:`, lastErr);
    }
  }

  return { ok: false, eventId, error: lastErr };
}
