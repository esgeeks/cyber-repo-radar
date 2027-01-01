/**
 * Post-build: writes the landing view (Popular, first page) into dist/index.html and dist/es/index.html,
 * from dist/data/popular.json — the same sync and the same filters as the published data.
 * Fails the build if the data is missing, empty or unsafe, instead of publishing an empty landing page.
 * CI without real data sets PRERENDER_DEMO=1 to prerender the fictional demo dataset (never deployed).
 */
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { popularSubset } from '../src/lib/pipeline';
import { checkRenderedMarkup, injectPrerender, validatePopularData } from '../src/lib/prerender';
import type { Boot } from '../src/lib/boot';
import type { Dataset } from '../src/lib/types';

const DEMO = process.env.PRERENDER_DEMO === '1';
const SSR_ENTRY = 'dist-ssr/entry-server.js';

async function loadPopular(): Promise<Dataset> {
  if (existsSync('dist/data/popular.json')) {
    const popular = validatePopularData(JSON.parse(await readFile('dist/data/popular.json', 'utf8')));
    if (existsSync('dist/data/repos.json')) {
      const full = JSON.parse(await readFile('dist/data/repos.json', 'utf8')) as Dataset;
      if (full.meta?.generatedAt !== popular.meta.generatedAt) {
        throw new Error(`popular.json (${popular.meta.generatedAt}) and repos.json (${full.meta?.generatedAt}) come from different syncs`);
      }
    }
    return popular;
  }
  if (!DEMO) throw new Error('dist/data/popular.json not found: run `npm run fetch-data` before building (or PRERENDER_DEMO=1 in CI)');
  const demo = JSON.parse(await readFile('public/data/demo.json', 'utf8')) as Dataset;
  return validatePopularData(popularSubset(demo), { allowDemo: true });
}

const dataset = await loadPopular();
const boot: Boot = { dataset, renderedAt: Date.now() };
const { render } = (await import(pathToFileURL(SSR_ENTRY).href)) as { render: (locale: 'en' | 'es', boot: Boot) => string };

for (const [file, locale] of [
  ['dist/index.html', 'en'],
  ['dist/es/index.html', 'es'],
] as const) {
  const markup = render(locale, boot);
  checkRenderedMarkup(markup);
  await writeFile(file, injectPrerender(await readFile(file, 'utf8'), markup, boot));
}
await rm('dist-ssr', { recursive: true, force: true });
console.log(`Prerendered / and /es/ with ${dataset.repos.length} Popular repos from ${dataset.meta.generatedAt}${DEMO && dataset.meta.demo ? ' (DEMO)' : ''}`);
