/**
 * R12 — copies with their own installer. Two ways, each requiring several signals at once.
 *
 * Way 1 (download topics): ALL the required signals and at least one extra signal.
 * Required
 *   1. At least two download/install topics made from the repository's own name: download-X, install-X,
 *      X-downloader, X-installer (X = the repository name, normalized).
 *   2. The owner account was created shortly before the repository (0 to ACCOUNT_WINDOW_HOURS). An
 *      account date that cannot be checked never hides anything.
 * Extra (at least one)
 *   a. The description starts with "Install" or "Download".
 *   b. The description almost matches that of an older or more starred repository.
 *   c. The README points to an installer or an archive in the repository's own releases.
 *
 * Way 2 (no topics needed): ALL of these at once
 *   - the owner account was created shortly before the repository (0 to ACCOUNT_WINDOW_HOURS);
 *   - the description starts with "Install" or "Download";
 *   - the description almost matches that of an older or more starred repository IN OUR DATA (when the
 *     original is not in our data, this way hides nothing).
 *
 * A repository that presents itself as a fork or a community/unofficial version is never hidden by this
 * rule. No signal is enough on its own. Nothing here claims a repository is malicious.
 */

/** Accounts created this long (or less) before the repository count as "created just for it". */
export const ACCOUNT_WINDOW_HOURS = 24;
/** Description similarity (word sets) that counts as a copy. */
export const COPY_SIMILARITY = 0.8;
const MIN_COPY_WORDS = 6;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const TOPIC_FORMS: readonly ((x: string) => string)[] = [(x) => `download-${x}`, (x) => `install-${x}`, (x) => `${x}-downloader`, (x) => `${x}-installer`];

/** Download/install topics made from the repository's own name (download-X, install-X, X-downloader, X-installer). */
export function ownNameInstallTopics(name: string, topics: readonly string[]): string[] {
  const x = slug(name);
  if (x.length < 3) return [];
  const forms = new Set(TOPIC_FORMS.map((f) => f(x)));
  return topics.filter((t) => forms.has(t.toLowerCase()));
}

/** Signal 2: hours between the account and the repository, when both dates are known. */
export function accountCreatedShortlyBefore(accountCreatedAt: string | null | undefined, repoCreatedAt: string): boolean | null {
  if (!accountCreatedAt) return null;
  const gap = new Date(repoCreatedAt).getTime() - new Date(accountCreatedAt).getTime();
  if (!Number.isFinite(gap)) return null;
  return gap >= 0 && gap <= ACCOUNT_WINDOW_HOURS * 3600_000;
}

/** Signal a. */
export function startsWithInstallOrDownload(description: string | null): boolean {
  return /^\s*(install|download)\b/i.test(description ?? '');
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1));

/** Description without a leading "Install X -" / "Download X installer -" so it can be compared with the original. */
function stripInstallPrefix(description: string, name: string): string {
  let d = description.replace(/^\s*(install|download)\b/i, '');
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-_\s]+/g, '[-_\\s]+');
  d = d.replace(new RegExp(`^\\s*${escaped}\\b`, 'i'), '');
  d = d.replace(/^\s*(lightweight|portable|official|latest|free|full)?\s*(installer|setup|download)?\s*[-–—:|]*\s*/i, '');
  return d;
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  // Share of the shorter description found in the longer one: a copy may add or drop a few words.
  return common / Math.min(a.size, b.size);
}

export interface RepoLike {
  id: number;
  fullName: string;
  name: string;
  description: string | null;
  stars: number;
  createdAt: string;
}

/** Signal b: an older or more starred repository (another one) with almost the same description. */
export function copiedDescriptionOf(repo: RepoLike, others: readonly RepoLike[]): RepoLike | null {
  if (!repo.description) return null;
  const mine = words(stripInstallPrefix(repo.description, repo.name));
  if (mine.size < MIN_COPY_WORDS) return null;
  let best: RepoLike | null = null;
  let bestScore = 0;
  for (const o of others) {
    if (o.id === repo.id || !o.description) continue;
    if (!(o.createdAt < repo.createdAt || o.stars > repo.stars)) continue;
    const theirs = words(o.description);
    if (theirs.size < MIN_COPY_WORDS) continue;
    const s = similarity(mine, theirs);
    if (s >= COPY_SIMILARITY && s > bestScore) {
      best = o;
      bestScore = s;
    }
  }
  return best;
}

const ARCHIVE = String.raw`[\w.\-]+\.(?:7z|zip|rar|exe|msi|dmg|pkg|run|appimage|tar\.gz|tgz)`;

/** Signal c: the README points to an installer or archive in the repository's own releases. */
export function readmePointsToOwnInstaller(readme: string, fullName: string): boolean {
  const own = fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const releases = String.raw`(?:\.\./\.\./releases|/releases\b|github\.com/${own}/releases)`;
  const linkToArchive = new RegExp(String.raw`\[${ARCHIVE}\]\(\s*[^)]*${releases}`, 'i');
  const archiveNearReleases = new RegExp(String.raw`${releases}[\s\S]{0,400}?${ARCHIVE}|${ARCHIVE}[\s\S]{0,400}?${releases}`, 'i');
  const runInstaller = /run (the )?installer/i.test(readme) && new RegExp(releases, 'i').test(readme);
  return linkToArchive.test(readme) || archiveNearReleases.test(readme) || runInstaller;
}

/** A repository that says it is a fork or a community/unofficial version is not a copy for this rule. */
export function declaresFork(description: string | null): boolean {
  return /\b(fork|forked|community (fork|edition|build|version|port)|unofficial (port|build|fork|version)|derived from|based on)\b/i.test(description ?? '');
}

export interface CopyInstallerInput {
  repo: RepoLike & { topics: readonly string[] };
  /** Owner account creation date, or null when it could not be checked. */
  accountCreatedAt: string | null | undefined;
  /** Other repositories to compare the description with. */
  others: readonly RepoLike[];
  /** README text, or undefined when it was not read (only needed when signals a and b fail). */
  readme?: string | null;
}

export interface CopyInstallerVerdict {
  hide: boolean;
  /** Signals found, in words for the private log. */
  signals: string[];
  /** Why the repository is not hidden (when hide is false). */
  reason?: 'topics' | 'fork' | 'account-unknown' | 'account-old' | 'no-extra';
  /** Which way matched (when hide is true). */
  way?: 1 | 2;
  /** True when the extra signals are missing and the README was not read yet. */
  needsReadme?: boolean;
}

/**
 * True when a repository may match way 2 from local data alone (description starting with Install or
 * Download and copied from another repository in our data), so the owner account is worth looking up.
 */
export function mayMatchWithoutTopics(repo: RepoLike, others: readonly RepoLike[]): boolean {
  return startsWithInstallOrDownload(repo.description) && !declaresFork(repo.description) && copiedDescriptionOf(repo, others) !== null;
}

/** Way 2: recent account + description starting with Install/Download + description copied from our data. */
function assessWithoutTopics({ repo, accountCreatedAt, others }: CopyInstallerInput): CopyInstallerVerdict {
  const signals: string[] = [];
  if (!startsWithInstallOrDownload(repo.description)) return { hide: false, signals, reason: 'topics' };
  signals.push('descripción que empieza con Install/Download');
  const original = copiedDescriptionOf(repo, others);
  if (!original) return { hide: false, signals, reason: 'no-extra' };
  signals.push(`descripción casi igual a la de ${original.fullName}`);
  if (declaresFork(repo.description)) return { hide: false, signals, reason: 'fork' };
  const recent = accountCreatedShortlyBefore(accountCreatedAt, repo.createdAt);
  if (recent === null) return { hide: false, signals, reason: 'account-unknown' };
  if (!recent) return { hide: false, signals, reason: 'account-old' };
  const minutes = Math.round((new Date(repo.createdAt).getTime() - new Date(accountCreatedAt!).getTime()) / 60000);
  signals.unshift(`cuenta creada ${minutes} min antes que el repositorio`);
  return { hide: true, signals, way: 2 };
}

export function assessCopyInstaller(input: CopyInstallerInput): CopyInstallerVerdict {
  const { repo, accountCreatedAt, others, readme } = input;
  const topics = ownNameInstallTopics(repo.name, repo.topics);
  const signals: string[] = [];
  if (topics.length < 2) return assessWithoutTopics(input);
  signals.push(`topics de descarga con su propio nombre: ${topics.join(', ')}`);
  if (declaresFork(repo.description)) return { hide: false, signals, reason: 'fork' };
  const recent = accountCreatedShortlyBefore(accountCreatedAt, repo.createdAt);
  if (recent === null) return { hide: false, signals, reason: 'account-unknown' };
  if (!recent) return { hide: false, signals, reason: 'account-old' };
  const minutes = Math.round((new Date(repo.createdAt).getTime() - new Date(accountCreatedAt!).getTime()) / 60000);
  signals.push(`cuenta creada ${minutes} min antes que el repositorio`);
  if (startsWithInstallOrDownload(repo.description)) signals.push('descripción que empieza con Install/Download');
  const original = copiedDescriptionOf(repo, others);
  if (original) signals.push(`descripción casi igual a la de ${original.fullName}`);
  if (readme && readmePointsToOwnInstaller(readme, repo.fullName)) signals.push('README que dirige a un instalador o archivo en sus propios releases');
  const extras = signals.length - 2;
  if (extras >= 1) return { hide: true, signals, way: 1 };
  return { hide: false, signals, reason: 'no-extra', needsReadme: readme === undefined };
}
