/**
 * R13 — download through a page of hidden code. A repository is hidden only when ALL of these hold:
 *
 *   1. A download button or link of its README (link text, image alt or image file name such as
 *      "Download", "Get", "Install") leads to a github.io page of the same author.
 *   2. That page is almost entirely encoded or obfuscated code, with very little readable text.
 *   3. The repository has no code of the tool it announces (no language detected, or only HTML/CSS, and,
 *      when the file list is known, no source files).
 *
 * A normal github.io page is never a reason to hide anything. Any input that could not be read (README,
 * page, file list) hides nothing. Pure functions: no network, reusable by the pipeline and other tools.
 * Nothing here claims a repository is malicious.
 */

/** Page thresholds: at least this size, this share of encoded characters and at most this readable text. */
export const PAGE_MIN_BYTES = 50_000;
export const PAGE_MIN_ENCODED_RATIO = 0.8;
export const PAGE_MAX_READABLE_CHARS = 2_000;
/** A run of encoded-looking characters at least this long counts as encoded code. */
const ENCODED_RUN = 200;

/** Languages GitHub reports for a repository with no tool code (a README, images and a page). */
export const NO_CODE_LANGUAGES: ReadonlySet<string | null> = new Set([null, 'HTML', 'CSS', 'SCSS']);

const DOWNLOAD_WORDS = /\b(download|downloads|get|install|installer|setup|descargar|descarga|baixar)\b|скачать|下载/i;

export interface PageLink {
  url: string;
  /** Link text, image alt text or image file name that made it a download link. */
  label: string;
}

function ownPagesHost(owner: string): string {
  return `${owner.toLowerCase()}.github.io`;
}

function sameAuthorPage(url: string, owner: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.hostname.toLowerCase() === ownPagesHost(owner) : false;
  } catch {
    return false;
  }
}

/**
 * Signal 1: download links of a README (Markdown or HTML) that lead to a github.io page of the same
 * author. Link text, the alt text of a linked image and the file name of that image count as the label.
 */
export function downloadLinksToOwnPage(readme: string, owner: string): PageLink[] {
  const out: PageLink[] = [];
  const push = (label: string, url: string) => {
    if (DOWNLOAD_WORDS.test(label) && sameAuthorPage(url.trim(), owner)) out.push({ url: url.trim(), label: label.trim().slice(0, 80) });
  };
  // [![alt](image)](url)
  for (const m of readme.matchAll(/\[\s*!\[([^\]]*)\]\(([^)\s]*)[^)]*\)\s*\]\(([^)\s]+)[^)]*\)/g)) push(`${m[1]} ${m[2]}`, m[3]!);
  // [text](url)  (not images)
  for (const m of readme.matchAll(/(?<!!)\[([^\]\[]{1,120})\]\(([^)\s]+)[^)]*\)/g)) push(m[1]!, m[2]!);
  // <a href="url">text or <img alt="..." src="..."></a>
  for (const m of readme.matchAll(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,400}?)<\/a>/gi)) {
    const inner = m[2]!;
    const alt = /alt=["']([^"']*)["']/i.exec(inner)?.[1] ?? '';
    const src = /src=["']([^"']*)["']/i.exec(inner)?.[1] ?? '';
    push(`${inner.replace(/<[^>]+>/g, ' ')} ${alt} ${src}`, m[1]!);
  }
  const seen = new Set<string>();
  return out.filter((l) => (seen.has(l.url) ? false : (seen.add(l.url), true)));
}

export interface PageStats {
  bytes: number;
  encodedRatio: number;
  readableChars: number;
}

/** Signal 2 inputs: size, share of long encoded-looking runs and readable text left once they are removed. */
export function pageStats(html: string): PageStats {
  const runs = html.match(new RegExp(String.raw`(?:\\u[0-9a-fA-F]{4}|%5[Cc]u[0-9a-fA-F]{4}|%[0-9A-Fa-f]{2}|\\x[0-9a-fA-F]{2}|[A-Za-z0-9+/=_-]){${ENCODED_RUN},}`, 'g')) ?? [];
  const encoded = runs.reduce((n, r) => n + r.length, 0);
  const visible = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(new RegExp(String.raw`(?:\\u[0-9a-fA-F]{4}|%5[Cc]u[0-9a-fA-F]{4}|%[0-9A-Fa-f]{2}|\\x[0-9a-fA-F]{2}|[A-Za-z0-9+/=_-]){${ENCODED_RUN},}`, 'g'), ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { bytes: html.length, encodedRatio: html.length ? encoded / html.length : 0, readableChars: visible.length };
}

export function isMostlyEncoded(s: PageStats): boolean {
  return s.bytes >= PAGE_MIN_BYTES && s.encodedRatio >= PAGE_MIN_ENCODED_RATIO && s.readableChars <= PAGE_MAX_READABLE_CHARS;
}

const SOURCE_FILE = /\.(py|go|rs|c|cc|cpp|h|hpp|java|kt|kts|swift|m|cs|fs|vb|rb|php|pl|lua|sh|bash|ps1|psm1|bat|cmd|ts|tsx|jsx|mjs|cjs|dart|scala|clj|ex|exs|erl|hs|zig|nim|v|sol|r|jl)$/i;
const SITE_PATH = /^(index\.html?|assets\/|static\/|css\/|js\/|img\/|images\/|fonts\/|\.github\/|docs\/)/i;

/**
 * Signal 3: no code of the tool. The language GitHub reports must be empty or HTML/CSS, and when the file
 * list is known it must contain no source files outside the site (index.html, assets, .github...).
 * Returns null when the file list was needed but could not be read.
 */
export function hasNoToolCode(language: string | null, files?: readonly string[] | null): boolean | null {
  if (!NO_CODE_LANGUAGES.has(language)) return false;
  if (files === undefined) return true;
  if (files === null) return null;
  return !files.some((f) => SOURCE_FILE.test(f) && !SITE_PATH.test(f));
}

export interface HiddenPageInput {
  owner: string;
  language: string | null;
  /** README text; null when it could not be read. */
  readme: string | null;
  /** HTML of the linked page; null when it could not be read; undefined when not fetched yet. */
  page?: string | null;
  /** Repository file paths; null when they could not be read; undefined when not checked. */
  files?: readonly string[] | null;
}

export interface HiddenPageVerdict {
  hide: boolean;
  signals: string[];
  /** The page to fetch next, when only the page is missing. */
  pageUrl?: string;
  reason?: 'has-code' | 'no-readme' | 'no-download-link' | 'needs-page' | 'page-unreadable' | 'normal-page' | 'files-unreadable';
}

export function assessHiddenPage({ owner, language, readme, page, files }: HiddenPageInput): HiddenPageVerdict {
  const signals: string[] = [];
  const noCode = hasNoToolCode(language, files);
  if (noCode === false) return { hide: false, signals, reason: 'has-code' };
  if (readme === null) return { hide: false, signals, reason: 'no-readme' };
  const links = downloadLinksToOwnPage(readme, owner);
  if (!links.length) return { hide: false, signals, reason: 'no-download-link' };
  signals.push(`botón de descarga del README hacia su página ${links[0]!.url}`);
  if (page === undefined) return { hide: false, signals, reason: 'needs-page', pageUrl: links[0]!.url };
  if (page === null) return { hide: false, signals, reason: 'page-unreadable' };
  const s = pageStats(page);
  if (!isMostlyEncoded(s)) return { hide: false, signals, reason: 'normal-page' };
  signals.push(`página de ${Math.round(s.bytes / 1024)} KB con ${Math.round(s.encodedRatio * 100)} % de código codificado y ${s.readableChars} caracteres legibles`);
  if (noCode === null) return { hide: false, signals, reason: 'files-unreadable' };
  signals.push(files ? 'sin archivos de código de la herramienta (solo README, imágenes y la página)' : `sin código de la herramienta (lenguaje: ${language ?? 'ninguno'})`);
  return { hide: true, signals };
}
