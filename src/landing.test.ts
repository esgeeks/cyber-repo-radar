import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from './entry-server';
import en from './i18n/en';
import es from './i18n/es';
import type { Boot } from './lib/boot';
import { popularRepos, popularSubset, FIRST_PAGE_SIZE } from './lib/pipeline';
import { CATEGORY_PAGES } from './lib/pages';
import { categoryPageTemplate, checkRenderedMarkup, injectPrerender, PrerenderError, validatePopularData } from './lib/prerender';
import type { Dataset, Repo } from './lib/types';
import { makeRepo } from './test/factories';

const GENERATED = '2027-01-01T12:00:00.000Z';
const day = (d: number) => new Date(new Date(GENERATED).getTime() - d * 86_400_000).toISOString();

const TEXTS = {
  en: {
    title: 'GitHub hacking tools and security repos, updated live',
    h1: 'New GitHub repositories for ethical hacking and cybersecurity',
    meta: 'Find new GitHub repos for hacking, OSINT, pentesting and malware analysis. Filter by category, language and stars. Updated every 3 hours.',
    intro:
      'Discover ethical hacking, OSINT, pentesting and malware analysis tools published on GitHub. The radar updates every 3 hours and filters out repositories with suspicious patterns, but it does not review their code.',
    disclaimer: 'For educational and professional use: test these tools only on systems you own or are authorized to test.',
  },
  es: {
    title: 'GitHub hacking y ciberseguridad: repositorios nuevos',
    h1: 'Repositorios nuevos de GitHub sobre hacking ético y ciberseguridad',
    meta: 'Encuentra repositorios nuevos de GitHub sobre hacking, OSINT, pentesting y malware. Filtra por categoría, lenguaje y estrellas. Explora el radar.',
    intro:
      'Descubre herramientas de hacking ético, OSINT, pentesting y análisis de malware publicadas en GitHub. El radar se actualiza cada 3 horas y descarta repositorios con patrones sospechosos, pero no revisa su código.',
    disclaimer: 'Uso educativo y profesional: prueba estas herramientas solo en sistemas propios o con autorización.',
  },
} as const;

function dataset(repos: Repo[]): Dataset {
  return {
    meta: { schemaVersion: 1, generatedAt: GENERATED, demo: false, queriesTotal: 1, queriesFailed: 0, itemsFetched: repos.length, repoCount: repos.length, partial: false, notes: [] },
    repos,
  };
}

/** 30 popular repos (stars 1000..) plus noise that must not reach the landing page. */
function fullDataset(): Dataset {
  const popular = Array.from({ length: 30 }, (_, i) =>
    makeRepo({ id: 1000 + i, owner: `pop${i}`, name: `tool${i}`, stars: 1000 - i * 10, forks: 5, createdAt: day(20 + i), popularEligible: true }),
  );
  const notEligible = makeRepo({ id: 5000, owner: 'hidden', name: 'no-account-check', stars: 99999, createdAt: day(5) });
  const tooOld = makeRepo({ id: 5001, owner: 'old', name: 'classic', stars: 50000, createdAt: day(400), popularEligible: true });
  return dataset([...popular, notEligible, tooOld]);
}

const bootFor = (d: Dataset): Boot => ({ dataset: popularSubset(d), renderedAt: new Date(GENERATED).getTime() + 60_000 });

describe('landing metadata (exact texts, both languages)', () => {
  it.each([
    ['index.html', 'en'],
    ['es/index.html', 'es'],
  ] as const)('%s has the approved title, description and Open Graph texts', (file, lang) => {
    const html = readFileSync(file, 'utf8');
    const x = TEXTS[lang];
    const attr = (s: string) => s.replace(/&/g, '&amp;');
    expect(html).toContain(`<title>${x.title}</title>`);
    expect(html).toContain(`name="description"\n      content="${attr(x.meta)}"`);
    expect(html).toContain(`<meta property="og:title" content="${x.title}" />`);
    expect(html).toContain(`property="og:description"\n      content="${attr(x.meta)}"`);
    expect(html).toContain(`<html lang="${lang}">`);
  });

  it('the app sets the same titles, so JavaScript never brings back the old ones', () => {
    expect(en.meta.title).toBe(TEXTS.en.title);
    expect(es.meta.title).toBe(TEXTS.es.title);
    expect(en.hero.title).toBe(TEXTS.en.h1);
    expect(es.hero.title).toBe(TEXTS.es.h1);
  });

  it('the disclaimer is part of the existing security notice', () => {
    expect(en.security.body.endsWith(TEXTS.en.disclaimer)).toBe(true);
    expect(es.security.body.endsWith(TEXTS.es.disclaimer)).toBe(true);
  });
});

describe('prerendered landing HTML', () => {
  it.each(['en', 'es'] as const)('%s: one H1, intro, disclaimer and the first page of Popular in order', (lang) => {
    const full = fullDataset();
    const markup = render(lang, bootFor(full));
    checkRenderedMarkup(markup);
    expect(markup.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(markup).toContain(TEXTS[lang].h1.replace('é', 'é'));
    expect(markup).toContain(TEXTS[lang].intro);
    expect(markup).toContain(TEXTS[lang].disclaimer);

    const expected = popularRepos(full).slice(0, FIRST_PAGE_SIZE).map((r) => r.fullName);
    expect(expected.slice(0, 20)).toEqual(Array.from({ length: 20 }, (_, i) => `pop${i}/tool${i}`));
    const links = [...markup.matchAll(/href="https:\/\/github\.com\/([^"]+)"/g)].map((m) => m[1]);
    expect(links).toEqual(expected);
    expect(markup.match(/<article/g)).toHaveLength(FIRST_PAGE_SIZE);
    expect(markup).not.toContain('hidden/no-account-check');
    expect(markup).not.toContain('old/classic');
    // Repository links keep their rel attributes.
    const anchors = markup.match(/<a [^>]*href="https:\/\/github\.com\/[^"]+"[^>]*>/g) ?? [];
    expect(anchors.length).toBe(FIRST_PAGE_SIZE);
    for (const a of anchors) expect(a).toContain('rel="noopener noreferrer nofollow ugc"');
  });

  it('shows name, author, description and stars of each repository', () => {
    const d = dataset([makeRepo({ id: 1, owner: 'acme', name: 'recon-kit', description: 'Subdomain recon toolkit', stars: 4321, forks: 9, createdAt: day(3), popularEligible: true })]);
    const markup = render('en', bootFor(d));
    expect(markup).toContain('recon-kit');
    expect(markup).toContain('acme');
    expect(markup).toContain('Subdomain recon toolkit');
    expect(markup).toMatch(/4[,.]?3|4321/);
  });

  it('escapes third-party text (names, descriptions and topics)', () => {
    const evil = '<img src=x onerror=alert(1)><script>alert("x")</script>';
    const d = dataset([
      makeRepo({ id: 1, owner: 'acme', name: 'x', description: evil, topics: ['"><svg onload=alert(1)>'], stars: 50, forks: 2, createdAt: day(3), popularEligible: true }),
    ]);
    const boot = bootFor(d);
    const markup = render('en', boot);
    expect(markup).not.toContain('<img src=x');
    expect(markup).not.toContain('<script>alert');
    expect(markup).not.toContain('<svg onload');
    expect(markup).toContain('&lt;img src=x onerror=alert(1)&gt;');
    checkRenderedMarkup(markup);

    const page = injectPrerender('<body><div id="root"></div>\n<script type="module" src="/x.js"></script></body>', markup, boot);
    const bootBlock = page.match(/<script id="crr-boot" type="application\/json">([\s\S]*?)<\/script>/)![1]!;
    expect(bootBlock).not.toContain('<');
    expect(JSON.parse(bootBlock).dataset.repos[0].description).toBe(evil);
    expect(page.match(/<script/g)).toHaveLength(2); // the data block and the app, nothing injected
  });
});

describe('the build refuses unsafe or missing data', () => {
  const ok = () => popularSubset(fullDataset());

  it('accepts the first page of Popular from a real sync', () => {
    expect(validatePopularData(ok()).repos).toHaveLength(FIRST_PAGE_SIZE);
  });
  it.each([
    ['missing file', null],
    ['empty list', { ...ok(), repos: [] }],
    ['full dataset instead of the subset', fullDataset()],
    ['demo data', { ...ok(), meta: { ...ok().meta, demo: true } }],
    ['link outside github.com', { ...ok(), repos: [{ ...ok().repos[0]!, url: 'https://evil.example/x' }] }],
    ['javascript: link', { ...ok(), repos: [{ ...ok().repos[0]!, url: 'javascript:alert(1)' }] }],
    ['malformed name', { ...ok(), repos: [{ ...ok().repos[0]!, fullName: '../../etc' }] }],
  ])('rejects %s', (_label, value) => {
    expect(() => validatePopularData(value)).toThrow(PrerenderError);
  });

  it('rejects markup with more than one H1, scripts or foreign links', () => {
    expect(() => checkRenderedMarkup('<h1>a</h1><h1>b</h1>')).toThrow(/exactly one/);
    expect(() => checkRenderedMarkup('<h1>a</h1><script>x</script>')).toThrow(/script/);
    expect(() => checkRenderedMarkup('<h1>a</h1><a href="https://evil.example/">x</a>')).toThrow(/unexpected link/);
    expect(() => checkRenderedMarkup('<h1>a</h1><a href="https://github.com/a/b">x</a><a href="#/about">y</a>')).not.toThrow();
  });
});

describe('EsGeeks links use https://esgeeks.com', () => {
  it('no tracked file mentions www.esgeeks.com', () => {
    const hits = execSync('git grep -n -I "www\\.esgeeks\\.com" -- . ":!src/landing.test.ts" || true', { encoding: 'utf8' }).trim();
    expect(hits).toBe('');
  });
});

describe('category landing pages', () => {
  const PAGES = [
    ['osint', 'es', 'GitHub OSINT: herramientas y repositorios recientes', 'Repositorios OSINT de GitHub: nuevos y populares',
      'Descubre repositorios OSINT de GitHub: dominios, correos, usuarios y redes sociales. Ordénalos por estrellas, lenguaje o fecha. Explora la lista.',
      'Herramientas y recursos de GitHub para investigar con fuentes abiertas. La lista se actualiza cada 3 horas y empieza por los repositorios con más estrellas de los últimos 90 días.'],
    ['osint', 'en', 'GitHub OSINT tools: new and most popular repositories', 'OSINT repositories on GitHub: new and popular',
      'Discover OSINT repositories on GitHub for domains, emails, usernames and social media. Sort them by stars, language or date. Explore the list.',
      'GitHub tools and resources for open source intelligence. The list updates every 3 hours and starts with the most starred repositories from the last 90 days.'],
    ['pentesting', 'es', 'GitHub pentesting: herramientas y repositorios nuevos', 'Repositorios de pentesting en GitHub: nuevos y populares',
      'Encuentra repositorios de pentesting en GitHub para web, redes, móvil y nube. Ordénalos por estrellas, lenguaje o fecha. Explora la lista.',
      'Herramientas de GitHub para pruebas de penetración autorizadas. La lista se actualiza cada 3 horas y empieza por los repositorios con más estrellas de los últimos 90 días.'],
    ['pentesting', 'en', 'GitHub pentesting tools: new and popular repositories', 'Pentesting repositories on GitHub: new and popular',
      'Find pentesting repositories on GitHub for web, network, mobile and cloud testing. Sort them by stars, language or date. Explore the list.',
      'GitHub tools for authorized penetration testing. The list updates every 3 hours and starts with the most starred repositories from the last 90 days.'],
  ] as const;

  const SITE = 'https://radar.esgeeks.com';
  const built = (lang: 'en' | 'es') =>
    readFileSync(lang === 'en' ? 'index.html' : 'es/index.html', 'utf8')
      .replaceAll('%VITE_SITE_URL%', SITE)
      .replace('<script type="module" src="/src/main.tsx"></script>', `<script type="module" crossorigin src="${lang === 'en' ? './' : '../'}assets/main.js"></script>`);

  it.each(PAGES)('/%s (%s): exact texts, canonical, reciprocal hreflang and og:url', (category, lang, title, h1, meta, intro) => {
    expect(CATEGORY_PAGES[category][lang]).toEqual({ title, h1, meta, intro });
    const html = categoryPageTemplate(built(lang), { locale: lang, category, texts: CATEGORY_PAGES[category][lang] });
    const self = `${SITE}/${lang === 'es' ? 'es/' : ''}${category}/`;
    const attr = (s: string) => s.replace(/&/g, '&amp;');
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).toContain(`content="${attr(meta)}"`);
    expect(html).toContain(`<meta property="og:title" content="${title}" />`);
    expect(html).not.toContain('$1');
    expect(html).toContain(`"url": "${self}",`);
    expect(html).toContain(`<link rel="canonical" href="${self}" />`);
    expect(html).toContain(`<meta property="og:url" content="${self}" />`);
    expect(html).toContain(`<link rel="alternate" hreflang="en" href="${SITE}/${category}/" />`);
    expect(html).toContain(`<link rel="alternate" hreflang="es" href="${SITE}/es/${category}/" />`);
    expect(html).toContain(`<link rel="alternate" hreflang="x-default" href="${SITE}/${category}/" />`);
    // One folder deeper than its language's landing page.
    expect(html).toContain(`src="${lang === 'en' ? '../' : '../../'}assets/main.js"`);
    expect(html).toContain(`href="${lang === 'en' ? '../' : '../../'}favicon.svg"`);
  });

  /** The category's repos rank below the landing page's first 24: the page must not filter those 24. */
  function withCategory(count: number, category: 'osint' | 'pentesting' = 'osint'): Dataset {
    const top = Array.from({ length: 30 }, (_, i) =>
      makeRepo({ id: 100 + i, owner: `top${i}`, name: 'x', stars: 5000 - i, forks: 5, createdAt: day(10), popularEligible: true, categories: ['red-team'] }),
    );
    const cat = Array.from({ length: count }, (_, i) =>
      makeRepo({ id: 900 + i, owner: `cat${i}`, name: 'y', stars: 500 - i, forks: 5, createdAt: day(10), popularEligible: true, categories: [category, 'cybersecurity'] }),
    );
    return dataset([...top, ...cat]);
  }

  it.each(PAGES.map((p) => [p[0], p[1], p[3], p[5]] as const))('/%s (%s): one H1, intro, disclaimer, back link and 24 repos of the whole category', (category, lang, h1, intro) => {
    const full = withCategory(40, category);
    const boot: Boot = { dataset: popularSubset(full, FIRST_PAGE_SIZE, category), renderedAt: new Date(GENERATED).getTime() };
    const markup = render(lang, boot, category);
    checkRenderedMarkup(markup);
    expect(markup.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(markup).toContain(h1);
    expect(markup).toContain(intro);
    expect(markup).toContain(TEXTS[lang].disclaimer);
    expect(markup).toContain(`href="../"`);
    const links = [...markup.matchAll(/href="https:\/\/github\.com\/([^"]+)"/g)].map((m) => m[1]);
    expect(links).toEqual(Array.from({ length: 24 }, (_, i) => `cat${i}/y`));
    expect(markup).toContain(lang === 'en' ? '40 results' : '40 resultados');
  });

  it('shows every repo when a category has fewer than 24', () => {
    const boot: Boot = { dataset: popularSubset(withCategory(7), FIRST_PAGE_SIZE, 'osint'), renderedAt: 0 };
    const markup = render('en', boot, 'osint');
    expect(markup.match(/<article/g)).toHaveLength(7);
  });

  it('the build fails when a category has no Popular repositories', () => {
    expect(() => validatePopularData(popularSubset(withCategory(0), FIRST_PAGE_SIZE, 'osint'))).toThrow(/no repositories/);
  });

  it('the landing pages link to the category pages with normal <a href>', () => {
    const markup = render('es', bootFor(fullDataset()));
    expect(markup).toMatch(/<a href="\.\/osint\/"[^>]*>OSINT<\/a>/);
    expect(markup).toMatch(/<a href="\.\/pentesting\/"[^>]*>Pentesting<\/a>/);
  });

  it('links to other categories on a category page lead to the landing page', () => {
    const d = dataset([makeRepo({ id: 1, owner: 'a', name: 'b', stars: 50, forks: 2, createdAt: day(3), popularEligible: true, categories: ['osint', 'red-team'] })]);
    const markup = render('en', { dataset: popularSubset(d, FIRST_PAGE_SIZE, 'osint'), renderedAt: 0 }, 'osint');
    expect(markup).toContain('href="../#/?cat=red-team&amp;tab=popular"');
    expect(markup).toContain('href="#/"'); // its own category: the page's landing view
  });
});
