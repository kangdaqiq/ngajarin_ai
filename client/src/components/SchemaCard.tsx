import { useEffect, useMemo, useRef, useState } from 'react';
import { GitBranch, Sparkles } from 'lucide-react';
import type { SchemaCanvasItem } from '../types/lesson';

interface SchemaCardProps {
  item: SchemaCanvasItem;
  activeHighlight?: { label?: string; matchText?: string } | null;
}

let mermaidInitPromise: Promise<typeof import('mermaid').default> | null = null;
let renderSeq = 0;

function getMermaid(): Promise<typeof import('mermaid').default> {
  if (!mermaidInitPromise) {
    mermaidInitPromise = import('mermaid').then((mod) => {
      const m = mod.default;
      m.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        fontFamily: 'Inter, Plus Jakarta Sans, Segoe UI, sans-serif',
        themeVariables: {
          primaryColor: '#ecfdf5',
          primaryTextColor: '#0f172a',
          primaryBorderColor: '#10b981',
          lineColor: '#475569',
          secondaryColor: '#eef2ff',
          secondaryBorderColor: '#6366f1',
          tertiaryColor: '#fffbeb',
          tertiaryBorderColor: '#f59e0b',
          fontSize: '14px',
        },
        flowchart: {
          curve: 'basis',
          padding: 14,
          nodeSpacing: 36,
          rankSpacing: 44,
        },
      });
      return m;
    });
  }
  return mermaidInitPromise;
}

const SCHEMA_TYPE_LABEL: Record<SchemaCanvasItem['schemaType'], string> = {
  flowchart: 'Skema Alur',
  mindmap: 'Peta Konsep',
  sequence: 'Alur Interaksi',
  timeline: 'Garis Waktu',
};

function extractFallbackSteps(code: string): string[] {
  return code
    .split('\n')
    .slice(1)
    .map((line) =>
      line
        .replace(/-->/g, ' → ')
        .replace(/->/g, ' → ')
        .replace(/["[\]{}()|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((l) => l.length > 2)
    .slice(0, 12);
}

export function SchemaCard({ item, activeHighlight }: SchemaCardProps) {
  const svgWrapRef = useRef<HTMLDivElement | null>(null);
  const [svgHtml, setSvgHtml] = useState<string | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRenderFailed(false);

    const run = async () => {
      try {
        const mermaid = await getMermaid();
        renderSeq += 1;
        const safeId = `ngajarin_schema_${renderSeq}_${Date.now()}`;
        const { svg } = await mermaid.render(safeId, item.mermaidCode);
        if (!cancelled) {
          setSvgHtml(svg);
          setRenderFailed(false);
        }
      } catch {
        if (!cancelled) {
          setSvgHtml(null);
          setRenderFailed(true);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [item.mermaidCode]);

  // Apply DOM-native SVG node highlighting when tutor focuses a specific node/step in this schema
  useEffect(() => {
    const wrap = svgWrapRef.current;
    if (!wrap) return;

    wrap.querySelectorAll('.is-schema-node-highlighted').forEach((el) => {
      el.classList.remove('is-schema-node-highlighted');
    });

    const query = (activeHighlight?.matchText || activeHighlight?.label || '').trim().toLowerCase();
    if (!query || query.length < 2) return;

    const candidates = wrap.querySelectorAll<SVGGElement>(
      'g.node, g.cluster, g.actor, g.mindmap-node, g.section, g.timeline-node'
    );
    const tokens = query.split(/\s+/).filter((t) => t.length >= 3);

    candidates.forEach((node) => {
      const text = (node.textContent || '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (!text) return;
      const directHit = text.includes(query);
      const tokenHit =
        tokens.length > 0 && tokens.every((tok) => text.includes(tok));
      if (directHit || tokenHit) {
        node.classList.add('is-schema-node-highlighted');
      }
    });
  }, [svgHtml, activeHighlight]);

  const fallbackSteps = useMemo(
    () => (renderFailed ? extractFallbackSteps(item.mermaidCode) : []),
    [renderFailed, item.mermaidCode]
  );

  const isFocused = Boolean(activeHighlight);

  return (
    <section
      data-board-item-id={item.id}
      className={`solvely-schema-card ${isFocused ? 'is-schema-focused' : ''}`}
      style={{
        position: 'absolute',
        left: `${item.x}px`,
        top: `${item.y}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="solvely-schema-header">
        <div className="solvely-schema-title-wrap">
          <span className="solvely-schema-badge">
            <GitBranch size={13} />
            <span>{SCHEMA_TYPE_LABEL[item.schemaType] ?? 'Skema'}</span>
          </span>
          <h4 className="solvely-schema-title">{item.title}</h4>
        </div>
        {isFocused && activeHighlight?.label && (
          <span className="solvely-inline-hl-badge">
            <Sparkles size={11} />
            <span>{activeHighlight.label}</span>
          </span>
        )}
      </header>

      <div className="solvely-schema-body">
        {svgHtml ? (
          <div
            ref={svgWrapRef}
            className="solvely-schema-svg-wrap"
            // Mermaid rendered with securityLevel: 'strict'
            dangerouslySetInnerHTML={{ __html: svgHtml }}
          />
        ) : renderFailed ? (
          <ol className="solvely-schema-fallback-list">
            {fallbackSteps.map((stepText, idx) => (
              <li key={idx} className="solvely-schema-fallback-item">
                {stepText}
              </li>
            ))}
          </ol>
        ) : (
          <div className="solvely-schema-loading">Menggambar skema…</div>
        )}
      </div>

      {item.caption && <footer className="solvely-schema-caption">{item.caption}</footer>}
    </section>
  );
}
