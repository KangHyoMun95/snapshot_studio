import { apiRequest, jsonRequest } from './client';

export type OcrRunStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export type OcrLanguage = 'vi' | 'en';

/** Polygon vertices as [x, y] in original-image pixels. */
export type PolygonPoints = [number, number][];

/** Half-open box in original-image pixels. */
export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrRun {
  id: string;
  project_id: string;
  source_asset_id: string;
  provider: string;
  model_id: string | null;
  config: { language?: OcrLanguage; max_inference_side?: number };
  status: OcrRunStatus;
  image_width: number | null;
  image_height: number | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  warnings: string[];
  region_count: number;
}

/** Raw OCR output (`raw_*`) is kept apart from user corrections (`corrected_*`). */
export interface TextRegion {
  id: string;
  run_id: string;
  source_asset_id: string;
  reading_order: number;
  raw_text: string;
  raw_polygon: PolygonPoints;
  raw_bbox: BoundingBox;
  detection_confidence: number | null;
  recognition_confidence: number | null;
  rotation_degrees: number | null;
  language: string | null;
  corrected_text: string | null;
  corrected_polygon: PolygonPoints | null;
  corrected_bbox: BoundingBox | null;
  corrected_at: string | null;
}

const base = (projectId: string) => `/api/v1/projects/${projectId}`;

export const startOcrRun = (projectId: string, assetId: string, language: OcrLanguage) =>
  apiRequest<OcrRun>(
    `${base(projectId)}/assets/${assetId}/ocr-runs`,
    jsonRequest('POST', { language }),
  );

export const listOcrRuns = (projectId: string, assetId: string, signal?: AbortSignal) =>
  apiRequest<OcrRun[]>(`${base(projectId)}/assets/${assetId}/ocr-runs`, { signal });

export const listRegions = (projectId: string, runId: string, signal?: AbortSignal) =>
  apiRequest<TextRegion[]>(`${base(projectId)}/ocr-runs/${runId}/regions`, { signal });

/** `null` clears that correction and restores the raw value. Omitted fields are unchanged. */
export const correctRegion = (
  projectId: string,
  runId: string,
  regionId: string,
  changes: { text?: string | null; polygon?: PolygonPoints | null },
) =>
  apiRequest<TextRegion>(
    `${base(projectId)}/ocr-runs/${runId}/regions/${regionId}`,
    jsonRequest('PATCH', changes),
  );
