import * as icons from '@ant-design/icons';

const registry = icons as unknown as Record<string, unknown>;

/** Tên icon hợp lệ: có export cùng tên trong @ant-design/icons và là component. */
export function isValidIconName(name: string): boolean {
  if (!/^[A-Z][A-Za-z0-9]*(Outlined|Filled|TwoTone)$/.test(name)) return false;
  const v = registry[name];
  return typeof v === 'function' || (typeof v === 'object' && v !== null);
}
