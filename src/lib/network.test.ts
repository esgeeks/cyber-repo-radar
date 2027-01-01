import { describe, expect, it } from 'vitest';
import { findNetworks, matchRemembered, readmeSites, rememberNetworks, sharedSites, siteKey, type NetworkRepo } from './network';

const repo = (id: number, owner: string, sites: string[]): NetworkRepo => ({ id, fullName: `${owner}/r${id}`, owner, stars: 10, forks: 1, createdAt: '2026-11-13T12:00:00Z', sites: new Set(sites) });

describe('siteKey', () => {
  it.each([
    ['https://awesomeosint.tools/loupe/', 'awesomeosint.tools'],
    ['https://www.example-tools.com/x', 'example-tools.com'],
    ['https://dl.vendor.co.uk/a.exe', 'vendor.co.uk'],
    ['https://mytool.vercel.app', 'mytool.vercel.app'],
  ])('%s → %s', (url, key) => expect(siteKey(url)).toBe(key));

  it.each([
    'https://github.com/a/b', 'https://user.github.io/x', 'https://pypi.org/project/x', 'https://www.npmjs.com/package/x', 'https://hub.docker.com/r/x',
    'https://chromewebstore.google.com/detail/x', 'https://addons.mozilla.org/x', 'https://img.shields.io/badge/x', 'https://twitter.com/x', 'https://t.me/x',
    'https://www.youtube.com/watch?v=1', 'https://gitlab.com/a/b', 'http://127.0.0.1:8000', 'not a url', null,
  ])('never counts %s', (url) => expect(siteKey(url)).toBeNull());

  it('reads the sites linked from a README', () => {
    expect([...readmeSites('[Download](https://awesomeosint.tools/x/) ![b](https://img.shields.io/x) see https://github.com/a/b')]).toEqual(['awesomeosint.tools']);
  });
});

describe('findNetworks (R9)', () => {
  const created: Record<string, string> = {
    a: '2026-08-15T05:27:00Z', b: '2026-08-15T05:28:30Z', c: '2026-08-15T05:32:00Z', d: '2026-08-15T05:31:00Z',
    old1: '2015-03-01T10:00:00Z', old2: '2019-07-09T08:00:00Z', old3: '2022-01-02T00:00:00Z', late: '2026-08-15T09:00:00Z',
  };
  const when = (login: string) => created[login] ?? null;

  it('hides 3+ accounts created within 60 minutes that point to the same site (the Jan 2027 network)', () => {
    const shared = sharedSites([repo(1, 'a', ['awesomeosint.tools']), repo(2, 'b', ['awesomeosint.tools']), repo(3, 'c', ['awesomeosint.tools']), repo(4, 'd', ['awesomeosint.tools']), repo(5, 'late', ['awesomeosint.tools'])]);
    const [f] = findNetworks(shared, when);
    expect(f!.site).toBe('awesomeosint.tools');
    expect(f!.repos.map((r) => r.owner).sort()).toEqual(['a', 'b', 'c', 'd']); // "late" (3.5 h later) is not part of it
  });

  it('a shared site alone hides nothing: accounts created years apart (e.g. a company and its contributors)', () => {
    const shared = sharedSites([repo(1, 'old1', ['acme.com']), repo(2, 'old2', ['acme.com']), repo(3, 'old3', ['acme.com'])]);
    expect(shared.size).toBe(1);
    expect(findNetworks(shared, when)).toEqual([]);
  });

  it('simultaneous accounts alone hide nothing: each points to a different site', () => {
    const shared = sharedSites([repo(1, 'a', ['one.com']), repo(2, 'b', ['two.com']), repo(3, 'c', ['three.com'])]);
    expect(shared.size).toBe(0);
    expect(findNetworks(shared, when)).toEqual([]);
  });

  it('needs three distinct accounts; several repos of one account do not count twice', () => {
    const shared = sharedSites([repo(1, 'a', ['x.tools']), repo(2, 'a', ['x.tools']), repo(3, 'b', ['x.tools'])]);
    expect(shared.size).toBe(0);
  });

  it('accounts with unknown creation time never count', () => {
    const shared = sharedSites([repo(1, 'a', ['x.tools']), repo(2, 'b', ['x.tools']), repo(3, 'unknown', ['x.tools'])]);
    expect(findNetworks(shared, when)).toEqual([]);
  });
});

describe('R9 memory (remembered networks between syncs)', () => {
  const created: Record<string, string> = { a: '2026-08-15T05:27:00Z', b: '2026-08-15T05:29:00Z', c: '2026-08-15T05:32:00Z', near: '2026-08-15T06:00:00Z', old: '2019-01-01T00:00:00Z' };
  const when = (l: string) => created[l] ?? null;
  const NOW = '2027-01-02T00:00:00Z';

  it('sync 1 detects a network of 3; sync 2 receives only 2 of them, which stay hidden', () => {
    const sync1 = [repo(1, 'a', ['bad.tools']), repo(2, 'b', ['bad.tools']), repo(3, 'c', ['bad.tools'])];
    const found = findNetworks(sharedSites(sync1), when);
    expect(found).toHaveLength(1);
    const memory = rememberNetworks([], found, () => null, NOW);
    expect(memory[0]).toMatchObject({ site: 'bad.tools', accounts: ['a', 'b', 'c'], from: '2026-08-15T05:27:00.000Z', to: '2026-08-15T05:32:00.000Z' });

    const sync2 = [repo(1, 'a', ['bad.tools']), repo(2, 'b', ['bad.tools'])];
    expect(findNetworks(sharedSites(sync2), when)).toEqual([]); // below the minimum on its own
    expect(sync2.map((r) => matchRemembered(r, memory, when)?.site)).toEqual(['bad.tools', 'bad.tools']);
  });

  it('a new account created within the same window that points to the site is hidden too', () => {
    const memory = rememberNetworks([], findNetworks(sharedSites([repo(1, 'a', ['bad.tools']), repo(2, 'b', ['bad.tools']), repo(3, 'c', ['bad.tools'])]), when), () => null, NOW);
    expect(matchRemembered(repo(9, 'near', ['bad.tools']), memory, when)?.site).toBe('bad.tools');
  });

  it('the site alone still hides nothing: an unrelated old account pointing to it stays visible', () => {
    const memory = rememberNetworks([], findNetworks(sharedSites([repo(1, 'a', ['bad.tools']), repo(2, 'b', ['bad.tools']), repo(3, 'c', ['bad.tools'])]), when), () => null, NOW);
    expect(matchRemembered(repo(10, 'old', ['bad.tools']), memory, when)).toBeNull();
    expect(matchRemembered(repo(11, 'a', ['other.site']), memory, when)).toBeNull(); // a network account, another site
  });

  it('if the cache is lost the rule works as before (only groups found in the current sync)', () => {
    const sync2 = [repo(1, 'a', ['bad.tools']), repo(2, 'b', ['bad.tools'])];
    expect(sync2.map((r) => matchRemembered(r, [], when))).toEqual([null, null]);
  });

  it('merges a network found again with the remembered one', () => {
    const first = rememberNetworks([], findNetworks(sharedSites([repo(1, 'a', ['bad.tools']), repo(2, 'b', ['bad.tools']), repo(3, 'c', ['bad.tools'])]), when), () => null, NOW);
    const again = rememberNetworks(first, findNetworks(sharedSites([repo(2, 'b', ['bad.tools']), repo(3, 'c', ['bad.tools']), repo(9, 'near', ['bad.tools'])]), when), () => null, '2027-01-03T00:00:00Z');
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ accounts: ['a', 'b', 'c', 'near'], from: '2026-08-15T05:27:00.000Z', to: '2026-08-15T06:00:00.000Z', firstDetected: NOW });
  });
});
