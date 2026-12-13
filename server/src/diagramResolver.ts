import { type Part } from '@google/genai';
import {
  getCachedImage,
  mergeCachedImagePartAnchors,
  saveCachedImage,
  type CachedImageEntry,
} from './cacheStore.js';
import {
  groundDiagramPartsWithVision,
  normalizePartAnchorKey,
  type DiagramPartAnchor,
} from './diagramVisionGrounder.js';
import {
  GEMINI_FAST_UTILITY_MODELS,
  GEMINI_RASTER_IMAGE_MODELS,
  getThinkingConfigForModel,
} from './geminiModels.js';
import { runWithGeminiPool } from './geminiPool.js';
import { generateEducationalIllustration } from './illustrationGenerator.js';

export interface ResolveDiagramInput {
  prompt: string;
  searchQuery?: string;
  caption?: string;
  highlightLabels?: string[];
  width?: number;
  height?: number;
  forceRefresh?: boolean;
}

export interface ResolvedDiagramResult extends CachedImageEntry {
  fromCache: boolean;
}

const RASTER_COOLDOWN_MS = 30 * 60 * 1000;

// Reject foreign-language labeled diagrams (keep Indonesian, English, and language-neutral diagrams)
const FOREIGN_LANG_SUFFIX_RE =
  /(?:[-_\s(])(ru|ar|fa|bg|ko|zh|ja|he|uk|el|hi|th|vi|tr|pl|cs|hu|ro|sv|fi|da|no|nl|de|fr|es|pt|it|ca|eu|gl|sr|hr|sl|sk|lt|lv|et|mk|be|hy|ka|az|kk|bn|ta|te|ml|kn|mr|ur|ps|ckb|my|km|lo)(?:[.)_\s-]|$)/i;

interface WikimediaCandidate {
  title: string;
  mime: string;
  previewUrl: string;
  fullUrl: string;
  thumbWidth: number;
  thumbHeight: number;
  description: string;
  langScore: number;
}

async function tryGeminiRasterImage(
  apiKey: string,
  prompt: string,
  width: number,
  height: number
): Promise<CachedImageEntry | null> {
  // Only call paid Gemini raster image models when explicitly enabled in server/.env
  const configured = process.env.GEMINI_IMAGE_MODEL?.trim();
  const enabled = process.env.ENABLE_GEMINI_IMAGE === 'true' || Boolean(configured);
  if (!enabled) {
    return null;
  }

  const candidates = configured
    ? [configured, ...GEMINI_RASTER_IMAGE_MODELS.filter((m) => m !== configured)]
    : [...GEMINI_RASTER_IMAGE_MODELS];

  const fullPrompt =
    'Clean educational textbook diagram on pure white background, sharp scientific illustration style, clear visual parts, high contrast, minimal clean layout: ' +
    prompt;

  try {
    const { value, modelUsed } = await runWithGeminiPool(
      candidates,
      'Diagram:Tier1',
      async (client, model) => {
        const res = await client.models.generateContent({
          model,
          contents: fullPrompt,
          config: {
            responseModalities: ['IMAGE'],
            abortSignal: AbortSignal.timeout(15000),
          },
        });
        const imgPart = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
        if (!imgPart?.inlineData?.data) {
          throw new Error(`Model ${model} tidak mengembalikan gambar.`);
        }
        const mimeType = imgPart.inlineData.mimeType || 'image/png';
        return {
          dataUrl: `data:${mimeType};base64,${imgPart.inlineData.data}`,
          mimeType,
        };
      },
      { fallbackApiKey: apiKey, cooldownMs: RASTER_COOLDOWN_MS }
    );

    return {
      dataUrl: value.dataUrl,
      mimeType: value.mimeType,
      width,
      height,
      sourceTier: 'gemini_image',
      sourceLabel: 'Ilustrasi Gemini AI',
      modelUsed,
    };
  } catch {
    return null;
  }
}

function extractCoreKeywords(searchQuery?: string, prompt?: string): string[] {
  const raw = (searchQuery?.trim() || prompt?.trim() || '').slice(0, 140);
  const cleaned = raw
    .replace(/clean educational whiteboard diagram[^:]*:/gi, '')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const genericFillers = new Set([
    'a',
    'an',
    'the',
    'of',
    'in',
    'and',
    'with',
    'for',
    'to',
    'on',
    'clear',
    'labeled',
    'scientific',
    'educational',
    'textbook',
    'detailed',
    'structure',
    'internal',
    'process',
    'overview',
    'illustration',
    'showing',
    'cross',
    'section',
    'diagram',
    'basic',
    'simple',
    'parts',
  ]);

  return cleaned
    .split(' ')
    .filter((w) => w.length >= 2 && !genericFillers.has(w.toLowerCase()))
    .slice(0, 4);
}

function buildWikimediaQueries(searchQuery?: string, prompt?: string): string[] {
  const core = extractCoreKeywords(searchQuery, prompt);
  if (core.length === 0) return ['biology diagram filetype:drawing'];

  const queries: string[] = [];
  // 1. Strict intitle drawing search on the strongest core terms (finds iconic textbook SVGs like Photosynthesis_en.svg / Simple_photosynthesis_overview_id.svg!)
  if (core.length === 1) {
    queries.push(`intitle:${core[0]} filetype:drawing`);
  } else {
    queries.push(`intitle:${core[0]} intitle:${core[1]} filetype:drawing`);
    queries.push(`${core.join(' ')} diagram filetype:drawing`);
  }

  // 2. Fallback broader drawing search if compound title didn't match
  const joined = core.join(' ');
  const fallbackQ = `${joined} filetype:drawing`;
  if (!queries.includes(fallbackQ)) {
    queries.push(fallbackQ);
  }

  return queries.slice(0, 2);
}

function scoreLanguagePreference(title: string): number {
  const lower = title.toLowerCase();
  if (/(?:[-_\s(])id(?:[.)_\s-]|$)/.test(lower)) return 3; // Indonesian labeled diagram!
  if (/(?:[-_\s(])en(?:[.)_\s-]|$)/.test(lower)) return 2; // English textbook diagram
  if (/multilang|blank|unlabeled|no[-_ ]?text/i.test(lower)) return 2;
  if (FOREIGN_LANG_SUFFIX_RE.test(lower)) return -10; // Reject non-ID/EN language diagrams
  return 1; // Neutral title
}

async function searchWikimediaCandidates(query: string): Promise<WikimediaCandidate[]> {
  const url =
    'https://commons.wikimedia.org/w/api.php?' +
    new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrnamespace: '6',
      gsrsearch: query,
      gsrlimit: '10',
      prop: 'imageinfo',
      iiprop: 'url|mime|size|extmetadata',
      iiurlwidth: '480',
      format: 'json',
    }).toString();

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'AIWhiteboardTutor/1.0 (https://localhost; educational whiteboard app)',
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) return [];

  const json = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          imageinfo?: Array<{
            thumburl?: string;
            thumbwidth?: number;
            thumbheight?: number;
            mime?: string;
            extmetadata?: {
              ImageDescription?: { value?: string };
            };
          }>;
        }
      >;
    };
  };

  const pages = json.query?.pages ? Object.values(json.query.pages) : [];
  const results: WikimediaCandidate[] = [];

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!page.title || !info?.thumburl || !info.mime) continue;
    if (!/^(image\/svg\+xml|image\/png|image\/jpeg)$/i.test(info.mime)) continue;

    const cleanTitle = page.title.replace(/^File:/i, '');
    const langScore = scoreLanguagePreference(cleanTitle);
    if (langScore < 0) continue; // Skip foreign-language diagrams

    const tw = info.thumbwidth ?? 480;
    const th = info.thumbheight ?? 360;
    if (tw < 180 || th < 140) continue;
    const aspect = tw / th;
    // Skip super flat equation strips (like 640x92) or ultra tall banners
    if (aspect > 2.2 || aspect < 0.48) continue;

    const rawDesc = info.extmetadata?.ImageDescription?.value ?? '';
    const plainDesc = rawDesc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    const fullUrl = info.thumburl.replace(/\/480px-/, '/960px-');

    results.push({
      title: cleanTitle,
      mime: info.mime,
      previewUrl: info.thumburl,
      fullUrl,
      thumbWidth: tw,
      thumbHeight: th,
      description: plainDesc,
      langScore,
    });
  }

  return results;
}

async function fetchImageBytes(url: string): Promise<{ mimeType: string; buffer: Buffer } | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'AIWhiteboardTutor/1.0 (https://localhost; educational whiteboard app)',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return null;
    const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/png';
    if (!mimeType.startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 1024) return null;
    return { mimeType, buffer: buf };
  } catch {
    return null;
  }
}

async function selectBestDiagramWithVision(
  apiKey: string,
  topicContext: string,
  candidates: WikimediaCandidate[]
): Promise<{ candidate: WikimediaCandidate; previewBytes: { mimeType: string; buffer: Buffer } } | null> {
  if (candidates.length === 0) return null;

  // Sort by language preference (Indonesian > English > neutral) and take top 4 for real Vision inspection
  const shortlisted = [...candidates]
    .sort((a, b) => b.langScore - a.langScore)
    .slice(0, 4);

  const fetched = await Promise.all(
    shortlisted.map(async (candidate) => ({
      candidate,
      previewBytes: await fetchImageBytes(candidate.previewUrl),
    }))
  );

  const validItems = fetched.filter(
    (item): item is { candidate: WikimediaCandidate; previewBytes: { mimeType: string; buffer: Buffer } } =>
      Boolean(item.previewBytes)
  );

  if (validItems.length === 0) return null;

  // Build multimodal Vision prompt so Gemini ACTUALLY SEES every candidate image before approving it!
  const parts: Part[] = [
    {
      text: `Kamu adalah kurator gambar buku teks sekolah yang SANGAT KETAT.
Topik & deskripsi diagram yang dibutuhkan: "${topicContext}".

Lihat ${validItems.length} kandidat gambar di bawah ini (Indeks 0 sampai ${validItems.length - 1}):
ATURAN SELEKSI KETAT:
1. PILIH 1 gambar yang benar-benar RELEVAN LANGSUNG dengan topik, JELAS dibaca, RAPI bergaya diagram buku teks sekolah, dan SOPAN/PANTAS untuk siswa.
2. Utamakan diagram berlabel Bahasa Indonesia, lalu Bahasa Inggris, lalu tanpa teks.
3. WAJIB TOLAK (jangan pilih) gambar yang: tidak nyambung dengan topik, kolase foto aneh/berantakan, terlalu padat/rumit seperti peta metro, hanya rumus teks, atau berbahasa asing selain Inggris/Indonesia.
4. Jika TIDAK ADA satupun gambar yang benar-benar pas dan rapi, kembalikan {"selectedIndex": null}.

Kembalikan HANYA JSON: {"selectedIndex": number | null, "reason": "alasan singkat"}`,
    },
  ];

  validItems.forEach((item, idx) => {
    parts.push({ text: `\n--- KANDIDAT ${idx}: "${item.candidate.title}" ---` });
    parts.push({
      inlineData: {
        mimeType: item.previewBytes.mimeType,
        data: item.previewBytes.buffer.toString('base64'),
      },
    });
  });

  try {
    const { value: parsed } = await runWithGeminiPool(
      GEMINI_FAST_UTILITY_MODELS,
      'Diagram:Vision',
      async (client, model) => {
        const thinkingConfig = getThinkingConfigForModel(model, 'minimal');
        const res = await client.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
            ...(thinkingConfig ? { thinkingConfig } : {}),
            temperature: 0,
            abortSignal: AbortSignal.timeout(10000),
          },
        });
        return JSON.parse(res.text?.trim() || '{}') as {
          selectedIndex?: unknown;
          reason?: unknown;
        };
      },
      { fallbackApiKey: apiKey }
    );

    if (
      typeof parsed.selectedIndex === 'number' &&
      Number.isInteger(parsed.selectedIndex) &&
      parsed.selectedIndex >= 0 &&
      parsed.selectedIndex < validItems.length
    ) {
      const picked = validItems[parsed.selectedIndex]!;
      console.log(
        `[Diagram:Vision] Approved #${parsed.selectedIndex} "${picked.candidate.title}" (${String(parsed.reason ?? '')})`
      );
      return picked;
    }

    console.log(`[Diagram:Vision] Rejected all Wikimedia candidates (${String(parsed.reason ?? 'not clean/relevant')})`);
    return null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[Diagram:Vision] Vision check failed: ${msg.slice(0, 100)}`);
    return null;
  }
}

async function tryWikimediaDiagram(
  apiKey: string,
  searchQuery: string | undefined,
  prompt: string,
  caption: string | undefined,
  width: number,
  height: number
): Promise<CachedImageEntry | null> {
  const queries = buildWikimediaQueries(searchQuery, prompt);
  try {
    const batches = await Promise.all(queries.map((q) => searchWikimediaCandidates(q)));
    const seen = new Set<string>();
    const candidates: WikimediaCandidate[] = [];
    for (const batch of batches) {
      for (const item of batch) {
        if (!seen.has(item.title)) {
          seen.add(item.title);
          candidates.push(item);
        }
      }
    }
    if (candidates.length === 0) return null;

    const chosen = await selectBestDiagramWithVision(
      apiKey,
      `${caption || ''} — ${searchQuery || prompt}`.trim(),
      candidates
    );
    if (!chosen) return null;

    // Fetch higher-res 960px version, falling back to the already-downloaded 480px preview
    const hiRes = (await fetchImageBytes(chosen.candidate.fullUrl)) ?? chosen.previewBytes;

    return {
      dataUrl: `data:${hiRes.mimeType};base64,${hiRes.buffer.toString('base64')}`,
      mimeType: hiRes.mimeType,
      width,
      height,
      sourceTier: 'wikimedia',
      sourceLabel: `Diagram Buku Teks (${chosen.candidate.title.slice(0, 44)})`,
      modelUsed: 'wikimedia-commons+gemini-vision',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[Diagram:Tier2] Wikimedia lookup failed (${queries.join(' | ')}): ${msg.slice(0, 100)}`);
    return null;
  }
}

async function attachVisionPartAnchors(
  apiKey: string,
  cacheKey: string,
  entry: CachedImageEntry,
  highlightLabels?: string[],
  caption?: string
): Promise<Record<string, DiagramPartAnchor> | undefined> {
  const existing: Record<string, DiagramPartAnchor> = { ...(entry.partAnchors ?? {}) };
  if (!highlightLabels || highlightLabels.length === 0) {
    return Object.keys(existing).length > 0 ? existing : undefined;
  }

  const missingLabels = highlightLabels.filter((raw) => {
    const key = normalizePartAnchorKey(raw);
    return Boolean(key) && !existing[key];
  });

  if (missingLabels.length > 0) {
    const detected = await groundDiagramPartsWithVision(apiKey, {
      dataUrl: entry.dataUrl,
      mimeType: entry.mimeType,
      caption,
      labels: missingLabels,
    });
    if (Object.keys(detected).length > 0) {
      Object.assign(existing, detected);
      await mergeCachedImagePartAnchors(cacheKey, detected);
    }
  }

  return Object.keys(existing).length > 0 ? existing : undefined;
}

export async function resolveEducationalDiagram(
  apiKey: string,
  input: ResolveDiagramInput
): Promise<ResolvedDiagramResult> {
  const width = Math.max(300, Math.min(820, input.width ?? 440));
  const height = Math.max(240, Math.min(720, input.height ?? 340));
  const cacheKey = `${input.searchQuery || input.caption || input.prompt}`;

  if (!input.forceRefresh) {
    const cached = await getCachedImage(cacheKey);
    if (cached) {
      const partAnchors = await attachVisionPartAnchors(
        apiKey,
        cacheKey,
        cached,
        input.highlightLabels,
        input.caption
      );
      return { ...cached, width, height, partAnchors, fromCache: true };
    }
  }

  // Tier 1: Native Gemini Image Generation (when enabled for Paid Tier)
  const tier1 = await tryGeminiRasterImage(apiKey, input.prompt, width, height);
  if (tier1) {
    await saveCachedImage(cacheKey, tier1);
    const partAnchors = await attachVisionPartAnchors(
      apiKey,
      cacheKey,
      tier1,
      input.highlightLabels,
      input.caption
    );
    return { ...tier1, partAnchors, fromCache: false };
  }

  // Tier 2: Title-targeted Wikimedia Commons Textbook Drawings + Multimodal Gemini Vision Quality Gate
  const tier2 = await tryWikimediaDiagram(
    apiKey,
    input.searchQuery,
    input.prompt,
    input.caption,
    width,
    height
  );
  if (tier2) {
    await saveCachedImage(cacheKey, tier2);
    const partAnchors = await attachVisionPartAnchors(
      apiKey,
      cacheKey,
      tier2,
      input.highlightLabels,
      input.caption
    );
    return { ...tier2, partAnchors, fromCache: false };
  }

  // Tier 3: Upgraded High-Precision SVG Fallback
  const vectorResult = await generateEducationalIllustration(apiKey, {
    topic: input.caption || input.searchQuery || input.prompt.slice(0, 70),
    visualDescription: input.prompt,
    width,
    height,
  });

  const tier3: CachedImageEntry = {
    dataUrl: vectorResult.dataUrl,
    mimeType: 'image/svg+xml',
    width,
    height,
    sourceTier: 'svg',
    sourceLabel: 'Ilustrasi Vektor AI',
    modelUsed: vectorResult.modelUsed,
  };

  await saveCachedImage(cacheKey, tier3);
  const partAnchors = await attachVisionPartAnchors(
    apiKey,
    cacheKey,
    tier3,
    input.highlightLabels,
    input.caption
  );
  return { ...tier3, partAnchors, fromCache: false };
}
