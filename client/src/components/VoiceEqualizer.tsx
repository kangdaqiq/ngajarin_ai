import { useEffect, useRef } from 'react';
import { sampleEqualizerBars } from '../utils/audioAnalyser';

export type EqualizerVariant = 'stage' | 'pill' | 'header' | 'inline';
export type EqualizerMode = 'tutor' | 'quran';

interface VoiceEqualizerProps {
  active: boolean;
  mode?: EqualizerMode;
  variant?: EqualizerVariant;
  barCount?: number;
  label?: string;
}

const DEFAULT_BAR_COUNTS: Record<EqualizerVariant, number> = {
  stage: 13,
  pill: 7,
  header: 5,
  inline: 4,
};

// Cap DOM updates to ~30fps so mobile & desktop compositors stay ultra-light and crash-free
const FRAME_INTERVAL_MS = 33;

export function VoiceEqualizer({
  active,
  mode = 'tutor',
  variant = 'pill',
  barCount,
  label,
}: VoiceEqualizerProps) {
  const count = barCount ?? DEFAULT_BAR_COUNTS[variant];
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const levelsRef = useRef<Float32Array>(new Float32Array(count));

  if (levelsRef.current.length !== count) {
    levelsRef.current = new Float32Array(count).fill(0.14);
  }

  useEffect(() => {
    const levels = levelsRef.current;

    if (!active) {
      for (let i = 0; i < count; i += 1) {
        levels[i] = 0.14;
        const el = barRefs.current[i];
        if (el) {
          el.style.transform = 'scaleY(0.16)';
        }
      }
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      const center = (count - 1) / 2;
      for (let i = 0; i < count; i += 1) {
        const dist = center > 0 ? Math.abs(i - center) / center : 0;
        const h = (0.85 - dist * 0.45).toFixed(2);
        const el = barRefs.current[i];
        if (el) {
          el.style.transform = `scaleY(${h})`;
        }
      }
      return;
    }

    let rafId = 0;
    let lastDraw = 0;

    const tick = (now: number) => {
      if (now - lastDraw >= FRAME_INTERVAL_MS) {
        lastDraw = now;
        sampleEqualizerBars(levels, true, mode, now);
        for (let i = 0; i < count; i += 1) {
          const el = barRefs.current[i];
          if (!el) continue;
          const v = levels[i] ?? 0.14;
          el.style.transform = `scaleY(${v.toFixed(2)})`;
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [active, count, mode]);

  return (
    <span
      className={`voice-eq is-variant-${variant} is-mode-${mode} ${active ? 'is-active' : ''}`}
      aria-label={label || (mode === 'quran' ? 'Equalizer Murattal Al-Qur’an' : 'Equalizer suara Kak Arin')}
      role="img"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <span
          key={idx}
          ref={(node) => {
            barRefs.current[idx] = node;
          }}
          className="voice-eq-bar"
          style={{ transform: 'scaleY(0.16)' }}
        />
      ))}
    </span>
  );
}
