/**
 * Chooses which repositories fit in the published dataset (a fixed cap, 3500 by default).
 *
 * Before: the newest repositories were kept first, so the cap filled with repositories younger than
 * ~20 days and Popular (90-day window) and Recently updated (old but active repositories) lost coverage.
 *
 * Now each tab gets reserved places, in this order:
 *  1. Popular — repositories created in the last 90 days with 5+ stars, most stars first.
 *  2. Recently updated — repositories pushed in the last 7 days, most stars first.
 *  3. New — repositories created in the last 30 days, newest first (24h / 7 days / 30 days tabs).
 *  4. Anything else, newest first, if places remain.
 * Places a quota does not use go to the next step.
 */
import { DAY, POPULAR_MIN_STARS, POPULAR_WINDOW_DAYS } from './filters';
import type { Repo } from './types';

export interface Quotas {
  /** Places reserved for Popular candidates. */
  popular: number;
  /** Places reserved for repositories pushed in the last 7 days. */
  updated: number;
}

export const DEFAULT_CAP = 3500;
export const DEFAULT_QUOTAS: Quotas = { popular: 700, updated: 600 };
export const UPDATED_WINDOW_DAYS = 7;
export const NEW_WINDOW_DAYS = 30;

export interface Selection {
  repos: Repo[];
  /** How many places each step used. */
  used: { popular: number; updated: number; new: number; rest: number };
}

const age = (iso: string, now: number) => (now - new Date(iso).getTime()) / DAY;
const byStars = (a: Repo, b: Repo) => b.stars - a.stars || b.createdAt.localeCompare(a.createdAt) || a.id - b.id;
const byNewest = (a: Repo, b: Repo) => b.createdAt.localeCompare(a.createdAt) || a.id - b.id;

export function selectWithQuotas(repos: Repo[], now: number, cap: number = DEFAULT_CAP, quotas: Quotas = DEFAULT_QUOTAS): Selection {
  const chosen = new Map<number, Repo>();
  const take = (list: Repo[], limit: number): number => {
    let n = 0;
    for (const r of list) {
      if (n >= limit || chosen.size >= cap) break;
      if (chosen.has(r.id)) continue;
      chosen.set(r.id, r);
      n++;
    }
    return n;
  };

  const popular = repos.filter((r) => age(r.createdAt, now) <= POPULAR_WINDOW_DAYS && r.stars >= POPULAR_MIN_STARS).sort(byStars);
  const updated = repos.filter((r) => age(r.pushedAt, now) <= UPDATED_WINDOW_DAYS).sort(byStars);
  const fresh = repos.filter((r) => age(r.createdAt, now) <= NEW_WINDOW_DAYS).sort(byNewest);
  const rest = [...repos].sort(byNewest);

  const used = {
    popular: take(popular, quotas.popular),
    updated: take(updated, quotas.updated),
    new: take(fresh, Infinity),
    rest: take(rest, Infinity),
  };
  return { repos: [...chosen.values()].sort(byNewest), used };
}
