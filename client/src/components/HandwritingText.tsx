import type { HandwritingCanvasItem } from '../types/lesson';

interface HandwritingTextProps {
  item: HandwritingCanvasItem;
  isPaused: boolean;
}

function normalizeNewlines(raw: string): string {
  return raw.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n');
}

export function HandwritingText({ item }: HandwritingTextProps) {
  const fullText = normalizeNewlines(item.text);

  return (
    <div
      data-board-item-id={item.id}
      className="solvely-handwriting is-instant-appear"
      style={{
        left: `${item.x}px`,
        top: `${item.y}px`,
        fontSize: `${item.fontSize}px`,
        color: item.color,
        fontWeight: item.isBold ? 700 : 400,
      }}
    >
      <span className={`solvely-handwriting-content ${item.underline ? 'is-underlined' : ''}`}>
        {fullText}
      </span>
    </div>
  );
}
