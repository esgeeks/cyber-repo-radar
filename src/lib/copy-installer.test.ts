import { describe, expect, it } from 'vitest';
import fixtures from '../test/copy-installer-fixtures.json';
import {
  accountCreatedShortlyBefore,
  assessCopyInstaller,
  copiedDescriptionOf,
  declaresFork,
  ownNameInstallTopics,
  readmePointsToOwnInstaller,
  startsWithInstallOrDownload,
} from './copy-installer';

const { copies, originals, legitimate } = fixtures;
const everyone = [...copies, ...originals, ...legitimate];

describe('R12: the five real copies (also blocked by M1) are hidden by the rule on its own', () => {
  for (const c of copies) {
    it(c.fullName, () => {
      const v = assessCopyInstaller({ repo: c, accountCreatedAt: c.accountCreatedAt, others: everyone, readme: c.readmeInstall });
      expect(v.hide).toBe(true);
      expect(v.signals.length).toBeGreaterThanOrEqual(3);
    });
  }
  it('gguf-radar is caught by way 2 (no download topics); the others by way 1', () => {
    const ways = Object.fromEntries(copies.map((c) => [c.fullName, assessCopyInstaller({ repo: c, accountCreatedAt: c.accountCreatedAt, others: everyone, readme: c.readmeInstall }).way]));
    expect(ways['gguf-radar/gguf-radar']).toBe(2);
    expect(ways['cvedeck/cvedeck']).toBe(1);
  });
  it('finds each original as the copied description', () => {
    expect(copies.map((c) => copiedDescriptionOf(c, everyone)?.fullName)).toEqual(originals.map((o) => o.fullName));
  });
  it('reads the README pointing to an installer in its own releases', () => {
    for (const c of copies) if (c.readmeInstall) expect(readmePointsToOwnInstaller(c.readmeInstall, c.fullName)).toBe(true);
  });
  it('does not depend on the names: the same data under other names still matches', () => {
    const c = copies[2]!;
    const renamed = { ...c, id: 1, fullName: 'x-team/nightowl', name: 'nightowl', topics: c.topics.map((t) => t.replace('decepticon', 'nightowl')), description: c.description!.replace(/decepticon/gi, 'nightowl') };
    expect(assessCopyInstaller({ repo: renamed, accountCreatedAt: c.accountCreatedAt, others: everyone }).hide).toBe(true);
  });
});

describe('R12: no signal is enough on its own', () => {
  const c = copies[1]!;
  it('without the own-name topics, only way 2 can match (and it needs all three of its signals)', () => {
    const noTopics = { ...c, topics: ['pentesting', 'exploit'] };
    expect(assessCopyInstaller({ repo: noTopics, accountCreatedAt: c.accountCreatedAt, others: everyone }).way).toBe(2);
    expect(assessCopyInstaller({ repo: { ...noTopics, description: c.description!.replace(/^Install /, '') }, accountCreatedAt: c.accountCreatedAt, others: everyone }).hide).toBe(false);
    expect(assessCopyInstaller({ repo: noTopics, accountCreatedAt: c.accountCreatedAt, others: [] })).toMatchObject({ hide: false, reason: 'no-extra' });
    expect(assessCopyInstaller({ repo: noTopics, accountCreatedAt: '2020-01-01T00:00:00Z', others: everyone })).toMatchObject({ hide: false, reason: 'account-old' });
    expect(assessCopyInstaller({ repo: noTopics, accountCreatedAt: null, others: everyone })).toMatchObject({ hide: false, reason: 'account-unknown' });
  });
  it('way 2 does not hide when the original is not in our data', () => {
    const g = copies.find((x) => x.fullName === 'gguf-radar/gguf-radar')!;
    expect(assessCopyInstaller({ repo: g, accountCreatedAt: g.accountCreatedAt, others: copies }).hide).toBe(false);
  });
  it('needs a recent account, and hides nothing when the account date is unknown', () => {
    expect(assessCopyInstaller({ repo: c, accountCreatedAt: '2020-01-01T00:00:00Z', others: everyone, readme: c.readmeInstall })).toMatchObject({ hide: false, reason: 'account-old' });
    expect(assessCopyInstaller({ repo: c, accountCreatedAt: null, others: everyone, readme: c.readmeInstall })).toMatchObject({ hide: false, reason: 'account-unknown' });
  });
  it('needs one extra signal', () => {
    const plain = { ...c, description: 'A desktop library for CTF players', id: 99 };
    const v = assessCopyInstaller({ repo: plain, accountCreatedAt: c.accountCreatedAt, others: [] });
    expect(v).toMatchObject({ hide: false, reason: 'no-extra', needsReadme: true });
    expect(assessCopyInstaller({ repo: plain, accountCreatedAt: c.accountCreatedAt, others: [], readme: '# Build from source\n\ncargo build' }).hide).toBe(false);
  });
  it('one own-name topic is not enough', () => {
    expect(ownNameInstallTopics('cvedeck', ['cvedeck-installer', 'pentesting'])).toHaveLength(1);
  });
});

describe('R12: legitimate projects stay visible', () => {
  it('generic download topics that are not made from the repository name do not count', () => {
    for (const r of legitimate) expect(ownNameInstallTopics(r.name, r.topics)).toEqual([]);
  });
  it('legitimate projects stay visible even with a brand-new account and a README pointing to releases', () => {
    for (const r of legitimate) expect(assessCopyInstaller({ repo: r, accountCreatedAt: r.createdAt, others: everyone, readme: '[tool.zip](../../releases)' }).hide).toBe(false);
  });
  it('descriptions starting with "Download" that are not copies stay visible (ipverse, instaloader)', () => {
    const downloaders = legitimate.filter((r) => /^download/i.test(r.description ?? ''));
    expect(downloaders.map((r) => r.fullName).sort()).toEqual(['instaloader/instaloader', 'ipverse/as-ip-blocks', 'ipverse/as-metadata']);
    for (const r of downloaders) expect(copiedDescriptionOf(r, everyone)).toBeNull();
  });
  it('a fork or community version that says so is not hidden', () => {
    const lite = legitimate[2]!;
    expect(declaresFork(lite.description)).toBe(true);
    const asCopy = { ...lite, topics: ['download-claude-bughunter-lite', 'install-claude-bughunter-lite'] };
    expect(assessCopyInstaller({ repo: asCopy, accountCreatedAt: lite.createdAt, others: everyone, readme: '[x.7z](../../releases)' })).toMatchObject({ hide: false, reason: 'fork' });
  });
  it('an original is not a copy of its copy (the copy is newer and has fewer stars)', () => {
    for (const o of originals) expect(copiedDescriptionOf(o, everyone)).toBeNull();
  });
});

describe('R12 helpers', () => {
  it('account window', () => {
    expect(accountCreatedShortlyBefore('2026-12-09T22:51:18Z', '2026-12-09T22:52:25Z')).toBe(true);
    expect(accountCreatedShortlyBefore('2026-12-07T22:00:00Z', '2026-12-09T22:52:25Z')).toBe(false);
    expect(accountCreatedShortlyBefore('2026-12-10T00:00:00Z', '2026-12-09T22:52:25Z')).toBe(false);
  });
  it('description prefix', () => {
    expect(startsWithInstallOrDownload('Install cvedeck - every public vulnerability')).toBe(true);
    expect(startsWithInstallOrDownload('Installer generator for Windows apps')).toBe(false);
    expect(startsWithInstallOrDownload('How to install cvedeck')).toBe(false);
  });
  it('README signal needs the repository\'s own releases', () => {
    expect(readmePointsToOwnInstaller('Get [tool.7z](https://example.com/tool.7z)', 'a/b')).toBe(false);
    expect(readmePointsToOwnInstaller('Download [tool.zip](https://github.com/a/b/releases/latest)', 'a/b')).toBe(true);
  });
});
