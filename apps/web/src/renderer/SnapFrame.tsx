'use client';

import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { computeScale, type Zoom } from '@/lib/preview-scale';
import { bind } from './bind';
import { applyComputed, type ComputedField } from './expr';
import { sanitizeDocument } from './render-html';
import styles from './SnapFrame.module.css';

export interface SnapFrameHandle {
  /** Document bên trong iframe (kích thước gốc, không bị ảnh hưởng bởi scale hiển thị). */
  getDocument(): Document | null;
}

interface Props {
  /** URL của `index.html` trong `public/snaps/<id>/` (có `?v=<hash>`). */
  templateUrl: string;
  data: Record<string, unknown>;
  computed?: readonly ComputedField[];
  viewport: { width: number; height: number | 'auto' };
  zoom: Zoom;
  handleRef?: Ref<SnapFrameHandle>;
}

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/**
 * Hiển thị template bằng `<iframe src={templateUrl} sandbox="allow-same-origin">` (không có allow-scripts):
 * cùng origin nên đường dẫn tương đối (css/, img/, fonts/) hoạt động và app đọc được `contentDocument`.
 * Sau `load` ta lưu bản clone `<body>` gốc; mỗi lần dữ liệu đổi thay `<body>` bằng bản clone mới rồi
 * `bind` lại ngay trong iframe — không reload nên không nháy. Khi `templateUrl` đổi thì iframe load lại.
 */
export function SnapFrame({ templateUrl, data, computed, viewport, zoom, handleRef }: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pristine = useRef<HTMLElement | null>(null);
  // URL của lần load đã hoàn tất: khác `templateUrl` nghĩa là đang tải lại
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [autoHeight, setAutoHeight] = useState(0);
  const [frameRef, frameSize] = useElementSize<HTMLDivElement>();
  const ready = loadedUrl === templateUrl;

  useImperativeHandle(handleRef, () => ({
    getDocument: () => (ready ? (iframeRef.current?.contentDocument ?? null) : null),
  }));

  const onLoad = () => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc || !doc.body || doc.location.href === 'about:blank') return;
    sanitizeDocument(doc);
    pristine.current = doc.body.cloneNode(true) as HTMLElement;
    setLoadedUrl(templateUrl);
  };

  // iframe có thể load xong trước khi React gắn onLoad (SSR + hydrate)
  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    if (doc && doc.readyState === 'complete' && doc.location.href !== 'about:blank') onLoad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateUrl]);

  useEffect(() => {
    const doc = iframeRef.current?.contentDocument;
    const original = pristine.current;
    if (!ready || !doc || !original) return;
    const fresh = original.cloneNode(true) as HTMLElement;
    doc.body.replaceWith(fresh);
    bind(doc, applyComputed(data, computed));
    if (viewport.height === 'auto') setAutoHeight(doc.documentElement.scrollHeight);
  }, [ready, data, computed, viewport.height]);

  const nativeW = viewport.width;
  const nativeH = viewport.height === 'auto' ? autoHeight || 600 : viewport.height;
  const scale = computeScale(zoom, { width: nativeW, height: viewport.height }, frameSize);

  return (
    <div ref={frameRef} className={styles.frame}>
      <div className={styles.sizer} style={{ width: nativeW * scale, height: nativeH * scale }}>
        <div className={styles.scaled} style={{ width: nativeW, transform: `scale(${scale})` }}>
          <iframe
            key={templateUrl}
            ref={iframeRef}
            title="Xem trước snap"
            sandbox="allow-same-origin"
            src={templateUrl}
            onLoad={onLoad}
            width={nativeW}
            height={nativeH}
            style={{ border: 0, display: 'block', background: '#fff' }}
          />
        </div>
      </div>
    </div>
  );
}
