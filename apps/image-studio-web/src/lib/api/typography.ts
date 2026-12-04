import { apiRequest, apiUrl, ApiError, jsonRequest } from './client';
import type { RunStatus } from './segmentation';

/**
 * observed = measured from pixels or geometry, estimated = inferred with assumptions,
 * candidate = best-ranked option of a similarity search, user_confirmed = set by the user.
 */
export type PropertyStatus = 'observed' | 'estimated' | 'candidate' | 'user_confirmed';

export interface TypographyProperty {
  /** `null` means "looked for and not found" (no outline) or "not observable". */
  value: string | number | null;
  status: PropertyStatus;
  confidence: number | null;
  evidence: Record<string, unknown>;
}

/** A similarity ranking of local fonts. It is not an identification of the font used. */
export interface FontCandidate {
  font_ref: string;
  family: string;
  style: string;
  weight: number;
  italic: boolean;
  source: string;
  license: string | null;
  score: number;
  size_px: number;
  letter_spacing_px: number;
  refined: boolean;
}

export interface TextLine {
  bbox: [number, number, number, number];
  baseline_y: number;
  baseline: [[number, number], [number, number]];
  text: string | null;
}

export interface Observations {
  text_width_px: number | null;
  text_height_px: number | null;
  line_count: number;
  expected_line_count: number;
  lines: TextLine[];
  palette: [string, number][];
  background_color: string | null;
  notes: string[];
  warnings: string[];
  fonts_considered: number;
}

export interface TypographyAnalysis {
  id: string;
  source_asset_id: string;
  text_region_id: string | null;
  mask_asset_id: string | null;
  text: string;
  status: RunStatus;
  analysis_version: number;
  /** What the algorithms produced; never modified by the user's edits. */
  estimated: Record<string, TypographyProperty>;
  /** The estimate with the user's overrides on top (status `user_confirmed`). */
  effective: Record<string, TypographyProperty>;
  overrides: Record<string, string | number>;
  candidates: FontCandidate[];
  observations: Observations;
  confirmed_at: string | null;
  created_at: string;
  duration_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  /** The analysed crop in original-image pixels. */
  crop: { x: number; y: number; width: number; height: number } | null;
}

const base = (projectId: string) => `/api/v1/projects/${projectId}`;

export const startTypographyAnalysis = (
  projectId: string,
  assetId: string,
  body: { mask_id: string; text_region_id?: string; text?: string },
) =>
  apiRequest<TypographyAnalysis>(
    `${base(projectId)}/assets/${assetId}/typography-analyses`,
    jsonRequest('POST', body),
  );

export const listTypographyAnalyses = (projectId: string, assetId: string, signal?: AbortSignal) =>
  apiRequest<TypographyAnalysis[]>(`${base(projectId)}/assets/${assetId}/typography-analyses`, {
    signal,
  });

/** `null` drops that override and returns to the estimate. */
export const updateOverrides = (
  projectId: string,
  analysisId: string,
  overrides: Record<string, string | number | null>,
) =>
  apiRequest<TypographyAnalysis>(
    `${base(projectId)}/typography-analyses/${analysisId}/overrides`,
    jsonRequest('PATCH', { overrides }),
  );

export const setConfirmation = (projectId: string, analysisId: string, confirmed: boolean) =>
  apiRequest<TypographyAnalysis>(
    `${base(projectId)}/typography-analyses/${analysisId}/confirmation`,
    jsonRequest('PUT', { confirmed }),
  );

export const fontPreviewUrl = (fontRef: string, text: string, size = 28): string => {
  const url = new URL(`/api/v1/fonts/${fontRef}/preview`, apiUrl);
  url.searchParams.set('text', text.slice(0, 40) || 'Aa');
  url.searchParams.set('size', String(size));
  return url.href;
};

/** The analysed text drawn with the effective typography (transparent PNG of the crop size).
 *  Rejects with an `ApiError` such as `font_missing` instead of showing a substitute. */
export async function fetchRender(
  projectId: string,
  analysisId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await fetch(
    new URL(`${base(projectId)}/typography-analyses/${analysisId}/render`, apiUrl),
    { signal },
  ).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('Network error', 0, 'network_error');
  });
  if (!response.ok) {
    let code = 'unknown_error';
    try {
      const body = (await response.json()) as { error?: { code?: string } };
      code = body.error?.code ?? code;
    } catch {
      // keep the default
    }
    throw new ApiError(response.statusText, response.status, code);
  }
  return response.blob();
}
