import { describe, expect, it, vi } from 'vitest';
import { createClient, GitHubError } from './github';

const ok = (items: unknown[] = []) => new Response(JSON.stringify({ total_count: items.length, incomplete_results: false, items }), { status: 200 });
const status = (code: number, headers: Record<string, string> = {}) => new Response('{"message":"x"}', { status: code, headers });

function setup(responses: (Response | Error)[]) {
  const fetchImpl = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    if (next instanceof Error) throw next;
    return next;
  });
  const sleeps: number[] = [];
  let clock = 1_000_000;
  const client = createClient({
    token: 't',
    fetchImpl: fetchImpl as unknown as typeof fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    minIntervalMs: 0,
  });
  return { client, fetchImpl, sleeps };
}

describe('GitHub client', () => {
  it('sends auth and API version headers', async () => {
    const { client, fetchImpl } = setup([ok()]);
    await client.searchRepositories('topic:osint', 'stars', 1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('q=topic%3Aosint');
    expect(url).toContain('per_page=100');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t');
    expect((init.headers as Record<string, string>)['X-GitHub-Api-Version']).toBe('2022-11-28');
  });

  it('honours Retry-After on 429', async () => {
    const { client, sleeps } = setup([status(429, { 'retry-after': '7' }), ok()]);
    await client.searchRepositories('q', 'stars', 1);
    expect(sleeps).toContain(7000);
  });

  it('waits for X-RateLimit-Reset on 403 with remaining=0', async () => {
    const reset = Math.floor(1_000_000 / 1000) + 20; // 20 s after the fake clock
    const { client, sleeps } = setup([status(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }), ok()]);
    await client.searchRepositories('q', 'stars', 1);
    expect(sleeps.some((s) => s >= 20_000 && s <= 22_000)).toBe(true);
  });

  it('backs off exponentially on secondary rate limits without headers', async () => {
    const { client, sleeps } = setup([status(403), status(403), ok()]);
    await client.searchRepositories('q', 'stars', 1);
    expect(sleeps).toEqual([15_000, 30_000]);
  });

  it('retries network errors and 5xx', async () => {
    const { client, fetchImpl } = setup([new TypeError('fetch failed'), status(502), ok()]);
    await client.searchRepositories('q', 'stars', 1);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('gives up after maxRetries', async () => {
    const { client } = setup([status(429), status(429), status(429), status(429), status(429)]);
    await expect(client.searchRepositories('q', 'stars', 1)).rejects.toBeInstanceOf(GitHubError);
  });

  it('does not retry 422 invalid queries', async () => {
    const { client, fetchImpl } = setup([status(422)]);
    await expect(client.searchRepositories('q', 'stars', 1)).rejects.toMatchObject({ status: 422, retryable: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses to wait longer than maxWaitMs for a reset', async () => {
    const { client } = setup([status(429, { 'retry-after': '3600' })]);
    await expect(client.searchRepositories('q', 'stars', 1)).rejects.toThrow(/longer than allowed/);
  });
});

describe('lookup (point 2: confirmed missing vs temporary failure)', () => {
  const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
  const body = (code: number, message: string, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify({ message }), { status: code, headers });

  it('returns found for an existing repository', async () => {
    const { client } = setup([json({ id: 1, full_name: 'a/b' })]);
    expect(await client.lookup('repos/a/b')).toEqual({ status: 'found', data: { id: 1, full_name: 'a/b' } });
  });

  it.each([404, 410, 451])('treats HTTP %i as a confirmed missing repository', async (code) => {
    const { client, fetchImpl } = setup([body(code, 'Not Found')]);
    expect(await client.lookup('repos/a/b')).toEqual({ status: 'missing', httpStatus: code });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('treats 403 "Repository access blocked" as confirmed missing, without retrying', async () => {
    const { client, fetchImpl } = setup([body(403, 'Repository access blocked')]);
    expect(await client.lookup('repos/a/b')).toEqual({ status: 'missing', httpStatus: 403 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not treat a rate-limited 403 as missing', async () => {
    const limited = () => body(403, 'API rate limit exceeded', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(1_000_000 / 1000) + 5) });
    const { client } = setup([limited(), limited(), limited(), limited(), limited()]);
    expect((await client.lookup('repos/a/b')).status).toBe('unknown');
  });

  it('returns unknown (keep the data) on server and network errors', async () => {
    const { client } = setup([status(502), status(502), status(502), status(502), status(502)]);
    expect((await client.lookup('repos/a/b')).status).toBe('unknown');
    const net = setup([new TypeError('x'), new TypeError('x'), new TypeError('x'), new TypeError('x'), new TypeError('x')]);
    expect((await net.client.lookup('repos/a/b')).status).toBe('unknown');
  });
});

describe('pacing', () => {
  it('paces searches at the search interval and lookups at the shorter core interval', async () => {
    const responses = [ok(), ok(), new Response('{"id":1}', { status: 200 }), new Response('{"id":2}', { status: 200 })];
    const sleeps: number[] = [];
    let clock = 1_000_000;
    const client = createClient({
      token: 't',
      fetchImpl: (async () => responses.shift()!) as unknown as typeof fetch,
      sleep: async (ms) => { sleeps.push(ms); clock += ms; },
      now: () => clock,
      minIntervalMs: 2_200,
      coreMinIntervalMs: 250,
    });
    await client.searchRepositories('a', 'stars', 1);
    await client.searchRepositories('b', 'stars', 1);
    await client.lookup('repos/a/b');
    await client.lookup('repos/c/d');
    expect(sleeps).toEqual([2_200, 250]);
  });

  it('defaults to 250 ms between lookups with a token (700 lookups fit well inside the job timeout)', async () => {
    const sleeps: number[] = [];
    let clock = 1_000_000;
    const client = createClient({
      token: 't',
      fetchImpl: (async () => new Response('{"id":1}', { status: 200 })) as unknown as typeof fetch,
      sleep: async (ms) => { sleeps.push(ms); clock += ms; },
      now: () => clock,
    });
    for (let i = 0; i < 3; i++) await client.lookup(`repos/a/r${i}`);
    expect(sleeps).toEqual([250, 250]);
  });
});
