import { describe, expect, it } from 'vitest';
import { isSpanishPath, localeUrl, parsePagePath, relativePageHref } from './paths';

describe('paths', () => {
  it('detects the Spanish path at root and in sub-paths', () => {
    expect(isSpanishPath('/es/')).toBe(true);
    expect(isSpanishPath('/es/index.html')).toBe(true);
    expect(isSpanishPath('/cyber-repo-radar/es/')).toBe(true);
    expect(isSpanishPath('/')).toBe(false);
    expect(isSpanishPath('/estonia/')).toBe(false);
  });
  it('builds the URL of the other language keeping the hash', () => {
    expect(localeUrl('es', { pathname: '/', hash: '#/?tab=popular' })).toBe('/es/#/?tab=popular');
    expect(localeUrl('en', { pathname: '/es/', hash: '#/about' })).toBe('/#/about');
    expect(localeUrl('es', { pathname: '/cyber-repo-radar/', hash: '' })).toBe('/cyber-repo-radar/es/');
    expect(localeUrl('en', { pathname: '/cyber-repo-radar/es/index.html', hash: '' })).toBe('/cyber-repo-radar/');
    expect(localeUrl('en', { pathname: '/', hash: '#/' })).toBe('/#/');
  });
});

describe('category pages', () => {
  it.each([
    ['/', { root: '/', es: false, category: null }],
    ['/es/', { root: '/', es: true, category: null }],
    ['/osint/', { root: '/', es: false, category: 'osint' }],
    ['/es/osint/', { root: '/', es: true, category: 'osint' }],
    ['/pentesting/index.html', { root: '/', es: false, category: 'pentesting' }],
    ['/cyber-repo-radar/es/pentesting/', { root: '/cyber-repo-radar/', es: true, category: 'pentesting' }],
    ['/cyber-repo-radar/', { root: '/cyber-repo-radar/', es: false, category: null }],
  ])('parses %s', (path, expected) => {
    expect(parsePagePath(path)).toEqual(expected);
  });

  it('switches language to the same category, keeping the hash', () => {
    expect(localeUrl('es', { pathname: '/osint/', hash: '' })).toBe('/es/osint/');
    expect(localeUrl('en', { pathname: '/es/pentesting/', hash: '#/?tab=week&cat=pentesting' })).toBe('/pentesting/#/?tab=week&cat=pentesting');
    expect(localeUrl('es', { pathname: '/cyber-repo-radar/osint/', hash: '' })).toBe('/cyber-repo-radar/es/osint/');
  });

  it('builds relative links between pages', () => {
    const home = { es: false, category: null };
    expect(relativePageHref(home, { es: false, category: 'osint' })).toBe('./osint/');
    expect(relativePageHref({ es: true, category: null }, { es: true, category: 'pentesting' })).toBe('./pentesting/');
    expect(relativePageHref({ es: false, category: 'osint' }, home)).toBe('../');
    expect(relativePageHref({ es: true, category: 'osint' }, { es: true, category: null })).toBe('../');
  });
});
