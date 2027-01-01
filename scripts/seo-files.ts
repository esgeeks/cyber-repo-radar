/** Post-build: writes robots.txt and sitemap.xml into dist/ using the canonical site URL. */
import { readFile, writeFile } from 'node:fs/promises';
import { PAGE_CATEGORIES, pagePath } from '../src/lib/pages';

async function siteUrl(): Promise<string> {
  if (process.env.VITE_SITE_URL) return process.env.VITE_SITE_URL;
  try {
    const env = await readFile('.env', 'utf8');
    const m = /^VITE_SITE_URL=(.+)$/m.exec(env);
    if (m?.[1]?.trim()) return m[1].trim();
  } catch {
    /* no .env */
  }
  return 'https://radar.esgeeks.com';
}

const url = (await siteUrl()).replace(/\/+$/, '');
const today = new Date().toISOString().slice(0, 10);

await writeFile('dist/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${url}/sitemap.xml\n`);

// Every page with its English/Spanish alternates (x-default: English).
const entries = [null, ...PAGE_CATEGORIES].flatMap((category) => {
  const en = `${url}/${pagePath('en', category)}`;
  const es = `${url}/${pagePath('es', category)}`;
  const alternates = `
    <xhtml:link rel="alternate" hreflang="en" href="${en}"/>
    <xhtml:link rel="alternate" hreflang="es" href="${es}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${en}"/>`;
  const priority = category ? '0.8' : '1.0';
  return [en, es].map(
    (loc) => `  <url>
    <loc>${loc}</loc><lastmod>${today}</lastmod><changefreq>hourly</changefreq><priority>${priority}</priority>${alternates}
  </url>`,
  );
});
await writeFile(
  'dist/sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.join('\n')}
</urlset>
`,
);
console.log(`robots.txt and sitemap.xml written for ${url}`);
