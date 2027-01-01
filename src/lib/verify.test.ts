import { describe, expect, it } from 'vitest';
import { makeRepo } from '../test/factories';
import type { Repo } from './types';
import { applyExistenceAnswers, pickForExistenceCheck, type ExistenceAnswer, type ExistenceCache } from './verify';

const at = (h: number) => new Date(Date.UTC(2027, 0, 1, h));

/** Simulates consecutive runs: each run checks `max` repositories and all of them are found. */
function runRotation(repos: Repo[], runs: number, max: number): { checkedPerRun: number[][]; cache: ExistenceCache } {
  let cache: ExistenceCache = {};
  const checkedPerRun: number[][] = [];
  for (let i = 0; i < runs; i++) {
    const picked = pickForExistenceCheck(repos, cache, max);
    checkedPerRun.push(picked.map((r) => r.id));
    const answers = new Map<number, ExistenceAnswer>(picked.map((r) => [r.id, { status: 'found', data: { id: r.id, full_name: r.fullName } }]));
    cache = applyExistenceAnswers(repos, answers, cache, at(i * 3)).cache;
  }
  return { checkedPerRun, cache };
}

describe('point 2: existence checks rotate through every stored repository', () => {
  const repos = [
    makeRepo({ id: 1, stars: 900 }),
    makeRepo({ id: 2, stars: 0 }),
    makeRepo({ id: 3, stars: 0 }),
    makeRepo({ id: 4, stars: 50 }),
    makeRepo({ id: 5, stars: 0 }),
  ];

  it('checks never-verified repositories first, including those with 0 stars, then the oldest checks', () => {
    const { checkedPerRun } = runRotation(repos, 4, 2);
    expect(checkedPerRun[0]).toEqual([1, 4]); // never checked, most stars first
    expect(checkedPerRun[1]).toEqual([2, 3]); // the remaining never-checked ones, with 0 stars
    expect(checkedPerRun[2]).toEqual([5, 1]); // last never-checked, then the oldest check
    expect(checkedPerRun[3]).toEqual([4, 2]);
    expect(new Set(checkedPerRun.slice(0, 3).flat())).toEqual(new Set([1, 2, 3, 4, 5]));
  });

  it('does not mark a repository as checked when the answer is unknown, so it is retried first', () => {
    const picked = pickForExistenceCheck(repos, {}, 2);
    const answers = new Map<number, ExistenceAnswer>([
      [picked[0]!.id, { status: 'unknown' }],
      [picked[1]!.id, { status: 'found', data: { id: picked[1]!.id, full_name: picked[1]!.fullName } }],
    ]);
    const { cache, repos: kept } = applyExistenceAnswers(repos, answers, {}, at(0));
    expect(cache[String(picked[0]!.id)]).toBeUndefined();
    expect(cache[String(picked[1]!.id)]).toBe(at(0).toISOString());
    expect(kept).toHaveLength(5);
    expect(pickForExistenceCheck(repos, cache, 1)[0]!.id).toBe(picked[0]!.id);
  });

  it('removes confirmed-missing repositories and forgets them in the cache', () => {
    const answers = new Map<number, ExistenceAnswer>([[2, { status: 'missing', httpStatus: 404 }]]);
    const res = applyExistenceAnswers(repos, answers, { '2': at(0).toISOString() }, at(3));
    expect(res.repos.map((r) => r.id)).toEqual([1, 3, 4, 5]);
    expect(res.removed).toMatchObject([{ id: 2, code: 'R8-repositorio-no-disponible', detail: 'GitHub respondió 404' }]);
    expect(res.cache['2']).toBeUndefined();
  });
});

describe('point 3: repository identity is checked by id', () => {
  it('removes a repository when the address now belongs to a different repository', () => {
    const r = makeRepo({ id: 10, owner: 'alice', name: 'tool' });
    const answers = new Map<number, ExistenceAnswer>([[10, { status: 'found', data: { id: 99, full_name: 'alice/tool' } }]]);
    const res = applyExistenceAnswers([r], answers, {}, at(0));
    expect(res.repos).toEqual([]);
    expect(res.removed[0]).toMatchObject({ id: 10, code: 'R8-repositorio-no-disponible' });
    expect(res.removed[0]!.detail).toContain('otro repositorio');
  });

  it('updates owner, name and URL of a renamed repository (0ld3r/BackgroundCheck → 0ld3r/Wardflare)', () => {
    const r = makeRepo({ id: 11, owner: '0ld3r', name: 'BackgroundCheck', description: 'Background check tool', topics: ['security'] });
    const answers = new Map<number, ExistenceAnswer>([[11, { status: 'found', data: { id: 11, full_name: '0ld3r/Wardflare' } }]]);
    const res = applyExistenceAnswers([r], answers, {}, at(0));
    expect(res.repos[0]).toMatchObject({ id: 11, owner: '0ld3r', name: 'Wardflare', fullName: '0ld3r/Wardflare', url: 'https://github.com/0ld3r/Wardflare' });
    expect(res.renamed).toEqual([{ from: '0ld3r/BackgroundCheck', to: '0ld3r/Wardflare' }]);
  });

  it('updates a transferred repository (tqpqpqp/sumlator-mcp → sumlator/sumlator-mcp)', () => {
    const r = makeRepo({ id: 12, owner: 'tqpqpqp', name: 'sumlator-mcp', description: 'MCP server', topics: ['mcp'] });
    const answers = new Map<number, ExistenceAnswer>([[12, { status: 'found', data: { id: 12, full_name: 'sumlator/sumlator-mcp' } }]]);
    const res = applyExistenceAnswers([r], answers, {}, at(0));
    expect(res.repos[0]).toMatchObject({ owner: 'sumlator', fullName: 'sumlator/sumlator-mcp', url: 'https://github.com/sumlator/sumlator-mcp' });
  });

  it('applies the risk rules again after a rename', () => {
    const r = makeRepo({ id: 13, owner: 'someone', name: 'toolkit', description: 'Kaspersky Standard for Windows', topics: ['antivirus'] });
    const answers = new Map<number, ExistenceAnswer>([[13, { status: 'found', data: { id: 13, full_name: 'someone/kaspersky-standard' } }]]);
    const res = applyExistenceAnswers([r], answers, {}, at(0));
    expect(res.repos).toEqual([]);
    expect(res.removed[0]).toMatchObject({ id: 13, code: 'R2-marca-no-oficial', fullName: 'someone/kaspersky-standard' });
  });

  it('keeps a repository whose name did not change', () => {
    const r = makeRepo({ id: 14, owner: 'bob', name: 'scanner' });
    const answers = new Map<number, ExistenceAnswer>([[14, { status: 'found', data: { id: 14, full_name: 'bob/scanner' } }]]);
    expect(applyExistenceAnswers([r], answers, {}, at(0)).repos[0]).toEqual(r);
  });
});
