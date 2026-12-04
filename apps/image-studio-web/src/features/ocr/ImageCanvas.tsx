import { useCallback, useEffect, useRef, useState } from 'react';
import type Konva from 'konva';
import { Circle, Group, Image as KonvaImage, Layer, Line, Rect, Stage } from 'react-konva';
import {
  clampToImage,
  fitTransform,
  panBy,
  zoomAt,
  type Point,
  type Size,
  type ViewTransform,
} from '@/lib/coordinates/view-transform';
import type { PolygonPoints, TextRegion } from '@/lib/api/ocr';
import { confidenceColor, effectiveBox, effectivePolygon, polygonBounds } from './regions';

const HANDLE_RADIUS_PX = 6;
const CLICK_TOLERANCE_PX = 4;

interface ImageCanvasProps {
  imageUrl: string;
  imageSize: Size;
  regions: TextRegion[];
  selectedId: string | null;
  /** Polygon being edited for the selected region, in image coordinates. */
  draftPolygon: PolygonPoints | null;
  showPolygons: boolean;
  showBoxes: boolean;
  onSelect: (regionId: string | null) => void;
  onDraftChange: (polygon: PolygonPoints) => void;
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

/**
 * Konva canvas. A single Group carries the view transform, so every child (image,
 * polygons, handles) is positioned in original-image pixels and edits come back in
 * image coordinates without conversion. Screen-constant sizes are divided by the zoom.
 */
export function ImageCanvas({
  imageUrl,
  imageSize,
  regions,
  selectedId,
  draftPolygon,
  showPolygons,
  showBoxes,
  onSelect,
  onDraftChange,
}: ImageCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<ViewTransform | null>(null);
  const [fitted, setFitted] = useState(false);
  const image = useLoadedImage(imageUrl);
  const pan = useRef<{ start: Point; last: Point; moved: boolean } | null>(null);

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
    if (container.width > 0 && container.height > 0) {
      setView(fitTransform(container, imageSize));
    }
  }, [container, imageSize]);

  // Fit once the container has a size; later resizes keep the user's zoom and pan.
  useEffect(() => {
    if (!fitted && container.width > 0 && container.height > 0) {
      fit();
      setFitted(true);
    }
  }, [fit, fitted, container]);

  useEffect(() => {
    setFitted(false);
  }, [imageSize.width, imageSize.height]);

  const pointer = (stage: Konva.Stage): Point | null => stage.getPointerPosition();

  const zoomBy = (factor: number) => {
    if (view) setView(zoomAt(view, { x: container.width / 2, y: container.height / 2 }, factor));
  };

  const handleWheel = (event: Konva.KonvaEventObject<WheelEvent>) => {
    event.evt.preventDefault();
    const anchor = pointer(event.target.getStage()!);
    if (view && anchor) setView(zoomAt(view, anchor, Math.exp(-event.evt.deltaY * 0.0015)));
  };

  const handlePointerDown = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (event.target.name() === 'handle') return;
    const start = pointer(event.target.getStage()!);
    if (start) pan.current = { start, last: start, moved: false };
  };

  const handlePointerMove = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const state = pan.current;
    const now = pointer(event.target.getStage()!);
    if (!state || !now || !view) return;
    if (Math.hypot(now.x - state.start.x, now.y - state.start.y) > CLICK_TOLERANCE_PX) {
      state.moved = true;
    }
    if (state.moved) {
      setView(panBy(view, now.x - state.last.x, now.y - state.last.y));
    }
    state.last = now;
  };

  const handlePointerUp = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const state = pan.current;
    pan.current = null;
    // A click (no drag) on empty canvas or on the image clears the selection.
    if (state && !state.moved && event.target.name() !== 'region') onSelect(null);
  };

  const zoom = view?.zoom ?? 1;
  const selected = regions.find((region) => region.id === selectedId) ?? null;
  const handles = selected ? (draftPolygon ?? effectivePolygon(selected)) : null;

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
            setView(zoomAt(view, { x: container.width / 2, y: container.height / 2 }, 1 / zoom))
          }
        >
          100%
        </button>
        <button
          type="button"
          aria-label="Phóng to"
          className="rounded border border-border px-2 py-1"
          onClick={() => zoomBy(1.25)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Thu nhỏ"
          className="rounded border border-border px-2 py-1"
          onClick={() => zoomBy(0.8)}
        >
          −
        </button>
        <span className="text-muted-foreground" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <span className="text-xs text-muted-foreground">Cuộn để thu phóng, kéo để di chuyển.</span>
      </div>
      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden bg-muted">
        {view && container.width > 0 && (
          <Stage
            width={container.width}
            height={container.height}
            onWheel={handleWheel}
            onMouseDown={handlePointerDown}
            onTouchStart={handlePointerDown}
            onMouseMove={handlePointerMove}
            onTouchMove={handlePointerMove}
            onMouseUp={handlePointerUp}
            onTouchEnd={handlePointerUp}
            onMouseLeave={() => {
              pan.current = null;
            }}
          >
            <Layer>
              <Group x={view.offsetX} y={view.offsetY} scaleX={view.zoom} scaleY={view.zoom}>
                {image && (
                  <KonvaImage
                    image={image}
                    width={imageSize.width}
                    height={imageSize.height}
                    listening={false}
                  />
                )}
                {regions.map((region) => {
                  const isSelected = region.id === selectedId;
                  const color = isSelected
                    ? '#2563eb'
                    : confidenceColor(region.recognition_confidence);
                  const polygon =
                    isSelected && draftPolygon ? draftPolygon : effectivePolygon(region);
                  const box =
                    isSelected && draftPolygon ? polygonBounds(draftPolygon) : effectiveBox(region);
                  return (
                    <Group key={region.id}>
                      {showBoxes && (
                        <Rect
                          x={box.x}
                          y={box.y}
                          width={box.width}
                          height={box.height}
                          stroke={color}
                          strokeWidth={1}
                          strokeScaleEnabled={false}
                          dash={[4, 3]}
                          opacity={0.7}
                          listening={false}
                        />
                      )}
                      {showPolygons && (
                        <Line
                          name="region"
                          points={polygon.flat()}
                          closed
                          stroke={color}
                          strokeWidth={isSelected ? 3 : 2}
                          strokeScaleEnabled={false}
                          fill={isSelected ? 'rgba(37,99,235,0.18)' : 'rgba(0,0,0,0.04)'}
                          onClick={() => onSelect(region.id)}
                          onTap={() => onSelect(region.id)}
                        />
                      )}
                    </Group>
                  );
                })}
                {handles?.map(([x, y], index) => {
                  return (
                    <Circle
                      key={index}
                      name="handle"
                      x={x}
                      y={y}
                      radius={HANDLE_RADIUS_PX / view.zoom}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth={2}
                      strokeScaleEnabled={false}
                      draggable
                      onDragMove={(event) => {
                        const next = clampToImage(
                          { x: event.target.x(), y: event.target.y() },
                          imageSize,
                        );
                        const polygon = handles.map<[number, number]>((point, i) =>
                          i === index ? [next.x, next.y] : point,
                        );
                        onDraftChange(polygon);
                      }}
                    />
                  );
                })}
              </Group>
            </Layer>
          </Stage>
        )}
      </div>
    </div>
  );
}
