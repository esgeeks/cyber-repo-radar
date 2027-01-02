/**
 * Radar on the landing pages: which repositories become dots, their group (color + shape) and a
 * stable position computed from the repository id. Pure functions, used by RadarSweep.tsx.
 *
 * Coordinates use the radar's viewBox: 400 × 200, centre (200, 200) on the bottom edge, radius 196.
 * The bottom part of the half circle sits behind the three figure boxes, so dots are kept in the
 * visible upper band (y ≤ MAX_DOT_Y).
 */
import { DAY } from './filters';
import type { CategoryId, Repo } from './types';

export const VIEW_W = 400;
export const VIEW_H = 200;
export const CENTER = { x: 200, y: 200 };
export const RADIUS = 196;
/** Dots stay above this line (the figure boxes cover the band below it) and below the top margin. */
export const MAX_DOT_Y = 112;
export const MIN_DOT_Y = 18;
/** Minimum distance between dots, in viewBox units (≈ 25 px at full size): hit areas never overlap. */
export const MIN_DOT_DISTANCE = 26;
export const MAX_DOTS = 10;
export const MAX_NAME_LENGTH = 32;

export type RadarGroupId = 'offensive' | 'defense' | 'osint' | 'ai-cloud' | 'general';

export const RADAR_GROUPS: Record<RadarGroupId, { color: string; shape: 'triangle' | 'square' | 'circle' | 'diamond' | 'ring'; categories: readonly CategoryId[] }> = {
  offensive: { color: 'var(--color-danger)', shape: 'triangle', categories: ['pentesting', 'red-team', 'ethical-hacking', 'bug-bounty', 'web-security'] },
  defense: { color: 'var(--color-cyan)', shape: 'square', categories: ['blue-team', 'threat-intelligence', 'malware-analysis', 'digital-forensics', 'reverse-engineering'] },
  osint: { color: 'var(--color-accent)', shape: 'circle', categories: ['osint'] },
  'ai-cloud': { color: 'var(--color-warn)', shape: 'diamond', categories: ['ai-security', 'cloud-security'] },
  general: { color: 'var(--color-muted)', shape: 'ring', categories: ['cybersecurity'] },
};

/** The repository's main specific category (the first one that is not the generic "cybersecurity"). */
export function mainCategory(repo: Pick<Repo, 'categories'>, pageCategory: CategoryId | null = null): CategoryId {
  if (pageCategory && repo.categories.includes(pageCategory)) return pageCategory;
  return repo.categories.find((c) => c !== 'cybersecurity') ?? repo.categories[0] ?? 'cybersecurity';
}

export function groupOf(category: CategoryId): RadarGroupId {
  for (const [id, g] of Object.entries(RADAR_GROUPS) as [RadarGroupId, (typeof RADAR_GROUPS)[RadarGroupId]][]) {
    if (g.categories.includes(category)) return id;
  }
  return 'general';
}

/**
 * Up to MAX_DOTS repositories created in the 24 hours before `now`, from the already filtered data:
 * first the most starred of each group (variety), then the most starred of the rest.
 * On a category page only repositories of that category are used.
 */
export function selectRadarRepos(repos: readonly Repo[], now: number, pageCategory: CategoryId | null = null, max: number = MAX_DOTS): Repo[] {
  const fresh = repos
    .filter((r) => now - new Date(r.createdAt).getTime() <= DAY && now >= new Date(r.createdAt).getTime() - DAY)
    .filter((r) => !pageCategory || r.categories.includes(pageCategory))
    .sort((a, b) => b.stars - a.stars || b.forks - a.forks || a.id - b.id);
  const picked: Repo[] = [];
  const seenGroups = new Set<RadarGroupId>();
  // Variety: on a category page the groups are categories themselves; elsewhere the five groups.
  const bucket = (r: Repo) => (pageCategory ? mainCategory(r) : groupOf(mainCategory(r)));
  for (const r of fresh) {
    if (picked.length >= max) break;
    const b = bucket(r) as RadarGroupId;
    if (!seenGroups.has(b)) {
      seenGroups.add(b);
      picked.push(r);
    }
  }
  for (const r of fresh) {
    if (picked.length >= max) break;
    if (!picked.includes(r)) picked.push(r);
  }
  return picked.sort((a, b) => b.stars - a.stars || a.id - b.id);
}

/** Deterministic pseudo-random number in [0, 1) from an id and an attempt number. */
export function hash01(id: number, attempt: number): number {
  let h = 2166136261 ^ attempt;
  for (const ch of `${id}:${attempt}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

export interface DotPosition {
  id: number;
  x: number;
  y: number;
}

/**
 * Lowest allowed dot line (viewBox units) for a radar drawn `radarPx` high whose bottom `coveredPx`
 * are hidden behind the figure boxes, keeping a margin for the dot's hit area.
 */
export function visibleMaxY(radarPx: number, coveredPx: number): number {
  if (radarPx <= 0) return MAX_DOT_Y;
  return Math.min(MAX_DOT_Y, Math.floor(((radarPx - coveredPx - 16) / radarPx) * VIEW_H));
}

/**
 * A stable position per repository: angle and distance come from its id. If a spot is too close to a
 * dot already placed (repositories processed by id), the next candidate for that id is tried.
 */
export function placeDots(ids: readonly number[], maxY: number = MAX_DOT_Y): DotPosition[] {
  const placed: DotPosition[] = [];
  for (const id of [...ids].sort((a, b) => a - b)) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const angle = (14 + hash01(id, attempt * 2) * 152) * (Math.PI / 180);
      const dist = RADIUS * (0.34 + hash01(id, attempt * 2 + 1) * 0.6);
      const x = CENTER.x + dist * Math.cos(angle);
      const y = CENTER.y - dist * Math.sin(angle);
      if (y > maxY || y < MIN_DOT_Y) continue;
      if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < MIN_DOT_DISTANCE)) continue;
      placed.push({ id, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
      break;
    }
  }
  return placed;
}

/** Repository name for the dot's label: long names are cut (React escapes the text). */
export function shortName(name: string, max: number = MAX_NAME_LENGTH): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}
