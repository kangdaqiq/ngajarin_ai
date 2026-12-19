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
  StudentBoardSelection,
} from '../types/lesson';
import { HandwritingText } from './HandwritingText';
import { DiagramCard } from './DiagramCard';
import { MathCard } from './MathCard';
import { BoardTable } from './BoardTable';
import { ChartCard } from './ChartCard';
import { DalilCard } from './DalilCard';
import { QuranAyahCard } from './QuranAyahCard';
import { QuizCardWidget } from './QuizCardWidget';
import { SchemaCard } from './SchemaCard';
import { SocraticPromptCard } from './SocraticPromptCard';
import ngajarinMascot from '../assets/ngajarin-mascot.png';

interface InteractiveCanvasProps {
  items: CanvasBoardItem[];
  highlightBox: ActiveHighlightBox | null;
  studentSelection: StudentBoardSelection | null;
  cameraFocus: CameraFocus;
  isFollowingTutor: boolean;
  isPaused: boolean;
  isBusy: boolean;
  activeQuranRecitingKey: string | null;
  activeSocraticCardId: string | null;
  isVoiceListening: boolean;
  liveVoiceTranscript: string;
  onManualCameraMove: () => void;
  onSelectBoardTarget: (selection: StudentBoardSelection | null) => void;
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
  return Math.max(0.22, Math.min(2.2, scale));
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

function truncateLabel(text: string, maxLen = 46): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function measureSubElementCanvasRect(
  cardEl: HTMLElement,
  subEl: HTMLElement | null,
  itemX: number,
  itemY: number
): { x: number; y: number; width: number; height: number } {
  const cardRect = cardEl.getBoundingClientRect();
  const scaleX = cardEl.offsetWidth > 0 && cardRect.width > 0 ? cardRect.width / cardEl.offsetWidth : 1;
  const scaleY = cardEl.offsetHeight > 0 && cardRect.height > 0 ? cardRect.height / cardEl.offsetHeight : 1;

  if (subEl && cardRect.width > 0 && cardRect.height > 0) {
    const subRect = subEl.getBoundingClientRect();
    const relLeft = (subRect.left - cardRect.left) / scaleX;
    const relTop = (subRect.top - cardRect.top) / scaleY;
    const w = Math.max(80, subRect.width / scaleX);
    const h = Math.max(28, subRect.height / scaleY);
    return {
      x: Math.round(itemX + relLeft - 6),
      y: Math.round(itemY + relTop - 4),
      width: Math.round(w + 12),
      height: Math.round(h + 8),
    };
  }

  return {
    x: Math.round(itemX - 8),
    y: Math.round(itemY - 6),
    width: Math.max(120, Math.round((cardEl.offsetWidth || 440) + 16)),
    height: Math.max(40, Math.round((cardEl.offsetHeight || 120) + 12)),
  };
}

function resolveTappedBoardSelection(
  targetEl: HTMLElement,
  items: CanvasBoardItem[]
): StudentBoardSelection | null {
  const cardEl = targetEl.closest<HTMLElement>('[data-board-item-id]');
  if (!cardEl) return null;
  const itemId = cardEl.getAttribute('data-board-item-id');
  if (!itemId) return null;
  const item = items.find((it) => it.id === itemId);
  if (!item) return null;

  if (item.kind === 'handwriting') {
    const lineEl = targetEl.closest<HTMLElement>('[data-hw-line-index]');
    const lineIdxStr = lineEl?.getAttribute('data-hw-line-index');
    const lines = item.text.split('\n');
    const lineIdx = lineIdxStr !== null && lineIdxStr !== undefined ? Number(lineIdxStr) : -1;
    const lineText =
      lineIdx >= 0 && lineIdx < lines.length && lines[lineIdx]?.trim()
        ? lines[lineIdx]!.trim()
        : item.text.trim();
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(lineText),
      detailText: `Catatan papan (id="${item.id}"): "${lineText}"`,
      rect: measureSubElementCanvasRect(cardEl, lineEl, item.x, item.y),
    };
  }

  if (item.kind === 'table') {
    const rowEl = targetEl.closest<HTMLElement>('[data-table-row-index]');
    const rowIdxStr = rowEl?.getAttribute('data-table-row-index');
    const rowIdx = rowIdxStr !== null && rowIdxStr !== undefined ? Number(rowIdxStr) : -1;
    const rowCells = rowIdx >= 0 && rowIdx < item.rows.length ? item.rows[rowIdx] : null;
    if (rowCells && rowCells.length > 0) {
      const formatted = rowCells
        .map((cell, idx) => `${item.headers[idx] || `Kolom ${idx + 1}`}: ${cell}`)
        .join(' | ');
      return {
        itemId: item.id,
        itemKind: item.kind,
        label: truncateLabel(`${item.title} — ${rowCells.join(' • ')}`),
        detailText: `Baris tabel "${item.title}" (id="${item.id}"): ${formatted}`,
        rect: measureSubElementCanvasRect(cardEl, rowEl, item.x, item.y),
      };
    }
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(`Tabel: ${item.title}`),
      detailText: `Tabel "${item.title}" (id="${item.id}") dengan kolom [${item.headers.join(', ')}]`,
      rect: measureSubElementCanvasRect(cardEl, null, item.x, item.y),
    };
  }

  if (item.kind === 'quran_ayah') {
    const ayahEl = targetEl.closest<HTMLElement>('[data-quran-ayah-key]');
    const ayahKey = ayahEl?.getAttribute('data-quran-ayah-key');
    const ayahNum = ayahKey ? Number(ayahKey.split(':')[1]) : NaN;
    const ayahObj = Number.isFinite(ayahNum)
      ? item.ayahs.find((a) => a.number === ayahNum)
      : undefined;
    const surahTitle = item.surahNameLatin || `Surah ${item.surahNumber}`;
    if (ayahObj) {
      return {
        itemId: item.id,
        itemKind: item.kind,
        label: truncateLabel(`QS. ${surahTitle} Ayat ${ayahObj.number}`),
        detailText: `QS. ${surahTitle} (${item.surahNumber}) Ayat ${ayahObj.number} (id="${item.id}") — Latin: "${ayahObj.latin}", Arti: "${ayahObj.translation}"`,
        rect: measureSubElementCanvasRect(cardEl, ayahEl, item.x, item.y),
      };
    }
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(`QS. ${surahTitle}: ${item.startAyah}${item.endAyah > item.startAyah ? `–${item.endAyah}` : ''}`),
      detailText: `Kartu Ayat QS. ${surahTitle} ayat ${item.startAyah}–${item.endAyah} (id="${item.id}")`,
      rect: measureSubElementCanvasRect(cardEl, null, item.x, item.y),
    };
  }

  if (item.kind === 'math_card') {
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(`Rumus: ${item.title || item.latex}`),
      detailText: `Kartu Rumus "${item.title || 'Rumus'}" (id="${item.id}"): LaTeX="${item.latex}"${item.caption ? `, keterangan="${item.caption}"` : ''}`,
      rect: measureSubElementCanvasRect(cardEl, null, item.x, item.y),
    };
  }

  if (item.kind === 'diagram') {
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(`Diagram: ${item.caption}`),
      detailText: `Diagram "${item.caption}" (id="${item.id}")`,
      rect: measureSubElementCanvasRect(cardEl, null, item.x, item.y),
    };
  }

  if (item.kind === 'schema') {
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(`Skema: ${item.title}`),
      detailText: `Skema "${item.title}" (${item.schemaType}, id="${item.id}")${item.caption ? ` — ${item.caption}` : ''}`,
      rect: measureSubElementCanvasRect(cardEl, null, item.x, item.y),
    };
  }

  if (item.kind === 'chart') {
    const summary = item.items
      .map((e) => `${e.label}: ${e.value}${item.unit ? ` ${item.unit}` : ''}`)
      .join(', ');
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(`Grafik: ${item.title}`),
      detailText: `Grafik "${item.title}" (id="${item.id}") — ${summary}`,
      rect: measureSubElementCanvasRect(cardEl, null, item.x, item.y),
    };
  }

  if (item.kind === 'dalil_card') {
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(`${item.title} (${item.source})`),
      detailText: `Kartu Dalil "${item.title}" (${item.source}, id="${item.id}") — "${item.translation}"`,
      rect: measureSubElementCanvasRect(cardEl, null, item.x, item.y),
    };
  }

  if (item.kind === 'socratic_card') {
    return {
      itemId: item.id,
      itemKind: item.kind,
      label: truncateLabel(`Uji Logika: ${item.targetConcept}`),
      detailText: `Kartu Uji Logika (id="${item.id}", konsep="${item.targetConcept}"): "${item.question}"`,
      rect: measureSubElementCanvasRect(cardEl, null, item.x, item.y),
    };
  }

  return null;
}

export function InteractiveCanvas({
  items,
  highlightBox,
  studentSelection,
  cameraFocus,
  isFollowingTutor,
  isPaused,
  isBusy,
  activeQuranRecitingKey,
  activeSocraticCardId,
  isVoiceListening,
  liveVoiceTranscript,
  onManualCameraMove,
  onSelectBoardTarget,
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
  const tapCandidateRef = useRef<{
    x: number;
    y: number;
    target: HTMLElement;
    moved: boolean;
  } | null>(null);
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
    const mobileFitScale = Math.max(0.48, Math.min(1, (width - 20) / 556));
    const scale = clampScale(isMobile ? Math.min(requestedZoom, mobileFitScale) : requestedZoom);

    // Measure TRUE unobstructed viewport safe-area between top overlays (header + floating reference)
    // and bottom overlays (LiveDock / SubtitleOverlay + ChatInputBar) so focused items never hide behind bars!
    let safeTop = isMobile ? 96 : 68;
    let safeBottom = height - (isMobile ? 210 : 185);

    if (typeof document !== 'undefined') {
      const headerEl = document.querySelector<HTMLElement>('.top-status-bar');
      if (headerEl) {
        const rect = headerEl.getBoundingClientRect();
        if (rect.bottom > 0) safeTop = Math.max(safeTop, rect.bottom + 10);
      }
      const refEl = document.querySelector<HTMLElement>('.solvely-floating-ref');
      if (refEl) {
        const rect = refEl.getBoundingClientRect();
        if (rect.height > 0 && rect.bottom > 0) {
          safeTop = Math.max(safeTop, rect.bottom + 10);
        }
      }
      const bottomEl = document.querySelector<HTMLElement>('.solvely-bottom-stack');
      if (bottomEl) {
        const rect = bottomEl.getBoundingClientRect();
        if (rect.height > 0 && rect.top > safeTop + 120) {
          safeBottom = Math.min(height - 24, rect.top - 10);
        }
      }
    }

    const safeCenterY =
      safeBottom > safeTop + 90
        ? (safeTop + safeBottom) / 2
        : isMobile
          ? height * 0.44
          : height * 0.45;
    const tx = width / 2 - focus.x * scale;
    const ty = safeCenterY - focus.y * scale;
    setTransform({ tx, ty, scale });
  }, []);

  useEffect(() => {
    applyCameraFocus(cameraFocus);
  }, [applyCameraFocus, cameraFocus]);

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
      tapCandidateRef.current = {
        x: event.clientX,
        y: event.clientY,
        target,
        moved: false,
      };
      dragOriginRef.current = {
        x: event.clientX,
        y: event.clientY,
        tx: transformRef.current.tx,
        ty: transformRef.current.ty,
      };
    } else if (pointers.length >= 2) {
      if (tapCandidateRef.current) tapCandidateRef.current.moved = true;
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
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      if (tapCandidateRef.current) tapCandidateRef.current.moved = true;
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
      const candidate = tapCandidateRef.current;
      tapCandidateRef.current = null;
      setIsDragging(false);
      dragOriginRef.current = null;
      pinchOriginRef.current = null;

      if (candidate && !candidate.moved && event.type === 'pointerup') {
        const resolved = resolveTappedBoardSelection(candidate.target, items);
        if (resolved) {
          onSelectBoardTarget(
            studentSelection &&
              studentSelection.itemId === resolved.itemId &&
              studentSelection.label === resolved.label
              ? null
              : resolved
          );
        } else if (studentSelection) {
          onSelectBoardTarget(null);
        }
      }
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
          const isTutorTargetingThis = Boolean(
            highlightBox &&
              highlightBox.targetItemId === item.id &&
              highlightBox.variant !== 'student'
          );
          const matchedSet =
            isTutorTargetingThis &&
            highlightBox?.matchedIndices &&
            highlightBox.matchedIndices.length > 0
              ? new Set(highlightBox.matchedIndices)
              : undefined;
          const activeItemHighlight = isTutorTargetingThis
            ? { label: highlightBox?.label, matchText: highlightBox?.matchText }
            : null;
          switch (item.kind) {
            case 'handwriting':
              return (
                <HandwritingText
                  key={item.id}
                  item={item}
                  isPaused={isPaused}
                  highlightedLines={matchedSet}
                  highlightMatchText={activeItemHighlight?.matchText}
                  highlightLabel={activeItemHighlight?.label}
                />
              );
            case 'diagram':
              return <DiagramCard key={item.id} item={item} />;
            case 'math_card':
              return <MathCard key={item.id} item={item} />;
            case 'table':
              return (
                <BoardTable
                  key={item.id}
                  item={item}
                  highlightedRows={matchedSet}
                  highlightMatchText={activeItemHighlight?.matchText}
                  highlightLabel={activeItemHighlight?.label}
                />
              );
            case 'schema':
              return (
                <SchemaCard
                  key={item.id}
                  item={item}
                  activeHighlight={activeItemHighlight}
                />
              );
            case 'chart':
              return (
                <ChartCard
                  key={item.id}
                  item={item}
                  activeHighlight={activeItemHighlight}
                />
              );
            case 'quran_ayah':
              return (
                <QuranAyahCard
                  key={item.id}
                  item={item}
                  activeRecitingKey={activeQuranRecitingKey}
                  activeHighlight={activeItemHighlight}
                  onPlayAyah={onPlayQuranAyah}
                  onPlayAllAyahs={onPlayQuranAll}
                  onStopAudio={onStopQuranAudio}
                  onChangeQari={onChangeQuranQari}
                />
              );
            case 'dalil_card':
              return (
                <DalilCard
                  key={item.id}
                  item={item}
                  activeHighlight={activeItemHighlight}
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

        {highlightBox &&
          !(
            highlightBox.variant !== 'student' &&
            highlightBox.targetItemId &&
            items.some(
              (it) =>
                it.id === highlightBox.targetItemId &&
                (it.kind === 'quran_ayah' ||
                  it.kind === 'dalil_card' ||
                  it.kind === 'handwriting' ||
                  it.kind === 'table' ||
                  it.kind === 'schema' ||
                  it.kind === 'chart')
            )
          ) && (
          <div
            key={highlightBox.id}
            className={`solvely-highlight-box ${highlightBox.isNonContiguous ? 'is-non-contiguous' : ''} ${
              highlightBox.variant === 'student' ? 'is-student-pointer' : ''
            }`}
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

        {studentSelection && (
          <div
            className="solvely-student-selection-box"
            style={{
              left: `${studentSelection.rect.x}px`,
              top: `${studentSelection.rect.y}px`,
              width: `${studentSelection.rect.width}px`,
              height: `${studentSelection.rect.height}px`,
            }}
          >
            <span className="solvely-student-selection-tag">Ditunjuk olehmu</span>
          </div>
        )}
      </div>

      {items.length === 0 && !isBusy && (
        <div className="solvely-empty-hero">
          <img
            src={ngajarinMascot}
            alt="NgajarIn - AI Tutor Board"
            className="solvely-empty-mascot"
            draggable={false}
          />
          <h1>Belajar Seru Bareng NgajarIn</h1>
          <p>
            Pilih salah satu elemen pembelajaran di bawah atau langsung sapa Kak Arin lewat suara.
          </p>
        </div>
      )}
    </div>
  );
}
