import { type Part } from '@google/genai';
import { GEMINI_FAST_UTILITY_MODELS, getThinkingConfigForModel } from './geminiModels.js';
import { runWithGeminiPool } from './geminiPool.js';

export interface DiagramPartAnchor {
  label: string;
  /** Standard Gemini spatial bounding box [ymin, xmin, ymax, xmax] normalized 0..1000 */
  box2d: [number, number, number, number];
  confidence: number;
}

export interface GroundDiagramPartsInput {
  dataUrl: string;
  mimeType: string;
  caption?: string;
  labels: string[];
}

export function normalizePartAnchorKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDataUrlBase64(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match?.[1] || !match?.[2]) return null;
  return { mimeType: match[1].trim(), base64: match[2].trim() };
}

function sanitizeBox2d(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return null;

  const ymin = Math.max(0, Math.min(1000, Math.round(nums[0]!)));
  const xmin = Math.max(0, Math.min(1000, Math.round(nums[1]!)));
  const ymax = Math.max(0, Math.min(1000, Math.round(nums[2]!)));
  const xmax = Math.max(0, Math.min(1000, Math.round(nums[3]!)));

  const w = xmax - xmin;
  const h = ymax - ymin;
  if (w < 18 || h < 18) return null;
  // Reject degenerate boxes covering virtually the entire image (>92% area)
  if ((w * h) / (1000 * 1000) > 0.92) return null;

  return [ymin, xmin, ymax, xmax];
}

/**
 * Fast 0ms SVG fallback: locates matching <text> labels inside an SVG diagram using its viewBox.
 */
function groundSvgTextLabels(
  svgBase64: string,
  labels: string[]
): Record<string, DiagramPartAnchor> {
  const out: Record<string, DiagramPartAnchor> = {};
  try {
    const svg = Buffer.from(svgBase64, 'base64').toString('utf8');
    const vbMatch = svg.match(/viewBox\s*=\s*["']\s*([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s*["']/i);
    const vbX = vbMatch ? Number(vbMatch[1]) : 0;
    const vbY = vbMatch ? Number(vbMatch[2]) : 0;
    const vbW = vbMatch && Number(vbMatch[3]) > 0 ? Number(vbMatch[3]) : 600;
    const vbH = vbMatch && Number(vbMatch[4]) > 0 ? Number(vbMatch[4]) : 400;

    const textEntries: Array<{ text: string; norm: string; x: number; y: number }> = [];
    const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    let m: RegExpExecArray | null;
    while ((m = textRe.exec(svg)) !== null) {
      const attrs = m[1] ?? '';
      const inner = (m[2] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!inner) continue;
      const xM = attrs.match(/\bx\s*=\s*["']([\d.\-]+)["']/i);
      const yM = attrs.match(/\by\s*=\s*["']([\d.\-]+)["']/i);
      if (!xM?.[1] || !yM?.[1]) continue;
      const x = Number(xM[1]);
      const y = Number(yM[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        textEntries.push({ text: inner, norm: normalizePartAnchorKey(inner), x, y });
      }
    }

    for (const label of labels) {
      const key = normalizePartAnchorKey(label);
      if (!key) continue;
      const tokens = key.split(' ').filter((t) => t.length >= 3);
      const best = textEntries.find(
        (e) =>
          e.norm.includes(key) ||
          key.includes(e.norm) ||
          (tokens.length > 0 && tokens.some((tok) => e.norm.includes(tok)))
      );
      if (!best) continue;

      const cx = Math.max(0, Math.min(1000, Math.round(((best.x - vbX) / vbW) * 1000)));
      const cy = Math.max(0, Math.min(1000, Math.round(((best.y - vbY) / vbH) * 1000)));
      const halfW = 130;
      const halfH = 75;
      out[key] = {
        label,
        box2d: [
          Math.max(0, cy - halfH),
          Math.max(0, cx - halfW),
          Math.min(1000, cy + halfH),
          Math.min(1000, cx + halfW),
        ],
        confidence: 0.8,
      };
    }
  } catch {
    // Non-fatal
  }
  return out;
}

/**
 * Uses Gemini Vision spatial bounding-box grounding (0..1000 `[ymin, xmin, ymax, xmax]`)
 * to locate exact anatomical / scientific parts on a textbook diagram so whiteboard
 * highlight boxes land with pixel precision instead of blind top/middle/bottom guesses.
 */
export async function groundDiagramPartsWithVision(
  apiKey: string,
  input: GroundDiagramPartsInput
): Promise<Record<string, DiagramPartAnchor>> {
  const uniqueLabels: string[] = [];
  const seenNorm = new Set<string>();
  for (const raw of input.labels) {
    const clean = raw.trim();
    const key = normalizePartAnchorKey(clean);
    if (!clean || !key || seenNorm.has(key)) continue;
    seenNorm.add(key);
    uniqueLabels.push(clean);
  }
  if (uniqueLabels.length === 0) return {};

  const parsed = parseDataUrlBase64(input.dataUrl);
  if (!parsed) return {};

  const effectiveMime = parsed.mimeType || input.mimeType;
  if (effectiveMime.includes('svg')) {
    return groundSvgTextLabels(parsed.base64, uniqueLabels.slice(0, 10));
  }

  // Gemini Vision supports raster PNG / JPEG / WebP
  if (!/^image\/(png|jpeg|jpg|webp)$/i.test(effectiveMime)) {
    return {};
  }

  const targetLabels = uniqueLabels.slice(0, 8);
  const labelListText = targetLabels.map((l, i) => `${i + 1}. "${l}"`).join('\n');

  const promptText = `You are a precision spatial grounding engine for educational textbook diagrams.
Diagram caption: "${input.caption || 'Educational diagram'}"

Locate each requested anatomical/scientific part below directly ON THE ACTUAL VISUAL STRUCTURE in this image:
${labelListText}

CRITICAL SPATIAL RULES:
1. Return standard bounding box coordinates "box_2d": [ymin, xmin, ymax, xmax] where every coordinate is an integer in 0..1000 (0 = top/left edge, 1000 = bottom/right edge).
2. Box the SPECIFIC VISUAL STRUCTURE itself (not the entire diagram!). For example:
   - If asked for "Nukleolus" / "Inti Nukleus" (nucleolus), box tightly around the small dense inner core sphere ONLY (do NOT include the outer nuclear membrane).
   - If asked for "Membran Nukleus" / "Kulit Nukleus" (nuclear envelope/membrane), box a clear visible section of the outer membrane/envelope wall or its labeled pointer region (do NOT box only the inner nucleolus).
   - If a part is labeled in English on the diagram (e.g. "Nucleolus", "Nuclear envelope", "Chromatin", "Nuclear pore") while the requested label is in Indonesian, match the exact equivalent biological/scientific structure!
3. Copy the EXACT requested "label" string from the numbered list above.
4. Set "confidence" from 0.0 to 1.0. If a requested part is truly NOT visible anywhere in this image, omit it or set confidence below 0.3.

Return ONLY valid JSON:
{
  "detections": [
    { "label": "exact label from list", "box_2d": [ymin, xmin, ymax, xmax], "confidence": 0.92 }
  ]
}`;

  const parts: Part[] = [
    {
      inlineData: {
        mimeType: effectiveMime === 'image/jpg' ? 'image/jpeg' : effectiveMime,
        data: parsed.base64,
      },
    },
    { text: promptText },
  ];

  try {
    const { value, modelUsed } = await runWithGeminiPool(
      GEMINI_FAST_UTILITY_MODELS,
      'DiagramVisionGround',
      async (client, model) => {
        const thinkingConfig = getThinkingConfigForModel(model, 'low');
        const res = await client.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
            ...(thinkingConfig ? { thinkingConfig } : {}),
            temperature: 0.1,
            abortSignal: AbortSignal.timeout(14000),
          },
        });
        const txt = res.text?.trim();
        if (!txt) throw new Error(`Model ${model} mengembalikan JSON kosong.`);
        return JSON.parse(txt) as {
          detections?: Array<{
            label?: unknown;
            box_2d?: unknown;
            box2d?: unknown;
            confidence?: unknown;
          }>;
        };
      },
      { fallbackApiKey: apiKey }
    );

    const anchors: Record<string, DiagramPartAnchor> = {};
    const detections = Array.isArray(value.detections) ? value.detections : [];
    for (const det of detections) {
      if (typeof det.label !== 'string' || !det.label.trim()) continue;
      const conf = typeof det.confidence === 'number' && Number.isFinite(det.confidence) ? det.confidence : 0.75;
      if (conf < 0.45) continue;
      const box2d = sanitizeBox2d(det.box_2d ?? det.box2d);
      if (!box2d) continue;

      const key = normalizePartAnchorKey(det.label);
      if (!key) continue;
      anchors[key] = {
        label: det.label.trim(),
        box2d,
        confidence: Math.max(0, Math.min(1, Number(conf.toFixed(2)))),
      };
    }

    console.log(
      `[DiagramVisionGround] Grounded ${Object.keys(anchors).length}/${targetLabels.length} part(s) via ${modelUsed}`
    );
    return anchors;
  } catch (err) {
    console.warn(
      '[DiagramVisionGround] Vision grounding skipped:',
      err instanceof Error ? err.message.slice(0, 140) : err
    );
    return {};
  }
}
