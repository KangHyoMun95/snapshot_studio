import type { TextRegion } from '@/lib/api/ocr';

export const region: TextRegion = {
  id: 'r'.repeat(32),
  run_id: 'u'.repeat(32),
  source_asset_id: 'a'.repeat(32),
  reading_order: 0,
  raw_text: 'raw',
  raw_polygon: [
    [10, 20],
    [110, 20],
    [110, 50],
    [10, 50],
  ],
  raw_bbox: { x: 10, y: 20, width: 100, height: 30 },
  detection_confidence: 0.8,
  recognition_confidence: 0.97,
  rotation_degrees: 0,
  language: 'vi',
  corrected_text: null,
  corrected_polygon: null,
  corrected_bbox: null,
  corrected_at: null,
};
