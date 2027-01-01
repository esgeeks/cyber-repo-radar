/**
 * Who may enter the Popular tab. Pure logic; the pipeline supplies account data from the GitHub API.
 *
 * A Popular candidate (created in the last 90 days with at least 5 stars) enters Popular only when:
 *  - it does not have 50–99 stars with 0 forks (P1), and
 *  - its owner's account is at least 90 days old (P2), and
 *  - that age could be verified (P3: lookup failed, not yet done, or the account no longer exists).
 */
import { DAY, POPULAR_MIN_STARS, POPULAR_WINDOW_DAYS } from './filters';
import { popularStarExclusion, type PopularExclusionCode, type RiskConfig, DEFAULT_RISK_CONFIG } from './risk';
import type { Repo } from './types';

export const MIN_ACCOUNT_AGE_DAYS = 90;
/** A "missing account" answer is re-checked after this long; a known creation date never changes. */
export const MISSING_ACCOUNT_RECHECK_MS = DAY;

export interface AccountEntry {
  state: 'ok' | 'missing';
  /** Account creation date (state "ok"). */
  createdAt?: string;
  checkedAt: string;
}

export type AccountCache = Record<string, AccountEntry>;

export function isPopularCandidate(repo: Pick<Repo, 'createdAt' | 'stars'>, now: number): boolean {
  return now - new Date(repo.createdAt).getTime() <= POPULAR_WINDOW_DAYS * DAY && repo.stars >= POPULAR_MIN_STARS;
}

/** Whether an account must be (re)fetched from the API. */
export function needsAccountLookup(entry: AccountEntry | undefined, now: number): boolean {
  if (!entry) return true;
  if (entry.state === 'ok') return !entry.createdAt;
  return now - new Date(entry.checkedAt).getTime() > MISSING_ACCOUNT_RECHECK_MS;
}

export interface PopularDecision {
  eligible: boolean;
  code?: PopularExclusionCode;
}

export function decidePopular(
  repo: Repo,
  account: AccountEntry | undefined,
  now: number,
  config: RiskConfig = DEFAULT_RISK_CONFIG,
): PopularDecision {
  const starCode = popularStarExclusion(repo, config);
  if (starCode) return { eligible: false, code: starCode };
  if (!account || account.state !== 'ok' || !account.createdAt) return { eligible: false, code: 'P3-cuenta-no-verificada' };
  const ageDays = (now - new Date(account.createdAt).getTime()) / DAY;
  if (!(ageDays >= MIN_ACCOUNT_AGE_DAYS)) return { eligible: false, code: 'P2-cuenta-menor-90-dias' };
  return { eligible: true };
}

/** Owners to look up this run, most-starred candidates first, capped to protect the API rate limit. */
export function ownersToLookUp(repos: Repo[], cache: AccountCache, now: number, max: number): string[] {
  const best = new Map<string, number>();
  for (const r of repos) {
    if (!isPopularCandidate(r, now)) continue;
    const key = r.owner.toLowerCase();
    if (!needsAccountLookup(cache[key], now)) continue;
    best.set(key, Math.max(best.get(key) ?? 0, r.stars));
  }
  return [...best.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(0, max))
    .map(([login]) => login);
}
