export interface AudioStreamerCallbacks {
  onAudioChunk: (base64Pcm16k: string, level: number) => void;
  onPlaybackStateChange?: (isPlaying: boolean) => void;
  onError?: (error: Error) => void;
}

const INPUT_TARGET_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const CHUNK_TARGET_SAMPLES = 1600; // 100ms at 16kHz

const WORKLET_PROCESSOR_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }
    const channel = input[0];
    if (!channel || channel.length === 0) {
      return true;
    }
    // Copy frame to transfer back to main thread
    const copy = new Float32Array(channel.length);
    copy.set(channel);
    this.port.postMessage(copy, [copy.buffer]);
    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
`;

function float32ToInt16Resampled(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number
): Int16Array {
  if (inputSampleRate === targetSampleRate) {
    const output = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, input[i] ?? 0));
      output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    return output;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Int16Array(newLength);

  for (let i = 0; i < newLength; i += 1) {
    const srcIndex = i * ratio;
    const index0 = Math.floor(srcIndex);
    const index1 = Math.min(index0 + 1, input.length - 1);
    const frac = srcIndex - index0;
    const s0 = input[index0] ?? 0;
    const s1 = input[index1] ?? s0;
    const interpolated = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, interpolated));
    output[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return output;
}

function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64Pcm24kToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const byteLength = binary.length;
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLength / 2);
  const view = new DataView(bytes.buffer);
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 0x8000;
  }
  return float32;
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i] ?? 0;
    sum += s * s;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3.5);
}

const PLAYBACK_BUCKET_SEC = 0.03;

interface ScheduledEnvelopeSegment {
  startTime: number;
  endTime: number;
  envelope: Float32Array;
}

function buildFloat32Envelope(samples: Float32Array, sampleRate: number): Float32Array {
  const framesPerBucket = Math.max(1, Math.floor(sampleRate * PLAYBACK_BUCKET_SEC));
  const bucketCount = Math.max(1, Math.ceil(samples.length / framesPerBucket));
  const envelope = new Float32Array(bucketCount);
  const stride = Math.max(1, Math.floor(framesPerBucket / 24));

  for (let b = 0; b < bucketCount; b += 1) {
    const start = b * framesPerBucket;
    const end = Math.min(samples.length, start + framesPerBucket);
    let sumSq = 0;
    let count = 0;
    for (let i = start; i < end; i += stride) {
      const s = samples[i] ?? 0;
      sumSq += s * s;
      count += 1;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    envelope[b] = Math.min(1, Math.pow(Math.min(1, rms * 4.2), 0.72));
  }

  return envelope;
}

export class AudioStreamer {
  private readonly callbacks: AudioStreamerCallbacks;

  // Capture pipeline
  private captureContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessorNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private workletBlobUrl: string | null = null;
  private pendingPcmChunks: Int16Array[] = [];
  private pendingSampleCount = 0;
  private isCapturing = false;
  private isMuted = false;

  // Playback pipeline
  private playbackContext: AudioContext | null = null;
  private playbackGainNode: GainNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private scheduledEnvelopes: ScheduledEnvelopeSegment[] = [];
  private nextPlaybackTime = 0;
  private isPlayingAudio = false;

  constructor(callbacks: AudioStreamerCallbacks) {
    this.callbacks = callbacks;
  }

  public async startCapture(): Promise<void> {
    if (this.isCapturing) return;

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

      this.mediaStream = stream;
      const context = new AudioContext({ sampleRate: INPUT_TARGET_SAMPLE_RATE });
      this.captureContext = context;
      if (context.state === 'suspended') {
        await context.resume();
      }

      const source = context.createMediaStreamSource(stream);
      this.sourceNode = source;

      const silentGain = context.createGain();
      silentGain.gain.value = 0;
      silentGain.connect(context.destination);
      this.silentGainNode = silentGain;

      this.pendingPcmChunks = [];
      this.pendingSampleCount = 0;

      if (typeof context.audioWorklet?.addModule === 'function') {
        const blob = new Blob([WORKLET_PROCESSOR_CODE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        this.workletBlobUrl = url;
        await context.audioWorklet.addModule(url);

        const worklet = new AudioWorkletNode(context, 'pcm-capture-processor');
        worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
          this.handleCapturedFrame(event.data, context.sampleRate);
        };

        source.connect(worklet);
        worklet.connect(silentGain);
        this.workletNode = worklet;
      } else {
        const processor = context.createScriptProcessor(2048, 1, 1);
        processor.onaudioprocess = (event: AudioProcessingEvent) => {
          const channelData = event.inputBuffer.getChannelData(0);
          this.handleCapturedFrame(new Float32Array(channelData), context.sampleRate);
        };
        source.connect(processor);
        processor.connect(silentGain);
        this.scriptProcessorNode = processor;
      }

      this.isCapturing = true;
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.stopCapture();
      this.callbacks.onError?.(error);
      throw error;
    }
  }

  private handleCapturedFrame(frame: Float32Array, inputSampleRate: number): void {
    if (!this.isCapturing || this.isMuted) {
      return;
    }

    const level = computeRms(frame);
    const resampled = float32ToInt16Resampled(frame, inputSampleRate, INPUT_TARGET_SAMPLE_RATE);
    this.pendingPcmChunks.push(resampled);
    this.pendingSampleCount += resampled.length;

    if (this.pendingSampleCount >= CHUNK_TARGET_SAMPLES) {
      const merged = new Int16Array(this.pendingSampleCount);
      let offset = 0;
      for (const chunk of this.pendingPcmChunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      this.pendingPcmChunks = [];
      this.pendingSampleCount = 0;

      const base64 = int16ToBase64(merged);
      this.callbacks.onAudioChunk(base64, level);
    }
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (muted) {
      this.pendingPcmChunks = [];
      this.pendingSampleCount = 0;
    }
  }

  public getMuted(): boolean {
    return this.isMuted;
  }

  public stopCapture(): void {
    this.isCapturing = false;
    this.pendingPcmChunks = [];
    this.pendingSampleCount = 0;

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }

    if (this.scriptProcessorNode) {
      this.scriptProcessorNode.onaudioprocess = null;
      this.scriptProcessorNode.disconnect();
      this.scriptProcessorNode = null;
    }

    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }

    if (this.silentGainNode) {
      this.silentGainNode.disconnect();
      this.silentGainNode = null;
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }

    if (this.captureContext) {
      void this.captureContext.close();
      this.captureContext = null;
    }

    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
  }

  public async ensurePlaybackReady(): Promise<void> {
    if (!this.playbackContext) {
      const ctx = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
      const gain = ctx.createGain();
      gain.gain.value = 1;
      gain.connect(ctx.destination);
      this.playbackContext = ctx;
      this.playbackGainNode = gain;
      this.nextPlaybackTime = 0;
    }
    if (this.playbackContext.state === 'suspended') {
      await this.playbackContext.resume();
    }
  }

  public enqueuePcm24kBase64(base64Pcm: string): void {
    if (!base64Pcm) return;

    if (!this.playbackContext || !this.playbackGainNode) {
      const ctx = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
      const gain = ctx.createGain();
      gain.gain.value = 1;
      gain.connect(ctx.destination);
      this.playbackContext = ctx;
      this.playbackGainNode = gain;
      this.nextPlaybackTime = 0;
    }

    const ctx = this.playbackContext;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const float32Samples = base64Pcm24kToFloat32(base64Pcm);
    if (float32Samples.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, float32Samples.length, OUTPUT_SAMPLE_RATE);
    audioBuffer.copyToChannel(float32Samples, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.playbackGainNode);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextPlaybackTime);
    const endAt = startAt + audioBuffer.duration;
    this.nextPlaybackTime = endAt;

    const envelopeSegment: ScheduledEnvelopeSegment = {
      startTime: startAt,
      endTime: endAt,
      envelope: buildFloat32Envelope(float32Samples, OUTPUT_SAMPLE_RATE),
    };
    this.scheduledEnvelopes.push(envelopeSegment);

    this.activeSources.add(source);
    if (!this.isPlayingAudio) {
      this.isPlayingAudio = true;
      this.callbacks.onPlaybackStateChange?.(true);
    }

    source.onended = () => {
      source.disconnect();
      this.activeSources.delete(source);
      const segIdx = this.scheduledEnvelopes.indexOf(envelopeSegment);
      if (segIdx >= 0) {
        this.scheduledEnvelopes.splice(segIdx, 1);
      }
      if (this.activeSources.size === 0) {
        this.isPlayingAudio = false;
        this.scheduledEnvelopes = [];
        this.callbacks.onPlaybackStateChange?.(false);
      }
    };

    source.start(startAt);
  }

  /**
   * Returns sample-accurate RMS amplitude (0..1) of the currently playing 24kHz Live audio,
   * or null if no audio is actively playing.
   */
  public getCurrentPlaybackLevel(): number | null {
    if (!this.isPlayingAudio || !this.playbackContext || this.scheduledEnvelopes.length === 0) {
      return null;
    }
    const t = this.playbackContext.currentTime;
    for (let i = 0; i < this.scheduledEnvelopes.length; i += 1) {
      const seg = this.scheduledEnvelopes[i];
      if (!seg) continue;
      if (t >= seg.startTime && t <= seg.endTime) {
        const idx = Math.floor((t - seg.startTime) / PLAYBACK_BUCKET_SEC);
        const clamped = Math.max(0, Math.min(seg.envelope.length - 1, idx));
        return seg.envelope[clamped] ?? 0;
      }
    }
    return 0.08;
  }

  /**
   * Instant stop for barge-in (when user interrupts AI mid-sentence).
   */
  public stopPlayback(): void {
    for (const source of this.activeSources) {
      source.onended = null;
      try {
        source.stop(0);
      } catch {
        // Ignore if source already ended
      }
      source.disconnect();
    }
    this.activeSources.clear();
    this.scheduledEnvelopes = [];
    this.nextPlaybackTime = 0;

    if (this.isPlayingAudio) {
      this.isPlayingAudio = false;
      this.callbacks.onPlaybackStateChange?.(false);
    }
  }

  public dispose(): void {
    this.stopCapture();
    this.stopPlayback();

    if (this.playbackGainNode) {
      this.playbackGainNode.disconnect();
      this.playbackGainNode = null;
    }

    if (this.playbackContext) {
      void this.playbackContext.close();
      this.playbackContext = null;
    }
  }
}
