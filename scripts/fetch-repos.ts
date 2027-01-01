/**
 * Data pipeline: queries the GitHub REST Search API and writes public/data/repos.json.
 *
 * Runs in GitHub Actions every ~3 hours. It only reads repository METADATA from the API —
 * it never clones, installs or executes anything from the discovered repositories.
 *
 * Env:
 *   GITHUB_TOKEN        token for the Search API (Actions' built-in token is enough). Optional locally.
 *   PREVIOUS_DATA_URL   URL of the currently published repos.json, used to keep `firstSeen` history.
 *   OUTPUT              output path (default public/data/repos.json); recent.json is written next to it
 *   MAX_QUERIES         only run the first N queries (handy for local testing without a token)
 *   CACHE_DIR           private working directory, never published (default .cache): account-age cache,
 *                       last existence check per repository id, and the log of hidden repositories
 *                       (uploaded as a GitHub Actions artifact)
 *   MAX_EXISTENCE_CHECKS  stored repositories verified per run (default 300)
 *   MAX_ACCOUNT_LOOKUPS   owner accounts looked up per run for the Popular tab (default 400)
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import queriesConfig from '../config/queries.json';
import reviewsConfig from '../config/reviews.json';
import { PAGE_CATEGORIES, popularFile } from '../src/lib/pages';
import { buildRepos, popularSubset, recentSubset, RECENT_DAYS, summarize, type HiddenEntry, type QueryResult } from '../src/lib/pipeline';
import { ownersToLookUp, type AccountCache } from '../src/lib/popular';
import { applyExistenceAnswers, applyPopularGate, pickForExistenceCheck, type ExistenceAnswer, type ExistenceCache, type RepoIdentity } from '../src/lib/verify';
import { resolveQueries, type QueriesConfig } from '../src/lib/queries';
import { parseReviews, type ReviewsConfig } from '../src/lib/reviews';
import type { Dataset, Repo } from '../src/lib/types';
import { createClient, GitHubError } from './lib/github';

const OUTPUT = process.env.OUTPUT || 'public/data/repos.json';
const CACHE_DIR = process.env.CACHE_DIR || '.cache';
const ACCOUNT_CACHE = join(CACHE_DIR, 'accounts.json');
const EXISTENCE_CACHE = join(CACHE_DIR, 'existence.json');
const intEnv = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
};
const MAX_EXISTENCE_CHECKS = intEnv('MAX_EXISTENCE_CHECKS', 300);
const MAX_ACCOUNT_LOOKUPS = intEnv('MAX_ACCOUNT_LOOKUPS', 400);
const MAX_FAILED_RATIO = 0.5;
const SEARCH_RESULT_CAP = 1000;

const log = (msg: string) => console.log(msg);

function isDataset(value: unknown): value is Dataset {
  const d = value as Dataset;
  return Boolean(d && d.meta && d.meta.schemaVersion === 1 && Array.isArray(d.repos));
}

async function loadPrevious(): Promise<Repo[]> {
  const url = process.env.PREVIOUS_DATA_URL;
  if (url) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'Cache-Control': 'no-cache' } });
      if (res.ok) {
        const data: unknown = await res.json();
        if (isDataset(data) && !data.meta.demo) {
          log(`Previous dataset: ${data.repos.length} repos from ${url}`);
          return data.repos;
        }
        log(`Previous dataset at ${url} is not a valid real dataset; ignoring.`);
      } else {
        log(`Previous dataset not available (${res.status}) at ${url}.`);
      }
    } catch (err) {
      log(`Could not load previous dataset: ${(err as Error).message}`);
    }
  }
  try {
    const data: unknown = JSON.parse(await readFile(OUTPUT, 'utf8'));
    if (isDataset(data) && !data.meta.demo) {
      log(`Previous dataset: ${data.repos.length} repos from local ${OUTPUT}`);
      return data.repos;
    }
  } catch {
    /* no local file */
  }
  return [];
}

async function main() {
  const now = new Date();
  const token = process.env.GITHUB_TOKEN || undefined;
  if (!token) log('⚠ GITHUB_TOKEN not set: using unauthenticated requests (10 searches/minute).');

  let queries = resolveQueries(queriesConfig as QueriesConfig, now);
  const maxQueries = Number(process.env.MAX_QUERIES);
  if (Number.isFinite(maxQueries) && maxQueries > 0) queries = queries.slice(0, maxQueries);

  const { reviews, errors: reviewErrors } = parseReviews(reviewsConfig as ReviewsConfig);
  for (const e of reviewErrors) log(`⚠ reviews.json: ${e}`);

  const client = createClient({ token, log });
  const results: QueryResult[] = [];
  const notes: string[] = [];
  let failed = 0;

  for (const [i, query] of queries.entries()) {
    log(`[${i + 1}/${queries.length}] ${query.id}: ${query.q} (sort=${query.sort}, pages<=${query.pages})`);
    const items: QueryResult['items'] = [];
    try {
      for (let page = 1; page <= query.pages; page++) {
        const res = await client.searchRepositories(query.q, query.sort, page);
        items.push(...res.items);
        if (res.incomplete_results) notes.push(`Query "${query.id}" returned incomplete results (GitHub search timeout).`);
        const available = Math.min(res.total_count, SEARCH_RESULT_CAP);
        log(`  page ${page}: ${res.items.length} items (total_count=${res.total_count})`);
        if (res.items.length < 100 || page * 100 >= available) break;
      }
      results.push({ queryId: query.id, category: query.category, trust: query.trust, items });
    } catch (err) {
      failed++;
      const status = err instanceof GitHubError ? err.status : null;
      log(`  ✗ failed${status ? ` (${status})` : ''}: ${(err as Error).message}`);
      // Keep partial pages if we got some.
      if (items.length) results.push({ queryId: query.id, category: query.category, trust: query.trust, items });
    }
  }

  if (queries.length === 0 || failed / queries.length > MAX_FAILED_RATIO) {
    console.error(`✗ ${failed}/${queries.length} queries failed. Not writing a new dataset; the previous deployment stays online.`);
    process.exit(1);
  }

  const previous = await loadPrevious();
  const built = buildRepos(results, { now, previous, reviews });
  const { stats } = built;
  let repos = built.repos;
  const hiddenLog: HiddenEntry[] = [...built.hidden];

  // 1. Stored repositories that this sync did not return: verify they still exist, rotating through all of
  //    them (never-checked first, then the oldest check). A different id at the same address removes the
  //    repository; a rename or transfer (same id) updates it. Temporary errors keep it and retry next run.
  const existenceCache = await loadJson<ExistenceCache>(EXISTENCE_CACHE);
  const storedSet = new Set(built.storedIds);
  const toCheck = pickForExistenceCheck(repos.filter((r) => storedSet.has(r.id)), existenceCache, MAX_EXISTENCE_CHECKS);
  const answers = new Map<number, ExistenceAnswer>();
  for (const r of toCheck) {
    const res = await client.lookup<RepoIdentity>(`repos/${r.fullName}`);
    if (res.status === 'found') answers.set(r.id, { status: 'found', data: { id: res.data.id, full_name: res.data.full_name } });
    else if (res.status === 'missing') answers.set(r.id, { status: 'missing', httpStatus: res.httpStatus });
    else answers.set(r.id, { status: 'unknown' });
  }
  const existence = applyExistenceAnswers(repos, answers, existenceCache, now);
  repos = existence.repos;
  hiddenLog.push(...existence.removed);
  await saveJson(EXISTENCE_CACHE, existence.cache);
  const unknownExistence = [...answers.values()].filter((a) => a.status === 'unknown').length;
  log(
    `Existence: ${toCheck.length} of ${built.storedIds.length} stored repos checked, ${existence.removed.length} removed, ` +
      `${existence.renamed.length} renamed, ${unknownExistence} unknown (kept)`,
  );

  // 2. Popular tab: account age (cached between runs) and 50–99 stars without forks.
  const accounts = await loadAccountCache();
  const owners = ownersToLookUp(repos, accounts, now.getTime(), MAX_ACCOUNT_LOOKUPS);
  let accountErrors = 0;
  for (const login of owners) {
    const res = await client.lookup<{ created_at?: string }>(`users/${encodeURIComponent(login)}`);
    if (res.status === 'found' && res.data.created_at) {
      accounts[login] = { state: 'ok', createdAt: res.data.created_at, checkedAt: now.toISOString() };
    } else if (res.status === 'missing') {
      accounts[login] = { state: 'missing', checkedAt: now.toISOString() };
    } else {
      accountErrors++; // not cached: retried next run, and kept out of Popular meanwhile
    }
  }
  const gate = applyPopularGate(repos, accounts, now.getTime());
  repos = gate.repos;
  hiddenLog.push(...gate.excluded);
  await saveAccountCache(accounts);
  log(`Popular: ${owners.length} accounts looked up (${accountErrors} failed), ${gate.excluded.length} candidates kept out of Popular`);
  if (failed > 0) notes.push(`${failed} of ${queries.length} queries failed in this sync; results may be incomplete.`);

  const dataset: Dataset = {
    meta: {
      schemaVersion: 1,
      generatedAt: now.toISOString(),
      demo: false,
      queriesTotal: queries.length,
      queriesFailed: failed,
      itemsFetched: stats.itemsFetched,
      repoCount: repos.length,
      partial: failed > 0,
      notes,
      summary: summarize(repos, now.toISOString()),
    },
    repos,
  };

  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, JSON.stringify(dataset));
  // Small file with the last 7 days only, so the first paint does not wait for the full dataset.
  const recent = recentSubset(dataset, RECENT_DAYS);
  await writeFile(join(dirname(OUTPUT), 'recent.json'), JSON.stringify(recent));
  log(`✓ Wrote ${recent.repos.length} repos to recent.json`);
  // First page of Popular (the landing view); the build also prerenders the landing HTML from it.
  const popular = popularSubset(dataset);
  await writeFile(join(dirname(OUTPUT), 'popular.json'), JSON.stringify(popular));
  log(`✓ Wrote ${popular.repos.length} of ${popular.meta.subset?.kind === 'popular' ? popular.meta.subset.total : 0} Popular repos to popular.json`);
  // Same for each category landing page (/osint/, /pentesting/ and their Spanish versions).
  for (const category of PAGE_CATEGORIES) {
    const page = popularSubset(dataset, undefined, category);
    await writeFile(join(dirname(OUTPUT), popularFile(category)), JSON.stringify(page));
    log(`✓ Wrote ${page.repos.length} of ${page.meta.subset?.kind === 'popular' ? page.meta.subset.total : 0} Popular ${category} repos to ${popularFile(category)}`);
  }
  log(
    `✓ Wrote ${repos.length} repos to ${OUTPUT} — fetched ${stats.itemsFetched}, unique ${stats.unique}, ` +
      `retained ${stats.retained}, rejected ${JSON.stringify(stats.rejected)}, places per tab ${JSON.stringify(stats.places)}`,
  );

  // Private log (never written under public/): counts only in the public Actions log, names in the artifact.
  await writeHiddenLog(hiddenLog, now);
  const counts: Record<string, number> = {};
  for (const h of hiddenLog) counts[h.code] = (counts[h.code] ?? 0) + 1;
  log(`Hidden or kept out of Popular (codes): ${JSON.stringify(counts)}`);
}

async function loadJson<T extends object>(path: string): Promise<T> {
  try {
    const data: unknown = JSON.parse(await readFile(path, 'utf8'));
    return (data && typeof data === 'object' ? data : {}) as T;
  } catch {
    return {} as T;
  }
}

async function saveJson(path: string, value: unknown): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(path, JSON.stringify(value));
}

const loadAccountCache = () => loadJson<AccountCache>(ACCOUNT_CACHE);
const saveAccountCache = (cache: AccountCache) => saveJson(ACCOUNT_CACHE, cache);

async function writeHiddenLog(entries: HiddenEntry[], now: Date): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  const sorted = [...entries].sort((a, b) => a.code.localeCompare(b.code) || b.stars - a.stars);
  await writeFile(join(CACHE_DIR, 'hidden-log.json'), JSON.stringify({ generatedAt: now.toISOString(), entries: sorted }, null, 1));
  const csv = ['code,repository,stars,forks,created_at,source,detail']
    .concat(sorted.map((e) => [e.code, e.fullName, e.stars, e.forks, e.createdAt, e.source, `"${e.detail.replace(/"/g, '""')}"`].join(',')))
    .join('\n');
  await writeFile(join(CACHE_DIR, 'hidden-log.csv'), `${csv}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
