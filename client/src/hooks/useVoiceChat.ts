import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface ClearUtterancePayload {
  text: string;
  confidence: number;
  peakRms: number;
  wasAiSpeaking: boolean;
}

export interface UseVoiceChatOptions {
  isAiSpeaking: boolean;
  isTutorPresenting?: boolean;
  currentSubtitle: string;
  isBusy: boolean;
  isWaitingSocratic?: boolean;
  awaitingResponseTurnKey?: string | null;
  onClearUtterance: (payload: ClearUtterancePayload) => void;
  onVoiceDropped?: (payload: { text: string; reason: string }) => void;
}

export type VoiceAutoSendMode = 'idle' | 'listening' | 'waiting_more' | 'countdown';

export interface UseVoiceChatReturn {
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
  autoSendMode: VoiceAutoSendMode;
  autoListenOnTurn: boolean;
  voiceFeedbackNote: string;
  voiceError: string | null;
  toggleVoiceChat: () => Promise<void>;
  toggleAutoListenOnTurn: () => void;
  setNoiseThreshold: (value: number) => void;
  flushPendingUtterance: () => void;
  extendPendingTimer: () => void;
  discardPendingUtterance: () => void;
}

function playTurnReadyChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.06, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    // Gentle ascending D5 -> A5 chime (~180ms total)
    playTone(587.33, 0, 0.11);
    playTone(880, 0.08, 0.14);

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 400);
  } catch {
    // Ignore autoplay restriction if user hasn't interacted yet
  }
}

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

interface PendingUtteranceBuffer {
  chunks: string[];
  maxConfidence: number;
  maxPeakRms: number;
  wasAiSpeaking: boolean;
}

const PURE_FILLER_WORDS = new Set([
  'eh',
  'ee',
  'eee',
  'em',
  'emm',
  'hm',
  'hmm',
  'hmmm',
  'aa',
  'aaa',
  'ah',
  'oh',
  'uh',
  'um',
  'hah',
  'ha',
  'nah',
  'tes',
  'cek',
  'anu',
]);

// Valid 1-word greetings, answers, or commands that may safely auto-send on their own
const EXPLICIT_SHORT_COMMANDS = new Set([
  'halo',
  'hai',
  'assalamualaikum',
  'pagi',
  'siang',
  'sore',
  'malam',
  'ulangi',
  'ulang',
  'petunjuk',
  'clue',
  'hint',
  'skip',
  'lanjut',
  'lanjutkan',
  'pause',
  'stop',
  'pertama',
  'kedua',
  'ketiga',
  'satu',
  'dua',
  'tiga',
  'iya',
  'ya',
  'benar',
  'betul',
  'tidak',
  'nggak',
  'enggak',
  'bukan',
  'salah',
  'makasih',
  'terima',
  'oke',
  'siap',
]);

// Trailing conjunctions/hesitations indicating the student is pausing mid-thought -> extend wait!
const TRAILING_THINKING_WORDS = new Set([
  'karena',
  'karna',
  'sebab',
  'jadi',
  'tapi',
  'tetapi',
  'namun',
  'atau',
  'dan',
  'kalau',
  'kalo',
  'jika',
  'bila',
  'yang',
  'adalah',
  'yaitu',
  'seperti',
  'misalnya',
  'misal',
  'terus',
  'lalu',
  'kemudian',
  'supaya',
  'agar',
  'untuk',
  'dengan',
  'dari',
  'di',
  'ke',
  'pada',
  'tentang',
  'mengenai',
  'soal',
  'bahwa',
  'bahwasanya',
  'sedangkan',
  'padahal',
  'walaupun',
  'meskipun',
  'itu',
  'ini',
  'anu',
  'eh',
  'ee',
  'eee',
  'em',
  'emm',
  'hmm',
]);

const COMPLETE_AUTOSEND_MS = 2300;
const THINKING_AUTOSEND_MS = 4600;
const STRAY_NOISE_CLEAR_MS = 2200;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function tokenizeIndonesian(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function computeEchoOverlapRatio(utterance: string, aiReferenceText: string): number {
  const userTokens = tokenizeIndonesian(utterance);
  const aiTokens = tokenizeIndonesian(aiReferenceText);
  if (userTokens.length === 0 || aiTokens.length === 0) return 0;

  const aiSet = new Set(aiTokens);
  let matched = 0;
  for (const token of userTokens) {
    if (aiSet.has(token)) {
      matched += 1;
    }
  }
  return matched / userTokens.length;
}

function isLinguisticallyMeaningful(text: string, strictMode: boolean): boolean {
  const words = tokenizeIndonesian(text);
  if (words.length === 0) return false;

  if (words.length === 1 && words[0] && EXPLICIT_SHORT_COMMANDS.has(words[0])) {
    return !strictMode;
  }

  const meaningfulWords = words.filter((w) => !PURE_FILLER_WORDS.has(w));
  if (meaningfulWords.length === 0) return false;

  if (strictMode) {
    // While AI is speaking, require clear multi-word speech (>= 2 words and >= 8 chars)
    return words.length >= 2 && text.trim().length >= 8;
  }

  return meaningfulWords.length >= 1 && text.trim().length >= 3;
}

function computeSmartAutoSendPlan(
  text: string
): { mode: 'waiting_more' | 'countdown'; delayMs: number } | null {
  const words = tokenizeIndonesian(text);
  if (words.length === 0) return null;

  const nonFiller = words.filter((w) => !PURE_FILLER_WORDS.has(w));
  if (nonFiller.length === 0) return null;

  const lastWord = words[words.length - 1] ?? '';

  // Single short word: only fast-countdown if it's an explicit greeting/answer/command;
  // otherwise wait longer in case the student is starting a sentence!
  if (words.length === 1) {
    if (EXPLICIT_SHORT_COMMANDS.has(lastWord)) {
      return { mode: 'countdown', delayMs: COMPLETE_AUTOSEND_MS };
    }
    if (lastWord.length < 4) return null;
    return { mode: 'waiting_more', delayMs: THINKING_AUTOSEND_MS };
  }

  // Multi-word sentence ending with a hanging conjunction/hesitation -> give student time to think!
  if (TRAILING_THINKING_WORDS.has(lastWord)) {
    return { mode: 'waiting_more', delayMs: THINKING_AUTOSEND_MS };
  }

  // Complete natural phrase -> snappy 2.3s countdown
  return { mode: 'countdown', delayMs: COMPLETE_AUTOSEND_MS };
}

export function useVoiceChat({
  isAiSpeaking,
  isTutorPresenting = false,
  currentSubtitle,
  isBusy,
  isWaitingSocratic = false,
  awaitingResponseTurnKey = null,
  onClearUtterance,
  onVoiceDropped,
}: UseVoiceChatOptions): UseVoiceChatReturn {
  const [isEnabled, setIsEnabled] = useState(false);
  const [autoListenOnTurn, setAutoListenOnTurn] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [isMicAutoPaused, setIsMicAutoPaused] = useState(false);
  const [hasMicMeter, setHasMicMeter] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  // Default noise gate threshold (0.04..0.35); boosted automatically when AI speaks
  const [noiseThreshold, setNoiseThresholdState] = useState(0.12);
  const [pendingTranscript, setPendingTranscript] = useState('');
  const [liveInterimTranscript, setLiveInterimTranscript] = useState('');
  const [pendingFlushKey, setPendingFlushKey] = useState(0);
  const [silenceDelayMs, setSilenceDelayMs] = useState(COMPLETE_AUTOSEND_MS);
  const [autoSendMode, setAutoSendMode] = useState<VoiceAutoSendMode>('idle');
  const [voiceFeedbackNote, setVoiceFeedbackNote] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const isSupported = Boolean(getRecognitionCtor());

  const isEnabledRef = useRef(false);
  const hasUsedVoiceRef = useRef(false);
  const lastAutoOpenedTurnKeyRef = useRef<string | null>(null);
  const autoOpenTimerRef = useRef<number | null>(null);
  const hasMicAnalyserRef = useRef(false);
  const lastInterimRef = useRef('');
  const silentRestartCountRef = useRef(0);
  const stopAllRef = useRef<() => void>(() => {});
  const lastAiSpeechEndTsRef = useRef(0);
  const prevAiSpeakingRef = useRef(isAiSpeaking);
  const prevPresentingRef = useRef(isTutorPresenting || isAiSpeaking);
  const prevTurnReadyRef = useRef(false);
  const isAiSpeakingRef = useRef(isAiSpeaking);
  isAiSpeakingRef.current = isAiSpeaking;

  const isTutorPresentingRef = useRef(isTutorPresenting || isAiSpeaking);
  isTutorPresentingRef.current = isTutorPresenting || isAiSpeaking;

  const isBusyRef = useRef(isBusy);
  isBusyRef.current = isBusy;

  const isWaitingSocraticRef = useRef(isWaitingSocratic);
  isWaitingSocraticRef.current = isWaitingSocratic;

  const noiseThresholdRef = useRef(noiseThreshold);
  noiseThresholdRef.current = noiseThreshold;

  const recentAiSpeechRef = useRef<string>('');
  const onClearUtteranceRef = useRef(onClearUtterance);
  onClearUtteranceRef.current = onClearUtterance;
  const onVoiceDroppedRef = useRef(onVoiceDropped);
  onVoiceDroppedRef.current = onVoiceDropped;

  // Audio monitor refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafIdRef = useRef<number>(0);

  // Sliding window peak tracker (last 2.8 seconds of audio frames)
  const recentPeaksRef = useRef<Array<{ ts: number; rms: number; above: boolean }>>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const noteTimerRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const pendingBufferRef = useRef<PendingUtteranceBuffer>({
    chunks: [],
    maxConfidence: 0,
    maxPeakRms: 0,
    wasAiSpeaking: false,
  });

  // Record exact moment AI finishes speaking for room echo-tail cooldown
  useEffect(() => {
    if (prevAiSpeakingRef.current && !isAiSpeaking) {
      lastAiSpeechEndTsRef.current = performance.now();
    }
    prevAiSpeakingRef.current = isAiSpeaking;
  }, [isAiSpeaking]);

  // Play a gentle "ting" chime when student's Socratic speaking turn becomes active
  useEffect(() => {
    const isTurnReady =
      isEnabled &&
      isWaitingSocratic &&
      !isTutorPresenting &&
      !isAiSpeaking &&
      !isBusy &&
      !isMicAutoPaused;

    if (isTurnReady && !prevTurnReadyRef.current) {
      playTurnReadyChime();
    }
    prevTurnReadyRef.current = isTurnReady;
  }, [isAiSpeaking, isBusy, isEnabled, isMicAutoPaused, isTutorPresenting, isWaitingSocratic]);

  // Keep a rolling memory of the current + previous AI subtitle to block speaker echo bleed
  useEffect(() => {
    if (currentSubtitle.trim()) {
      recentAiSpeechRef.current = `${recentAiSpeechRef.current.slice(-260)} ${currentSubtitle}`.trim();
    }
  }, [currentSubtitle]);

  const flashNote = useCallback((note: string, durationMs = 2400) => {
    setVoiceFeedbackNote(note);
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current);
    }
    if (durationMs > 0) {
      noteTimerRef.current = window.setTimeout(() => {
        setVoiceFeedbackNote('');
      }, durationMs);
    }
  }, []);

  const getEffectiveThreshold = useCallback((speaking: boolean): number => {
    const base = noiseThresholdRef.current;
    // Raise noise gate sharply while AI speaker is active to block echo feedback
    return speaking ? Math.min(0.45, Number((base * 1.85).toFixed(3))) : base;
  }, []);

  const clearFlushTimerOnly = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

  const clearPendingBuffer = useCallback(() => {
    clearFlushTimerOnly();
    pendingBufferRef.current = {
      chunks: [],
      maxConfidence: 0,
      maxPeakRms: 0,
      wasAiSpeaking: false,
    };
    setPendingTranscript('');
    setLiveInterimTranscript('');
    setAutoSendMode('idle');
  }, [clearFlushTimerOnly]);

  const flushPendingUtterance = useCallback(() => {
    clearFlushTimerOnly();
    const buf = pendingBufferRef.current;
    const trailingInterim = lastInterimRef.current.trim();
    const parts = [...buf.chunks];
    if (trailingInterim) {
      parts.push(trailingInterim);
    }
    const combined = parts.join(' ').replace(/\s+/g, ' ').trim();
    const maxConfidence = buf.maxConfidence;
    const maxPeakRms = buf.maxPeakRms;
    const wasAiSpeaking = buf.wasAiSpeaking;

    // Immediately shut off the microphone first (single-turn hands-free: never listens during AI reply!)
    stopAllRef.current();

    if (!combined || isBusyRef.current) return;

    if (!isLinguisticallyMeaningful(combined, wasAiSpeaking)) {
      flashNote('Suara terlalu singkat/tidak jelas — diabaikan');
      return;
    }

    flashNote(
      `Terkirim: "${combined.slice(0, 44)}${combined.length > 44 ? '…' : ''}"`,
      2600
    );
    onClearUtteranceRef.current({
      text: combined,
      confidence: maxConfidence,
      peakRms: maxPeakRms,
      wasAiSpeaking,
    });
  }, [clearFlushTimerOnly, flashNote]);

  const scheduleSmartAutoSend = useCallback(
    (combinedText: string, overrideDelayMs?: number, overrideMode?: 'waiting_more' | 'countdown') => {
      clearFlushTimerOnly();
      if (!isEnabledRef.current || isBusyRef.current) return;

      const plan =
        overrideDelayMs && overrideMode
          ? { mode: overrideMode, delayMs: overrideDelayMs }
          : computeSmartAutoSendPlan(combinedText);

      if (!plan) {
        // Stray 1-word noise/filler: silently clear after 2.2s without ever sending to AI!
        setAutoSendMode('idle');
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = null;
          if (!lastInterimRef.current.trim()) {
            clearPendingBuffer();
          }
        }, STRAY_NOISE_CLEAR_MS);
        return;
      }

      setSilenceDelayMs(plan.delayMs);
      setAutoSendMode(plan.mode);
      setPendingFlushKey((k) => k + 1);

      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        if (!isEnabledRef.current || isBusyRef.current) return;
        // If student started speaking an interim word right at the boundary, don't cut them off!
        if (lastInterimRef.current.trim()) {
          return;
        }
        flushPendingUtterance();
      }, plan.delayMs);
    },
    [clearFlushTimerOnly, clearPendingBuffer, flushPendingUtterance]
  );

  const extendPendingTimer = useCallback(() => {
    const combined = pendingBufferRef.current.chunks.join(' ').replace(/\s+/g, ' ').trim();
    if (!combined) return;
    scheduleSmartAutoSend(combined, 4500, 'waiting_more');
    flashNote('Ditahan +4.5 detik — lanjutkan ucapanmu', 1800);
  }, [flashNote, scheduleSmartAutoSend]);

  const discardPendingUtterance = useCallback(() => {
    const cancelledText = [
      ...pendingBufferRef.current.chunks,
      lastInterimRef.current.trim(),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (cancelledText) {
      onVoiceDroppedRef.current?.({ text: cancelledText, reason: 'cancelled_by_student' });
    }
    stopAllRef.current();
    flashNote('Ucapan dibatalkan — mic dimatikan', 1800);
  }, [flashNote]);

  // Clear stale buffered voice text if lesson becomes busy from manual action
  useEffect(() => {
    if (isBusy) {
      clearPendingBuffer();
    }
  }, [clearPendingBuffer, isBusy]);

  const releaseMicAnalyser = useCallback(() => {
    hasMicAnalyserRef.current = false;
    setHasMicMeter(false);
    setMicLevel(0);

    if (rafIdRef.current) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
    }

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }

    if (audioCtxRef.current) {
      void audioCtxRef.current.close();
      audioCtxRef.current = null;
    }

    analyserRef.current = null;
    recentPeaksRef.current = [];
  }, []);

  const pauseRecognitionOnly = useCallback(() => {
    lastInterimRef.current = '';
    clearPendingBuffer();
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (recognitionRef.current) {
      recognitionRef.current.onresult = null;
      recognitionRef.current.onerror = null;
      recognitionRef.current.onend = null;
      try {
        recognitionRef.current.abort();
      } catch {
        // Ignore abort errors
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, [clearPendingBuffer]);

  const stopAll = useCallback(() => {
    isEnabledRef.current = false;
    silentRestartCountRef.current = 0;
    setIsEnabled(false);
    setIsMicAutoPaused(false);
    pauseRecognitionOnly();
    releaseMicAnalyser();
  }, [pauseRecognitionOnly, releaseMicAnalyser]);

  stopAllRef.current = stopAll;

  const startRecognitionLoop = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor || !isEnabledRef.current) return;

    // Avoid duplicate instances
    if (recognitionRef.current) return;

    setIsMicAutoPaused(false);
    const mobile = isMobileBrowser();
    const recognition = new Ctor();
    recognition.lang = 'id-ID';
    recognition.interimResults = true;
    // Android Chrome is much more reliable with continuous=false + instant restart onend
    recognition.continuous = !mobile;
    recognition.maxAlternatives = 1;
    lastInterimRef.current = '';

    const acceptTranscriptSegment = (transcript: string, confidence: number) => {
      const clean = transcript.trim();
      if (!clean) return;

      // Never accept speech during half-duplex auto-pause on mobile
      if (!hasMicAnalyserRef.current && isTutorPresentingRef.current) {
        return;
      }

      const aiSpeakingNow = isAiSpeakingRef.current;
      const withinEchoTail = performance.now() - lastAiSpeechEndTsRef.current < 600;
      const activeGate = getEffectiveThreshold(aiSpeakingNow);
      let peakRms = 0.5;

      // Layer 1: Hardware RMS noise gate (only when desktop AudioContext meter is active)
      if (hasMicAnalyserRef.current) {
        const now = performance.now();
        const windowSamples = recentPeaksRef.current.filter((s) => now - s.ts <= 2800);
        peakRms = windowSamples.reduce((max, s) => Math.max(max, s.rms), 0);
        const loudSamplesCount = windowSamples.filter((s) => s.above).length;
        const minLoudFrames = aiSpeakingNow ? 14 : 5;

        if (peakRms < activeGate || loudSamplesCount < minLoudFrames) {
          onVoiceDroppedRef.current?.({ text: clean, reason: 'below_noise_gate' });
          flashNote('Suara di bawah batas noise — diabaikan');
          return;
        }
      }

      // Layer 2: Speech recognition confidence check (when provided by browser > 0)
      const minConfidence = aiSpeakingNow ? 0.82 : 0.55;
      if (confidence > 0 && confidence < minConfidence) {
        onVoiceDroppedRef.current?.({ text: clean, reason: `low_confidence_${confidence.toFixed(2)}` });
        flashNote('Pengucapan kurang jelas — diabaikan');
        return;
      }

      // Layer 3: Block pure filler words if starting a fresh utterance
      if (
        pendingBufferRef.current.chunks.length === 0 &&
        !isLinguisticallyMeaningful(clean, aiSpeakingNow)
      ) {
        onVoiceDroppedRef.current?.({ text: clean, reason: 'filler_or_too_short' });
        flashNote('Suara terlalu singkat/tidak jelas — diabaikan');
        return;
      }

      // Layer 4: Self-echo blocker against AI Tutor's own spoken subtitle
      const echoOverlap = computeEchoOverlapRatio(clean, recentAiSpeechRef.current);
      if ((aiSpeakingNow || withinEchoTail) && echoOverlap >= 0.32) {
        onVoiceDroppedRef.current?.({ text: clean, reason: 'speaker_echo_blocked' });
        flashNote('Feedback speaker terblokir');
        return;
      }
      if (!aiSpeakingNow && echoOverlap >= 0.7) {
        onVoiceDroppedRef.current?.({ text: clean, reason: 'speaker_echo_blocked' });
        flashNote('Gema speaker terblokir');
        return;
      }

      // Buffer & merge chunks, then schedule Smart End-of-Turn adaptive auto-send!
      silentRestartCountRef.current = 0;
      const buf = pendingBufferRef.current;
      buf.chunks.push(clean);
      buf.maxConfidence = Math.max(buf.maxConfidence, confidence);
      buf.maxPeakRms = Math.max(buf.maxPeakRms, peakRms);
      buf.wasAiSpeaking = buf.wasAiSpeaking || aiSpeakingNow;

      const combined = buf.chunks.join(' ').replace(/\s+/g, ' ').trim();
      setPendingTranscript(combined);
      scheduleSmartAutoSend(combined);
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (!isEnabledRef.current || isBusyRef.current) return;

      let latestInterim = '';

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result) continue;

        const alt = result[0];
        const transcript = alt?.transcript?.trim() ?? '';
        if (!transcript) continue;

        if (!result.isFinal) {
          latestInterim = `${latestInterim} ${transcript}`.trim();
          continue;
        }

        lastInterimRef.current = '';
        setLiveInterimTranscript('');
        const confidence = typeof alt?.confidence === 'number' ? alt.confidence : 0;
        acceptTranscriptSegment(transcript, confidence);
      }

      if (latestInterim) {
        // Student is actively speaking -> pause auto-send timer immediately so we NEVER cut them off!
        clearFlushTimerOnly();
        setAutoSendMode('listening');
        silentRestartCountRef.current = 0;
        lastInterimRef.current = latestInterim;
        setLiveInterimTranscript(latestInterim);
        if (pendingBufferRef.current.chunks.length > 0) {
          const combinedLive = `${pendingBufferRef.current.chunks.join(' ')} ${latestInterim}`
            .replace(/\s+/g, ' ')
            .trim();
          setPendingTranscript(combinedLive);
        } else {
          flashNote(`Mendengar: "${latestInterim.slice(0, 42)}${latestInterim.length > 42 ? '…' : ''}"`, 2000);
        }
      }
    };

    recognition.onerror = (event) => {
      const code = event.error || '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceError('Izin mikrofon ditolak browser. Aktifkan izin mikrofon untuk Voice Chat.');
        stopAll();
        return;
      }
      if (code === 'audio-capture') {
        // Self-heal if AudioContext/getUserMedia locked the hardware microphone exclusively
        if (hasMicAnalyserRef.current) {
          releaseMicAnalyser();
          flashNote('Menyesuaikan mikrofon agar pengenalan suara aktif…', 2600);
        } else {
          flashNote('Mikrofon tidak terdeteksi / sedang dipakai aplikasi lain', 2800);
        }
        return;
      }
      if (code === 'network') {
        flashNote('Koneksi pengenalan suara browser terputus — mencoba ulang…', 2500);
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      setIsListening(false);

      // Rescue un-finalized interim speech on Android Chrome when recognition ends cleanly
      const rescued = lastInterimRef.current.trim();
      lastInterimRef.current = '';
      if (
        rescued &&
        isEnabledRef.current &&
        !isBusyRef.current &&
        (hasMicAnalyserRef.current || !isTutorPresentingRef.current)
      ) {
        acceptTranscriptSegment(rescued, 0);
      }

      if (!isEnabledRef.current) return;

      // While adaptive auto-send timer is still counting down, keep recognition alive
      // so the student can seamlessly continue their sentence and reset the timer!
      const maxQuietRestarts = flushTimerRef.current !== null ? 3 : 2;
      if (silentRestartCountRef.current < maxQuietRestarts) {
        silentRestartCountRef.current += 1;
        restartTimerRef.current = window.setTimeout(() => {
          if (isEnabledRef.current) {
            startRecognitionLoop();
          }
        }, 320);
        return;
      }

      if (pendingBufferRef.current.chunks.length > 0) {
        // If timer wasn't scheduled yet, trigger smart auto-send now!
        if (flushTimerRef.current === null) {
          const combined = pendingBufferRef.current.chunks.join(' ').replace(/\s+/g, ' ').trim();
          scheduleSmartAutoSend(combined);
        }
        return;
      }

      stopAll();
      flashNote('Tidak ada suara — tekan mic lagi untuk bicara', 2200);
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setIsListening(true);
    } catch {
      stopAll();
    }
  }, [clearFlushTimerOnly, flashNote, getEffectiveThreshold, releaseMicAnalyser, scheduleSmartAutoSend, stopAll]);

  // Strict speaker lock: if the tutor begins presenting/speaking while mic was left on,
  // immediately shut mic off (on BOTH desktop & mobile!) so speaker audio NEVER triggers false sends.
  useEffect(() => {
    const presenting = isTutorPresenting || isAiSpeaking;
    const justStartedPresenting = !prevPresentingRef.current && presenting;
    prevPresentingRef.current = presenting;

    if (!isEnabled) return;
    if (justStartedPresenting) {
      stopAll();
    }
  }, [isAiSpeaking, isEnabled, isTutorPresenting, stopAll]);

  const startVoiceSession = useCallback(
    async (isAutoTriggered: boolean) => {
      if (isEnabledRef.current) return;
      if (!isSupported) {
        if (!isAutoTriggered) {
          setVoiceError(
            'Browser ini belum mendukung SpeechRecognition untuk Voice Chat (gunakan Chrome/Edge).'
          );
        }
        return;
      }

      setVoiceError(null);
      silentRestartCountRef.current = 0;
      const mobile = isMobileBrowser();

      if (isAutoTriggered) {
        playTurnReadyChime();
      }

      // On mobile (especially Android Chrome), getUserMedia locks the hardware microphone
      // exclusively and starves SpeechRecognition! Let SpeechRecognition own the mic directly.
      if (mobile || !navigator.mediaDevices?.getUserMedia) {
        isEnabledRef.current = true;
        hasUsedVoiceRef.current = true;
        hasMicAnalyserRef.current = false;
        setHasMicMeter(false);
        setIsEnabled(true);
        setIsMicAutoPaused(false);
        flashNote(
          isAutoTriggered
            ? 'Giliranmu — mic aktif otomatis, silakan bicara'
            : 'Mic aktif — silakan ucapkan jawabanmu',
          2600
        );
        startRecognitionLoop();
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });

        // Guard against race if tutor started speaking while getUserMedia was resolving
        if (isTutorPresentingRef.current || isAiSpeakingRef.current || isBusyRef.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        const ctx = new AudioContext();
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.25;
        source.connect(analyser);

        mediaStreamRef.current = stream;
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
        hasMicAnalyserRef.current = true;
        setHasMicMeter(true);

        isEnabledRef.current = true;
        hasUsedVoiceRef.current = true;
        setIsEnabled(true);
        flashNote(
          isAutoTriggered
            ? 'Giliranmu — mic aktif otomatis, silakan bicara'
            : 'Voice Chat aktif — bicara jelas di atas batas noise',
          2800
        );

        const timeDomain = new Float32Array(analyser.fftSize);
        let lastUiUpdate = 0;

        const monitorLoop = () => {
          if (!isEnabledRef.current || !analyserRef.current) return;

          analyserRef.current.getFloatTimeDomainData(timeDomain);
          let sumSq = 0;
          for (let i = 0; i < timeDomain.length; i += 1) {
            const sample = timeDomain[i] ?? 0;
            sumSq += sample * sample;
          }
          const rms = Math.min(1, Math.sqrt(sumSq / timeDomain.length) * 3.2);
          const now = performance.now();
          const gate = getEffectiveThreshold(isAiSpeakingRef.current);

          recentPeaksRef.current.push({ ts: now, rms, above: rms >= gate });
          if (recentPeaksRef.current.length > 220) {
            recentPeaksRef.current = recentPeaksRef.current.filter((p) => now - p.ts <= 3000);
          }

          if (now - lastUiUpdate >= 65) {
            lastUiUpdate = now;
            setMicLevel(rms);
          }

          rafIdRef.current = window.requestAnimationFrame(monitorLoop);
        };

        rafIdRef.current = window.requestAnimationFrame(monitorLoop);
        startRecognitionLoop();
      } catch (err) {
        if (!isAutoTriggered) {
          const msg = err instanceof Error ? err.message : 'Gagal mengakses mikrofon.';
          setVoiceError(`Gagal mengaktifkan Voice Chat: ${msg}`);
        }
        stopAll();
      }
    },
    [flashNote, getEffectiveThreshold, isSupported, startRecognitionLoop, stopAll]
  );

  // Auto-open mic EXACTLY ONCE when the AI finishes asking for a student response
  // (Socratic question, probing follow-up, choice card, or casual-chat question),
  // ONLY if the student has already opted into voice in this session & Auto-Mic is ON!
  useEffect(() => {
    if (autoOpenTimerRef.current !== null) {
      window.clearTimeout(autoOpenTimerRef.current);
      autoOpenTimerRef.current = null;
    }

    if (
      !autoListenOnTurn ||
      !isSupported ||
      !hasUsedVoiceRef.current ||
      !awaitingResponseTurnKey ||
      awaitingResponseTurnKey === lastAutoOpenedTurnKeyRef.current ||
      isEnabledRef.current ||
      isAiSpeaking ||
      isTutorPresenting ||
      isBusy
    ) {
      return;
    }

    const turnKeyToClaim = awaitingResponseTurnKey;
    // Wait 650ms room echo-tail decay after AI stops speaking before opening mic!
    autoOpenTimerRef.current = window.setTimeout(() => {
      autoOpenTimerRef.current = null;
      if (
        isEnabledRef.current ||
        isAiSpeakingRef.current ||
        isTutorPresentingRef.current ||
        isBusyRef.current
      ) {
        return;
      }
      lastAutoOpenedTurnKeyRef.current = turnKeyToClaim;
      void startVoiceSession(true);
    }, 650);

    return () => {
      if (autoOpenTimerRef.current !== null) {
        window.clearTimeout(autoOpenTimerRef.current);
        autoOpenTimerRef.current = null;
      }
    };
  }, [
    autoListenOnTurn,
    awaitingResponseTurnKey,
    isAiSpeaking,
    isBusy,
    isSupported,
    isTutorPresenting,
    startVoiceSession,
  ]);

  const toggleVoiceChat = useCallback(async () => {
    if (isEnabledRef.current) {
      // Turning mic OFF while speech was captured -> send immediately + shut off mic!
      const hasCapturedSpeech =
        pendingBufferRef.current.chunks.length > 0 || lastInterimRef.current.trim().length > 0;
      if (hasCapturedSpeech) {
        flushPendingUtterance();
      } else {
        stopAll();
        setVoiceFeedbackNote('');
      }
      return;
    }

    await startVoiceSession(false);
  }, [flushPendingUtterance, startVoiceSession, stopAll]);

  const toggleAutoListenOnTurn = useCallback(() => {
    setAutoListenOnTurn((prev) => {
      const next = !prev;
      flashNote(
        next
          ? 'Auto-Mic aktif: mic otomatis menyala saat tutor meminta respon'
          : 'Auto-Mic dimatikan: tekan tombol mic manual saat ingin bicara',
        2600
      );
      return next;
    });
  }, [flashNote]);

  const setNoiseThreshold = useCallback((value: number) => {
    const clamped = Math.max(0.05, Math.min(0.32, Number(value.toFixed(2))));
    noiseThresholdRef.current = clamped;
    setNoiseThresholdState(clamped);
  }, []);

  useEffect(() => {
    return () => {
      if (noteTimerRef.current !== null) {
        window.clearTimeout(noteTimerRef.current);
      }
      if (autoOpenTimerRef.current !== null) {
        window.clearTimeout(autoOpenTimerRef.current);
      }
      stopAll();
    };
  }, [stopAll]);

  const effectiveThreshold = getEffectiveThreshold(isAiSpeaking);

  return {
    isSupported,
    isEnabled,
    isListening,
    isMicAutoPaused,
    hasMicMeter,
    micLevel,
    noiseThreshold,
    effectiveThreshold,
    isAboveThreshold: micLevel >= effectiveThreshold,
    pendingTranscript,
    liveInterimTranscript,
    pendingFlushKey,
    silenceDelayMs,
    autoSendMode,
    autoListenOnTurn,
    voiceFeedbackNote,
    voiceError,
    toggleVoiceChat,
    toggleAutoListenOnTurn,
    setNoiseThreshold,
    flushPendingUtterance,
    extendPendingTimer,
    discardPendingUtterance,
  };
}
