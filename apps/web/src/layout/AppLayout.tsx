'use client';

import { Breadcrumb, Grid, Layout, Menu, theme } from 'antd';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { UserMenu } from '@/components/UserMenu';
import { getSnap } from '@/snaps';
import { activeMenuKey, MENU_ITEMS } from './menu';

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

/** Breadcrumb từ pathname: `/pc` -> [PC]; `/pc/<snapId>` -> [PC, <tên snap>]. */
function useBreadcrumb(pathname: string) {
  return useMemo(() => {
    const group = MENU_ITEMS.find((m) => pathname === m.path || pathname.startsWith(`${m.path}/`));
    if (!group) return [];
    const items: { title: ReactNode }[] = [{ title: <Link href={group.path}>{group.label}</Link> }];
    const snapId = pathname.slice(group.path.length + 1).split('/')[0];
    const snap = snapId ? getSnap(snapId) : undefined;
    if (snap) items.push({ title: snap.form.name });
    return items;
  }, [pathname]);
}

/** Khung chung của các trang đã đăng nhập: Sider (logo + menu PC/Mobile), Header (breadcrumb, user), Content. */
export function AppLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const active = activeMenuKey(pathname);
  const breadcrumb = useBreadcrumb(pathname);
  const screens = Grid.useBreakpoint();
  const { token } = theme.useToken();

  // Mặc định mở để khớp với SSR; trạng thái đã lưu được đọc sau khi mount.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const saved = readCollapsed();
    if (saved !== null) setCollapsed(saved);
  }, []);

  return (
    <Layout style={{ height: '100vh' }}>
      <Layout.Sider
        collapsible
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
        <div
          style={{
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
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={active ? [active] : []}
          items={MENU_ITEMS.map((m) => ({
            key: m.key,
            icon: m.icon,
            label: <Link href={m.path}>{m.label}</Link>,
          }))}
        />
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
          <Breadcrumb items={breadcrumb} />
          <UserMenu />
        </Layout.Header>
        <Layout.Content style={{ minHeight: 0, overflow: 'auto' }}>{children}</Layout.Content>
      </Layout>
    </Layout>
  );
}
