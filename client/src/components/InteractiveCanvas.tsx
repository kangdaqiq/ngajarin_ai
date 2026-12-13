import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import type {
  ActiveHighlightBox,
  CameraFocus,
  CanvasBoardItem,
  ChoiceOption,
} from '../types/lesson';
import { HandwritingText } from './HandwritingText';
import { DiagramCard } from './DiagramCard';
import { MathCard } from './MathCard';
import { BoardTable } from './BoardTable';
import { QuranAyahCard } from './QuranAyahCard';
import { QuizCardWidget } from './QuizCardWidget';
import { SocraticPromptCard } from './SocraticPromptCard';

interface InteractiveCanvasProps {
  items: CanvasBoardItem[];
  highlightBox: ActiveHighlightBox | null;
  cameraFocus: CameraFocus;
  isFollowingTutor: boolean;
  isPaused: boolean;
  isBusy: boolean;
  activeQuranRecitingKey: string | null;
  activeSocraticCardId: string | null;
  isVoiceListening: boolean;
  liveVoiceTranscript: string;
  onManualCameraMove: () => void;
  onSelectChoice: (cardId: string, option: ChoiceOption) => void;
  onRetrySocraticCard: (cardId: string) => void;
  onPlayQuranAyah: (cardId: string, ayahNumber: number) => void;
  onPlayQuranAll: (cardId: string) => void;
  onStopQuranAudio: () => void;
  onChangeQuranQari: (cardId: string, qariId: string) => void;
}

interface ViewportTransform {
  tx: number;
  ty: number;
  scale: number;
}

function clampScale(scale: number): number {
  return Math.max(0.32, Math.min(2.2, scale));
}

function getTouchDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function getTouchMidpoint(
  a: { x: number; y: number },
  b: { x: number; y: number }
): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function InteractiveCanvas({
  items,
  highlightBox,
  cameraFocus,
  isFollowingTutor,
  isPaused,
  isBusy,
  activeQuranRecitingKey,
  activeSocraticCardId,
  isVoiceListening,
  liveVoiceTranscript,
  onManualCameraMove,
  onSelectChoice,
  onRetrySocraticCard,
  onPlayQuranAyah,
  onPlayQuranAll,
  onStopQuranAudio,
  onChangeQuranQari,
}: InteractiveCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [transform, setTransform] = useState<ViewportTransform>({
    tx: 80,
    ty: 80,
    scale: 1,
  });
  const [isDragging, setIsDragging] = useState(false);
  const transformRef = useRef<ViewportTransform>(transform);
  transformRef.current = transform;

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragOriginRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const pinchOriginRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    tx: number;
    ty: number;
    scale: number;
  } | null>(null);

  const applyCameraFocus = useCallback((focus: CameraFocus) => {
    const el = containerRef.current;
    const width = el?.clientWidth || window.innerWidth;
    const height = el?.clientHeight || window.innerHeight;
    const isMobile = width < 640;
    const requestedZoom = focus.zoom || 1;
    // On narrow mobile screens, auto-fit the 540px whiteboard column so cards never clip horizontally
    const mobileFitScale = Math.max(0.45, Math.min(1, (width - 24) / 565));
    const scale = clampScale(isMobile ? Math.min(requestedZoom, mobileFitScale) : requestedZoom);
    // Slight upward offset so bottom subtitle & chat bar never overlap focused item
    const safeCenterY = isMobile ? height * 0.37 : height * 0.43;
    const tx = width / 2 - focus.x * scale;
    const ty = safeCenterY - focus.y * scale;
    setTransform({ tx, ty, scale });
  }, []);

  useEffect(() => {
    if (!isFollowingTutor) return;
    applyCameraFocus(cameraFocus);
  }, [applyCameraFocus, cameraFocus, isFollowingTutor]);

  useEffect(() => {
    if (!isFollowingTutor) return;
    const handleResize = () => applyCameraFocus(cameraFocus);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [applyCameraFocus, cameraFocus, isFollowingTutor]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, input, textarea, select, a')) return;

    activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);

    const pointers = Array.from(activePointersRef.current.values());
    if (pointers.length === 1) {
      pinchOriginRef.current = null;
      dragOriginRef.current = {
        x: event.clientX,
        y: event.clientY,
        tx: transformRef.current.tx,
        ty: transformRef.current.ty,
      };
    } else if (pointers.length >= 2) {
      const p1 = pointers[0]!;
      const p2 = pointers[1]!;
      const rect = containerRef.current?.getBoundingClientRect();
      const mid = getTouchMidpoint(p1, p2);
      dragOriginRef.current = null;
      pinchOriginRef.current = {
        dist: Math.max(10, getTouchDistance(p1, p2)),
        midX: mid.x - (rect?.left ?? 0),
        midY: mid.y - (rect?.top ?? 0),
        tx: transformRef.current.tx,
        ty: transformRef.current.ty,
        scale: transformRef.current.scale,
      };
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(event.pointerId)) return;
    activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    const pointers = Array.from(activePointersRef.current.values());

    // 2-finger pinch-to-zoom + pan for mobile / tablet touchscreens
    if (pointers.length >= 2 && pinchOriginRef.current) {
      const p1 = pointers[0]!;
      const p2 = pointers[1]!;
      const rect = containerRef.current?.getBoundingClientRect();
      const currentDist = Math.max(10, getTouchDistance(p1, p2));
      const mid = getTouchMidpoint(p1, p2);
      const curMidX = mid.x - (rect?.left ?? 0);
      const curMidY = mid.y - (rect?.top ?? 0);
      const origin = pinchOriginRef.current;

      onManualCameraMove();

      const nextScale = clampScale(origin.scale * (currentDist / origin.dist));
      const ratio = nextScale / origin.scale;
      const nextTx = curMidX - (origin.midX - origin.tx) * ratio;
      const nextTy = curMidY - (origin.midY - origin.ty) * ratio;

      setTransform({ tx: nextTx, ty: nextTy, scale: nextScale });
      return;
    }

    // 1-finger / mouse drag pan
    const origin = dragOriginRef.current;
    if (!isDragging || !origin) return;

    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      onManualCameraMove();
    }

    setTransform((prev) => ({
      ...prev,
      tx: origin.tx + dx,
      ty: origin.ty + dy,
    }));
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const remaining = Array.from(activePointersRef.current.values());
    if (remaining.length === 1) {
      // Smooth handoff from 2-finger pinch back to 1-finger pan without jumping
      const p = remaining[0]!;
      pinchOriginRef.current = null;
      dragOriginRef.current = {
        x: p.x,
        y: p.y,
        tx: transformRef.current.tx,
        ty: transformRef.current.ty,
      };
      return;
    }

    if (remaining.length === 0) {
      setIsDragging(false);
      dragOriginRef.current = null;
      pinchOriginRef.current = null;
    }
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    onManualCameraMove();

    const rect = containerRef.current?.getBoundingClientRect();
    const pointerX = event.clientX - (rect?.left ?? 0);
    const pointerY = event.clientY - (rect?.top ?? 0);
    const zoomFactor = event.deltaY < 0 ? 1.09 : 0.92;

    setTransform((prev) => {
      const nextScale = clampScale(prev.scale * zoomFactor);
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        tx: pointerX - (pointerX - prev.tx) * ratio,
        ty: pointerY - (pointerY - prev.ty) * ratio,
      };
    });
  };

  const dotSize = Math.max(12, Math.round(24 * transform.scale));

  return (
    <div
      ref={containerRef}
      className={`solvely-canvas-viewport ${isDragging ? 'is-dragging' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      style={{
        backgroundSize: `${dotSize}px ${dotSize}px`,
        backgroundPosition: `${transform.tx}px ${transform.ty}px`,
      }}
    >
      <div
        className={`solvely-canvas-world ${isFollowingTutor && !isDragging ? 'is-auto-camera' : ''}`}
        style={{
          transform: `translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale})`,
        }}
      >
        {items.map((item) => {
          switch (item.kind) {
            case 'handwriting':
              return <HandwritingText key={item.id} item={item} isPaused={isPaused} />;
            case 'diagram':
              return <DiagramCard key={item.id} item={item} />;
            case 'math_card':
              return <MathCard key={item.id} item={item} />;
            case 'table':
              return <BoardTable key={item.id} item={item} />;
            case 'quran_ayah':
              return (
                <QuranAyahCard
                  key={item.id}
                  item={item}
                  activeRecitingKey={activeQuranRecitingKey}
                  onPlayAyah={onPlayQuranAyah}
                  onPlayAllAyahs={onPlayQuranAll}
                  onStopAudio={onStopQuranAudio}
                  onChangeQari={onChangeQuranQari}
                />
              );
            case 'socratic_card':
              return (
                <SocraticPromptCard
                  key={item.id}
                  item={item}
                  isActiveTurn={item.id === activeSocraticCardId}
                  isVoiceListening={isVoiceListening}
                  liveTranscript={item.id === activeSocraticCardId ? liveVoiceTranscript : ''}
                  onRetryCard={onRetrySocraticCard}
                />
              );
            case 'choice_card':
              return (
                <QuizCardWidget
                  key={item.id}
                  item={item}
                  disabled={isBusy}
                  onSelectOption={onSelectChoice}
                />
              );
          }
        })}

        {highlightBox && (
          <div
            key={highlightBox.id}
            className="solvely-highlight-box"
            style={{
              left: `${highlightBox.targetX}px`,
              top: `${highlightBox.targetY}px`,
              width: `${highlightBox.width}px`,
              height: `${highlightBox.height}px`,
            }}
          >
            {highlightBox.label && (
              <span className="solvely-highlight-label">{highlightBox.label}</span>
            )}
          </div>
        )}
      </div>

      {items.length === 0 && !isBusy && (
        <div className="solvely-empty-hero">
          <div className="solvely-empty-badge">NgajarIn • Whiteboard AI Tutor</div>
          <h1>Asah Naluri Berpikirmu di Papan Tulis</h1>
          <p>
            Ketik atau ucapkan topik di bawah — Kakak Tutor akan memancing prediksimu lewat
            diagram visual, memberi petunjuk bertingkat saat butuh bantuan, lalu membuktikan
            konsepnya bersama-sama.
          </p>
        </div>
      )}
    </div>
  );
}
