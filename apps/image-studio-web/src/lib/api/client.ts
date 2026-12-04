export const apiUrl = import.meta.env.VITE_IMAGE_STUDIO_API_URL || 'http://127.0.0.1:8000';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ErrorBody {
  error?: { code?: unknown; message?: unknown };
}

async function readError(response: Response): Promise<ApiError> {
  let code = 'unknown_error';
  let message = response.statusText;
  try {
    const body = (await response.json()) as ErrorBody;
    if (typeof body.error?.code === 'string') code = body.error.code;
    if (typeof body.error?.message === 'string') message = body.error.message;
  } catch {
    // Non-JSON error body: keep the defaults.
  }
  return new ApiError(message, response.status, code);
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, apiUrl), init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('Network error', 0, 'network_error');
  }
  if (!response.ok) throw await readError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function jsonRequest(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

const MESSAGES: Record<string, string> = {
  network_error: 'Không thể kết nối máy chủ. Hãy kiểm tra API đang chạy.',
  project_not_found: 'Không tìm thấy dự án.',
  asset_not_found: 'Không tìm thấy ảnh.',
  asset_file_missing: 'Tệp ảnh không còn trên máy chủ.',
  asset_has_derived_assets: 'Hãy xóa các ảnh được tạo từ ảnh này trước.',
  invalid_input: 'Dữ liệu không hợp lệ.',
  empty_file: 'Tệp trống.',
  invalid_image: 'Tệp không phải ảnh hợp lệ hoặc đã bị hỏng.',
  unsupported_format: 'Chỉ hỗ trợ ảnh PNG, JPEG và WebP.',
  image_too_large: 'Kích thước ảnh vượt quá giới hạn cho phép.',
  file_too_large: 'Tệp vượt quá dung lượng tối đa cho phép.',
  payload_too_large: 'Tệp vượt quá dung lượng tối đa cho phép.',
  ocr_run_not_found: 'Không tìm thấy lượt OCR.',
  text_region_not_found: 'Không tìm thấy vùng chữ.',
  invalid_text: 'Văn bản không hợp lệ (không được để trống, tối đa 5000 ký tự).',
  invalid_polygon: 'Hình học vùng chữ không hợp lệ.',
  polygon_out_of_bounds: 'Các điểm của vùng chữ phải nằm trong ảnh.',
  prompt_required: 'Hãy thêm ít nhất một điểm hoặc một hộp bao.',
  prompt_unsupported: 'Provider không hỗ trợ loại prompt này.',
  prompt_out_of_bounds: 'Prompt phải nằm trong ảnh.',
  invalid_prompt: 'Prompt không hợp lệ.',
  too_many_points: 'Quá nhiều điểm prompt.',
  segmentation_run_not_found: 'Không tìm thấy lượt tách nền.',
  mask_not_found: 'Không tìm thấy mask.',
  mask_wrong_size: 'Kích thước mask không khớp với ảnh.',
  mask_not_binary: 'Mask chỉ được chứa giá trị 0 và 255.',
  mask_size_mismatch: 'Mask không còn khớp với kích thước ảnh gốc.',
  invalid_source_asset: 'Không thể tách nền trên một mask.',
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return MESSAGES[error.code] ?? 'Đã xảy ra lỗi. Vui lòng thử lại.';
  return 'Đã xảy ra lỗi. Vui lòng thử lại.';
}
