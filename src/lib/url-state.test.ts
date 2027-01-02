import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS } from './filters';
import { buildHash, parseHash } from './url-state';

describe('url state', () => {
  it('parses an empty hash to defaults', () => {
    expect(parseHash('')).toEqual({ route: { name: 'home' }, filters: DEFAULT_FILTERS, demo: false });
  });

  it('round-trips filters and routes', () => {
    const state = {
      route: { name: 'repo' as const, fullName: 'acme/recon.tool' },
      filters: { ...DEFAULT_FILTERS, tab: 'popular' as const, query: 'osint', category: 'osint' as const, minStars: 50, dateRange: 7, dateField: 'pushed' as const, sort: 'forks' as const, language: 'Go' },
      demo: true,
    };
    expect(parseHash(buildHash(state))).toEqual(state);
  });

  it('omits defaults to keep URLs short', () => {
    expect(buildHash({ route: { name: 'home' }, filters: DEFAULT_FILTERS, demo: false })).toBe('#/');
  });

  it('ignores invalid values', () => {
    const s = parseHash('#/?tab=hack&cat=nope&stars=-3&days=13&sort=x');
    // Not the landing page and no valid tab: the pre-existing default ("Last 7 days").
    expect(s.filters).toEqual({ ...DEFAULT_FILTERS, tab: 'week' });
  });

  it('parses static pages and rejects malformed repo paths', () => {
    expect(parseHash('#/about').route).toEqual({ name: 'about' });
    expect(parseHash('#/privacy').route).toEqual({ name: 'privacy' });
    expect(parseHash('#/repo/<script>/x').route).toEqual({ name: 'home' });
  });

  describe('Popular is the landing tab; links made before keep opening what they opened', () => {
    it.each(['', '#', '#/'])('opens Popular on the landing page (%j)', (hash) => {
      expect(parseHash(hash).filters.tab).toBe('popular');
      expect(DEFAULT_FILTERS.tab).toBe('popular');
    });

    it.each([
      ['#/?cat=osint', { tab: 'week', category: 'osint' }],
      ['#/?q=nmap', { tab: 'week', query: 'nmap' }],
      ['#/?lang=Go&stars=10', { tab: 'week', language: 'Go', minStars: 10 }],
      ['#/?demo=1', { tab: 'week' }],
      ['#/repo/acme/recon', { tab: 'week' }],
      ['#/?tab=month', { tab: 'month' }],
      ['#/?tab=popular&cat=osint', { tab: 'popular', category: 'osint' }],
      ['#/?tab=updated', { tab: 'updated' }],
    ])('old link %s still opens the same view', (hash, expected) => {
      expect(parseHash(hash).filters).toEqual({ ...DEFAULT_FILTERS, ...expected });
    });

    it('keeps the route of old detail links', () => {
      expect(parseHash('#/repo/acme/recon').route).toEqual({ name: 'repo', fullName: 'acme/recon' });
    });

    it('writes the tab explicitly in every link except the landing page', () => {
      const home = { name: 'home' as const };
      expect(buildHash({ route: home, filters: DEFAULT_FILTERS, demo: false })).toBe('#/');
      expect(buildHash({ route: home, filters: { ...DEFAULT_FILTERS, tab: 'week' }, demo: false })).toBe('#/?tab=week');
      expect(buildHash({ route: home, filters: { ...DEFAULT_FILTERS, category: 'osint' }, demo: false })).toBe('#/?cat=osint&tab=popular');
      expect(buildHash({ route: { name: 'repo', fullName: 'acme/recon' }, filters: DEFAULT_FILTERS, demo: false })).toBe('#/repo/acme/recon?tab=popular');
    });

    it.each([
      { tab: 'week' as const },
      { tab: 'popular' as const, category: 'osint' as const },
      { tab: 'week' as const, query: 'recon' },
      { tab: 'popular' as const, demo: true },
    ])('links built now round-trip: %j', ({ demo = false, ...patch }) => {
      const state = { route: { name: 'home' as const }, filters: { ...DEFAULT_FILTERS, ...patch }, demo };
      expect(parseHash(buildHash(state))).toEqual(state);
    });
  });
});

describe('url state on category pages', () => {
  it('the landing view of /osint/ is Popular filtered by OSINT', () => {
    expect(parseHash('', 'osint').filters).toEqual({ ...DEFAULT_FILTERS, category: 'osint' });
    expect(buildHash({ route: { name: 'home' }, filters: { ...DEFAULT_FILTERS, category: 'osint' }, demo: false }, 'osint')).toBe('#/');
  });
  it('other views on the page name the tab and the category', () => {
    const state = { route: { name: 'home' as const }, filters: { ...DEFAULT_FILTERS, category: 'osint' as const, tab: 'week' as const }, demo: false };
    expect(buildHash(state, 'osint')).toBe('#/?cat=osint&tab=week');
    expect(parseHash('#/?cat=osint&tab=week', 'osint')).toEqual(state);
    expect(parseHash('#/?tab=week', 'osint').filters.category).toBe('osint');
  });
  it('a category page without a tab opens Popular (no legacy links exist there)', () => {
    expect(parseHash('#/?q=whois', 'osint').filters).toEqual({ ...DEFAULT_FILTERS, category: 'osint', query: 'whois' });
  });
});

describe('list key when opening and closing a repository', () => {
  it('keeps the same key for the list and a repository opened from it', async () => {
    const { filtersKey } = await import('./filters');
    const list = parseHash('#/?tab=month&q=nmap&lang=Python&stars=10');
    const opened = parseHash('#/repo/acme/tool?tab=month&q=nmap&lang=Python&stars=10');
    expect(opened.route).toEqual({ name: 'repo', fullName: 'acme/tool' });
    expect(filtersKey(opened.filters)).toBe(filtersKey(list.filters));
    // The landing view (Popular, no filters) and a repository opened from it.
    expect(filtersKey(parseHash(buildHash({ route: { name: 'repo', fullName: 'a/b' }, filters: parseHash('#/').filters, demo: false })).filters)).toBe(filtersKey(parseHash('#/').filters));
  });
  it('changes the key when the tab, a filter, the sort or the search change', async () => {
    const { filtersKey } = await import('./filters');
    const base = filtersKey(parseHash('#/?tab=month').filters);
    for (const h of ['#/?tab=week', '#/?tab=month&cat=osint', '#/?tab=month&sort=stars', '#/?tab=month&q=x', '#/?tab=month&stars=5', '#/?tab=month&days=7'])
      expect(filtersKey(parseHash(h).filters)).not.toBe(base);
  });
});
