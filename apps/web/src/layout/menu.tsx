import { DesktopOutlined, MobileOutlined } from '@ant-design/icons';
import type { ReactNode } from 'react';
import type { FormDefinition } from '@/form-builder/schema';

export interface MenuConfig {
  key: string;
  label: string;
  icon: ReactNode;
  /** Route gốc của nhóm; snap nằm ở `<path>/<snapId>`. */
  path: string;
  /** `device` của snap thuộc nhóm này. */
  device: FormDefinition['device'];
}

/** Hai nhóm gốc của menu. Snap tự xếp vào nhóm theo `device`, nên thêm snap không phải sửa file này. */
export const MENU_ITEMS: MenuConfig[] = [
  { key: 'pc', label: 'PC', icon: <DesktopOutlined />, path: '/pc', device: 'desktop' },
  { key: 'mobile', label: 'Mobile', icon: <MobileOutlined />, path: '/mobile', device: 'mobile' },
];

/** Nhóm gốc theo pathname (`/pc`, `/pc/<snapId>`, ...). */
export function groupOfPath(pathname: string): MenuConfig | undefined {
  return MENU_ITEMS.find((m) => pathname === m.path || pathname.startsWith(`${m.path}/`));
}

/** `snapId` của pathname dạng `/pc/<snapId>`; `undefined` nếu đang ở trang nhóm. */
export function snapIdOfPath(pathname: string): string | undefined {
  const group = groupOfPath(pathname);
  return group ? pathname.slice(group.path.length + 1).split('/')[0] || undefined : undefined;
}
