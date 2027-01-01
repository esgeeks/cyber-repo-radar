/**
 * Applies API answers to the dataset. Pure functions; scripts/fetch-repos.ts does the network calls.
 */
import type { HiddenEntry } from './pipeline';
import { decidePopular, isPopularCandidate, type AccountCache } from './popular';
import { assessRisk, DEFAULT_RISK_CONFIG, type RiskConfig } from './risk';
import type { Repo } from './types';

// ---------- existence of stored repositories ----------

/** Last existence check per repository id (ISO date), kept between runs. */
export type ExistenceCache = Record<string, string>;

/** What GitHub returned for GET /repos/{owner}/{name} (only the fields we use). */
export interface RepoIdentity {
  id: number;
  full_name: string;
}

export type ExistenceAnswer =
  | { status: 'found'; data: RepoIdentity }
  /** Confirmed by GitHub: 404, 410, 451 or 403 access blocked. */
  | { status: 'missing'; httpStatus: number }
  /** Rate limit, server or network error: the answer is unknown. */
  | { status: 'unknown' };

/**
 * Chooses which stored repositories to verify this run: never-checked ones first (most stars first),
 * then the ones checked longest ago. Every repository, including those with 0 stars, gets its turn.
 */
export function pickForExistenceCheck(stored: Repo[], cache: ExistenceCache, max: number): Repo[] {
  const never = stored.filter((r) => !cache[String(r.id)]).sort((a, b) => b.stars - a.stars || a.id - b.id);
  const checked = stored
    .filter((r) => cache[String(r.id)])
    .sort((a, b) => cache[String(a.id)]!.localeCompare(cache[String(b.id)]!) || a.id - b.id);
  return [...never, ...checked].slice(0, Math.max(0, max));
}

const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Applies existence answers to stored repositories:
 *  - confirmed missing → removed (R8);
 *  - found with a different id → the original repository is no longer at that address → removed (R8);
 *  - found with the same id but a new owner/name (renamed or transferred) → owner, name and URL updated,
 *    and the risk rules applied again;
 *  - unknown → kept, and not marked as checked (it is retried first next run).
 * Returns the updated cache, with entries for repositories no longer in the dataset dropped.
 */
export function applyExistenceAnswers(
  repos: Repo[],
  answers: Map<number, ExistenceAnswer>,
  cache: ExistenceCache,
  now: Date,
  risk: RiskConfig = DEFAULT_RISK_CONFIG,
): { repos: Repo[]; removed: HiddenEntry[]; renamed: { from: string; to: string }[]; cache: ExistenceCache } {
  const removed: HiddenEntry[] = [];
  const renamed: { from: string; to: string }[] = [];
  const nextCache: ExistenceCache = { ...cache };
  const out: Repo[] = [];
  const entry = (r: Repo, code: HiddenEntry['code'], detail: string): HiddenEntry => ({
    id: r.id,
    fullName: r.fullName,
    code,
    detail,
    stars: r.stars,
    forks: r.forks,
    createdAt: r.createdAt,
    source: 'stored',
  });

  for (const r of repos) {
    const a = answers.get(r.id);
    if (!a || a.status === 'unknown') {
      out.push(r);
      continue;
    }
    nextCache[String(r.id)] = now.toISOString();

    if (a.status === 'missing') {
      removed.push(entry(r, 'R8-repositorio-no-disponible', `GitHub respondió ${a.httpStatus}`));
      continue;
    }
    if (a.data.id !== r.id) {
      removed.push(entry(r, 'R8-repositorio-no-disponible', `la dirección ahora corresponde a otro repositorio (id ${a.data.id})`));
      continue;
    }
    const [owner, name, ...rest] = (a.data.full_name ?? '').split('/');
    if (!owner || !name || rest.length || !NAME_RE.test(owner) || !NAME_RE.test(name) || a.data.full_name === r.fullName) {
      out.push(r);
      continue;
    }
    const updated: Repo = { ...r, owner, name, fullName: `${owner}/${name}`, url: `https://github.com/${owner}/${name}` };
    renamed.push({ from: r.fullName, to: updated.fullName });
    const verdict = assessRisk(updated, risk);
    if (verdict) {
      removed.push(entry(updated, verdict.code, `${verdict.detail} (antes ${r.fullName})`));
      continue;
    }
    out.push(updated);
  }

  const keptIds = new Set(out.map((r) => String(r.id)));
  for (const id of Object.keys(nextCache)) if (!keptIds.has(id)) delete nextCache[id];
  return { repos: out, removed, renamed, cache: nextCache };
}

// ---------- Popular tab ----------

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
