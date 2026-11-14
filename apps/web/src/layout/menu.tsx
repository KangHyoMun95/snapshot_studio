import { DesktopOutlined, MobileOutlined } from '@ant-design/icons';
import type { ReactNode } from 'react';
import type { FormDefinition } from '@/form-builder/schema';

export interface MenuConfig {
  key: string;
  label: string;
  icon: ReactNode;
  /** Route gốc của nhóm; trang danh sách và editor đều nằm dưới path này. */
  path: string;
  /** `device` của snap thuộc nhóm này. */
  device: FormDefinition['device'];
}

/** Thêm nhóm menu mới chỉ cần thêm một phần tử vào mảng này. */
export const MENU_ITEMS: MenuConfig[] = [
  { key: 'pc', label: 'PC', icon: <DesktopOutlined />, path: '/pc', device: 'desktop' },
  { key: 'mobile', label: 'Mobile', icon: <MobileOutlined />, path: '/mobile', device: 'mobile' },
];

export function menuForDevice(device: FormDefinition['device']): MenuConfig | undefined {
  return MENU_ITEMS.find((m) => m.device === device);
}

/** Key của item đang active theo pathname (`/pc`, `/pc/excel-sheet-pc`, ...). */
export function activeMenuKey(pathname: string): string | undefined {
  return MENU_ITEMS.find((m) => pathname === m.path || pathname.startsWith(`${m.path}/`))?.key;
}
