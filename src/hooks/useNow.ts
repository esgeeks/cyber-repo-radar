import { useSyncExternalStore } from 'react';
import { readBoot } from '../lib/boot';

let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const l of listeners) l();
    }, 30_000);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/**
 * Current time, refreshed every 30 s. While hydrating prerendered HTML it returns the time the HTML
 * was rendered at, so relative dates match; React then re-renders with the real time.
 */
export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => readBoot()?.renderedAt ?? now);
}
