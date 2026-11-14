import type { FormDefinition } from '@/form-builder/schema';

export type Device = FormDefinition['device'];

export type MenuNode =
  | { kind: 'group'; key: string; label: string; children: MenuNode[] }
  | { kind: 'snap'; key: string; label: string; snapId: string; icon?: string };

/** Cây menu của từng nhóm (PC = desktop, Mobile = mobile); gốc PC/Mobile do AppLayout tạo. */
export type MenuTree = Record<Device, MenuNode[]>;

export const groupKey = (device: Device, path: string[]) => `g:${device}/${path.join('/')}`;
export const snapKey = (snapId: string) => `s:${snapId}`;

type MenuSource = Pick<FormDefinition, 'id' | 'name' | 'device' | 'menu'>;

const collator = new Intl.Collator('vi');

/**
 * Dựng cây menu từ form JSON. Nhóm cùng tên ở cùng cấp được gộp. Mỗi cấp sắp theo `order`
 * (nhỏ trước, mặc định 0), cùng order thì theo tên; order của một nhóm là order nhỏ nhất trong nhóm đó.
 */
export function buildMenuTree(forms: readonly MenuSource[]): MenuTree {
  const tree: MenuTree = { desktop: [], mobile: [] };
  const orders = new Map<string, number>();

  for (const f of forms) {
    const order = f.menu?.order ?? 0;
    let level = tree[f.device];
    const path: string[] = [];
    for (const raw of f.menu?.path ?? []) {
      const label = raw.trim();
      path.push(label);
      const key = groupKey(f.device, path);
      let group = level.find((n) => n.kind === 'group' && n.label === label);
      if (!group) {
        group = { kind: 'group', key, label, children: [] };
        level.push(group);
        orders.set(key, order);
      } else orders.set(key, Math.min(orders.get(key) ?? order, order));
      level = (group as Extract<MenuNode, { kind: 'group' }>).children;
    }
    const key = snapKey(f.id);
    orders.set(key, order);
    level.push({
      kind: 'snap',
      key,
      label: f.name,
      snapId: f.id,
      ...(f.menu?.icon ? { icon: f.menu.icon } : {}),
    });
  }

  const sort = (nodes: MenuNode[]) => {
    nodes.sort(
      (a, b) =>
        (orders.get(a.key) ?? 0) - (orders.get(b.key) ?? 0) || collator.compare(a.label, b.label),
    );
    for (const n of nodes) if (n.kind === 'group') sort(n.children);
  };
  sort(tree.desktop);
  sort(tree.mobile);
  return tree;
}

/** Đường đi từ gốc tới snap: các nhóm cha rồi snap. `undefined` nếu snap không có trong cây. */
export function findSnapPath(nodes: MenuNode[], snapId: string): MenuNode[] | undefined {
  for (const n of nodes) {
    if (n.kind === 'snap') {
      if (n.snapId === snapId) return [n];
    } else {
      const rest = findSnapPath(n.children, snapId);
      if (rest) return [n, ...rest];
    }
  }
  return undefined;
}

/** Snap đầu tiên theo thứ tự hiển thị của menu (duyệt sâu). */
export function firstSnap(nodes: MenuNode[]): Extract<MenuNode, { kind: 'snap' }> | undefined {
  for (const n of nodes) {
    if (n.kind === 'snap') return n;
    const inner = firstSnap(n.children);
    if (inner) return inner;
  }
  return undefined;
}
