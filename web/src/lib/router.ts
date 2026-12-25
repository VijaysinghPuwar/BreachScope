import { useSyncExternalStore, type MouseEvent } from 'react';

// Four pages and one overlay do not need a routing library. The address is the
// single source of truth for the page and the open record, so links, refresh
// and the back button all work.

let current = window.location.pathname + window.location.search;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

window.addEventListener('popstate', () => {
  current = window.location.pathname + window.location.search;
  emit();
});

export function navigate(to: string, { replace = false }: { replace?: boolean } = {}) {
  if (to === current) return;
  // Lets the space view go back in history instead of stacking a second entry.
  const state = { from: current };
  current = to.split('#')[0]!;
  try {
    if (replace) window.history.replaceState(window.history.state, '', to);
    else window.history.pushState(state, '', to);
  } catch {
    // Safari throws after 100 address changes in 30 s, which holding J can
    // reach. The page still changes; only the address bar lags behind.
  }
  emit();
}

/** Returns to where the visitor came from inside the app, or to `fallback`. */
export function goBack(fallback: string) {
  const from = (window.history.state as { from?: string } | null)?.from;
  if (from) window.history.back();
  else navigate(fallback, { replace: true });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useLocation() {
  const [pathname = '/', search = ''] = useSyncExternalStore(subscribe, () => current).split('?');
  return {
    path: pathname.replace(/\/$/, '') || '/',
    event: new URLSearchParams(search).get('event'),
  };
}

/** Opens same-site links without a page load. New tabs, downloads and #anchors are left alone. */
export function followLink(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest?.('a');
  if (!link || link.target || link.origin !== window.location.origin) return;
  if (link.hash && link.pathname === window.location.pathname) return;
  event.preventDefault();
  navigate(link.pathname + link.search + link.hash);
}
