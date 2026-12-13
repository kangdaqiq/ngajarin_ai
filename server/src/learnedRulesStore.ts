import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { invalidateCachedLessonByTopic } from './cacheStore.js';
import { GEMINI_REASONING_MODELS, getThinkingConfigForModel } from './geminiModels.js';
import { runWithGeminiPool } from './geminiPool.js';
import {
  readLearningIssues,
  readLearningLogs,
  type LearningLogEntry,
} from './learningLogger.js';

export type LearnedRuleTarget = 'router' | 'tutor' | 'socratic';
export type LearnedRuleStatus = 'draft' | 'active' | 'disabled';

export interface LearnedRule {
  id: string;
  target: LearnedRuleTarget;
  rule: string;
  evidence: string;
  status: LearnedRuleStatus;
  source: 'ai_reflection' | 'manual';
  createdAt: string;
  updatedAt: string;
}

export interface ReflectionRunResult {
  date: string;
  analyzedEventsCount: number;
  issuesCount: number;
  reflectionSummary: string;
  addedRules: LearnedRule[];
  invalidatedCacheModules: string[];
  modelUsed: string;
}

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const RULES_PATH = path.join(CACHE_DIR, 'learned-rules.json');
const FEEDBACK_ARCHIVE_PATH = path.join(CACHE_DIR, 'learning-logs', 'feedback-archive.jsonl');

const VALID_TARGETS = new Set<LearnedRuleTarget>(['router', 'tutor', 'socratic']);
const VALID_STATUSES = new Set<LearnedRuleStatus>(['draft', 'active', 'disabled']);
const MAX_ACTIVE_RULES_PER_TARGET = 6;

let inMemoryRules: LearnedRule[] = [];
let rulesLoaded = false;

function nowIsoLocal(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(
    now.getHours()
  )}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function normalizeRuleTextForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNearDuplicateRule(a: string, b: string): boolean {
  const na = normalizeRuleTextForCompare(a);
  const nb = normalizeRuleTextForCompare(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const wordsA = new Set(na.split(' ').filter((w) => w.length >= 4));
  const wordsB = new Set(nb.split(' ').filter((w) => w.length >= 4));
  if (wordsA.size === 0 || wordsB.size === 0) return false;
  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared += 1;
  }
  return shared / Math.min(wordsA.size, wordsB.size) >= 0.72;
}

async function saveRulesToDisk(rules: LearnedRule[]): Promise<void> {
  await fsPromises.mkdir(CACHE_DIR, { recursive: true });
  await fsPromises.writeFile(RULES_PATH, JSON.stringify(rules, null, 2), 'utf8');
  inMemoryRules = rules;
  rulesLoaded = true;
}

export async function loadLearnedRules(): Promise<LearnedRule[]> {
  try {
    const raw = await fsPromises.readFile(RULES_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      inMemoryRules = parsed.filter(
        (item): item is LearnedRule =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as LearnedRule).id === 'string' &&
          VALID_TARGETS.has((item as LearnedRule).target) &&
          VALID_STATUSES.has((item as LearnedRule).status) &&
          typeof (item as LearnedRule).rule === 'string'
      );
    } else {
      inMemoryRules = [];
    }
  } catch {
    inMemoryRules = [];
  }
  rulesLoaded = true;
  return inMemoryRules;
}

export async function getAllLearnedRules(): Promise<LearnedRule[]> {
  if (!rulesLoaded) {
    await loadLearnedRules();
  }
  return [...inMemoryRules];
}

/**
 * Synchronous 0ms lookup for live prompt injection into Router, Tutor, or Socratic Evaluator.
 */
export function getActiveLearnedRulesPromptBlock(target: LearnedRuleTarget): string {
  const active = inMemoryRules
    .filter((r) => r.target === target && r.status === 'active')
    .slice(0, MAX_ACTIVE_RULES_PER_TARGET);

  if (active.length === 0) return '';

  const lines = active.map((r, i) => `${i + 1}. ${r.rule}`).join('\n');
  return `\n\nATURAN PERBAIKAN HASIL EVALUASI LOG NYATA (WAJIB DIPATUHI):\n${lines}`;
}

export async function addLearnedRules(
  inputs: Array<{
    target: LearnedRuleTarget;
    rule: string;
    evidence: string;
    status?: LearnedRuleStatus;
    source: 'ai_reflection' | 'manual';
  }>
): Promise<LearnedRule[]> {
  const current = await getAllLearnedRules();
  const added: LearnedRule[] = [];
  const ts = nowIsoLocal();

  for (const inp of inputs) {
    const cleanRule = inp.rule.replace(/\s+/g, ' ').trim();
    const cleanEvidence = inp.evidence.replace(/\s+/g, ' ').trim();
    if (!cleanRule || !VALID_TARGETS.has(inp.target)) continue;

    const dup = current.some(
      (existing) =>
        existing.target === inp.target && isNearDuplicateRule(existing.rule, cleanRule)
    );
    if (dup) continue;

    const entry: LearnedRule = {
      id: `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      target: inp.target,
      rule: cleanRule,
      evidence: cleanEvidence || 'Evaluasi log pembelajaran',
      status: inp.status && VALID_STATUSES.has(inp.status) ? inp.status : 'draft',
      source: inp.source,
      createdAt: ts,
      updatedAt: ts,
    };
    current.unshift(entry);
    added.push(entry);
  }

  if (added.length > 0) {
    await saveRulesToDisk(current.slice(0, 60));
  }
  return added;
}

export async function updateLearnedRuleStatus(
  id: string,
  status: LearnedRuleStatus
): Promise<LearnedRule | null> {
  if (!VALID_STATUSES.has(status)) return null;
  const current = await getAllLearnedRules();
  const idx = current.findIndex((r) => r.id === id);
  if (idx < 0 || !current[idx]) return null;

  const updated: LearnedRule = {
    ...current[idx]!,
    status,
    updatedAt: nowIsoLocal(),
  };
  current[idx] = updated;
  await saveRulesToDisk(current);
  return updated;
}

export async function deleteLearnedRule(id: string): Promise<boolean> {
  const current = await getAllLearnedRules();
  const next = current.filter((r) => r.id !== id);
  if (next.length === current.length) return false;
  await saveRulesToDisk(next);
  return true;
}

async function readRecentArchivedFeedback(): Promise<LearningLogEntry[]> {
  try {
    const raw = await fsPromises.readFile(FEEDBACK_ARCHIVE_PATH, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const items: LearningLogEntry[] = [];
    for (const line of lines.slice(-30)) {
      try {
        const parsed = JSON.parse(line) as LearningLogEntry;
        if (parsed && parsed.type === 'student_feedback') {
          items.push(parsed);
        }
      } catch {
        // Ignore bad line
      }
    }
    return items;
  } catch {
    return [];
  }
}

const REFLECTION_SYSTEM_PROMPT = `Kamu adalah **AI Pedagogical Quality Analyst** untuk sistem tutor papan tulis **NgajarIn** (tingkat SMA).

TUGASMU:
Analisa log interaksi siswa ↔ AI (khususnya feedback 👎, materi yang ditinggal tengah jalan, Socratic yang berputar/gagal, routing yang meleset, dan pola kebingungan siswa), lalu rumuskan **maksimal 3 usulan aturan perbaikan yang SPESIFIK, KONKRET, dan BERDAMPAK TINGGI**.

ATURAN WAJIB:
1. JANGAN mengulang aturan yang sudah ada di daftar \`existingRules\`!
2. Setiap aturan harus memilih SATU target otak AI yang tepat:
   - \`"router"\`: untuk aturan routing niat siswa, sapaan, klarifikasi bab umum, atau pemilihan opsi kartu (\`voiceChatGuard\`).
   - \`"tutor"\`: untuk aturan penyusunan materi papan tulis, kualitas penjelasan, analogi, tabel/rumus/ayat (\`tutorPrompt\`).
   - \`"socratic"\`: untuk aturan evaluasi penalaran siswa, pancingan, khilafiyah, dan catatan dinamis (\`socraticEvaluator\`).
3. Aturan harus ringkas (1–2 kalimat imperatif jelas dalam Bahasa Indonesia), umum berlaku untuk banyak siswa (bukan hanya 1 kejadian aneh), dan bebas dari saran teknis kode/UI.
4. Jika ada topik modul yang terbukti bermasalah (mendapat 👎 berulang atau sering ditinggal tengah jalan dengan catatan buruk), masukkan judul topiknya ke \`topicsToInvalidateCache[]\`.
5. Jika log sudah bagus dan tidak ada kesalahan signifikan baru, kembalikan \`proposedRules: []\` secara jujur!

Kembalikan HANYA JSON valid:
{
  "reflectionSummary": "ringkasan 2–3 kalimat temuan kualitas tutor dari log ini",
  "proposedRules": [
    {
      "target": "router" | "tutor" | "socratic",
      "rule": "1–2 kalimat aturan perbaikan imperatif",
      "evidence": "bukti singkat dari log yang mendasari aturan ini"
    }
  ],
  "topicsToInvalidateCache": ["string judul topik cache yang perlu dibuat ulang (opsional)"]
}`;

export async function runAiLogReflection(
  apiKey: string,
  options?: { date?: string }
): Promise<ReflectionRunResult> {
  const [logs, issuesResult, archivedFeedback, existingRules] = await Promise.all([
    readLearningLogs({ date: options?.date, limit: 150 }),
    readLearningIssues({ date: options?.date, limit: 80 }),
    readRecentArchivedFeedback(),
    getAllLearnedRules(),
  ]);

  const recentEventsCompact = logs.events.slice(-45).map((e) => ({
    ts: e.timestamp,
    sesi: e.sessionId,
    type: e.type,
    topic: e.topic,
    siswa: e.studentInput,
    ai: e.aiResponse?.slice(0, 220),
    meta: e.meta
      ? {
          intent: e.meta.intent,
          verdict: e.meta.verdict,
          masteryStatus: e.meta.masteryStatus,
          rating: e.meta.rating,
          category: e.meta.category,
          comment: e.meta.comment,
          reason: e.meta.reason,
          trigger: e.meta.trigger,
        }
      : undefined,
  }));

  const negativeFeedbackCompact = archivedFeedback
    .filter((f) => f.meta?.rating === 'down')
    .slice(-15)
    .map((f) => ({
      date: f.date,
      topic: f.topic,
      siswa: f.studentInput,
      ai: f.aiResponse?.slice(0, 200),
      category: f.meta?.category,
      comment: f.meta?.comment,
    }));

  if (recentEventsCompact.length === 0 && negativeFeedbackCompact.length === 0) {
    return {
      date: logs.date,
      analyzedEventsCount: 0,
      issuesCount: 0,
      reflectionSummary: 'Belum ada data log pembelajaran pada tanggal ini untuk dianalisis.',
      addedRules: [],
      invalidatedCacheModules: [],
      modelUsed: 'none',
    };
  }

  const userPrompt = `Tanggal log: ${logs.date}
Ringkasan statistik hari ini: ${JSON.stringify(logs.summary)}

Aturan yang SUDAH ADA (jangan diduplikasi!):
${existingRules.length > 0 ? existingRules.map((r) => `- [${r.target}|${r.status}] ${r.rule}`).join('\n') : '(Belum ada)'}

Arsip Feedback Negatif (👎) Terbaru:
${negativeFeedbackCompact.length > 0 ? JSON.stringify(negativeFeedbackCompact, null, 2) : '(Belum ada)'}

Kronologi Interaksi & Isu Terbaru (${recentEventsCompact.length} event):
${JSON.stringify(recentEventsCompact, null, 2)}

Analisa pola kesalahan/kekurangan tutor yang nyata dan kembalikan JSON usulan perbaikan.`;

  const { value: parsed, modelUsed } = await runWithGeminiPool(
    GEMINI_REASONING_MODELS,
    'LogReflection',
    async (client, model) => {
      const thinkingConfig = getThinkingConfigForModel(model, 'low');
      const response = await client.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction: REFLECTION_SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          ...(thinkingConfig ? { thinkingConfig } : {}),
          temperature: 0.25,
          abortSignal: AbortSignal.timeout(22000),
        },
      });
      const raw = response.text?.trim();
      if (!raw) throw new Error('Empty reflection JSON');
      return JSON.parse(raw) as {
        reflectionSummary?: unknown;
        proposedRules?: unknown;
        topicsToInvalidateCache?: unknown;
      };
    },
    { fallbackApiKey: apiKey }
  );

  const rawProposed = Array.isArray(parsed.proposedRules) ? parsed.proposedRules : [];
  const validProposed = rawProposed
    .filter(
      (item): item is { target: LearnedRuleTarget; rule: string; evidence?: string } =>
        typeof item === 'object' &&
        item !== null &&
        VALID_TARGETS.has((item as { target?: LearnedRuleTarget }).target as LearnedRuleTarget) &&
        typeof (item as { rule?: unknown }).rule === 'string'
    )
    .slice(0, 3)
    .map((item) => ({
      target: item.target,
      rule: item.rule,
      evidence: typeof item.evidence === 'string' ? item.evidence : `Log ${logs.date}`,
      status: 'draft' as const,
      source: 'ai_reflection' as const,
    }));

  const addedRules = await addLearnedRules(validProposed);

  // Auto-heal cache: invalidate cached modules explicitly flagged by reflection OR with >= 2 thumbs-down
  const topicsToHeal = new Set<string>();
  if (Array.isArray(parsed.topicsToInvalidateCache)) {
    for (const t of parsed.topicsToInvalidateCache) {
      if (typeof t === 'string' && t.trim()) topicsToHeal.add(t.trim());
    }
  }
  const downCountsByTopic = new Map<string, number>();
  for (const f of archivedFeedback) {
    if (f.meta?.rating === 'down' && f.topic) {
      downCountsByTopic.set(f.topic, (downCountsByTopic.get(f.topic) ?? 0) + 1);
    }
  }
  for (const [topic, count] of downCountsByTopic.entries()) {
    if (count >= 2) topicsToHeal.add(topic);
  }

  const invalidatedCacheModules: string[] = [];
  for (const topic of topicsToHeal) {
    const removed = await invalidateCachedLessonByTopic(topic);
    invalidatedCacheModules.push(...removed);
  }

  return {
    date: logs.date,
    analyzedEventsCount: recentEventsCompact.length,
    issuesCount: issuesResult.totalIssues,
    reflectionSummary:
      typeof parsed.reflectionSummary === 'string' && parsed.reflectionSummary.trim()
        ? parsed.reflectionSummary.trim()
        : 'Analisis log selesai.',
    addedRules,
    invalidatedCacheModules,
    modelUsed,
  };
}
