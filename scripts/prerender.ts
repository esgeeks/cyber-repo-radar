/**
 * Post-build: writes the landing view into dist/index.html, dist/es/index.html and the category pages
 * (dist/osint/, dist/es/osint/, dist/pentesting/, dist/es/pentesting/). Each page gets the first page
 * of Popular (for its category) from dist/data/popular*.json — the same sync and the same filters as
 * the published data. Fails the build if any file is missing, empty or unsafe, instead of publishing
 * an empty page. CI without real data sets PRERENDER_DEMO=1 to use the fictional demo dataset.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CATEGORY_PAGES, PAGE_CATEGORIES, pagePath, popularFile, type PageCategory } from '../src/lib/pages';
import { popularSubset } from '../src/lib/pipeline';
import { categoryPageTemplate, checkIconLinks, checkRenderedMarkup, ICONS, injectPrerender, validatePopularData } from '../src/lib/prerender';
import type { Boot } from '../src/lib/boot';
import type { Dataset } from '../src/lib/types';

const DEMO = process.env.PRERENDER_DEMO === '1';
const SSR_ENTRY = 'dist-ssr/entry-server.js';

const full: Dataset | null = existsSync('dist/data/repos.json') ? JSON.parse(await readFile('dist/data/repos.json', 'utf8')) : null;
const demo: Dataset | null = DEMO ? JSON.parse(await readFile('public/data/demo.json', 'utf8')) : null;

async function loadPopular(category: PageCategory | null): Promise<Dataset> {
  const file = `dist/data/${popularFile(category)}`;
  if (existsSync(file)) {
    const popular = validatePopularData(JSON.parse(await readFile(file, 'utf8')));
    if ((popular.meta.subset?.kind === 'popular' ? popular.meta.subset.category ?? null : undefined) !== category) {
      throw new Error(`${file} is not the Popular subset of ${category ?? 'all categories'}`);
    }
    if (full && full.meta?.generatedAt !== popular.meta.generatedAt) {
      throw new Error(`${file} (${popular.meta.generatedAt}) and repos.json (${full.meta?.generatedAt}) come from different syncs`);
    }
    return popular;
  }
  if (!demo) throw new Error(`${file} not found: run \`npm run fetch-data\` before building (or PRERENDER_DEMO=1 in CI)`);
  return validatePopularData(popularSubset(demo, undefined, category ?? undefined), { allowDemo: true });
}

const { render } = (await import(pathToFileURL(SSR_ENTRY).href)) as {
  render: (locale: 'en' | 'es', boot: Boot, category: PageCategory | null) => string;
};
// Templates of both languages, read before the landing pages are overwritten.
const landing = { en: await readFile('dist/index.html', 'utf8'), es: await readFile('dist/es/index.html', 'utf8') };
const renderedAt = Date.now();
const summary: string[] = [];

for (const category of [null, ...PAGE_CATEGORIES]) {
  const dataset = await loadPopular(category);
  const boot: Boot = { dataset, renderedAt };
  for (const locale of ['en', 'es'] as const) {
    const template = category ? categoryPageTemplate(landing[locale], { locale, category, texts: CATEGORY_PAGES[category][locale] }) : landing[locale];
    const markup = render(locale, boot, category);
    checkRenderedMarkup(markup);
    const file = `dist/${pagePath(locale, category)}index.html`;
    await mkdir(dirname(file), { recursive: true });
    const page = injectPrerender(template, markup, boot);
    checkIconLinks(page, Number(locale === 'es') + Number(Boolean(category)));
    await writeFile(file, page);
  }
  const total = dataset.meta.subset?.kind === 'popular' ? dataset.meta.subset.total : 0;
  summary.push(`${category ?? 'all'}: ${dataset.repos.length} of ${total}`);
}
for (const icon of ICONS) if (!existsSync(`dist/${icon.file}`)) throw new Error(`icon missing from the build: dist/${icon.file}`);
await rm('dist-ssr', { recursive: true, force: true });
const generatedAt = full?.meta.generatedAt ?? demo?.meta.generatedAt;
console.log(`Prerendered 6 pages from ${generatedAt}${DEMO && !full ? ' (DEMO)' : ''} — Popular first pages: ${summary.join(', ')}`);
