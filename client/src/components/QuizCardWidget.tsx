import { ArrowRight, CheckCircle2, HelpCircle } from 'lucide-react';
import type { ChoiceCardCanvasItem, ChoiceOption } from '../types/lesson';

interface QuizCardWidgetProps {
  item: ChoiceCardCanvasItem;
  disabled: boolean;
  onSelectOption: (cardId: string, option: ChoiceOption) => void;
}

export function QuizCardWidget({ item, disabled, onSelectOption }: QuizCardWidgetProps) {
  const alreadyChosen = Boolean(item.selectedOptionLabel);

  return (
    <div
      data-board-item-id={item.id}
      className="solvely-quiz-card"
      style={{
        left: `${item.x}px`,
        top: `${item.y}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="solvely-quiz-header">
        <HelpCircle size={17} />
        <span>Lanjutkan Interaktif</span>
      </div>
      <p className="solvely-quiz-question">{item.question}</p>
      <div className="solvely-quiz-options">
        {item.options.map((opt, idx) => {
          const isSelected = item.selectedOptionLabel === opt.label;
          return (
            <button
              key={idx}
              type="button"
              className={`solvely-quiz-option ${isSelected ? 'is-selected' : ''}`}
              disabled={disabled || alreadyChosen}
              onClick={() => onSelectOption(item.id, opt)}
            >
              <span>{opt.label}</span>
              {isSelected ? <CheckCircle2 size={16} /> : <ArrowRight size={15} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
