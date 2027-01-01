import { describe, expect, it } from 'vitest';
import { makeRepo } from '../test/factories';
import { DAY } from './filters';
import { decidePopular, needsAccountLookup, ownersToLookUp, type AccountCache } from './popular';
import { applyPopularGate, removeMissing } from './verify';

const NOW = new Date('2027-01-01T12:00:00.000Z').getTime();
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const ok = (days: number) => ({ state: 'ok' as const, createdAt: ago(days), checkedAt: ago(0) });

describe('decidePopular', () => {
  const repo = makeRepo({ owner: 'alice', name: 'scanner', createdAt: ago(20), stars: 300, forks: 12 });

  it('accepts a verified account of 90+ days', () => {
    expect(decidePopular(repo, ok(400), NOW)).toEqual({ eligible: true });
  });
  it('excludes accounts younger than 90 days (P2)', () => {
    expect(decidePopular(repo, ok(89), NOW)).toEqual({ eligible: false, code: 'P2-cuenta-menor-90-dias' });
  });
  it('excludes when the account could not be verified (P3)', () => {
    expect(decidePopular(repo, undefined, NOW).code).toBe('P3-cuenta-no-verificada');
    expect(decidePopular(repo, { state: 'missing', checkedAt: ago(0) }, NOW).code).toBe('P3-cuenta-no-verificada');
  });
  it('point 3: excludes 50–99 stars with 0 forks even from an old account (P1)', () => {
    expect(decidePopular({ ...repo, stars: 75, forks: 0 }, ok(900), NOW)).toEqual({ eligible: false, code: 'P1-estrellas-sin-forks-50-99' });
  });
});

describe('account cache', () => {
  it('never re-fetches a known creation date and re-checks missing accounts after a day', () => {
    expect(needsAccountLookup(undefined, NOW)).toBe(true);
    expect(needsAccountLookup(ok(500), NOW)).toBe(false);
    expect(needsAccountLookup({ state: 'missing', checkedAt: ago(0.5) }, NOW)).toBe(false);
    expect(needsAccountLookup({ state: 'missing', checkedAt: ago(2) }, NOW)).toBe(true);
  });

  it('looks up only uncached owners of Popular candidates, most-starred first, within the cap', () => {
    const repos = [
      makeRepo({ owner: 'small', createdAt: ago(10), stars: 6 }),
      makeRepo({ owner: 'big', createdAt: ago(10), stars: 900 }),
      makeRepo({ owner: 'cached', createdAt: ago(10), stars: 800 }),
      makeRepo({ owner: 'old-repo', createdAt: ago(200), stars: 5000 }),
      makeRepo({ owner: 'few-stars', createdAt: ago(10), stars: 2 }),
    ];
    const cache: AccountCache = { cached: ok(300) };
    expect(ownersToLookUp(repos, cache, NOW, 10)).toEqual(['big', 'small']);
    expect(ownersToLookUp(repos, cache, NOW, 1)).toEqual(['big']);
  });
});

describe('applyPopularGate', () => {
  it('marks eligible candidates and logs the rest with a code, leaving non-candidates untouched', () => {
    const repos = [
      makeRepo({ id: 1, owner: 'veteran', createdAt: ago(10), stars: 200, forks: 5 }),
      makeRepo({ id: 2, owner: 'newbie', createdAt: ago(10), stars: 200, forks: 5 }),
      makeRepo({ id: 3, owner: 'veteran', createdAt: ago(200), stars: 200, forks: 5, popularEligible: true }),
    ];
    const { repos: out, excluded } = applyPopularGate(repos, { veteran: ok(1000), newbie: ok(10) }, NOW);
    expect(out.find((r) => r.id === 1)?.popularEligible).toBe(true);
    expect(out.find((r) => r.id === 2)?.popularEligible).toBeUndefined();
    expect(out.find((r) => r.id === 3)?.popularEligible).toBeUndefined();
    expect(excluded.map((e) => [e.id, e.code])).toEqual([[2, 'P2-cuenta-menor-90-dias']]);
  });
});

describe('point 2: removeMissing', () => {
  const repos = [makeRepo({ id: 1 }), makeRepo({ id: 2 }), makeRepo({ id: 3 }), makeRepo({ id: 4 })];

  it('removes only repositories GitHub confirmed as unavailable', () => {
    const answers = new Map([
      [1, { status: 'missing' as const, httpStatus: 404 }],
      [2, { status: 'unknown' as const }],
      [3, { status: 'found' as const }],
    ]);
    const { repos: kept, removed } = removeMissing(repos, answers);
    expect(kept.map((r) => r.id)).toEqual([2, 3, 4]);
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ id: 1, code: 'R8-repositorio-no-disponible', source: 'stored' });
  });

  it('keeps everything when every lookup failed temporarily', () => {
    const answers = new Map(repos.map((r) => [r.id, { status: 'unknown' as const }]));
    expect(removeMissing(repos, answers).repos).toHaveLength(4);
  });
});
