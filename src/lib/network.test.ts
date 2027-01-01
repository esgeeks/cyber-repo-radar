import { describe, expect, it } from 'vitest';
import { findNetworks, readmeSites, sharedSites, siteKey, type NetworkRepo } from './network';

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
