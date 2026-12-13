import { GoogleGenAI } from '@google/genai';
import { classifyQuotaError, parseRetryDelayMs } from './ttsQuotaTracker.js';

export interface GeminiKeySlot {
  id: string;
  apiKey: string;
  client: GoogleGenAI;
}

const COOLDOWN_RPD_MS = 6 * 60 * 60 * 1000; // 6 hours for true daily quota exhaustion
const COOLDOWN_RPM_DEFAULT_MS = 65 * 1000; // ~65s for per-minute RPM bursts
const COOLDOWN_404_MS = 60 * 60 * 1000;
const COOLDOWN_503_MS = 60 * 1000;
const cooldownMap = new Map<string, number>();
let cachedSlots: GeminiKeySlot[] | null = null;
let roundRobinCursor = 0;

function collectRawKeysFromEnv(): string[] {
  const keys: string[] = [];
  const pushUnique = (raw?: string) => {
    const trimmed = raw?.trim();
    if (trimmed && !keys.includes(trimmed)) {
      keys.push(trimmed);
    }
  };

  pushUnique(process.env.GEMINI_API_KEY);

  // Support numbered keys: GEMINI_API_KEY_2, GEMINI_API_KEY_3, ...
  const numberedEntries = Object.entries(process.env)
    .filter(([k]) => /^GEMINI_API_KEY_\d+$/.test(k))
    .sort(([a], [b]) => Number(a.split('_').pop()) - Number(b.split('_').pop()));

  for (const [, val] of numberedEntries) {
    pushUnique(val);
  }

  // Support comma-separated list: GEMINI_API_KEYS=k1,k2,k3
  const listRaw = process.env.GEMINI_API_KEYS;
  if (listRaw) {
    for (const part of listRaw.split(',')) {
      pushUnique(part);
    }
  }

  return keys;
}

export function getGeminiKeySlots(fallbackApiKey?: string): GeminiKeySlot[] {
  if (!cachedSlots) {
    const rawKeys = collectRawKeysFromEnv();
    if (rawKeys.length === 0 && fallbackApiKey?.trim()) {
      rawKeys.push(fallbackApiKey.trim());
    }
    cachedSlots = rawKeys.map((apiKey, idx) => ({
      id: `key-${idx + 1}`,
      apiKey,
      client: new GoogleGenAI({ apiKey }),
    }));
  }
  return cachedSlots;
}

export function getPrimaryApiKey(): string {
  return getGeminiKeySlots()[0]?.apiKey ?? '';
}

export function getGeminiPoolStats(): {
  totalKeys: number;
  activeCooldowns: number;
} {
  const slots = getGeminiKeySlots();
  const now = Date.now();
  let activeCooldowns = 0;
  for (const until of cooldownMap.values()) {
    if (until > now) activeCooldowns += 1;
  }
  return {
    totalKeys: slots.length,
    activeCooldowns,
  };
}

function cooldownKey(slotId: string, model: string): string {
  return `${slotId}::${model}`;
}

export function isQuotaErrorMessage(msg: string): boolean {
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Quota exceeded') ||
    msg.includes('rate-limit')
  );
}

export function markSlotModelCooldown(
  slotId: string,
  model: string,
  durationMs = COOLDOWN_RPM_DEFAULT_MS
): void {
  cooldownMap.set(cooldownKey(slotId, model), Date.now() + durationMs);
}

export function isSlotModelCooling(slotId: string, model: string): boolean {
  const until = cooldownMap.get(cooldownKey(slotId, model)) ?? 0;
  return until > Date.now();
}

export interface PoolRunResult<T> {
  value: T;
  modelUsed: string;
  keyId: string;
}

/**
 * Executes a Gemini operation across candidate models and all configured API keys.
 * On 429 quota exhaustion for a (key, model) pair, puts that pair on cooldown and
 * seamlessly rotates to the next backup API key on the same preferred model before
 * falling back to the next model.
 */
export async function runWithGeminiPool<T>(
  models: readonly string[],
  taskLabel: string,
  fn: (client: GoogleGenAI, model: string, slot: GeminiKeySlot) => Promise<T>,
  options?: {
    fallbackApiKey?: string;
    cooldownMs?: number;
  }
): Promise<PoolRunResult<T>> {
  const slots = getGeminiKeySlots(options?.fallbackApiKey);
  if (slots.length === 0) {
    throw new Error('Tidak ada GEMINI_API_KEY yang dikonfigurasi di server/.env.');
  }

  let lastError: unknown = null;
  const startOffset = roundRobinCursor % slots.length;
  roundRobinCursor = (roundRobinCursor + 1) % slots.length;

  for (const model of models) {
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[(startOffset + i) % slots.length]!;
      if (isSlotModelCooling(slot.id, model)) {
        continue;
      }

      try {
        const value = await fn(slot.client, model, slot);
        return { value, modelUsed: model, keyId: slot.id };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const quotaClass = classifyQuotaError(msg);
        const isTimeout =
          (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
          /aborted|timeout/i.test(msg);

        if (quotaClass === 'daily_exhausted') {
          const parsedDelay = parseRetryDelayMs(msg, COOLDOWN_RPD_MS);
          const dailyCooldownMs =
            options?.cooldownMs ?? Math.max(10 * 60 * 1000, Math.min(COOLDOWN_RPD_MS, parsedDelay));
          markSlotModelCooldown(slot.id, model, dailyCooldownMs);
          const mins = Math.round(dailyCooldownMs / 60000);
          console.warn(
            `[${taskLabel}] ${slot.id} hit daily RPD limit on ${model} (skip ${mins}m) → rotating key/model`
          );
        } else if (quotaClass === 'rpm_cooldown' || isQuotaErrorMessage(msg)) {
          const retryMs = options?.cooldownMs ?? parseRetryDelayMs(msg, COOLDOWN_RPM_DEFAULT_MS);
          markSlotModelCooldown(slot.id, model, retryMs);
          console.warn(
            `[${taskLabel}] ${slot.id} hit 429 RPM on ${model} (cooldown ${Math.round(retryMs / 1000)}s) → rotating key/model`
          );
        } else if (msg.includes('404') || msg.includes('NOT_FOUND')) {
          // Model does not exist -> skip across ALL keys for 60m and break immediately (saves N-1 wasted calls!)
          for (const s of slots) {
            markSlotModelCooldown(s.id, model, COOLDOWN_404_MS);
          }
          console.warn(
            `[${taskLabel}] ${model} returned 404 (cached 60m for all ${slots.length} keys) → switching model`
          );
          break;
        } else if (msg.includes('503') || msg.includes('UNAVAILABLE')) {
          markSlotModelCooldown(slot.id, model, COOLDOWN_503_MS);
          console.warn(`[${taskLabel}] ${slot.id} got 503 on ${model} (cached 60s) → switching model`);
          break;
        } else {
          console.warn(`[${taskLabel}] ${slot.id} failed on ${model}: ${msg.slice(0, 120)}`);
          // Non-quota errors (400 invalid argument, timeout): move to next model quickly
          if (msg.includes('400') || isTimeout) {
            break;
          }
        }
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`[${taskLabel}] Semua API key & model gagal merespons.`);
}
