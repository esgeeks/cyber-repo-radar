import { describe, expect, it } from 'vitest';
import { makeRepo } from '../test/factories';
import { selectWithQuotas } from './capacity';
import { DAY } from './filters';

const NOW = new Date('2027-01-01T12:00:00.000Z').getTime();
const ago = (d: number) => new Date(NOW - d * DAY).toISOString();

describe('selectWithQuotas', () => {
  // 10 brand-new repos (the kind that used to fill the whole cap), 3 popular 60-day-old repos, 2 old active repos.
  const fresh = Array.from({ length: 10 }, (_, i) => makeRepo({ id: 100 + i, createdAt: ago(i / 10), pushedAt: ago(0), stars: 0 }));
  const popular = [300, 200, 100].map((stars, i) => makeRepo({ id: 200 + i, createdAt: ago(60), pushedAt: ago(40), stars, forks: 5 }));
  const oldActive = [900, 50].map((stars, i) => makeRepo({ id: 300 + i, createdAt: ago(800), pushedAt: ago(1), stars, forks: 9 }));
  const all = [...fresh, ...popular, ...oldActive];

  it('keeps 60-day-old popular repos and old active repos even when new repos alone would fill the cap', () => {
    const { repos, used } = selectWithQuotas(all, NOW, 8, { popular: 2, updated: 1 });
    const ids = repos.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining([200, 201, 300]));
    expect(ids).not.toContain(202); // third popular repo: quota of 2, most stars first
    expect(used).toEqual({ popular: 2, updated: 1, new: 5, rest: 0 });
    expect(repos).toHaveLength(8);
  });

  it('the previous newest-first behaviour would have dropped them (regression check)', () => {
    const newestFirst = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8).map((r) => r.id);
    expect(newestFirst).not.toContain(200);
    expect(newestFirst).not.toContain(300);
  });

  it('gives unused quota places to the next step and never exceeds the cap', () => {
    const { repos, used } = selectWithQuotas(fresh, NOW, 6, { popular: 50, updated: 0 });
    expect(repos).toHaveLength(6);
    expect(used).toEqual({ popular: 0, updated: 0, new: 6, rest: 0 });
  });

  it('keeps everything when the pool fits', () => {
    expect(selectWithQuotas(all, NOW, 100).repos).toHaveLength(all.length);
  });

  it('returns repos newest first and without duplicates', () => {
    const { repos } = selectWithQuotas(all, NOW, 100, { popular: 100, updated: 100 });
    expect(new Set(repos.map((r) => r.id)).size).toBe(repos.length);
    expect(repos.map((r) => r.createdAt)).toEqual([...repos.map((r) => r.createdAt)].sort().reverse());
  });
});
