import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GEMINI_FAST_UTILITY_MODELS, getThinkingConfigForModel } from './geminiModels.js';
import { runWithGeminiPool } from './geminiPool.js';
import type { DiagramPartAnchor } from './diagramVisionGrounder.js';

export type LessonArchetype =
  | 'visual_anatomy'
  | 'math_derivation'
  | 'comparison'
  | 'concept_process'
  | 'quick_qa';

export type TeachingStyle = 'socratic' | 'direct';

export interface CachedLessonIndexEntry {
  moduleId: string;
  normalizedKey: string;
  canonicalTopic: string;
  keywords: string[];
  teachingStyle: TeachingStyle;
  archetype: LessonArchetype;
  createdAt: number;
  hitCount: number;
}

export interface CachedLessonModule {
  moduleId: string;
  topicTitle: string;
  archetype: LessonArchetype;
  keywords: string[];
  teachingStyle: TeachingStyle;
  steps: unknown[];
  modelUsed: string;
  createdAt: number;
}

export interface CachedImageEntry {
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  sourceTier: 'gemini_image' | 'wikimedia' | 'svg';
  sourceLabel: string;
  modelUsed: string;
  partAnchors?: Record<string, DiagramPartAnchor>;
}

export interface CachedAudioEntry {
  dataUrl: string;
  mimeType: string;
  voiceName: string;
  modelUsed: string;
}

const CACHE_ROOT = path.resolve(process.cwd(), '.cache');
const MODULES_DIR = path.join(CACHE_ROOT, 'modules');
const IMAGES_DIR = path.join(CACHE_ROOT, 'images');
const AUDIO_DIR = path.join(CACHE_ROOT, 'audio');
const INDEX_PATH = path.join(CACHE_ROOT, 'index.json');

const INDONESIAN_STOPWORDS = new Set([
  'tolong',
  'jelaskan',
  'jelasin',
  'apa',
  'itu',
  'tentang',
  'mengenai',
  'bagaimana',
  'gimana',
  'dong',
  'kak',
  'guru',
  'saya',
  'aku',
  'mau',
  'belajar',
  'coba',
  'bisa',
  'berikan',
  'kasih',
  'tahu',
  'pada',
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'untuk',
  'dengan',
  'secara',
  'singkat',
  'lengkap',
]);

let dirsEnsured = false;

async function ensureCacheDirs(): Promise<void> {
  if (dirsEnsured) return;
  await fs.mkdir(MODULES_DIR, { recursive: true });
  await fs.mkdir(IMAGES_DIR, { recursive: true });
  await fs.mkdir(AUDIO_DIR, { recursive: true });
  dirsEnsured = true;
}

export function sha256Short(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 24);
}

export function normalizePromptKey(prompt: string, teachingStyle: TeachingStyle): string {
  const tokens = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !INDONESIAN_STOPWORDS.has(w));
  const core = (tokens.length > 0 ? tokens : prompt.toLowerCase().trim().split(/\s+/)).join('-');
  return `${core}__${teachingStyle}`;
}

function slugifyModuleId(topic: string, teachingStyle: TeachingStyle): string {
  const slug = topic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const hash = sha256Short(`${topic.toLowerCase().trim()}::${teachingStyle}`).slice(0, 8);
  return `${slug || 'lesson'}-${hash}__${teachingStyle}`;
}

async function readIndex(): Promise<CachedLessonIndexEntry[]> {
  await ensureCacheDirs();
  try {
    const raw = await fs.readFile(INDEX_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as CachedLessonIndexEntry[]) : [];
  } catch {
    return [];
  }
}

async function writeIndex(entries: CachedLessonIndexEntry[]): Promise<void> {
  await ensureCacheDirs();
  await fs.writeFile(INDEX_PATH, JSON.stringify(entries, null, 2), 'utf8');
}

async function readModuleFile(moduleId: string): Promise<CachedLessonModule | null> {
  try {
    const filePath = path.join(MODULES_DIR, `${moduleId}.json`);
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as CachedLessonModule;
  } catch {
    return null;
  }
}

const CUSTOM_NUANCE_CACHE_BYPASS_RE =
  /\b(khilafiyah|perbedaan\s+(?:ulama|pendapat|mazhab)|mazhab|debat|sanggah|studi\s+kasus|latihan\s+soal|contoh\s+soal|simulasi|hitung(?:an)?)\b/i;

async function semanticMatchModuleId(
  apiKey: string,
  prompt: string,
  candidates: CachedLessonIndexEntry[]
): Promise<string | null> {
  if (candidates.length === 0) return null;

  // Never force-match long specific questions or scholarly/practice sub-topics to a generic cached overview
  const wordCount = prompt.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount > 12 || CUSTOM_NUANCE_CACHE_BYPASS_RE.test(prompt)) {
    return null;
  }

  // Only expose moduleId, canonicalTopic, and normalizedKey (NOT tangential keywords that cause false hits!)
  const catalogText = candidates
    .slice(0, 40)
    .map(
      (c, i) =>
        `${i + 1}. id="${c.moduleId}" | judul="${c.canonicalTopic}" | inti="${c.normalizedKey.replace(/__(socratic|direct)$/, '').replace(/-/g, ' ')}"`
    )
    .join('\n');

  try {
    const { value: parsed } = await runWithGeminiPool(
      GEMINI_FAST_UTILITY_MODELS,
      'CacheMatch',
      async (client, model) => {
        const thinkingConfig = getThinkingConfigForModel(model, 'low');
        const response = await client.models.generateContent({
          model,
          contents: `Kamu adalah penjaga cache modul pelajaran yang SANGAT KETAT.

Permintaan siswa baru: "${prompt}"

Katalog modul yang tersedia:
${catalogText}

ATURAN WAJIB (ANTI FALSE-POSITIVE):
- Kembalikan \`matchId\` HANYA JIKA permintaan siswa memiliki **CAKUPAN & TOPIK INTI YANG SAMA PERSIS** dengan judul/inti modul tersebut (hanya beda parafrase kalimat).
- **WAJIB kembalikan \`"matchId": null\`** jika siswa menanyakan **SUB-TOPIK SPESIFIK** dari modul umum, meskipun masih dalam satu bab yang sama!
  Contoh WAJIB \`null\`:
  * Modul "Konsep Zakat: Membersihkan Harta" vs permintaan "orang-orang yang berhak menerima zakat" / "8 golongan penerima zakat" / "syarat nisab zakat" -> \`null\` (sub-topik spesifik!).
  * Modul "Proses Fotosintesis pada Tumbuhan" vs permintaan "siklus calvin" / "reaksi terang" -> \`null\`.
  * Modul "Makna & Tajwid Surat Al-Ikhlas" vs permintaan "hukum bacaan qalqalah" -> \`null\`.
  Contoh BOLEH MATCH:
  * Modul "Konsep Zakat: Membersihkan Harta" vs permintaan "apa itu zakat?" / "jelasin materi zakat dong" -> MATCH.

Kembalikan HANYA JSON valid:
{"sameExactScope": boolean, "matchId": string | null, "reason": "alasan singkat"}`,
          config: {
            responseMimeType: 'application/json',
            ...(thinkingConfig ? { thinkingConfig } : {}),
            temperature: 0,
            abortSignal: AbortSignal.timeout(7000),
          },
        });
        return JSON.parse(response.text?.trim() || '{}') as {
          sameExactScope?: unknown;
          matchId?: unknown;
        };
      },
      { fallbackApiKey: apiKey }
    );
    if (
      parsed.sameExactScope === true &&
      typeof parsed.matchId === 'string' &&
      candidates.some((c) => c.moduleId === parsed.matchId)
    ) {
      return parsed.matchId;
    }
    return null;
  } catch {
    return null;
  }
}

export async function findCachedLesson(
  apiKey: string,
  prompt: string,
  teachingStyle: TeachingStyle
): Promise<CachedLessonModule | null> {
  const index = await readIndex();
  const styleMatches = index.filter((entry) => entry.teachingStyle === teachingStyle);
  if (styleMatches.length === 0) return null;

  const normalizedKey = normalizePromptKey(prompt, teachingStyle);

  // Stage 1: Exact normalized match (0 ms, $0)
  let matchedEntry = styleMatches.find(
    (entry) =>
      entry.normalizedKey === normalizedKey ||
      normalizePromptKey(entry.canonicalTopic, teachingStyle) === normalizedKey
  );

  // Stage 2: Strict semantic match via lightweight Gemini flash-lite
  if (!matchedEntry) {
    const semanticId = await semanticMatchModuleId(apiKey, prompt, styleMatches);
    if (semanticId) {
      matchedEntry = styleMatches.find((entry) => entry.moduleId === semanticId);
    }
  }

  if (!matchedEntry) return null;

  const moduleData = await readModuleFile(matchedEntry.moduleId);
  if (!moduleData) return null;

  // Increment hit count asynchronously
  matchedEntry.hitCount += 1;
  void writeIndex(index);

  return moduleData;
}

export async function saveCachedLesson(input: {
  prompt: string;
  topicTitle: string;
  archetype: LessonArchetype;
  keywords: string[];
  teachingStyle: TeachingStyle;
  steps: unknown[];
  modelUsed: string;
  replaceModuleId?: string;
}): Promise<CachedLessonModule> {
  await ensureCacheDirs();
  const index = await readIndex();
  const normalizedKey = normalizePromptKey(input.prompt, input.teachingStyle);

  const existingIdx = index.findIndex(
    (e) =>
      (input.replaceModuleId && e.moduleId === input.replaceModuleId) ||
      (e.normalizedKey === normalizedKey && e.teachingStyle === input.teachingStyle)
  );

  const moduleId =
    existingIdx >= 0 && index[existingIdx]
      ? index[existingIdx]!.moduleId
      : slugifyModuleId(input.topicTitle || input.prompt, input.teachingStyle);

  const moduleRecord: CachedLessonModule = {
    moduleId,
    topicTitle: input.topicTitle,
    archetype: input.archetype,
    keywords: input.keywords,
    teachingStyle: input.teachingStyle,
    steps: input.steps,
    modelUsed: input.modelUsed,
    createdAt: Date.now(),
  };

  await fs.writeFile(
    path.join(MODULES_DIR, `${moduleId}.json`),
    JSON.stringify(moduleRecord, null, 2),
    'utf8'
  );

  const indexEntry: CachedLessonIndexEntry = {
    moduleId,
    normalizedKey,
    canonicalTopic: input.topicTitle,
    keywords: input.keywords,
    teachingStyle: input.teachingStyle,
    archetype: input.archetype,
    createdAt: moduleRecord.createdAt,
    hitCount: existingIdx >= 0 && index[existingIdx] ? index[existingIdx]!.hitCount : 0,
  };

  if (existingIdx >= 0) {
    index[existingIdx] = indexEntry;
  } else {
    index.unshift(indexEntry);
  }

  await writeIndex(index.slice(0, 200));
  return moduleRecord;
}

export async function invalidateCachedLessonByTopic(topicQuery: string): Promise<string[]> {
  const clean = topicQuery.trim().toLowerCase();
  if (!clean) return [];
  const index = await readIndex();
  const removedIds: string[] = [];
  const remaining: CachedLessonIndexEntry[] = [];

  for (const entry of index) {
    const titleLower = entry.canonicalTopic.toLowerCase();
    const idLower = entry.moduleId.toLowerCase();
    if (titleLower === clean || titleLower.includes(clean) || clean.includes(titleLower) || idLower === clean) {
      removedIds.push(entry.moduleId);
      await fs.unlink(path.join(MODULES_DIR, `${entry.moduleId}.json`)).catch(() => {});
    } else {
      remaining.push(entry);
    }
  }

  if (removedIds.length > 0) {
    await writeIndex(remaining);
  }
  return removedIds;
}

// =========================================================================
// Persistent Image Cache (server/.cache/images/)
// =========================================================================

export async function getCachedImage(cacheKeyInput: string): Promise<CachedImageEntry | null> {
  await ensureCacheDirs();
  const hash = sha256Short(cacheKeyInput.toLowerCase().trim());
  const metaPath = path.join(IMAGES_DIR, `${hash}.json`);
  try {
    const rawMeta = await fs.readFile(metaPath, 'utf8');
    const meta = JSON.parse(rawMeta) as Omit<CachedImageEntry, 'dataUrl'> & { fileName: string };
    const bin = await fs.readFile(path.join(IMAGES_DIR, meta.fileName));
    return {
      dataUrl: `data:${meta.mimeType};base64,${bin.toString('base64')}`,
      mimeType: meta.mimeType,
      width: meta.width,
      height: meta.height,
      sourceTier: meta.sourceTier,
      sourceLabel: meta.sourceLabel,
      modelUsed: meta.modelUsed,
      partAnchors: meta.partAnchors,
    };
  } catch {
    return null;
  }
}

export async function saveCachedImage(
  cacheKeyInput: string,
  entry: CachedImageEntry
): Promise<void> {
  await ensureCacheDirs();
  const hash = sha256Short(cacheKeyInput.toLowerCase().trim());
  const ext = entry.mimeType.includes('svg')
    ? 'svg'
    : entry.mimeType.includes('jpeg') || entry.mimeType.includes('jpg')
      ? 'jpg'
      : 'png';
  const fileName = `${hash}.${ext}`;
  const commaIdx = entry.dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? entry.dataUrl.slice(commaIdx + 1) : '';
  if (!base64) return;

  await fs.writeFile(path.join(IMAGES_DIR, fileName), Buffer.from(base64, 'base64'));
  await fs.writeFile(
    path.join(IMAGES_DIR, `${hash}.json`),
    JSON.stringify({
      fileName,
      mimeType: entry.mimeType,
      width: entry.width,
      height: entry.height,
      sourceTier: entry.sourceTier,
      sourceLabel: entry.sourceLabel,
      modelUsed: entry.modelUsed,
      ...(entry.partAnchors ? { partAnchors: entry.partAnchors } : {}),
    }),
    'utf8'
  );
}

export async function mergeCachedImagePartAnchors(
  cacheKeyInput: string,
  newAnchors: Record<string, DiagramPartAnchor>
): Promise<void> {
  if (Object.keys(newAnchors).length === 0) return;
  await ensureCacheDirs();
  const hash = sha256Short(cacheKeyInput.toLowerCase().trim());
  const metaPath = path.join(IMAGES_DIR, `${hash}.json`);
  try {
    const rawMeta = await fs.readFile(metaPath, 'utf8');
    const meta = JSON.parse(rawMeta) as Record<string, unknown>;
    const existing =
      meta.partAnchors && typeof meta.partAnchors === 'object'
        ? (meta.partAnchors as Record<string, DiagramPartAnchor>)
        : {};
    meta.partAnchors = { ...existing, ...newAnchors };
    await fs.writeFile(metaPath, JSON.stringify(meta), 'utf8');
  } catch {
    // Non-fatal if image meta was not persisted yet
  }
}

// =========================================================================
// Persistent Audio TTS Cache (server/.cache/audio/)
// =========================================================================

export async function getCachedAudio(
  voiceName: string,
  cleanText: string
): Promise<CachedAudioEntry | null> {
  await ensureCacheDirs();
  const hash = sha256Short(`${voiceName}::${cleanText}`);
  const metaPath = path.join(AUDIO_DIR, `${hash}.json`);
  try {
    const rawMeta = await fs.readFile(metaPath, 'utf8');
    const meta = JSON.parse(rawMeta) as Omit<CachedAudioEntry, 'dataUrl'> & { fileName: string };
    const bin = await fs.readFile(path.join(AUDIO_DIR, meta.fileName));
    return {
      dataUrl: `data:${meta.mimeType};base64,${bin.toString('base64')}`,
      mimeType: meta.mimeType,
      voiceName: meta.voiceName,
      modelUsed: meta.modelUsed,
    };
  } catch {
    return null;
  }
}

export async function saveCachedAudio(
  voiceName: string,
  cleanText: string,
  entry: CachedAudioEntry
): Promise<void> {
  await ensureCacheDirs();
  const hash = sha256Short(`${voiceName}::${cleanText}`);
  const ext = entry.mimeType.includes('mpeg') || entry.mimeType.includes('mp3') ? 'mp3' : 'wav';
  const fileName = `${hash}.${ext}`;
  const commaIdx = entry.dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? entry.dataUrl.slice(commaIdx + 1) : '';
  if (!base64) return;

  await fs.writeFile(path.join(AUDIO_DIR, fileName), Buffer.from(base64, 'base64'));
  await fs.writeFile(
    path.join(AUDIO_DIR, `${hash}.json`),
    JSON.stringify({
      fileName,
      mimeType: entry.mimeType,
      voiceName: entry.voiceName,
      modelUsed: entry.modelUsed,
    }),
    'utf8'
  );
}

export async function getCacheStats(): Promise<{
  cachedLessons: number;
  cachedImages: number;
  cachedAudios: number;
  topics: Array<{ moduleId: string; topic: string; style: TeachingStyle; archetype: LessonArchetype; hits: number }>;
}> {
  await ensureCacheDirs();
  const index = await readIndex();
  const imageFiles = (await fs.readdir(IMAGES_DIR).catch(() => [])).filter((f) => f.endsWith('.json'));
  const audioFiles = (await fs.readdir(AUDIO_DIR).catch(() => [])).filter((f) => f.endsWith('.json'));
  return {
    cachedLessons: index.length,
    cachedImages: imageFiles.length,
    cachedAudios: audioFiles.length,
    topics: index.map((e) => ({
      moduleId: e.moduleId,
      topic: e.canonicalTopic,
      style: e.teachingStyle,
      archetype: e.archetype,
      hits: e.hitCount,
    })),
  };
}
