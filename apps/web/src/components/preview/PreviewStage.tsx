'use client';

import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { computeScale, type Zoom } from '@/lib/preview-scale';
import type { Viewport } from '@/templates/types';
import styles from './PreviewStage.module.css';

interface Props {
  viewport: Viewport;
  zoom: Zoom;
  /**
   * Node ở kích thước gốc, KHÔNG nằm dưới transform scale của chính nó -> dùng để xuất ảnh
   * (chụp node này, không bị ảnh hưởng bởi scale hiển thị).
   */
  captureRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Render preview ở kích thước gốc rồi thu/phóng bằng CSS transform: scale(). */
export function PreviewStage({ viewport, zoom, captureRef, children }: Props) {
  const [frameRef, frameSize] = useElementSize<HTMLDivElement>();
  const [contentRef, contentSize] = useElementSize<HTMLDivElement>();

  const scale = computeScale(zoom, viewport, frameSize);
  const nativeWidth = viewport.width;
  // height 'auto': lấy chiều cao thực đo được của nội dung
  const nativeHeight = viewport.height === 'auto' ? contentSize.height : viewport.height;

  return (
    <div ref={frameRef} className={styles.frame}>
      <div
        className={styles.sizer}
        style={{ width: nativeWidth * scale, height: nativeHeight * scale }}
      >
        <div className={styles.scaled} style={{ width: nativeWidth, transform: `scale(${scale})` }}>
          <div
            ref={(node) => {
              contentRef.current = node;
              if (typeof captureRef === 'function') captureRef(node);
              else if (captureRef)
                (captureRef as { current: HTMLDivElement | null }).current = node;
            }}
            className={styles.native}
            style={{
              width: nativeWidth,
              height: viewport.height === 'auto' ? undefined : viewport.height,
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
