import { AlertCircle, Sigma } from 'lucide-react';
import type { MathCardCanvasItem } from '../types/lesson';

interface MathCardProps {
  item: MathCardCanvasItem;
}

export function MathCard({ item }: MathCardProps) {
  return (
    <div
      data-board-item-id={item.id}
      className="solvely-math-card"
      style={{
        left: `${item.x}px`,
        top: `${item.y}px`,
        width: `${item.width}px`,
      }}
    >
      {item.status === 'loading' && (
        <div className="solvely-math-shimmer">
          <Sigma size={16} />
          <span>Merender rumus matematika…</span>
        </div>
      )}

      {item.status === 'ready' && item.imageUrl && (
        <img
          src={item.imageUrl}
          alt={item.title || item.latex}
          className="solvely-math-img"
          style={{ width: `${item.width}px`, height: `${item.height}px` }}
          draggable={false}
        />
      )}

      {item.status === 'error' && (
        <div className="solvely-diagram-error">
          <AlertCircle size={18} />
          <span>{item.errorMessage || item.latex}</span>
        </div>
      )}
    </div>
  );
}
