export type SchemaDiagramType = 'flowchart' | 'mindmap' | 'sequence' | 'timeline';

const VALID_MERMAID_HEADER_RE =
  /^(flowchart|graph|mindmap|sequenceDiagram|timeline|stateDiagram(?:-v2)?|classDiagram|erDiagram)\b/i;

/**
 * Normalizes and sanitizes AI-generated Mermaid code so common LLM punctuation
 * pitfalls (markdown fences, literal \n, unquoted parentheses inside node labels)
 * never break Mermaid SVG rendering on the client.
 */
export function sanitizeMermaidCode(
  rawCode: string,
  schemaType: SchemaDiagramType = 'flowchart'
): string {
  let code = String(rawCode ?? '').trim();
  if (!code) return '';

  // Strip accidental markdown code fences
  code = code.replace(/^```(?:mermaid)?\s*/i, '').replace(/\s*```$/i, '').trim();

  // Convert literal escaped newlines (\n) from JSON strings into real newlines
  code = code.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n');

  // Remove empty leading lines
  const lines = code
    .split('\n')
    .map((line) => line.replace(/\t/g, '  ').trimEnd())
    .filter((line, idx, arr) => !(idx === 0 && line.trim() === '') && !(idx === arr.length - 1 && line.trim() === ''));

  if (lines.length === 0) return '';

  const firstLine = lines[0]!.trim();
  if (!VALID_MERMAID_HEADER_RE.test(firstLine)) {
    const header =
      schemaType === 'mindmap'
        ? 'mindmap'
        : schemaType === 'sequence'
          ? 'sequenceDiagram'
          : schemaType === 'timeline'
            ? 'timeline'
            : 'flowchart TD';
    lines.unshift(header);
  }

  const isFlowchart = /^(flowchart|graph)\b/i.test(lines[0]!.trim());

  const sanitizedLines = lines.map((line, idx) => {
    if (idx === 0) return line.trim();
    if (!isFlowchart) return line;

    // In flowchart lines, quote unquoted [...] labels that contain special chars like (), :, /
    // Example: A[Bank Syariah (Mudharabah)] -> A["Bank Syariah (Mudharabah)"]
    return line.replace(/(\b[A-Za-z0-9_]+)\[([^\]"]+)\]/g, (_m, id: string, inner: string) => {
      const cleaned = inner.replace(/"/g, "'").trim();
      if (/[():/\\,&]/.test(cleaned)) {
        return `${id}["${cleaned}"]`;
      }
      return `${id}[${cleaned}]`;
    });
  });

  return sanitizedLines.join('\n').slice(0, 4500);
}

export function normalizeSchemaType(raw: unknown, code = ''): SchemaDiagramType {
  if (raw === 'flowchart' || raw === 'mindmap' || raw === 'sequence' || raw === 'timeline') {
    return raw;
  }
  const first = code.trim().toLowerCase();
  if (first.startsWith('mindmap')) return 'mindmap';
  if (first.startsWith('sequencediagram')) return 'sequence';
  if (first.startsWith('timeline')) return 'timeline';
  return 'flowchart';
}
