import localFont from 'next/font/local';

/**
 * Carlito (OFL-1.1, tương thích kích thước với Calibri) self-host qua next/font để html-to-image
 * nhúng được font mà không dính CORS. Mỗi subset là một family riêng; trình duyệt tự fallback
 * theo từng ký tự (latin -> latin-ext -> vietnamese).
 *
 * next/font/local yêu cầu mọi giá trị là literal nên không dùng hàm sinh cấu hình ở đây.
 */
const latin = localFont({
  src: [
    { path: './fonts/carlito/carlito-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/carlito/carlito-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-carlito-latin',
  display: 'swap',
});

const latinExt = localFont({
  src: [
    { path: './fonts/carlito/carlito-latin-ext-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/carlito/carlito-latin-ext-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-carlito-latin-ext',
  display: 'swap',
});

const vietnamese = localFont({
  src: [
    { path: './fonts/carlito/carlito-vietnamese-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/carlito/carlito-vietnamese-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-carlito-vietnamese',
  display: 'swap',
});

/** className gắn vào <html>: khai báo các biến CSS font. Dùng `font-family: var(--font-sheet)`. */
export const fontClassName = [latin.variable, latinExt.variable, vietnamese.variable].join(' ');
