import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATEGORY_PAGES, PAGE_CATEGORIES } from './lib/pages';
import { categoryPageTemplate, checkIconLinks, ICONS, PrerenderError } from './lib/prerender';

const template = (lang: 'en' | 'es') => readFileSync(lang === 'en' ? 'index.html' : 'es/index.html', 'utf8').replaceAll('%VITE_SITE_URL%', 'https://radar.esgeeks.com');

/** The six pages as the build writes them (category pages are derived from the landing templates). */
const pages: [string, string, number][] = [
  ['/', template('en'), 0],
  ['/es/', template('es'), 1],
  ...PAGE_CATEGORIES.flatMap((category) =>
    (['en', 'es'] as const).map((locale): [string, string, number] => [
      `/${locale === 'es' ? 'es/' : ''}${category}/`,
      categoryPageTemplate(template(locale), { locale, category, texts: CATEGORY_PAGES[category][locale] }),
      locale === 'es' ? 2 : 1,
    ]),
  ),
];

describe('favicons', () => {
  it.each(pages)('%s declares the PNG, SVG, ICO and Apple icons with paths that reach the site root', (_path, html, depth) => {
    expect(() => checkIconLinks(html, depth)).not.toThrow();
  });

  it('the build check rejects a page without an icon or with a wrong path', () => {
    expect(() => checkIconLinks(template('en').replace(/<link rel="apple-touch-icon"[^>]*>/, ''), 0)).toThrow(PrerenderError);
    expect(() => checkIconLinks(template('en'), 1)).toThrow(/favicon-96x96\.png/);
  });

  const pngSize = (file: string) => {
    const b = readFileSync(`public/${file}`);
    expect(b.subarray(1, 4).toString()).toBe('PNG');
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25] };
  };

  it('the icon files exist in public/ (copied unchanged to the site root) with the right sizes', () => {
    for (const icon of ICONS) expect(readFileSync(`public/${icon.file}`).length).toBeGreaterThan(0);
    expect(pngSize('favicon-96x96.png')).toMatchObject({ width: 96, height: 96 });
    const apple = pngSize('apple-touch-icon.png');
    expect(apple).toMatchObject({ width: 180, height: 180 });
    expect(apple.colorType).toBe(2); // RGB without alpha: the dark background reaches the edges
    const ico = readFileSync('public/favicon.ico');
    expect(ico.readUInt16LE(2)).toBe(1); // icon type
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16] || 256).sort((a, b) => a - b);
    expect(sizes).toEqual([16, 32, 48]);
  });

  it('robots.txt allows every page and icon', () => {
    const script = readFileSync('scripts/seo-files.ts', 'utf8');
    expect(script).toContain('User-agent: *\\nAllow: /');
    expect(script).not.toMatch(/Disallow/i);
  });
});
