import { useEffect, useState } from 'react';

/** Loads ``url`` into an ``HTMLImageElement``; ``null`` until it has finished loading. */
export function useLoadedImage(url: string): HTMLImageElement | null {
  const [state, setState] = useState<{ url: string; image: HTMLImageElement } | null>(null);
  useEffect(() => {
    const image = new window.Image();
    let active = true;
    image.onload = () => {
      if (active) setState({ url, image });
    };
    image.src = url;
    return () => {
      active = false;
    };
  }, [url]);
  return state?.url === url ? state.image : null;
}

export function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
