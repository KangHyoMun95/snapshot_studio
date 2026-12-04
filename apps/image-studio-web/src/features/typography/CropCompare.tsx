import type { CSSProperties } from 'react';
import type { Size } from '@/lib/coordinates/view-transform';

export type CompareLayout = 'side' | 'overlay';

interface CropCompareProps {
  sourceUrl: string;
  imageSize: Size;
  /** The analysed crop in original-image pixels. */
  crop: { x: number; y: number; width: number; height: number };
  /** Object URL of the rendered text (transparent PNG of the crop size), if available. */
  renderUrl: string | null;
  renderError: string | null;
  /** Background the rendered text is shown on in the side-by-side layout. */
  backgroundColor: string | null;
  layout: CompareLayout;
  opacity: number;
}

const MAX_WIDTH = 520;
const MAX_HEIGHT = 360;

/**
 * Source crop next to (or under) the rendered text. Plain DOM: the crop is positioned with
 * a CSS background, so one screen pixel grid maps to image pixels (``scale`` screen pixels
 * per image pixel, drawn without smoothing when magnified).
 */
export function CropCompare({
  sourceUrl,
  imageSize,
  crop,
  renderUrl,
  renderError,
  backgroundColor,
  layout,
  opacity,
}: CropCompareProps) {
  const scale = Math.min(MAX_WIDTH / crop.width, MAX_HEIGHT / crop.height, 8);
  const width = Math.round(crop.width * scale);
  const height = Math.round(crop.height * scale);
  const rendering: CSSProperties['imageRendering'] = scale >= 3 ? 'pixelated' : 'auto';
  const sourceStyle: CSSProperties = {
    width,
    height,
    backgroundImage: `url(${sourceUrl})`,
    backgroundSize: `${imageSize.width * scale}px ${imageSize.height * scale}px`,
    backgroundPosition: `${-crop.x * scale}px ${-crop.y * scale}px`,
    backgroundRepeat: 'no-repeat',
    imageRendering: rendering,
  };
  const rendered = renderUrl ? (
    <img
      src={renderUrl}
      alt="Chữ được dựng lại theo kiểu chữ hiện tại"
      style={{ width, height, imageRendering: rendering }}
      draggable={false}
    />
  ) : null;

  return (
    <div className="grid gap-3" data-testid="crop-compare">
      {renderError && (
        <p
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800"
        >
          {renderError}
        </p>
      )}
      {layout === 'side' ? (
        <div className="flex flex-wrap gap-4">
          <figure className="grid gap-1">
            <div
              style={sourceStyle}
              className="border border-border"
              aria-label="Ảnh gốc"
              role="img"
            />
            <figcaption className="text-xs text-muted-foreground">
              Ảnh gốc (vùng đã phân tích)
            </figcaption>
          </figure>
          <figure className="grid gap-1">
            <div
              className="border border-border"
              style={{ width, height, background: backgroundColor ?? '#ffffff' }}
            >
              {rendered}
            </div>
            <figcaption className="text-xs text-muted-foreground">
              Chữ dựng lại (ước đoán)
            </figcaption>
          </figure>
        </div>
      ) : (
        <figure className="grid gap-1">
          <div
            className="relative border border-border"
            style={sourceStyle}
            aria-label="Ảnh gốc"
            role="img"
          >
            {renderUrl && (
              <img
                src={renderUrl}
                alt="Chữ dựng lại chồng lên ảnh gốc"
                className="absolute inset-0"
                style={{ width, height, opacity, imageRendering: rendering }}
                draggable={false}
              />
            )}
          </div>
          <figcaption className="text-xs text-muted-foreground">
            Chữ dựng lại chồng lên ảnh gốc ({Math.round(opacity * 100)}%)
          </figcaption>
        </figure>
      )}
    </div>
  );
}
