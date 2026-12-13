import { Type, type Schema } from '@google/genai';
import {
  buildModelCandidates,
  GEMINI_SVG_MODELS,
  getThinkingConfigForModel,
} from './geminiModels.js';
import { runWithGeminiPool } from './geminiPool.js';

export interface IllustrationAnchor {
  partKey: string;
  label: string;
  rx: number;
  ry: number;
  suggestedSide: 'left' | 'right';
}

export interface GeneratedIllustration {
  svg: string;
  dataUrl: string;
  width: number;
  height: number;
  anchors: IllustrationAnchor[];
  modelUsed: string;
}

export interface GenerateIllustrationInput {
  topic: string;
  visualDescription: string;
  partsToHighlight?: string[];
  width?: number;
  height?: number;
}

const ILLUSTRATION_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    svg: {
      type: Type.STRING,
      description:
        'Complete standalone SVG markup starting with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640"> and ending with </svg>.',
    },
    anchors: {
      type: Type.ARRAY,
      description:
        'Exact normalized anchor coordinates (rx, ry in 0.08..0.92) for each key visual part inside the SVG so external callout pointers land accurately on each part.',
      items: {
        type: Type.OBJECT,
        properties: {
          partKey: {
            type: Type.STRING,
            description: 'Short snake_case identifier for the part (e.g. sugar_phosphate_backbone).',
          },
          label: {
            type: Type.STRING,
            description: 'Short readable name of the part in Indonesian or requested language.',
          },
          rx: {
            type: Type.NUMBER,
            description: 'Normalized X coordinate (x / 640) between 0.05 and 0.95.',
          },
          ry: {
            type: Type.NUMBER,
            description: 'Normalized Y coordinate (y / 640) between 0.05 and 0.95.',
          },
          suggestedSide: {
            type: Type.STRING,
            enum: ['left', 'right'],
            description: 'Best margin side to place a callout pointing to this part.',
          },
        },
        required: ['partKey', 'label', 'rx', 'ry', 'suggestedSide'],
      },
    },
  },
  required: ['svg', 'anchors'],
};

const SVG_ART_DIRECTOR_PROMPT = `You are a master scientific & educational textbook illustrator (BioRender / Campbell Biology / Khan Academy style).
Your job is to draw a clean, rich, visually accurate, flat-vector SVG diagram on an 800x600 canvas (viewBox="0 0 800 600") AND output exact normalized coordinates (rx = x/800, ry = y/600) for every requested anatomical/structural part.

STRICT VISUAL DESIGN RULES:
1. CLEAN, READABLE TEXTBOOK ILLUSTRATION:
   - Keep the subject centered comfortably inside x: [120..680], y: [60..540] on a clean white card background (#ffffff).
   - Use clean short labels or intrinsic symbols inside structures when it makes the diagram immediately understandable (e.g., "A", "T", "G", "C", "5'", "3'", "CO₂", "O₂", "H₂O").
2. HIGH-DETAIL TEXTBOOK QUALITY (NEVER ABSTRACT BLOBS OR BASIC BOXES!):
   - Use organic SVG <path> cubic/quadratic Bézier curves, layered <g> groups, <circle>, <ellipse>, <polygon>, <defs> subtle linear/radial gradients, and crisp dark outlines (stroke="#1e293b", stroke-width="2.2").
   - Use a harmonious pastel scientific palette:
     * Blue: fill="#93c5fd" / "#bfdbfe", stroke="#2563eb"
     * Green: fill="#86efac" / "#bbf7d0", stroke="#16a34a"
     * Coral/Red: fill="#fca5a5" / "#fecaca", stroke="#dc2626"
     * Yellow/Amber: fill="#fde68a" / "#fef08a", stroke="#d97706"
     * Purple/Violet: fill="#c4b5fd" / "#ddd6fe", stroke="#7c3aed"
3. VALID STANDALONE SVG:
   - Must start with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600"> and end with </svg>.
   - Include at least 12 distinct geometric primitives (<path>, <circle>, <ellipse>, <rect>, <polygon>, <line>) so the illustration is detailed and unmistakable.
   - No external images, no <script>, no <foreignObject>, no external CSS/fonts.
4. PIXEL-ACCURATE ANCHORS:
   - Every anchor's (rx, ry) MUST point directly onto the drawn structure inside the 800x600 viewBox!`;

function sanitizeSvg(rawSvg: string): string {
  let svg = rawSvg.trim();
  const startIdx = svg.indexOf('<svg');
  const endIdx = svg.lastIndexOf('</svg>');
  if (startIdx >= 0 && endIdx > startIdx) {
    svg = svg.slice(startIdx, endIdx + '</svg>'.length);
  }

  // Strip any script tags or event handlers defensively
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '');

  if (!svg.includes('xmlns=')) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!svg.includes('viewBox=')) {
    svg = svg.replace('<svg', '<svg viewBox="0 0 640 640"');
  }
  return svg;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return (min + max) / 2;
  return Math.max(min, Math.min(max, value));
}

function normalizeAnchors(rawAnchors: unknown): IllustrationAnchor[] {
  if (!Array.isArray(rawAnchors)) return [];
  const anchors: IllustrationAnchor[] = [];
  for (const item of rawAnchors) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const partKey = typeof record.partKey === 'string' ? record.partKey.trim() : '';
    const label = typeof record.label === 'string' ? record.label.trim() : partKey;
    const rx = clamp(Number(record.rx), 0.06, 0.94);
    const ry = clamp(Number(record.ry), 0.06, 0.94);
    const suggestedSide = record.suggestedSide === 'left' ? 'left' : 'right';
    if (partKey) {
      anchors.push({ partKey, label, rx, ry, suggestedSide });
    }
  }
  return anchors;
}

export async function generateEducationalIllustration(
  apiKey: string,
  input: GenerateIllustrationInput
): Promise<GeneratedIllustration> {
  const width = Math.max(320, Math.min(900, input.width ?? 520));
  const height = Math.max(320, Math.min(900, input.height ?? 520));
  const partsList =
    input.partsToHighlight && input.partsToHighlight.length > 0
      ? input.partsToHighlight.map((p, i) => `${i + 1}. ${p}`).join('\n')
      : 'Identifikasi 4 sampai 6 bagian utama yang paling penting untuk dijelaskan.';

  const userPrompt = `Buat ilustrasi diagram edukatif berkualitas buku teks untuk topik: "${input.topic}"

Deskripsi visual yang diminta:
${input.visualDescription}

Bagian-bagian penting yang WAJIB digambar dengan jelas dan diberikan koordinat anchor (rx, ry):
${partsList}

Ingat:
- Pastikan koordinat rx (x/800) dan ry (y/600) benar-benar jatuh tepat di atas elemen yang digambar pada viewBox 800x600.`;

  const candidates = buildModelCandidates(GEMINI_SVG_MODELS, process.env.GEMINI_ILLUSTRATION_MODEL);

  const { value, modelUsed } = await runWithGeminiPool(
    candidates,
    'Illustration',
    async (client, model) => {
      const thinkingConfig = getThinkingConfigForModel(model, 'low');
      const response = await client.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction: SVG_ART_DIRECTOR_PROMPT,
          responseMimeType: 'application/json',
          responseSchema: ILLUSTRATION_RESPONSE_SCHEMA,
          ...(thinkingConfig ? { thinkingConfig } : {}),
          temperature: 0.35,
          abortSignal: AbortSignal.timeout(22000),
        },
      });

      const rawText = response.text?.trim();
      if (!rawText) {
        throw new Error(`Model ${model} mengembalikan respons kosong.`);
      }

      const parsed = JSON.parse(rawText) as { svg?: unknown; anchors?: unknown };
      if (typeof parsed.svg !== 'string' || !parsed.svg.includes('<svg')) {
        throw new Error(`Model ${model} tidak menghasilkan markup SVG yang valid.`);
      }

      const svg = sanitizeSvg(parsed.svg);
      if (svg.length < 250) {
        throw new Error(`Model ${model} menghasilkan SVG terlalu pendek (${svg.length} chars).`);
      }
      const anchors = normalizeAnchors(parsed.anchors);
      const base64Svg = Buffer.from(svg, 'utf8').toString('base64');
      const dataUrl = `data:image/svg+xml;base64,${base64Svg}`;

      return { svg, dataUrl, anchors };
    },
    { fallbackApiKey: apiKey }
  );

  return {
    svg: value.svg,
    dataUrl: value.dataUrl,
    width,
    height,
    anchors: value.anchors,
    modelUsed,
  };
}
