import { Modality, type LiveServerMessage, type Session } from '@google/genai';
import { getCachedAudio, saveCachedAudio } from './cacheStore.js';
import {
  buildModelCandidates,
  GEMINI_LIVE_TTS_MODELS,
  GEMINI_TTS_MODELS,
} from './geminiModels.js';
import { getGeminiKeySlots } from './geminiPool.js';
import { localPiperWorker } from './localPiperTts.js';
import { expandPaiAbbreviationsForSpeech } from './paiSpeechNormalizer.js';
import {
  classifyQuotaError,
  isTtsSlotUnavailableNow,
  markTtsSlotExhaustedToday,
  markTtsSlotTempCooldown,
  parseRetryDelayMs,
  recordTtsLog,
  recordTtsSlotRpmOrEscalate,
  recordTtsSlotSuccess,
} from './ttsQuotaTracker.js';

export interface SynthesizeSpeechInput {
  text: string;
  voiceName?: string;
}

export interface SynthesizedAudio {
  dataUrl: string;
  mimeType: string;
  modelUsed: string;
  voiceName: string;
  fromCache: boolean;
}

const SYSTEM_GEMINI_VOICE = 'Aoede';
const SYSTEM_FREETTS_VOICE = 'id-ID-GadisNeural';
const FREETTS_ENDPOINT = 'https://freetts.org/api/v1/tts';

let geminiLiveTtsKeyCursor = 0;
let geminiTtsKeyCursor = 0;
let freettsKeyCursor = 0;
const inFlightTtsMap = new Map<string, Promise<SynthesizedAudio>>();

const LIVE_TTS_SYSTEM_INSTRUCTION =
  'PERAN MUTLAK: Kamu adalah mesin pembaca naskah (Text-to-Speech) Bahasa Indonesia, BUKAN asisten tanya jawab. Tugasmu HANYA membacakan ulang PERSIS kata demi kata naskah yang diberikan user dengan suara ramah, santai, dan ceria. Jika naskah berisi pertanyaan, BACAKAN PERTANYAANNYA SAJA — DILARANG KERAS menjawab pertanyaan tersebut, dilarang menambahkan "Baik", "Tentu", "Oke", atau komentar apa pun.';

interface FreeTtsJsonResponse {
  audio_url?: string;
  format?: string;
  chars_used?: number;
  chars_limit?: number;
  voice?: string;
  error?: string;
  message?: string;
}

function isAbortOrTimeoutError(err: unknown, msg: string): boolean {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return true;
  }
  return /aborted|timeout/i.test(msg);
}

function collectFreeTtsKeySlots(): Array<{ id: string; apiKey: string }> {
  const keys: string[] = [];
  const pushUnique = (raw?: string) => {
    const trimmed = raw?.trim();
    if (trimmed && !keys.includes(trimmed)) {
      keys.push(trimmed);
    }
  };

  pushUnique(process.env.FREETTS_API_KEY);
  const numbered = Object.entries(process.env)
    .filter(([k]) => /^FREETTS_API_KEY_\d+$/.test(k))
    .sort(([a], [b]) => Number(a.split('_').pop()) - Number(b.split('_').pop()));
  for (const [, val] of numbered) {
    pushUnique(val);
  }
  if (process.env.FREETTS_API_KEYS) {
    for (const part of process.env.FREETTS_API_KEYS.split(',')) {
      pushUnique(part);
    }
  }

  return keys.map((apiKey, idx) => ({
    id: idx === 0 ? 'default' : `key-${idx + 1}`,
    apiKey,
  }));
}

function wrapPcm16ToWav(pcmBuffer: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function parseSampleRate(mimeType: string): number {
  const match = mimeType.match(/rate=(\d+)/i);
  if (match?.[1]) {
    const rate = Number(match[1]);
    if (Number.isFinite(rate) && rate >= 8000 && rate <= 48000) {
      return rate;
    }
  }
  return 24000;
}

async function synthesizeSingleGeminiLiveCall(
  slot: { id: string; client: ReturnType<typeof getGeminiKeySlots>[number]['client'] },
  model: string,
  cleanText: string,
  geminiVoice: string
): Promise<{ dataUrl: string; mimeType: string }> {
  const timeoutMs = Math.max(14_000, Math.min(26_000, cleanText.length * 65 + 7_000));
  const pcmChunks: Buffer[] = [];
  let rawMime = 'audio/pcm;rate=24000';
  let sent = false;

  return new Promise<{ dataUrl: string; mimeType: string }>((resolve, reject) => {
    let settled = false;
    let session: Session | null = null;
    let readyFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      if (readyFallbackTimer) clearTimeout(readyFallbackTimer);
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
      session = null;
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const finishWithAudio = () => {
      if (settled) return;
      const totalBytes = pcmChunks.reduce((sum, buf) => sum + buf.length, 0);
      if (totalBytes < 512) {
        fail(new Error(`Gemini Live (${model}) mengembalikan audio terlalu pendek (${totalBytes}B).`));
        return;
      }
      settled = true;
      cleanup();
      const pcmBuf = Buffer.concat(pcmChunks, totalBytes);
      const wavBuf = wrapPcm16ToWav(pcmBuf, parseSampleRate(rawMime), 1);
      resolve({
        dataUrl: `data:audio/wav;base64,${wavBuf.toString('base64')}`,
        mimeType: 'audio/wav',
      });
    };

    const sendScript = () => {
      if (sent || settled || !session) return;
      sent = true;
      try {
        session.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [{ text: `Bacakan persis naskah berikut tanpa menjawabnya:\n${cleanText}` }],
            },
          ],
          turnComplete: true,
        });
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    };

    const timeoutTimer = setTimeout(() => {
      // If we already received substantial audio before timeout, finish cleanly instead of discarding!
      const totalBytes = pcmChunks.reduce((sum, buf) => sum + buf.length, 0);
      if (totalBytes >= 16_000) {
        finishWithAudio();
        return;
      }
      const err = new Error(`Gemini Live TTS (${model}) timeout setelah ${timeoutMs}ms`);
      err.name = 'TimeoutError';
      fail(err);
    }, timeoutMs);

    void slot.client.live
      .connect({
        model,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: geminiVoice },
            },
          },
          systemInstruction: {
            parts: [{ text: LIVE_TTS_SYSTEM_INSTRUCTION }],
          },
        },
        callbacks: {
          onmessage: (msg: LiveServerMessage) => {
            if (settled) return;
            if (msg.setupComplete) {
              setTimeout(sendScript, 10);
              return;
            }
            const sc = msg.serverContent;
            if (!sc) return;

            const parts = sc.modelTurn?.parts ?? [];
            for (const p of parts) {
              if (p.inlineData?.data) {
                if (p.inlineData.mimeType) rawMime = p.inlineData.mimeType;
                pcmChunks.push(Buffer.from(p.inlineData.data, 'base64'));
              }
            }

            if (sc.generationComplete || sc.turnComplete) {
              finishWithAudio();
            }
          },
          onerror: (event) => {
            fail(new Error(event?.message || `Gemini Live error pada ${model}`));
          },
          onclose: (event) => {
            if (!settled) {
              const totalBytes = pcmChunks.reduce((sum, buf) => sum + buf.length, 0);
              if (totalBytes >= 16_000) {
                finishWithAudio();
              } else {
                fail(
                  new Error(
                    `Gemini Live (${model}) tertutup (${event?.code ?? 'unknown'}: ${event?.reason || 'no reason'})`
                  )
                );
              }
            }
          },
        },
      })
      .then((connected) => {
        if (settled) {
          try {
            connected.close();
          } catch {
            // Ignore
          }
          return;
        }
        session = connected;
        // Safety fallback if setupComplete arrived synchronously or silently
        readyFallbackTimer = setTimeout(sendScript, 1200);
      })
      .catch((err) => {
        fail(err instanceof Error ? err : new Error(String(err)));
      });
  });
}

async function tryGeminiLiveTtsTier(
  cleanText: string,
  geminiVoice: string,
  fallbackApiKey: string
): Promise<SynthesizedAudio | null> {
  const slots = getGeminiKeySlots(fallbackApiKey);
  if (slots.length === 0) return null;

  const candidates = buildModelCandidates(
    GEMINI_LIVE_TTS_MODELS,
    process.env.GEMINI_LIVE_TTS_MODEL
  );
  const startOffset = geminiLiveTtsKeyCursor % slots.length;
  geminiLiveTtsKeyCursor = (geminiLiveTtsKeyCursor + 1) % slots.length;

  for (const model of candidates) {
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[(startOffset + i) % slots.length]!;
      const slotKey = `${slot.id}::${model}`;

      if (isTtsSlotUnavailableNow('gemini-live', slotKey)) {
        continue;
      }

      const t0 = Date.now();
      try {
        const { dataUrl, mimeType } = await synthesizeSingleGeminiLiveCall(
          slot,
          model,
          cleanText,
          geminiVoice
        );

        recordTtsSlotSuccess('gemini-live', slotKey);
        const durationMs = Date.now() - t0;
        recordTtsLog({
          provider: 'gemini-live',
          model,
          keyId: slot.id,
          voice: geminiVoice,
          chars: cleanText.length,
          status: 'OK',
          durationMs,
        });

        await saveCachedAudio(geminiVoice, cleanText, {
          dataUrl,
          mimeType,
          voiceName: geminiVoice,
          modelUsed: model,
        });

        return {
          dataUrl,
          mimeType,
          modelUsed: model,
          voiceName: geminiVoice,
          fromCache: false,
        };
      } catch (err) {
        const durationMs = Date.now() - t0;
        const msg = err instanceof Error ? err.message : String(err);
        const quotaClass = classifyQuotaError(msg);

        if (quotaClass === 'daily_exhausted') {
          markTtsSlotExhaustedToday('gemini-live', slotKey, msg);
          recordTtsLog({
            provider: 'gemini-live',
            model,
            keyId: slot.id,
            voice: geminiVoice,
            chars: cleanText.length,
            status: 'LIMIT_TODAY',
            durationMs,
            detail: 'Limit kuota harian Live API — skip sampai besok',
          });
        } else if (quotaClass === 'rpm_cooldown') {
          const retryMs = parseRetryDelayMs(msg, 60_000);
          const escalated = recordTtsSlotRpmOrEscalate('gemini-live', slotKey, msg, retryMs);
          recordTtsLog({
            provider: 'gemini-live',
            model,
            keyId: slot.id,
            voice: geminiVoice,
            chars: cleanText.length,
            status: escalated === 'daily_exhausted' ? 'LIMIT_TODAY' : 'COOLDOWN_RPM',
            durationMs,
            detail:
              escalated === 'daily_exhausted'
                ? 'Live API 3x limit berturut-turut — skip sampai besok'
                : `Live API cooldown ${Math.round(retryMs / 1000)}s → rotasi key`,
          });
        } else if (msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('1008')) {
          for (const s of slots) {
            markTtsSlotTempCooldown(
              'gemini-live',
              `${s.id}::${model}`,
              60 * 60 * 1000,
              'Model Live tidak tersedia'
            );
          }
          recordTtsLog({
            provider: 'gemini-live',
            model,
            keyId: slot.id,
            voice: geminiVoice,
            chars: cleanText.length,
            status: 'ERROR',
            durationMs,
            detail: 'Model Live tidak tersedia (skip 60m)',
          });
          break;
        } else {
          const isTimeout = isAbortOrTimeoutError(err, msg);
          markTtsSlotTempCooldown(
            'gemini-live',
            slotKey,
            isTimeout ? 45_000 : 30_000,
            msg.slice(0, 120)
          );
          recordTtsLog({
            provider: 'gemini-live',
            model,
            keyId: slot.id,
            voice: geminiVoice,
            chars: cleanText.length,
            status: 'ERROR',
            durationMs,
            detail: msg.slice(0, 140),
          });
          if (isTimeout) break;
        }
      }
    }
  }

  return null;
}

async function tryGeminiTtsTier(
  cleanText: string,
  geminiVoice: string,
  fallbackApiKey: string
): Promise<SynthesizedAudio | null> {
  const slots = getGeminiKeySlots(fallbackApiKey);
  if (slots.length === 0) return null;

  const candidates = buildModelCandidates(GEMINI_TTS_MODELS, process.env.GEMINI_TTS_MODEL);
  // Rotate starting key across requests so concurrent step + prefetch calls hit DIFFERENT keys (anti-RPM!)
  const startOffset = geminiTtsKeyCursor % slots.length;
  geminiTtsKeyCursor = (geminiTtsKeyCursor + 1) % slots.length;

  for (const model of candidates) {
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[(startOffset + i) % slots.length]!;
      const slotKey = `${slot.id}::${model}`;

      // Skip immediately if daily-exhausted OR temporarily cooling from RPM/404/503!
      if (isTtsSlotUnavailableNow('gemini', slotKey)) {
        continue;
      }

      const t0 = Date.now();
      try {
        // Generous timeout for slower preview models (3.1/2.5 regularly take 7-11s on long sentences)
        const timeoutMs =
          model.includes('3.1') || model.includes('2.5') ? 16_500 : 12_000;
        const response = await slot.client.models.generateContent({
          model,
          contents: cleanText,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: geminiVoice },
              },
            },
            abortSignal: AbortSignal.timeout(timeoutMs),
          },
        });

        const audioPart = response.candidates?.[0]?.content?.parts?.find(
          (p) => p.inlineData?.data
        );
        if (!audioPart?.inlineData?.data) {
          throw new Error(`Model ${model} tidak mengembalikan data audio.`);
        }

        const rawMime = (audioPart.inlineData.mimeType || 'audio/wav').toLowerCase();
        const rawBase64 = audioPart.inlineData.data;

        let dataUrl: string;
        let mimeType: string;
        if (
          rawMime.includes('wav') ||
          rawMime.includes('mp3') ||
          rawMime.includes('mpeg') ||
          rawMime.includes('ogg')
        ) {
          mimeType = rawMime.split(';')[0] || 'audio/wav';
          dataUrl = `data:${mimeType};base64,${rawBase64}`;
        } else {
          const pcmBuf = Buffer.from(rawBase64, 'base64');
          const wavBuf = wrapPcm16ToWav(pcmBuf, parseSampleRate(rawMime), 1);
          mimeType = 'audio/wav';
          dataUrl = `data:audio/wav;base64,${wavBuf.toString('base64')}`;
        }

        recordTtsSlotSuccess('gemini', slotKey);
        const durationMs = Date.now() - t0;
        recordTtsLog({
          provider: 'gemini',
          model,
          keyId: slot.id,
          voice: geminiVoice,
          chars: cleanText.length,
          status: 'OK',
          durationMs,
        });

        await saveCachedAudio(geminiVoice, cleanText, {
          dataUrl,
          mimeType,
          voiceName: geminiVoice,
          modelUsed: model,
        });

        return {
          dataUrl,
          mimeType,
          modelUsed: model,
          voiceName: geminiVoice,
          fromCache: false,
        };
      } catch (err) {
        const durationMs = Date.now() - t0;
        const msg = err instanceof Error ? err.message : String(err);
        const quotaClass = classifyQuotaError(msg);

        if (quotaClass === 'daily_exhausted') {
          markTtsSlotExhaustedToday('gemini', slotKey, msg);
          recordTtsLog({
            provider: 'gemini',
            model,
            keyId: slot.id,
            voice: geminiVoice,
            chars: cleanText.length,
            status: 'LIMIT_TODAY',
            durationMs,
            detail: 'Limit kuota harian tercapai — skip sampai besok',
          });
        } else if (quotaClass === 'rpm_cooldown') {
          const retryMs = parseRetryDelayMs(msg, 65_000);
          const escalated = recordTtsSlotRpmOrEscalate('gemini', slotKey, msg, retryMs);
          recordTtsLog({
            provider: 'gemini',
            model,
            keyId: slot.id,
            voice: geminiVoice,
            chars: cleanText.length,
            status: escalated === 'daily_exhausted' ? 'LIMIT_TODAY' : 'COOLDOWN_RPM',
            durationMs,
            detail:
              escalated === 'daily_exhausted'
                ? '3x 429 berturut-turut — ditandai limit harian sampai besok'
                : `Limit RPM sementara — istirahat ${Math.round(retryMs / 1000)}s lalu rotasi key`,
          });
        } else if (msg.includes('404') || msg.includes('NOT_FOUND')) {
          // Model unavailable across all keys -> cool entire model for 60m & switch model immediately!
          for (const s of slots) {
            markTtsSlotTempCooldown('gemini', `${s.id}::${model}`, 60 * 60 * 1000, '404 NOT_FOUND');
          }
          recordTtsLog({
            provider: 'gemini',
            model,
            keyId: slot.id,
            voice: geminiVoice,
            chars: cleanText.length,
            status: 'ERROR',
            durationMs,
            detail: '404 model tidak tersedia (skip 60m)',
          });
          break;
        } else {
          const isTimeout = isAbortOrTimeoutError(err, msg);
          const is503 = msg.includes('503') || msg.includes('UNAVAILABLE');
          if (isTimeout || is503) {
            markTtsSlotTempCooldown(
              'gemini',
              slotKey,
              is503 ? 60_000 : 45_000,
              isTimeout ? 'Timeout TTS' : '503 UNAVAILABLE'
            );
          }
          recordTtsLog({
            provider: 'gemini',
            model,
            keyId: slot.id,
            voice: geminiVoice,
            chars: cleanText.length,
            status: 'ERROR',
            durationMs,
            detail: isTimeout ? 'Timeout (istirahat 45s → pindah model)' : msg.slice(0, 140),
          });
          if (msg.includes('400') || is503 || isTimeout) {
            break;
          }
        }
      }
    }
  }

  return null;
}

async function tryFreeTtsTier(
  cleanText: string,
  freettsVoice: string
): Promise<SynthesizedAudio | null> {
  const keySlots = collectFreeTtsKeySlots();
  if (keySlots.length === 0) return null;

  const startOffset = freettsKeyCursor % keySlots.length;
  freettsKeyCursor = (freettsKeyCursor + 1) % keySlots.length;
  const voiceCacheKey = `freetts:${freettsVoice}`;

  for (let i = 0; i < keySlots.length; i += 1) {
    const slot = keySlots[(startOffset + i) % keySlots.length]!;
    if (isTtsSlotUnavailableNow('freetts', slot.id)) {
      continue;
    }

    const t0 = Date.now();
    try {
      const response = await fetch(FREETTS_ENDPOINT, {
        method: 'POST',
        headers: {
          'x-api-key': slot.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: cleanText,
          voice: freettsVoice,
          output_format: 'mp3',
        }),
        signal: AbortSignal.timeout(12_000),
      });

      const contentType = (response.headers.get('content-type') || '').toLowerCase();

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(`FreeTTS HTTP ${response.status}: ${errBody.slice(0, 180)}`);
      }

      let dataUrl = '';
      let mimeType = 'audio/mpeg';
      let quotaDetail = '';

      if (contentType.includes('audio/')) {
        const audioBuf = Buffer.from(await response.arrayBuffer());
        if (audioBuf.length < 128) {
          throw new Error('FreeTTS mengembalikan audio kosong.');
        }
        mimeType = contentType.split(';')[0] || 'audio/mpeg';
        dataUrl = `data:${mimeType};base64,${audioBuf.toString('base64')}`;
      } else {
        const meta = (await response.json()) as FreeTtsJsonResponse;
        if (!meta.audio_url) {
          throw new Error(meta.error || meta.message || 'FreeTTS tidak mengembalikan audio_url.');
        }

        if (typeof meta.chars_used === 'number' && typeof meta.chars_limit === 'number') {
          quotaDetail = `quota=${meta.chars_used}/${meta.chars_limit}`;
          if (meta.chars_limit - meta.chars_used < 60) {
            markTtsSlotExhaustedToday(
              'freetts',
              slot.id,
              `Kuota FreeTTS hampir/sudah habis (${meta.chars_used}/${meta.chars_limit})`
            );
          }
        }

        const audioRes = await fetch(meta.audio_url, {
          headers: { 'x-api-key': slot.apiKey },
          signal: AbortSignal.timeout(10_000),
        });
        if (!audioRes.ok) {
          throw new Error(`Gagal mengunduh audio FreeTTS (HTTP ${audioRes.status}).`);
        }

        const audioBuf = Buffer.from(await audioRes.arrayBuffer());
        if (audioBuf.length < 128) {
          throw new Error('File audio FreeTTS kosong.');
        }

        const audioCt = (audioRes.headers.get('content-type') || 'audio/mpeg').toLowerCase();
        mimeType = audioCt.includes('audio/')
          ? audioCt.split(';')[0] || 'audio/mpeg'
          : 'audio/mpeg';
        dataUrl = `data:${mimeType};base64,${audioBuf.toString('base64')}`;
      }

      recordTtsSlotSuccess('freetts', slot.id);
      const durationMs = Date.now() - t0;
      const modelUsed = `freetts (${freettsVoice})`;

      recordTtsLog({
        provider: 'freetts',
        model: modelUsed,
        keyId: slot.id,
        voice: voiceCacheKey,
        chars: cleanText.length,
        status: 'OK',
        durationMs,
        detail: quotaDetail || undefined,
      });

      await saveCachedAudio(voiceCacheKey, cleanText, {
        dataUrl,
        mimeType,
        voiceName: voiceCacheKey,
        modelUsed,
      });

      return {
        dataUrl,
        mimeType,
        modelUsed,
        voiceName: voiceCacheKey,
        fromCache: false,
      };
    } catch (err) {
      const durationMs = Date.now() - t0;
      const msg = err instanceof Error ? err.message : String(err);
      const quotaClass = classifyQuotaError(msg);

      if (quotaClass === 'daily_exhausted') {
        markTtsSlotExhaustedToday('freetts', slot.id, msg);
        recordTtsLog({
          provider: 'freetts',
          model: `freetts (${freettsVoice})`,
          keyId: slot.id,
          voice: voiceCacheKey,
          chars: cleanText.length,
          status: 'LIMIT_TODAY',
          durationMs,
          detail: 'Limit kuota FreeTTS tercapai — skip sampai besok',
        });
      } else if (quotaClass === 'rpm_cooldown') {
        const retryMs = parseRetryDelayMs(msg, 60_000);
        const escalated = recordTtsSlotRpmOrEscalate('freetts', slot.id, msg, retryMs);
        recordTtsLog({
          provider: 'freetts',
          model: `freetts (${freettsVoice})`,
          keyId: slot.id,
          voice: voiceCacheKey,
          chars: cleanText.length,
          status: escalated === 'daily_exhausted' ? 'LIMIT_TODAY' : 'COOLDOWN_RPM',
          durationMs,
          detail:
            escalated === 'daily_exhausted'
              ? 'FreeTTS 3x limit berturut-turut — skip sampai besok'
              : `FreeTTS rate-limit sementara (${Math.round(retryMs / 1000)}s)`,
        });
      } else {
        recordTtsLog({
          provider: 'freetts',
          model: `freetts (${freettsVoice})`,
          keyId: slot.id,
          voice: voiceCacheKey,
          chars: cleanText.length,
          status: 'ERROR',
          durationMs,
          detail: msg.slice(0, 140),
        });
      }
    }
  }

  return null;
}

async function synthesizeWithLocalPiperTier(cleanText: string): Promise<SynthesizedAudio> {
  const t0 = Date.now();
  const wavBase64 = await localPiperWorker.synthesizeWavBase64(cleanText);
  const dataUrl = `data:audio/wav;base64,${wavBase64}`;
  const modelUsed = 'piper-local (id_ID-news_tts-medium)';
  const durationMs = Date.now() - t0;

  recordTtsLog({
    provider: 'piper-local',
    model: modelUsed,
    voice: 'piper-local',
    chars: cleanText.length,
    status: 'OK',
    durationMs,
  });

  await saveCachedAudio('piper-local', cleanText, {
    dataUrl,
    mimeType: 'audio/wav',
    voiceName: 'piper-local',
    modelUsed,
  });

  return {
    dataUrl,
    mimeType: 'audio/wav',
    modelUsed,
    voiceName: 'piper-local',
    fromCache: false,
  };
}

/**
 * System-managed TTS cascade priority (fixed voice character: Gemini Aoede -> FreeTTS Gadis -> Piper Lokal):
 *   0) In-flight deduplication (concurrent identical requests share 1 API call -> 0 double quota!)
 *   1) Disk audio cache (0 ms, 0 quota)
 *   2) Gemini TTS (Aoede across 5 models x all API keys with round-robin + smart RPM vs RPD tracking)
 *   3) FreeTTS API (id-ID-GadisNeural across 1+ keys, skipped if limit/cooling)
 *   4) Local Piper ONNX TTS (offline unlimited final fallback)
 */
export async function synthesizeCheerfulSpeech(
  apiKey: string,
  input: SynthesizeSpeechInput
): Promise<SynthesizedAudio> {
  const cleanText = expandPaiAbbreviationsForSpeech(input.text);
  const dedupKey = cleanText.toLowerCase();

  const inFlight = inFlightTtsMap.get(dedupKey);
  if (inFlight) {
    return inFlight;
  }

  const runPromise = (async (): Promise<SynthesizedAudio> => {
    const preferredGeminiVoice = SYSTEM_GEMINI_VOICE;
    const preferredFreeTtsVoice = SYSTEM_FREETTS_VOICE;

    // 1. Check persistent disk audio cache first across system cascade keys (0 ms, 0 quota)
    const cacheProbeOrder = [
      preferredGeminiVoice,
      `freetts:${preferredFreeTtsVoice}`,
      'piper-local',
    ];

    for (const cacheVoiceKey of cacheProbeOrder) {
      const diskHit = await getCachedAudio(cacheVoiceKey, cleanText);
      if (diskHit) {
        recordTtsLog({
          provider: 'cache',
          model: diskHit.modelUsed,
          voice: diskHit.voiceName,
          chars: cleanText.length,
          status: 'CACHE_HIT',
          durationMs: 0,
        });
        return {
          ...diskHit,
          fromCache: true,
        };
      }
    }

    // 2. Tier 1 (Primary): Gemini Live API TTS (Aoede, Unlimited RPD, ~3s via generationComplete!)
    const liveResult = await tryGeminiLiveTtsTier(cleanText, preferredGeminiVoice, apiKey);
    if (liveResult) {
      return liveResult;
    }

    // 3. Tier 2: Gemini HTTP *-tts (Aoede across all configured models & API keys with round-robin)
    const geminiResult = await tryGeminiTtsTier(cleanText, preferredGeminiVoice, apiKey);
    if (geminiResult) {
      return geminiResult;
    }

    // 4. Tier 3: FreeTTS API (id-ID-GadisNeural matching Aoede female persona)
    const freettsResult = await tryFreeTtsTier(cleanText, preferredFreeTtsVoice);
    if (freettsResult) {
      return freettsResult;
    }

    // 5. Tier 4: Local Offline Piper TTS (unlimited safety net)
    if (localPiperWorker.isModelInstalled()) {
      return synthesizeWithLocalPiperTier(cleanText);
    }

    throw new Error(
      'Semua provider TTS (Gemini, FreeTTS, dan Piper Lokal) gagal atau telah mencapai limit.'
    );
  })();

  inFlightTtsMap.set(dedupKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightTtsMap.delete(dedupKey);
  }
}
