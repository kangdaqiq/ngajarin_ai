import { PieChart, Sparkles } from 'lucide-react';
import type { ChartCanvasItem } from '../types/lesson';

interface ChartCardProps {
  item: ChartCanvasItem;
  activeHighlight?: { label?: string; matchText?: string } | null;
}

const CHART_PALETTE = [
  '#059669', // emerald
  '#4f46e5', // indigo
  '#d97706', // amber
  '#0891b2', // cyan
  '#e11d48', // rose
  '#7c3aed', // violet
  '#2563eb', // blue
  '#ea580c', // orange
];

function isEntryHighlighted(
  label: string,
  note: string | undefined,
  activeHighlight?: { label?: string; matchText?: string } | null
): boolean {
  const query = (activeHighlight?.matchText || activeHighlight?.label || '').trim().toLowerCase();
  if (!query || query.length < 2) return false;
  const hay = `${label} ${note || ''}`.toLowerCase();
  if (hay.includes(query)) return true;
  const tokens = query.split(/\s+/).filter((t) => t.length >= 3);
  return tokens.length > 0 && tokens.some((tok) => hay.includes(tok));
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? n.toLocaleString('id-ID') : n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

export function ChartCard({ item, activeHighlight }: ChartCardProps) {
  const safeItems = item.items.filter((e) => Number.isFinite(e.value) && e.value > 0);
  const total = safeItems.reduce((acc, e) => acc + e.value, 0) || 1;
  const maxVal = Math.max(...safeItems.map((e) => e.value), 1);
  const isFocused = Boolean(activeHighlight);

  // Donut geometry
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  let accumulatedFraction = 0;

  return (
    <section
      data-board-item-id={item.id}
      className={`solvely-chart-card ${isFocused ? 'is-chart-focused' : ''}`}
      style={{
        position: 'absolute',
        left: `${item.x}px`,
        top: `${item.y}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="solvely-chart-header">
        <div className="solvely-chart-title-wrap">
          <span className="solvely-chart-badge">
            <PieChart size={13} />
            <span>{item.chartType === 'bar' ? 'Diagram Batang' : 'Diagram Proporsi'}</span>
          </span>
          <h4 className="solvely-chart-title">{item.title}</h4>
        </div>
        {isFocused && activeHighlight?.label && (
          <span className="solvely-inline-hl-badge">
            <Sparkles size={11} />
            <span>{activeHighlight.label}</span>
          </span>
        )}
      </header>

      <div className="solvely-chart-body">
        {item.chartType === 'donut' ? (
          <div className="solvely-donut-layout">
            <svg viewBox="0 0 160 160" className="solvely-donut-svg" role="img" aria-label={item.title}>
              <circle
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth="22"
              />
              {safeItems.map((entry, idx) => {
                const frac = entry.value / total;
                const dashLen = frac * circumference;
                const dashOffset = -accumulatedFraction * circumference;
                accumulatedFraction += frac;
                const color = entry.color || CHART_PALETTE[idx % CHART_PALETTE.length]!;
                const hit = isEntryHighlighted(entry.label, entry.note, activeHighlight);
                return (
                  <circle
                    key={idx}
                    cx="80"
                    cy="80"
                    r={radius}
                    fill="none"
                    stroke={color}
                    strokeWidth={hit ? '27' : '22'}
                    strokeDasharray={`${dashLen} ${circumference}`}
                    strokeDashoffset={dashOffset}
                    transform="rotate(-90 80 80)"
                    className={`solvely-donut-slice ${hit ? 'is-slice-highlighted' : ''}`}
                  >
                    <title>
                      {entry.label}: {formatNumber(entry.value)} {item.unit || ''} (
                      {Math.round(frac * 100)}%)
                    </title>
                  </circle>
                );
              })}
              <text x="80" y="76" textAnchor="middle" className="solvely-donut-total-val">
                {formatNumber(total)}
              </text>
              <text x="80" y="94" textAnchor="middle" className="solvely-donut-total-unit">
                {item.unit || 'Total'}
              </text>
            </svg>

            <div className="solvely-chart-legend">
              {safeItems.map((entry, idx) => {
                const pct = Math.round((entry.value / total) * 1000) / 10;
                const color = entry.color || CHART_PALETTE[idx % CHART_PALETTE.length]!;
                const hit = isEntryHighlighted(entry.label, entry.note, activeHighlight);
                return (
                  <div
                    key={idx}
                    className={`solvely-chart-legend-row ${hit ? 'is-entry-highlighted' : ''}`}
                  >
                    <span className="solvely-chart-swatch" style={{ backgroundColor: color }} />
                    <div className="solvely-chart-legend-text">
                      <div className="solvely-chart-legend-top">
                        <span className="solvely-chart-legend-label">{entry.label}</span>
                        <span className="solvely-chart-legend-val">
                          {formatNumber(entry.value)}
                          {item.unit ? ` ${item.unit}` : ''} ({pct}%)
                        </span>
                      </div>
                      {entry.note && <span className="solvely-chart-legend-note">{entry.note}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="solvely-bar-list">
            {safeItems.map((entry, idx) => {
              const widthPct = Math.max(6, Math.round((entry.value / maxVal) * 100));
              const sharePct = Math.round((entry.value / total) * 1000) / 10;
              const color = entry.color || CHART_PALETTE[idx % CHART_PALETTE.length]!;
              const hit = isEntryHighlighted(entry.label, entry.note, activeHighlight);
              return (
                <div
                  key={idx}
                  className={`solvely-bar-row ${hit ? 'is-entry-highlighted' : ''}`}
                >
                  <div className="solvely-bar-row-top">
                    <span className="solvely-bar-label">{entry.label}</span>
                    <span className="solvely-bar-val">
                      {formatNumber(entry.value)}
                      {item.unit ? ` ${item.unit}` : ''} ({sharePct}%)
                    </span>
                  </div>
                  <div className="solvely-bar-track">
                    <div
                      className="solvely-bar-fill"
                      style={{ width: `${widthPct}%`, backgroundColor: color }}
                    />
                  </div>
                  {entry.note && <span className="solvely-bar-note">{entry.note}</span>}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {item.caption && <footer className="solvely-chart-caption">{item.caption}</footer>}
    </section>
  );
}
