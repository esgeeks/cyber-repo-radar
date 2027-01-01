/**
 * Applies API answers to the dataset. Pure functions; scripts/fetch-repos.ts does the network calls.
 */
import type { HiddenEntry } from './pipeline';
import { decidePopular, isPopularCandidate, type AccountCache } from './popular';
import { DEFAULT_RISK_CONFIG, type RiskConfig } from './risk';
import type { Repo } from './types';

/** Existence answer for a stored repository: only "missing" (confirmed by GitHub) removes it. */
export type ExistenceStatus = 'found' | 'missing' | 'unknown';

/**
 * Removes stored repositories that GitHub confirmed no longer exist (404, 410, 451 or 403 access blocked).
 * Repositories with a temporary failure ("unknown") or not checked this run are kept.
 */
export function removeMissing(
  repos: Repo[],
  answers: Map<number, { status: ExistenceStatus; httpStatus?: number }>,
): { repos: Repo[]; removed: HiddenEntry[] } {
  const removed: HiddenEntry[] = [];
  const kept = repos.filter((r) => {
    const a = answers.get(r.id);
    if (a?.status !== 'missing') return true;
    removed.push({
      id: r.id,
      fullName: r.fullName,
      code: 'R8-repositorio-no-disponible',
      detail: `GitHub respondió ${a.httpStatus ?? 404}`,
      stars: r.stars,
      forks: r.forks,
      createdAt: r.createdAt,
      source: 'stored',
    });
    return false;
  });
  return { repos: kept, removed };
}

/** Sets popularEligible on every Popular candidate and returns the candidates kept out, with their code. */
export function applyPopularGate(
  repos: Repo[],
  accounts: AccountCache,
  now: number,
  config: RiskConfig = DEFAULT_RISK_CONFIG,
): { repos: Repo[]; excluded: HiddenEntry[] } {
  const excluded: HiddenEntry[] = [];
  const out = repos.map((r) => {
    const { popularEligible: _drop, ...base } = r;
    void _drop;
    if (!isPopularCandidate(r, now)) return base;
    const decision = decidePopular(r, accounts[r.owner.toLowerCase()], now, config);
    if (decision.eligible) return { ...base, popularEligible: true };
    excluded.push({
      id: r.id,
      fullName: r.fullName,
      code: decision.code!,
      detail: decision.code === 'P1-estrellas-sin-forks-50-99' ? `${r.stars} estrellas, 0 forks` : `cuenta: ${r.owner}`,
      stars: r.stars,
      forks: r.forks,
      createdAt: r.createdAt,
      source: 'new',
    });
    return base;
  });
  return { repos: out, excluded };
}
