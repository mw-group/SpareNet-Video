// A small history router. The site has few routes and needs nothing more.

import { createContext, useContext, useEffect, useState, type MouseEvent, type ReactNode } from 'react';

const PathContext = createContext('/');

export function navigate(to: string) {
  if (to === location.pathname + location.search) return;
  history.pushState(null, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

export function Router({ children }: { children: ReactNode }) {
  // The search part is included so that a change of ?query alone also re-renders.
  const [path, setPath] = useState(location.pathname + location.search);
  useEffect(() => {
    const on = () => setPath(location.pathname + location.search);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return <PathContext.Provider value={path}>{children}</PathContext.Provider>;
}

/** The current path without the search part. */
export function usePath() {
  return useContext(PathContext).split('?')[0];
}

/** Path and search together; changes whenever either does. Useful as a React key. */
export function useLocationKey() {
  return useContext(PathContext);
}

/** Matches "/g/:id" against the current path. Returns the parameters, or null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/').filter(Boolean);
  const b = path.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export function Link({ to, className, children, onClick, title }: {
  to: string; className?: string; children: ReactNode; onClick?: () => void; title?: string;
}) {
  const click = (e: MouseEvent) => {
    // Let the browser handle new-tab clicks.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onClick?.();
    navigate(to);
  };
  return <a href={to} className={className} onClick={click} title={title}>{children}</a>;
}
