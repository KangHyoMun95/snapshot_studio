import { apiRequest, apiUrl } from './client';
import type { Asset } from './types';

export const listAssets = (projectId: string, signal?: AbortSignal) =>
  apiRequest<Asset[]>(`/api/v1/projects/${projectId}/assets`, { signal });

export const getAsset = (projectId: string, assetId: string, signal?: AbortSignal) =>
  apiRequest<Asset>(`/api/v1/projects/${projectId}/assets/${assetId}`, { signal });

export function uploadImage(projectId: string, file: File): Promise<Asset> {
  const form = new FormData();
  form.append('file', file);
  return apiRequest<Asset>(`/api/v1/projects/${projectId}/assets`, { method: 'POST', body: form });
}

export const deleteAsset = (projectId: string, assetId: string) =>
  apiRequest<void>(`/api/v1/projects/${projectId}/assets/${assetId}`, { method: 'DELETE' });

export const assetContentUrl = (asset: Asset): string => new URL(asset.content_url, apiUrl).href;
