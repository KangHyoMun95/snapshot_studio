import { getFontEmbedCSS, toCanvas } from 'html-to-image';

export type ExportFormat = 'png' | 'jpg' | 'webp';

export const EXPORT_FORMATS: Record<ExportFormat, { mime: string; ext: string; label: string }> = {
  png: { mime: 'image/png', ext: 'png', label: 'PNG' },
  jpg: { mime: 'image/jpeg', ext: 'jpg', label: 'JPG' },
  webp: { mime: 'image/webp', ext: 'webp', label: 'WebP' },
};

export const PIXEL_RATIOS = [1, 2, 3] as const;
export type PixelRatio = (typeof PIXEL_RATIOS)[number];

export const QUALITY_MIN = 0.6;
export const QUALITY_MAX = 1;
export const DEFAULT_QUALITY = 0.85;
export const DEFAULT_PIXEL_RATIO: PixelRatio = 2;

export interface ExportOptions {
  format: ExportFormat;
  pixelRatio: PixelRatio;
  /** 0.6–1.0, chỉ áp dụng cho JPG/WebP. */
  quality: number;
}

export interface ExportResult {
  blob: Blob;
  fileName: string;
  width: number;
  height: number;
  bytes: number;
}

/* ------------------------- phần thuần (có unit test) ------------------------ */

export function clampQuality(q: number): number {
  if (Number.isNaN(q)) return DEFAULT_QUALITY;
  return Math.min(QUALITY_MAX, Math.max(QUALITY_MIN, q));
}

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

/** yyyyMMdd-HHmmss theo giờ địa phương. */
export function formatTimestamp(d: Date): string {
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

/** `<template-id>_<yyyyMMdd-HHmmss>.<ext>` */
export function buildFileName(templateId: string, format: ExportFormat, date = new Date()): string {
  return `${templateId}_${formatTimestamp(date)}.${EXPORT_FORMATS[format].ext}`;
}

/** Kích thước ảnh xuất (pixel) = kích thước gốc × pixelRatio. */
export function computeOutputSize(width: number, height: number, pixelRatio: number) {
  return { width: Math.round(width * pixelRatio), height: Math.round(height * pixelRatio) };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/* ------------------------------ phần dùng DOM ------------------------------ */

/** Đợi font và mọi <img> trong node tải xong trước khi chụp. */
export async function waitForAssets(node: HTMLElement): Promise<void> {
  await document.fonts.ready;
  const images = Array.from(node.querySelectorAll('img'));
  await Promise.all(
    images.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.addEventListener('load', () => resolve(), { once: true });
            img.addEventListener('error', () => resolve(), { once: true });
          }),
    ),
  );
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error('Không tạo được ảnh (canvas quá lớn?)'));
        // Trình duyệt không hỗ trợ định dạng sẽ lặng lẽ trả PNG
        if (blob.type !== mime) return reject(new Error(`Trình duyệt không hỗ trợ xuất ${mime}`));
        resolve(blob);
      },
      mime,
      quality,
    );
  });
}

/**
 * Chụp `node` ở kích thước gốc (offsetWidth/Height không bị ảnh hưởng bởi CSS transform: scale()
 * của khung hiển thị) rồi mã hóa theo định dạng yêu cầu.
 */
export async function exportNodeToImage(
  node: HTMLElement,
  templateId: string,
  options: ExportOptions,
): Promise<ExportResult> {
  const { format, pixelRatio } = options;
  const { mime } = EXPORT_FORMATS[format];
  const quality = clampQuality(options.quality);

  await waitForAssets(node);

  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const fontEmbedCSS = await getFontEmbedCSS(node);

  const canvas = await toCanvas(node, {
    pixelRatio,
    width,
    height,
    fontEmbedCSS,
    backgroundColor: format === 'jpg' ? '#ffffff' : undefined,
    style: { transform: 'none', margin: '0' },
  });

  const blob = await canvasToBlob(canvas, mime, quality);
  return {
    blob,
    fileName: buildFileName(templateId, format),
    width: canvas.width,
    height: canvas.height,
    bytes: blob.size,
  };
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
