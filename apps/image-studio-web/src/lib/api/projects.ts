import { apiRequest, jsonRequest } from './client';
import type { Project } from './types';

export const listProjects = (signal?: AbortSignal) =>
  apiRequest<Project[]>('/api/v1/projects', { signal });

export const getProject = (id: string, signal?: AbortSignal) =>
  apiRequest<Project>(`/api/v1/projects/${id}`, { signal });

export const createProject = (name: string, description?: string) =>
  apiRequest<Project>('/api/v1/projects', jsonRequest('POST', { name, description }));

export const renameProject = (id: string, name: string) =>
  apiRequest<Project>(`/api/v1/projects/${id}`, jsonRequest('PATCH', { name }));

export const deleteProject = (id: string) =>
  apiRequest<void>(`/api/v1/projects/${id}`, { method: 'DELETE' });
