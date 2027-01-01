/**
 * Minimal GitHub REST Search API client with rate-limit handling.
 * - Authenticated search allows 30 requests/minute; we pace requests below that.
 * - 403/429: honours Retry-After and X-RateLimit-Reset, otherwise exponential backoff.
 * - Network errors and 5xx: exponential backoff.
 * - 422 (invalid query): not retried.
 */
import type { GitHubRepoItem } from '../../src/lib/types';

export interface SearchResponse {
  total_count: number;
  incomplete_results: boolean;
  items: GitHubRepoItem[];
}

export interface ClientOptions {
  token?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Minimum delay between Search API requests (ms); search allows 30/min with a token, 10/min without. */
  minIntervalMs?: number;
  /** Minimum delay between other REST requests such as /repos and /users (ms). */
  coreMinIntervalMs?: number;
  maxRetries?: number;
  /** Never wait longer than this for a single rate-limit reset (ms). */
  maxWaitMs?: number;
  log?: (msg: string) => void;
  userAgent?: string;
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retryable: boolean,
    /** 403 "access blocked": GitHub confirms the repository is unavailable. */
    readonly blocked = false,
  ) {
    super(message);
    this.name = 'GitHubError';
  }
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createClient(opts: ClientOptions = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? realSleep;
  const now = opts.now ?? Date.now;
  const minInterval = opts.minIntervalMs ?? (opts.token ? 2_200 : 6_500);
  // Core REST calls (/repos, /users) have a separate hourly budget and no per-minute search limit:
  // pacing them like searches made a first sync of ~700 lookups exceed the job timeout.
  const coreMinInterval = opts.coreMinIntervalMs ?? (opts.token ? 250 : 1_000);
  const maxRetries = opts.maxRetries ?? 4;
  const maxWait = opts.maxWaitMs ?? 90_000;
  const log = opts.log ?? (() => {});
  let lastSearch = 0;
  let lastCore = 0;

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': opts.userAgent ?? 'cyber-repo-radar',
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;

  /** How long to wait before retrying a rate-limited response, or null if unknown. */
  function rateLimitWait(res: Response): number | null {
    const retryAfter = res.headers.get('retry-after');
    if (retryAfter && /^\d+$/.test(retryAfter)) return Number(retryAfter) * 1000;
    if (res.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - now()) + 1000;
    }
    return null;
  }

  async function request(url: string): Promise<unknown> {
    const isSearch = url.startsWith('https://api.github.com/search/');
    let attempt = 0;
    for (;;) {
      const last = isSearch ? lastSearch : lastCore;
      const wait = last + (isSearch ? minInterval : coreMinInterval) - now();
      if (wait > 0) await sleep(wait);
      if (isSearch) lastSearch = now();
      else lastCore = now();

      let res: Response;
      try {
        res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(30_000) });
      } catch (err) {
        if (attempt >= maxRetries) throw new GitHubError(`Network error: ${(err as Error).message}`, null, true);
        const backoff = 2 ** attempt * 2_000;
        log(`  network error (${(err as Error).message}); retrying in ${backoff / 1000}s`);
        await sleep(backoff);
        attempt++;
        continue;
      }

      if (res.ok) return res.json();

      const body = await res.text().catch(() => '');
      const short = body.slice(0, 200).replace(/\s+/g, ' ');

      // GitHub answers 403 "Repository access blocked" for repositories taken down for ToS violations:
      // that is a definitive answer, not a rate limit, so it must not be retried.
      if (res.status === 403 && rateLimitWait(res) === null && /access blocked|has been disabled|is disabled/i.test(body)) {
        throw new GitHubError(`Blocked (403): ${short}`, 403, false, true);
      }

      if (res.status === 403 || res.status === 429) {
        if (attempt >= maxRetries) throw new GitHubError(`Rate limited (${res.status}): ${short}`, res.status, true);
        const known = rateLimitWait(res);
        const delay = Math.min(maxWait, known ?? 2 ** attempt * 15_000);
        if (known !== null && known > maxWait) {
          throw new GitHubError(`Rate limit resets in ${Math.round(known / 1000)}s, longer than allowed wait`, res.status, true);
        }
        log(`  ${res.status} rate limited; waiting ${Math.round(delay / 1000)}s`);
        await sleep(delay);
        attempt++;
        continue;
      }

      if (res.status >= 500) {
        if (attempt >= maxRetries) throw new GitHubError(`Server error ${res.status}: ${short}`, res.status, true);
        const backoff = 2 ** attempt * 3_000;
        log(`  ${res.status} server error; retrying in ${backoff / 1000}s`);
        await sleep(backoff);
        attempt++;
        continue;
      }

      // 401, 404, 422 and others: not retryable.
      throw new GitHubError(`HTTP ${res.status}: ${short}`, res.status, false);
    }
  }

  async function searchRepositories(q: string, sort: string, page: number, perPage = 100): Promise<SearchResponse> {
    const params = new URLSearchParams({ q, sort, order: 'desc', per_page: String(perPage), page: String(page) });
    const data = (await request(`https://api.github.com/search/repositories?${params}`)) as SearchResponse;
    if (!data || !Array.isArray(data.items)) throw new GitHubError('Unexpected response shape', 200, false);
    return data;
  }

  /**
   * GET a single resource (a repository or a user). Distinguishes a confirmed "does not exist"
   * from a temporary failure, so a flaky API never removes valid data.
   */
  async function lookup<T>(path: string): Promise<LookupResult<T>> {
    try {
      const data = (await request(`https://api.github.com/${path}`)) as T;
      return { status: 'found', data };
    } catch (err) {
      return classifyLookupError(err);
    }
  }

  return { searchRepositories, lookup };
}

export type LookupResult<T> =
  | { status: 'found'; data: T }
  /** Confirmed by GitHub: 404 Not Found, 410 Gone, 451 Unavailable For Legal Reasons or 403 access blocked. */
  | { status: 'missing'; httpStatus: number }
  /** Rate limit, server error, network error or anything unexpected: the answer is unknown, keep the data. */
  | { status: 'unknown'; reason: string };

export function classifyLookupError(err: unknown): Exclude<LookupResult<never>, { status: 'found' }> {
  if (err instanceof GitHubError) {
    if (err.status === 404 || err.status === 410 || err.status === 451) return { status: 'missing', httpStatus: err.status };
    if (err.status === 403 && err.blocked) return { status: 'missing', httpStatus: 403 };
    return { status: 'unknown', reason: err.message.slice(0, 120) };
  }
  return { status: 'unknown', reason: (err as Error)?.message?.slice(0, 120) ?? 'unknown error' };
}
