/**
 * Pure helpers for the landing-page prerender (scripts/prerender.ts): validation of the data the
 * HTML is built from, safety checks on the rendered markup, and injection into the page template.
 * Repository names and descriptions are third-party text: React escapes them when rendering, and
 * these checks make the build fail instead of publishing an empty or unsafe landing page.
 */
import { BOOT_ELEMENT_ID, serializeBoot, type Boot } from './boot';
import { pagePath, type PageCategory, type PageTexts } from './pages';
import type { Dataset } from './types';

const FULL_NAME = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
/** External links allowed in the prerendered markup. */
const ALLOWED_LINK_PREFIXES = ['https://github.com/', 'https://esgeeks.com/'];

export class PrerenderError extends Error {}

/** The first page of Popular (popular.json) must exist, come from a sync and link only to github.com. */
export function validatePopularData(value: unknown, { allowDemo = false } = {}): Dataset {
  const d = value as Dataset;
  if (!d || d.meta?.schemaVersion !== 1 || typeof d.meta.generatedAt !== 'string' || !Array.isArray(d.repos)) {
    throw new PrerenderError('popular.json is missing or not a dataset');
  }
  if (d.meta.subset?.kind !== 'popular') throw new PrerenderError('popular.json is not the Popular first-page subset');
  if (d.meta.demo && !allowDemo) throw new PrerenderError('refusing to prerender the public landing page from demo data');
  if (d.repos.length === 0) throw new PrerenderError('popular.json has no repositories: refusing to publish an empty landing page');
  for (const r of d.repos) {
    if (!FULL_NAME.test(r.fullName ?? '')) throw new PrerenderError(`invalid repository name: ${JSON.stringify(r.fullName)}`);
    if (!d.meta.demo && r.url !== `https://github.com/${r.fullName}`) {
      throw new PrerenderError(`repository link is not https://github.com/${r.fullName}: ${JSON.stringify(r.url)}`);
    }
  }
  return d;
}

/** One H1, no scripts, and external links only to GitHub repositories or EsGeeks. */
export function checkRenderedMarkup(markup: string): void {
  const h1 = markup.match(/<h1[\s>]/g)?.length ?? 0;
  if (h1 !== 1) throw new PrerenderError(`expected exactly one <h1> in the prerendered markup, found ${h1}`);
  if (/<script/i.test(markup)) throw new PrerenderError('the prerendered markup must not contain <script>');
  for (const [, href] of markup.matchAll(/\shref="([^"]*)"/g)) {
    const h = href!.replace(/&amp;/g, '&');
    if (h.startsWith('#') || h.startsWith('./') || h.startsWith('../')) continue;
    if (!ALLOWED_LINK_PREFIXES.some((p) => h.startsWith(p))) throw new PrerenderError(`unexpected link in prerendered markup: ${h}`);
  }
}

/** Puts the rendered markup inside <div id="root"> and the boot data before the app script. */
export function injectPrerender(template: string, markup: string, boot: Boot): string {
  const root = '<div id="root"></div>';
  if (!template.includes(root)) throw new PrerenderError('page template has no empty <div id="root"></div>');
  const moduleScript = template.search(/<script type="module"[^>]*src=/);
  if (moduleScript < 0) throw new PrerenderError('page template has no module script');
  const data = `<script id="${BOOT_ELEMENT_ID}" type="application/json">${serializeBoot(boot)}</script>\n    `;
  const withData = template.slice(0, moduleScript) + data + template.slice(moduleScript);
  return withData.replace(root, () => `<div id="root">${markup}</div>`);
}

/** Icons every page declares (stable URLs, no hash): file name, rel, type and sizes. */
export const ICONS = [
  { file: 'favicon-96x96.png', rel: 'icon', type: 'image/png', sizes: '96x96' },
  { file: 'favicon.svg', rel: 'icon', type: 'image/svg+xml', sizes: null },
  { file: 'favicon.ico', rel: 'shortcut icon', type: null, sizes: '16x16 32x32 48x48' },
  { file: 'apple-touch-icon.png', rel: 'apple-touch-icon', type: null, sizes: '180x180' },
] as const;

/**
 * Checks that a page declares the four icons with relative paths that reach the site root from its
 * folder (`depth` = folders below the root: 0 for "/", 1 for "/es/" or "/osint/", 2 for "/es/osint/").
 */
export function checkIconLinks(html: string, depth: number): void {
  const prefix = depth === 0 ? './' : '../'.repeat(depth);
  for (const icon of ICONS) {
    const tag = new RegExp(`<link rel="${icon.rel}" href="${prefix.replace(/\./g, '\\.')}${icon.file.replace(/\./g, '\\.')}"([^>]*)/?>`).exec(html);
    if (!tag) throw new PrerenderError(`page does not declare ${icon.file} at ${prefix}${icon.file}`);
    if (icon.type && !tag[1]!.includes(`type="${icon.type}"`)) throw new PrerenderError(`${icon.file}: missing type="${icon.type}"`);
    if (icon.sizes && !tag[1]!.includes(`sizes="${icon.sizes}"`)) throw new PrerenderError(`${icon.file}: missing sizes="${icon.sizes}"`);
  }
}

export interface PageHead {
  locale: 'en' | 'es';
  category: PageCategory;
  texts: PageTexts;
}

/**
 * Replaces the single match of `pattern`. With capture groups, the new text goes between group 1
 * and group 2 (the text itself is never parsed for "$" patterns).
 */
function replaceOnce(html: string, pattern: RegExp, replacement: string, what: string): string {
  const matches = html.match(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`));
  if (matches?.length !== 1) throw new PrerenderError(`page template: expected one ${what}, found ${matches?.length ?? 0}`);
  return html.replace(pattern, (...m: string[]) => (typeof m[2] === 'string' && m.length > 4 ? `${m[1]}${replacement}${m[2]}` : replacement));
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * Turns the built landing page of a language (dist/index.html or dist/es/index.html) into the
 * template of a category page one folder deeper: its own title, description, canonical, hreflang
 * (English ↔ Spanish of the same category), Open Graph and JSON-LD, and asset paths one level up.
 */
export function categoryPageTemplate(landing: string, { locale, category, texts }: PageHead): string {
  const canonical = /<link rel="canonical" href="([^"]+)" \/>/.exec(landing)?.[1];
  if (!canonical) throw new PrerenderError('page template has no canonical link');
  const site = canonical.replace(/\/(es\/)?$/, '');
  const url = (l: 'en' | 'es') => `${site}/${pagePath(l, category)}`;
  let html = landing;
  html = replaceOnce(html, /<title>[^<]*<\/title>/, `<title>${escapeAttr(texts.title)}</title>`, '<title>');
  html = replaceOnce(html, /(<meta\s+name="description"\s+content=")[^"]*(")/, escapeAttr(texts.meta), 'meta description');
  html = replaceOnce(html, /<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${url(locale)}" />`, 'canonical');
  html = replaceOnce(html, /<link rel="alternate" hreflang="en" href="[^"]*" \/>/, `<link rel="alternate" hreflang="en" href="${url('en')}" />`, 'hreflang en');
  html = replaceOnce(html, /<link rel="alternate" hreflang="es" href="[^"]*" \/>/, `<link rel="alternate" hreflang="es" href="${url('es')}" />`, 'hreflang es');
  html = replaceOnce(html, /<link rel="alternate" hreflang="x-default" href="[^"]*" \/>/, `<link rel="alternate" hreflang="x-default" href="${url('en')}" />`, 'hreflang x-default');
  html = replaceOnce(html, /<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${escapeAttr(texts.title)}" />`, 'og:title');
  html = replaceOnce(html, /(<meta\s+property="og:description"\s+content=")[^"]*(")/, escapeAttr(texts.meta), 'og:description');
  html = replaceOnce(html, /<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${url(locale)}" />`, 'og:url');
  html = replaceOnce(html, /("url": ")[^"]*(",)/, url(locale), 'JSON-LD url');
  html = replaceOnce(html, /("description": ")[^"]*(",)/, texts.meta.replace(/["\\]/g, ''), 'JSON-LD description');
  // One folder deeper: every relative asset path gains one "../".
  html = html.replace(/(\s(?:src|href)=")(\.\/|(?:\.\.\/)+)/g, (_m, attr: string, rel: string) => `${attr}${rel === './' ? '../' : `../${rel}`}`);
  return html;
}
