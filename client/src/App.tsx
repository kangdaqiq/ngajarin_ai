import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  AlertCircle,
  Brain,
  X,
  Zap,
} from 'lucide-react';
import { InteractiveCanvas } from './components/InteractiveCanvas';
import { FloatingReferenceDock } from './components/FloatingReferenceDock';
import { LiveTutorDock } from './components/LiveTutorDock';
import { ChatInputBar } from './components/ChatInputBar';
import { VoiceEqualizer } from './components/VoiceEqualizer';
import { useLiveWhiteboardTutor } from './hooks/useLiveWhiteboardTutor';
import ngajarinIcon from './assets/ngajarin-icon.png';
import ngajarinWordmark from './assets/ngajarin-wordmark.png';
import type { DiagramCanvasItem, QuranAyahCanvasItem, TeachingStyle } from './types/lesson';

const NOOP_VOICE_STATE = {
  isSupported: false,
  isEnabled: false,
  isListening: false,
  isMicAutoPaused: false,
  hasMicMeter: false,
  micLevel: 0,
  noiseThreshold: 0.08,
  effectiveThreshold: 0.08,
  isAboveThreshold: false,
  pendingTranscript: '',
  liveInterimTranscript: '',
  pendingFlushKey: 0,
  silenceDelayMs: 2500,
  autoSendMode: 'idle' as const,
  voiceFeedbackNote: '',
  onToggleVoiceChat: () => undefined,
  onChangeNoiseThreshold: () => undefined,
  onFlushPending: () => undefined,
  onExtendPending: () => undefined,
  onDiscardPending: () => undefined,
};

export function App() {
  const [teachingStyle, setTeachingStyle] = useState<TeachingStyle>('socratic');
  const [headerBottom, setHeaderBottom] = useState<number>(58);
  const headerRef = useRef<HTMLElement | null>(null);

  const liveTutor = useLiveWhiteboardTutor({ teachingStyle });

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > 0) {
        setHeaderBottom(Math.ceil(rect.bottom));
      }
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  const latestQuranCard =
    [...liveTutor.items]
      .reverse()
      .find((i): i is QuranAyahCanvasItem => i.kind === 'quran_ayah' && i.status === 'ready') ??
    null;

  const latestDiagramCard =
    [...liveTutor.items]
      .reverse()
      .find((i): i is DiagramCanvasItem => i.kind === 'diagram' && i.status === 'ready') ?? null;

  const activeReferenceContext = liveTutor.activeSocraticCard
    ? `${liveTutor.activeSocraticCard.question} ${liveTutor.activeSocraticCard.attempts[liveTutor.activeSocraticCard.attempts.length - 1]
      ?.probingQuestion || ''
    }`
    : `${liveTutor.aiSubtitle} ${liveTutor.userSubtitle}`;

  const showNarratorStageEq =
    (liveTutor.isAiSpeaking || Boolean(liveTutor.activeQuranRecitingKey)) &&
    !liveTutor.isConnecting;

  return (
    <main
      className="app-shell"
      style={{ '--header-bottom': `${headerBottom}px` } as CSSProperties}
    >
      <header
        ref={headerRef}
        className="top-status-bar"
        aria-label="Status NgajarIn - Whiteboard AI Tutor"
      >
        <div className="brand-chip" title="NgajarIn — AI Tutor">
          <img src={ngajarinIcon} alt="NgajarIn" className="brand-app-icon" draggable={false} />
          <img
            src={ngajarinWordmark}
            alt="NgajarIn"
            className="brand-wordmark"
            draggable={false}
          />
        </div>

        <nav className="mode-switcher" aria-label="Pilih gaya mengajar">
          <button
            type="button"
            className={`mode-tab ${teachingStyle === 'socratic' ? 'is-active' : ''}`}
            onClick={() => setTeachingStyle('socratic')}
            title="Guided Socratic: pondasi dulu, lalu Kartu Uji Logika & bimbingan bertahap"
          >
            <Brain size={14} />
            <span>Socratic</span>
          </button>
          <button
            type="button"
            className={`mode-tab ${teachingStyle === 'direct' ? 'is-active' : ''}`}
            onClick={() => setTeachingStyle('direct')}
            title="Mode Langsung: penjelasan runtut & cepat tanpa kuis otomatis"
          >
            <Zap size={14} />
            <span>Langsung</span>
          </button>
        </nav>

        <div className="status-indicator" role="status" aria-live="polite">
          {!liveTutor.error &&
            !liveTutor.isConnecting &&
            (liveTutor.isAiSpeaking || Boolean(liveTutor.activeQuranRecitingKey)) ? (
            <VoiceEqualizer
              active
              mode={liveTutor.activeQuranRecitingKey ? 'quran' : 'tutor'}
              variant="header"
            />
          ) : (
            <span
              className={`status-pulse ${liveTutor.error
                ? 'error'
                : liveTutor.isConnecting
                  ? 'connecting'
                  : liveTutor.status === 'drawing' || Boolean(liveTutor.activeSocraticCard)
                    ? 'drawing'
                    : 'listening'
                }`}
            />
          )}
          <span>
            {liveTutor.isConnecting
              ? 'Menghubungkan Kak Arin…'
              : liveTutor.activeQuranRecitingKey
                ? 'Melantunkan ayat Al-Qur’an…'
                : liveTutor.status === 'drawing'
                  ? 'Kak Arin sedang menulis di papan…'
                  : liveTutor.isAiSpeaking
                    ? 'Kak Arin berbicara…'
                    : liveTutor.activeSocraticCard
                      ? 'Menunggu jawaban Uji Logikamu…'
                      : liveTutor.isConnected
                        ? 'Terhubung • Mendengarkan'
                        : 'Belajar bareng Kak Arin di NgajarIn'}
          </span>
        </div>
      </header>

      <FloatingReferenceDock
        quranCard={latestQuranCard}
        diagramCard={latestDiagramCard}
        activeContextText={activeReferenceContext}
        isWaitingSocratic={Boolean(liveTutor.activeSocraticCard)}
        isCurrentStepReferenceCard={false}
        activeQuranRecitingKey={liveTutor.activeQuranRecitingKey}
        onPlayQuranAyah={liveTutor.playQuranAyah}
        onStopQuranAudio={liveTutor.stopQuranAudio}
      />

      <InteractiveCanvas
        items={liveTutor.items}
        highlightBox={liveTutor.highlightBox}
        cameraFocus={liveTutor.cameraFocus}
        isFollowingTutor={liveTutor.isFollowingTutor}
        isPaused={false}
        isBusy={liveTutor.isConnecting}
        activeQuranRecitingKey={liveTutor.activeQuranRecitingKey}
        activeSocraticCardId={liveTutor.activeSocraticCard?.id ?? null}
        isVoiceListening={liveTutor.isConnected && liveTutor.isMicActive && !liveTutor.isMicMuted}
        liveVoiceTranscript=""
        onManualCameraMove={liveTutor.onManualCameraMove}
        onSelectChoice={() => undefined}
        onRetrySocraticCard={liveTutor.retrySocraticCard}
        onPlayQuranAyah={liveTutor.playQuranAyah}
        onPlayQuranAll={liveTutor.playQuranAll}
        onStopQuranAudio={liveTutor.stopQuranAudio}
        onChangeQuranQari={liveTutor.changeQuranQari}
      />

      <div className="solvely-bottom-stack">
        {showNarratorStageEq && (
          <div
            className={`narrator-eq-stage ${liveTutor.activeQuranRecitingKey ? 'is-quran' : 'is-tutor'}`}
            role="status"
            aria-live="polite"
          >
            <span className="narrator-eq-dot" aria-hidden="true" />
            <span className="narrator-eq-name">
              {liveTutor.activeQuranRecitingKey ? 'Murattal Al-Qur’an' : 'Kak Arin'}
            </span>
            <VoiceEqualizer
              active
              mode={liveTutor.activeQuranRecitingKey ? 'quran' : 'tutor'}
              variant="stage"
            />
          </div>
        )}

        {liveTutor.error && (
          <div className="error-banner solvely-error-banner" role="alert">
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span style={{ flex: 1 }}>{liveTutor.error}</span>
            <button
              type="button"
              className="btn-icon-sm"
              onClick={liveTutor.dismissError}
              aria-label="Tutup pesan error"
            >
              <X size={14} />
            </button>
          </div>
        )}

        <LiveTutorDock
          status={liveTutor.status}
          teachingStyle={teachingStyle}
          hasActiveSocraticCard={Boolean(liveTutor.activeSocraticCard)}
          isConnected={liveTutor.isConnected}
          isConnecting={liveTutor.isConnecting}
          isMicActive={liveTutor.isMicActive}
          isMicMuted={liveTutor.isMicMuted}
          micLevel={liveTutor.micLevel}
          micNotice={liveTutor.micNotice}
          hasBoardItems={liveTutor.items.length > 0}
          isFollowingTutor={liveTutor.isFollowingTutor}
          onStartLive={() => void liveTutor.startLiveSession()}
          onStopLive={liveTutor.stopLiveSession}
          onToggleMicMute={liveTutor.toggleMicMute}
          onClearBoard={liveTutor.clearBoard}
          onFitAllBoard={liveTutor.fitAllBoard}
          onFollowTutor={liveTutor.followTutor}
        />

        <ChatInputBar
          isLoading={liveTutor.isConnecting}
          isAiSpeaking={liveTutor.isAiSpeaking}
          isSynthesizingAudio={false}
          isLiveMode
          isLiveConnected={liveTutor.isConnected}
          hasActiveLesson={liveTutor.items.length > 0}
          showSuggestions={liveTutor.items.length === 0 && !liveTutor.isConnected}
          activeSocraticCard={liveTutor.activeSocraticCard}
          voice={NOOP_VOICE_STATE}
          onSubmitPrompt={(prompt) => void liveTutor.startLiveSession(prompt)}
          onAskFollowUp={(question) => liveTutor.sendTextMessage(question)}
          onSubmitSocraticAnswer={(cardId, ans) => liveTutor.submitSocraticAnswer(cardId, ans)}
          onRevealSocraticHint={liveTutor.revealSocraticHint}
          onRevealSocraticAndContinue={liveTutor.revealSocraticAndContinue}
          onStartNewTopic={liveTutor.clearBoard}
        />
      </div>
    </main>
  );
}

export default App;
