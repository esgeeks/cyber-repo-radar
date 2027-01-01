import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fixtures from '../test/risk-fixtures.json';
import { downloadSiteFromHomepage, downloadSiteFromReadme, hasDownloadTemplate } from './download-template';

const nemo = fixtures.repos.find((r) => r.fullName === 'CrimsonCheetah/nemo-guardrails-2026-llm-guardrails-security')!;
/** README text of that repository (read as text from raw.githubusercontent.com, never executed). */
const nemoReadme = readFileSync(new URL('../test/nemo-readme.md', import.meta.url), 'utf8');

/** Mirrors the pipeline (scripts/fetch-repos.ts): phrases first, then homepage, then README. */
function verdict(name: string, description: string | null, homepage: string | null, readme: string | null): string | null {
  if (!hasDownloadTemplate(name, description)) return null;
  return downloadSiteFromHomepage(homepage) ?? (readme ? downloadSiteFromReadme(readme) : null);
}

describe('R11: download-page templates', () => {
  it('hides the real NeMo Guardrails page (ignoring the account block): phrases + homepage on software-expert.cv', () => {
    const name = nemo.fullName.split('/')[1]!;
    expect(hasDownloadTemplate(name, nemo.description)).toBe(true);
    expect(verdict(name, nemo.description, 'https://software-expert.cv/download_nemo-guardrails-2026', null)).toBe('software-expert.cv');
  });

  it('also finds the external download in its README when the homepage does not settle it', () => {
    expect(downloadSiteFromReadme(nemoReadme)).toBe('software-expert.cv');
    expect(verdict('nemo', nemo.description, 'https://crimsoncheetah.github.io/x/', nemoReadme)).toBe('software-expert.cv');
  });

  it('keeps an own project that uses the phrases but publishes downloads on GitHub Releases', () => {
    const description = 'NetScope 3.2 for Windows — free download, full version, offline installer (x64).';
    const readme = '## Download\n\nGet the installer from [Releases](https://github.com/me/netscope/releases/latest).\n![build](https://img.shields.io/badge/build-passing-green)';
    expect(verdict('netscope', description, 'https://github.com/me/netscope/releases', readme)).toBeNull();
    expect(verdict('netscope', description, 'https://me.github.io/netscope/', readme)).toBeNull();
  });

  it('the phrases alone hide nothing (no homepage, no README link outside GitHub)', () => {
    expect(verdict('tool', 'free download, full version, offline installer', null, null)).toBeNull();
  });

  it('needs the three phrases together', () => {
    expect(hasDownloadTemplate('tool', 'free download and full version')).toBe(false);
    expect(verdict('tool', 'Free download — full version', 'https://software-expert.cv/x', null)).toBeNull();
    expect(hasDownloadTemplate('keepassxc-free-download-2026', 'full version, offline installer')).toBe(true);
  });
});
