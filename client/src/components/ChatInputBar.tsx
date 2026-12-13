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
  isLiveMode?: boolean;
  isLiveConnected?: boolean;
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

type PaiElementId = 'quran' | 'akidah' | 'akhlak' | 'fikih' | 'spi';

const PAI_ELEMENTS: ReadonlyArray<{
  id: PaiElementId;
  label: string;
  topics: ReadonlyArray<{ label: string; prompt: string }>;
}> = [
  {
    id: 'quran',
    label: "Al-Qur'an & Tajwid",
    topics: [
      {
        label: "Tajwid & Makna Al-Ma'idah: 48",
        prompt:
          "Jelaskan makna kandungan, mufrodat, dan hukum tajwid QS. Al-Ma'idah ayat 48 tentang Fastabiqul Khairat untuk tingkat SMA",
      },
      {
        label: 'Berpikir Kritis (Ali Imran: 190–191)',
        prompt:
          'Jelaskan kandungan ayat, mufrodat, dan hukum tajwid QS. Ali Imran ayat 190-191 tentang berpikir kritis dan Ulul Albab untuk SMA',
      },
      {
        label: 'Hukum Tajwid Surat Al-Ikhlas',
        prompt:
          'Jelaskan makna tauhid dan bedah hukum tajwid (Qalqalah, Alif Lam, Mad, Idgham) pada Surat Al-Ikhlas ayat 1-4 untuk SMA',
      },
    ],
  },
  {
    id: 'akidah',
    label: 'Akidah',
    topics: [
      {
        label: "Syu'abul Iman (Cabang Iman)",
        prompt: "Jelaskan hakikat Syu'abul Iman (cabang-cabang iman) beserta 3 dimensinya (hati, lisan, perbuatan) untuk PAI SMA",
      },
      {
        label: 'Qadha, Qadar & Ikhtiar',
        prompt:
          'Jelaskan perbedaan Qadha dan Qadar, takdir Muallaq vs Mubram, serta kaitan ikhtiar dan tawakal untuk PAI SMA',
      },
      {
        label: 'Iman kepada Hari Akhir',
        prompt:
          'Jelaskan konsep Iman kepada Hari Akhir, tahapan peristiwa setelah kiamat, dan hikmahnya bagi perilaku pelajar SMA',
      },
    ],
  },
  {
    id: 'akhlak',
    label: 'Akhlak',
    topics: [
      {
        label: 'Sabar & Ujian (Al-Baqarah: 155–156)',
        prompt:
          'Jelaskan konsep Sabar dalam menghadapi musibah dan ujian berdasarkan QS. Al-Baqarah ayat 155-156, klasifikasi sabar, dan hikmahnya untuk SMA',
      },
      {
        label: 'Adab Medsos & Tabayyun',
        prompt:
          'Jelaskan adab bermedia sosial dalam Islam dan prinsip Tabayyun berdasarkan QS. Al-Hujurat ayat 6 untuk pelajar SMA',
      },
      {
        label: "Syaja'ah (Berani Membela Kebenaran)",
        prompt:
          "Jelaskan makna Syaja'ah, pembagiannya, dan contoh penerapan keberanian moral dalam kehidupan pelajar SMA",
      },
    ],
  },
  {
    id: 'fikih',
    label: 'Fikih',
    topics: [
      {
        label: 'Fikih Shalat Lengkap',
        prompt:
          'Jelaskan materi PAI tentang shalat secara lengkap untuk SMA mencakup definisi, syarat wajib, syarat sah, dan 13 rukun shalat',
      },
      {
        label: '8 Mustahik & Hitung Zakat Mal',
        prompt:
          'Jelaskan 8 golongan penerima zakat (Mustahik) berdasarkan QS. At-Taubah ayat 60 serta simulasi cara menghitung Zakat Mal tabungan',
      },
      {
        label: 'Ilmu Waris (Mawaris) & Simulasi',
        prompt:
          'Jelaskan dasar Ilmu Waris (Mawaris) dalam Islam, pembagian ahli waris Dzawil Furudh dan Ashabah, serta 1 contoh studi kasus perhitungannya',
      },
    ],
  },
  {
    id: 'spi',
    label: 'Sejarah Islam',
    topics: [
      {
        label: 'Dakwah Makkah & Madinah',
        prompt:
          'Jelaskan substansi dan strategi dakwah Nabi Muhammad SAW periode Makkah dibandingkan dengan periode Madinah untuk PAI SMA',
      },
      {
        label: 'Kejayaan Daulah Abbasiyah',
        prompt:
          'Jelaskan faktor kemajuan peradaban dan ilmu pengetahuan Islam pada masa kejayaan Daulah Abbasiyah serta tokoh ilmuwannya',
      },
      {
        label: 'Islam Nusantara & Wali Songo',
        prompt:
          'Jelaskan teori masuknya Islam ke Nusantara dan strategi dakwah kultural Wali Songo secara damai untuk PAI SMA',
      },
    ],
  },
];

export function ChatInputBar({
  isLoading,
  isAiSpeaking,
  isSynthesizingAudio = false,
  isLiveMode = false,
  isLiveConnected = false,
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
  const [selectedPaiElement, setSelectedPaiElement] = useState<PaiElementId>('quran');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activePaiGroup =
    PAI_ELEMENTS.find((el) => el.id === selectedPaiElement) ?? PAI_ELEMENTS[0]!;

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
      {/* 5 Elemen Kurikulum PAI SMA when canvas is empty */}
      {showSuggestions && !isLoading && (
        <div className="solvely-pai-picker">
          <div className="solvely-pai-tabs" role="tablist" aria-label="Pilih elemen PAI SMA">
            {PAI_ELEMENTS.map((el) => (
              <button
                key={el.id}
                type="button"
                role="tab"
                aria-selected={selectedPaiElement === el.id}
                className={`solvely-pai-tab ${selectedPaiElement === el.id ? 'is-active' : ''}`}
                onClick={() => setSelectedPaiElement(el.id)}
              >
                {el.label}
              </button>
            ))}
          </div>
          <div className="solvely-suggestions">
            {activePaiGroup.topics.map((topic) => (
              <button
                key={topic.label}
                type="button"
                className="solvely-suggestion-chip"
                onClick={() => onSubmitPrompt(topic.prompt)}
              >
                {topic.label}
              </button>
            ))}
          </div>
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
        {!isLiveMode && voice.isEnabled && (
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
                    ? 'Menyiapkan Suara Kak Arin…'
                    : voice.isMicAutoPaused
                      ? 'Mic Jeda Saat Kak Arin Bicara'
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
          {!isLiveMode && hasActiveLesson && (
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

          {!isLiveMode && voice.isSupported && (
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
                  : 'Aktifkan Voice Chat hands-free untuk ngobrol langsung dengan Kak Arin'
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
              isLiveMode
                ? isSocraticMode
                  ? 'Jawab Uji Logika lewat suara — atau ketik / pilih dugaan di sini…'
                  : isLiveConnected
                    ? 'Ketik pesan ke Kak Arin Live (atau langsung bicara via mic)…'
                    : 'Ketik topik PAI untuk langsung mulai ngobrol Live…'
                : isSocraticMode
                  ? voice.isEnabled && !voice.isMicAutoPaused
                    ? 'Langsung bicara jawabanmu — atau ketik di sini…'
                    : activeSocraticCard && activeSocraticCard.attempts.length > 0
                      ? 'Jawab pertanyaan pancingan di atas…'
                      : 'Tulis dugaan & alasanmu di sini…'
                  : hasActiveLesson
                    ? 'Tanya lanjutan tentang materi di papan…'
                    : 'Ucapkan atau ketik bab PAI SMA (mis. Tajwid, Zakat Mal, Mawaris)…'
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
                <span>
                  {isLiveMode
                    ? 'Menghubungkan…'
                    : isEvaluatingSocratic
                      ? 'Menyimak…'
                      : 'Menyusun…'}
                </span>
              </>
            ) : isLiveMode ? (
              isSocraticMode ? (
                <>
                  <Send size={15} />
                  <span>Jawab</span>
                </>
              ) : (
                <>
                  <Send size={15} />
                  <span>{isLiveConnected ? 'Kirim' : 'Mulai Live'}</span>
                </>
              )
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
