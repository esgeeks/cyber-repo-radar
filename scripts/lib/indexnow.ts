/**
 * IndexNow helpers (pure, tested). See scripts/indexnow.ts for the submission step.
 * Only page URLs from the generated sitemap are sent: never URLs with "#", repository detail
 * views or JSON files.
 */

/** Submit only for a deployment triggered by a push to main (not scheduled syncs or manual runs). */
export function shouldSubmit(eventName: string | undefined, ref: string | undefined): boolean {
  return eventName === 'push' && ref === 'refs/heads/main';
}

/** Page URLs of the sitemap that belong to the site (same origin), de-duplicated, in sitemap order. */
export function urlsFromSitemap(xml: string, siteUrl: string): string[] {
  const origin = new URL(siteUrl).origin;
  const out: string[] = [];
  for (const [, raw] of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const loc = raw!.replace(/&amp;/g, '&');
    let u: URL;
    try {
      u = new URL(loc);
    } catch {
      continue;
    }
    if (u.origin !== origin) continue;
    if (loc.includes('#') || u.search) continue;
    if (/\.json$/i.test(u.pathname) || /\/repo\//.test(u.pathname)) continue;
    if (!out.includes(u.href)) out.push(u.href);
  }
  return out;
}

/** The IndexNow key: a 32-hex file name whose content is the same key (public/<key>.txt). */
export function findKey(files: { name: string; content: string }[]): string | null {
  for (const f of files) {
    const m = /^([a-f0-9]{32})\.txt$/.exec(f.name);
    if (m && f.content.trim() === m[1]) return m[1]!;
  }
  return null;
}

export function indexNowBody(siteUrl: string, key: string, urlList: string[]) {
  const site = new URL(siteUrl);
  return { host: site.host, key, keyLocation: `${site.origin}/${key}.txt`, urlList };
}
