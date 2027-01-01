import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { buildHash, parseHash, type HashState } from '../lib/url-state';
import { usePageCategory } from './usePage';

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}
const getHash = () => window.location.hash;

/** Router + filter state stored in the URL hash, so every view is shareable and works on static hosting. */
export function useHashState() {
  const pageCategory = usePageCategory();
  const hash = useSyncExternalStore(subscribe, getHash, () => '');
  // Memoized on the hash string so filters keep a stable identity between renders.
  const state = useMemo(() => parseHash(hash, pageCategory), [hash, pageCategory]);

  const navigate = useCallback((next: HashState, { replace = false } = {}) => {
    const target = buildHash(next, pageCategory);
    if (target === window.location.hash || (target === '#/' && !window.location.hash)) return;
    if (replace) {
      history.replaceState(null, '', target);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else {
      window.location.hash = target;
    }
  }, [pageCategory]);

  return { state, navigate };
}
