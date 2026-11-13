export type Zoom = 'fit' | 0.5 | 1;

/**
 * Tính hệ số scale để hiển thị preview.
 * 'fit': vừa khung (chiều cao 'auto' thì chỉ vừa theo chiều ngang, cho cuộn dọc).
 */
export function computeScale(
  zoom: Zoom,
  viewport: { width: number; height: number | 'auto' },
  container: { width: number; height: number },
): number {
  if (zoom !== 'fit') return zoom;
  if (container.width <= 0 || container.height <= 0) return 1;
  const byWidth = container.width / viewport.width;
  if (viewport.height === 'auto') return Math.min(byWidth, 1);
  return Math.min(byWidth, container.height / viewport.height, 1);
}
