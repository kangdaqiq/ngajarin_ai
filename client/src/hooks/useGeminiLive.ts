import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  BOARD_TOOL_DECLARATIONS,
  type BoardToolCall,
  type BoardToolExecutionResult,
} from '../tools/boardTools';
import { AudioStreamer } from '../utils/audioStreamer';
import type { WhiteboardController } from '../components/Whiteboard';

export type TutorSessionState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'drawing'
  | 'error';

export type TranscriptRole = 'user' | 'assistant' | 'board';

export interface TranscriptEntry {
  id: string;
  role: TranscriptRole;
  text: string;
  timestamp: number;
  finished: boolean;
}

export interface UseGeminiLiveOptions {
  whiteboardRef: RefObject<WhiteboardController | null>;
  wsUrl?: string;
  model?: string;
  voiceName?: string;
  systemInstruction?: string;
}

interface IncomingReadyMessage {
  type: 'ready';
  model: string;
  voiceName: string;
  sessionId?: string;
}

interface IncomingAudioMessage {
  type: 'audio';
  data: string;
  mimeType: string;
}

interface IncomingTranscriptMessage {
  type: 'transcript';
  role: 'user' | 'assistant';
  text: string;
  finished?: boolean;
}

interface IncomingInterruptedMessage {
  type: 'interrupted';
}

interface IncomingTurnCompleteMessage {
  type: 'turn_complete';
}

interface IncomingToolCallMessage {
  type: 'tool_call';
  functionCalls: BoardToolCall[];
}

interface IncomingToolCallCancellationMessage {
  type: 'tool_call_cancellation';
  ids: string[];
}

interface IncomingErrorMessage {
  type: 'error';
  message: string;
}

interface IncomingSessionClosedMessage {
  type: 'session_closed';
  reason?: string;
}

type ServerToClientMessage =
  | IncomingReadyMessage
  | IncomingAudioMessage
  | IncomingTranscriptMessage
  | IncomingInterruptedMessage
  | IncomingTurnCompleteMessage
  | IncomingToolCallMessage
  | IncomingToolCallCancellationMessage
  | IncomingErrorMessage
  | IncomingSessionClosedMessage;

const DEFAULT_WS_URL =
  (import.meta.env.VITE_WS_URL as string | undefined)?.trim() || 'ws://localhost:8080';

function summarizeBoardAction(call: BoardToolCall, result: BoardToolExecutionResult): string {
  if (!result.success) {
    return `Gagal menjalankan ${call.name}: ${result.message}`;
  }

  switch (call.name) {
    case 'generate_illustration': {
      const topic = typeof call.args.topic === 'string' ? call.args.topic : 'ilustrasi';
      const count = result.anchors?.length ?? 0;
      return `Menampilkan ilustrasi "${topic}" (${count} titik bagian siap dijelaskan)`;
    }
    case 'annotate_part': {
      const label = typeof call.args.label === 'string' ? call.args.label : 'bagian';
      return `Menandai bagian: "${label}"`;
    }
    case 'draw_sketch': {
      const mode = typeof call.args.mode === 'string' ? call.args.mode : 'freehand';
      return `Menggambar sketsa (${mode})`;
    }
    case 'write_math_formula': {
      const title = typeof call.args.title === 'string' ? call.args.title : '';
      return title ? `Merender rumus: "${title}"` : 'Merender rumus matematika (LaTeX)';
    }
    case 'write_board_point': {
      const raw = typeof call.args.text === 'string' ? call.args.text : '';
      const clean = raw.replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
      const preview = clean.length > 64 ? `${clean.slice(0, 64)}…` : clean;
      return `Menulis di papan: "${preview}"`;
    }
    case 'draw_shape_node': {
      const label = typeof call.args.label === 'string' ? call.args.label : '';
      const shape = typeof call.args.shape === 'string' ? call.args.shape : 'rectangle';
      return `Menggambar ${shape}: "${label}"`;
    }
    case 'draw_arrow': {
      const fromId = typeof call.args.fromId === 'string' ? call.args.fromId : '';
      const toId = typeof call.args.toId === 'string' ? call.args.toId : '';
      return `Menghubungkan ${fromId} → ${toId}`;
    }
    case 'highlight_focus': {
      const ids = result.elementIds?.join(', ') ?? '';
      return `Memfokuskan kamera ke: ${ids}`;
    }
    case 'clear_board':
      return 'Membersihkan papan tulis';
    default:
      return result.message;
  }
}

export function deriveApiBaseUrl(wsUrl: string): string {
  return wsUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/$/, '');
}

export interface UseGeminiLiveReturn {
  status: TutorSessionState;
  isConnected: boolean;
  isMuted: boolean;
  isSpeaking: boolean;
  micLevel: number;
  activeModel: string | null;
  apiBaseUrl: string;
  error: string | null;
  transcripts: TranscriptEntry[];
  startSession: () => Promise<void>;
  endSession: () => void;
  toggleMute: () => void;
  sendTextMessage: (text: string) => void;
  uploadImageToBoard: (file: File) => Promise<void>;
  clearTranscripts: () => void;
  dismissError: () => void;
}

export function useGeminiLive({
  whiteboardRef,
  wsUrl = DEFAULT_WS_URL,
  model,
  voiceName = 'Kore',
  systemInstruction,
}: UseGeminiLiveOptions): UseGeminiLiveReturn {
  const [status, setStatus] = useState<TutorSessionState>('idle');
  const [isConnected, setIsConnected] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const audioRef = useRef<AudioStreamer | null>(null);
  const isConnectedRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isDrawingRef = useRef(false);
  const lastLevelUpdateRef = useRef(0);

  const syncDerivedStatus = useCallback(() => {
    if (!isConnectedRef.current) return;
    if (isDrawingRef.current) {
      setStatus('drawing');
    } else if (isSpeakingRef.current) {
      setStatus('speaking');
    } else {
      setStatus('listening');
    }
  }, []);

  const appendBoardLog = useCallback((text: string) => {
    setTranscripts((prev) => [
      ...prev.slice(-49),
      {
        id: `board-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'board',
        text,
        timestamp: Date.now(),
        finished: true,
      },
    ]);
  }, []);

  const appendStreamingTranscript = useCallback(
    (role: 'user' | 'assistant', chunk: string, finished = false) => {
      if (!chunk) return;

      setTranscripts((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === role && !last.finished) {
          const needsSpace =
            last.text.length > 0 &&
            !last.text.endsWith(' ') &&
            !last.text.endsWith('\n') &&
            !chunk.startsWith(' ') &&
            !/^[.,!?;:)]/.test(chunk);
          const mergedText = needsSpace ? `${last.text} ${chunk}` : `${last.text}${chunk}`;
          return [
            ...prev.slice(0, -1),
            {
              ...last,
              text: mergedText,
              finished,
            },
          ];
        }

        return [
          ...prev.slice(-49),
          {
            id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            role,
            text: chunk.trimStart(),
            timestamp: Date.now(),
            finished,
          },
        ];
      });
    },
    []
  );

  const finalizeOpenTranscripts = useCallback(() => {
    setTranscripts((prev) =>
      prev.map((item) => (item.finished ? item : { ...item, finished: true }))
    );
  }, []);

  const sendJson = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const cleanupSession = useCallback((nextStatus: TutorSessionState = 'idle') => {
    isConnectedRef.current = false;
    isSpeakingRef.current = false;
    isDrawingRef.current = false;

    if (audioRef.current) {
      audioRef.current.dispose();
      audioRef.current = null;
    }

    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'end_session' }));
        } catch {
          // Ignore send errors during teardown
        }
      }
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }

    setIsConnected(false);
    setIsSpeaking(false);
    setMicLevel(0);
    setIsMuted(false);
    setStatus(nextStatus);
  }, []);

  const handleToolCalls = useCallback(
    async (functionCalls: BoardToolCall[]) => {
      if (functionCalls.length === 0) return;

      isDrawingRef.current = true;
      setStatus('drawing');

      const controller = whiteboardRef.current;
      const functionResponses: Array<{
        id: string;
        name: string;
        response: Record<string, unknown>;
      }> = [];

      for (const call of functionCalls) {
        if (call.name === 'generate_illustration') {
          const topic = typeof call.args.topic === 'string' ? call.args.topic : 'diagram';
          appendBoardLog(`Sedang menggambar ilustrasi "${topic}"…`);
        }

        const result: BoardToolExecutionResult = controller
          ? await controller.executeToolCall(call)
          : {
              success: false,
              message: 'Komponen papan tulis belum terpasang.',
              error: 'WHITEBOARD_UNAVAILABLE',
            };

        appendBoardLog(summarizeBoardAction(call, result));

        functionResponses.push({
          id: call.id,
          name: call.name,
          response: {
            success: result.success,
            message: result.message,
            ...(result.elementId ? { elementId: result.elementId } : {}),
            ...(result.elementIds ? { elementIds: result.elementIds } : {}),
            ...(result.anchors ? { anchors: result.anchors } : {}),
            ...(result.error ? { error: result.error } : {}),
          },
        });
      }

      // Immediately return toolResponse with matching IDs so Gemini Live never hangs
      sendJson({
        type: 'tool_response',
        functionResponses,
      });

      window.setTimeout(() => {
        isDrawingRef.current = false;
        syncDerivedStatus();
      }, 280);
    },
    [appendBoardLog, sendJson, syncDerivedStatus, whiteboardRef]
  );

  const handleServerMessage = useCallback(
    (rawEvent: MessageEvent<string>) => {
      let msg: ServerToClientMessage;
      try {
        msg = JSON.parse(rawEvent.data) as ServerToClientMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case 'ready': {
          isConnectedRef.current = true;
          setIsConnected(true);
          setActiveModel(msg.model);
          setError(null);
          setStatus('listening');

          void audioRef.current?.startCapture().catch((captureErr: unknown) => {
            const message =
              captureErr instanceof Error
                ? captureErr.message
                : 'Izin mikrofon ditolak atau perangkat audio tidak tersedia.';
            setError(`Gagal mengakses mikrofon: ${message}`);
          });
          break;
        }

        case 'audio': {
          audioRef.current?.enqueuePcm24kBase64(msg.data);
          break;
        }

        case 'transcript': {
          appendStreamingTranscript(msg.role, msg.text, Boolean(msg.finished));
          break;
        }

        case 'interrupted': {
          // User interrupted AI (barge-in): cut playback immediately
          audioRef.current?.stopPlayback();
          finalizeOpenTranscripts();
          isSpeakingRef.current = false;
          setIsSpeaking(false);
          syncDerivedStatus();
          break;
        }

        case 'turn_complete': {
          finalizeOpenTranscripts();
          break;
        }

        case 'tool_call': {
          void handleToolCalls(msg.functionCalls);
          break;
        }

        case 'tool_call_cancellation': {
          isDrawingRef.current = false;
          syncDerivedStatus();
          break;
        }

        case 'error': {
          setError(msg.message);
          if (!isConnectedRef.current) {
            cleanupSession('error');
          }
          break;
        }

        case 'session_closed': {
          if (msg.reason && isConnectedRef.current) {
            appendBoardLog(`Sesi selesai: ${msg.reason}`);
          }
          cleanupSession('idle');
          break;
        }
      }
    },
    [
      appendBoardLog,
      appendStreamingTranscript,
      cleanupSession,
      finalizeOpenTranscripts,
      handleToolCalls,
      syncDerivedStatus,
    ]
  );

  const startSession = useCallback(async () => {
    if (status === 'connecting' || isConnectedRef.current) {
      return;
    }

    setError(null);
    setStatus('connecting');

    const streamer = new AudioStreamer({
      onAudioChunk: (base64Pcm16k, level) => {
        if (isConnectedRef.current) {
          sendJson({
            type: 'audio',
            data: base64Pcm16k,
            mimeType: 'audio/pcm;rate=16000',
          });
        }
        const now = performance.now();
        if (now - lastLevelUpdateRef.current >= 70) {
          lastLevelUpdateRef.current = now;
          setMicLevel(level);
        }
      },
      onPlaybackStateChange: (playing) => {
        isSpeakingRef.current = playing;
        setIsSpeaking(playing);
        syncDerivedStatus();
      },
      onError: (audioErr) => {
        setError(`Audio error: ${audioErr.message}`);
      },
    });

    audioRef.current = streamer;

    try {
      await streamer.ensurePlaybackReady();
    } catch {
      // Playback will be resumed on next audio chunk
    }

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        sendJson({
          type: 'setup',
          config: {
            ...(model ? { model } : {}),
            voiceName,
            ...(systemInstruction ? { systemInstruction } : {}),
            tools: BOARD_TOOL_DECLARATIONS,
          },
        });
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        handleServerMessage(event);
      };

      ws.onerror = () => {
        setError(
          `Tidak dapat terhubung ke server WebSocket (${wsUrl}). Pastikan server backend sedang berjalan.`
        );
        cleanupSession('error');
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          cleanupSession('idle');
        }
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal membuka koneksi WebSocket.';
      setError(message);
      cleanupSession('error');
    }
  }, [
    cleanupSession,
    handleServerMessage,
    model,
    sendJson,
    status,
    syncDerivedStatus,
    systemInstruction,
    voiceName,
    wsUrl,
  ]);

  const endSession = useCallback(() => {
    cleanupSession('idle');
  }, [cleanupSession]);

  const toggleMute = useCallback(() => {
    const streamer = audioRef.current;
    if (!streamer) return;
    const nextMuted = !streamer.getMuted();
    streamer.setMuted(nextMuted);
    setIsMuted(nextMuted);
    if (nextMuted) {
      setMicLevel(0);
      if (isConnectedRef.current) {
        sendJson({ type: 'audio_stream_end' });
      }
    }
  }, [sendJson]);

  const sendTextMessage = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !isConnectedRef.current) return;

      audioRef.current?.stopPlayback();
      finalizeOpenTranscripts();
      appendStreamingTranscript('user', trimmed, true);
      sendJson({ type: 'text', text: trimmed });
    },
    [appendStreamingTranscript, finalizeOpenTranscripts, sendJson]
  );

  const uploadImageToBoard = useCallback(
    async (file: File) => {
      const controller = whiteboardRef.current;
      if (!controller) return;

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
        reader.readAsDataURL(file);
      });

      const dims = await new Promise<{ w: number; h: number }>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const maxSide = 540;
          const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 520, img.naturalHeight || 520));
          resolve({
            w: Math.max(240, Math.round((img.naturalWidth || 520) * scale)),
            h: Math.max(240, Math.round((img.naturalHeight || 520) * scale)),
          });
        };
        img.onerror = () => resolve({ w: 520, h: 520 });
        img.src = dataUrl;
      });

      const imageId = `user-img-${Date.now().toString(36)}`;
      controller.placeUserImage({
        aiId: imageId,
        dataUrl,
        mimeType: file.type || 'image/png',
        name: file.name,
        width: dims.w,
        height: dims.h,
        x: 340,
        y: 120,
      });

      appendBoardLog(`Gambar "${file.name}" ditempatkan di papan (id: ${imageId})`);

      if (isConnectedRef.current) {
        const commaIdx = dataUrl.indexOf(',');
        const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
        if (base64Data) {
          audioRef.current?.stopPlayback();
          finalizeOpenTranscripts();
          appendStreamingTranscript('user', `[Mengunggah gambar: ${file.name}]`, true);
          sendJson({
            type: 'image',
            data: base64Data,
            mimeType: file.type || 'image/png',
            imageId,
            prompt: `Siswa baru saja mengunggah gambar "${file.name}" ke papan tulis dengan imageId="${imageId}". Jelaskan isi gambar ini secara bertahap dan tandai masing-masing bagiannya langsung pada gambar menggunakan annotate_part (dengan estimasi rx dan ry 0..1) dan draw_sketch.`,
          });
        }
      }
    },
    [appendBoardLog, appendStreamingTranscript, finalizeOpenTranscripts, sendJson, whiteboardRef]
  );

  const clearTranscripts = useCallback(() => {
    setTranscripts([]);
  }, []);

  const dismissError = useCallback(() => {
    setError(null);
    if (status === 'error') {
      setStatus('idle');
    }
  }, [status]);

  useEffect(() => {
    return () => {
      cleanupSession('idle');
    };
  }, [cleanupSession]);

  return {
    status,
    isConnected,
    isMuted,
    isSpeaking,
    micLevel,
    activeModel,
    apiBaseUrl: deriveApiBaseUrl(wsUrl),
    error,
    transcripts,
    startSession,
    endSession,
    toggleMute,
    sendTextMessage,
    uploadImageToBoard,
    clearTranscripts,
    dismissError,
  };
}
