import { AntdRegistry } from '@ant-design/nextjs-registry';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Providers } from '@/components/Providers';
import { fontClassName } from '@/fonts';
import './globals.css';

export const metadata: Metadata = {
  title: 'Snapshot Studio',
  description: 'Tạo ảnh chụp màn hình giả lập từ form và template',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={fontClassName} suppressHydrationWarning>
      <body>
        <AntdRegistry>
          <Providers>{children}</Providers>
        </AntdRegistry>
      </body>
    </html>
  );
}
