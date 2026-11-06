import { z } from 'zod';

export const apiErrorSchema = z.object({
  statusCode: z.number().int(),
  message: z.string(),
  error: z.string(),
  /** Lỗi theo từng field (key là đường dẫn dạng `a.b.0.c`), có khi validation fail. */
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
