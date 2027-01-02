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
 *   MAX_NETWORK_LOOKUPS   owner accounts looked up per run for the coordinated-network rule (default 60)
 *   MAX_README_FETCHES    README files read per run for the coordinated-network rule (default 30; raw
 *                         files, not API requests)
 *   MAX_TEMPLATE_READMES  README files read per run for the download-template rule (default 20; raw files)
 *   MAX_COPY_LOOKUPS      owner accounts looked up per run for the copy-with-installer rule (default 20;
 *                         only repositories with two download/install topics made from their own name)
 *   MAX_COPY_READMES      README files read per run for that rule (default 10; raw files)
 *   MAX_PAGE_CHECKS       repositories checked per run for the hidden-code download page rule (default 80;
 *                         README and page are raw files; the file list is one API request per match)
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import queriesConfig from '../config/queries.json';
import reviewsConfig from '../config/reviews.json';
import { PAGE_CATEGORIES, popularFile } from '../src/lib/pages';
import { assessCopyInstaller, mayMatchWithoutTopics, ownNameInstallTopics } from '../src/lib/copy-installer';
import { downloadSiteFromHomepage, downloadSiteFromReadme, hasDownloadTemplate } from '../src/lib/download-template';
import { assessHiddenPage, NO_CODE_LANGUAGES } from '../src/lib/hidden-page';
import { findNetworks, matchRemembered, OWNER_ID_MARGIN, readmeSites, rememberNetworks, sharedSites, siteKey, type NetworkRepo, type RememberedNetwork } from '../src/lib/network';
import { buildRepos, popularSubset, recentSubset, RECENT_DAYS, summarize, type HiddenEntry, type QueryResult, type RepoSignals } from '../src/lib/pipeline';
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
/** Homepage and owner id per repository id (coordinated-network rule). Private: never published. */
const SIGNALS_CACHE = join(CACHE_DIR, 'signals.json');
/** Networks detected by R9 in earlier syncs (site, accounts, creation range). Private: never published. */
const NETWORKS_CACHE = join(CACHE_DIR, 'networks.json');
/** R13 results per repository id (re-checked when the repository is pushed, or after a week). Private. */
const PAGES_CACHE = join(CACHE_DIR, 'pages.json');
const PAGE_RECHECK_DAYS = 7;
/** Repositories whose README or page could not be read are retried after this many hours. */
const PAGE_RETRY_HOURS = 24;
const intEnv = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
};
const MAX_EXISTENCE_CHECKS = intEnv('MAX_EXISTENCE_CHECKS', 300);
const MAX_ACCOUNT_LOOKUPS = intEnv('MAX_ACCOUNT_LOOKUPS', 400);
const MAX_NETWORK_LOOKUPS = intEnv('MAX_NETWORK_LOOKUPS', 60);
const MAX_README_FETCHES = intEnv('MAX_README_FETCHES', 30);
const MAX_TEMPLATE_READMES = intEnv('MAX_TEMPLATE_READMES', 20);
const MAX_COPY_LOOKUPS = intEnv('MAX_COPY_LOOKUPS', 20);
const MAX_COPY_READMES = intEnv('MAX_COPY_READMES', 10);
const MAX_PAGE_CHECKS = intEnv('MAX_PAGE_CHECKS', 80);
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

  // Account creation dates, cached between runs (shared by the network rule and the Popular tab).
  const accounts = await loadAccountCache();
  const lookupAccount = async (login: string): Promise<boolean> => {
    const res = await client.lookup<{ created_at?: string }>(`users/${encodeURIComponent(login)}`);
    if (res.status === 'found' && res.data.created_at) {
      accounts[login] = { state: 'ok', createdAt: res.data.created_at, checkedAt: now.toISOString() };
    } else if (res.status === 'missing') {
      accounts[login] = { state: 'missing', checkedAt: now.toISOString() };
    } else {
      return false; // not cached: retried next run
    }
    return true;
  };
  // Logins are case-insensitive on GitHub; the network rule works with lowercase logins.
  const createdAtOf = (login: string): string | null => {
    const e = accounts[login] ?? accounts[Object.keys(accounts).find((k) => k.toLowerCase() === login.toLowerCase()) ?? ''];
    return e && e.state === 'ok' ? (e.createdAt ?? null) : null;
  };

  // 1b. R9 — coordinated networks: 3+ accounts created within an hour that all point to the same
  //     external site (homepage, or a README link). Only accounts in groups sharing a site are looked up.
  const signals = await loadJson<Record<string, RepoSignals>>(SIGNALS_CACHE);
  for (const [id, s] of built.signals) signals[String(id)] = s;
  const netRepos = new Map<number, NetworkRepo>(
    repos.map((r) => {
      const site = siteKey(signals[String(r.id)]?.homepage);
      return [r.id, { id: r.id, fullName: r.fullName, owner: r.owner, stars: r.stars, forks: r.forks, createdAt: r.createdAt, sites: new Set(site ? [site] : []) }];
    }),
  );
  let networkLookups = 0;
  let networkLookupErrors = 0;
  const ensureAccounts = async (logins: Iterable<string>) => {
    for (const login of logins) {
      if (accounts[login] || networkLookups >= MAX_NETWORK_LOOKUPS) continue;
      networkLookups++;
      if (!(await lookupAccount(login))) networkLookupErrors++;
    }
  };
  // Networks remembered from earlier syncs (a missing cache simply means none).
  const loadedNetworks = await loadJson<{ networks?: RememberedNetwork[] }>(NETWORKS_CACHE);
  const remembered: RememberedNetwork[] = Array.isArray(loadedNetworks.networks) ? loadedNetworks.networks : [];
  const rememberedSites = new Set(remembered.map((n) => n.site));
  const pointingToRemembered = () => [...netRepos.values()].filter((r) => [...r.sites].some((s) => rememberedSites.has(s))).map((r) => r.owner);
  let shared = sharedSites([...netRepos.values()]);
  await ensureAccounts(new Set([...[...shared.values()].flat().map((r) => r.owner), ...pointingToRemembered()]));
  let networks = findNetworks(shared, createdAtOf);
  // README pass: repos of accounts created near a network (user ids grow with sign-up time) that do not
  // show the site in their homepage are read once; a README link to the site joins them to the group.
  let readmeFetches = 0;
  const ownerIds = new Map<string, number>();
  for (const r of repos) {
    const oid = signals[String(r.id)]?.ownerId;
    if (typeof oid === 'number') ownerIds.set(r.owner.toLowerCase(), oid);
  }
  if (networks.length || remembered.length) {
    const knownIds = [
      ...networks.flatMap((n) => n.repos.map((x) => ownerIds.get(x.owner.toLowerCase()))),
      ...remembered.flatMap((n) => n.ownerIds),
    ].filter((x): x is number => typeof x === 'number');
    const targetSites = new Set([...networks.map((n) => n.site), ...rememberedSites]);
    const nearby = repos.filter((r) => {
      const oid = ownerIds.get(r.owner.toLowerCase());
      if (oid == null || networks.some((n) => n.repos.some((x) => x.id === r.id))) return false;
      if ([...netRepos.get(r.id)!.sites].some((s) => targetSites.has(s))) return false;
      return knownIds.some((id) => Math.abs(id - oid) <= OWNER_ID_MARGIN);
    });
    for (const r of nearby.slice(0, MAX_README_FETCHES)) {
      readmeFetches++;
      const text = await fetchReadme(r.fullName);
      if (!text) continue;
      const sites = readmeSites(text);
      for (const s of targetSites) if (sites.has(s)) netRepos.get(r.id)!.sites.add(s);
    }
    shared = sharedSites([...netRepos.values()]);
    await ensureAccounts(new Set([...[...shared.values()].flat().map((r) => r.owner), ...pointingToRemembered()]));
    networks = findNetworks(shared, createdAtOf);
  }
  const inNetwork = new Map<number, string>();
  for (const n of networks) {
    const detail = `sitio compartido: ${n.site}; ${new Set(n.repos.map((r) => r.owner)).size} cuentas creadas entre ${n.accountsFrom} y ${n.accountsTo}`;
    for (const r of n.repos) inNetwork.set(r.id, detail);
  }
  // Remembered networks: same site AND one of its accounts (or an account created in the same window).
  const updatedNetworks = rememberNetworks(remembered, networks, (login) => ownerIds.get(login) ?? null, now.toISOString());
  let rememberedHits = 0;
  for (const r of netRepos.values()) {
    if (inNetwork.has(r.id)) continue;
    const n = matchRemembered(r, remembered, createdAtOf);
    if (!n) continue;
    rememberedHits++;
    inNetwork.set(r.id, `red recordada: ${n.site}; cuentas creadas entre ${n.from} y ${n.to}`);
    const u = updatedNetworks.find((x) => x.site === n.site);
    if (u) u.lastMatched = now.toISOString();
  }
  await saveJson(NETWORKS_CACHE, { networks: updatedNetworks });
  for (const r of repos) {
    const detail = inNetwork.get(r.id);
    if (detail) hiddenLog.push({ id: r.id, fullName: r.fullName, code: 'R9-red-coordinada', detail, stars: r.stars, forks: r.forks, createdAt: r.createdAt, source: built.storedIds.includes(r.id) ? 'stored' : 'new' });
  }
  repos = repos.filter((r) => !inNetwork.has(r.id));
  const keptIds = new Set(repos.map((r) => String(r.id)));
  await saveJson(SIGNALS_CACHE, Object.fromEntries(Object.entries(signals).filter(([id]) => keptIds.has(id) || inNetwork.has(Number(id)))));
  log(
    `Networks: ${shared.size} shared sites, ${networks.length} networks (+${remembered.length} remembered, ${rememberedHits} repos matched), ${inNetwork.size} repos hidden; ` +
      `${networkLookups} account lookups (${networkLookupErrors} failed), ${readmeFetches} READMEs read`,
  );

  // 1c. R11 — download-page templates: the three phrases together AND a download outside GitHub
  //     (homepage first; the README only when the phrases match and the homepage does not settle it).
  let templateReadmes = 0;
  const templateHidden = new Set<number>();
  for (const r of repos) {
    if (!hasDownloadTemplate(r.name, r.description)) continue;
    let site = downloadSiteFromHomepage(signals[String(r.id)]?.homepage);
    if (!site && templateReadmes < MAX_TEMPLATE_READMES) {
      templateReadmes++;
      const text = await fetchReadme(r.fullName);
      site = text ? downloadSiteFromReadme(text) : null;
    }
    if (!site) continue;
    templateHidden.add(r.id);
    hiddenLog.push({ id: r.id, fullName: r.fullName, code: 'R11-plantilla-descarga', detail: `plantilla de descarga; descarga en ${site}`, stars: r.stars, forks: r.forks, createdAt: r.createdAt, source: built.storedIds.includes(r.id) ? 'stored' : 'new' });
  }
  repos = repos.filter((r) => !templateHidden.has(r.id));
  log(`Download templates: ${templateHidden.size} repos hidden, ${templateReadmes} READMEs read`);

  // 1d. R12 — copies with their own installer (src/lib/copy-installer.ts). Way 1: two download/install
  //     topics made from the repository's own name AND an account created shortly before the repository
  //     AND one more signal. Way 2 (no topics): recent account AND description starting with
  //     Install/Download AND description copied from a repository in our data. Accounts are looked up
  //     (cached) only for repositories that pass the local checks; an unknown account date hides nothing.
  let copyLookups = 0;
  let copyLookupErrors = 0;
  let copyReadmes = 0;
  const copyHidden = new Set<number>();
  for (const r of repos) {
    // Way 1 needs the download topics; way 2 needs a description copied from our data. Cheap local
    // checks first: the owner account is only looked up for repositories that pass one of them.
    if (ownNameInstallTopics(r.name, r.topics).length < 2 && !mayMatchWithoutTopics(r, repos)) continue;
    if (!createdAtOf(r.owner) && copyLookups < MAX_COPY_LOOKUPS) {
      copyLookups++;
      if (!(await lookupAccount(r.owner))) copyLookupErrors++;
    }
    let verdict = assessCopyInstaller({ repo: r, accountCreatedAt: createdAtOf(r.owner), others: repos });
    if (!verdict.hide && verdict.needsReadme && copyReadmes < MAX_COPY_READMES) {
      copyReadmes++;
      verdict = assessCopyInstaller({ repo: r, accountCreatedAt: createdAtOf(r.owner), others: repos, readme: await fetchReadme(r.fullName) });
    }
    if (!verdict.hide) continue;
    copyHidden.add(r.id);
    hiddenLog.push({ id: r.id, fullName: r.fullName, code: 'R12-copia-instalador-propio', detail: verdict.signals.join('; '), stars: r.stars, forks: r.forks, createdAt: r.createdAt, source: built.storedIds.includes(r.id) ? 'stored' : 'new' });
  }
  repos = repos.filter((r) => !copyHidden.has(r.id));
  log(`Copies with own installer: ${copyHidden.size} repos hidden, ${copyLookups} account lookups (${copyLookupErrors} failed), ${copyReadmes} READMEs read`);

  // 1e. R13 — download through a page of hidden code (src/lib/hidden-page.ts): a README download link to a
  //     github.io page of the same author AND a page that is almost all encoded code AND no code of the
  //     tool. Only repositories with no code language are read; results are cached per id and pushedAt;
  //     new repositories are checked first; anything that could not be read hides nothing.
  type PageEntry = { pushedAt: string; state: 'clear' | 'hide' | 'retry'; detail?: string; checkedAt: string };
  const pageCache = await loadJson<Record<string, PageEntry>>(PAGES_CACHE);
  const nowMs = now.getTime();
  const fresh = (e: PageEntry | undefined, r: Repo) =>
    !!e && e.pushedAt === r.pushedAt && nowMs - new Date(e.checkedAt).getTime() < (e.state === 'retry' ? PAGE_RETRY_HOURS * 3600_000 : PAGE_RECHECK_DAYS * 86_400_000);
  const pageCandidates = repos.filter((r) => NO_CODE_LANGUAGES.has(r.language));
  const storedNow = new Set(built.storedIds);
  const toCheckPages = pageCandidates
    .filter((r) => !fresh(pageCache[String(r.id)], r))
    .sort((a, b) => Number(storedNow.has(a.id)) - Number(storedNow.has(b.id)) || (pageCache[String(a.id)] ? 1 : 0) - (pageCache[String(b.id)] ? 1 : 0) || b.firstSeen.localeCompare(a.firstSeen))
    .slice(0, MAX_PAGE_CHECKS);
  let pageReads = 0;
  let treeLookups = 0;
  for (const r of toCheckPages) {
    const stamp = { pushedAt: r.pushedAt, checkedAt: now.toISOString() };
    const readme = await fetchReadme(r.fullName);
    let verdict = assessHiddenPage({ owner: r.owner, language: r.language, readme });
    if (verdict.reason === 'needs-page') {
      pageReads++;
      const page = await fetchPage(r.fullName, verdict.pageUrl!);
      verdict = assessHiddenPage({ owner: r.owner, language: r.language, readme, page });
      if (verdict.hide || verdict.reason === 'files-unreadable') {
        // Confirm "no code" with the file list (one API request, only for pages that already match).
        treeLookups++;
        const tree = await client.lookup<{ tree?: { path: string; type: string }[] }>(`repos/${r.fullName}/git/trees/HEAD?recursive=1`);
        const files = tree.status === 'found' && tree.data.tree ? tree.data.tree.filter((t) => t.type === 'blob').map((t) => t.path) : null;
        verdict = assessHiddenPage({ owner: r.owner, language: r.language, readme, page, files });
      }
    }
    const unreadable = readme === null || verdict.reason === 'page-unreadable' || verdict.reason === 'files-unreadable';
    pageCache[String(r.id)] = { ...stamp, state: verdict.hide ? 'hide' : unreadable ? 'retry' : 'clear', ...(verdict.hide ? { detail: verdict.signals.join('; ') } : {}) };
  }
  const pageHidden = new Set<number>();
  for (const r of pageCandidates) {
    const e = pageCache[String(r.id)];
    if (e?.state !== 'hide' || e.pushedAt !== r.pushedAt) continue;
    pageHidden.add(r.id);
    hiddenLog.push({ id: r.id, fullName: r.fullName, code: 'R13-descarga-pagina-codigo-oculto', detail: e.detail ?? '', stars: r.stars, forks: r.forks, createdAt: r.createdAt, source: storedNow.has(r.id) ? 'stored' : 'new' });
  }
  repos = repos.filter((r) => !pageHidden.has(r.id));
  const keepIds = new Set(pageCandidates.map((r) => String(r.id)));
  for (const id of Object.keys(pageCache)) if (!keepIds.has(id)) delete pageCache[id];
  await saveJson(PAGES_CACHE, pageCache);
  log(`Hidden-code download pages: ${pageHidden.size} repos hidden; ${toCheckPages.length} of ${pageCandidates.length} no-code repos checked, ${pageReads} pages read, ${treeLookups} file-list lookups`);

  // 2. Popular tab: account age (cached between runs) and 50–99 stars without forks.
  const owners = ownersToLookUp(repos, accounts, now.getTime(), MAX_ACCOUNT_LOOKUPS);
  let accountErrors = 0;
  for (const login of owners) {
    if (!(await lookupAccount(login))) accountErrors++; // not cached: kept out of Popular meanwhile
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

/**
 * HTML of a github.io page, read as text (never run). Tried in order: the file in the repository (HEAD,
 * gh-pages, docs/), the user site repository (owner.github.io) and the github.io address itself. Null
 * when none could be read.
 */
async function fetchPage(fullName: string, url: string): Promise<string | null> {
  const read = async (u: string) => {
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
      return res.ok ? (await res.text()).slice(0, 3_000_000) : null;
    } catch {
      return null;
    }
  };
  const [owner] = fullName.split('/');
  const u = new URL(url);
  const inRepo = u.pathname.split('/').slice(2).join('/');
  const files = [inRepo && !inRepo.endsWith('/') ? inRepo : `${inRepo}index.html`, 'index.html', 'docs/index.html'].filter((v, i, a) => v && a.indexOf(v) === i);
  for (const branch of ['HEAD', 'gh-pages']) for (const f of files) { const t = await read(`https://raw.githubusercontent.com/${fullName}/${branch}/${f}`); if (t) return t; }
  const userPath = u.pathname.replace(/^\/+/, '');
  const t = await read(`https://raw.githubusercontent.com/${owner}/${owner}.github.io/HEAD/${!userPath || userPath.endsWith('/') ? `${userPath}index.html` : userPath}`);
  if (t) return t;
  return read(u.href);
}

/** README text from raw.githubusercontent.com (a plain file read, not an API request). Null when absent. */
async function fetchReadme(fullName: string): Promise<string | null> {
  for (const file of ['README.md', 'readme.md', 'README']) {
    try {
      const res = await fetch(`https://raw.githubusercontent.com/${fullName}/HEAD/${file}`, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) return (await res.text()).slice(0, 200_000);
    } catch {
      /* network error: treat as no README */
    }
  }
  return null;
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
