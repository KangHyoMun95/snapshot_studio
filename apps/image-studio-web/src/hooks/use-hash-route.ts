import { useEffect, useState } from 'react';

export type Route =
  | { name: 'projects' }
  | { name: 'project'; projectId: string }
  | { name: 'review'; projectId: string; assetId: string }
  | { name: 'segment'; projectId: string; assetId: string }
  | { name: 'textmask'; projectId: string; assetId: string };

export function parseRoute(hash: string): Route {
  const textMask = /^#\/projects\/([0-9a-f]{32})\/assets\/([0-9a-f]{32})\/text-mask$/.exec(hash);
  if (textMask?.[1] && textMask[2]) {
    return { name: 'textmask', projectId: textMask[1], assetId: textMask[2] };
  }
  const segment = /^#\/projects\/([0-9a-f]{32})\/assets\/([0-9a-f]{32})\/segment$/.exec(hash);
  if (segment?.[1] && segment[2]) {
    return { name: 'segment', projectId: segment[1], assetId: segment[2] };
  }
  const review = /^#\/projects\/([0-9a-f]{32})\/assets\/([0-9a-f]{32})$/.exec(hash);
  if (review?.[1] && review[2]) {
    return { name: 'review', projectId: review[1], assetId: review[2] };
  }
  const match = /^#\/projects\/([0-9a-f]{32})$/.exec(hash);
  return match?.[1] ? { name: 'project', projectId: match[1] } : { name: 'projects' };
}

export const projectsHref = '#/';
export const projectHref = (projectId: string) => `#/projects/${projectId}`;
export const segmentHref = (projectId: string, assetId: string) =>
  `#/projects/${projectId}/assets/${assetId}/segment`;
export const textMaskHref = (projectId: string, assetId: string) =>
  `#/projects/${projectId}/assets/${assetId}/text-mask`;
export const reviewHref = (projectId: string, assetId: string) =>
  `#/projects/${projectId}/assets/${assetId}`;

export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return parseRoute(hash);
}
