import type { TableCanvasItem } from '../types/lesson';

interface BoardTableProps {
  item: TableCanvasItem;
}

export function BoardTable({ item }: BoardTableProps) {
  return (
    <div
      data-board-item-id={item.id}
      className="solvely-board-table-card"
      style={{
        left: `${item.x}px`,
        top: `${item.y}px`,
      }}
    >
      {item.title && <div className="solvely-board-table-title">{item.title}</div>}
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
            {item.rows.map((row, rIdx) => (
              <tr key={rIdx}>
                {row.map((cell, cIdx) => (
                  <td key={cIdx}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
