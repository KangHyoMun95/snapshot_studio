import { apiErrorSchema, type ApiError } from '@snapshot/shared';
import type { ZodType } from 'zod';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly fieldErrors?: Record<string, string[]>;

  constructor(status: number, body?: ApiError, fallback?: string) {
    super(body?.message ?? fallback ?? `Yêu cầu thất bại (${status})`);
    this.name = 'ApiRequestError';
    this.status = status;
    this.fieldErrors = body?.fieldErrors;
  }
}

interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | undefined>;
  /** Schema (từ @snapshot/shared) để kiểm tra response. */
  schema?: ZodType<T>;
}

/** fetch wrapper: gửi cookie, parse lỗi theo `apiErrorSchema`, validate response bằng schema dùng chung. */
export async function apiRequest<T = void>(path: string, opts: RequestOptions<T> = {}): Promise<T> {
  const url = new URL(path, API_URL);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, v);
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? 'GET',
      credentials: 'include',
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiRequestError(0, undefined, 'Không kết nối được máy chủ');
  }

  if (!res.ok) {
    const json: unknown = await res.json().catch(() => undefined);
    const parsed = apiErrorSchema.safeParse(json);
    throw new ApiRequestError(res.status, parsed.success ? parsed.data : undefined);
  }
  if (res.status === 204) return undefined as T;
  const json: unknown = await res.json();
  return opts.schema ? opts.schema.parse(json) : (json as T);
}
