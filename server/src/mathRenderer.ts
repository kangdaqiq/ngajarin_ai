import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';

export interface RenderMathInput {
  latex: string;
  title?: string;
  caption?: string;
  accentColor?: string;
}

export interface RenderedMathSvg {
  svg: string;
  dataUrl: string;
  width: number;
  height: number;
}

const ACCENT_PALETTE: Record<string, { border: string; bg: string; title: string }> = {
  blue: { border: '#3b82f6', bg: '#eff6ff', title: '#1d4ed8' },
  green: { border: '#10b981', bg: '#ecfdf5', title: '#047857' },
  violet: { border: '#8b5cf6', bg: '#f5f3ff', title: '#6d28d9' },
  orange: { border: '#f59e0b', bg: '#fffbeb', title: '#b45309' },
  red: { border: '#ef4444', bg: '#fef2f2', title: '#b91c1c' },
  black: { border: '#334155', bg: '#f8fafc', title: '#0f172a' },
};

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

const texInput = new TeX({ packages: AllPackages });
const svgOutput = new SVG({ fontCache: 'none' });
const mathDocument = mathjax.document('', {
  InputJax: texInput,
  OutputJax: svgOutput,
});

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeLatex(raw: string): string {
  // Normalize outer $$...$$ or $...$ wrappers if present, and fix literal \n inside JSON strings
  let cleaned = raw.trim();
  if (cleaned.startsWith('$$') && cleaned.endsWith('$$') && cleaned.length > 4) {
    cleaned = cleaned.slice(2, -2).trim();
  } else if (cleaned.startsWith('$') && cleaned.endsWith('$') && cleaned.length > 2) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/\\n/g, '\n');
  return cleaned;
}

function parseExDimension(attr: string | null, fallbackEx: number): number {
  if (!attr) return fallbackEx;
  const match = attr.match(/([\d.]+)/);
  if (!match?.[1]) return fallbackEx;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : fallbackEx;
}

export function renderLatexToSvgCard(input: RenderMathInput): RenderedMathSvg {
  const latex = unescapeLatex(input.latex);
  const title = input.title?.replace(/\\n/g, ' ').trim() || '';
  const caption = input.caption?.replace(/\\n/g, ' ').trim() || '';
  const theme = ACCENT_PALETTE[input.accentColor ?? 'blue'] ?? ACCENT_PALETTE.blue!;

  const node = mathDocument.convert(latex, { display: true });
  const containerHtml = adaptor.outerHTML(node);

  // Extract inner <svg ...>...</svg> produced by MathJax
  const svgStart = containerHtml.indexOf('<svg');
  const svgEnd = containerHtml.lastIndexOf('</svg>');
  if (svgStart < 0 || svgEnd <= svgStart) {
    throw new Error('MathJax gagal merender ekspresi LaTeX menjadi SVG.');
  }

  const rawMathSvg = containerHtml.slice(svgStart, svgEnd + '</svg>'.length);
  const widthMatch = rawMathSvg.match(/\bwidth="([^"]+)"/);
  const heightMatch = rawMathSvg.match(/\bheight="([^"]+)"/);
  const viewBoxMatch = rawMathSvg.match(/\bviewBox="([^"]+)"/);

  // Convert MathJax 'ex' dimensions into crisp whiteboard pixel dimensions (~13.5px per ex)
  const pxPerEx = 13.5;
  const mathWidthEx = parseExDimension(widthMatch?.[1] ?? null, 16);
  const mathHeightEx = parseExDimension(heightMatch?.[1] ?? null, 4);

  const mathPxW = Math.max(120, Math.round(mathWidthEx * pxPerEx));
  const mathPxH = Math.max(44, Math.round(mathHeightEx * pxPerEx));

  const padX = 32;
  const padTop = title ? 56 : 26;
  const padBottom = caption ? 46 : 26;

  const titleMinW = title ? title.length * 10 + padX * 2 : 0;
  const captionMinW = caption ? caption.length * 7.8 + padX * 2 : 0;
  const cardW = Math.round(
    Math.min(920, Math.max(300, mathPxW + padX * 2, titleMinW, captionMinW))
  );
  const clampedMathW = Math.min(mathPxW, cardW - padX * 2);
  const scaleRatio = clampedMathW / mathPxW;
  const clampedMathH = Math.max(36, Math.round(mathPxH * scaleRatio));
  const cardH = padTop + clampedMathH + padBottom;

  const mathX = Math.round((cardW - clampedMathW) / 2);
  const mathY = padTop;

  // Rewrite inner MathJax <svg> attributes so it embeds cleanly with explicit px width/height & position
  const innerSvgContentStart = rawMathSvg.indexOf('>') + 1;
  const innerSvgBody = rawMathSvg.slice(innerSvgContentStart, -'</svg>'.length);
  const viewBoxAttr = viewBoxMatch?.[1] ? `viewBox="${viewBoxMatch[1]}"` : '';

  const cardSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cardW}" height="${cardH}" viewBox="0 0 ${cardW} ${cardH}">
  <rect x="2" y="2" width="${cardW - 4}" height="${cardH - 4}" rx="16" fill="#ffffff" stroke="${theme.border}" stroke-width="2.5" />
  ${
    title
      ? `<rect x="2" y="2" width="${cardW - 4}" height="38" rx="14" fill="${theme.bg}" />
  <rect x="2" y="24" width="${cardW - 4}" height="16" fill="${theme.bg}" />
  <line x1="2" y1="40" x2="${cardW - 2}" y2="40" stroke="${theme.border}" stroke-opacity="0.25" stroke-width="1.5" />
  <text x="20" y="26" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" font-size="15" font-weight="700" fill="${theme.title}">${escapeXml(title)}</text>`
      : ''
  }
  <svg x="${mathX}" y="${mathY}" width="${clampedMathW}" height="${clampedMathH}" ${viewBoxAttr} style="color:#0f172a">
    ${innerSvgBody}
  </svg>
  ${
    caption
      ? `<text x="${Math.round(cardW / 2)}" y="${cardH - 16}" text-anchor="middle" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" font-size="13" fill="#475569">${escapeXml(caption)}</text>`
      : ''
  }
</svg>`;

  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(cardSvg, 'utf8').toString('base64')}`;

  return {
    svg: cardSvg,
    dataUrl,
    width: cardW,
    height: cardH,
  };
}
