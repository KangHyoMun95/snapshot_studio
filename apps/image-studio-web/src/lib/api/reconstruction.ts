import { apiRequest, jsonRequest } from './client';
import type { BoundingBox } from './ocr';
import type { RunStatus } from './segmentation';

export interface ReconstructionProvider {
  name: string;
  methods: string[];
  model_id: string | null;
  installed: boolean;
  ready: boolean;
  detail: string | null;
}

export interface ReconstructionConfig {
  provider: string;
  method: string;
  /** Only the OpenCV Telea / Navier-Stokes methods use it. */
  inpaint_radius: number;
  /** Grow the mask by this many pixels before filling (covers anti-aliasing halos). */
  mask_expand_px: number;
  /** Context around the mask that is given to the engine. */
  region_padding_px: number;
  /** 0 = hard composite: pixels outside the mask stay identical to the source. */
  feather_px: number;
}

export const defaultConfig: ReconstructionConfig = {
  provider: 'opencv',
  method: 'telea',
  inpaint_radius: 3,
  mask_expand_px: 2,
  region_padding_px: 48,
  feather_px: 0,
};

/** The result is an estimate of the hidden background, never ground truth. */
export interface ReconstructionRun {
  id: string;
  project_id: string;
  source_asset_id: string;
  mask_asset_ids: string[];
  group_id: string | null;
  provider: string;
  method: string;
  model_id: string | null;
  config: ReconstructionConfig;
  status: RunStatus;
  image_width: number | null;
  image_height: number | null;
  /** Crop given to the engine, in original-image pixels. */
  effective_region: BoundingBox | null;
  masked_pixels: number | null;
  output_asset_id: string | null;
  result_url: string | null;
  created_at: string;
  duration_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  diagnostics: Record<string, unknown>;
}

const base = (projectId: string) => `/api/v1/projects/${projectId}`;

export const listReconstructionProviders = (signal?: AbortSignal) =>
  apiRequest<ReconstructionProvider[]>('/api/v1/reconstruction/providers', { signal });

export const listReconstructionRuns = (projectId: string, assetId: string, signal?: AbortSignal) =>
  apiRequest<ReconstructionRun[]>(`${base(projectId)}/assets/${assetId}/reconstruction-runs`, {
    signal,
  });

export const startReconstruction = (
  projectId: string,
  assetId: string,
  maskIds: string[],
  config: ReconstructionConfig,
) =>
  apiRequest<ReconstructionRun>(
    `${base(projectId)}/assets/${assetId}/reconstruction-runs`,
    jsonRequest('POST', { mask_ids: maskIds, config }),
  );

export const compareReconstructions = (
  projectId: string,
  assetId: string,
  maskIds: string[],
  configs: ReconstructionConfig[],
) =>
  apiRequest<ReconstructionRun[]>(
    `${base(projectId)}/assets/${assetId}/reconstruction-runs/compare`,
    jsonRequest('POST', { mask_ids: maskIds, configs }),
  );
