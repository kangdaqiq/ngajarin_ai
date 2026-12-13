/**
 * Crash-free, zero-AudioContext real-time speech amplitude analyser.
 *
 * Instead of hijacking <audio> via AudioContext.createMediaElementSource() (which can
 * trigger Chromium media/GPU renderer crashes or mute mobile browsers when suspended),
 * this module keeps HTMLAudioElement playback 100% native and untouched.
 *
 * For WAV data URLs (Gemini Live Aoede TTS & Piper), it parses the 16-bit PCM payload
 * in pure JS (<1ms) into a compact 30ms-bucket RMS envelope and tracks `audio.currentTime`
 * so the equalizer reacts authentically to every syllable, emphasis, and breath pause!
 */

const BUCKET_MS = 30;
const MAX_DECODE_BYTES = 4 * 1024 * 1024; // Safety cap at 4MB

interface TrackedAudioState {
  audio: HTMLAudioElement;
  envelope: Float32Array | null;
  bucketSec: number;
}

let activeTracked: TrackedAudioState | null = null;
let liveAudioLevelProvider: (() => number | null) | null = null;

/**
 * Registers a sample-accurate live PCM playback level provider (used by Mode Live Tutor).
 */
export function setLiveAudioLevelProvider(provider: (() => number | null) | null): void {
  liveAudioLevelProvider = provider;
}

/**
 * Extracts a compact normalized RMS amplitude envelope (0..1 per 30ms bucket)
 * directly from a `data:audio/wav;base64,...` URL without Web Audio API.
 */
function buildWavEnvelopeFromDataUrl(src: string): Float32Array | null {
  try {
    if (!src.startsWith('data:audio/wav')) return null;
    const commaIdx = src.indexOf(',');
    if (commaIdx < 0) return null;
    const b64 = src.slice(commaIdx + 1);
    const approxBytes = Math.floor((b64.length * 3) / 4);
    if (approxBytes < 64 || approxBytes > MAX_DECODE_BYTES) return null;

    const binary = window.atob(b64);
    const len = binary.length;
    if (len < 44) return null;

    // Verify RIFF/WAVE header
    if (
      binary.charCodeAt(0) !== 0x52 || // R
      binary.charCodeAt(1) !== 0x49 || // I
      binary.charCodeAt(2) !== 0x46 || // F
      binary.charCodeAt(3) !== 0x46    // F
    ) {
      return null;
    }

    const readU16 = (off: number) =>
      binary.charCodeAt(off) | (binary.charCodeAt(off + 1) << 8);
    const readU32 = (off: number) =>
      (binary.charCodeAt(off) |
        (binary.charCodeAt(off + 1) << 8) |
        (binary.charCodeAt(off + 2) << 16) |
        (binary.charCodeAt(off + 3) << 24)) >>>
      0;

    // Walk RIFF chunks safely to find 'fmt ' and 'data'
    let offset = 12;
    let sampleRate = 24000;
    let numChannels = 1;
    let bitsPerSample = 16;
    let dataOffset = -1;
    let dataSize = 0;

    while (offset + 8 <= len) {
      const id = binary.slice(offset, offset + 4);
      const chunkSize = readU32(offset + 4);
      const bodyStart = offset + 8;
      if (id === 'fmt ' && bodyStart + 16 <= len) {
        numChannels = Math.max(1, readU16(bodyStart + 2));
        sampleRate = Math.max(8000, readU32(bodyStart + 4));
        bitsPerSample = readU16(bodyStart + 14) || 16;
      } else if (id === 'data') {
        dataOffset = bodyStart;
        dataSize = Math.min(chunkSize, len - bodyStart);
        break;
      }
      offset = bodyStart + chunkSize + (chunkSize & 1);
    }

    if (dataOffset < 0 || dataSize < 32 || bitsPerSample !== 16) return null;

    const bytesPerFrame = numChannels * 2;
    const totalFrames = Math.floor(dataSize / bytesPerFrame);
    const framesPerBucket = Math.max(1, Math.floor((sampleRate * BUCKET_MS) / 1000));
    const bucketCount = Math.max(1, Math.ceil(totalFrames / framesPerBucket));
    const envelope = new Float32Array(bucketCount);

    // Subsample every 4th frame inside each 30ms bucket for ultra-fast (<1ms) analysis
    const stride = Math.max(1, Math.floor(framesPerBucket / 24));
    let maxRms = 0.01;

    for (let b = 0; b < bucketCount; b += 1) {
      const startFrame = b * framesPerBucket;
      const endFrame = Math.min(totalFrames, startFrame + framesPerBucket);
      let sumSq = 0;
      let n = 0;

      for (let f = startFrame; f < endFrame; f += stride) {
        const pos = dataOffset + f * bytesPerFrame;
        let sample = binary.charCodeAt(pos) | (binary.charCodeAt(pos + 1) << 8);
        if (sample >= 0x8000) sample -= 0x10000;
        const norm = sample / 32768;
        sumSq += norm * norm;
        n += 1;
      }

      const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
      envelope[b] = rms;
      if (rms > maxRms) maxRms = rms;
    }

    // Normalize relative to clip peak with gentle dynamic compression
    const gain = 1 / Math.max(0.08, maxRms);
    for (let b = 0; b < bucketCount; b += 1) {
      const v = Math.min(1, envelope[b]! * gain);
      envelope[b] = Math.pow(v, 0.72);
    }

    return envelope;
  } catch {
    return null;
  }
}

/**
 * Registers a playing HTMLAudioElement for lightweight pure-JS amplitude tracking.
 * Never mutates or intercepts the audio element's playback pipeline.
 */
export function attachAudioElementToAnalyser(audio: HTMLAudioElement): void {
  const envelope = buildWavEnvelopeFromDataUrl(audio.src);
  activeTracked = {
    audio,
    envelope,
    bucketSec: BUCKET_MS / 1000,
  };
}

/**
 * Clears tracked audio reference once playback stops or completes.
 */
export function detachAudioElementFromAnalyser(audio: HTMLAudioElement | null): void {
  if (!audio) return;
  if (activeTracked?.audio === audio) {
    activeTracked = null;
  }
}

/**
 * Samples normalized equalizer bar levels (0.14 .. 1.0) into `out`.
 * Uses real WAV PCM amplitude indexed by `audio.currentTime` when available,
 * and falls back cleanly to a natural cadence envelope for MP3/Quran/browser TTS.
 */
export function sampleEqualizerBars(
  out: Float32Array,
  isSpeaking: boolean,
  mode: 'tutor' | 'quran',
  timeMs: number
): void {
  const count = out.length;
  if (count === 0) return;

  const restLevel = 0.14;
  if (!isSpeaking) {
    for (let i = 0; i < count; i += 1) {
      out[i] = out[i]! + (restLevel - out[i]!) * 0.3;
    }
    return;
  }

  const t = timeMs * 0.001;
  let energy: number | null = null;

  if (mode === 'tutor' && liveAudioLevelProvider) {
    const liveLevel = liveAudioLevelProvider();
    if (liveLevel !== null) {
      energy = Math.max(0, Math.min(1, liveLevel));
    }
  }

  if (
    energy === null &&
    activeTracked &&
    activeTracked.envelope &&
    !activeTracked.audio.paused &&
    !activeTracked.audio.ended
  ) {
    const idx = Math.floor(activeTracked.audio.currentTime / activeTracked.bucketSec);
    if (idx >= 0 && idx < activeTracked.envelope.length) {
      energy = activeTracked.envelope[idx] ?? 0;
    }
  }

  const center = (count - 1) / 2;
  const pace = mode === 'quran' ? 0.72 : 1.05;

  if (energy !== null) {
    // True speech amplitude envelope distributed organically across symmetric frequency bars
    for (let i = 0; i < count; i += 1) {
      const dist = center > 0 ? Math.abs(i - center) / center : 0;
      const arch = 1 - dist * 0.38;
      const bandTexture =
        0.72 +
        0.18 * Math.sin(t * 11.5 + i * 1.15) +
        0.1 * Math.cos(t * 17.2 - i * 0.8);
      const target =
        energy < 0.05
          ? 0.14
          : Math.max(0.16, Math.min(1, 0.14 + energy * arch * bandTexture * 0.96));
      const prev = out[i] ?? restLevel;
      const alpha = target > prev ? 0.58 : 0.28;
      out[i] = prev + (target - prev) * alpha;
    }
    return;
  }

  // Organic cadence fallback (for MP3, cross-origin Murattal Qari, or speechSynthesis)
  const phraseEnvelope =
    0.58 +
    0.24 * Math.sin(t * 2.2 * pace) +
    0.18 * Math.sin(t * 5.1 * pace + 1.1);

  for (let i = 0; i < count; i += 1) {
    const dist = center > 0 ? Math.abs(i - center) / center : 0;
    const arch = 1 - dist * 0.36;
    const wave =
      0.52 +
      0.3 * Math.sin(t * 7.4 * pace + i * 0.95) +
      0.18 * Math.cos(t * 11.2 * pace - i * 1.25);
    const target = Math.max(0.16, Math.min(0.95, 0.15 + wave * phraseEnvelope * arch * 0.84));
    const prev = out[i] ?? restLevel;
    out[i] = prev + (target - prev) * 0.32;
  }
}
