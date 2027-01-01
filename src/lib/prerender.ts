/**
 * Pure helpers for the landing-page prerender (scripts/prerender.ts): validation of the data the
 * HTML is built from, safety checks on the rendered markup, and injection into the page template.
 * Repository names and descriptions are third-party text: React escapes them when rendering, and
 * these checks make the build fail instead of publishing an empty or unsafe landing page.
 */
import { BOOT_ELEMENT_ID, serializeBoot, type Boot } from './boot';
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
