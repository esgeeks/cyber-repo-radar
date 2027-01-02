import { describe, expect, it } from 'vitest';
import fixtures from '../test/hidden-page-fixtures.json';
import { assessHiddenPage, downloadLinksToOwnPage, hasNoToolCode, isMostlyEncoded, pageStats } from './hidden-page';

/** Rebuilds a page of the original length from the trimmed copy (the middle sample repeated). */
const rebuild = (p: { head: string; tail: string; midLength: number; midSample: string }) =>
  p.head + p.midSample.repeat(Math.ceil(p.midLength / p.midSample.length)).slice(0, p.midLength) + p.tail;

describe('R13: the three real repositories with a download page of encoded code (also blocked by M1)', () => {
  for (const r of fixtures.hidden) {
    it(r.fullName, () => {
      const page = rebuild(r.page);
      expect(isMostlyEncoded(pageStats(page))).toBe(true);
      const v = assessHiddenPage({ owner: r.owner, language: r.language, readme: r.readmeDownloadLines, page });
      expect(v.hide).toBe(true);
      expect(v.signals).toHaveLength(3);
    });
  }
  it('also with the file list: only README, images, .github and index.html', () => {
    const r = fixtures.hidden[0]!;
    expect(assessHiddenPage({ owner: r.owner, language: r.language, readme: r.readmeDownloadLines, page: rebuild(r.page), files: ['README.md', 'button.svg', 'banner.png', '.github/workflows/pages.yml', 'index.html'] }).hide).toBe(true);
  });
});

describe('R13: no signal is enough on its own; unreadable inputs hide nothing', () => {
  const r = fixtures.hidden[1]!;
  const page = rebuild(r.page);
  it('a repository with code of the tool', () => {
    expect(assessHiddenPage({ owner: r.owner, language: 'Python', readme: r.readmeDownloadLines, page }).reason).toBe('has-code');
    expect(assessHiddenPage({ owner: r.owner, language: 'HTML', readme: r.readmeDownloadLines, page, files: ['index.html', 'tool/main.py'] }).reason).toBe('has-code');
  });
  it('a download link to someone else\'s page or a non-download link', () => {
    expect(downloadLinksToOwnPage('[Download](https://other.github.io/x/)', 'me')).toEqual([]);
    expect(downloadLinksToOwnPage('[Live demo](https://me.github.io/x/)', 'me')).toEqual([]);
    expect(downloadLinksToOwnPage('[![Download](https://raw.githubusercontent.com/me/x/main/b.svg)](https://ME.github.io/x/)', 'me')).toHaveLength(1);
    expect(downloadLinksToOwnPage('<a href="https://me.github.io/x/"><img alt="Download now" src="b.svg"></a>', 'me')).toHaveLength(1);
  });
  it('a normal page', () => {
    expect(assessHiddenPage({ owner: r.owner, language: 'HTML', readme: r.readmeDownloadLines, page: '<html><body><h1>My tool</h1><p>Docs and screenshots.</p></body></html>' }).reason).toBe('normal-page');
  });
  it('unreadable README, page or file list', () => {
    expect(assessHiddenPage({ owner: r.owner, language: 'HTML', readme: null }).hide).toBe(false);
    expect(assessHiddenPage({ owner: r.owner, language: 'HTML', readme: r.readmeDownloadLines, page: null }).reason).toBe('page-unreadable');
    expect(assessHiddenPage({ owner: r.owner, language: 'HTML', readme: r.readmeDownloadLines, page, files: null }).reason).toBe('files-unreadable');
  });
  it('asks for the page when only the page is missing', () => {
    expect(assessHiddenPage({ owner: r.owner, language: 'HTML', readme: r.readmeDownloadLines })).toMatchObject({ hide: false, reason: 'needs-page' });
  });
});

describe('R13: legitimate projects with a normal github.io page stay visible', () => {
  for (const r of fixtures.legitimate) {
    it(r.fullName, () => {
      expect(assessHiddenPage({ owner: r.owner, language: r.language, readme: r.readmeLinkLines, page: '<html><body><h1>Docs</h1></body></html>' }).hide).toBe(false);
      expect(hasNoToolCode(r.language)).toBe(false);
    });
  }
});
