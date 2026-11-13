'use client';

import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { computeScale, type Zoom } from '@/lib/preview-scale';
import { bind } from './bind';
import { applyComputed, type ComputedField } from './expr';
import { parseTemplate } from './render-html';
import styles from './SnapFrame.module.css';

export interface SnapFrameHandle {
  /** Document bên trong iframe (kích thước gốc, không bị ảnh hưởng bởi scale hiển thị). */
  getDocument(): Document | null;
}

interface Props {
  html: string;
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
 * Hiển thị template trong `<iframe srcdoc sandbox="allow-same-origin">` (không có allow-scripts).
 * Template load đúng một lần; mỗi lần dữ liệu đổi ta thay `<body>` bằng bản gốc đã clone rồi `bind`
 * lại ngay trong iframe — không reload nên không bị nháy.
 */
export function SnapFrame({ html, data, computed, viewport, zoom, handleRef }: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pristine = useRef<HTMLElement | null>(null);
  const [ready, setReady] = useState(false);
  const [autoHeight, setAutoHeight] = useState(0);
  const [frameRef, frameSize] = useElementSize<HTMLDivElement>();

  // srcdoc chỉ phụ thuộc `html`: đổi dữ liệu không làm iframe reload.
  const srcDoc = useMemo(() => {
    const doc = parseTemplate(html);
    return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
  }, [html]);

  useImperativeHandle(handleRef, () => ({
    getDocument: () => iframeRef.current?.contentDocument ?? null,
  }));

  const onLoad = () => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    pristine.current = doc.body.cloneNode(true) as HTMLElement;
    setReady(true);
  };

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
            ref={iframeRef}
            title="Xem trước snap"
            sandbox="allow-same-origin"
            srcDoc={srcDoc}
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
