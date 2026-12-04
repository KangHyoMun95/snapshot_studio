import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type Konva from 'konva';
import { Circle, Group, Image as KonvaImage, Layer, Line, Rect, Stage } from 'react-konva';
import type { BoxPrompt, PointPrompt, Prompts } from '@/lib/api/segmentation';
import {
  canvasToImage,
  clampToImage,
  fitTransform,
  panBy,
  zoomAt,
  type Point,
  type Size,
  type ViewTransform,
} from '@/lib/coordinates/view-transform';
import { applyMaskAsAlpha, maskToOverlay } from './mask-image';
import type { DecodedImage } from './mask-io';

export type Tool = 'pan' | 'box' | 'fg' | 'bg' | 'add' | 'subtract';
export type ViewMode = 'overlay' | 'cutout' | 'compare';

const CLICK_TOLERANCE_PX = 4;
const MIN_BOX_PX = 2;
const FOREGROUND_COLOR: [number, number, number] = [16, 185, 129];

interface SegmentationCanvasProps {
  imageUrl: string;
  imageSize: Size;
  /** Decoded source pixels, needed for the transparent preview. */
  source: DecodedImage | null;
  mask: Uint8Array | null;
  /** Increment whenever `mask` is changed in place. */
  maskVersion: number;
  viewMode: ViewMode;
  overlayOpacity: number;
  compareSplit: number;
  tool: Tool;
  brushRadius: number;
  prompts: Prompts;
  onBoxChange: (box: BoxPrompt | null) => void;
  onPointAdd: (point: PointPrompt) => void;
  onStrokeStart: (point: [number, number]) => void;
  onStrokeMove: (point: [number, number]) => void;
  onStrokeEnd: () => void;
}

function useLoadedImage(url: string): HTMLImageElement | null {
  const [state, setState] = useState<{ url: string; image: HTMLImageElement } | null>(null);
  useEffect(() => {
    const image = new window.Image();
    let active = true;
    image.onload = () => {
      if (active) setState({ url, image });
    };
    image.src = url;
    return () => {
      active = false;
    };
  }, [url]);
  return state?.url === url ? state.image : null;
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function makeChecker(): HTMLCanvasElement {
  const canvas = makeCanvas(16, 16);
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 16, 16);
    context.fillStyle = '#d4d4d8';
    context.fillRect(0, 0, 8, 8);
    context.fillRect(8, 8, 8, 8);
  }
  return canvas;
}

/**
 * Konva canvas for segmentation. One Group carries the view transform, so the image,
 * mask overlay, prompts and brush strokes are all in original-image pixels.
 */
export function SegmentationCanvas({
  imageUrl,
  imageSize,
  source,
  mask,
  maskVersion,
  viewMode,
  overlayOpacity,
  compareSplit,
  tool,
  brushRadius,
  prompts,
  onBoxChange,
  onPointAdd,
  onStrokeStart,
  onStrokeMove,
  onStrokeEnd,
}: SegmentationCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<Konva.Layer>(null);
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<ViewTransform | null>(null);
  const [fitted, setFitted] = useState(false);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [draftBox, setDraftBox] = useState<{ start: Point; end: Point } | null>(null);
  const gesture = useRef<
    | { kind: 'pan'; last: Point }
    | { kind: 'box'; start: Point }
    | { kind: 'stroke' }
    | { kind: 'point'; start: Point; foreground: boolean }
    | null
  >(null);

  const image = useLoadedImage(imageUrl);
  const checker = useMemo(makeChecker, []);
  const overlayCanvas = useMemo(
    () => makeCanvas(imageSize.width, imageSize.height),
    [imageSize.width, imageSize.height],
  );
  const cutoutCanvas = useMemo(
    () => makeCanvas(imageSize.width, imageSize.height),
    [imageSize.width, imageSize.height],
  );

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setContainer({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (container.width > 0 && container.height > 0) setView(fitTransform(container, imageSize));
  }, [container, imageSize]);

  useEffect(() => {
    if (!fitted && container.width > 0 && container.height > 0) {
      fit();
      setFitted(true);
    }
  }, [fit, fitted, container]);

  // Redraw the offscreen overlay / cutout whenever the mask (or how it is shown) changes.
  useEffect(() => {
    if (!mask) return;
    const { width, height } = imageSize;
    if (viewMode === 'overlay') {
      overlayCanvas
        .getContext('2d')
        ?.putImageData(
          new ImageData(
            maskToOverlay(mask, FOREGROUND_COLOR, overlayOpacity) as Uint8ClampedArray<ArrayBuffer>,
            width,
            height,
          ),
          0,
          0,
        );
    } else if (source && source.width === width && source.height === height) {
      cutoutCanvas
        .getContext('2d')
        ?.putImageData(
          new ImageData(
            applyMaskAsAlpha(source.rgba, mask) as Uint8ClampedArray<ArrayBuffer>,
            width,
            height,
          ),
          0,
          0,
        );
    }
    layerRef.current?.batchDraw();
  }, [mask, maskVersion, viewMode, overlayOpacity, source, imageSize, overlayCanvas, cutoutCanvas]);

  const pointer = (stage: Konva.Stage): Point | null => stage.getPointerPosition();
  const toImage = (canvasPoint: Point): Point =>
    view ? canvasToImage(view, canvasPoint) : canvasPoint;
  const inside = (p: Point) =>
    p.x >= 0 && p.y >= 0 && p.x <= imageSize.width && p.y <= imageSize.height;

  const handleWheel = (event: Konva.KonvaEventObject<WheelEvent>) => {
    event.evt.preventDefault();
    const anchor = pointer(event.target.getStage()!);
    if (view && anchor) setView(zoomAt(view, anchor, Math.exp(-event.evt.deltaY * 0.0015)));
  };

  const handleDown = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const canvasPoint = pointer(event.target.getStage()!);
    if (!canvasPoint || !view) return;
    const imagePoint = toImage(canvasPoint);
    if (tool === 'pan') {
      gesture.current = { kind: 'pan', last: canvasPoint };
    } else if (tool === 'box') {
      const start = clampToImage(imagePoint, imageSize);
      gesture.current = { kind: 'box', start };
      setDraftBox({ start, end: start });
    } else if (tool === 'add' || tool === 'subtract') {
      if (!mask) return;
      gesture.current = { kind: 'stroke' };
      onStrokeStart([imagePoint.x, imagePoint.y]);
    } else {
      gesture.current = { kind: 'point', start: canvasPoint, foreground: tool === 'fg' };
    }
  };

  const handleMove = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const canvasPoint = pointer(event.target.getStage()!);
    if (!canvasPoint || !view) return;
    setCursor(canvasPoint);
    const state = gesture.current;
    const imagePoint = toImage(canvasPoint);
    if (state?.kind === 'pan') {
      setView(panBy(view, canvasPoint.x - state.last.x, canvasPoint.y - state.last.y));
      state.last = canvasPoint;
    } else if (state?.kind === 'box') {
      setDraftBox({ start: state.start, end: clampToImage(imagePoint, imageSize) });
    } else if (state?.kind === 'stroke') {
      onStrokeMove([imagePoint.x, imagePoint.y]);
    }
  };

  const handleUp = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const state = gesture.current;
    gesture.current = null;
    if (!state) return;
    const canvasPoint = pointer(event.target.getStage()!);
    if (state.kind === 'box' && draftBox) {
      const x = Math.min(draftBox.start.x, draftBox.end.x);
      const y = Math.min(draftBox.start.y, draftBox.end.y);
      const width = Math.abs(draftBox.end.x - draftBox.start.x);
      const height = Math.abs(draftBox.end.y - draftBox.start.y);
      if (width >= MIN_BOX_PX && height >= MIN_BOX_PX) onBoxChange({ x, y, width, height });
      setDraftBox(null);
    } else if (state.kind === 'stroke') {
      onStrokeEnd();
    } else if (state.kind === 'point' && canvasPoint && view) {
      const moved = Math.hypot(canvasPoint.x - state.start.x, canvasPoint.y - state.start.y);
      const imagePoint = toImage(canvasPoint);
      if (moved <= CLICK_TOLERANCE_PX && inside(imagePoint)) {
        onPointAdd({ x: imagePoint.x, y: imagePoint.y, foreground: state.foreground });
      }
    }
  };

  const zoom = view?.zoom ?? 1;
  const brushing = tool === 'add' || tool === 'subtract';
  const showCutout = viewMode !== 'overlay';
  const splitX = imageSize.width * compareSplit;
  const box = draftBox
    ? {
        x: Math.min(draftBox.start.x, draftBox.end.x),
        y: Math.min(draftBox.start.y, draftBox.end.y),
        width: Math.abs(draftBox.end.x - draftBox.start.x),
        height: Math.abs(draftBox.end.y - draftBox.start.y),
      }
    : prompts.box;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-white px-3 py-2 text-sm">
        <button type="button" className="rounded border border-border px-2 py-1" onClick={fit}>
          Vừa khung
        </button>
        <button
          type="button"
          aria-label="Phóng to"
          className="rounded border border-border px-2 py-1"
          onClick={() =>
            view && setView(zoomAt(view, { x: container.width / 2, y: container.height / 2 }, 1.25))
          }
        >
          +
        </button>
        <button
          type="button"
          aria-label="Thu nhỏ"
          className="rounded border border-border px-2 py-1"
          onClick={() =>
            view && setView(zoomAt(view, { x: container.width / 2, y: container.height / 2 }, 0.8))
          }
        >
          −
        </button>
        <span className="text-muted-foreground" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
      </div>
      <div
        ref={containerRef}
        className="relative min-h-0 flex-1 overflow-hidden bg-muted"
        style={{ cursor: tool === 'pan' ? 'grab' : brushing ? 'none' : 'crosshair' }}
      >
        {view && container.width > 0 && (
          <Stage
            width={container.width}
            height={container.height}
            onWheel={handleWheel}
            onMouseDown={handleDown}
            onTouchStart={handleDown}
            onMouseMove={handleMove}
            onTouchMove={handleMove}
            onMouseUp={handleUp}
            onTouchEnd={handleUp}
            onMouseLeave={() => {
              setCursor(null);
              if (gesture.current?.kind === 'stroke') onStrokeEnd();
              gesture.current = null;
              setDraftBox(null);
            }}
          >
            <Layer ref={layerRef} listening={false}>
              <Group x={view.offsetX} y={view.offsetY} scaleX={view.zoom} scaleY={view.zoom}>
                {showCutout && (
                  <>
                    <Rect
                      width={imageSize.width}
                      height={imageSize.height}
                      fillPatternImage={checker as unknown as HTMLImageElement}
                      fillPatternScale={{ x: 1 / zoom, y: 1 / zoom }}
                    />
                    <KonvaImage
                      image={cutoutCanvas}
                      width={imageSize.width}
                      height={imageSize.height}
                    />
                  </>
                )}
                {(viewMode === 'overlay' || viewMode === 'compare') && image && (
                  <Group
                    clipX={0}
                    clipY={0}
                    clipWidth={viewMode === 'compare' ? splitX : imageSize.width}
                    clipHeight={imageSize.height}
                  >
                    <KonvaImage image={image} width={imageSize.width} height={imageSize.height} />
                  </Group>
                )}
                {viewMode === 'overlay' && mask && (
                  <KonvaImage
                    image={overlayCanvas}
                    width={imageSize.width}
                    height={imageSize.height}
                  />
                )}
                {viewMode === 'compare' && (
                  <Line
                    points={[splitX, 0, splitX, imageSize.height]}
                    stroke="#2563eb"
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                  />
                )}
                {box && (
                  <Rect
                    x={box.x}
                    y={box.y}
                    width={box.width}
                    height={box.height}
                    stroke="#2563eb"
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                    dash={[6, 4]}
                  />
                )}
                {prompts.points.map((point, index) => (
                  <Circle
                    key={`${point.x}:${point.y}:${index}`}
                    x={point.x}
                    y={point.y}
                    radius={6 / zoom}
                    fill={point.foreground ? '#10b981' : '#ef4444'}
                    stroke="#ffffff"
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                  />
                ))}
              </Group>
            </Layer>
            {brushing && cursor && (
              <Layer listening={false}>
                <Circle
                  x={cursor.x}
                  y={cursor.y}
                  radius={Math.max(brushRadius * zoom, 1)}
                  stroke={tool === 'add' ? '#10b981' : '#ef4444'}
                  strokeWidth={2}
                />
              </Layer>
            )}
          </Stage>
        )}
      </div>
    </div>
  );
}
