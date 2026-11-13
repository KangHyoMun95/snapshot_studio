'use client';

import { LoginOutlined, LogoutOutlined, UserOutlined } from '@ant-design/icons';
import { App, Button, Dropdown } from 'antd';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLogout, useMe } from '@/lib/api';

export function UserMenu() {
  const { data: user, isLoading } = useMe();
  const logout = useLogout();
  const router = useRouter();
  const { message } = App.useApp();

  if (isLoading) return null;
  if (!user) {
    return (
      <Link href="/login">
        <Button icon={<LoginOutlined />}>Đăng nhập</Button>
      </Link>
    );
  }
  return (
    <Dropdown
      menu={{
        items: [
          {
            key: 'logout',
            icon: <LogoutOutlined />,
            label: 'Đăng xuất',
            onClick: () =>
              logout.mutate(undefined, {
                onSuccess: () => router.push('/login'),
                onError: () => void message.error('Đăng xuất thất bại'),
              }),
          },
        ],
      }}
    >
      <Button icon={<UserOutlined />}>{user.name}</Button>
    </Dropdown>
  );
}
