import { menuTree, snaps } from './registry.generated';
import type { SnapEntry } from './types';

export type { SnapEntry } from './types';
export { menuTree, snaps };
export type { MenuNode, MenuTree } from './menu-tree';

export function getSnap(id: string): SnapEntry | undefined {
  return snaps.find((s) => s.form.id === id);
}
