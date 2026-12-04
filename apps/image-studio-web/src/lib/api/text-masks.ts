import { apiRequest, jsonRequest } from './client';
import type { BoundingBox, PolygonPoints } from './ocr';

export type ExtractionMethod = 'color_distance' | 'local_contrast' | 'adaptive_threshold';
export type TextMaskOperation = 'generate' | 'refine' | 'edit' | 'combine' | 'soften';

/** Morphological refinement; radii in pixels, 0 turns a step off. */
export interface RefineParams {
  open_px: number;
  close_px: number;
  erode_px: number;
  dilate_px: number;
  min_component_area: number;
  fill_holes_max_area: number;
  expand_px: number;
}

export const noRefinement: RefineParams = {
  open_px: 0,
  close_px: 0,
  erode_px: 0,
  dilate_px: 0,
  min_component_area: 0,
  fill_holes_max_area: 0,
  expand_px: 0,
};

export interface ExtractionParams {
  method: ExtractionMethod;
  padding_px: number;
  min_contrast?: number;
  /** Fixed colour-distance threshold; `null` picks one automatically (Otsu). */
  threshold: number | null;
  refine: RefineParams;
}

/** A mask of one text region. `kind: 'binary'` holds 0/255, `'soft'` holds coverage 0..255. */
export interface TextMask {
  id: string;
  project_id: string;
  source_asset_id: string;
  parent_mask_id: string | null;
  kind: 'binary' | 'soft';
  origin: 'provider' | 'user_edit';
  width: number;
  height: number;
  selected_pixels: number;
  revision: number;
  created_at: string;
  content_url: string;
  /** First (generated) mask of this lineage; equals `id` for that mask. */
  root_mask_id: string;
  text_region_id: string | null;
  operation: TextMaskOperation;
  method: ExtractionMethod | null;
  parameters: Record<string, unknown>;
  region_polygon: PolygonPoints | null;
  source_mask_ids: string[];
  warnings: string[];
}

/** Custom region in original-image pixels (half-open box). */
export type CustomRegion = { bounding_box: BoundingBox };

const base = (projectId: string) => `/api/v1/projects/${projectId}`;

export const listTextMasks = (projectId: string, assetId: string, signal?: AbortSignal) =>
  apiRequest<TextMask[]>(`${base(projectId)}/assets/${assetId}/text-masks`, { signal });

export const generateTextMask = (
  projectId: string,
  assetId: string,
  body: { text_region_id?: string; custom_region?: CustomRegion; params: ExtractionParams },
) =>
  apiRequest<TextMask>(
    `${base(projectId)}/assets/${assetId}/text-masks`,
    jsonRequest('POST', body),
  );

export const refineTextMask = (projectId: string, maskId: string, refine: RefineParams) =>
  apiRequest<TextMask>(
    `${base(projectId)}/text-masks/${maskId}/refine`,
    jsonRequest('POST', { refine }),
  );

export function saveTextMaskRevision(
  projectId: string,
  maskId: string,
  png: Blob,
): Promise<TextMask> {
  const form = new FormData();
  form.append('file', png, 'mask.png');
  return apiRequest<TextMask>(`${base(projectId)}/text-masks/${maskId}/revisions`, {
    method: 'POST',
    body: form,
  });
}

export const combineTextMasks = (projectId: string, assetId: string, maskIds: string[]) =>
  apiRequest<TextMask>(
    `${base(projectId)}/assets/${assetId}/text-masks/combine`,
    jsonRequest('POST', { mask_ids: maskIds, operation: 'union' }),
  );

export const createSoftMask = (projectId: string, maskId: string, featherPx: number) =>
  apiRequest<TextMask>(
    `${base(projectId)}/text-masks/${maskId}/soft-mask`,
    jsonRequest('POST', { feather_px: featherPx }),
  );
