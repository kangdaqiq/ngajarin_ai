import type { TableCanvasItem } from '../types/lesson';
import { splitTextByHighlightPhrase } from '../utils/boardHighlightMatcher';

interface BoardTableProps {
  item: TableCanvasItem;
  highlightedRows?: Set<number>;
  highlightMatchText?: string;
  highlightLabel?: string;
}

function renderCellText(cell: string, matchText?: string, isRowHighlighted?: boolean) {
  if (!isRowHighlighted || !matchText) return cell;
  const parts = splitTextByHighlightPhrase(cell, matchText);
  if (parts.length <= 1 && !parts[0]?.highlighted) {
    return cell;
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

export function BoardTable({
  item,
  highlightedRows,
  highlightMatchText,
  highlightLabel,
}: BoardTableProps) {
  const hasHighlightedRow = Boolean(highlightedRows && highlightedRows.size > 0);

  return (
    <div
      data-board-item-id={item.id}
      className={`solvely-board-table-card ${hasHighlightedRow ? 'is-table-focused' : ''}`}
      style={{
        left: `${item.x}px`,
        top: `${item.y}px`,
      }}
    >
      <div className="solvely-board-table-header-row">
        {item.title && <div className="solvely-board-table-title">{item.title}</div>}
        {hasHighlightedRow && highlightLabel && (
          <span className="solvely-inline-hl-badge">{highlightLabel}</span>
        )}
      </div>
      <div className="solvely-board-table-wrap">
        <table className="solvely-board-table">
          <thead>
            <tr>
              {item.headers.map((header, idx) => (
                <th key={idx}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {item.rows.map((row, rIdx) => {
              const isRowHighlighted = Boolean(highlightedRows?.has(rIdx));
              return (
                <tr
                  key={rIdx}
                  data-table-row-index={rIdx}
                  className={isRowHighlighted ? 'is-row-highlighted' : undefined}
                >
                  {row.map((cell, cIdx) => (
                    <td key={cIdx}>
                      {renderCellText(cell, highlightMatchText, isRowHighlighted)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
