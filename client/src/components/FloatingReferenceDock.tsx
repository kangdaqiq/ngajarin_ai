import { useEffect, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Image as ImageIcon,
  Square,
  Volume2,
} from 'lucide-react';
import type { DiagramCanvasItem, QuranAyahCanvasItem } from '../types/lesson';
import { segmentArabicByTajwid } from '../utils/quranTajwidMarkup';

interface FloatingReferenceDockProps {
  quranCard: QuranAyahCanvasItem | null;
  diagramCard: DiagramCanvasItem | null;
  activeContextText: string;
  isWaitingSocratic: boolean;
  isCurrentStepReferenceCard: boolean;
  hasLmsBanner?: boolean;
  activeQuranRecitingKey: string | null;
  onPlayQuranAyah: (cardId: string, ayahNumber: number) => void;
  onStopQuranAudio: () => void;
}

function detectMentionedAyahIndex(
  contextText: string,
  ayahs: QuranAyahCanvasItem['ayahs']
): number | null {
  if (!contextText || ayahs.length <= 1) return null;
  const lower = contextText.toLowerCase();

  let targetNum: number | null = null;
  const explicitNum = lower.match(/ayat\s*(?:ke-?)?\s*(\d+)/);
  if (explicitNum?.[1]) {
    targetNum = Number(explicitNum[1]);
  } else if (/\bayat\s+(pertama|kesatu|satu)\b/.test(lower)) {
    targetNum = 1;
  } else if (/\bayat\s+(kedua|dua)\b/.test(lower)) {
    targetNum = 2;
  } else if (/\bayat\s+(ketiga|tiga)\b/.test(lower)) {
    targetNum = 3;
  } else if (/\bayat\s+(keempat|empat)\b/.test(lower)) {
    targetNum = 4;
  } else if (/\bayat\s+(kelima|lima)\b/.test(lower)) {
    targetNum = 5;
  }

  if (targetNum === null) return null;
  const idx = ayahs.findIndex((a) => a.number === targetNum);
  return idx >= 0 ? idx : null;
}

export function FloatingReferenceDock({
  quranCard,
  diagramCard,
  activeContextText,
  isWaitingSocratic,
  isCurrentStepReferenceCard,
  hasLmsBanner = false,
  activeQuranRecitingKey,
  onPlayQuranAyah,
  onStopQuranAudio,
}: FloatingReferenceDockProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [ayahIndex, setAyahIndex] = useState(0);
  const [showTranslation, setShowTranslation] = useState(false);

  const hasReadyQuran = Boolean(quranCard && quranCard.status === 'ready' && quranCard.ayahs.length > 0);
  const hasReadyDiagram = Boolean(diagramCard && diagramCard.status === 'ready' && diagramCard.imageUrl);

  // Reset ayah index when switching to a different Quran card
  useEffect(() => {
    setAyahIndex(0);
  }, [quranCard?.id]);

  // Auto-select the ayah mentioned in the current Socratic question / follow-up!
  useEffect(() => {
    if (!hasReadyQuran || !quranCard) return;
    const detected = detectMentionedAyahIndex(activeContextText, quranCard.ayahs);
    if (detected !== null) {
      setAyahIndex(detected);
    }
  }, [activeContextText, hasReadyQuran, quranCard]);

  // Auto-expand sticky Quran reference when entering a Socratic turn so student sees the Arabic immediately
  useEffect(() => {
    if (isCurrentStepReferenceCard) {
      setIsExpanded(false);
      return;
    }
    if (isWaitingSocratic && hasReadyQuran) {
      setIsExpanded(true);
    }
  }, [hasReadyQuran, isCurrentStepReferenceCard, isWaitingSocratic]);

  // Don't float duplicate reference while the student is already focused right on the reference card itself
  if (isCurrentStepReferenceCard || (!hasReadyQuran && !hasReadyDiagram)) {
    return null;
  }

  if (hasReadyQuran && quranCard) {
    const safeIdx = Math.max(0, Math.min(quranCard.ayahs.length - 1, ayahIndex));
    const currentAyah = quranCard.ayahs[safeIdx]!;
    const reciteKey = `${quranCard.id}:${currentAyah.number}`;
    const isPlayingThis = activeQuranRecitingKey === reciteKey;

    return (
      <aside
        className={`solvely-floating-ref is-quran ${hasLmsBanner ? 'has-lms-banner' : ''}`}
        aria-label="Referensi ayat Al-Qur'an"
      >
        <div className="solvely-floating-ref-bar">
          <button
            type="button"
            className="solvely-floating-ref-toggle"
            onClick={() => setIsExpanded((v) => !v)}
            title={isExpanded ? 'Lipat referensi ayat' : 'Tampilkan referensi ayat'}
          >
            <BookOpen size={14} />
            <span className="solvely-floating-ref-title">
              QS. {quranCard.surahNameLatin || quranCard.surahNumber} • Ayat {currentAyah.number}
            </span>
            {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>

          <div className="solvely-floating-ref-actions">
            {quranCard.ayahs.length > 1 && (
              <div className="solvely-floating-ref-nav">
                <button
                  type="button"
                  className="solvely-ref-icon-btn"
                  disabled={safeIdx <= 0}
                  onClick={() => setAyahIndex((i) => Math.max(0, i - 1))}
                  title="Ayat sebelumnya"
                  aria-label="Ayat sebelumnya"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="solvely-ref-counter">
                  {safeIdx + 1}/{quranCard.ayahs.length}
                </span>
                <button
                  type="button"
                  className="solvely-ref-icon-btn"
                  disabled={safeIdx >= quranCard.ayahs.length - 1}
                  onClick={() => setAyahIndex((i) => Math.min(quranCard.ayahs.length - 1, i + 1))}
                  title="Ayat berikutnya"
                  aria-label="Ayat berikutnya"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}

            {isExpanded && (
              <button
                type="button"
                className={`solvely-ref-pill-btn ${showTranslation ? 'is-on' : ''}`}
                onClick={() => setShowTranslation((v) => !v)}
                title={showTranslation ? 'Sembunyikan arti' : 'Tampilkan arti'}
              >
                Arti
              </button>
            )}

            <button
              type="button"
              className={`solvely-ref-audio-btn ${isPlayingThis ? 'is-playing' : ''}`}
              onClick={() =>
                isPlayingThis
                  ? onStopQuranAudio()
                  : onPlayQuranAyah(quranCard.id, currentAyah.number)
              }
              title={isPlayingThis ? 'Hentikan audio ayat' : `Dengarkan ayat ${currentAyah.number}`}
            >
              {isPlayingThis ? <Square size={12} /> : <Volume2 size={13} />}
              <span>{isPlayingThis ? 'Stop' : 'Dengar'}</span>
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="solvely-floating-ref-body">
            <p className="solvely-floating-ref-arabic" dir="rtl" lang="ar" translate="no">
              {(() => {
                const ayahTajwid = (quranCard.tajwidHighlights ?? []).filter(
                  (t) =>
                    t.ayahNumber === currentAyah.number ||
                    (quranCard.ayahs.length === 1 && !t.ayahNumber)
                );
                if (ayahTajwid.length === 0) return currentAyah.arabic;
                return segmentArabicByTajwid(currentAyah.arabic, ayahTajwid).map((seg, idx) =>
                  seg.highlight ? (
                    <span
                      key={idx}
                      className={`solvely-tajwid-inline is-cat-${seg.highlight.category}`}
                      title={`${seg.highlight.ruleName}${
                        seg.highlight.explanation ? ` — ${seg.highlight.explanation}` : ''
                      }`}
                    >
                      {seg.text}
                    </span>
                  ) : (
                    <span key={idx}>{seg.text}</span>
                  )
                );
              })()}
            </p>
            {currentAyah.latin && (
              <p className="solvely-floating-ref-latin">{currentAyah.latin}</p>
            )}
            {showTranslation && currentAyah.translation && (
              <p className="solvely-floating-ref-trans">“{currentAyah.translation}”</p>
            )}
          </div>
        )}
      </aside>
    );
  }

  if (hasReadyDiagram && diagramCard) {
    return (
      <aside
        className={`solvely-floating-ref is-diagram ${hasLmsBanner ? 'has-lms-banner' : ''}`}
        aria-label="Referensi diagram"
      >
        <div className="solvely-floating-ref-bar">
          <button
            type="button"
            className="solvely-floating-ref-toggle"
            onClick={() => setIsExpanded((v) => !v)}
            title={isExpanded ? 'Lipat referensi diagram' : 'Lihat referensi diagram'}
          >
            <ImageIcon size={14} />
            <span className="solvely-floating-ref-title">
              Diagram: {diagramCard.caption || 'Ilustrasi Materi'}
            </span>
            {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>

        {isExpanded && diagramCard.imageUrl && (
          <div className="solvely-floating-ref-body is-img">
            <img
              src={diagramCard.imageUrl}
              alt={diagramCard.caption || diagramCard.prompt}
              className="solvely-floating-ref-img"
              draggable={false}
            />
          </div>
        )}
      </aside>
    );
  }

  return null;
}
