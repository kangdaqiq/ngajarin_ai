import { useState } from 'react';
import {
  AlertCircle,
  Brain,
  Mic,
  MicOff,
  X,
  Zap,
} from 'lucide-react';
import { InteractiveCanvas } from './components/InteractiveCanvas';
import { FloatingReferenceDock } from './components/FloatingReferenceDock';
import { SubtitleOverlay } from './components/SubtitleOverlay';
import { ChatInputBar } from './components/ChatInputBar';
import { useLessonPlayer } from './hooks/useLessonPlayer';
import { useVoiceChat } from './hooks/useVoiceChat';
import type { DiagramCanvasItem, QuranAyahCanvasItem, TeachingStyle } from './types/lesson';

function resolveApiBaseUrl(): string {
  const explicitApi = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (explicitApi) {
    return explicitApi.replace(/\/$/, '');
  }
  // When accessed via a public/LAN host (e.g. https://tutorku.jagattech.my.id),
  // use same-origin /api so Vite proxies cleanly to backend :8081 without Mixed Content errors.
  if (
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    return '';
  }
  const wsUrl = (import.meta.env.VITE_WS_URL as string | undefined)?.trim() || 'ws://localhost:8081';
  return wsUrl
    .replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://')
    .replace(/\/$/, '');
}

const API_BASE_URL = resolveApiBaseUrl();

export function App() {
  const [teachingStyle, setTeachingStyle] = useState<TeachingStyle>('socratic');

  const lesson = useLessonPlayer({
    apiBaseUrl: API_BASE_URL,
    voiceName: 'auto',
    teachingStyle,
  });

  const isEvaluatingSocratic = Boolean(lesson.activeSocraticCard?.isEvaluating);
  const isTutorPresenting =
    lesson.isAiSpeaking ||
    lesson.isSynthesizingAudio ||
    (lesson.isPlaying && !lesson.isPaused && !lesson.isWaitingSocratic && !lesson.isWaitingChoice);

  const voiceChat = useVoiceChat({
    isAiSpeaking: lesson.isAiSpeaking,
    isTutorPresenting,
    currentSubtitle: lesson.subtitle,
    isBusy: lesson.isLoadingLesson || lesson.isProcessingVoice || isEvaluatingSocratic,
    isWaitingSocratic: lesson.isWaitingSocratic,
    awaitingResponseTurnKey: lesson.awaitingResponseTurnKey,
    onClearUtterance: (payload) => {
      void lesson.handleVoiceUtterance(payload.text, payload.wasAiSpeaking);
    },
    onVoiceDropped: (payload) => {
      lesson.logVoiceDropped(payload.text, payload.reason);
    },
  });

  const activeError = voiceChat.voiceError || lesson.error;
  const liveVoicePreview = voiceChat.pendingTranscript || voiceChat.liveInterimTranscript;

  const latestQuranCard =
    [...lesson.items]
      .reverse()
      .find((i): i is QuranAyahCanvasItem => i.kind === 'quran_ayah' && i.status === 'ready') ??
    null;

  const latestDiagramCard =
    [...lesson.items]
      .reverse()
      .find((i): i is DiagramCanvasItem => i.kind === 'diagram' && i.status === 'ready') ?? null;

  const activeReferenceContext = lesson.activeSocraticCard
    ? `${lesson.activeSocraticCard.question} ${
        lesson.activeSocraticCard.attempts[lesson.activeSocraticCard.attempts.length - 1]
          ?.probingQuestion || ''
      }`
    : lesson.subtitle;

  const isCurrentStepReferenceCard =
    lesson.currentStepActionType === 'quran_ayah' ||
    lesson.currentStepActionType === 'generate_diagram';

  const handleToggleVoice = () => {
    if (!voiceChat.isEnabled && lesson.isPlaying && !lesson.isPaused && !lesson.isWaitingSocratic && !lesson.isWaitingChoice) {
      lesson.togglePlayPause();
    }
    void voiceChat.toggleVoiceChat();
  };

  return (
    <main className="app-shell">
      <header className="top-status-bar" aria-label="Status NgajarIn - Whiteboard AI Tutor">
        <div className="brand-chip" title="NgajarIn - Whiteboard AI Tutor">
          <span className="brand-dot" />
          <span>
            Ngajar<span className="brand-accent">In</span>
          </span>
        </div>

        <nav className="mode-switcher" aria-label="Pilih gaya belajar">
          <button
            type="button"
            className={`mode-tab ${teachingStyle === 'socratic' ? 'is-active' : ''}`}
            onClick={() => setTeachingStyle('socratic')}
            title="Mode Socratic: memancing prediksi, pertanyaan balik, dan petunjuk bertingkat"
          >
            <Brain size={14} />
            <span>Socratic</span>
          </button>
          <button
            type="button"
            className={`mode-tab ${teachingStyle === 'direct' ? 'is-active' : ''}`}
            onClick={() => setTeachingStyle('direct')}
            title="Mode Langsung: penjelasan cepat langkah demi langkah"
          >
            <Zap size={14} />
            <span>Langsung</span>
          </button>
        </nav>

        <button
          type="button"
          className={`voice-chat-toggle ${voiceChat.isEnabled ? 'is-on' : ''}`}
          onClick={handleToggleVoice}
          disabled={!voiceChat.isSupported}
          title={
            voiceChat.isEnabled
              ? 'Matikan mikrofon'
              : 'Aktifkan Voice Chat (otomatis ON kembali saat tutor meminta respon)'
          }
        >
          {voiceChat.isEnabled ? <Mic size={14} /> : <MicOff size={14} />}
          <span>{voiceChat.isEnabled ? 'Voice ON' : 'Voice Chat'}</span>
        </button>

        {voiceChat.isSupported && (
          <button
            type="button"
            className={`voice-auto-toggle ${voiceChat.autoListenOnTurn ? 'is-on' : ''}`}
            onClick={voiceChat.toggleAutoListenOnTurn}
            title={
              voiceChat.autoListenOnTurn
                ? 'Auto-Mic ON: mic otomatis menyala saat tutor selesai bertanya (klik untuk matikan)'
                : 'Auto-Mic OFF: tekan mic manual setiap kali ingin bicara (klik untuk aktifkan)'
            }
          >
            <span>{voiceChat.autoListenOnTurn ? 'Auto-Mic ON' : 'Auto-Mic OFF'}</span>
          </button>
        )}

        <div className="status-indicator" role="status" aria-live="polite">
          <span
            className={`status-pulse ${
              activeError
                ? 'error'
                : lesson.isLoadingLesson || lesson.isProcessingVoice || isEvaluatingSocratic
                  ? 'connecting'
                  : lesson.isSynthesizingAudio
                    ? 'synthesizing'
                    : lesson.isAiSpeaking
                      ? 'speaking'
                      : lesson.isWaitingSocratic
                        ? 'drawing'
                        : 'listening'
            }`}
          />
          <span>
            {lesson.isLoadingLesson
              ? 'Menyusun rencana papan tulis…'
              : lesson.isProcessingVoice
                ? 'Memahami pertanyaanmu…'
                : isEvaluatingSocratic
                  ? 'Menyimak penalaranmu…'
                  : lesson.isSynthesizingAudio
                    ? 'Menyiapkan suara tutor…'
                    : lesson.isAiSpeaking
                      ? 'Tutor sedang menjelaskan…'
                      : lesson.isWaitingSocratic
                        ? 'Menunggu penalaranmu…'
                        : lesson.topicTitle || 'Siap mengasah nalar bareng'}
          </span>
        </div>
      </header>

      <FloatingReferenceDock
        quranCard={latestQuranCard}
        diagramCard={latestDiagramCard}
        activeContextText={activeReferenceContext}
        isWaitingSocratic={lesson.isWaitingSocratic}
        isCurrentStepReferenceCard={isCurrentStepReferenceCard}
        activeQuranRecitingKey={lesson.activeQuranRecitingKey}
        onPlayQuranAyah={lesson.playQuranAyah}
        onStopQuranAudio={lesson.stopQuranAudio}
      />

      <InteractiveCanvas
        items={lesson.items}
        highlightBox={lesson.highlightBox}
        cameraFocus={lesson.cameraFocus}
        isFollowingTutor={lesson.isFollowingTutor}
        isPaused={lesson.isPaused}
        isBusy={lesson.isLoadingLesson}
        activeQuranRecitingKey={lesson.activeQuranRecitingKey}
        activeSocraticCardId={lesson.activeSocraticCard?.id ?? null}
        isVoiceListening={voiceChat.isEnabled && voiceChat.isListening && !voiceChat.isMicAutoPaused}
        liveVoiceTranscript={liveVoicePreview}
        onManualCameraMove={lesson.onManualCameraMove}
        onSelectChoice={(cardId, opt) => void lesson.selectChoiceOption(cardId, opt)}
        onRetrySocraticCard={lesson.retrySocraticCard}
        onPlayQuranAyah={lesson.playQuranAyah}
        onPlayQuranAll={lesson.playQuranAll}
        onStopQuranAudio={lesson.stopQuranAudio}
        onChangeQuranQari={lesson.changeQuranQari}
      />

      <div className="solvely-bottom-stack">
        {activeError && (
          <div className="error-banner solvely-error-banner" role="alert">
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span style={{ flex: 1 }}>{activeError}</span>
            <button
              type="button"
              className="btn-icon-sm"
              onClick={lesson.dismissError}
              aria-label="Tutup pesan error"
            >
              <X size={14} />
            </button>
          </div>
        )}

        <SubtitleOverlay
          subtitle={lesson.subtitle}
          archetype={lesson.archetype}
          isFromCache={lesson.isFromCache}
          currentStepNumber={lesson.currentStepNumber}
          totalSteps={lesson.totalSteps}
          isLoadingLesson={lesson.isLoadingLesson}
          isSynthesizingAudio={lesson.isSynthesizingAudio}
          isProcessingVoice={lesson.isProcessingVoice}
          isEvaluatingSocratic={isEvaluatingSocratic}
          isAiSpeaking={lesson.isAiSpeaking}
          isPlaying={lesson.isPlaying}
          isPaused={lesson.isPaused}
          isWaitingChoice={lesson.isWaitingChoice}
          isWaitingSocratic={lesson.isWaitingSocratic}
          thinkingStage={lesson.thinkingStage}
          isFollowingTutor={lesson.isFollowingTutor}
          isSpeechMuted={lesson.isSpeechMuted}
          playbackSpeed={lesson.playbackSpeed}
          onPrevStep={lesson.prevStep}
          onReplayStep={lesson.replayCurrentStep}
          onTogglePlayPause={lesson.togglePlayPause}
          onSkipStep={lesson.skipStep}
          onFitAllBoard={lesson.fitAllBoard}
          onFollowTutor={lesson.followTutor}
          onToggleSpeed={lesson.toggleSpeed}
          onToggleSpeechMute={lesson.toggleSpeechMute}
          onRegenerateTopic={() => void lesson.regenerateCurrentTopic()}
          onResetCanvas={lesson.resetCanvas}
          onSubmitFeedback={lesson.submitStudentFeedback}
        />

        <ChatInputBar
          isLoading={lesson.isLoadingLesson || lesson.isProcessingVoice}
          isAiSpeaking={lesson.isAiSpeaking}
          isSynthesizingAudio={lesson.isSynthesizingAudio}
          hasActiveLesson={lesson.items.length > 0}
          showSuggestions={lesson.items.length === 0}
          activeSocraticCard={lesson.activeSocraticCard}
          voice={{
            isSupported: voiceChat.isSupported,
            isEnabled: voiceChat.isEnabled,
            isListening: voiceChat.isListening,
            isMicAutoPaused: voiceChat.isMicAutoPaused,
            hasMicMeter: voiceChat.hasMicMeter,
            micLevel: voiceChat.micLevel,
            noiseThreshold: voiceChat.noiseThreshold,
            effectiveThreshold: voiceChat.effectiveThreshold,
            isAboveThreshold: voiceChat.isAboveThreshold,
            pendingTranscript: voiceChat.pendingTranscript,
            liveInterimTranscript: voiceChat.liveInterimTranscript,
            pendingFlushKey: voiceChat.pendingFlushKey,
            silenceDelayMs: voiceChat.silenceDelayMs,
            autoSendMode: voiceChat.autoSendMode,
            voiceFeedbackNote: voiceChat.voiceFeedbackNote,
            onToggleVoiceChat: handleToggleVoice,
            onChangeNoiseThreshold: voiceChat.setNoiseThreshold,
            onFlushPending: voiceChat.flushPendingUtterance,
            onExtendPending: voiceChat.extendPendingTimer,
            onDiscardPending: voiceChat.discardPendingUtterance,
          }}
          onSubmitPrompt={(prompt) => void lesson.startTopic(prompt)}
          onAskFollowUp={(question) => void lesson.askTextFollowUp(question)}
          onSubmitSocraticAnswer={(_cardId, ans) => void lesson.askTextFollowUp(ans)}
          onRevealSocraticHint={lesson.revealSocraticHint}
          onRevealSocraticAndContinue={lesson.revealSocraticAndContinue}
          onStartNewTopic={lesson.resetCanvas}
        />
      </div>
    </main>
  );
}

export default App;
