import { snaps } from './registry.generated';
import type { SnapEntry } from './types';

export type { SnapEntry } from './types';
export { snaps };

export function getSnap(id: string): SnapEntry | undefined {
  return snaps.find((s) => s.form.id === id);
}
