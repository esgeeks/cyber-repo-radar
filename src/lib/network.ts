/**
 * R9 — coordinated networks. A group is hidden when BOTH hold:
 *  1. 3 or more repositories from distinct accounts created almost at the same time (all within
 *     ACCOUNT_WINDOW_MINUTES of each other), and
 *  2. they all send visitors to the same external site (homepage, or a link in the README).
 * Sites shared by many unrelated legitimate projects (code hosts, package registries, stores, social
 * networks, badge services…) never count. A shared site on its own hides nothing.
 */

/**
 * Observed network (Jan 2027): 15 accounts created within 5 minutes. 60 minutes leaves room for
 * slower automation while independent people practically never sign up in the same hour and then
 * point their projects to the same website.
 */
export const ACCOUNT_WINDOW_MINUTES = 60;
export const MIN_NETWORK_SIZE = 3;
/**
 * GitHub user ids grow with sign-up time; around 2026 roughly 300 ids are assigned per minute, so
 * accounts created within the window are well within this distance. Used only to pick which README
 * files to read, never as evidence.
 */
export const OWNER_ID_MARGIN = 30_000;

/** Hosts that never count as a shared destination (exact host or any subdomain). */
const IGNORED_HOSTS = [
  'github.com', 'github.io', 'githubusercontent.com', 'githubassets.com', 'gitlab.com', 'gitlab.io', 'bitbucket.org', 'codeberg.org', 'sourceforge.net', 'gitee.com',
  'npmjs.com', 'npmjs.org', 'pypi.org', 'pythonhosted.org', 'crates.io', 'rubygems.org', 'packagist.org', 'nuget.org', 'pkg.go.dev', 'go.dev', 'hex.pm', 'pub.dev', 'maven.org', 'mvnrepository.com', 'anaconda.org',
  'docker.com', 'docker.io', 'quay.io', 'ghcr.io',
  'chromewebstore.google.com', 'chrome.google.com', 'addons.mozilla.org', 'microsoftedge.microsoft.com', 'marketplace.visualstudio.com', 'open-vsx.org', 'apps.apple.com', 'play.google.com', 'f-droid.org', 'snapcraft.io', 'flathub.org', 'apps.microsoft.com', 'huggingface.co',
  'twitter.com', 'x.com', 'linkedin.com', 'youtube.com', 'youtu.be', 'facebook.com', 'instagram.com', 'reddit.com', 'discord.gg', 'discord.com', 't.me', 'telegram.me', 'medium.com', 'dev.to', 'mastodon.social', 'bsky.app', 'tiktok.com', 'substack.com', 'patreon.com', 'ko-fi.com', 'buymeacoffee.com', 'opencollective.com',
  'shields.io', 'badgen.net', 'codecov.io', 'coveralls.io', 'travis-ci.org', 'travis-ci.com', 'circleci.com', 'readthedocs.io', 'readthedocs.org', 'gitbook.io', 'notion.site', 'wikipedia.org', 'wikimedia.org', 'archive.org',
  'google.com', 'microsoft.com', 'apple.com', 'mozilla.org', 'cloudflare.com', 'amazon.com', 'aws.amazon.com', 'azure.com', 'openai.com', 'anthropic.com',
  'doi.org', 'orcid.org', 'arxiv.org', 'zenodo.org', 'linktr.ee', 'bio.link', 'beacons.ai', 'about.me', 'skills.sh', 'owasp.org',
  'creativecommons.org', 'opensource.org', 'gnu.org', 'apache.org', 'mit-license.org', 'choosealicense.com', 'semver.org', 'keepachangelog.com', 'example.com', 'localhost',
];
/** Shared hosting where each project has its own subdomain: the full host is the site. */
const PER_SUBDOMAIN = ['vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'herokuapp.com', 'web.app', 'firebaseapp.com', 'onrender.com', 'fly.dev', 'surge.sh', 'glitch.me', 'azurewebsites.net', 'blogspot.com', 'wordpress.com', 'wixsite.com', 'carrd.co', 'dpdns.org', 'duckdns.org', 'ddns.net', 'no-ip.org', 'is-a.dev', 'js.org', 'eu.org', 'ngrok.io', 'ngrok-free.app', 'trycloudflare.com', 'framer.website', 'replit.app', 'streamlit.app', 'railway.app'];
const TWO_LEVEL_TLDS = /\.(co|com|org|net|gov|edu|ac)\.[a-z]{2}$/;

const endsWithHost = (host: string, base: string) => host === base || host.endsWith(`.${base}`);

/** The "site" a URL leads to (registrable domain, or the full host on shared hosting), or null when it never counts. */
export function siteKey(url: string | null | undefined): string | null {
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  } catch {
    return null;
  }
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':')) return null;
  if (IGNORED_HOSTS.some((b) => endsWithHost(host, b))) return null;
  if (PER_SUBDOMAIN.some((b) => endsWithHost(host, b))) return host;
  const labels = host.split('.');
  return labels.slice(TWO_LEVEL_TLDS.test(host) ? -3 : -2).join('.');
}

/** Sites linked from a README (markdown or HTML), excluding the ignored ones. */
export function readmeSites(readme: string): Set<string> {
  const out = new Set<string>();
  for (const [url] of readme.matchAll(/https?:\/\/[^\s)"'<>\]]+/gi)) {
    const key = siteKey(url);
    if (key) out.add(key);
  }
  return out;
}

export interface NetworkRepo {
  id: number;
  fullName: string;
  owner: string;
  stars: number;
  forks: number;
  createdAt: string;
  /** Sites the repository points to (homepage and, when read, README links). */
  sites: Set<string>;
}

/** Repositories grouped by shared site, only for sites used by MIN_NETWORK_SIZE or more distinct accounts. */
export function sharedSites(repos: readonly NetworkRepo[]): Map<string, NetworkRepo[]> {
  const bySite = new Map<string, NetworkRepo[]>();
  for (const r of repos) for (const s of r.sites) bySite.set(s, [...(bySite.get(s) ?? []), r]);
  for (const [site, list] of bySite) {
    if (new Set(list.map((r) => r.owner.toLowerCase())).size < MIN_NETWORK_SIZE) bySite.delete(site);
  }
  return bySite;
}

export interface NetworkFinding {
  site: string;
  repos: NetworkRepo[];
  /** First and last account creation time of the group. */
  accountsFrom: string;
  accountsTo: string;
}

/**
 * For each shared site, the largest set of its accounts created within the window. A site becomes a
 * network when that set has MIN_NETWORK_SIZE or more accounts; all their repos pointing to the site
 * are hidden. Accounts whose creation time is unknown never count.
 */
export function findNetworks(
  shared: Map<string, NetworkRepo[]>,
  accountCreated: (login: string) => string | null,
  windowMinutes: number = ACCOUNT_WINDOW_MINUTES,
): NetworkFinding[] {
  const findings: NetworkFinding[] = [];
  const windowMs = windowMinutes * 60_000;
  for (const [site, list] of shared) {
    const accounts = [...new Set(list.map((r) => r.owner.toLowerCase()))]
      .map((login) => ({ login, t: Date.parse(accountCreated(login) ?? '') }))
      .filter((a) => Number.isFinite(a.t))
      .sort((a, b) => a.t - b.t);
    let best: typeof accounts = [];
    for (let i = 0, j = 0; j < accounts.length; j++) {
      while (accounts[j]!.t - accounts[i]!.t > windowMs) i++;
      if (j - i + 1 > best.length) best = accounts.slice(i, j + 1);
    }
    if (best.length < MIN_NETWORK_SIZE) continue;
    const members = new Set(best.map((a) => a.login));
    findings.push({
      site,
      repos: list.filter((r) => members.has(r.owner.toLowerCase())),
      accountsFrom: new Date(best[0]!.t).toISOString(),
      accountsTo: new Date(best.at(-1)!.t).toISOString(),
    });
  }
  return findings;
}

/** A network detected in an earlier sync, kept in the private cache (.cache/networks.json). */
export interface RememberedNetwork {
  site: string;
  /** Lowercase logins of its accounts. */
  accounts: string[];
  /** GitHub user ids of those accounts (used only to pick README files to read). */
  ownerIds: number[];
  /** First and last account creation time. */
  from: string;
  to: string;
  firstDetected: string;
  lastMatched: string;
}

/** Adds this sync's findings to the remembered networks (merged by site). */
export function rememberNetworks(
  previous: readonly RememberedNetwork[],
  findings: readonly NetworkFinding[],
  ownerIdOf: (login: string) => number | null,
  now: string,
): RememberedNetwork[] {
  const bySite = new Map(previous.map((n) => [n.site, { ...n, accounts: [...n.accounts], ownerIds: [...n.ownerIds] }]));
  for (const f of findings) {
    const logins = [...new Set(f.repos.map((r) => r.owner.toLowerCase()))];
    const ids = logins.map(ownerIdOf).filter((x): x is number => typeof x === 'number');
    const prev = bySite.get(f.site);
    bySite.set(f.site, {
      site: f.site,
      accounts: [...new Set([...(prev?.accounts ?? []), ...logins])].sort(),
      ownerIds: [...new Set([...(prev?.ownerIds ?? []), ...ids])].sort((a, b) => a - b),
      from: prev && prev.from < f.accountsFrom ? prev.from : f.accountsFrom,
      to: prev && prev.to > f.accountsTo ? prev.to : f.accountsTo,
      firstDetected: prev?.firstDetected ?? now,
      lastMatched: now,
    });
  }
  return [...bySite.values()];
}

/**
 * Whether a repository belongs to a remembered network: it points to the network's site AND its
 * account is one of the network's accounts or was created within the same window (so the group
 * would still span at most `windowMinutes`). The site alone never matches.
 */
export function matchRemembered(
  repo: Pick<NetworkRepo, 'owner' | 'sites'>,
  networks: readonly RememberedNetwork[],
  accountCreated: (login: string) => string | null,
  windowMinutes: number = ACCOUNT_WINDOW_MINUTES,
): RememberedNetwork | null {
  const login = repo.owner.toLowerCase();
  for (const n of networks) {
    if (!repo.sites.has(n.site)) continue;
    if (n.accounts.includes(login)) return n;
    const t = Date.parse(accountCreated(login) ?? '');
    if (!Number.isFinite(t)) continue;
    const w = windowMinutes * 60_000;
    if (t >= Date.parse(n.to) - w && t <= Date.parse(n.from) + w) return n;
  }
  return null;
}
