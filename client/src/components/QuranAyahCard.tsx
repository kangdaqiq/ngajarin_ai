import { useState } from 'react';
import { AlertCircle, BookOpen, Play, Sparkles, Square, Volume2 } from 'lucide-react';
import type { QuranAyahCanvasItem } from '../types/lesson';
import { matchesTajwidQuery, prepareAyahTajwidDisplay } from '../utils/quranTajwidMarkup';
import { VoiceEqualizer } from './VoiceEqualizer';

export const QURAN_QARI_LIST = [
  { id: '05', label: 'Al-Afasi' },
  { id: '03', label: 'As-Sudais' },
  { id: '01', label: 'Al-Juhany' },
  { id: '02', label: 'Al-Qasim' },
  { id: '04', label: 'Al-Dossari' },
  { id: '06', label: 'Y. Al-Dosari' },
] as const;

interface QuranAyahCardProps {
  item: QuranAyahCanvasItem;
  activeRecitingKey: string | null;
  activeHighlight?: { label?: string; matchText?: string } | null;
  onPlayAyah: (cardId: string, ayahNumber: number) => void;
  onPlayAllAyahs: (cardId: string) => void;
  onStopAudio: () => void;
  onChangeQari: (cardId: string, qariId: string) => void;
}

export function QuranAyahCard({
  item,
  activeRecitingKey,
  activeHighlight,
  onPlayAyah,
  onPlayAllAyahs,
  onStopAudio,
  onChangeQari,
}: QuranAyahCardProps) {
  const [showLatin, setShowLatin] = useState(true);
  const [showTranslation, setShowTranslation] = useState(true);
  const [showTajwid, setShowTajwid] = useState(true);
  const [hoveredTajwidKey, setHoveredTajwidKey] = useState<string | null>(null);
  const hasTajwid = Boolean(item.tajwidHighlights && item.tajwidHighlights.length > 0);
  const hasMufrodat = Boolean(item.mufrodat && item.mufrodat.length > 0);
  const isTutorFocused = Boolean(activeHighlight);
  const effectiveShowTajwid = showTajwid || isTutorFocused;

  const isThisCardReciting = Boolean(
    activeRecitingKey && activeRecitingKey.startsWith(`${item.id}:`)
  );
  const ayahRangeLabel =
    item.endAyah > item.startAyah
      ? `Ayat ${item.startAyah}–${item.endAyah}`
      : `Ayat ${item.startAyah}`;

  return (
    <section
      data-board-item-id={item.id}
      className={`solvely-quran-card ${isTutorFocused ? 'is-tajwid-focused' : ''}`}
      style={{
        left: `${item.x}px`,
        top: `${item.y}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="solvely-quran-header">
        <div className="solvely-quran-title-wrap">
          <span className="solvely-quran-badge">
            <BookOpen size={14} />
            <span>
              QS. {item.surahNameLatin || `Surat ${item.surahNumber}`} ({item.surahNumber}):{' '}
              {ayahRangeLabel}
            </span>
          </span>
          {item.surahMeaning && (
            <span className="solvely-quran-meaning">“{item.surahMeaning}”</span>
          )}
        </div>

        <div className="solvely-quran-tools">
          <button
            type="button"
            className={`solvely-quran-toggle ${showLatin ? 'is-on' : ''}`}
            onClick={() => setShowLatin((v) => !v)}
            title={showLatin ? 'Sembunyikan bacaan Latin' : 'Tampilkan bacaan Latin'}
          >
            Latin
          </button>

          <button
            type="button"
            className={`solvely-quran-toggle ${showTranslation ? 'is-on' : ''}`}
            onClick={() => setShowTranslation((v) => !v)}
            title={showTranslation ? 'Sembunyikan arti ayat' : 'Tampilkan arti ayat'}
          >
            Arti
          </button>

          {hasTajwid && (
            <button
              type="button"
              className={`solvely-quran-toggle ${showTajwid ? 'is-on' : ''}`}
              onClick={() => setShowTajwid((v) => !v)}
              title={showTajwid ? 'Sembunyikan sorotan hukum tajwid' : 'Tampilkan sorotan hukum tajwid'}
            >
              Tajwid
            </button>
          )}

          <select
            className="solvely-quran-qari-select"
            value={item.qariId}
            onChange={(e) => onChangeQari(item.id, e.target.value)}
            aria-label="Pilih Qari murattal"
            title="Pilih Qari (EQuran.id)"
          >
            {QURAN_QARI_LIST.map((q) => (
              <option key={q.id} value={q.id}>
                {q.label}
              </option>
            ))}
          </select>

          {item.status === 'ready' && item.ayahs.length > 0 && (
            <button
              type="button"
              className={`solvely-quran-play-all ${isThisCardReciting ? 'is-playing' : ''}`}
              onClick={() => (isThisCardReciting ? onStopAudio() : onPlayAllAyahs(item.id))}
              title={isThisCardReciting ? 'Hentikan murattal' : 'Putar semua ayat'}
            >
              {isThisCardReciting ? <Square size={12} /> : <Play size={12} />}
              <span>{isThisCardReciting ? 'Stop' : 'Putar'}</span>
            </button>
          )}
        </div>
      </header>

      {isTutorFocused && activeHighlight?.label && (
        <div className="solvely-quran-focus-banner">
          <Sparkles size={13} />
          <span>{activeHighlight.label}</span>
        </div>
      )}

      {item.status === 'loading' && (
        <div className="solvely-quran-loading">
          <Volume2 size={16} className="solvely-spin-soft" />
          <span>Memuat ayat & audio qari dari EQuran.id…</span>
        </div>
      )}

      {item.status === 'error' && (
        <div className="solvely-diagram-error">
          <AlertCircle size={18} />
          <span>{item.errorMessage || 'Gagal memuat ayat Al-Qur’an.'}</span>
        </div>
      )}

      {item.status === 'ready' && (
        <div className="solvely-quran-ayah-list">
          {item.ayahs.map((ayah) => {
            const reciteKey = `${item.id}:${ayah.number}`;
            const isPlayingThis = activeRecitingKey === reciteKey;
            return (
              <div
                key={ayah.number}
                data-quran-ayah-key={reciteKey}
                className={`solvely-quran-ayah-row ${isPlayingThis ? 'is-reciting' : ''}`}
              >
                <div className="solvely-quran-ayah-top">
                  <span className="solvely-quran-ayah-num">Ayat {ayah.number}</span>
                  <button
                    type="button"
                    className={`solvely-quran-ayah-btn ${isPlayingThis ? 'is-playing' : ''}`}
                    onClick={() =>
                      isPlayingThis ? onStopAudio() : onPlayAyah(item.id, ayah.number)
                    }
                    title={
                      isPlayingThis
                        ? `Hentikan audio ayat ${ayah.number}`
                        : `Dengarkan audio ayat ${ayah.number}`
                    }
                  >
                    {isPlayingThis ? (
                      <VoiceEqualizer active mode="quran" variant="inline" />
                    ) : (
                      <Volume2 size={13} />
                    )}
                    <span>{isPlayingThis ? 'Memutar…' : 'Dengar'}</span>
                  </button>
                </div>

                {(() => {
                  const rawAyahTajwid = (item.tajwidHighlights ?? []).filter(
                    (t) => t.ayahNumber === ayah.number || (item.ayahs.length === 1 && !t.ayahNumber)
                  );
                  const hoveredForThisAyah =
                    hoveredTajwidKey && hoveredTajwidKey.startsWith(`${ayah.number}:`)
                      ? Number(hoveredTajwidKey.split(':')[1])
                      : null;
                  const focusQuery = activeHighlight?.matchText || activeHighlight?.label;
                  const preliminaryMatches = isTutorFocused
                    ? rawAyahTajwid.map((t) => matchesTajwidQuery(t, focusQuery))
                    : [];
                  const hasTajwidMatch = preliminaryMatches.some(Boolean);
                  const customFocusSnippet =
                    isTutorFocused && !hasTajwidMatch ? activeHighlight?.matchText : null;
                  const {
                    ordered,
                    segments: rawSegments,
                    hasCustomFocusMatch,
                  } = prepareAyahTajwidDisplay(
                    ayah.arabic,
                    rawAyahTajwid,
                    hoveredForThisAyah,
                    customFocusSnippet
                  );
                  const specificMatches = isTutorFocused
                    ? ordered.map((entry) => matchesTajwidQuery(entry.highlight, focusQuery))
                    : [];
                  const hasSpecificMatch = specificMatches.some(Boolean);
                  const isRuleFocused = (orderedIdx: number) => {
                    const key = `${ayah.number}:${orderedIdx}`;
                    if (hoveredTajwidKey === key) return true;
                    if (!isTutorFocused || hasCustomFocusMatch) return false;
                    return hasSpecificMatch ? Boolean(specificMatches[orderedIdx]) : true;
                  };
                  const segments =
                    (effectiveShowTajwid && ordered.length > 0) || hasCustomFocusMatch
                      ? rawSegments
                      : [{ text: ayah.arabic }];

                  return (
                    <>
                      <p className="solvely-quran-arabic" dir="rtl" lang="ar" translate="no">
                        {segments.map((seg, sIdx) => {
                          if (seg.isCustomFocus) {
                            return (
                              <span
                                key={sIdx}
                                className="solvely-tajwid-inline is-custom-focus is-focused"
                                title={activeHighlight?.label || 'Fokus Ayat'}
                              >
                                {seg.text}
                              </span>
                            );
                          }
                          if (!seg.highlight || seg.orderedIndex === undefined) {
                            return <span key={sIdx}>{seg.text}</span>;
                          }
                          const key = `${ayah.number}:${seg.orderedIndex}`;
                          const focused = isRuleFocused(seg.orderedIndex);
                          return (
                            <span
                              key={sIdx}
                              className={`solvely-tajwid-inline is-cat-${seg.highlight.category} ${
                                focused ? 'is-focused' : ''
                              }`}
                              title={`${seg.highlight.ruleName}${
                                seg.highlight.explanation ? ` — ${seg.highlight.explanation}` : ''
                              }`}
                              onMouseEnter={() => setHoveredTajwidKey(key)}
                              onMouseLeave={() =>
                                setHoveredTajwidKey((cur) => (cur === key ? null : cur))
                              }
                            >
                              {seg.text}
                            </span>
                          );
                        })}
                      </p>

                      {showLatin && ayah.latin && <p className="solvely-quran-latin">{ayah.latin}</p>}
                      {showTranslation && ayah.translation && (
                        <p className="solvely-quran-translation">
                          <strong>Artinya:</strong> “{ayah.translation}”
                        </p>
                      )}

                      {effectiveShowTajwid && ordered.length > 0 && (
                        <div className="solvely-tajwid-list" aria-label={`Hukum tajwid ayat ${ayah.number}`}>
                          {ordered.map((entry) => {
                            const t = entry.highlight;
                            const idx = entry.orderedIndex;
                            const key = `${ayah.number}:${idx}`;
                            const focused = isRuleFocused(idx);
                            return (
                              <div
                                key={idx}
                                className={`solvely-tajwid-item is-cat-${t.category} ${
                                  focused ? 'is-focused' : ''
                                }`}
                                onMouseEnter={() => setHoveredTajwidKey(key)}
                                onMouseLeave={() =>
                                  setHoveredTajwidKey((cur) => (cur === key ? null : cur))
                                }
                              >
                                <span className="solvely-tajwid-arabic" dir="rtl" lang="ar" translate="no">
                                  {t.arabicSnippet}
                                </span>
                                <span className="solvely-tajwid-rule">{t.ruleName}</span>
                                {t.explanation && (
                                  <span className="solvely-tajwid-exp">{t.explanation}</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}

      {item.status === 'ready' && hasMufrodat && (
        <div className="solvely-mufrodat-box">
          <div className="solvely-mufrodat-title">Mufrodat (Kosakata Kunci)</div>
          <div className="solvely-mufrodat-grid">
            {(item.mufrodat ?? []).map((m, idx) => (
              <div key={idx} className="solvely-mufrodat-chip">
                <span className="solvely-mufrodat-ar" dir="rtl" lang="ar" translate="no">
                  {m.arabic}
                </span>
                <span className="solvely-mufrodat-meta">
                  {m.latin ? <em>{m.latin}</em> : null}
                  {m.latin ? ' = ' : ''}
                  {m.meaning}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {item.highlightNote && (
        <footer className="solvely-quran-note">
          <strong>Catatan Kunci:</strong> {item.highlightNote}
        </footer>
      )}
    </section>
  );
}
