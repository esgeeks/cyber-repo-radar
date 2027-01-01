/**
 * The same build is served at "/" (English), "/es/" (Spanish) and the category pages
 * ("/osint/", "/es/osint/", "/pentesting/", "/es/pentesting/"). Paths to shared files (data,
 * favicon) are resolved relative to the site root, which can itself be a sub-path.
 */
import { isPageCategory, pagePath, type PageCategory } from './pages';

export interface PageLocation {
  /** Site root, e.g. "/" or "/cyber-repo-radar/". */
  root: string;
  es: boolean;
  category: PageCategory | null;
}

const PAGE_PATH = /^(.*?\/)(es\/)?(?:([a-z-]+)\/)?(?:index\.html)?$/;

export function parsePagePath(pathname: string): PageLocation {
  const m = PAGE_PATH.exec(pathname);
  if (m && (m[3] === undefined || isPageCategory(m[3]))) {
    return { root: m[1]!, es: Boolean(m[2]), category: (m[3] as PageCategory | undefined) ?? null };
  }
  // Unknown folder (e.g. the site hosted under /radar/): treat it as the root.
  return { root: pathname.replace(/index\.html$/, ''), es: false, category: null };
}

export function isSpanishPath(pathname: string): boolean {
  return parsePagePath(pathname).es;
}

const HERE: PageLocation =
  typeof location !== 'undefined' ? parsePagePath(location.pathname) : { root: '/', es: false, category: null };

export const ON_ES_PATH = HERE.es;
/** Category of the page being viewed (null on "/" and "/es/"). */
export const PAGE_CATEGORY: PageCategory | null = HERE.category;
/** Relative path from the current page to the site root: "./", "../" or "../../". */
export const ROOT = '../'.repeat(Number(HERE.es) + Number(Boolean(HERE.category))) || './';

/** URL of the same page (same category, same hash) in the other language. */
export function localeUrl(target: 'en' | 'es', loc: Pick<Location, 'pathname' | 'hash'>): string {
  const here = parsePagePath(loc.pathname);
  if (here.es === (target === 'es')) return `${loc.pathname}${loc.hash}`;
  return `${here.root}${pagePath(target, here.category)}${loc.hash}`;
}

/** Relative link from a page to another page of the site (same language by default). */
export function relativePageHref(from: { es: boolean; category: PageCategory | null }, to: { es: boolean; category: PageCategory | null }): string {
  if (from.es === to.es) return `${from.category ? '../' : './'}${to.category ? `${to.category}/` : ''}`;
  const up = '../'.repeat(Number(from.es) + Number(Boolean(from.category)));
  return `${up || './'}${pagePath(to.es ? 'es' : 'en', to.category)}`;
}
