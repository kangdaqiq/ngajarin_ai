import { ThinkingLevel, type ThinkingConfig } from '@google/genai';

/**
 * Multi-generation Gemini text & lesson auto-switch pool.
 * Ordered fastest & most reliable first, spanning Gemini 3.x, 3.1, 3.5, 3.6, 3.7, 3.8, and 2.5
 * so each model provides an independent quota bucket alongside multi-key rotation.
 */
export const GEMINI_LESSON_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.1-pro-preview',
  'gemini-2.5-pro',
] as const;

/**
 * Ultra-fast classification / cache-matching / vision pool.
 */
export const GEMINI_FAST_UTILITY_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview',
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
] as const;

/**
 * Deeper pedagogical reasoning pool (Socratic evaluation, nuanced khilafiyah/critical debates,
 * context-aware turn routing). Prefers full Flash models with LOW thinking before Flash-Lite fallback.
 */
export const GEMINI_REASONING_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite-preview',
  'gemini-2.5-flash',
  'gemini-3.1-pro-preview',
] as const;

/**
 * High-detail SVG diagram generation pool (Tier-3 fallback).
 */
export const GEMINI_SVG_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-3.1-pro-preview',
  'gemini-2.5-pro',
] as const;

/**
 * Unlimited-RPD Gemini Live API models (WebSocket bidiGenerateContent) used as Tier-1 Aoede TTS.
 * Verified verbatim reading with generationComplete in ~2.9–6.5s!
 */
export const GEMINI_LIVE_TTS_MODELS = [
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-2.5-flash-native-audio-latest',
  'gemini-4-live',
  'gemini-3.8-live',
] as const;

/**
 * All available Gemini native HTTP TTS models across 3.8, 3.1, and 2.5 generations (Tier-2 fallback).
 */
export const GEMINI_TTS_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-3.1-flash-tts-preview',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
] as const;

/**
 * Native raster image generation models (optional paid Tier-1).
 */
export const GEMINI_RASTER_IMAGE_MODELS = [
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
  'gemini-3.1-flash-image-preview',
  'gemini-2.5-flash-image',
  'gemini-3-pro-image',
  'gemini-3-pro-image-preview',
] as const;

/**
 * Prepends an optional comma-separated env override (e.g. GEMINI_LESSON_MODEL) while deduplicating.
 */
export function buildModelCandidates(
  defaults: readonly string[],
  envOverride?: string
): string[] {
  const result: string[] = [];
  const pushUnique = (name: string) => {
    const clean = name.trim();
    if (clean && !result.includes(clean)) {
      result.push(clean);
    }
  };

  if (envOverride) {
    for (const part of envOverride.split(',')) {
      pushUnique(part);
    }
  }
  for (const model of defaults) {
    pushUnique(model);
  }
  return result;
}

/**
 * Returns a model-compatible thinkingConfig so auto-switching across Gemini 2.5, 3.1, 3.5, 3.6,
 * 3.7, 3.8, and Pro models never fails with 400 INVALID_ARGUMENT.
 */
export function getThinkingConfigForModel(
  model: string,
  preferred: 'minimal' | 'low' = 'minimal'
): ThinkingConfig | undefined {
  const lower = model.toLowerCase();

  // Gemini 2.5 & generic -latest aliases do not accept ThinkingLevel enum values
  if (lower.includes('2.5') || lower.endsWith('-latest')) {
    return undefined;
  }

  // Gemini 3.7, 3.8, and Pro models reject ThinkingLevel.MINIMAL (require LOW or higher)
  if (
    lower.includes('3.7') ||
    lower.includes('3.8') ||
    lower.includes('-pro')
  ) {
    return { thinkingLevel: ThinkingLevel.LOW };
  }

  return {
    thinkingLevel: preferred === 'low' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
  };
}
