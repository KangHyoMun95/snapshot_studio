import { useState } from 'react';
import type { PolygonPoints, TextRegion } from '@/lib/api/ocr';
import { effectiveBox, effectiveText, formatConfidence, samePolygon } from './regions';

const buttonClass =
  'rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50';

interface RegionDetailProps {
  region: TextRegion;
  draftPolygon: PolygonPoints | null;
  busy: boolean;
  onSaveText: (text: string) => void;
  onRestoreText: () => void;
  onSaveGeometry: () => void;
  onDiscardGeometry: () => void;
  onRestoreGeometry: () => void;
}

export function RegionDetail({
  region,
  draftPolygon,
  busy,
  onSaveText,
  onRestoreText,
  onSaveGeometry,
  onDiscardGeometry,
  onRestoreGeometry,
}: RegionDetailProps) {
  const [text, setText] = useState(effectiveText(region));
  const box = effectiveBox(region);
  const textChanged = text.trim() !== effectiveText(region);
  const geometryChanged =
    draftPolygon !== null &&
    !samePolygon(draftPolygon, region.corrected_polygon ?? region.raw_polygon);

  return (
    <section aria-labelledby="region-title" className="grid gap-3">
      <h3 id="region-title" className="text-sm font-semibold">
        Vùng chữ #{region.reading_order + 1}
      </h3>

      <div className="grid gap-1 text-sm">
        <span className="text-xs text-muted-foreground">Kết quả OCR gốc (không bị thay đổi)</span>
        <p className="rounded-md bg-muted px-2 py-1.5">{region.raw_text}</p>
      </div>

      <label className="grid gap-1 text-sm font-medium">
        Văn bản đã chỉnh sửa
        <textarea
          className="min-h-20 rounded-md border border-border bg-white px-2 py-1.5 text-sm font-normal"
          value={text}
          maxLength={5000}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !textChanged || text.trim() === ''}
          onClick={() => onSaveText(text.trim())}
        >
          Lưu văn bản
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || region.corrected_text === null}
          onClick={onRestoreText}
        >
          Khôi phục văn bản gốc
        </button>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Độ tin cậy nhận dạng</dt>
        <dd>{formatConfidence(region.recognition_confidence)}</dd>
        <dt className="text-muted-foreground">Độ tin cậy phát hiện</dt>
        <dd>{formatConfidence(region.detection_confidence)}</dd>
        <dt className="text-muted-foreground">Góc xoay</dt>
        <dd>
          {region.rotation_degrees === null ? 'Không có' : `${region.rotation_degrees.toFixed(1)}°`}
        </dd>
        <dt className="text-muted-foreground">Ngôn ngữ</dt>
        <dd>{region.language ?? 'Không có'}</dd>
        <dt className="text-muted-foreground">Hộp bao (x, y, rộng, cao)</dt>
        <dd>
          {box.x}, {box.y}, {box.width}, {box.height} px
        </dd>
      </dl>

      <p className="text-xs text-muted-foreground">
        Kéo các điểm trắng trên ảnh để chỉnh hình học, rồi bấm Lưu hình học.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !geometryChanged}
          onClick={onSaveGeometry}
        >
          Lưu hình học
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || draftPolygon === null}
          onClick={onDiscardGeometry}
        >
          Hủy thay đổi
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || region.corrected_polygon === null}
          onClick={onRestoreGeometry}
        >
          Khôi phục hình học gốc
        </button>
      </div>
    </section>
  );
}
