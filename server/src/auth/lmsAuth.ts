import crypto from 'node:crypto';
import type { Request } from 'express';

export type LmsUserRole = 'student' | 'teacher' | 'admin';
export type LmsLaunchMode = 'module_guided' | 'lesson_qa' | 'free_tutor';
export type LmsTeachingMode = 'socratic' | 'direct';

export interface AuthenticatedStudentUser {
  id: string;
  studentKey?: string;
  name: string;
  className?: string;
  role: LmsUserRole;
  schoolId?: string;
  authSource: 'lms' | 'dev';
}

export interface VerifiedLmsSsoResult {
  user: AuthenticatedStudentUser;
  courseId?: string;
  topicTitle?: string;
  launchMode?: LmsLaunchMode;
  moduleId?: string;
  moduleSlug?: string;
  lessonId?: string;
  defaultMode?: LmsTeachingMode;
  embed?: boolean;
  lmsOrigin?: string;
}

const DEFAULT_DEV_SECRET = 'ngajarin-dev-lms-secret-change-in-production-2026';
const DEFAULT_DEV_API_KEY = 'ngajarin-dev-lms-api-key-change-in-production';
const DEFAULT_DEV_WEBHOOK_SECRET = 'ngajarin-dev-webhook-secret-change-in-production';
const SESSION_TTL_SEC = 24 * 60 * 60; // 24 hours

function getLmsJwtSecret(): string {
  return process.env.LMS_JWT_SECRET?.trim() || DEFAULT_DEV_SECRET;
}

export function getLmsApiKey(): string {
  return process.env.LMS_API_KEY?.trim() || (isDevLmsLoginEnabled() ? DEFAULT_DEV_API_KEY : '');
}

export function getLmsWebhookSecret(): string {
  return (
    process.env.LMS_WEBHOOK_SECRET?.trim() ||
    (isDevLmsLoginEnabled() ? DEFAULT_DEV_WEBHOOK_SECRET : '')
  );
}

export function getLmsInternalApiUrl(): string {
  const configured = process.env.LMS_INTERNAL_API_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  return isDevLmsLoginEnabled() ? 'http://127.0.0.1:8000' : '';
}

export function getAllowedLmsOrigins(): string[] {
  return (process.env.LMS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

function getSessionSecret(): string {
  return (
    process.env.NGAJARIN_SESSION_SECRET?.trim() ||
    `${getLmsJwtSecret()}::ngajarin-session-v1`
  );
}

export function isDevLmsLoginEnabled(): boolean {
  const raw = process.env.ALLOW_DEV_LMS_LOGIN?.trim().toLowerCase();
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  return true;
}

export const DEV_DEMO_STUDENTS: ReadonlyArray<AuthenticatedStudentUser> = [
  {
    id: 'lms-dev-budi',
    name: 'Budi Santoso',
    className: 'XI IPA 1',
    role: 'student',
    schoolId: 'smk-assuniyah',
    authSource: 'dev',
  },
  {
    id: 'lms-dev-siti',
    name: 'Siti Aisyah',
    className: 'XI IPA 2',
    role: 'student',
    schoolId: 'smk-assuniyah',
    authSource: 'dev',
  },
  {
    id: 'lms-dev-rafi',
    name: 'Rafi Pratama',
    className: 'X-3',
    role: 'student',
    schoolId: 'smk-assuniyah',
    authSource: 'dev',
  },
];

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecodeToString(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

function signHs256Jwt(payload: Record<string, unknown>, secret: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

function verifyHs256Jwt(token: string, secret: string): Record<string, unknown> | null {
  try {
    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
    if (!headerB64 || !payloadB64 || !sigB64) return null;

    const headerRaw = JSON.parse(base64UrlDecodeToString(headerB64)) as Record<string, unknown>;
    if (headerRaw.alg !== 'HS256') return null;

    const signingInput = `${headerB64}.${payloadB64}`;
    const expectedSigB64 = base64UrlEncode(
      crypto.createHmac('sha256', secret).update(signingInput).digest()
    );

    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expectedSigB64, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecodeToString(payloadB64)) as Record<string, unknown>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === 'number' && nowSec > payload.exp + 10) {
      return null;
    }
    if (typeof payload.nbf === 'number' && nowSec + 10 < payload.nbf) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function normalizeRole(raw: unknown): LmsUserRole {
  if (raw === 'teacher' || raw === 'guru') return 'teacher';
  if (raw === 'admin') return 'admin';
  return 'student';
}

function normalizeLaunchMode(raw: unknown): LmsLaunchMode | undefined {
  if (raw === 'module_guided' || raw === 'guided') return 'module_guided';
  if (raw === 'lesson_qa' || raw === 'qa') return 'lesson_qa';
  if (raw === 'free_tutor' || raw === 'free') return 'free_tutor';
  return undefined;
}

function normalizeTeachingMode(raw: unknown): LmsTeachingMode | undefined {
  if (raw === 'direct' || raw === 'langsung') return 'direct';
  if (raw === 'socratic') return 'socratic';
  return undefined;
}

function readStr(obj: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return undefined;
}

/**
 * Verifies a short-lived HS256 JWT issued by Laravel LMS (e.g. via `firebase/php-jwt` or native HMAC).
 * Required claims: `sub` (or `student_id`/`user_id`) and `name`.
 */
export function verifyLmsSsoToken(token: string): VerifiedLmsSsoResult | null {
  const payload = verifyHs256Jwt(token, getLmsJwtSecret());
  if (!payload) return null;

  const rawId = readStr(payload, 'sub', 'student_id', 'studentId', 'user_id', 'userId');
  const name = readStr(payload, 'name', 'full_name', 'fullName');
  if (!rawId || !name) return null;

  const studentKey = readStr(payload, 'student_key', 'studentKey', 'username', 'nis');
  const className = readStr(payload, 'class_name', 'className', 'kelas');
  const schoolId = readStr(payload, 'school_id', 'schoolId', 'sekolah');
  const courseId = readStr(payload, 'course_id', 'courseId', 'mapel');
  const topicTitle = readStr(payload, 'topic_title', 'topicTitle', 'materi');
  const moduleId = readStr(payload, 'module_id', 'moduleId');
  const moduleSlug = readStr(payload, 'module_slug', 'moduleSlug');
  const lessonId = readStr(payload, 'lesson_id', 'lessonId');
  const launchMode = normalizeLaunchMode(payload.launch_mode ?? payload.launchMode);
  const defaultMode = normalizeTeachingMode(payload.default_mode ?? payload.defaultMode);
  const embed = payload.embed === true || payload.embed === '1' || payload.embed === 1;
  const lmsOrigin = readStr(payload, 'lms_origin', 'lmsOrigin');

  return {
    user: {
      id: rawId.slice(0, 96),
      studentKey: (studentKey || `user-${rawId}`).slice(0, 96),
      name: name.slice(0, 120),
      className: className?.slice(0, 60),
      role: normalizeRole(payload.role),
      schoolId: schoolId?.slice(0, 64),
      authSource: 'lms',
    },
    courseId: courseId?.slice(0, 80),
    topicTitle: topicTitle?.slice(0, 160),
    launchMode,
    moduleId: moduleId?.slice(0, 64),
    moduleSlug: moduleSlug?.slice(0, 160),
    lessonId: lessonId?.slice(0, 64),
    defaultMode,
    embed,
    lmsOrigin: lmsOrigin?.replace(/\/$/, '').slice(0, 160),
  };
}

/**
 * Issues a 24-hour NgajarIn Bearer session token for both standalone & cross-origin iframe usage.
 */
export function issueSessionToken(user: AuthenticatedStudentUser): {
  sessionToken: string;
  expiresAt: number;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + SESSION_TTL_SEC;
  const sessionToken = signHs256Jwt(
    {
      typ: 'ngajarin_session',
      sub: user.id,
      studentKey: user.studentKey,
      name: user.name,
      className: user.className,
      role: user.role,
      schoolId: user.schoolId,
      authSource: user.authSource,
      iat: nowSec,
      exp,
    },
    getSessionSecret()
  );
  return { sessionToken, expiresAt: exp * 1000 };
}

export function verifySessionToken(token: string | undefined | null): AuthenticatedStudentUser | null {
  if (!token || !token.trim()) return null;
  const payload = verifyHs256Jwt(token, getSessionSecret());
  if (!payload || payload.typ !== 'ngajarin_session') return null;

  const id = readStr(payload, 'sub');
  const name = readStr(payload, 'name');
  if (!id || !name) return null;

  return {
    id,
    studentKey: readStr(payload, 'studentKey') || `user-${id}`,
    name,
    className: readStr(payload, 'className'),
    role: normalizeRole(payload.role),
    schoolId: readStr(payload, 'schoolId'),
    authSource: payload.authSource === 'dev' ? 'dev' : 'lms',
  };
}

/**
 * Helper to sign an LMS SSO token (useful for local testing and unit verification).
 */
export function signSampleLmsSsoToken(claims: {
  sub: string;
  student_key?: string;
  name: string;
  class_name?: string;
  role?: LmsUserRole;
  school_id?: string;
  course_id?: string;
  topic_title?: string;
  module_id?: string;
  module_slug?: string;
  lesson_id?: string;
  launch_mode?: LmsLaunchMode;
  default_mode?: LmsTeachingMode;
  embed?: boolean;
  expiresInSec?: number;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  return signHs256Jwt(
    {
      sub: claims.sub,
      student_key: claims.student_key,
      name: claims.name,
      class_name: claims.class_name,
      role: claims.role ?? 'student',
      school_id: claims.school_id,
      course_id: claims.course_id,
      topic_title: claims.topic_title,
      module_id: claims.module_id,
      module_slug: claims.module_slug,
      lesson_id: claims.lesson_id,
      launch_mode: claims.launch_mode,
      default_mode: claims.default_mode,
      embed: claims.embed,
      iat: nowSec,
      exp: nowSec + (claims.expiresInSec ?? 120),
    },
    getLmsJwtSecret()
  );
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const headerToken = req.headers['x-ngajarin-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return null;
}

export function authenticateRequest(req: Request): AuthenticatedStudentUser | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  return verifySessionToken(token);
}

export function verifyLmsApiKey(req: Request): boolean {
  const configured = process.env.LMS_API_KEY?.trim();
  if (!configured) {
    // Allow dev testing when LMS_API_KEY is unset and dev mode is enabled
    return isDevLmsLoginEnabled();
  }
  const provided = req.headers['x-lms-api-key'];
  if (typeof provided !== 'string' || !provided.trim()) return false;
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(configured, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
