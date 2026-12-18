import { useSyncExternalStore } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

function subscribe(changed: () => void): () => void {
  const media = window.matchMedia(QUERY);
  media.addEventListener('change', changed);
  return () => media.removeEventListener('change', changed);
}

/**
 * Whether the visitor asked for less motion. The public pages are prerendered at build time, where nobody has asked,
 * so the first render in the browser says no too and matches that HTML; React then renders again with the real answer.
 * Motion's own useReducedMotion reads the real answer on the first render, which breaks hydration for those visitors.
 */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
