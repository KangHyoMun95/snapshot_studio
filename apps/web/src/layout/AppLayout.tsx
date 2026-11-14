'use client';

import { Breadcrumb, Grid, Layout, Menu, type MenuProps, theme } from 'antd';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { UserMenu } from '@/components/UserMenu';
import { menuIcons } from '@/snaps/icons.generated';
import { menuTree, type MenuNode } from '@/snaps';
import { findSnapPath } from '@/snaps/menu-tree';
import { groupOfPath, MENU_ITEMS, snapIdOfPath, type MenuConfig } from './menu';

type Item = Required<MenuProps>['items'][number];

const COLLAPSED_KEY = 'snapshot-studio:sider-collapsed';

function readCollapsed(): boolean | null {
  try {
    const v = localStorage.getItem(COLLAPSED_KEY);
    return v === null ? null : v === '1';
  } catch {
    return null;
  }
}

function writeCollapsed(value: boolean): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0');
  } catch {
    /* localStorage không dùng được: bỏ qua */
  }
}

const iconOf = (name?: string): ReactNode => {
  const Icon = name ? menuIcons[name] : undefined;
  return Icon ? <Icon /> : undefined;
};

const toItems = (nodes: MenuNode[], base: string): Item[] =>
  nodes.map((n) =>
    n.kind === 'group'
      ? { key: n.key, label: n.label, children: toItems(n.children, base) }
      : {
          key: n.key,
          icon: iconOf(n.icon),
          label: <Link href={`${base}/${n.snapId}`}>{n.label}</Link>,
        },
  );

/** Item gốc PC/Mobile: SubMenu chứa cây snap; nhóm chưa có snap thì là một item dẫn tới trang "chưa có snap". */
function rootItem(m: MenuConfig): Item {
  const nodes = menuTree[m.device];
  return nodes.length
    ? { key: groupKey(m), icon: m.icon, label: m.label, children: toItems(nodes, m.path) }
    : { key: groupKey(m), icon: m.icon, label: <Link href={m.path}>{m.label}</Link> };
}

const groupKey = (m: MenuConfig) => `root:${m.key}`;

/** Các key SubMenu cha cần mở để thấy snap `snapId` của nhóm `group`. */
function ancestorKeys(group: MenuConfig | undefined, snapId: string | undefined): string[] {
  if (!group) return [];
  const path = snapId ? findSnapPath(menuTree[group.device], snapId) : undefined;
  return [groupKey(group), ...(path ?? []).slice(0, -1).map((n) => n.key)];
}

/** Breadcrumb theo đường dẫn menu: PC / Kế toán / Báo cáo / Tên snap. */
function breadcrumbItems(group: MenuConfig | undefined, snapId: string | undefined) {
  if (!group) return [];
  const items: { title: ReactNode }[] = [{ title: <Link href={group.path}>{group.label}</Link> }];
  const path = snapId ? findSnapPath(menuTree[group.device], snapId) : undefined;
  for (const n of path ?? []) items.push({ title: n.label });
  return items;
}

/** Khung chung của các trang đã đăng nhập: Sider (logo, menu snap, nút thu gọn), Header, Content. */
export function AppLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const group = groupOfPath(pathname);
  const snapId = snapIdOfPath(pathname);
  const screens = Grid.useBreakpoint();
  const { token } = theme.useToken();

  // Mặc định mở để khớp với SSR; trạng thái đã lưu được đọc sau khi mount.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const saved = readCollapsed();
    if (saved !== null) setCollapsed(saved);
  }, []);

  // Vào thẳng URL / reload: mở sẵn các SubMenu cha. Đổi snap chỉ *thêm* cha của snap mới,
  // không đóng những SubMenu người dùng tự mở.
  const [openKeys, setOpenKeys] = useState<string[]>(() => ancestorKeys(group, snapId));
  useEffect(() => {
    const need = ancestorKeys(group, snapId);
    setOpenKeys((prev) =>
      need.every((k) => prev.includes(k)) ? prev : [...new Set([...prev, ...need])],
    );
  }, [group, snapId]);

  const items = useMemo(() => MENU_ITEMS.map(rootItem), []);
  const selected = snapId && group && findSnapPath(menuTree[group.device], snapId);
  const selectedKeys = selected
    ? [selected[selected.length - 1]?.key as string]
    : group && !menuTree[group.device].length
      ? [groupKey(group)]
      : [];

  return (
    <Layout style={{ height: '100vh' }}>
      <Layout.Sider
        collapsible
        width={260}
        collapsed={collapsed}
        breakpoint="lg"
        collapsedWidth={screens.sm === false ? 0 : 80}
        onBreakpoint={(broken) => {
          if (broken) setCollapsed(true);
        }}
        onCollapse={(value, type) => {
          setCollapsed(value);
          // chỉ ghi nhớ lựa chọn của người dùng, không ghi khi tự thu gọn theo breakpoint
          if (type === 'clickTrigger') writeCollapsed(value);
        }}
      >
        {/* nút thu gọn của Antd cố định ở đáy (48px): chừa chỗ để menu dài chỉ scroll trong vùng giữa */}
        <div style={{ height: 'calc(100% - 48px)', display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              flex: 'none',
              height: 64,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              fontWeight: 600,
              fontSize: 18,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
            }}
          >
            {collapsed ? 'SS' : 'Snapshot Studio'}
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>
            <Menu
              theme="dark"
              mode="inline"
              items={items}
              selectedKeys={selectedKeys}
              openKeys={collapsed ? undefined : openKeys}
              onOpenChange={setOpenKeys}
            />
          </div>
        </div>
      </Layout.Sider>
      <Layout style={{ minWidth: 0 }}>
        <Layout.Header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            padding: '0 24px',
            background: token.colorBgContainer,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          <Breadcrumb items={breadcrumbItems(group, snapId)} />
          <UserMenu />
        </Layout.Header>
        <Layout.Content style={{ minHeight: 0, overflow: 'auto' }}>{children}</Layout.Content>
      </Layout>
    </Layout>
  );
}
