import { describe, expect, it } from 'vitest';
import { findKey, indexNowBody, shouldSubmit, urlsFromSitemap } from './indexnow';

const SITE = 'https://radar.esgeeks.com';
const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url><loc>https://radar.esgeeks.com/</loc><xhtml:link rel="alternate" hreflang="es" href="https://radar.esgeeks.com/es/"/></url>
  <url><loc>https://radar.esgeeks.com/es/</loc></url>
  <url><loc>https://radar.esgeeks.com/osint/</loc></url>
  <url><loc>https://radar.esgeeks.com/es/osint/</loc></url>
  <url><loc>https://radar.esgeeks.com/pentesting/</loc></url>
  <url><loc>https://radar.esgeeks.com/es/pentesting/</loc></url>
</urlset>`;

describe('IndexNow: URL selection', () => {
  it('takes the 6 page URLs of the generated sitemap, in order', () => {
    expect(urlsFromSitemap(SITEMAP, SITE)).toEqual([
      'https://radar.esgeeks.com/',
      'https://radar.esgeeks.com/es/',
      'https://radar.esgeeks.com/osint/',
      'https://radar.esgeeks.com/es/osint/',
      'https://radar.esgeeks.com/pentesting/',
      'https://radar.esgeeks.com/es/pentesting/',
    ]);
  });

  it('never sends hash URLs, repository detail views, JSON files, other hosts or duplicates', () => {
    const xml = `<urlset>
      <url><loc>https://radar.esgeeks.com/#/?tab=week</loc></url>
      <url><loc>https://radar.esgeeks.com/#/repo/a/b</loc></url>
      <url><loc>https://radar.esgeeks.com/repo/a/b</loc></url>
      <url><loc>https://radar.esgeeks.com/data/repos.json</loc></url>
      <url><loc>https://radar.esgeeks.com/?q=nmap</loc></url>
      <url><loc>https://evil.example/</loc></url>
      <url><loc>https://radar.esgeeks.com/osint/</loc></url>
      <url><loc>https://radar.esgeeks.com/osint/</loc></url>
    </urlset>`;
    expect(urlsFromSitemap(xml, SITE)).toEqual(['https://radar.esgeeks.com/osint/']);
  });
});

describe('IndexNow: only after a push to main', () => {
  it.each([
    ['push', 'refs/heads/main', true],
    ['schedule', 'refs/heads/main', false],
    ['workflow_dispatch', 'refs/heads/main', false],
    ['push', 'refs/heads/feature', false],
    ['pull_request', 'refs/pull/1/merge', false],
    [undefined, undefined, false],
  ])('event %s on %s → %s', (event, ref, expected) => {
    expect(shouldSubmit(event, ref)).toBe(expected);
  });
});

describe('IndexNow: key and request body', () => {
  it('finds the key file whose content equals its name', () => {
    const key = 'ed88dcd4431359e53c3c2d00ca0cbd27';
    expect(findKey([{ name: 'robots.txt', content: 'x' }, { name: `${key}.txt`, content: `${key}\n` }])).toBe(key);
    expect(findKey([{ name: `${key}.txt`, content: 'other' }])).toBeNull();
  });

  it('builds a single request with host, key, keyLocation and the URL list', () => {
    expect(indexNowBody(SITE, 'abc', ['https://radar.esgeeks.com/'])).toEqual({
      host: 'radar.esgeeks.com',
      key: 'abc',
      keyLocation: 'https://radar.esgeeks.com/abc.txt',
      urlList: ['https://radar.esgeeks.com/'],
    });
  });

  it('the repository contains exactly one valid key file', async () => {
    const { readdir, readFile } = await import('node:fs/promises');
    const names = (await readdir('public')).filter((n) => /^[a-f0-9]{32}\.txt$/.test(n));
    expect(names).toHaveLength(1);
    expect(findKey([{ name: names[0]!, content: await readFile(`public/${names[0]}`, 'utf8') }])).toBe(names[0]!.slice(0, 32));
  });
});

describe('search engine verification files are published unchanged', () => {
  it('BingSiteAuth.xml and the Yandex file exist in public/ with the provided content', async () => {
    const { readFile } = await import('node:fs/promises');
    expect(await readFile('public/BingSiteAuth.xml', 'utf8')).toContain('<user>4C13D1A2AF355DA69EEE386D9716D49B</user>');
    expect(await readFile('public/yandex_1d00944996310cd7.html', 'utf8')).toContain('Verification: 1d00944996310cd7');
  });
});
