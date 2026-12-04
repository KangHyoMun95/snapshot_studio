import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type Konva from 'konva';
import { Circle, Group, Image as KonvaImage, Layer, Line, Rect, Stage } from 'react-konva';
import type { BoundingBox, PolygonPoints } from '@/lib/api/ocr';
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
import { makeCanvas, useLoadedImage } from '../segmentation/canvas-utils';
import { maskToGrayRgba, maskToOverlay } from '../segmentation/mask-image';
import { fitBox, pixelAt, regionAt } from './text-mask-view';

export type TextTool = 'pan' | 'region' | 'add' | 'subtract';
export type TextViewMode = 'overlay' | 'mask' | 'compare';

export interface CanvasRegion {
  id: string;
  polygon: PolygonPoints;
}

const CLICK_TOLERANCE_PX = 4;
const MIN_BOX_PX = 2;
const PIXEL_VIEW_ZOOM = 4; // from here on pixels are drawn as sharp squares, not smoothed
const OVERLAY_COLOR: [number, number, number] = [236, 72, 153];

interface TextMaskCanvasProps {
  imageUrl: string;
  imageSize: Size;
  mask: Uint8Array | null;
  /** Increment whenever `mask` is changed in place. */
  maskVersion: number;
  viewMode: TextViewMode;
  overlayOpacity: number;
  compareSplit: number;
  tool: TextTool;
  brushRadius: number;
  regions: CanvasRegion[];
  selectedRegionId: string | null;
  customRegion: BoundingBox | null;
  /** Change ``nonce`` to move the view onto ``box``. */
  focus: { box: BoundingBox; nonce: number } | null;
  onSelectRegion: (id: string | null) => void;
  onCustomRegionChange: (box: BoundingBox | null) => void;
  onStrokeStart: (point: [number, number]) => void;
  onStrokeMove: (point: [number, number]) => void;
  onStrokeEnd: () => void;
}

/**
 * Konva canvas for text masks. One Group carries the view transform, so the image, the
 * mask, the region outlines and the brush strokes are all in original-image pixels.
 */
export function TextMaskCanvas({
  imageUrl,
  imageSize,
  mask,
  maskVersion,
  viewMode,
  overlayOpacity,
  compareSplit,
  tool,
  brushRadius,
  regions,
  selectedRegionId,
  customRegion,
  focus,
  onSelectRegion,
  onCustomRegionChange,
  onStrokeStart,
  onStrokeMove,
  onStrokeEnd,
}: TextMaskCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<Konva.Layer>(null);
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<ViewTransform | null>(null);
  const [fitted, setFitted] = useState(false);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [imageCursor, setImageCursor] = useState<Point | null>(null);
  const [draftBox, setDraftBox] = useState<{ start: Point; end: Point } | null>(null);
  const gesture = useRef<
    | { kind: 'pan'; last: Point; start: Point }
    | { kind: 'region'; start: Point }
    | { kind: 'stroke' }
    | null
  >(null);

  const image = useLoadedImage(imageUrl);
  const overlayCanvas = useMemo(
    () => makeCanvas(imageSize.width, imageSize.height),
    [imageSize.width, imageSize.height],
  );
  const maskCanvas = useMemo(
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

  const lastFocus = useRef<number | null>(null);
  useEffect(() => {
    if (!focus || focus.nonce === lastFocus.current) return;
    if (container.width === 0 || container.height === 0) return;
    lastFocus.current = focus.nonce;
    setView(fitBox(container, focus.box));
  }, [focus, container]);

  // Redraw the offscreen bitmaps whenever the mask (or how it is shown) changes.
  useEffect(() => {
    if (!mask) return;
    const { width, height } = imageSize;
    if (viewMode === 'overlay') {
      overlayCanvas
        .getContext('2d')
        ?.putImageData(
          new ImageData(
            maskToOverlay(mask, OVERLAY_COLOR, overlayOpacity) as Uint8ClampedArray<ArrayBuffer>,
            width,
            height,
          ),
          0,
          0,
        );
    } else {
      maskCanvas
        .getContext('2d')
        ?.putImageData(
          new ImageData(maskToGrayRgba(mask) as Uint8ClampedArray<ArrayBuffer>, width, height),
          0,
          0,
        );
    }
    layerRef.current?.batchDraw();
  }, [mask, maskVersion, viewMode, overlayOpacity, imageSize, overlayCanvas, maskCanvas]);

  const pointer = (stage: Konva.Stage): Point | null => stage.getPointerPosition();
  const toImage = (canvasPoint: Point): Point =>
    view ? canvasToImage(view, canvasPoint) : canvasPoint;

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
      gesture.current = { kind: 'pan', last: canvasPoint, start: canvasPoint };
    } else if (tool === 'region') {
      const start = clampToImage(imagePoint, imageSize);
      gesture.current = { kind: 'region', start };
      setDraftBox({ start, end: start });
    } else if (mask) {
      gesture.current = { kind: 'stroke' };
      onStrokeStart([imagePoint.x, imagePoint.y]);
    }
  };

  const handleMove = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const canvasPoint = pointer(event.target.getStage()!);
    if (!canvasPoint || !view) return;
    setCursor(canvasPoint);
    const imagePoint = toImage(canvasPoint);
    setImageCursor(imagePoint);
    const state = gesture.current;
    if (state?.kind === 'pan') {
      setView(panBy(view, canvasPoint.x - state.last.x, canvasPoint.y - state.last.y));
      state.last = canvasPoint;
    } else if (state?.kind === 'region') {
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
    if (state.kind === 'region' && draftBox) {
      // Whole pixels, so the custom region is exactly the pixels the user sees outlined.
      const x0 = Math.floor(Math.min(draftBox.start.x, draftBox.end.x));
      const y0 = Math.floor(Math.min(draftBox.start.y, draftBox.end.y));
      const x1 = Math.ceil(Math.max(draftBox.start.x, draftBox.end.x));
      const y1 = Math.ceil(Math.max(draftBox.start.y, draftBox.end.y));
      if (x1 - x0 >= MIN_BOX_PX && y1 - y0 >= MIN_BOX_PX) {
        onCustomRegionChange({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
      }
      setDraftBox(null);
    } else if (state.kind === 'stroke') {
      onStrokeEnd();
    } else if (state.kind === 'pan' && canvasPoint && view) {
      const moved = Math.hypot(canvasPoint.x - state.start.x, canvasPoint.y - state.start.y);
      if (moved <= CLICK_TOLERANCE_PX) {
        const at = toImage(canvasPoint);
        onSelectRegion(regionAt(regions, at.x, at.y));
      }
    }
  };

  const zoom = view?.zoom ?? 1;
  const brushing = tool === 'add' || tool === 'subtract';
  const splitX = imageSize.width * compareSplit;
  const box = draftBox
    ? {
        x: Math.min(draftBox.start.x, draftBox.end.x),
        y: Math.min(draftBox.start.y, draftBox.end.y),
        width: Math.abs(draftBox.end.x - draftBox.start.x),
        height: Math.abs(draftBox.end.y - draftBox.start.y),
      }
    : customRegion;
  const readout = imageCursor ? pixelAt(imageCursor.x, imageCursor.y) : null;
  const readoutInside =
    readout !== null &&
    readout[0] >= 0 &&
    readout[1] >= 0 &&
    readout[0] < imageSize.width &&
    readout[1] < imageSize.height;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-white px-3 py-2 text-sm">
        <button type="button" className="rounded border border-border px-2 py-1" onClick={fit}>
          Vừa khung
        </button>
        <button
          type="button"
          className="rounded border border-border px-2 py-1"
          onClick={() =>
            view &&
            setView(
              zoomAt(view, { x: container.width / 2, y: container.height / 2 }, 1 / view.zoom),
            )
          }
        >
          1:1
        </button>
        <button
          type="button"
          aria-label="Phóng to"
          className="rounded border border-border px-2 py-1"
          onClick={() =>
            view && setView(zoomAt(view, { x: container.width / 2, y: container.height / 2 }, 1.5))
          }
        >
          +
        </button>
        <button
          type="button"
          aria-label="Thu nhỏ"
          className="rounded border border-border px-2 py-1"
          onClick={() =>
            view && setView(zoomAt(view, { x: container.width / 2, y: container.height / 2 }, 0.67))
          }
        >
          −
        </button>
        <span className="text-muted-foreground" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <span className="ml-auto font-mono text-xs text-muted-foreground" data-testid="readout">
          {readoutInside ? `x ${readout[0]}, y ${readout[1]}` : '—'}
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
              setImageCursor(null);
              if (gesture.current?.kind === 'stroke') onStrokeEnd();
              gesture.current = null;
              setDraftBox(null);
            }}
          >
            <Layer ref={layerRef} listening={false} imageSmoothingEnabled={zoom < PIXEL_VIEW_ZOOM}>
              <Group x={view.offsetX} y={view.offsetY} scaleX={view.zoom} scaleY={view.zoom}>
                {viewMode === 'mask' && mask && (
                  <KonvaImage
                    image={maskCanvas}
                    width={imageSize.width}
                    height={imageSize.height}
                  />
                )}
                {(viewMode === 'overlay' || viewMode === 'compare' || !mask) && image && (
                  <Group
                    clipX={0}
                    clipY={0}
                    clipWidth={viewMode === 'compare' ? splitX : imageSize.width}
                    clipHeight={imageSize.height}
                  >
                    <KonvaImage image={image} width={imageSize.width} height={imageSize.height} />
                  </Group>
                )}
                {viewMode === 'compare' && mask && (
                  <Group
                    clipX={splitX}
                    clipY={0}
                    clipWidth={imageSize.width - splitX}
                    clipHeight={imageSize.height}
                  >
                    <KonvaImage
                      image={maskCanvas}
                      width={imageSize.width}
                      height={imageSize.height}
                    />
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
                {regions.map((region) => (
                  <Line
                    key={region.id}
                    points={region.polygon.flat()}
                    closed
                    stroke={region.id === selectedRegionId ? '#2563eb' : '#f59e0b'}
                    strokeWidth={region.id === selectedRegionId ? 2 : 1}
                    strokeScaleEnabled={false}
                  />
                ))}
                {box && (
                  <Rect
                    x={box.x}
                    y={box.y}
                    width={box.width}
                    height={box.height}
                    stroke="#7c3aed"
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                    dash={[6, 4]}
                  />
                )}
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
