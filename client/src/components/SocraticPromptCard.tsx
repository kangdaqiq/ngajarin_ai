import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Lightbulb,
  Loader2,
  MessageCircle,
  Mic,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { SocraticCardCanvasItem, SocraticPromptType } from '../types/lesson';

interface SocraticPromptCardProps {
  item: SocraticCardCanvasItem;
  isActiveTurn: boolean;
  isVoiceListening: boolean;
  liveTranscript?: string;
  onRetryCard: (cardId: string) => void;
}

const PROMPT_TYPE_META: Record<
  SocraticPromptType,
  { label: string; icon: 'bulb' | 'brain' | 'sparkles' | 'chat' }
> = {
  prediction: { label: 'Prediksi Awal', icon: 'bulb' },
  reasoning: { label: 'Uji Logika', icon: 'brain' },
  what_if: { label: 'Tantangan "Bagaimana Jika?"', icon: 'sparkles' },
  feynman: { label: 'Jelaskan Pakai Bahasamu', icon: 'chat' },
};

function renderTypeIcon(icon: 'bulb' | 'brain' | 'sparkles' | 'chat') {
  switch (icon) {
    case 'bulb':
      return <Lightbulb size={15} />;
    case 'brain':
      return <Brain size={15} />;
    case 'sparkles':
      return <Sparkles size={15} />;
    case 'chat':
      return <MessageCircle size={15} />;
  }
}

export function SocraticPromptCard({
  item,
  isActiveTurn,
  isVoiceListening,
  liveTranscript,
  onRetryCard,
}: SocraticPromptCardProps) {
  const meta = PROMPT_TYPE_META[item.promptType] ?? PROMPT_TYPE_META.prediction;
  const visibleHints = item.hints.slice(0, item.revealedHintsCount);
  const showLiveSpeech = isActiveTurn && !item.isResolved && !item.isEvaluating;
  const isNeedsReview = item.isResolved && item.masteryStatus === 'needs_review';
  const isMastered = item.isResolved && !isNeedsReview;

  return (
    <div
      data-board-item-id={item.id}
      className={`solvely-socratic-card ${
        isMastered ? 'is-resolved' : isNeedsReview ? 'is-needs-review' : ''
      } ${showLiveSpeech && isVoiceListening ? 'is-listening-turn' : ''}`}
      style={{
        left: `${item.x}px`,
        top: `${item.y}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="solvely-socratic-top">
        <span
          className={`solvely-socratic-badge ${
            item.isRemedial ? 'type-remedial' : `type-${item.promptType}`
          }`}
        >
          {renderTypeIcon(meta.icon)}
          <span>{item.isRemedial ? 'Cek Ulang (Remedial)' : meta.label}</span>
        </span>

        {isMastered ? (
          <span className="solvely-socratic-done-pill">
            <CheckCircle2 size={14} />
            <span>Menguasai</span>
          </span>
        ) : isNeedsReview ? (
          <div className="solvely-socratic-review-actions">
            <span className="solvely-socratic-review-pill">
              <AlertTriangle size={13} />
              <span>Perlu Penguatan</span>
            </span>
            <button
              type="button"
              className="solvely-socratic-retry-btn"
              onClick={() => onRetryCard(item.id)}
              title="Uji ulang pertanyaan ini sampai benar-benar paham"
            >
              <RotateCcw size={12} />
              <span>Uji Ulang</span>
            </button>
          </div>
        ) : item.isEvaluating ? (
          <span className="solvely-socratic-live-pill is-evaluating">
            <Loader2 size={13} className="solvely-spin" />
            <span>Menyimak…</span>
          </span>
        ) : showLiveSpeech && isVoiceListening ? (
          <span className="solvely-socratic-live-pill is-listening">
            <Mic size={13} />
            <span>
              {item.attempts.length > 0
                ? `Bimbingan ${item.attempts.length}/${item.maxAttempts}`
                : 'Silakan Bicara'}
            </span>
          </span>
        ) : (
          <span className="solvely-socratic-live-pill">
            <span>
              {item.attempts.length > 0
                ? `Bimbingan ${item.attempts.length}/${item.maxAttempts}`
                : 'Giliranmu'}
            </span>
          </span>
        )}
      </div>

      <p className="solvely-socratic-question">{item.question}</p>

      {/* Progressive Hint Ladder */}
      {visibleHints.length > 0 && (
        <div className="solvely-socratic-hints">
          {visibleHints.map((hint, idx) => (
            <div key={idx} className="solvely-hint-bubble">
              <Lightbulb size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                <strong>Petunjuk {idx + 1}:</strong> {hint}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Mini Socratic Dialogue History — concise visual anchors (full spoken feedback is delivered via voice) */}
      {item.attempts.length > 0 && (
        <div className="solvely-socratic-thread">
          {item.attempts.map((turn, idx) => (
            <div key={idx} className="solvely-socratic-turn">
              <div className="solvely-turn-student">
                <span className="solvely-turn-label">Pemikiranmu</span>
                <p>{turn.studentAnswer}</p>
              </div>
              {turn.probingQuestion ? (
                <div className={`solvely-turn-tutor verdict-${turn.verdict}`}>
                  <span className="solvely-turn-label">Pancingan Kak Arin</span>
                  <p className="solvely-probing-q">{turn.probingQuestion}</p>
                </div>
              ) : turn.verdict === 'strong' ? (
                <div className="solvely-turn-tutor verdict-strong is-compact">
                  <span className="solvely-turn-label">✓ Penalaran tepat!</span>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {/* Live spoken ghost bubble while student is speaking into Voice Chat */}
      {showLiveSpeech && liveTranscript && (
        <div className="solvely-turn-student is-live-draft">
          <span className="solvely-turn-label">Menangkap suaramu…</span>
          <p>“{liveTranscript}”</p>
        </div>
      )}

      {/* Takeaway Box once resolved */}
      {item.isResolved && item.takeaway && (
        <div className="solvely-socratic-takeaway">
          <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{item.takeaway}</span>
        </div>
      )}

      {/* Show compact live status only when actively evaluating or mic actively listening */}
      {!item.isResolved && (item.isEvaluating || isVoiceListening) && (
        <div className="solvely-socratic-voice-cue">
          {item.isEvaluating ? (
            <>
              <Loader2 size={14} className="solvely-spin" />
              <span>Menyimak penalaranmu…</span>
            </>
          ) : (
            <>
              <span className="solvely-voice-dot" />
              <span>Silakan bicara — atau sebut “petunjuk” / “lanjut”</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
