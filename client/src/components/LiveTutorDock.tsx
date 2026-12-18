import {
  Brain,
  Compass,
  Eraser,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Radio,
  Zap,
} from 'lucide-react';
import type { LiveTutorStatus } from '../hooks/useLiveWhiteboardTutor';
import type { TeachingStyle } from '../types/lesson';

interface LiveTutorDockProps {
  status: LiveTutorStatus;
  teachingStyle: TeachingStyle;
  hasActiveSocraticCard: boolean;
  isConnected: boolean;
  isConnecting: boolean;
  isMicActive: boolean;
  isMicMuted: boolean;
  micLevel: number;
  micNotice: string | null;
  hasBoardItems: boolean;
  isFollowingTutor: boolean;
  onStartLive: () => void;
  onStopLive: () => void;
  onToggleMicMute: () => void;
  onClearBoard: () => void;
  onFitAllBoard: () => void;
  onFollowTutor: () => void;
}

export function LiveTutorDock({
  status,
  teachingStyle,
  hasActiveSocraticCard,
  isConnected,
  isConnecting,
  isMicActive,
  isMicMuted,
  micLevel,
  micNotice,
  hasBoardItems,
  isFollowingTutor,
  onStartLive,
  onStopLive,
  onToggleMicMute,
  onClearBoard,
  onFitAllBoard,
  onFollowTutor,
}: LiveTutorDockProps) {
  if (!isConnected && !isConnecting) {
    return (
      <section className="live-dock-card is-idle" aria-label="Kontrol Mode Live Tutor">
        <div className="live-idle-row">
          <div className="live-idle-copy">
            <div className="live-badge-row">
              <span className="live-pill-badge">
                <Radio size={12} />
                <span>LIVE</span>
              </span>
              <span className={`live-style-pill is-${teachingStyle}`}>
                {teachingStyle === 'socratic' ? <Brain size={11} /> : <Zap size={11} />}
                <span>{teachingStyle === 'socratic' ? 'Guided Socratic' : 'Mode Normal'}</span>
              </span>
              <span className="live-pill-sub">Kak Arin • Tutor</span>
            </div>
            <p className="live-idle-desc">
              {teachingStyle === 'socratic'
                ? 'Kak Arin jelaskan pondasi dulu di papan, lalu mengajakmu berdialog melalui pendekatan Guided Socratic.'
                : 'Kak Arin menjelaskan materi secara runtut dan langsung ke inti sambil menulis di papan.'}
            </p>
          </div>
          <button
            type="button"
            className="live-start-btn"
            onClick={onStartLive}
          >
            <PhoneCall size={16} />
            <span>{hasBoardItems ? 'Lanjutkan Sesi Live' : 'Mulai Sesi Live'}</span>
          </button>
        </div>
      </section>
    );
  }

  const statusText =
    status === 'connecting'
      ? 'Menghubungkan ke Kak Arin Live…'
      : status === 'drawing'
        ? 'Kak Arin sedang menulis di papan…'
        : status === 'speaking'
          ? 'Kak Arin berbicara • langsung bicara jika ingin memotong'
          : hasActiveSocraticCard
            ? 'Giliranmu! Jawab Kartu Uji Logika lewat suara atau klik Petunjuk di bawah'
            : isMicMuted
              ? 'Mikrofon dimatikan (Mute) • tekan untuk bicara lagi'
              : isMicActive
                ? 'Mendengarkan… langsung bicara kapan saja'
                : 'Terhubung Live • ketik pertanyaanmu di bawah';

  return (
    <section
      className={`live-dock-card is-active state-${status} ${hasActiveSocraticCard ? 'is-socratic-waiting' : ''
        }`}
      aria-label="Sesi Live Tutor Aktif"
    >
      <div className="live-active-header">
        <div className="live-status-group">
          <span className={`live-dot ${status}`} aria-hidden="true" />
          <span className="live-status-label">LIVE</span>
          <span className={`live-style-pill is-${teachingStyle}`}>
            {teachingStyle === 'socratic' ? <Brain size={10} /> : <Zap size={10} />}
            <span>{teachingStyle === 'socratic' ? 'Socratic' : 'Normal'}</span>
          </span>
          <span className="live-status-text">{statusText}</span>
        </div>

        {isMicActive && !isMicMuted && (
          <div className="live-mic-meter" aria-hidden="true" title="Level mikrofon">
            <div
              className="live-mic-meter-fill"
              style={{ width: `${Math.max(8, Math.min(100, Math.round(micLevel * 100)))}%` }}
            />
          </div>
        )}
      </div>

      {micNotice && <div className="live-mic-notice">{micNotice}</div>}

      <div className="live-controls-row">
        {isConnecting ? (
          <span className="live-connecting-chip">
            <Loader2 size={14} className="solvely-spin" />
            <span>Menyiapkan saluran audio…</span>
          </span>
        ) : (
          <button
            type="button"
            className={`live-ctrl-btn ${isMicMuted ? 'is-muted' : 'is-mic-on'}`}
            onClick={onToggleMicMute}
            disabled={!isMicActive}
            title={isMicMuted ? 'Nyalakan mikrofon' : 'Bisukan mikrofon sementara'}
          >
            {isMicMuted ? <MicOff size={14} /> : <Mic size={14} />}
            <span>{isMicMuted ? 'Unmute' : 'Mute Mic'}</span>
          </button>
        )}

        {hasBoardItems && (
          <>
            <button
              type="button"
              className="live-ctrl-btn live-ctrl-icon-mobile"
              onClick={onFitAllBoard}
              title="Lihat seluruh papan tulis"
              aria-label="Lihat semua papan tulis"
            >
              <Maximize2 size={14} />
              <span className="live-ctrl-label">Lihat Semua</span>
            </button>

            <button
              type="button"
              className={`live-ctrl-btn live-ctrl-icon-mobile ${isFollowingTutor ? 'is-on' : ''}`}
              onClick={onFollowTutor}
              title="Ikuti fokus papan tulis Kak Arin"
              aria-label="Follow tutor"
            >
              <Compass size={14} />
              <span className="live-ctrl-label">Follow</span>
            </button>

            <button
              type="button"
              className="live-ctrl-btn live-ctrl-icon-mobile"
              onClick={onClearBoard}
              title="Bersihkan papan tulis"
              aria-label="Bersihkan papan tulis"
            >
              <Eraser size={14} />
              <span className="live-ctrl-label">Bersihkan</span>
            </button>
          </>
        )}

        <button
          type="button"
          className="live-end-btn"
          onClick={onStopLive}
          title="Akhiri sesi Live"
        >
          <PhoneOff size={14} />
          <span>Akhiri</span>
        </button>
      </div>
    </section>
  );
}
