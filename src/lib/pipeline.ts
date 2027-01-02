import queriesConfig from '../../config/queries.json';
import { categoryEvidence, classify, detectFlags, type CategoryRules, DEFAULT_RULES } from './classify';
import { normalizeRepo, type NormalizedRepo } from './normalize';
import { blockReason, DEFAULT_BLOCKLIST, rejectReason, type CompiledBlocklist, type RejectReason } from './quality';
import { DEFAULT_CAP, DEFAULT_QUOTAS, selectWithQuotas, type Quotas } from './capacity';
import { assessRisk, DEFAULT_RISK_CONFIG, type HideCode, type PopularExclusionCode, type RiskConfig } from './risk';
import { inTab, languageOptions, sortRepos } from './filters';
import type { CategoryId, Dataset, DatasetSummary, GitHubRepoItem, Repo, Review } from './types';


/** Categories of the configured trusted (README) queries. */
export const TRUSTED_QUERY_CATEGORIES: ReadonlySet<CategoryId> = new Set(
  (queriesConfig.queries as { category: CategoryId; trust?: boolean }[]).filter((q) => q.trust).map((q) => q.category),
);

export interface QueryResult {
  queryId: string;
  category: CategoryId;
  trust: boolean;
  items: GitHubRepoItem[];
}

export interface BuildOptions {
  now: Date;
  previous?: Repo[];
  reviews?: Record<string, Review>;
  rules?: CategoryRules;
  /** Categories of trusted (README) queries; defaults to those in config/queries.json. */
  trustedCategories?: ReadonlySet<CategoryId>;
  blocklist?: CompiledBlocklist;
  /** Keep repos from the previous dataset that were not returned this time, for up to this many hours (default 24). */
  retainHours?: number;
  /** Places reserved per tab within the cap. */
  quotas?: Quotas;
  /** Hard cap on the number of repos written (keeps the JSON small). */
  maxRepos?: number;
  risk?: RiskConfig;
}

/** One line of the private log of repositories kept out of the published data or out of Popular. */
/** Data used by the coordinated-network rule; kept in a private cache, never published. */
export interface RepoSignals {
  homepage: string | null;
  ownerId: number | null;
}

export interface HiddenEntry {
  id: number;
  fullName: string;
  code: HideCode | PopularExclusionCode;
  detail: string;
  stars: number;
  forks: number;
  createdAt: string;
  /** "new" = returned by this sync; "stored" = kept from a previous sync. */
  source: 'new' | 'stored';
}

export interface BuildStats {
  itemsFetched: number;
  unique: number;
  rejected: Partial<Record<RejectReason | 'irrelevant' | 'invalid', number>>;
  retained: number;
  kept: number;
  /** Repositories removed by the risk rules, by code. */
  hidden: Partial<Record<HideCode, number>>;
  /** Places used per tab quota (see capacity.ts). */
  places?: { popular: number; updated: number; new: number; rest: number };
}

/** Stored repositories that a sync did not return are kept this long (was 72 h, which filled the cap). */
export const RETAIN_HOURS = 24;

interface Candidate {
  repo: NormalizedRepo;
  hinted: Set<CategoryId>;
  trusted: Set<CategoryId>;
}

/**
 * Deduplicates raw API results, applies quality filters, classifies, merges history
 * (firstSeen) from the previous dataset and returns the final list of repos.
 * Pure function: no network or file access, so it is fully unit-testable.
 */
export interface BuildResult {
  repos: Repo[];
  stats: BuildStats;
  /** Repositories removed by the risk rules (for the private log). */
  hidden: HiddenEntry[];
  /** Homepage and owner id of the repos returned by this sync (pipeline only). */
  signals: Map<number, RepoSignals>;
  /** Ids of repositories kept from the previous dataset that this sync did not return (to verify they still exist). */
  storedIds: number[];
}

export function buildRepos(results: QueryResult[], opts: BuildOptions): BuildResult {
  const nowIso = opts.now.toISOString();
  const rules = opts.rules ?? DEFAULT_RULES;
  const blocklist = opts.blocklist ?? DEFAULT_BLOCKLIST;
  const retainMs = (opts.retainHours ?? RETAIN_HOURS) * 3_600_000;
  const maxRepos = opts.maxRepos ?? DEFAULT_CAP;
  const risk = opts.risk ?? DEFAULT_RISK_CONFIG;
  const stats: BuildStats = { itemsFetched: 0, unique: 0, rejected: {}, retained: 0, kept: 0, hidden: {} };
  const hidden: HiddenEntry[] = [];
  const hide = (repo: Repo | NormalizedRepo, code: HideCode, detail: string, source: HiddenEntry['source']) => {
    stats.hidden[code] = (stats.hidden[code] ?? 0) + 1;
    hidden.push({ id: repo.id, fullName: repo.fullName, code, detail, stars: repo.stars, forks: repo.forks, createdAt: repo.createdAt, source });
  };
  const reject = (reason: keyof BuildStats['rejected']) => {
    stats.rejected[reason] = (stats.rejected[reason] ?? 0) + 1;
  };

  // 1. Normalize + deduplicate by GitHub id (stable across renames).
  const candidates = new Map<number, Candidate>();
  for (const result of results) {
    for (const item of result.items) {
      stats.itemsFetched++;
      const repo = normalizeRepo(item);
      if (!repo) {
        reject('invalid');
        continue;
      }
      let c = candidates.get(repo.id);
      if (!c) {
        c = { repo, hinted: new Set(), trusted: new Set() };
        candidates.set(repo.id, c);
      } else if (repo.updatedAt > c.repo.updatedAt) {
        c.repo = repo; // keep the freshest copy of the metadata
      }
      (result.trust ? c.trusted : c.hinted).add(result.category);
    }
  }
  stats.unique = candidates.size;

  const previousById = new Map((opts.previous ?? []).map((r) => [r.id, r]));
  /**
   * Categories of trusted (README) queries: a stored repo may owe a category to README text we cannot
   * see. Taken from the configured queries, not from this sync's results, so a failed search never
   * removes or re-labels stored repositories.
   */
  const trustedCategories = opts.trustedCategories ?? TRUSTED_QUERY_CATEGORIES;
  const storedIds = new Set<number>();
  const reviews = new Map(Object.entries(opts.reviews ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const out = new Map<number, Repo>();
  /** Pipeline-only signals of the repos returned by this sync (never published). */
  const signals = new Map<number, RepoSignals>();

  /**
   * Classifies a repository. One that was already stored (previous) carries over a category it owed to
   * a trusted README query, so a failed or incomplete README search never removes that category: only
   * trusted categories, only with no visible evidence of that category, and (inside classify) only
   * with visible security support. New repositories carry nothing.
   */
  const classifyWithCarry = (repo: Repo | Candidate['repo'], previous: Repo | undefined, hints: { hinted?: Set<CategoryId>; trusted?: Set<CategoryId> }): CategoryId[] => {
    const categories = classify(repo, rules, hints);
    if (!previous) return categories;
    const seen = categoryEvidence(repo, rules);
    const carried = previous.categories.filter((c) => trustedCategories.has(c) && !categories.includes(c) && !seen.has(c) && !hints.trusted?.has(c));
    return carried.length ? classify(repo, rules, { ...hints, trusted: new Set([...(hints.trusted ?? []), ...carried]) }) : categories;
  };

  // 2. Filter, classify and merge history.
  for (const { repo, hinted, trusted } of candidates.values()) {
    const reason = rejectReason(repo, blocklist);
    if (reason) {
      reject(reason);
      if (reason === 'blocked-repo' || reason === 'blocked-owner') hide(repo, 'M1-bloqueo-manual', blockReason(repo.fullName, blocklist), 'new');
      continue;
    }
    signals.set(repo.id, { homepage: repo.homepage, ownerId: repo.ownerId });
    const categories = classifyWithCarry(repo, previousById.get(repo.id), { hinted, trusted });
    if (categories.length === 0) {
      reject('irrelevant');
      continue;
    }
    const verdict = assessRisk(repo, risk);
    if (verdict) {
      hide(repo, verdict.code, verdict.detail, 'new');
      continue;
    }
    const prev = previousById.get(repo.id);
    const review = reviews.get(repo.fullName.toLowerCase());
    out.set(repo.id, {
      id: repo.id,
      fullName: repo.fullName,
      owner: repo.owner,
      name: repo.name,
      url: repo.url,
      description: repo.description,
      language: repo.language,
      stars: repo.stars,
      forks: repo.forks,
      openIssues: repo.openIssues,
      topics: repo.topics,
      license: repo.license,
      createdAt: repo.createdAt,
      pushedAt: repo.pushedAt,
      updatedAt: repo.updatedAt,
      firstSeen: prev?.firstSeen ?? nowIso,
      lastSeen: nowIso,
      categories,
      flags: detectFlags(repo),
      ...(review ? { review } : {}),
    });
  }

  // 3. Retain recently-seen repos that this run did not return (search results fluctuate),
  //    unless they are now blocked. Their metrics are labelled with lastSeen in the UI.
  for (const prev of previousById.values()) {
    // Returned by this sync (kept, rejected or hidden above): not a stored repository.
    if (out.has(prev.id) || candidates.has(prev.id)) continue;
    if (opts.now.getTime() - new Date(prev.lastSeen).getTime() > retainMs) continue;
    const owner = prev.owner.toLowerCase();
    if (blocklist.owners.has(owner) || blocklist.repos.has(prev.fullName.toLowerCase())) {
      hide(prev, 'M1-bloqueo-manual', blockReason(prev.fullName, blocklist), 'stored');
      continue;
    }
    if (blocklist.patterns.some((re) => re.test(`${prev.name} ${prev.description ?? ''}`))) continue;
    // Stored repositories are re-classified with the current rules too. A category that came from a
    // trusted README query (not visible in the stored data) is carried over as that same hint.
    const categories = classifyWithCarry(prev, prev, {});
    if (categories.length === 0) {
      reject('irrelevant');
      continue;
    }
    // Stored repositories are re-evaluated with the current rules on every sync.
    const verdict = assessRisk(prev, risk);
    if (verdict) {
      hide(prev, verdict.code, verdict.detail, 'stored');
      continue;
    }
    const review = reviews.get(prev.fullName.toLowerCase());
    const { review: _old, popularEligible: _pe, ...rest } = prev;
    void _old;
    void _pe;
    out.set(prev.id, { ...rest, categories, flags: detectFlags(prev), ...(review ? { review } : {}) });
    storedIds.add(prev.id);
    stats.retained++;
  }

  // 4. Size cap with places reserved per tab (see capacity.ts), so Popular covers its 90 days and
  //    Recently updated keeps old-but-active repositories.
  const selection = selectWithQuotas([...out.values()], opts.now.getTime(), maxRepos, opts.quotas ?? DEFAULT_QUOTAS);
  const repos = selection.repos;
  stats.places = selection.used;
  stats.kept = repos.length;
  const keptIds = new Set(repos.map((r) => r.id));
  return { repos, stats, hidden, storedIds: [...storedIds].filter((id) => keptIds.has(id)), signals };
}

export const RECENT_DAYS = 7;
/** Cards on the first page of a tab (App.tsx PAGE_SIZE); popular.json holds exactly one page. */
export const FIRST_PAGE_SIZE = 24;

/** Header figures of the full dataset, stored in every file so subsets show the same numbers. */
export function summarize(repos: readonly Repo[], generatedAt: string): DatasetSummary {
  const now = new Date(generatedAt).getTime();
  return { new24h: repos.filter((r) => inTab(r, 'new24h', now)).length, languages: languageOptions(repos).length };
}

/** The Popular tab exactly as the app sorts it, after every filter of the pipeline. */
export function popularRepos(dataset: Dataset, category?: CategoryId): Repo[] {
  const now = new Date(dataset.meta.generatedAt).getTime();
  const repos = dataset.repos.filter((r) => inTab(r, 'popular', now) && (!category || r.categories.includes(category)));
  return sortRepos(repos, 'default', 'popular');
}

/**
 * First page of the Popular tab (popular.json). It is the landing view, so the first load never
 * shows an incomplete list, and the build prerenders the landing HTML from it.
 */
export function popularSubset(dataset: Dataset, size: number = FIRST_PAGE_SIZE, category?: CategoryId): Dataset {
  // Computed from the whole category inside Popular, not from the landing page's first page.
  const all = popularRepos(dataset, category);
  const subset = category ? { kind: 'popular' as const, total: all.length, category } : { kind: 'popular' as const, total: all.length };
  return { meta: { ...dataset.meta, subset }, repos: all.slice(0, size) };
}

/** Repos created in the last `days` days, for the fast first load (recent.json). */
export function recentSubset(dataset: Dataset, days: number = RECENT_DAYS): Dataset {
  const cutoff = new Date(dataset.meta.generatedAt).getTime() - days * 86_400_000;
  return {
    meta: { ...dataset.meta, subset: { kind: 'recent', days } },
    repos: dataset.repos.filter((r) => new Date(r.createdAt).getTime() >= cutoff),
  };
}
