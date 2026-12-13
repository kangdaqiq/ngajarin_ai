import { Sparkles, AlertCircle } from 'lucide-react';
import type { DiagramCanvasItem } from '../types/lesson';

interface DiagramCardProps {
  item: DiagramCanvasItem;
}

export function DiagramCard({ item }: DiagramCardProps) {
  return (
    <figure
      data-board-item-id={item.id}
      className="solvely-diagram-card"
      style={{
        left: `${item.x}px`,
        top: `${item.y}px`,
        width: `${item.width}px`,
      }}
    >
      <div className="solvely-diagram-frame" style={{ height: `${item.height}px` }}>
        {item.status === 'loading' && (
          <div className="solvely-diagram-shimmer">
            <div className="solvely-shimmer-badge">
              <Sparkles size={16} className="solvely-spin-soft" />
              <span>Menyiapkan diagram buku teks…</span>
            </div>
          </div>
        )}

        {item.status === 'ready' && item.imageUrl && (
          <img
            src={item.imageUrl}
            alt={item.caption || item.prompt}
            className="solvely-diagram-img"
            draggable={false}
          />
        )}

        {item.status === 'error' && (
          <div className="solvely-diagram-error">
            <AlertCircle size={20} />
            <span>{item.errorMessage || 'Gagal memuat ilustrasi diagram.'}</span>
          </div>
        )}
      </div>

      {(item.caption || item.sourceLabel) && (
        <figcaption className="solvely-diagram-caption">
          {item.caption && <div>{item.caption}</div>}
          {item.sourceLabel && (
            <div className="solvely-diagram-source">{item.sourceLabel}</div>
          )}
        </figcaption>
      )}
    </figure>
  );
}
