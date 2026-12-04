import { useCallback, useEffect, useRef, useState } from 'react';
import type Konva from 'konva';
import { Group, Image as KonvaImage, Layer, Line, Rect, Stage } from 'react-konva';
import type { BoundingBox } from '@/lib/api/ocr';
import {
  canvasToImage,
  fitTransform,
  panBy,
  zoomAt,
  type Point,
  type Size,
  type ViewTransform,
} from '@/lib/coordinates/view-transform';
import { useLoadedImage } from '../segmentation/canvas-utils';
import { fitBox, pixelAt } from '../textmask/text-mask-view';

export type CompareMode = 'before' | 'after' | 'split';

const PIXEL_VIEW_ZOOM = 4; // from here on pixels are drawn as sharp squares, not smoothed

interface CompareCanvasProps {
  beforeUrl: string;
  /** The reconstructed image; ``null`` while no result is selected. */
  afterUrl: string | null;
  imageSize: Size;
  mode: CompareMode;
  /** Position of the split line as a fraction of the image width (0..1). */
  split: number;
  /** Crop the engine worked on, outlined on the image. */
  region: BoundingBox | null;
  showRegion: boolean;
  /** Change ``nonce`` to move the view onto ``box``. */
  focus: { box: BoundingBox; nonce: number } | null;
}

/**
 * Before / after viewer with pan, zoom (down to single pixels) and a split view. One Group
 * carries the view transform so both images and the region outline stay in original-image
 * pixels.
 */
export function CompareCanvas({
  beforeUrl,
  afterUrl,
  imageSize,
  mode,
  split,
  region,
  showRegion,
  focus,
}: CompareCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<ViewTransform | null>(null);
  const [fitted, setFitted] = useState(false);
  const [cursor, setCursor] = useState<Point | null>(null);
  const drag = useRef<Point | null>(null);

  const before = useLoadedImage(beforeUrl);
  const after = useLoadedImage(afterUrl ?? beforeUrl);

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

  const pointer = (stage: Konva.Stage): Point | null => stage.getPointerPosition();

  const handleMove = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const point = pointer(event.target.getStage()!);
    if (!point || !view) return;
    setCursor(point);
    if (drag.current) {
      setView(panBy(view, point.x - drag.current.x, point.y - drag.current.y));
      drag.current = point;
    }
  };

  const zoom = view?.zoom ?? 1;
  const hasAfter = afterUrl !== null;
  const effectiveMode: CompareMode = hasAfter ? mode : 'before';
  const splitX = imageSize.width * split;
  const imagePoint = cursor && view ? canvasToImage(view, cursor) : null;
  const readout = imagePoint ? pixelAt(imagePoint.x, imagePoint.y) : null;
  const readoutInside =
    readout !== null &&
    readout[0] >= 0 &&
    readout[1] >= 0 &&
    readout[0] < imageSize.width &&
    readout[1] < imageSize.height;
  const centre = { x: container.width / 2, y: container.height / 2 };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-white px-3 py-2 text-sm">
        <button type="button" className="rounded border border-border px-2 py-1" onClick={fit}>
          Vừa khung
        </button>
        <button
          type="button"
          className="rounded border border-border px-2 py-1"
          onClick={() => view && setView(zoomAt(view, centre, 1 / view.zoom))}
        >
          1:1
        </button>
        <button
          type="button"
          aria-label="Phóng to"
          className="rounded border border-border px-2 py-1"
          onClick={() => view && setView(zoomAt(view, centre, 1.5))}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Thu nhỏ"
          className="rounded border border-border px-2 py-1"
          onClick={() => view && setView(zoomAt(view, centre, 0.67))}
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
        style={{ cursor: 'grab' }}
      >
        {view && container.width > 0 && (
          <Stage
            width={container.width}
            height={container.height}
            onWheel={(event) => {
              event.evt.preventDefault();
              const anchor = pointer(event.target.getStage()!);
              if (view && anchor)
                setView(zoomAt(view, anchor, Math.exp(-event.evt.deltaY * 0.0015)));
            }}
            onMouseDown={(event) => {
              drag.current = pointer(event.target.getStage()!);
            }}
            onTouchStart={(event) => {
              drag.current = pointer(event.target.getStage()!);
            }}
            onMouseMove={handleMove}
            onTouchMove={handleMove}
            onMouseUp={() => {
              drag.current = null;
            }}
            onTouchEnd={() => {
              drag.current = null;
            }}
            onMouseLeave={() => {
              drag.current = null;
              setCursor(null);
            }}
          >
            <Layer listening={false} imageSmoothingEnabled={zoom < PIXEL_VIEW_ZOOM}>
              <Group x={view.offsetX} y={view.offsetY} scaleX={view.zoom} scaleY={view.zoom}>
                {effectiveMode !== 'after' && before && (
                  <Group
                    clipX={0}
                    clipY={0}
                    clipWidth={effectiveMode === 'split' ? splitX : imageSize.width}
                    clipHeight={imageSize.height}
                  >
                    <KonvaImage image={before} width={imageSize.width} height={imageSize.height} />
                  </Group>
                )}
                {effectiveMode !== 'before' && after && (
                  <Group
                    clipX={effectiveMode === 'split' ? splitX : 0}
                    clipY={0}
                    clipWidth={
                      effectiveMode === 'split' ? imageSize.width - splitX : imageSize.width
                    }
                    clipHeight={imageSize.height}
                  >
                    <KonvaImage image={after} width={imageSize.width} height={imageSize.height} />
                  </Group>
                )}
                {effectiveMode === 'split' && (
                  <Line
                    points={[splitX, 0, splitX, imageSize.height]}
                    stroke="#2563eb"
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                  />
                )}
                {showRegion && region && (
                  <Rect
                    x={region.x}
                    y={region.y}
                    width={region.width}
                    height={region.height}
                    stroke="#7c3aed"
                    strokeWidth={1.5}
                    strokeScaleEnabled={false}
                    dash={[6, 4]}
                  />
                )}
              </Group>
            </Layer>
          </Stage>
        )}
      </div>
    </div>
  );
}
