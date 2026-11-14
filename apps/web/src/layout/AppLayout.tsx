'use client';

import { Layout, Menu, Typography } from 'antd';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { UserMenu } from '@/components/UserMenu';
import { activeMenuKey, MENU_ITEMS } from './menu';

/** Khung chung của các trang đã đăng nhập: navbar (tên app, menu PC/Mobile, user) + nội dung. */
export function AppLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const active = activeMenuKey(pathname);

  return (
    <Layout style={{ height: '100vh' }}>
      <Layout.Header style={{ display: 'flex', alignItems: 'center', gap: 24, padding: '0 24px' }}>
        <Typography.Title level={4} style={{ color: '#fff', margin: 0, whiteSpace: 'nowrap' }}>
          Snapshot Studio
        </Typography.Title>
        <Menu
          theme="dark"
          mode="horizontal"
          selectedKeys={active ? [active] : []}
          style={{ flex: 1, minWidth: 0 }}
          items={MENU_ITEMS.map((m) => ({
            key: m.key,
            icon: m.icon,
            label: <Link href={m.path}>{m.label}</Link>,
          }))}
        />
        <UserMenu />
      </Layout.Header>
      <Layout.Content style={{ minHeight: 0, overflow: 'auto' }}>{children}</Layout.Content>
    </Layout>
  );
}
