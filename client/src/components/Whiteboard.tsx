import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import {
  AssetRecordType,
  Box,
  Tldraw,
  createBindingId,
  createShapeId,
  toRichText,
  type Editor,
  type TLArrowBinding,
  type TLArrowShape,
  type TLDefaultColorStyle,
  type TLDefaultFillStyle,
  type TLDefaultFontStyle,
  type TLDefaultSizeStyle,
  type TLDrawShape,
  type TLGeoShape,
  type TLGeoShapeGeoStyle,
  type TLImageAsset,
  type TLImageShape,
  type TLShapeId,
  type TLTextShape,
  type VecModel,
} from 'tldraw';
import type {
  AnnotatePartArgs,
  BoardColor,
  BoardFont,
  BoardShapeKind,
  BoardSize,
  BoardToolCall,
  BoardToolExecutionResult,
  DrawArrowArgs,
  DrawShapeNodeArgs,
  DrawSketchArgs,
  GenerateIllustrationArgs,
  HighlightFocusArgs,
  IllustrationAnchor,
  SketchPoint,
  WriteBoardPointArgs,
  WriteMathFormulaArgs,
} from '../tools/boardTools';
import {
  computeSmartTextLayout,
  containsDisplayLatex,
  extractLatexParts,
  markdownToTldrawRichText,
  normalizeBoardText,
  shouldUseMonospaceFont,
} from '../utils/richTextFormatter';

export interface PlacedImageOptions {
  aiId: string;
  dataUrl: string;
  mimeType: string;
  name: string;
  width: number;
  height: number;
  x?: number;
  y?: number;
  anchors?: IllustrationAnchor[];
}

export interface WhiteboardController {
  executeToolCall: (toolCall: BoardToolCall) => Promise<BoardToolExecutionResult>;
  placeUserImage: (options: PlacedImageOptions) => { aiId: string; width: number; height: number };
  clearBoard: () => void;
  deleteElement: (aiId: string) => boolean;
  getMappedIds: () => string[];
}

interface WhiteboardProps {
  apiBaseUrl: string;
  onReady?: () => void;
}

interface StoredImageMeta {
  anchors: IllustrationAnchor[];
  leftCalloutYs: number[];
  rightCalloutYs: number[];
}

const VALID_COLORS = new Set<BoardColor>([
  'black',
  'grey',
  'light-violet',
  'violet',
  'blue',
  'light-blue',
  'yellow',
  'orange',
  'green',
  'light-green',
  'light-red',
  'red',
]);

const VALID_SIZES = new Set<BoardSize>(['s', 'm', 'l', 'xl']);

const VALID_SHAPES = new Set<BoardShapeKind>([
  'rectangle',
  'ellipse',
  'diamond',
  'cloud',
  'hexagon',
]);

const VALID_FILLS = new Set<TLDefaultFillStyle>(['none', 'semi', 'solid']);
const VALID_FONTS = new Set<BoardFont>(['sans', 'serif', 'mono', 'draw']);

function normalizeFont(value: unknown, fallback: TLDefaultFontStyle = 'sans'): TLDefaultFontStyle {
  if (typeof value === 'string' && VALID_FONTS.has(value as BoardFont)) {
    return value as TLDefaultFontStyle;
  }
  return fallback;
}

function normalizeColor(value: unknown, fallback: TLDefaultColorStyle = 'black'): TLDefaultColorStyle {
  if (typeof value === 'string' && VALID_COLORS.has(value as BoardColor)) {
    return value as TLDefaultColorStyle;
  }
  return fallback;
}

function normalizeSize(value: unknown, fallback: TLDefaultSizeStyle = 'm'): TLDefaultSizeStyle {
  if (typeof value === 'string' && VALID_SIZES.has(value as BoardSize)) {
    return value as TLDefaultSizeStyle;
  }
  return fallback;
}

function normalizeShape(value: unknown): TLGeoShapeGeoStyle {
  if (typeof value === 'string' && VALID_SHAPES.has(value as BoardShapeKind)) {
    return value as TLGeoShapeGeoStyle;
  }
  return 'rectangle';
}

function normalizeFill(value: unknown): TLDefaultFillStyle {
  if (typeof value === 'string' && VALID_FILLS.has(value as TLDefaultFillStyle)) {
    return value as TLDefaultFillStyle;
  }
  return 'semi';
}

function toFiniteNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function getString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function findMatchingAnchor(
  anchors: IllustrationAnchor[],
  partKey?: string,
  label?: string
): IllustrationAnchor | undefined {
  if (anchors.length === 0) return undefined;
  const keyNeedle = partKey?.trim().toLowerCase();
  const labelNeedle = label?.trim().toLowerCase();

  if (keyNeedle) {
    const exact = anchors.find((a) => a.partKey.toLowerCase() === keyNeedle);
    if (exact) return exact;
    const partial = anchors.find(
      (a) =>
        a.partKey.toLowerCase().includes(keyNeedle) ||
        keyNeedle.includes(a.partKey.toLowerCase()) ||
        a.label.toLowerCase().includes(keyNeedle)
    );
    if (partial) return partial;
  }

  if (labelNeedle) {
    const byLabel = anchors.find(
      (a) =>
        a.label.toLowerCase().includes(labelNeedle) ||
        labelNeedle.includes(a.label.toLowerCase())
    );
    if (byLabel) return byLabel;
  }

  return undefined;
}

function pickNonOverlappingSlotY(desiredY: number, existingYs: number[], minGap: number): number {
  let candidateY = desiredY;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const collides = existingYs.some((y) => Math.abs(y - candidateY) < minGap);
    if (!collides) {
      return candidateY;
    }
    const direction = attempt % 2 === 0 ? 1 : -1;
    const step = Math.ceil((attempt + 1) / 2);
    candidateY = desiredY + direction * step * minGap;
  }
  return desiredY + existingYs.length * minGap;
}

function buildHandDrawnCirclePoints(rx: number, ry: number): VecModel[] {
  const steps = 30;
  const totalAngle = Math.PI * 2.14; // slight marker overlap for organic look
  const points: VecModel[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const angle = -Math.PI * 0.25 + t * totalAngle;
    const wobble = 1 + Math.sin(t * Math.PI * 6) * 0.045;
    points.push({
      x: Math.cos(angle) * rx * wobble,
      y: Math.sin(angle) * ry * wobble,
      z: 0.5,
    });
  }
  return points;
}

function buildHandDrawnUnderlinePoints(width: number): VecModel[] {
  const steps = 16;
  const points: VecModel[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    points.push({
      x: t * width,
      y: Math.sin(t * Math.PI) * -4 + Math.sin(t * Math.PI * 3) * 1.4,
      z: 0.5,
    });
  }
  return points;
}

function toRelativeDrawShape(rawPoints: VecModel[]): {
  originX: number;
  originY: number;
  points: VecModel[];
} {
  let minX = Infinity;
  let minY = Infinity;
  for (const p of rawPoints) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
  }
  const originX = Number.isFinite(minX) ? minX : 0;
  const originY = Number.isFinite(minY) ? minY : 0;
  return {
    originX,
    originY,
    points: rawPoints.map((p) => ({
      x: p.x - originX,
      y: p.y - originY,
      z: p.z ?? 0.5,
    })),
  };
}

export const Whiteboard = forwardRef<WhiteboardController, WhiteboardProps>(
  function Whiteboard({ apiBaseUrl, onReady }, ref) {
    const editorRef = useRef<Editor | null>(null);
    // Maps unique AI string IDs (e.g. "img-dna", "node-1") -> primary Tldraw TLShapeId
    const idMapRef = useRef<Map<string, TLShapeId>>(new Map());
    // Maps composite AI IDs (like callout annotations) -> all related TLShapeIds
    const relatedShapesRef = useRef<Map<string, TLShapeId[]>>(new Map());
    // Maps image AI IDs -> stored anchors & callout vertical slots
    const imageMetaRef = useRef<Map<string, StoredImageMeta>>(new Map());

    const resolveOrCreateShapeId = useCallback(
      (editor: Editor, aiId: string): { shapeId: TLShapeId; exists: boolean } => {
        const existingId = idMapRef.current.get(aiId);
        if (existingId && editor.getShape(existingId)) {
          return { shapeId: existingId, exists: true };
        }
        const freshId = createShapeId();
        idMapRef.current.set(aiId, freshId);
        return { shapeId: freshId, exists: false };
      },
      []
    );

    const resolveExistingShapeId = useCallback(
      (editor: Editor, aiId: string): TLShapeId | null => {
        const mapped = idMapRef.current.get(aiId);
        if (!mapped) return null;
        if (!editor.getShape(mapped)) {
          idMapRef.current.delete(aiId);
          return null;
        }
        return mapped;
      },
      []
    );

    const zoomWithUiSafeMargin = useCallback((editor: Editor, bounds: Box, padding = 130) => {
      // Reserve extra space on the right so the floating transcript card does not hide the diagram
      const paddedBounds = new Box(
        bounds.x - 40,
        bounds.y - 30,
        bounds.w + 260,
        bounds.h + 80
      );
      editor.zoomToBounds(paddedBounds, {
        inset: padding,
        animation: { duration: 480 },
      });
    }, []);

    const placeImageInternal = useCallback(
      (editor: Editor, options: PlacedImageOptions): TLShapeId => {
        const { shapeId, exists } = resolveOrCreateShapeId(editor, options.aiId);
        const x = options.x ?? 340;
        const y = options.y ?? 120;
        const w = Math.max(240, options.width);
        const h = Math.max(240, options.height);

        const assetId = AssetRecordType.createId();
        const asset: TLImageAsset = {
          id: assetId,
          typeName: 'asset',
          type: 'image',
          props: {
            name: options.name,
            src: options.dataUrl,
            w,
            h,
            mimeType: options.mimeType,
            isAnimated: false,
          },
          meta: {},
        };

        editor.run(() => {
          editor.createAssets([asset]);

          if (exists) {
            editor.updateShape<TLImageShape>({
              id: shapeId,
              type: 'image',
              x,
              y,
              props: {
                w,
                h,
                assetId,
                altText: options.name,
              },
            });
          } else {
            editor.createShape<TLImageShape>({
              id: shapeId,
              type: 'image',
              x,
              y,
              props: {
                w,
                h,
                assetId,
                url: '',
                playing: true,
                crop: null,
                flipX: false,
                flipY: false,
                altText: options.name,
              },
            });
          }

          editor.sendToBack([shapeId]);
        });

        imageMetaRef.current.set(options.aiId, {
          anchors: options.anchors ?? [],
          leftCalloutYs: [],
          rightCalloutYs: [],
        });

        const bounds = editor.getShapePageBounds(shapeId);
        if (bounds) {
          zoomWithUiSafeMargin(editor, bounds, 110);
        }

        return shapeId;
      },
      [resolveOrCreateShapeId, zoomWithUiSafeMargin]
    );

    const handleGenerateIllustration = useCallback(
      async (editor: Editor, rawArgs: Record<string, unknown>): Promise<BoardToolExecutionResult> => {
        const args = rawArgs as Partial<GenerateIllustrationArgs>;
        const aiId = getString(args.id) || `img-${Date.now()}`;
        const topic = getString(args.topic);
        const visualDescription = getString(args.visualDescription) || topic;

        if (!topic) {
          return {
            success: false,
            message: 'Parameter topic wajib diisi untuk membuat ilustrasi.',
            error: 'EMPTY_TOPIC',
          };
        }

        const partsToHighlight = Array.isArray(args.partsToHighlight)
          ? args.partsToHighlight.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          : undefined;
        const x = toFiniteNumber(args.x, 340);
        const y = toFiniteNumber(args.y, 120);
        const width = Math.max(320, Math.min(820, toFiniteNumber(args.width, 520)));
        const height = Math.max(320, Math.min(820, toFiniteNumber(args.height, 520)));

        const response = await fetch(`${apiBaseUrl}/api/generate-illustration`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic,
            visualDescription,
            partsToHighlight,
            width,
            height,
          }),
        });

        if (!response.ok) {
          let errMsg = `HTTP ${response.status}`;
          try {
            const errBody = (await response.json()) as { error?: string };
            if (errBody.error) errMsg = errBody.error;
          } catch {
            // Keep HTTP status message
          }
          return {
            success: false,
            message: `Gagal membuat ilustrasi "${topic}": ${errMsg}`,
            error: 'ILLUSTRATION_GENERATION_FAILED',
          };
        }

        const data = (await response.json()) as {
          dataUrl: string;
          width: number;
          height: number;
          anchors: IllustrationAnchor[];
        };

        placeImageInternal(editor, {
          aiId,
          dataUrl: data.dataUrl,
          mimeType: 'image/svg+xml',
          name: `${topic}.svg`,
          width: data.width || width,
          height: data.height || height,
          x,
          y,
          anchors: data.anchors ?? [],
        });

        return {
          success: true,
          elementId: aiId,
          anchors: data.anchors ?? [],
          message: `Ilustrasi "${topic}" berhasil ditampilkan di papan tulis dengan id="${aiId}". Gunakan annotate_part dengan imageId="${aiId}" dan partKey dari daftar anchors untuk menjelaskan tiap bagiannya.`,
        };
      },
      [apiBaseUrl, placeImageInternal]
    );

    const handleAnnotatePart = useCallback(
      (editor: Editor, rawArgs: Record<string, unknown>): BoardToolExecutionResult => {
        const args = rawArgs as Partial<AnnotatePartArgs>;
        const aiId = getString(args.id) || `callout-${Date.now()}`;
        const imageId = getString(args.imageId);
        const label = getString(args.label);
        const note = getString(args.note);
        const partKey = getString(args.partKey);
        const color = normalizeColor(args.color, 'blue');
        const showRing = args.showRing !== false;

        if (!imageId || !label) {
          return {
            success: false,
            message: 'Parameter imageId dan label wajib diisi.',
            error: 'MISSING_REQUIRED_FIELDS',
          };
        }

        const imageShapeId = resolveExistingShapeId(editor, imageId);
        if (!imageShapeId) {
          return {
            success: false,
            message: `Gambar dengan imageId "${imageId}" tidak ditemukan. Panggil generate_illustration terlebih dahulu.`,
            error: 'IMAGE_NOT_FOUND',
          };
        }

        const imgBounds = editor.getShapePageBounds(imageShapeId);
        if (!imgBounds) {
          return {
            success: false,
            message: 'Gagal membaca koordinat gambar target.',
            error: 'BOUNDS_UNAVAILABLE',
          };
        }

        let meta = imageMetaRef.current.get(imageId);
        if (!meta) {
          meta = { anchors: [], leftCalloutYs: [], rightCalloutYs: [] };
          imageMetaRef.current.set(imageId, meta);
        }

        const matchedAnchor = findMatchingAnchor(meta.anchors, partKey, label);
        const rx = clamp(
          typeof args.rx === 'number' && Number.isFinite(args.rx)
            ? args.rx
            : (matchedAnchor?.rx ?? 0.5),
          0.05,
          0.95
        );
        const ry = clamp(
          typeof args.ry === 'number' && Number.isFinite(args.ry)
            ? args.ry
            : (matchedAnchor?.ry ?? 0.5),
          0.05,
          0.95
        );

        const side: 'left' | 'right' =
          args.side === 'left' || args.side === 'right'
            ? args.side
            : (matchedAnchor?.suggestedSide ?? (rx < 0.48 ? 'left' : 'right'));

        const targetX = imgBounds.minX + rx * imgBounds.w;
        const targetY = imgBounds.minY + ry * imgBounds.h;

        const cardW = 240;
        const cardH = note ? 96 : 64;
        const horizontalGap = 76;
        const cardX =
          side === 'left'
            ? imgBounds.minX - horizontalGap - cardW
            : imgBounds.maxX + horizontalGap;

        const slots = side === 'left' ? meta.leftCalloutYs : meta.rightCalloutYs;
        const desiredCardY = clamp(targetY - cardH / 2, imgBounds.minY - 30, imgBounds.maxY - cardH + 30);
        const cardY = pickNonOverlappingSlotY(desiredCardY, slots, cardH + 22);
        slots.push(cardY);

        // Clean up any previous shapes if updating the same annotation ID
        const prevGroup = relatedShapesRef.current.get(aiId);
        if (prevGroup && prevGroup.length > 0) {
          const existingPrev = prevGroup.filter((sid) => Boolean(editor.getShape(sid)));
          if (existingPrev.length > 0) {
            editor.deleteShapes(existingPrev);
          }
        }

        const cardShapeId = createShapeId();
        const arrowShapeId = createShapeId();
        const ringShapeId = createShapeId();
        const createdIds: TLShapeId[] = [cardShapeId, arrowShapeId];

        const calloutText = note ? `**${normalizeBoardText(label)}**\n${normalizeBoardText(note)}` : `**${normalizeBoardText(label)}**`;
        const arrowStartX = side === 'left' ? cardX + cardW : cardX;
        const arrowStartY = cardY + cardH / 2;

        editor.run(() => {
          if (showRing) {
            const ringRadius = 22;
            editor.createShape<TLGeoShape>({
              id: ringShapeId,
              type: 'geo',
              x: targetX - ringRadius,
              y: targetY - ringRadius,
              props: {
                geo: 'ellipse',
                w: ringRadius * 2,
                h: ringRadius * 2,
                color,
                fill: 'semi',
                dash: 'dashed',
                size: 's',
                font: 'sans',
                align: 'middle',
                verticalAlign: 'middle',
                richText: toRichText(''),
              },
            });
            createdIds.push(ringShapeId);
          }

          editor.createShape<TLGeoShape>({
            id: cardShapeId,
            type: 'geo',
            x: cardX,
            y: cardY,
            props: {
              geo: 'rectangle',
              w: cardW,
              h: cardH,
              color,
              fill: 'semi',
              dash: 'solid',
              size: 's',
              font: 'sans',
              align: 'start',
              verticalAlign: 'middle',
              richText: markdownToTldrawRichText(calloutText),
            },
          });

          editor.createShape<TLArrowShape>({
            id: arrowShapeId,
            type: 'arrow',
            x: arrowStartX,
            y: arrowStartY,
            props: {
              color,
              size: 'm',
              font: 'sans',
              arrowheadStart: 'none',
              arrowheadEnd: 'arrow',
              start: { x: 0, y: 0 },
              end: { x: targetX - arrowStartX, y: targetY - arrowStartY },
              text: '',
            },
          });

          editor.bringToFront(createdIds);
        });

        idMapRef.current.set(aiId, cardShapeId);
        relatedShapesRef.current.set(aiId, createdIds);

        // Smoothly frame the image + this callout
        const cardBounds = editor.getShapePageBounds(cardShapeId);
        if (cardBounds) {
          zoomWithUiSafeMargin(editor, Box.Common([imgBounds, cardBounds]), 95);
        }

        return {
          success: true,
          elementId: aiId,
          message: `Bagian "${label}" pada "${imageId}" telah ditandai dan diberi panah penunjuk di sisi ${side}.`,
        };
      },
      [resolveExistingShapeId, zoomWithUiSafeMargin]
    );

    const handleDrawSketch = useCallback(
      (editor: Editor, rawArgs: Record<string, unknown>): BoardToolExecutionResult => {
        const args = rawArgs as Partial<DrawSketchArgs>;
        const aiId = getString(args.id) || `sketch-${Date.now()}`;
        const mode = args.mode ?? 'freehand';
        const color = normalizeColor(args.color, 'red');
        const size = normalizeSize(args.size, 'm');

        let worldPoints: VecModel[] = [];

        if (mode === 'circle_spot') {
          let cx = 400;
          let cy = 300;
          let rxRadius = Math.max(20, toFiniteNumber(args.radius, 44));
          let ryRadius = rxRadius * 0.85;

          const imageId = getString(args.imageId);
          const targetId = getString(args.targetId);

          if (imageId) {
            const imageShapeId = resolveExistingShapeId(editor, imageId);
            const bounds = imageShapeId ? editor.getShapePageBounds(imageShapeId) : null;
            if (!bounds) {
              return {
                success: false,
                message: `Gambar "${imageId}" tidak ditemukan untuk sketsa circle_spot.`,
                error: 'IMAGE_NOT_FOUND',
              };
            }
            const meta = imageMetaRef.current.get(imageId);
            const matchedAnchor = meta
              ? findMatchingAnchor(meta.anchors, getString(args.partKey))
              : undefined;
            const normX = clamp(
              typeof args.rx === 'number' && Number.isFinite(args.rx)
                ? args.rx
                : (matchedAnchor?.rx ?? 0.5),
              0.05,
              0.95
            );
            const normY = clamp(
              typeof args.ry === 'number' && Number.isFinite(args.ry)
                ? args.ry
                : (matchedAnchor?.ry ?? 0.5),
              0.05,
              0.95
            );
            cx = bounds.minX + normX * bounds.w;
            cy = bounds.minY + normY * bounds.h;
          } else if (targetId) {
            const targetShapeId = resolveExistingShapeId(editor, targetId);
            const bounds = targetShapeId ? editor.getShapePageBounds(targetShapeId) : null;
            if (!bounds) {
              return {
                success: false,
                message: `Elemen "${targetId}" tidak ditemukan untuk dilingkari.`,
                error: 'TARGET_NOT_FOUND',
              };
            }
            cx = bounds.midX;
            cy = bounds.midY;
            rxRadius = bounds.w / 2 + 18;
            ryRadius = bounds.h / 2 + 16;
          }

          worldPoints = buildHandDrawnCirclePoints(rxRadius, ryRadius).map((pt) => ({
            x: cx + pt.x,
            y: cy + pt.y,
            z: pt.z,
          }));
        } else if (mode === 'underline') {
          const targetId = getString(args.targetId);
          const targetShapeId = targetId ? resolveExistingShapeId(editor, targetId) : null;
          const bounds = targetShapeId ? editor.getShapePageBounds(targetShapeId) : null;
          if (!bounds) {
            return {
              success: false,
              message: `Elemen "${targetId}" tidak ditemukan untuk digarisbawahi.`,
              error: 'TARGET_NOT_FOUND',
            };
          }
          worldPoints = buildHandDrawnUnderlinePoints(bounds.w + 12).map((pt) => ({
            x: bounds.minX - 6 + pt.x,
            y: bounds.maxY + 8 + pt.y,
            z: pt.z,
          }));
        } else {
          // mode === 'freehand'
          const rawPoints = Array.isArray(args.points) ? (args.points as SketchPoint[]) : [];
          const validPoints = rawPoints.filter(
            (p) =>
              typeof p === 'object' &&
              p !== null &&
              typeof p.x === 'number' &&
              Number.isFinite(p.x) &&
              typeof p.y === 'number' &&
              Number.isFinite(p.y)
          );

          if (validPoints.length < 2) {
            return {
              success: false,
              message: 'Mode freehand memerlukan minimal 2 titik pada parameter points.',
              error: 'INSUFFICIENT_POINTS',
            };
          }

          const imageId = getString(args.imageId);
          if (args.normalizedToImage && imageId) {
            const imageShapeId = resolveExistingShapeId(editor, imageId);
            const bounds = imageShapeId ? editor.getShapePageBounds(imageShapeId) : null;
            if (!bounds) {
              return {
                success: false,
                message: `Gambar "${imageId}" tidak ditemukan untuk sketsa freehand.`,
                error: 'IMAGE_NOT_FOUND',
              };
            }
            worldPoints = validPoints.map((p) => ({
              x: bounds.minX + clamp(p.x, 0, 1) * bounds.w,
              y: bounds.minY + clamp(p.y, 0, 1) * bounds.h,
              z: 0.5,
            }));
          } else {
            worldPoints = validPoints.map((p) => ({ x: p.x, y: p.y, z: 0.5 }));
          }
        }

        const { originX, originY, points } = toRelativeDrawShape(worldPoints);
        const { shapeId, exists } = resolveOrCreateShapeId(editor, aiId);

        editor.run(() => {
          if (exists) {
            editor.deleteShape(shapeId);
          }

          editor.createShape<TLDrawShape>({
            id: shapeId,
            type: 'draw',
            x: originX,
            y: originY,
            props: {
              color,
              fill: 'none',
              dash: 'draw',
              size,
              segments: [{ type: 'free', points }],
              isComplete: true,
              isClosed: false,
              isPen: false,
              scale: 1,
            },
          });

          editor.bringToFront([shapeId]);
        });

        return {
          success: true,
          elementId: aiId,
          message: `Sketsa "${aiId}" (${mode}) berhasil digambar di papan tulis.`,
        };
      },
      [resolveExistingShapeId, resolveOrCreateShapeId]
    );

    const handleWriteMathFormula = useCallback(
      async (editor: Editor, rawArgs: Record<string, unknown>): Promise<BoardToolExecutionResult> => {
        const args = rawArgs as Partial<WriteMathFormulaArgs>;
        const aiId = getString(args.id) || `math-${Date.now()}`;
        const latex = typeof args.latex === 'string' ? args.latex.trim() : '';
        if (!latex) {
          return {
            success: false,
            message: 'Parameter latex tidak boleh kosong.',
            error: 'EMPTY_LATEX',
          };
        }

        const title = getString(args.title) || undefined;
        const caption = getString(args.caption) || undefined;
        const color = normalizeColor(args.color, 'blue');
        const x = toFiniteNumber(args.x, 100);
        const y = toFiniteNumber(args.y, 260);

        const response = await fetch(`${apiBaseUrl}/api/render-math`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            latex,
            title,
            caption,
            accentColor: color,
          }),
        });

        if (!response.ok) {
          let errMsg = `HTTP ${response.status}`;
          try {
            const errBody = (await response.json()) as { error?: string };
            if (errBody.error) errMsg = errBody.error;
          } catch {
            // Keep HTTP status message
          }
          return {
            success: false,
            message: `Gagal merender rumus LaTeX: ${errMsg}`,
            error: 'MATH_RENDER_FAILED',
          };
        }

        const data = (await response.json()) as {
          dataUrl: string;
          width: number;
          height: number;
        };

        const { shapeId, exists } = resolveOrCreateShapeId(editor, aiId);
        const assetId = AssetRecordType.createId();
        const asset: TLImageAsset = {
          id: assetId,
          typeName: 'asset',
          type: 'image',
          props: {
            name: `${title ?? aiId}.svg`,
            src: data.dataUrl,
            w: data.width,
            h: data.height,
            mimeType: 'image/svg+xml',
            isAnimated: false,
          },
          meta: {},
        };

        editor.run(() => {
          editor.createAssets([asset]);
          if (exists) {
            editor.updateShape<TLImageShape>({
              id: shapeId,
              type: 'image',
              x,
              y,
              props: {
                w: data.width,
                h: data.height,
                assetId,
                altText: title ?? latex,
              },
            });
          } else {
            editor.createShape<TLImageShape>({
              id: shapeId,
              type: 'image',
              x,
              y,
              props: {
                w: data.width,
                h: data.height,
                assetId,
                url: '',
                playing: true,
                crop: null,
                flipX: false,
                flipY: false,
                altText: title ?? latex,
              },
            });
          }
        });

        const bounds = editor.getShapePageBounds(shapeId);
        if (bounds) {
          zoomWithUiSafeMargin(editor, bounds, 120);
        }

        return {
          success: true,
          elementId: aiId,
          message: `Rumus matematika "${title ?? aiId}" berhasil dirender ke papan tulis.`,
        };
      },
      [apiBaseUrl, resolveOrCreateShapeId, zoomWithUiSafeMargin]
    );

    const handleWriteBoardPoint = useCallback(
      async (editor: Editor, rawArgs: Record<string, unknown>): Promise<BoardToolExecutionResult> => {
        const args = rawArgs as Partial<WriteBoardPointArgs>;
        const aiId = getString(args.id) || `text-${Date.now()}`;
        const rawText = typeof args.text === 'string' ? args.text : '';
        const text = normalizeBoardText(rawText);
        if (!text.trim()) {
          return {
            success: false,
            message: 'Parameter text tidak boleh kosong.',
            error: 'EMPTY_TEXT',
          };
        }

        // Automatically upgrade LaTeX blocks (matrices, fractions, integrals) into MathJax SVG cards
        if (containsDisplayLatex(text)) {
          const extracted = extractLatexParts(text);
          const mathResult = await handleWriteMathFormula(editor, {
            id: aiId,
            latex: extracted.latex,
            title: extracted.title,
            caption: extracted.caption,
            x: args.x,
            y: args.y,
            color: args.color ?? 'blue',
          });
          if (mathResult.success) {
            return mathResult;
          }
        }

        const x = toFiniteNumber(args.x, 100);
        const y = toFiniteNumber(args.y, 60);
        const color = normalizeColor(args.color, 'black');
        const size = normalizeSize(args.size, 'm');
        const defaultFont: TLDefaultFontStyle = shouldUseMonospaceFont(text) ? 'mono' : 'sans';
        const font = normalizeFont(args.font, defaultFont);
        const layout = computeSmartTextLayout(text, size, args.maxWidth);
        const richText = markdownToTldrawRichText(text);

        const { shapeId, exists } = resolveOrCreateShapeId(editor, aiId);

        editor.run(() => {
          if (exists) {
            editor.updateShape<TLTextShape>({
              id: shapeId,
              type: 'text',
              x,
              y,
              props: {
                color,
                size,
                font,
                autoSize: layout.autoSize,
                w: layout.w,
                richText,
              },
            });
          } else {
            editor.createShape<TLTextShape>({
              id: shapeId,
              type: 'text',
              x,
              y,
              props: {
                color,
                size,
                font,
                textAlign: 'start',
                autoSize: layout.autoSize,
                w: layout.w,
                richText,
              },
            });
          }
        });

        return {
          success: true,
          elementId: aiId,
          message: `Teks terformat "${aiId}" berhasil ${exists ? 'diperbarui' : 'ditulis'} di papan tulis.`,
        };
      },
      [handleWriteMathFormula, resolveOrCreateShapeId]
    );

    const handleDrawShapeNode = useCallback(
      (editor: Editor, rawArgs: Record<string, unknown>): BoardToolExecutionResult => {
        const args = rawArgs as Partial<DrawShapeNodeArgs>;
        const aiId = getString(args.id) || `node-${Date.now()}`;
        const label = typeof args.label === 'string' ? args.label : '';
        const geo = normalizeShape(args.shape);
        const x = toFiniteNumber(args.x, 120);
        const y = toFiniteNumber(args.y, 200);
        const w = Math.max(80, toFiniteNumber(args.width, 220));
        const h = Math.max(60, toFiniteNumber(args.height, 110));
        const color = normalizeColor(args.color, 'blue');
        const fill = normalizeFill(args.fill);

        const { shapeId, exists } = resolveOrCreateShapeId(editor, aiId);

        editor.run(() => {
          const richLabel = markdownToTldrawRichText(label);
          if (exists) {
            editor.updateShape<TLGeoShape>({
              id: shapeId,
              type: 'geo',
              x,
              y,
              props: {
                geo,
                w,
                h,
                color,
                fill,
                richText: richLabel,
              },
            });
          } else {
            editor.createShape<TLGeoShape>({
              id: shapeId,
              type: 'geo',
              x,
              y,
              props: {
                geo,
                w,
                h,
                color,
                fill,
                size: 'm',
                font: 'sans',
                align: 'middle',
                verticalAlign: 'middle',
                richText: richLabel,
              },
            });
          }
        });

        return {
          success: true,
          elementId: aiId,
          message: `Node "${aiId}" (${geo}) berhasil ${exists ? 'diperbarui' : 'digambar'}.`,
        };
      },
      [resolveOrCreateShapeId]
    );

    const handleDrawArrow = useCallback(
      (editor: Editor, rawArgs: Record<string, unknown>): BoardToolExecutionResult => {
        const args = rawArgs as Partial<DrawArrowArgs>;
        const aiId = getString(args.id) || `arrow-${Date.now()}`;
        const fromAiId = getString(args.fromId);
        const toAiId = getString(args.toId);
        const label = typeof args.label === 'string' ? args.label : '';
        const color = normalizeColor(args.color, 'black');

        if (!fromAiId || !toAiId) {
          return {
            success: false,
            message: 'Parameter fromId dan toId wajib diisi.',
            error: 'MISSING_ENDPOINTS',
          };
        }

        const fromShapeId = resolveExistingShapeId(editor, fromAiId);
        const toShapeId = resolveExistingShapeId(editor, toAiId);

        if (!fromShapeId || !toShapeId) {
          const missing = [
            !fromShapeId ? `fromId "${fromAiId}"` : null,
            !toShapeId ? `toId "${toAiId}"` : null,
          ]
            .filter(Boolean)
            .join(' dan ');
          return {
            success: false,
            message: `Elemen ${missing} tidak ditemukan di papan tulis. Buat elemen tersebut terlebih dahulu.`,
            error: 'TARGET_NOT_FOUND',
          };
        }

        const fromBounds = editor.getShapePageBounds(fromShapeId);
        const toBounds = editor.getShapePageBounds(toShapeId);

        if (!fromBounds || !toBounds) {
          return {
            success: false,
            message: 'Gagal membaca posisi elemen asal atau tujuan.',
            error: 'BOUNDS_UNAVAILABLE',
          };
        }

        const startX = fromBounds.midX;
        const startY = fromBounds.midY;
        const endX = toBounds.midX;
        const endY = toBounds.midY;

        // Auto-bend arrow if another shape sits right between from and to
        let bend = toFiniteNumber(args.bend, 0);
        if (bend === 0) {
          const midX = (startX + endX) / 2;
          const midY = (startY + endY) / 2;
          const allShapes = editor.getCurrentPageShapes();
          const hasObstacle = allShapes.some((s) => {
            if (s.id === fromShapeId || s.id === toShapeId || s.type === 'arrow') return false;
            const b = editor.getShapePageBounds(s.id);
            return b ? b.containsPoint({ x: midX, y: midY }) : false;
          });
          if (hasObstacle) {
            bend = 110;
          }
        }

        const { shapeId: arrowShapeId, exists } = resolveOrCreateShapeId(editor, aiId);

        editor.run(() => {
          if (exists) {
            editor.deleteShape(arrowShapeId);
          }

          editor.createShape<TLArrowShape>({
            id: arrowShapeId,
            type: 'arrow',
            x: startX,
            y: startY,
            props: {
              color,
              size: 'm',
              font: 'sans',
              arrowheadStart: 'none',
              arrowheadEnd: 'arrow',
              start: { x: 0, y: 0 },
              end: { x: endX - startX, y: endY - startY },
              bend,
              text: label,
            },
          });

          const startBinding: Omit<TLArrowBinding, 'typeName' | 'meta'> & {
            meta?: Record<string, never>;
          } = {
            id: createBindingId(),
            type: 'arrow',
            fromId: arrowShapeId,
            toId: fromShapeId,
            props: {
              terminal: 'start',
              normalizedAnchor: { x: 0.5, y: 0.5 },
              isExact: false,
              isPrecise: false,
              snap: 'none',
            },
          };

          const endBinding: Omit<TLArrowBinding, 'typeName' | 'meta'> & {
            meta?: Record<string, never>;
          } = {
            id: createBindingId(),
            type: 'arrow',
            fromId: arrowShapeId,
            toId: toShapeId,
            props: {
              terminal: 'end',
              normalizedAnchor: { x: 0.5, y: 0.5 },
              isExact: false,
              isPrecise: false,
              snap: 'none',
            },
          };

          editor.createBindings([startBinding, endBinding]);
        });

        return {
          success: true,
          elementId: aiId,
          message: `Panah "${aiId}" dari "${fromAiId}" ke "${toAiId}" berhasil digambar.`,
        };
      },
      [resolveExistingShapeId, resolveOrCreateShapeId]
    );

    const handleHighlightFocus = useCallback(
      (editor: Editor, rawArgs: Record<string, unknown>): BoardToolExecutionResult => {
        const args = rawArgs as Partial<HighlightFocusArgs> & { elementId?: string };

        const requestedIds: string[] = [];
        if (Array.isArray(args.elementIds)) {
          for (const item of args.elementIds) {
            if (typeof item === 'string' && item.trim()) {
              requestedIds.push(item.trim());
            }
          }
        } else if (typeof args.elementId === 'string' && args.elementId.trim()) {
          requestedIds.push(args.elementId.trim());
        }

        if (requestedIds.length === 0) {
          return {
            success: false,
            message: 'Daftar elementIds kosong.',
            error: 'EMPTY_ELEMENT_IDS',
          };
        }

        const matchedShapeIds: TLShapeId[] = [];
        const matchedAiIds: string[] = [];
        const boundsList: Box[] = [];

        for (const aiId of requestedIds) {
          const group = relatedShapesRef.current.get(aiId);
          if (group && group.length > 0) {
            let added = false;
            for (const sid of group) {
              const b = editor.getShapePageBounds(sid);
              if (b) {
                boundsList.push(b);
                matchedShapeIds.push(sid);
                added = true;
              }
            }
            if (added) {
              matchedAiIds.push(aiId);
            }
            continue;
          }

          const shapeId = resolveExistingShapeId(editor, aiId);
          if (!shapeId) continue;
          const shapeBounds = editor.getShapePageBounds(shapeId);
          if (shapeBounds) {
            matchedShapeIds.push(shapeId);
            matchedAiIds.push(aiId);
            boundsList.push(shapeBounds);
          }
        }

        if (boundsList.length === 0) {
          return {
            success: false,
            message: `Tidak ada elemen yang ditemukan untuk ID: ${requestedIds.join(', ')}.`,
            error: 'ELEMENTS_NOT_FOUND',
          };
        }

        const unionBounds = Box.Common(boundsList);
        const padding = Math.max(40, toFiniteNumber(args.padding, 120));
        const shouldSelect = args.select === true;

        editor.run(() => {
          if (shouldSelect) {
            editor.select(...matchedShapeIds);
          } else {
            editor.selectNone();
          }
          zoomWithUiSafeMargin(editor, unionBounds, padding);
        });

        return {
          success: true,
          elementIds: matchedAiIds,
          message: `Kamera difokuskan pada elemen: ${matchedAiIds.join(', ')}.`,
        };
      },
      [resolveExistingShapeId, zoomWithUiSafeMargin]
    );

    const clearBoard = useCallback(() => {
      const editor = editorRef.current;
      idMapRef.current.clear();
      relatedShapesRef.current.clear();
      imageMetaRef.current.clear();
      if (!editor) return;

      editor.run(() => {
        const allIds = Array.from(editor.getCurrentPageShapeIds());
        if (allIds.length > 0) {
          editor.deleteShapes(allIds);
        }
        editor.selectNone();
        editor.resetZoom(undefined, { animation: { duration: 300 } });
      });
    }, []);

    const deleteElement = useCallback(
      (aiId: string): boolean => {
        const editor = editorRef.current;
        if (!editor) return false;
        const group = relatedShapesRef.current.get(aiId);
        if (group && group.length > 0) {
          const alive = group.filter((sid) => Boolean(editor.getShape(sid)));
          if (alive.length > 0) {
            editor.deleteShapes(alive);
          }
          relatedShapesRef.current.delete(aiId);
          idMapRef.current.delete(aiId);
          return true;
        }

        const shapeId = resolveExistingShapeId(editor, aiId);
        if (!shapeId) return false;
        editor.deleteShape(shapeId);
        idMapRef.current.delete(aiId);
        imageMetaRef.current.delete(aiId);
        return true;
      },
      [resolveExistingShapeId]
    );

    const placeUserImage = useCallback(
      (options: PlacedImageOptions): { aiId: string; width: number; height: number } => {
        const editor = editorRef.current;
        if (!editor) {
          return { aiId: options.aiId, width: options.width, height: options.height };
        }
        placeImageInternal(editor, options);
        return { aiId: options.aiId, width: options.width, height: options.height };
      },
      [placeImageInternal]
    );

    const executeToolCall = useCallback(
      async (toolCall: BoardToolCall): Promise<BoardToolExecutionResult> => {
        const editor = editorRef.current;
        if (!editor) {
          return {
            success: false,
            message: 'Papan tulis belum siap.',
            error: 'EDITOR_NOT_READY',
          };
        }

        try {
          switch (toolCall.name) {
            case 'generate_illustration':
              return await handleGenerateIllustration(editor, toolCall.args);
            case 'annotate_part':
              return handleAnnotatePart(editor, toolCall.args);
            case 'draw_sketch':
              return handleDrawSketch(editor, toolCall.args);
            case 'write_math_formula':
              return await handleWriteMathFormula(editor, toolCall.args);
            case 'write_board_point':
              return await handleWriteBoardPoint(editor, toolCall.args);
            case 'draw_shape_node':
              return handleDrawShapeNode(editor, toolCall.args);
            case 'draw_arrow':
              return handleDrawArrow(editor, toolCall.args);
            case 'highlight_focus':
              return handleHighlightFocus(editor, toolCall.args);
            case 'clear_board':
              clearBoard();
              return {
                success: true,
                message: 'Seluruh elemen di papan tulis telah dibersihkan.',
              };
            default:
              return {
                success: false,
                message: `Tool "${toolCall.name}" tidak dikenali oleh papan tulis.`,
                error: 'UNKNOWN_TOOL',
              };
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Kesalahan eksekusi papan tulis.';
          return {
            success: false,
            message,
            error: 'EXECUTION_ERROR',
          };
        }
      },
      [
        clearBoard,
        handleAnnotatePart,
        handleDrawArrow,
        handleDrawShapeNode,
        handleDrawSketch,
        handleGenerateIllustration,
        handleHighlightFocus,
        handleWriteBoardPoint,
        handleWriteMathFormula,
      ]
    );

    useImperativeHandle(
      ref,
      () => ({
        executeToolCall,
        placeUserImage,
        clearBoard,
        deleteElement,
        getMappedIds: () => Array.from(idMapRef.current.keys()),
      }),
      [clearBoard, deleteElement, executeToolCall, placeUserImage]
    );

    const handleMount = useCallback(
      (editor: Editor) => {
        editorRef.current = editor;
        onReady?.();
      },
      [onReady]
    );

    return (
      <div className="whiteboard-container">
        <Tldraw onMount={handleMount} inferDarkMode={false} />
      </div>
    );
  }
);
