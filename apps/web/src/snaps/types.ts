import type { ComponentType } from 'react';

/* -------------------------------------------------------------------------- */
/* Viewport                                                                    */
/* -------------------------------------------------------------------------- */

export interface Viewport {
  device: 'desktop' | 'mobile';
  width: number;
  /** 'auto' khi chiều cao phụ thuộc nội dung (vd số dòng). */
  height: number | 'auto';
}

/* -------------------------------------------------------------------------- */
/* Field config                                                                */
/** Props của component HTML snap. Thuần TypeScript, không phụ thuộc form/zod. */
export interface SnapProps<TSnap> {
  data: TSnap;
}

/** Phần SNAP của một template: viewport + component HTML dùng để xuất ảnh. */
export interface SnapDefinition<TSnap> {
  viewport: Viewport;
  Component: ComponentType<SnapProps<TSnap>>;
}

export function defineSnap<TSnap>(def: SnapDefinition<TSnap>): SnapDefinition<TSnap> {
  return def;
}
