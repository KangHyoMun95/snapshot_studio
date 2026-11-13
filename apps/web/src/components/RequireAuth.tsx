'use client';

import { Alert, Spin } from 'antd';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { useMe } from '@/lib/api';

/** Chặn route cần đăng nhập: chưa đăng nhập -> /login?next=<đường dẫn hiện tại>. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { data: user, isLoading, isError } = useMe();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!isLoading && !isError && user === null) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [isLoading, isError, user, router, pathname]);

  if (isError) {
    return (
      <Alert
        type="error"
        showIcon
        style={{ margin: 24 }}
        message="Không kết nối được máy chủ API"
      />
    );
  }
  if (isLoading || !user) {
    return <Spin fullscreen tip="Đang kiểm tra đăng nhập..." />;
  }
  return <>{children}</>;
}
