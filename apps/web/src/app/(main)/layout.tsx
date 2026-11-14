import type { ReactNode } from 'react';
import { RequireAuth } from '@/components/RequireAuth';
import { AppLayout } from '@/layout/AppLayout';

export default function MainLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      <AppLayout>{children}</AppLayout>
    </RequireAuth>
  );
}
