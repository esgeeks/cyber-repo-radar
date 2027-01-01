/**
 * R11 — download-page templates. A repository is hidden when BOTH hold:
 *  1. its name or description contains, together, "free download", "full version" and "offline installer";
 *  2. its homepage or README sends visitors to download from a site outside GitHub.
 * The phrases alone hide nothing: a project that publishes its downloads on GitHub Releases stays visible.
 * The README is read only when (1) holds and the homepage does not settle (2).
 */
import { siteKey } from './network';

const PHRASES = [/\bfree download\b/, /\bfull version\b/, /\boffline installer\b/];

export function hasDownloadTemplate(name: string, description: string | null): boolean {
  const text = `${name} ${description ?? ''}`.toLowerCase().replace(/[-_]+/g, ' ');
  return PHRASES.every((p) => p.test(text));
}

/** External download site given by the homepage (outside GitHub and the shared platforms), or null. */
export function downloadSiteFromHomepage(homepage: string | null | undefined): string | null {
  return siteKey(homepage);
}

/** External site the README sends to for downloading (binary links, or links near "download"/"installer"), or null. */
export function downloadSiteFromReadme(readme: string): string | null {
  for (const m of readme.matchAll(/https?:\/\/[^\s)"'<>\]]+/gi)) {
    const url = m[0];
    const site = siteKey(url);
    if (!site) continue;
    const around = readme.slice(Math.max(0, m.index! - 120), m.index! + url.length + 40).toLowerCase();
    if (/\.(exe|msi|zip|rar|7z|dmg|pkg|apk)(\?|#|$)/i.test(url) || /download|installer|setup|descarga|下载/.test(`${url.toLowerCase()} ${around}`)) return site;
  }
  return null;
}
