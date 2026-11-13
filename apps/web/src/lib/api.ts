'use client';

import {
  presetSchema,
  userSchema,
  type CreatePresetDto,
  type LoginDto,
  type PresetResponse,
  type RegisterDto,
  type UpdatePresetDto,
  type UserResponse,
} from '@snapshot/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiRequestError, apiRequest } from './api-client';

const ME_KEY = ['me'] as const;
const presetsKey = (snapId: string) => ['presets', snapId] as const;

/** Người dùng hiện tại; `null` khi chưa đăng nhập (401). */
export function useMe() {
  return useQuery<UserResponse | null>({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await apiRequest('/auth/me', { schema: userSchema });
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: LoginDto) =>
      apiRequest('/auth/login', { method: 'POST', body: dto, schema: userSchema }),
    onSuccess: (user) => qc.setQueryData(ME_KEY, user),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: RegisterDto) =>
      apiRequest('/auth/register', { method: 'POST', body: dto, schema: userSchema }),
    onSuccess: (user) => qc.setQueryData(ME_KEY, user),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest('/auth/logout', { method: 'POST' }),
    onSuccess: () => {
      qc.setQueryData(ME_KEY, null);
      qc.removeQueries({ queryKey: ['presets'] });
    },
  });
}

export function usePresets(snapId: string, enabled = true) {
  return useQuery<PresetResponse[]>({
    queryKey: presetsKey(snapId),
    enabled,
    queryFn: () => apiRequest('/presets', { query: { snapId }, schema: z.array(presetSchema) }),
  });
}

export function useCreatePreset(snapId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: CreatePresetDto) =>
      apiRequest('/presets', { method: 'POST', body: dto, schema: presetSchema }),
    onSuccess: () => qc.invalidateQueries({ queryKey: presetsKey(snapId) }),
  });
}

export function useUpdatePreset(snapId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, dto }: { id: string; dto: UpdatePresetDto }) =>
      apiRequest(`/presets/${id}`, { method: 'PATCH', body: dto, schema: presetSchema }),
    onSuccess: () => qc.invalidateQueries({ queryKey: presetsKey(snapId) }),
  });
}

export function useDeletePreset(snapId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiRequest(`/presets/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: presetsKey(snapId) }),
  });
}
