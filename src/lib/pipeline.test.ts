import { describe, expect, it } from 'vitest';
import { makeItem, makeRepo } from '../test/factories';
import { buildRepos, recentSubset, type QueryResult } from './pipeline';

const NOW = new Date('2026-11-01T12:00:00.000Z');
const result = (items: QueryResult['items'], category: QueryResult['category'] = 'osint', trust = false): QueryResult => ({
  queryId: 'q',
  category,
  trust,
  items,
});

describe('buildRepos', () => {
  it('deduplicates by id across queries and merges query hints', () => {
    const item = makeItem({ id: 7, full_name: 'acme/recon', description: 'recon helper', topics: [] });
    const { repos, stats } = buildRepos([result([item], 'osint'), result([item], 'osint')], { now: NOW });
    expect(repos).toHaveLength(1);
    expect(stats.itemsFetched).toBe(2);
    expect(stats.unique).toBe(1);
    expect(repos[0]!.categories).toContain('osint');
  });

  it('keeps the freshest metadata when duplicates differ', () => {
    const older = makeItem({ id: 8, stargazers_count: 1, updated_at: '2026-10-31T00:00:00Z' });
    const newer = makeItem({ id: 8, stargazers_count: 9, updated_at: '2026-11-01T00:00:00Z' });
    const { repos } = buildRepos([result([older]), result([newer])], { now: NOW });
    expect(repos[0]!.stars).toBe(9);
  });

  it('discards irrelevant, spam and fork results', () => {
    const { repos, stats } = buildRepos(
      [
        result([
          makeItem({ id: 1, description: 'A todo app', topics: ['react'] }),
          makeItem({ id: 2, description: 'Free robux generator', topics: ['osint'] }),
          makeItem({ id: 3, fork: true }),
          makeItem({ id: 4 }),
        ]),
      ],
      { now: NOW },
    );
    expect(repos.map((r) => r.id)).toEqual([4]);
    expect(stats.rejected).toMatchObject({ irrelevant: 1, 'spam-pattern': 1, fork: 1 });
  });

  it('preserves firstSeen from the previous dataset and sets lastSeen to now', () => {
    const prev = makeRepo({ id: 5, firstSeen: '2026-10-20T00:00:00.000Z', lastSeen: '2026-11-01T09:00:00.000Z' });
    const { repos } = buildRepos([result([makeItem({ id: 5 })])], { now: NOW, previous: [prev] });
    expect(repos[0]!.firstSeen).toBe('2026-10-20T00:00:00.000Z');
    expect(repos[0]!.lastSeen).toBe(NOW.toISOString());
  });

  it('sets firstSeen to now for new repos', () => {
    const { repos } = buildRepos([result([makeItem({ id: 6 })])], { now: NOW });
    expect(repos[0]!.firstSeen).toBe(NOW.toISOString());
  });

  it('retains recently seen repos missing from this run, and drops old ones', () => {
    const recent = makeRepo({ id: 10, lastSeen: '2026-10-31T12:00:00.000Z' });
    const expired = makeRepo({ id: 11, lastSeen: '2026-10-20T12:00:00.000Z' });
    const { repos, stats } = buildRepos([], { now: NOW, previous: [recent, expired], retainHours: 72 });
    expect(repos.map((r) => r.id)).toEqual([10]);
    expect(repos[0]!.lastSeen).toBe('2026-10-31T12:00:00.000Z');
    expect(stats.retained).toBe(1);
  });

  it('attaches reviews by owner/name (case-insensitive)', () => {
    const { repos } = buildRepos([result([makeItem({ id: 12, full_name: 'Acme/Recon' })])], {
      now: NOW,
      reviews: { 'acme/recon': { url: 'https://esgeeks.com/recon/', title: 'Recon review' } },
    });
    expect(repos[0]!.review?.title).toBe('Recon review');
  });

  it('caps by priority: repos visible in a tab survive over older invisible ones', () => {
    const oldActive = makeItem({ id: 201, created_at: '2024-01-01T00:00:00Z', pushed_at: '2026-11-01T00:00:00Z' });
    const oldIdle = makeItem({ id: 202, created_at: '2026-08-01T00:00:00Z', pushed_at: '2026-08-02T00:00:00Z', stargazers_count: 0 });
    const fresh = makeItem({ id: 203, created_at: '2026-10-31T00:00:00Z' });
    const { repos } = buildRepos([result([oldActive, oldIdle, fresh])], { now: NOW, maxRepos: 2 });
    expect(repos.map((r) => r.id)).toEqual([203, 201]);
  });

  it('caps the number of repos, newest first', () => {
    const items = [1, 2, 3].map((i) => makeItem({ id: 100 + i, created_at: `2026-10-2${i}T00:00:00Z` }));
    const { repos } = buildRepos([result(items)], { now: NOW, maxRepos: 2 });
    expect(repos.map((r) => r.id)).toEqual([103, 102]);
  });

  it('flags PoC repositories', () => {
    const { repos } = buildRepos([result([makeItem({ id: 13, full_name: 'x/CVE-2026-1234', topics: ['exploit', 'pentesting'] })], 'pentesting')], {
      now: NOW,
    });
    expect(repos[0]!.flags).toEqual(['poc']);
  });
});

describe('recentSubset', () => {
  it('keeps only repos created in the window and marks the subset', () => {
    const meta = { schemaVersion: 1 as const, generatedAt: NOW.toISOString(), demo: false, queriesTotal: 1, queriesFailed: 0, itemsFetched: 2, repoCount: 2, partial: false, notes: [] };
    const fresh = makeRepo({ id: 1, createdAt: '2026-10-30T00:00:00.000Z' });
    const old = makeRepo({ id: 2, createdAt: '2026-10-01T00:00:00.000Z' });
    const sub = recentSubset({ meta, repos: [fresh, old] }, 7);
    expect(sub.repos.map((r) => r.id)).toEqual([1]);
    expect(sub.meta.subset).toEqual({ kind: 'recent', days: 7 });
    expect(sub.meta.repoCount).toBe(2);
  });
});

describe('risk rules in the pipeline (point 5 of the plan: before publishing)', () => {
  it('removes risky new repositories and lists them in the private log', () => {
    const fake = makeItem({ id: 501, full_name: 'someone/kaspersky-standard', description: 'Kaspersky Standard for Windows', topics: ['antivirus', 'cybersecurity'] });
    const starred = makeItem({ id: 502, full_name: 'someone/scanner', stargazers_count: 150, forks_count: 0 });
    const fine = makeItem({ id: 503, full_name: 'someone/recon', stargazers_count: 150, forks_count: 3 });
    const { repos, hidden, stats } = buildRepos([result([fake, starred, fine])], { now: NOW });
    expect(repos.map((r) => r.id)).toEqual([503]);
    expect(hidden.map((h) => [h.id, h.code, h.source])).toEqual([
      [501, 'R2-marca-no-oficial', 'new'],
      [502, 'R1-estrellas-sin-forks', 'new'],
    ]);
    expect(stats.hidden).toEqual({ 'R2-marca-no-oficial': 1, 'R1-estrellas-sin-forks': 1 });
  });

  it('re-evaluates stored repositories on every sync', () => {
    const stored = makeRepo({ id: 601, owner: 'dedimendoza', name: 'nsa-ghidra', description: 'Nsa Ghidra is a reverse engineering suite', lastSeen: '2026-12-31T12:00:00.000Z' });
    const storedOk = makeRepo({ id: 602, lastSeen: '2026-12-31T12:00:00.000Z' });
    const { repos, hidden, storedIds } = buildRepos([], { now: NOW, previous: [stored, storedOk] });
    expect(repos.map((r) => r.id)).toEqual([602]);
    expect(hidden).toMatchObject([{ id: 601, code: 'R2-marca-no-oficial', source: 'stored' }]);
    expect(storedIds).toEqual([602]);
  });

  it('drops the previous popularEligible flag so it is decided again', () => {
    const stored = makeRepo({ id: 603, lastSeen: '2026-12-31T12:00:00.000Z', popularEligible: true });
    const { repos } = buildRepos([], { now: NOW, previous: [stored] });
    expect(repos[0]!.popularEligible).toBeUndefined();
  });
});

describe('retention of stored repositories (24 hours by default)', () => {
  it('keeps a stored repo seen 20 hours ago and drops one seen 30 hours ago', () => {
    const recent = makeRepo({ id: 701, lastSeen: new Date(NOW.getTime() - 20 * 3_600_000).toISOString() });
    const stale = makeRepo({ id: 702, lastSeen: new Date(NOW.getTime() - 30 * 3_600_000).toISOString() });
    const { repos } = buildRepos([], { now: NOW, previous: [recent, stale] });
    expect(repos.map((r) => r.id)).toEqual([701]);
  });
});

describe('manual block list (with reasons in the private log)', () => {
  it('logs a blocked repo once, with the reason from config, whether returned by the sync or stored', async () => {
    const { compileBlocklist } = await import('./quality');
    const blocklist = compileBlocklist({ owners: [], repos: ['acme/blocked', 'acme/stored'], descriptionPatterns: [], reasons: { 'acme/blocked': 'red coordinada', 'acme/stored': 'datos filtrados' } });
    const item = makeItem({ id: 41, full_name: 'acme/blocked' });
    const stored = makeRepo({ id: 42, owner: 'acme', name: 'stored', lastSeen: new Date(NOW.getTime() - 3_600_000).toISOString() });
    const previousOfItem = makeRepo({ id: 41, owner: 'acme', name: 'blocked', lastSeen: new Date(NOW.getTime() - 3_600_000).toISOString() });
    const { repos, hidden } = buildRepos([{ queryId: 'q', category: 'osint', trust: true, items: [item] }], { now: NOW, previous: [stored, previousOfItem], blocklist });
    expect(repos).toEqual([]);
    expect(hidden.map((h) => [h.fullName, h.code, h.detail, h.source])).toEqual([
      ['acme/blocked', 'M1-bloqueo-manual', 'red coordinada', 'new'],
      ['acme/stored', 'M1-bloqueo-manual', 'datos filtrados', 'stored'],
    ]);
  });

  it('keeps homepage and owner id out of the published repos (pipeline signals only)', () => {
    const item = makeItem({ id: 43, full_name: 'acme/site', homepage: 'https://acme.tools/', owner: { login: 'acme', id: 777 } });
    const { repos, signals } = buildRepos([{ queryId: 'q', category: 'osint', trust: true, items: [item] }], { now: NOW });
    expect(signals.get(43)).toEqual({ homepage: 'https://acme.tools/', ownerId: 777 });
    expect(JSON.stringify(repos)).not.toContain('acme.tools');
    expect(Object.keys(repos[0]!)).not.toContain('homepage');
  });
});

describe('buildRepos: stored repositories are re-classified', () => {
  const lastSeen = new Date(NOW.getTime() - 3 * 3600_000).toISOString();
  it('drops a stored off-topic repository and fixes the categories of the rest', () => {
    const offTopic = makeRepo({ id: 901, fullName: 'a/study-tube', name: 'study-tube', description: 'Distraction-free YouTube study workstation for students', topics: ['cybersecurity', 'productivity'], categories: ['cybersecurity'], lastSeen });
    const wrong = makeRepo({ id: 902, fullName: 'b/executioner', name: 'executioner', description: 'The agentic pentesting environment that lives on your machine', topics: ['pentesting', 'recon', 'red-team', 'bug-bounty'], categories: ['pentesting', 'red-team', 'osint', 'bug-bounty'], lastSeen });
    const { repos, stats } = buildRepos([], { now: NOW, previous: [offTopic, wrong] });
    expect(repos.map((r) => r.id)).toEqual([902]);
    expect(repos[0]!.categories).toEqual(['pentesting', 'ai-security']);
    expect(stats.rejected.irrelevant).toBe(1);
  });
  it('keeps a category a stored repository owed to a trusted README query', () => {
    const readmeOnly = makeRepo({ id: 903, fullName: 'c/helper', name: 'helper', description: 'Benchmark target for offensive security agents', topics: [], categories: ['ai-security'], lastSeen });
    expect(buildRepos([], { now: NOW, previous: [readmeOnly] }).repos[0]?.categories).toEqual(['ai-security']);
  });
  it('a failed trusted search (no results) does not remove or re-label stored repositories', () => {
    const readmeOnly = makeRepo({ id: 904, fullName: 'd/helper', name: 'helper', description: 'Benchmark target for offensive security agents', topics: [], categories: ['ai-security'], lastSeen });
    const failedTrusted = { queryId: 'ai-pentest-new', category: 'ai-security' as const, trust: true, items: [] };
    for (const results of [[], [failedTrusted]]) expect(buildRepos(results, { now: NOW, previous: [readmeOnly] }).repos.map((r) => r.categories)).toEqual([['ai-security']]);
  });
  it('a stored repository returned again by another search keeps its README category when the README search fails', () => {
    const prev = makeRepo({ id: 906, fullName: 'f/target', name: 'target', description: 'Benchmark target for offensive security agents', topics: [], categories: ['ai-security'], lastSeen });
    const again = makeItem({ id: 906, full_name: 'f/target', description: 'Benchmark target for offensive security agents', topics: [] });
    const otherSearch = result([again], 'cybersecurity');
    const failedReadme = { queryId: 'ai-pentest-new', category: 'ai-security' as const, trust: true, items: [] };
    expect(buildRepos([otherSearch, failedReadme], { now: NOW, previous: [prev] }).repos.find((r) => r.id === 906)?.categories).toEqual(['ai-security']);
    // A new repository (not stored before) carries nothing.
    const fresh = makeItem({ id: 907, full_name: 'g/target', description: 'Benchmark target for offensive security agents', topics: [] });
    expect(buildRepos([result([fresh], 'cybersecurity')], { now: NOW }).repos.find((r) => r.id === 907)?.categories ?? []).not.toContain('ai-security');
  });
  it('a stored repository that only owed its category to a README search, with no visible security subject, leaves', () => {
    const offTopic = makeRepo({ id: 905, fullName: 'e/list', name: 'list', description: 'Curated AI skills and tools for developers', topics: ['ai-tools'], categories: ['ai-security'], lastSeen });
    expect(buildRepos([], { now: NOW, previous: [offTopic] }).repos).toEqual([]);
  });
});
