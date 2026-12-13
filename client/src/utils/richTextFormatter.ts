import type { TLRichText } from 'tldraw';
import type { BoardSize } from '../tools/boardTools';

interface ProseMark {
  type: 'bold' | 'italic' | 'code' | 'strike' | 'highlight';
}

interface ProseTextNode {
  type: 'text';
  text: string;
  marks?: ProseMark[];
}

interface ProseParagraphNode {
  type: 'paragraph';
  content?: ProseTextNode[];
}

interface ProseHeadingNode {
  type: 'heading';
  attrs: { level: 1 | 2 | 3 };
  content?: ProseTextNode[];
}

interface ProseListItemNode {
  type: 'listItem';
  content: ProseParagraphNode[];
}

interface ProseBulletListNode {
  type: 'bulletList';
  content: ProseListItemNode[];
}

interface ProseOrderedListNode {
  type: 'orderedList';
  content: ProseListItemNode[];
}

type ProseBlockNode =
  | ProseParagraphNode
  | ProseHeadingNode
  | ProseBulletListNode
  | ProseOrderedListNode;

/**
 * Unescapes literal \n, \r\n, and \t that LLM JSON tool calls frequently emit
 * as double-escaped characters (e.g. "Definisi:\\nBaris 1").
 */
export function normalizeBoardText(raw: string): string {
  return raw
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '  ')
    .replace(/\r\n/g, '\n');
}

/**
 * Parses inline markdown formatting (**bold**, *italic*, `code`, ==highlight==, ~~strike~~)
 * into valid Tldraw TipTap/ProseMirror text nodes.
 */
function parseInlineMarks(line: string): ProseTextNode[] {
  const nodes: ProseTextNode[] = [];
  const pattern =
    /(\*\*[^*\n]+?\*\*|==[^=\n]+?==|~~[^~\n]+?~~|`[^`\n]+?`|\*[^*\n]+?\*)/g;

  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > cursor) {
      const plain = line.slice(cursor, match.index);
      if (plain.length > 0) {
        nodes.push({ type: 'text', text: plain });
      }
    }

    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const inner = token.slice(2, -2);
      if (inner.length > 0) {
        nodes.push({ type: 'text', text: inner, marks: [{ type: 'bold' }] });
      }
    } else if (token.startsWith('==') && token.endsWith('==')) {
      const inner = token.slice(2, -2);
      if (inner.length > 0) {
        nodes.push({ type: 'text', text: inner, marks: [{ type: 'highlight' }] });
      }
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      const inner = token.slice(2, -2);
      if (inner.length > 0) {
        nodes.push({ type: 'text', text: inner, marks: [{ type: 'strike' }] });
      }
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const inner = token.slice(1, -1);
      if (inner.length > 0) {
        nodes.push({ type: 'text', text: inner, marks: [{ type: 'code' }] });
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const inner = token.slice(1, -1);
      if (inner.length > 0) {
        nodes.push({ type: 'text', text: inner, marks: [{ type: 'italic' }] });
      }
    }

    cursor = match.index + token.length;
  }

  if (cursor < line.length) {
    const tail = line.slice(cursor);
    if (tail.length > 0) {
      nodes.push({ type: 'text', text: tail });
    }
  }

  return nodes;
}

function makeParagraph(text: string): ProseParagraphNode {
  const inline = parseInlineMarks(text);
  if (inline.length === 0) {
    return { type: 'paragraph' };
  }
  return { type: 'paragraph', content: inline };
}

/**
 * Converts Markdown-formatted multi-line text into Tldraw's native TLRichText
 * (TipTap / ProseMirror doc supporting headings, bulletList, orderedList, bold,
 * italic, code, highlight, strike, and real newlines).
 */
export function markdownToTldrawRichText(rawText: string): TLRichText {
  const normalized = normalizeBoardText(rawText);
  const lines = normalized.split('\n');
  const blocks: ProseBlockNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();

    // Blank line -> empty spacer paragraph
    if (!trimmed) {
      blocks.push({ type: 'paragraph' });
      i += 1;
      continue;
    }

    // Heading (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch?.[1] && headingMatch[2]) {
      const level = Math.min(3, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3;
      const content = parseInlineMarks(headingMatch[2]);
      blocks.push({
        type: 'heading',
        attrs: { level },
        ...(content.length > 0 ? { content } : {}),
      });
      i += 1;
      continue;
    }

    // Bullet list (-, *, •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: ProseListItemNode[] = [];
      while (i < lines.length) {
        const candidate = (lines[i] ?? '').trim();
        const bulletMatch = candidate.match(/^[-*•]\s+(.+)$/);
        if (!bulletMatch?.[1]) break;
        items.push({
          type: 'listItem',
          content: [makeParagraph(bulletMatch[1])],
        });
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ type: 'bulletList', content: items });
        continue;
      }
    }

    // Ordered list (1. ..., 2. ...)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: ProseListItemNode[] = [];
      while (i < lines.length) {
        const candidate = (lines[i] ?? '').trim();
        const ordMatch = candidate.match(/^\d+\.\s+(.+)$/);
        if (!ordMatch?.[1]) break;
        items.push({
          type: 'listItem',
          content: [makeParagraph(ordMatch[1])],
        });
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ type: 'orderedList', content: items });
        continue;
      }
    }

    // Regular paragraph (preserve leading spaces for indented formulas/code)
    blocks.push(makeParagraph(rawLine));
    i += 1;
  }

  if (blocks.length === 0) {
    blocks.push({ type: 'paragraph' });
  }

  return {
    type: 'doc',
    content: blocks,
  };
}

/**
 * Detects whether text contains display LaTeX syntax that should be rendered
 * via MathJax SVG instead of raw text (e.g. matrices, fractions, integrals).
 */
export function containsDisplayLatex(rawText: string): boolean {
  const text = normalizeBoardText(rawText);
  return (
    /\$\$[\s\S]+?\$\$/.test(text) ||
    /\\begin\{(bmatrix|pmatrix|vmatrix|matrix|cases|aligned|array)\}/.test(text) ||
    /\\(frac|sqrt|int|sum|prod|lim|vec|overline)\b/.test(text)
  );
}

/**
 * Splits a mixed text containing a title + LaTeX block so MathJax can render it cleanly.
 */
export function extractLatexParts(rawText: string): {
  title?: string;
  latex: string;
  caption?: string;
} {
  const text = normalizeBoardText(rawText).trim();
  const blockMatch = text.match(/\$\$([\s\S]+?)\$\$/);
  if (blockMatch?.[1]) {
    const before = text.slice(0, blockMatch.index).trim().replace(/:$/, '');
    const after = text.slice((blockMatch.index ?? 0) + blockMatch[0].length).trim();
    return {
      ...(before ? { title: before } : {}),
      latex: blockMatch[1].trim(),
      ...(after ? { caption: after } : {}),
    };
  }

  // If the whole text has LaTeX commands without $$, separate optional first label line
  const lines = text.split('\n');
  if (lines.length > 1 && lines[0] && !lines[0].includes('\\') && lines[0].length < 60) {
    return {
      title: lines[0].replace(/:$/, '').trim(),
      latex: lines.slice(1).join('\n').trim(),
    };
  }

  return { latex: text };
}

export function shouldUseMonospaceFont(rawText: string): boolean {
  const text = normalizeBoardText(rawText);
  const lines = text.split('\n');
  const bracketLines = lines.filter((l) => /\[[^\]]+\]/.test(l)).length;
  const pipeLines = lines.filter((l) => (l.match(/\|/g) ?? []).length >= 2).length;
  return bracketLines >= 2 || pipeLines >= 2;
}

export function computeSmartTextLayout(
  rawText: string,
  size: BoardSize,
  explicitMaxWidth?: number
): { autoSize: boolean; w: number } {
  if (typeof explicitMaxWidth === 'number' && Number.isFinite(explicitMaxWidth) && explicitMaxWidth >= 180) {
    return { autoSize: false, w: Math.min(900, explicitMaxWidth) };
  }

  const normalized = normalizeBoardText(rawText);
  const longestLine = normalized
    .split('\n')
    .reduce((max, line) => Math.max(max, line.length), 0);

  const wrapThreshold = size === 'xl' ? 32 : size === 'l' ? 42 : 54;
  if (longestLine > wrapThreshold) {
    const defaultWidth = size === 'xl' ? 680 : size === 'l' ? 640 : 580;
    return { autoSize: false, w: defaultWidth };
  }

  return { autoSize: true, w: 300 };
}
