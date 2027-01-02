import { useSyncExternalStore } from 'react';

/**
 * Whether a CSS media query matches. The server (and hydration) always sees `false`, so the
 * prerendered HTML is reused without mismatch; React then re-renders with the real value.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
