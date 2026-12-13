import { useEffect, useState, type FormEvent } from 'react';
import {
  AudioLines,
  Captions,
  Check,
  Compass,
  FastForward,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  RotateCcw,
  SkipBack,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { LessonArchetype, PlaybackSpeed, ThinkingStage } from '../types/lesson';

interface SubtitleOverlayProps {
  subtitle: string;
  archetype: LessonArchetype | null;
  isFromCache: boolean;
  currentStepNumber: number;
  totalSteps: number;
  isLoadingLesson: boolean;
  isSynthesizingAudio: boolean;
  isProcessingVoice: boolean;
  isEvaluatingSocratic: boolean;
  isAiSpeaking: boolean;
  isRecitingQuran?: boolean;
  isPlaying: boolean;
  isPaused: boolean;
  isWaitingChoice: boolean;
  isWaitingSocratic: boolean;
  thinkingStage: ThinkingStage;
  isFollowingTutor: boolean;
  isSpeechMuted: boolean;
  playbackSpeed: PlaybackSpeed;
  onPrevStep: () => void;
  onReplayStep: () => void;
  onTogglePlayPause: () => void;
  onSkipStep: () => void;
  onFitAllBoard: () => void;
  onFollowTutor: () => void;
  onToggleSpeed: () => void;
  onToggleSpeechMute: () => void;
  onRegenerateTopic: () => void;
  onResetCanvas: () => void;
  onSubmitFeedback: (payload: {
    rating: 'up' | 'down';
    category?: string;
    comment?: string;
  }) => Promise<void>;
}

const FEEDBACK_CATEGORIES = [
  'Salah topik / maksud',
  'Penjelasan kurang jelas',
  'Terlalu berputar / kaku',
  'Suara / tampilan bermasalah',
] as const;

const ARCHETYPE_LABELS: Record<LessonArchetype, string> = {
  visual_anatomy: 'Visual Diagram',
  math_derivation: 'Rumus & Hitungan',
  comparison: 'Tabel Perbandingan',
  concept_process: 'Konsep & Alur',
  quick_qa: 'Ringkas',
};

const THINKING_STAGE_LABELS: Record<ThinkingStage, string> = {
  idle: '',
  predict: 'Tahap: Prediksi',
  explore: 'Tahap: Eksplorasi',
  discover: 'Tahap: Penemuan',
  mastery: 'Tahap: Penguasaan',
};

export function SubtitleOverlay({
  subtitle,
  archetype,
  isFromCache,
  currentStepNumber,
  totalSteps,
  isLoadingLesson,
  isSynthesizingAudio,
  isProcessingVoice,
  isEvaluatingSocratic,
  isAiSpeaking,
  isRecitingQuran = false,
  isPlaying,
  isPaused,
  isWaitingChoice,
  isWaitingSocratic,
  thinkingStage,
  isFollowingTutor,
  isSpeechMuted,
  playbackSpeed,
  onPrevStep,
  onReplayStep,
  onTogglePlayPause,
  onSkipStep,
  onFitAllBoard,
  onFollowTutor,
  onToggleSpeed,
  onToggleSpeechMute,
  onRegenerateTopic,
  onResetCanvas,
  onSubmitFeedback,
}: SubtitleOverlayProps) {
  const [showCaptions, setShowCaptions] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackCategory, setFeedbackCategory] = useState<string>(FEEDBACK_CATEGORIES[0]);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [feedbackSent, setFeedbackSent] = useState<'up' | 'down' | null>(null);

  // Reset feedback badge when subtitle/step advances to a fresh response
  useEffect(() => {
    setFeedbackSent(null);
    setFeedbackOpen(false);
  }, [currentStepNumber, subtitle]);

  const handleThumbUp = () => {
    setFeedbackOpen(false);
    setFeedbackSent('up');
    void onSubmitFeedback({ rating: 'up' });
  };

  const handleSubmitCorrection = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFeedbackSent('down');
    setFeedbackOpen(false);
    void onSubmitFeedback({
      rating: 'down',
      category: feedbackCategory,
      comment: feedbackComment.trim() || undefined,
    });
    setFeedbackComment('');
  };

  const processingMessage = isLoadingLesson
    ? 'Menyusun materi…'
    : isProcessingVoice
      ? 'Memahami ucapanmu…'
      : isEvaluatingSocratic
        ? 'Menyimak penalaranmu…'
        : isSynthesizingAudio
          ? 'Menyiapkan suara Kak Arin…'
          : null;

  const isProcessing = Boolean(processingMessage);
  const isSpeakingNow = !isProcessing && (isAiSpeaking || isRecitingQuran);

  if (totalSteps === 0 && !subtitle && !isProcessing) {
    return null;
  }

  const captionsVisible = showCaptions || isSpeechMuted || totalSteps === 0;
  const stepLabel = isWaitingSocratic
    ? 'Giliranmu'
    : isWaitingChoice
      ? 'Pilih Lanjutan'
      : totalSteps > 0
        ? `Langkah ${Math.min(currentStepNumber, totalSteps)}/${totalSteps}`
        : isProcessing
          ? 'Memproses'
          : 'Kak Arin';

  return (
    <div
      className={`solvely-subtitle-bar ${captionsVisible ? '' : 'is-compact'} ${
        isProcessing ? 'is-processing' : ''
      } ${isSpeakingNow ? (isRecitingQuran ? 'is-speaking is-reciting-quran' : 'is-speaking') : ''}`}
      role="region"
      aria-label="Kontrol dan teks suara tutor"
    >
      {isProcessing && <div className="solvely-progress-shimmer" aria-hidden="true" />}

      {feedbackOpen && (
        <form className="solvely-feedback-popover" onSubmit={handleSubmitCorrection}>
          <div className="solvely-feedback-header">
            <span>Bantu AI belajar dari kesalahan — apa yang kurang pas?</span>
            <button
              type="button"
              className="solvely-feedback-close"
              onClick={() => setFeedbackOpen(false)}
              aria-label="Tutup form koreksi"
            >
              <X size={13} />
            </button>
          </div>
          <div className="solvely-feedback-chips">
            {FEEDBACK_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`solvely-feedback-chip ${feedbackCategory === cat ? 'is-selected' : ''}`}
                onClick={() => setFeedbackCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
          <div className="solvely-feedback-input-row">
            <input
              type="text"
              className="solvely-feedback-input"
              placeholder="Catatan singkat (opsional, mis: seharusnya tanya bab dulu…)"
              value={feedbackComment}
              onChange={(e) => setFeedbackComment(e.target.value)}
            />
            <button type="submit" className="solvely-feedback-submit">
              Kirim Koreksi
            </button>
          </div>
        </form>
      )}

      {captionsVisible && (
        <div className="solvely-subtitle-text-row">
          <span
            className={`solvely-step-pill ${isWaitingSocratic ? 'is-socratic-wait' : ''}`}
            title={
              archetype
                ? `${ARCHETYPE_LABELS[archetype]}${THINKING_STAGE_LABELS[thinkingStage] ? ` • ${THINKING_STAGE_LABELS[thinkingStage]}` : ''}`
                : undefined
            }
          >
            {stepLabel}
          </span>
          {processingMessage && (
            <span className="solvely-processing-pill" role="status" aria-live="polite">
              <Loader2 size={12} className="spin" />
              <span>{processingMessage}</span>
            </span>
          )}
          {isSpeakingNow && (
            <span
              className={`solvely-speaking-pill ${isRecitingQuran ? 'is-quran' : ''}`}
              title={isRecitingQuran ? 'Murattal Al-Qur’an sedang diputar' : 'Kak Arin sedang berbicara'}
            >
              <AudioLines size={12} />
              <span>{isRecitingQuran ? 'Murattal' : 'Kak Arin'}</span>
            </span>
          )}
          {isFromCache && !processingMessage && (
            <span className="solvely-cache-pill" title="Dimuat instan dari cache lokal">
              <Zap size={11} />
            </span>
          )}
          <p className="solvely-subtitle-text">
            {processingMessage
              ? `${processingMessage} Mohon tunggu sebentar.`
              : subtitle || 'Menyiapkan langkah berikutnya…'}
          </p>
          {totalSteps === 0 && !isProcessing && subtitle && (
            <div className="solvely-feedback-inline">
              {feedbackSent ? (
                <span className="solvely-feedback-thanks">
                  <Check size={12} />
                  <span>{feedbackSent === 'up' ? 'Makasih!' : 'Tercatat'}</span>
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    className="solvely-ctrl-icon"
                    onClick={handleThumbUp}
                    title="Respon AI bagus / membantu"
                    aria-label="Respon AI membantu"
                  >
                    <ThumbsUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="solvely-ctrl-icon is-down"
                    onClick={() => setFeedbackOpen((v) => !v)}
                    title="Respon AI kurang pas / salah (catat koreksi)"
                    aria-label="Laporkan respon AI kurang pas"
                  >
                    <ThumbsDown size={13} />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {totalSteps > 0 && (
        <div className="solvely-subtitle-controls">
        {!captionsVisible && (
          <span
            className={`solvely-step-pill ${isWaitingSocratic ? 'is-socratic-wait' : ''}`}
            title={subtitle || undefined}
          >
            {stepLabel}
          </span>
        )}
        {!captionsVisible && processingMessage && (
          <span className="solvely-processing-pill" role="status" aria-live="polite">
            <Loader2 size={12} className="spin" />
            <span>{processingMessage}</span>
          </span>
        )}
        {!captionsVisible && isSpeakingNow && (
          <span
            className={`solvely-speaking-pill ${isRecitingQuran ? 'is-quran' : ''}`}
            title={isRecitingQuran ? 'Murattal Al-Qur’an sedang diputar' : 'Kak Arin sedang berbicara'}
          >
            <AudioLines size={12} />
            <span>{isRecitingQuran ? 'Murattal' : 'Kak Arin'}</span>
          </span>
        )}
        <button
          type="button"
          className="solvely-ctrl-btn"
          onClick={onPrevStep}
          disabled={totalSteps === 0 || currentStepNumber <= 1}
          title="Kembali ke langkah sebelumnya"
        >
          <SkipBack size={14} />
          <span>Prev</span>
        </button>

        <button
          type="button"
          className="solvely-ctrl-btn primary"
          onClick={onTogglePlayPause}
          disabled={totalSteps === 0 || isWaitingChoice || isWaitingSocratic}
          title={isPaused || !isPlaying ? 'Lanjutkan' : 'Jeda'}
        >
          {isPaused || !isPlaying ? <Play size={15} /> : <Pause size={15} />}
          <span>{isPaused || !isPlaying ? 'Play' : 'Pause'}</span>
        </button>

        <button
          type="button"
          className="solvely-ctrl-btn"
          onClick={onReplayStep}
          disabled={totalSteps === 0}
          title="Ulangi suara & tulisan langkah ini"
        >
          <Repeat size={14} />
          <span>Ulangi</span>
        </button>

        <button
          type="button"
          className="solvely-ctrl-btn"
          onClick={onSkipStep}
          disabled={totalSteps === 0 || currentStepNumber >= totalSteps || isWaitingChoice}
          title="Lompat ke langkah berikutnya"
        >
          <FastForward size={15} />
          <span>Skip</span>
        </button>

        <button
          type="button"
          className="solvely-ctrl-btn"
          onClick={onFitAllBoard}
          disabled={totalSteps === 0}
          title="Zoom out untuk melihat seluruh isi papan tulis"
        >
          <Maximize2 size={14} />
          <span>Lihat Semua</span>
        </button>

        <button
          type="button"
          className={`solvely-ctrl-btn ${isFollowingTutor ? 'active' : ''}`}
          onClick={onFollowTutor}
          title="Ikuti kamera otomatis guru"
        >
          <Compass size={15} />
          <span>Follow Tutor</span>
        </button>

        <button
          type="button"
          className="solvely-ctrl-btn"
          onClick={onToggleSpeed}
          title="Ubah kecepatan suara guru"
        >
          <span>{playbackSpeed === 1 ? '1.0x' : '1.25x'}</span>
        </button>

        <button
          type="button"
          className={`solvely-ctrl-icon ${captionsVisible ? 'is-active' : ''}`}
          onClick={() => setShowCaptions((v) => !v)}
          title={captionsVisible ? 'Sembunyikan teks subtitle (mode suara bersih)' : 'Tampilkan teks subtitle (CC)'}
          aria-label={captionsVisible ? 'Sembunyikan teks subtitle' : 'Tampilkan teks subtitle'}
        >
          <Captions size={15} />
        </button>

        <button
          type="button"
          className={`solvely-ctrl-icon ${isSpeechMuted ? 'is-muted' : ''}`}
          onClick={onToggleSpeechMute}
          title={isSpeechMuted ? 'Aktifkan suara TTS' : 'Bisukan suara TTS'}
          aria-label={isSpeechMuted ? 'Aktifkan suara TTS' : 'Bisukan suara TTS'}
        >
          {isSpeechMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>

        <button
          type="button"
          className="solvely-ctrl-icon"
          onClick={onRegenerateTopic}
          title="Buat versi penjelasan baru (lewati cache)"
          aria-label="Buat versi penjelasan baru"
        >
          <RefreshCw size={14} />
        </button>

        <button
          type="button"
          className="solvely-ctrl-icon"
          onClick={onResetCanvas}
          title="Bersihkan papan dan mulai ulang"
          aria-label="Bersihkan papan dan mulai ulang"
        >
          <RotateCcw size={15} />
        </button>

        {feedbackSent ? (
          <span className="solvely-feedback-thanks">
            <Check size={12} />
            <span>{feedbackSent === 'up' ? 'Makasih!' : 'Koreksi tercatat'}</span>
          </span>
        ) : (
          <div className="solvely-feedback-inline">
            <button
              type="button"
              className="solvely-ctrl-icon"
              onClick={handleThumbUp}
              title="Respon AI bagus / membantu"
              aria-label="Respon AI membantu"
            >
              <ThumbsUp size={13} />
            </button>
            <button
              type="button"
              className={`solvely-ctrl-icon is-down ${feedbackOpen ? 'is-active' : ''}`}
              onClick={() => setFeedbackOpen((v) => !v)}
              title="Respon AI kurang pas / salah (catat koreksi)"
              aria-label="Laporkan respon AI kurang pas"
            >
              <ThumbsDown size={13} />
            </button>
          </div>
        )}
      </div>
      )}
    </div>
  );
}
