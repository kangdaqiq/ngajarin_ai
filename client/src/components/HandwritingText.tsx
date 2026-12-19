import type { HandwritingCanvasItem } from '../types/lesson';
import {
  normalizeBoardNewlines,
  splitTextByHighlightPhrase,
} from '../utils/boardHighlightMatcher';

interface HandwritingTextProps {
  item: HandwritingCanvasItem;
  isPaused: boolean;
  highlightedLines?: Set<number>;
  highlightMatchText?: string;
  highlightLabel?: string;
}

function renderHighlightedLineText(line: string, matchText?: string) {
  if (!line) return '\u00A0';
  const parts = splitTextByHighlightPhrase(line, matchText);
  if (parts.length <= 1 && !parts[0]?.highlighted) {
    return line;
  }
  return parts.map((part, idx) =>
    part.highlighted ? (
      <mark key={idx} className="solvely-inline-mark">
        {part.text}
      </mark>
    ) : (
      <span key={idx}>{part.text}</span>
    )
  );
}

export function HandwritingText({
  item,
  highlightedLines,
  highlightMatchText,
  highlightLabel,
}: HandwritingTextProps) {
  const fullText = normalizeBoardNewlines(item.text);
  const lines = fullText.split('\n');
  const isSingleLine = lines.length <= 1;
  const firstHighlightedIdx =
    highlightedLines && highlightedLines.size > 0
      ? Math.min(...Array.from(highlightedLines))
      : -1;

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
          {highlightedLines?.has(0)
            ? renderHighlightedLineText(fullText, highlightMatchText)
            : fullText}
          {highlightedLines?.has(0) && highlightLabel && (
            <span className="solvely-inline-hl-badge">{highlightLabel}</span>
          )}
        </span>
      ) : (
        <div className="solvely-handwriting-lines">
          {lines.map((line, idx) => {
            const isHighlighted = Boolean(highlightedLines?.has(idx));
            return (
              <div
                key={idx}
                data-hw-line-index={idx}
                className={`solvely-hw-line ${idx === 0 && item.underline ? 'is-underlined' : ''} ${
                  isHighlighted ? 'is-line-highlighted' : ''
                }`}
              >
                <span>
                  {isHighlighted
                    ? renderHighlightedLineText(line, highlightMatchText)
                    : line || '\u00A0'}
                </span>
                {idx === firstHighlightedIdx && highlightLabel && (
                  <span className="solvely-inline-hl-badge">{highlightLabel}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
