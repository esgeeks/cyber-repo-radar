/**
 * After a deployment triggered by a push to main, notifies IndexNow (Bing, Yandex and others) of the
 * page URLs in the published sitemap, in a single request. Never fails the workflow: problems are
 * logged as warnings, with a bounded number of waits for GitHub Pages to serve the new files.
 *
 * Env: SITE_URL (default https://radar.esgeeks.com), GITHUB_EVENT_NAME and GITHUB_REF (set by Actions).
 */
import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { findKey, indexNowBody, shouldSubmit, urlsFromSitemap } from './lib/indexnow';

const ENDPOINT = 'https://api.indexnow.org/indexnow';
const SITE = (process.env.SITE_URL || 'https://radar.esgeeks.com').replace(/\/+$/, '');
const warn = (msg: string) => console.log(`::warning::IndexNow: ${msg}`);

async function fetchText(url: string): Promise<{ status: number; text: string } | null> {
  try {
    const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(20_000) });
    return { status: res.status, text: await res.text() };
  } catch {
    return null;
  }
}

/** Waits (at most ~2 minutes) until `url` answers 200 and `ok(text)` holds. */
async function waitFor(url: string, ok: (text: string) => boolean): Promise<string | null> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await fetchText(`${url}?t=${Date.now()}`);
    if (r && r.status === 200 && ok(r.text)) return r.text;
    await sleep(15_000);
  }
  return null;
}

async function main() {
  if (!shouldSubmit(process.env.GITHUB_EVENT_NAME, process.env.GITHUB_REF)) {
    console.log(`IndexNow: skipped (event ${process.env.GITHUB_EVENT_NAME ?? '-'}, ref ${process.env.GITHUB_REF ?? '-'}); only pushes to main are submitted.`);
    return;
  }
  const names = (await readdir('public')).filter((n) => n.endsWith('.txt'));
  const key = findKey(await Promise.all(names.map(async (name) => ({ name, content: await readFile(`public/${name}`, 'utf8') }))));
  if (!key) return warn('no key file (public/<32 hex>.txt) found');

  if (!(await waitFor(`${SITE}/${key}.txt`, (t) => t.trim() === key))) return warn(`${SITE}/${key}.txt did not answer 200 with the key`);
  const sitemap = await waitFor(`${SITE}/sitemap.xml`, (t) => t.includes('<urlset'));
  if (!sitemap) return warn(`${SITE}/sitemap.xml is not available`);
  const urlList = urlsFromSitemap(sitemap, SITE);
  if (!urlList.length) return warn('the sitemap has no page URLs');

  const body = indexNowBody(SITE, key, urlList);
  console.log(`IndexNow: submitting ${urlList.length} URLs:\n  ${urlList.join('\n  ')}`);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = (await res.text()).slice(0, 300);
    if (res.status === 200 || res.status === 202) console.log(`IndexNow: HTTP ${res.status} (accepted) ${text}`);
    else warn(`HTTP ${res.status} ${text}`);
  } catch (err) {
    warn(`request failed: ${(err as Error).message}`);
  }
}

await main().catch((err) => warn(`unexpected error: ${(err as Error).message}`));
