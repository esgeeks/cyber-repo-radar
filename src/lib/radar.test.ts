import { describe, expect, it } from 'vitest';
import { makeRepo } from '../test/factories';
import { groupOf, mainCategory, MAX_DOT_Y, MIN_DOT_DISTANCE, MIN_DOT_Y, placeDots, selectRadarRepos, shortName } from './radar';

const NOW = new Date('2027-01-02T12:00:00Z').getTime();
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

describe('radar: dot selection', () => {
  const repos = [
    makeRepo({ id: 1, stars: 900, createdAt: hoursAgo(3), categories: ['pentesting', 'cybersecurity'] }),
    makeRepo({ id: 2, stars: 800, createdAt: hoursAgo(5), categories: ['red-team'] }),
    makeRepo({ id: 3, stars: 700, createdAt: hoursAgo(6), categories: ['pentesting'] }),
    makeRepo({ id: 4, stars: 50, createdAt: hoursAgo(2), categories: ['osint'] }),
    makeRepo({ id: 5, stars: 40, createdAt: hoursAgo(8), categories: ['malware-analysis'] }),
    makeRepo({ id: 6, stars: 30, createdAt: hoursAgo(9), categories: ['ai-security'] }),
    makeRepo({ id: 7, stars: 99999, createdAt: hoursAgo(30), categories: ['osint'] }), // older than 24 h
    ...Array.from({ length: 12 }, (_, i) => makeRepo({ id: 100 + i, stars: 600 - i, createdAt: hoursAgo(10), categories: ['web-security'] })),
  ];

  it('uses only repositories created in the last 24 hours, at most 10', () => {
    const picked = selectRadarRepos(repos, NOW);
    expect(picked).toHaveLength(10);
    expect(picked.map((r) => r.id)).not.toContain(7);
  });

  it('gives each group a place before filling with the most starred', () => {
    const ids = selectRadarRepos(repos, NOW).map((r) => r.id);
    for (const id of [1, 4, 5, 6]) expect(ids).toContain(id); // offensive, osint, defense, ai-cloud
    expect(ids).toContain(2); // then by stars
  });

  it('on a category page only uses that category', () => {
    const picked = selectRadarRepos(repos, NOW, 'osint');
    expect(picked.map((r) => r.id)).toEqual([4]);
    expect(selectRadarRepos(repos, NOW, 'pentesting').every((r) => r.categories.includes('pentesting'))).toBe(true);
  });

  it('shows what there is when there are fewer, and nothing when there are none', () => {
    expect(selectRadarRepos(repos.slice(0, 3), NOW)).toHaveLength(3);
    expect(selectRadarRepos([], NOW)).toEqual([]);
    expect(selectRadarRepos([makeRepo({ id: 9, createdAt: hoursAgo(48) })], NOW)).toEqual([]);
  });

  it('groups: category → group (color + shape), generic category last', () => {
    expect(mainCategory({ categories: ['cybersecurity', 'osint'] })).toBe('osint');
    expect(mainCategory({ categories: ['cybersecurity'] })).toBe('cybersecurity');
    expect(mainCategory({ categories: ['red-team', 'pentesting'] }, 'pentesting')).toBe('pentesting');
    expect([groupOf('pentesting'), groupOf('blue-team'), groupOf('osint'), groupOf('cloud-security'), groupOf('cybersecurity')]).toEqual([
      'offensive', 'defense', 'osint', 'ai-cloud', 'general',
    ]);
  });
});

describe('radar: stable positions', () => {
  const ids = [1455987763, 1518789339, 1517085719, 906022, 1212922, 3030065, 42, 7, 99, 123456];

  it('the same id always gets the same spot, whatever the order of the list', () => {
    const a = placeDots(ids);
    const b = placeDots([...ids].reverse());
    expect(b).toEqual(a);
    expect(placeDots([42])[0]).toEqual(placeDots([42])[0]);
  });

  it('every dot stays in the visible band of the half circle and dots never overlap', () => {
    const dots = placeDots(ids);
    expect(dots).toHaveLength(ids.length);
    for (const d of dots) {
      expect(d.y).toBeLessThanOrEqual(MAX_DOT_Y);
      expect(d.y).toBeGreaterThanOrEqual(MIN_DOT_Y);
      expect(Math.hypot(d.x - 200, d.y - 200)).toBeLessThanOrEqual(196);
    }
    for (let i = 0; i < dots.length; i++) for (let j = i + 1; j < dots.length; j++) expect(Math.hypot(dots[i]!.x - dots[j]!.x, dots[i]!.y - dots[j]!.y)).toBeGreaterThanOrEqual(MIN_DOT_DISTANCE);
  });

  it('no repositories, no dots', () => {
    expect(placeDots([])).toEqual([]);
  });
});

describe('radar: long names', () => {
  it('cuts long names with an ellipsis and keeps short ones', () => {
    expect(shortName('a'.repeat(80))).toHaveLength(32);
    expect(shortName('a'.repeat(80)).endsWith('…')).toBe(true);
    expect(shortName('recon-kit')).toBe('recon-kit');
  });
});

describe('radar: smaller radar on category pages', () => {
  it('keeps dots above the figure boxes when the radar is smaller', async () => {
    const { visibleMaxY } = await import('./radar');
    const maxY = visibleMaxY(157, 68); // /es/osint/ at 1440 px
    expect(maxY).toBeLessThan(112);
    const dots = placeDots([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], maxY);
    expect(dots).toHaveLength(10);
    for (const d of dots) expect((d.y / 200) * 157 + 12).toBeLessThanOrEqual(157 - 68); // dot + hit area above the boxes
  });
});
