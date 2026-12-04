import { useEffect, useState } from 'react';

export type Route = { name: 'projects' } | { name: 'project'; projectId: string };

export function parseRoute(hash: string): Route {
  const match = /^#\/projects\/([0-9a-f]{32})$/.exec(hash);
  return match?.[1] ? { name: 'project', projectId: match[1] } : { name: 'projects' };
}

export const projectsHref = '#/';
export const projectHref = (projectId: string) => `#/projects/${projectId}`;

export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return parseRoute(hash);
}
