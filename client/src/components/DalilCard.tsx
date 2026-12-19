import { BookMarked, Scale, ScrollText, Sparkles } from 'lucide-react';
import type { DalilCanvasItem } from '../types/lesson';
import { splitTextByHighlightPhrase } from '../utils/boardHighlightMatcher';

interface DalilCardProps {
  item: DalilCanvasItem;
  activeHighlight?: { label?: string; matchText?: string } | null;
}

const CATEGORY_META: Record<
  DalilCanvasItem['category'],
  { label: string; toneClass: string }
> = {
  hadith: { label: 'Hadits Nabawi', toneClass: 'is-hadith' },
  ulama: { label: 'Qaul Ulama', toneClass: 'is-ulama' },
  kaidah: { label: 'Kaidah Fikih', toneClass: 'is-kaidah' },
};

function renderHighlightedText(text: string, matchText?: string) {
  const parts = splitTextByHighlightPhrase(text, matchText);
  if (parts.length <= 1 && !parts[0]?.highlighted) {
    return text;
  }
  return parts.map((p, idx) =>
    p.highlighted ? (
      <mark key={idx} className="solvely-inline-mark">
        {p.text}
      </mark>
    ) : (
      <span key={idx}>{p.text}</span>
    )
  );
}

export function DalilCard({ item, activeHighlight }: DalilCardProps) {
  const meta = CATEGORY_META[item.category] ?? CATEGORY_META.hadith;
  const isFocused = Boolean(activeHighlight);

  return (
    <section
      data-board-item-id={item.id}
      className={`solvely-dalil-card ${meta.toneClass} ${isFocused ? 'is-dalil-focused' : ''}`}
      style={{
        position: 'absolute',
        left: `${item.x}px`,
        top: `${item.y}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="solvely-dalil-header">
        <div className="solvely-dalil-head-left">
          <span className="solvely-dalil-badge">
            {item.category === 'kaidah' ? (
              <Scale size={13} />
            ) : item.category === 'ulama' ? (
              <BookMarked size={13} />
            ) : (
              <ScrollText size={13} />
            )}
            <span>{meta.label}</span>
          </span>
          <h4 className="solvely-dalil-title">{item.title}</h4>
        </div>
        <span className="solvely-dalil-source">{item.source}</span>
      </header>

      {isFocused && activeHighlight?.label && (
        <div className="solvely-dalil-focus-bar">
          <Sparkles size={12} />
          <span>{activeHighlight.label}</span>
        </div>
      )}

      <div className="solvely-dalil-body">
        {item.arabic && (
          <p className="solvely-dalil-arabic" dir="rtl" lang="ar" translate="no">
            {renderHighlightedText(item.arabic, activeHighlight?.matchText)}
          </p>
        )}
        {item.latin && <p className="solvely-dalil-latin">{item.latin}</p>}
        <p className="solvely-dalil-translation">
          “{renderHighlightedText(item.translation, activeHighlight?.matchText)}”
        </p>
      </div>

      {item.note && (
        <footer className="solvely-dalil-note">
          <strong>Kandungan Inti:</strong> {item.note}
        </footer>
      )}
    </section>
  );
}
