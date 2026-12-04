import { apiRequest, jsonRequest } from './client';
import type { Asset } from './types';

export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface ProviderInfo {
  name: string;
  model_id: string | null;
  capabilities: {
    supports_point_prompts: boolean;
    supports_box_prompt: boolean;
    supports_soft_mask: boolean;
    requires_prompt: boolean;
    max_points: number;
  };
  installed: boolean;
  ready: boolean;
  detail: string | null;
}

/** A click in original-image pixels. */
export interface PointPrompt {
  x: number;
  y: number;
  foreground: boolean;
}

/** Half-open box in original-image pixels. */
export interface BoxPrompt {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Prompts {
  points: PointPrompt[];
  box: BoxPrompt | null;
}

export interface SegmentationRun {
  id: string;
  source_asset_id: string;
  provider: string;
  model_id: string | null;
  prompts: Prompts;
  status: RunStatus;
  created_at: string;
  duration_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  mask_count: number;
}

/** Binary mask: 0 = excluded, 255 = selected. `content_url` returns a lossless gray PNG. */
export interface Mask {
  id: string;
  project_id: string;
  source_asset_id: string;
  run_id: string | null;
  parent_mask_id: string | null;
  kind: 'binary' | 'soft';
  origin: 'provider' | 'user_edit';
  width: number;
  height: number;
  selected_pixels: number;
  score: number | null;
  revision: number;
  created_at: string;
  content_url: string;
}

const base = (projectId: string) => `/api/v1/projects/${projectId}`;

export const getSegmentationProvider = (signal?: AbortSignal) =>
  apiRequest<ProviderInfo>('/api/v1/segmentation/provider', { signal });

export const startSegmentationRun = (projectId: string, assetId: string, prompts: Prompts) =>
  apiRequest<SegmentationRun>(
    `${base(projectId)}/assets/${assetId}/segmentation-runs`,
    jsonRequest('POST', prompts),
  );

export const listSegmentationRuns = (projectId: string, assetId: string, signal?: AbortSignal) =>
  apiRequest<SegmentationRun[]>(`${base(projectId)}/assets/${assetId}/segmentation-runs`, {
    signal,
  });

export const listAssetMasks = (projectId: string, assetId: string, signal?: AbortSignal) =>
  apiRequest<Mask[]>(`${base(projectId)}/assets/${assetId}/masks`, { signal });

export function saveMaskRevision(projectId: string, maskId: string, png: Blob): Promise<Mask> {
  const form = new FormData();
  form.append('file', png, 'mask.png');
  return apiRequest<Mask>(`${base(projectId)}/masks/${maskId}/revisions`, {
    method: 'POST',
    body: form,
  });
}

export const generateForeground = (projectId: string, maskId: string) =>
  apiRequest<Asset>(`${base(projectId)}/masks/${maskId}/foreground`, { method: 'POST' });
