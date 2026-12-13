import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';

export type TtsProviderKind = 'cache' | 'gemini-live' | 'gemini' | 'freetts' | 'piper-local';
export type TtsLogStatus =
  | 'OK'
  | 'CACHE_HIT'
  | 'LIMIT_TODAY'
  | 'COOLDOWN_RPM'
  | 'SKIPPED_LIMIT'
  | 'ERROR';

export type QuotaErrorClass = 'daily_exhausted' | 'rpm_cooldown' | 'none';

export interface ExhaustedSlotRecord {
  provider: TtsProviderKind;
  slotKey: string;
  markedAt: string;
  resetDate: string; // YYYY-MM-DD (local date when it was exhausted; expires automatically next day)
  reason: string;
}

export interface TempCooldownRecord {
  slotKey: string;
  untilTs: number;
  remainingSec: number;
  reason: string;
}

export interface TtsUsageLogEntry {
  timestamp: string;
  date: string;
  provider: TtsProviderKind;
  model: string;
  keyId?: string;
  voice: string;
  chars: number;
  status: TtsLogStatus;
  durationMs: number;
  detail?: string;
}

interface PersistedQuotaState {
  date: string;
  exhausted: Record<string, ExhaustedSlotRecord>;
  dailyCalls: Record<string, { ok: number; chars: number; errors: number; limitHits: number }>;
}

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const STATE_FILE = path.join(CACHE_DIR, 'tts-quota-state.json');
const LOG_FILE = path.join(CACHE_DIR, 'tts-usage.log');

export function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getLocalIsoTimestamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = now.getFullYear();
  const m = pad(now.getMonth() + 1);
  const d = pad(now.getDate());
  const hh = pad(now.getHours());
  const mm = pad(now.getMinutes());
  const ss = pad(now.getSeconds());
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

function createFreshState(dateKey: string): PersistedQuotaState {
  return {
    date: dateKey,
    exhausted: {},
    dailyCalls: {},
  };
}

let stateCache: PersistedQuotaState | null = null;
const recentLogs: TtsUsageLogEntry[] = [];
const tempCooldownMap = new Map<string, { untilTs: number; reason: string }>();
const consecutiveRpmHits = new Map<string, { count: number; lastTs: number }>();

function ensureLoadedState(): PersistedQuotaState {
  const today = getLocalDateKey();

  if (stateCache) {
    // Auto-reset at midnight when date rolls over to tomorrow!
    if (stateCache.date !== today) {
      console.log(
        `[TTS-Quota] Tanggal berganti (${stateCache.date} → ${today}), mereset seluruh tanda limit harian.`
      );
      stateCache = createFreshState(today);
      tempCooldownMap.clear();
      consecutiveRpmHits.clear();
      void persistState(stateCache);
    }
    return stateCache;
  }

  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedQuotaState>;
    if (parsed && parsed.date === today && parsed.exhausted && typeof parsed.exhausted === 'object') {
      stateCache = {
        date: today,
        exhausted: parsed.exhausted,
        dailyCalls: parsed.dailyCalls && typeof parsed.dailyCalls === 'object' ? parsed.dailyCalls : {},
      };
      const count = Object.keys(stateCache.exhausted).length;
      if (count > 0) {
        console.log(`[TTS-Quota] Memuat ${count} slot TTS yang sudah limit hari ini (${today}).`);
      }
      return stateCache;
    }
  } catch {
    // Fresh state on first run or date rollover
  }

  stateCache = createFreshState(today);
  void persistState(stateCache);
  return stateCache;
}

async function persistState(state: PersistedQuotaState): Promise<void> {
  try {
    await fsPromises.mkdir(CACHE_DIR, { recursive: true });
    await fsPromises.writeFile(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.warn(
      '[TTS-Quota] Gagal menyimpan state kuota:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

export function buildTtsSlotKey(provider: TtsProviderKind, slotId: string): string {
  return `${provider}::${slotId}`;
}

export function isTtsSlotExhaustedToday(provider: TtsProviderKind, slotId: string): boolean {
  const state = ensureLoadedState();
  const fullKey = buildTtsSlotKey(provider, slotId);
  const record = state.exhausted[fullKey];
  if (!record) return false;
  return record.resetDate === getLocalDateKey();
}

export function isTtsSlotTempCooling(provider: TtsProviderKind, slotId: string): boolean {
  const fullKey = buildTtsSlotKey(provider, slotId);
  const rec = tempCooldownMap.get(fullKey);
  if (!rec) return false;
  if (rec.untilTs <= Date.now()) {
    tempCooldownMap.delete(fullKey);
    return false;
  }
  return true;
}

export function isTtsSlotUnavailableNow(provider: TtsProviderKind, slotId: string): boolean {
  return isTtsSlotExhaustedToday(provider, slotId) || isTtsSlotTempCooling(provider, slotId);
}

export function markTtsSlotTempCooldown(
  provider: TtsProviderKind,
  slotId: string,
  durationMs: number,
  reason: string
): void {
  const fullKey = buildTtsSlotKey(provider, slotId);
  const clampedMs = Math.max(10_000, Math.min(60 * 60 * 1000, Math.round(durationMs)));
  tempCooldownMap.set(fullKey, {
    untilTs: Date.now() + clampedMs,
    reason: reason.slice(0, 180),
  });
}

export function recordTtsSlotSuccess(provider: TtsProviderKind, slotId: string): void {
  const fullKey = buildTtsSlotKey(provider, slotId);
  consecutiveRpmHits.delete(fullKey);
  tempCooldownMap.delete(fullKey);
}

export function markTtsSlotExhaustedToday(
  provider: TtsProviderKind,
  slotId: string,
  reason: string
): void {
  const state = ensureLoadedState();
  const today = getLocalDateKey();
  const fullKey = buildTtsSlotKey(provider, slotId);
  const alreadyMarked = Boolean(state.exhausted[fullKey]);

  state.exhausted[fullKey] = {
    provider,
    slotKey: fullKey,
    markedAt: getLocalIsoTimestamp(),
    resetDate: today,
    reason: reason.slice(0, 220),
  };
  tempCooldownMap.delete(fullKey);

  if (!alreadyMarked) {
    console.warn(
      `[TTS-Quota] TANDAI LIMIT HARI INI (${today}): ${fullKey} — tidak akan dipakai lagi sampai besok. Alasan: ${reason.slice(0, 120)}`
    );
  }

  void persistState(state);
}

/**
 * Records a short-term 429 RPM hit. If the same slot hits 429 3 consecutive times without a single
 * success in between (within 15 min), escalates it to a full daily exhaustion mark.
 */
export function recordTtsSlotRpmOrEscalate(
  provider: TtsProviderKind,
  slotId: string,
  reason: string,
  retryDelayMs = 65_000
): 'rpm_cooldown' | 'daily_exhausted' {
  const fullKey = buildTtsSlotKey(provider, slotId);
  const now = Date.now();
  const prev = consecutiveRpmHits.get(fullKey);
  const withinWindow = prev && now - prev.lastTs < 15 * 60 * 1000;
  const nextCount = withinWindow ? prev.count + 1 : 1;
  consecutiveRpmHits.set(fullKey, { count: nextCount, lastTs: now });

  if (nextCount >= 3) {
    markTtsSlotExhaustedToday(
      provider,
      slotId,
      `3x 429 berturut-turut tanpa sukses (dianggap RPD harian habis): ${reason}`
    );
    return 'daily_exhausted';
  }

  markTtsSlotTempCooldown(provider, slotId, retryDelayMs, reason);
  console.warn(
    `[TTS-Quota] COOLDOWN RPM (${Math.round(retryDelayMs / 1000)}s, hit #${nextCount}/3): ${fullKey}`
  );
  return 'rpm_cooldown';
}

export function resetTtsQuotaStateToday(): { clearedExhausted: number; clearedTemp: number } {
  const state = ensureLoadedState();
  const clearedExhausted = Object.keys(state.exhausted).length;
  const clearedTemp = tempCooldownMap.size;
  state.exhausted = {};
  tempCooldownMap.clear();
  consecutiveRpmHits.clear();
  void persistState(state);
  return { clearedExhausted, clearedTemp };
}

export function parseRetryDelayMs(message: string, fallbackMs = 65_000): number {
  const retrySecMatch =
    message.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i) ||
    message.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
  if (retrySecMatch?.[1]) {
    const sec = Number(retrySecMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.max(20_000, Math.min(95_000, Math.ceil((sec + 3) * 1000)));
    }
  }
  return fallbackMs;
}

/**
 * Distinguishes true daily/billing exhaustion (skip until tomorrow) from per-minute RPM bursts
 * (short ~65s cooldown so keys stay productive all day!).
 */
export function classifyQuotaError(message: string): QuotaErrorClass {
  const lower = message.toLowerCase();
  const isAnyQuota =
    lower.includes('429') ||
    lower.includes('402') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate-limit') ||
    lower.includes('rate limit') ||
    lower.includes('limit exceeded') ||
    lower.includes('insufficient') ||
    lower.includes('credit');

  if (!isAnyQuota) return 'none';

  const isExplicitDailyOrBilling =
    lower.includes('perday') ||
    lower.includes('per_day') ||
    lower.includes('per day') ||
    lower.includes('requestsperday') ||
    lower.includes('rpd') ||
    lower.includes('limit: 0') ||
    lower.includes('limit": 0') ||
    lower.includes('limit":0') ||
    lower.includes('daily') ||
    lower.includes('monthly') ||
    lower.includes('402') ||
    lower.includes('insufficient') ||
    lower.includes('credit') ||
    lower.includes('chars_limit');

  if (isExplicitDailyOrBilling) return 'daily_exhausted';
  return 'rpm_cooldown';
}

export function isDailyQuotaOrLimitError(message: string): boolean {
  return classifyQuotaError(message) === 'daily_exhausted';
}

export function recordTtsLog(entry: Omit<TtsUsageLogEntry, 'timestamp' | 'date'>): void {
  const now = new Date();
  const date = getLocalDateKey(now);
  const timestamp = getLocalIsoTimestamp(now);
  const fullEntry: TtsUsageLogEntry = {
    timestamp,
    date,
    ...entry,
  };

  recentLogs.push(fullEntry);
  if (recentLogs.length > 100) {
    recentLogs.shift();
  }

  const state = ensureLoadedState();
  const bucketKey = `${entry.provider}:${entry.model}${entry.keyId ? `:${entry.keyId}` : ''}`;
  const bucket = state.dailyCalls[bucketKey] ?? { ok: 0, chars: 0, errors: 0, limitHits: 0 };
  if (entry.status === 'OK' || entry.status === 'CACHE_HIT') {
    bucket.ok += 1;
    bucket.chars += entry.chars;
  } else if (entry.status === 'LIMIT_TODAY' || entry.status === 'COOLDOWN_RPM') {
    bucket.limitHits += 1;
  } else if (entry.status === 'ERROR') {
    bucket.errors += 1;
  }
  state.dailyCalls[bucketKey] = bucket;
  void persistState(state);

  const keyTag = entry.keyId ? ` key=${entry.keyId}` : '';
  const detailTag = entry.detail ? ` | ${entry.detail}` : '';
  console.log(
    `[TTS-Log] [${entry.status}] provider=${entry.provider} model=${entry.model}${keyTag} voice=${entry.voice} chars=${entry.chars} ms=${entry.durationMs}${detailTag}`
  );

  const line = JSON.stringify(fullEntry) + '\n';
  void fsPromises
    .mkdir(CACHE_DIR, { recursive: true })
    .then(() => fsPromises.appendFile(LOG_FILE, line, 'utf8'))
    .catch(() => {
      // Non-fatal log write error
    });
}

export function getTtsQuotaStatus(): {
  today: string;
  logFile: string;
  stateFile: string;
  exhaustedToday: ExhaustedSlotRecord[];
  tempCoolingNow: TempCooldownRecord[];
  dailyCalls: PersistedQuotaState['dailyCalls'];
  recentLogs: TtsUsageLogEntry[];
} {
  const state = ensureLoadedState();
  const now = Date.now();
  const tempCoolingNow: TempCooldownRecord[] = [];
  for (const [slotKey, rec] of tempCooldownMap.entries()) {
    if (rec.untilTs > now) {
      tempCoolingNow.push({
        slotKey,
        untilTs: rec.untilTs,
        remainingSec: Math.ceil((rec.untilTs - now) / 1000),
        reason: rec.reason,
      });
    }
  }
  return {
    today: state.date,
    logFile: LOG_FILE,
    stateFile: STATE_FILE,
    exhaustedToday: Object.values(state.exhausted),
    tempCoolingNow,
    dailyCalls: state.dailyCalls,
    recentLogs: recentLogs.slice(-30),
  };
}
