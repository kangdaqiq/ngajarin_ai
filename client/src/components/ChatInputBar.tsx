import { useRef, useState, type FormEvent } from 'react';
import {
  Eye,
  Lightbulb,
  Loader2,
  MessageSquarePlus,
  Mic,
  MicOff,
  PlusCircle,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { SocraticCardCanvasItem } from '../types/lesson';

interface VoiceDockState {
  isSupported: boolean;
  isEnabled: boolean;
  isListening: boolean;
  isMicAutoPaused: boolean;
  hasMicMeter: boolean;
  micLevel: number;
  noiseThreshold: number;
  effectiveThreshold: number;
  isAboveThreshold: boolean;
  pendingTranscript: string;
  liveInterimTranscript: string;
  pendingFlushKey: number;
  silenceDelayMs: number;
  autoSendMode: 'idle' | 'listening' | 'waiting_more' | 'countdown';
  voiceFeedbackNote: string;
  onToggleVoiceChat: () => void;
  onChangeNoiseThreshold: (value: number) => void;
  onFlushPending: () => void;
  onExtendPending: () => void;
  onDiscardPending: () => void;
}

interface ChatInputBarProps {
  isLoading: boolean;
  isAiSpeaking: boolean;
  isSynthesizingAudio?: boolean;
  hasActiveLesson: boolean;
  showSuggestions: boolean;
  activeSocraticCard: SocraticCardCanvasItem | null;
  voice: VoiceDockState;
  onSubmitPrompt: (prompt: string) => void;
  onAskFollowUp: (question: string) => void;
  onSubmitSocraticAnswer: (cardId: string, answer: string) => void;
  onRevealSocraticHint: (cardId: string) => void;
  onRevealSocraticAndContinue: (cardId: string) => void;
  onStartNewTopic: () => void;
}

const QUICK_TOPICS = [
  'Jelaskan struktur DNA Double Helix dan fungsinya',
  'Jelaskan struktur inti sel (Nukleus) dan bagiannya',
  'Jelaskan proses fotosintesis pada tumbuhan',
  'Jelaskan makna dan hukum tajwid Surat Al-Ikhlas',
] as const;

export function ChatInputBar({
  isLoading,
  isAiSpeaking,
  isSynthesizingAudio = false,
  hasActiveLesson,
  showSuggestions,
  activeSocraticCard,
  voice,
  onSubmitPrompt,
  onAskFollowUp,
  onSubmitSocraticAnswer,
  onRevealSocraticHint,
  onRevealSocraticAndContinue,
  onStartNewTopic,
}: ChatInputBarProps) {
  const [input, setInput] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isSocraticMode = Boolean(activeSocraticCard && !activeSocraticCard.isResolved);
  const isEvaluatingSocratic = Boolean(activeSocraticCard?.isEvaluating);
  const busy = isLoading || isEvaluatingSocratic;
  const hasMoreHints = Boolean(
    activeSocraticCard && activeSocraticCard.revealedHintsCount < activeSocraticCard.hints.length
  );

  const meterPercent = Math.min(100, Math.round(voice.micLevel * 180));
  const thresholdPercent = Math.min(96, Math.round(voice.effectiveThreshold * 180));
  const spokenPreview = voice.pendingTranscript || voice.liveInterimTranscript;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || busy) return;

    if (activeSocraticCard && !activeSocraticCard.isResolved) {
      onSubmitSocraticAnswer(activeSocraticCard.id, trimmed);
    } else {
      // Route free-typed input through the Context-Aware AI Turn Router even on empty canvas
      // so casual greetings ("halo kak") or off-topic chat are answered warmly without spawning a fake lesson!
      onAskFollowUp(trimmed);
    }
    setInput('');
  };

  const handleHypothesisClick = (hypothesis: string) => {
    if (!activeSocraticCard || busy) return;
    setInput((prev) => (prev.trim() ? `${prev.trim()} — ${hypothesis}` : `${hypothesis}, karena `));
    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
  };

  const handleNewTopicClick = () => {
    onStartNewTopic();
    setInput('');
    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
  };

  return (
    <div className={`solvely-chat-dock ${isSocraticMode ? 'is-socratic-turn' : ''}`}>
      {/* Quick topic chips when canvas is empty */}
      {showSuggestions && !isLoading && (
        <div className="solvely-suggestions">
          {QUICK_TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              className="solvely-suggestion-chip"
              onClick={() => onSubmitPrompt(topic)}
            >
              {topic}
            </button>
          ))}
        </div>
      )}

      {/* Socratic Turn Quick Actions right above dock (no canvas scrolling needed!) */}
      {isSocraticMode && activeSocraticCard && (
        <div className="solvely-socratic-dock-strip">
          {activeSocraticCard.quickHypotheses.length > 0 &&
            activeSocraticCard.attempts.length === 0 &&
            activeSocraticCard.quickHypotheses.map((hyp, idx) => (
              <button
                key={idx}
                type="button"
                className="solvely-dock-chip is-hypothesis"
                disabled={busy}
                onClick={() => handleHypothesisClick(hyp)}
              >
                {hyp}
              </button>
            ))}

          {hasMoreHints && (
            <button
              type="button"
              className="solvely-dock-chip is-hint"
              disabled={busy}
              onClick={() => onRevealSocraticHint(activeSocraticCard.id)}
            >
              <Lightbulb size={13} />
              <span>
                Petunjuk ({activeSocraticCard.revealedHintsCount}/{activeSocraticCard.hints.length})
              </span>
            </button>
          )}

          <button
            type="button"
            className="solvely-dock-chip is-reveal"
            disabled={busy}
            onClick={() => onRevealSocraticAndContinue(activeSocraticCard.id)}
          >
            <Eye size={13} />
            <span>Buka Penjelasan</span>
          </button>
        </div>
      )}

      {/* Unified Voice-First Dock Shell */}
      <div
        className={`solvely-unified-dock ${isSocraticMode ? 'is-socratic-turn' : ''} ${
          voice.isEnabled && voice.isListening && !voice.isMicAutoPaused ? 'is-voice-active' : ''
        }`}
      >
        {/* Integrated compact Voice status + Live Transcript + 3s Countdown */}
        {voice.isEnabled && (
          <div className="solvely-dock-voice-strip" role="status" aria-live="polite">
            <div className="solvely-dock-voice-top">
              <span
                className={`voice-shield-badge ${
                  voice.isMicAutoPaused || isAiSpeaking
                    ? 'is-shielded'
                    : isSocraticMode
                      ? 'is-socratic-ready'
                      : 'is-ready'
                }`}
              >
                <ShieldCheck size={13} />
                <span>
                  {isSynthesizingAudio
                    ? 'Menyiapkan Suara Tutor…'
                    : voice.isMicAutoPaused
                      ? 'Mic Jeda Saat Tutor Bicara'
                      : isAiSpeaking
                        ? 'Proteksi Gema Aktif'
                        : isSocraticMode
                          ? 'Giliranmu — Silakan Bicara'
                          : 'Voice Chat Mendengarkan'}
                </span>
              </span>

              {voice.hasMicMeter && (
                <div className="solvely-dock-meter-wrap">
                  <div
                    className="noise-gate-meter"
                    title="Volume mikrofon vs garis batas minimal noise"
                  >
                    <div
                      className={`noise-gate-fill ${voice.isAboveThreshold ? 'is-passing' : ''}`}
                      style={{ width: `${meterPercent}%` }}
                    />
                    <div
                      className="noise-gate-marker"
                      style={{ left: `${thresholdPercent}%` }}
                    />
                  </div>
                  <label className="noise-slider-label">
                    <input
                      type="range"
                      min={0.05}
                      max={0.3}
                      step={0.01}
                      value={voice.noiseThreshold}
                      onChange={(e) => voice.onChangeNoiseThreshold(Number(e.target.value))}
                      aria-label="Batas minimal noise mikrofon"
                    />
                    <span className="noise-slider-val">
                      {Math.round(voice.effectiveThreshold * 100)}%
                    </span>
                  </label>
                </div>
              )}

              {voice.voiceFeedbackNote && !spokenPreview && (
                <span className="voice-feedback-pill">{voice.voiceFeedbackNote}</span>
              )}
            </div>

            {spokenPreview && (
              <div className="voice-pending-wrap">
                <div className="voice-pending-row">
                  <div className="voice-pending-main">
                    <span className="voice-pending-text">
                      <strong>Tertampung:</strong> “{spokenPreview}”
                    </span>
                    {voice.autoSendMode === 'waiting_more' && (
                      <span className="voice-autosend-hint is-thinking">
                        Menunggu kelanjutanmu… (lanjut bicara untuk menyambung)
                      </span>
                    )}
                    {voice.autoSendMode === 'countdown' && (
                      <span className="voice-autosend-hint is-countdown">
                        Kirim otomatis… (lanjut bicara untuk menahan)
                      </span>
                    )}
                    {voice.autoSendMode === 'listening' && (
                      <span className="voice-autosend-hint is-listening">
                        Mendengar kelanjutan ucapanmu…
                      </span>
                    )}
                  </div>
                  <div className="voice-pending-actions">
                    {(voice.autoSendMode === 'countdown' || voice.autoSendMode === 'waiting_more') && (
                      <button
                        type="button"
                        className="voice-pending-extend"
                        onClick={voice.onExtendPending}
                        title="Tambah waktu berpikir +4.5 detik sebelum kirim otomatis"
                      >
                        +4d
                      </button>
                    )}
                    <button
                      type="button"
                      className="voice-pending-send"
                      onClick={voice.onFlushPending}
                      title="Matikan mic dan kirim ucapan sekarang"
                    >
                      Kirim
                    </button>
                    <button
                      type="button"
                      className="voice-pending-cancel"
                      onClick={voice.onDiscardPending}
                      title="Batalkan ucapan dan matikan mic"
                    >
                      Batal
                    </button>
                  </div>
                </div>
                {(voice.autoSendMode === 'countdown' || voice.autoSendMode === 'waiting_more') && (
                  <div className="voice-countdown-track" aria-hidden="true">
                    <div
                      key={`${voice.pendingFlushKey}-${voice.silenceDelayMs}`}
                      className={`voice-countdown-fill ${
                        voice.autoSendMode === 'waiting_more' ? 'is-thinking' : 'is-countdown'
                      }`}
                      style={{ animationDuration: `${voice.silenceDelayMs}ms` }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Unified Voice Orb + Text Fallback Row */}
        <form className="solvely-chat-form" onSubmit={handleSubmit}>
          {hasActiveLesson && (
            <button
              type="button"
              className="solvely-new-topic-btn"
              onClick={handleNewTopicClick}
              disabled={busy}
              title="Bersihkan papan untuk mulai materi / topik baru"
            >
              <PlusCircle size={15} />
              <span>Topik Baru</span>
            </button>
          )}

          {voice.isSupported && (
            <button
              type="button"
              className={`solvely-voice-orb ${
                voice.isEnabled
                  ? voice.isMicAutoPaused
                    ? 'is-paused-auto'
                    : 'is-listening'
                  : ''
              }`}
              onClick={voice.onToggleVoiceChat}
              disabled={busy}
              title={
                voice.isEnabled
                  ? 'Matikan Voice Chat hands-free'
                  : 'Aktifkan Voice Chat hands-free untuk bicara langsung dengan tutor'
              }
              aria-label={voice.isEnabled ? 'Matikan Voice Chat' : 'Aktifkan Voice Chat'}
            >
              {voice.isEnabled ? <Mic size={18} /> : <MicOff size={18} />}
            </button>
          )}

          <input
            ref={inputRef}
            type="text"
            className="solvely-chat-input"
            placeholder={
              isSocraticMode
                ? voice.isEnabled && !voice.isMicAutoPaused
                  ? 'Langsung bicara jawabanmu — atau ketik di sini…'
                  : activeSocraticCard && activeSocraticCard.attempts.length > 0
                    ? 'Jawab pertanyaan pancingan di atas…'
                    : 'Tulis dugaan & alasanmu di sini…'
                : hasActiveLesson
                  ? 'Tanya lanjutan tentang materi di papan…'
                  : 'Ucapkan atau ketik topik pelajaran apa saja…'
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
          />

          <button
            type="submit"
            className={`solvely-send-btn ${
              isSocraticMode ? 'is-socratic' : hasActiveLesson ? 'is-followup' : ''
            }`}
            disabled={busy || !input.trim()}
            title={
              isSocraticMode
                ? 'Kirim jawaban penalaranmu'
                : hasActiveLesson
                  ? 'Tanya lanjutan langsung pada konteks papan saat ini'
                  : 'Mulai penjelasan papan tulis'
            }
          >
            {busy ? (
              <>
                <Loader2 size={16} className="solvely-spin" />
                <span>{isEvaluatingSocratic ? 'Menyimak…' : 'Menyusun…'}</span>
              </>
            ) : isSocraticMode ? (
              <>
                <Send size={15} />
                <span>Jawab</span>
              </>
            ) : hasActiveLesson ? (
              <>
                <MessageSquarePlus size={15} />
                <span>Tanya</span>
              </>
            ) : (
              <>
                <Send size={15} />
                <span>Ajarkan</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
