import type { HandwritingCanvasItem } from '../types/lesson';

interface HandwritingTextProps {
  item: HandwritingCanvasItem;
  isPaused: boolean;
  highlightedLines?: Set<number>;
}

function normalizeNewlines(raw: string): string {
  return raw.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n');
}

export function HandwritingText({ item, highlightedLines }: HandwritingTextProps) {
  const fullText = normalizeNewlines(item.text);
  const lines = fullText.split('\n');
  const isSingleLine = lines.length <= 1;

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
      {isSingleLine ? (
        <span
          data-hw-line-index={0}
          className={`solvely-handwriting-content ${item.underline ? 'is-underlined' : ''} ${
            highlightedLines?.has(0) ? 'is-line-highlighted' : ''
          }`}
        >
          {fullText}
        </span>
      ) : (
        <div className="solvely-handwriting-lines">
          {lines.map((line, idx) => (
            <div
              key={idx}
              data-hw-line-index={idx}
              className={`solvely-hw-line ${idx === 0 && item.underline ? 'is-underlined' : ''} ${
                highlightedLines?.has(idx) ? 'is-line-highlighted' : ''
              }`}
            >
              {line || '\u00A0'}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
