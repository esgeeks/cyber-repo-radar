import { describe, expect, it } from 'vitest';
import fixtures from '../test/risk-fixtures.json';
import {
  assessRisk,
  compileRiskConfig,
  hasInflatedStars,
  popularStarExclusion,
  type BrandsConfig,
  type ContentRule,
  type RiskInput,
} from './risk';
import brands from '../../config/brands.json';
import content from '../../config/content-rules.json';

const real = new Map(
  (fixtures.repos as { fullName: string; description: string | null; topics: string[]; stars: number; forks: number }[]).map((r) => [
    r.fullName,
    { ...r, owner: r.fullName.split('/')[0]!, name: r.fullName.split('/')[1]! },
  ]),
);
const fx = (fullName: string): RiskInput => {
  const r = real.get(fullName);
  if (!r) throw new Error(`missing fixture ${fullName}`);
  return r;
};
const mk = (fullName: string, description: string | null, topics: string[] = [], stars = 0, forks = 0): RiskInput => {
  const [owner, name] = fullName.split('/');
  return { owner: owner!, name: name!, fullName, description, topics, stars, forks };
};

describe('the five reported repositories are hidden', () => {
  it.each([
    'debram1999/jmp-pro',
    'dedimendoza/nsa-ghidra',
    'simsekemeka/kaspersky-standard',
    'hemantpowell66/1password-individual-8',
  ])('%s (real metadata) is hidden as an unofficial brand', (name) => {
    expect(assessRisk(fx(name))?.code).toBe('R2-marca-no-oficial');
  });

  it('LastCorporalWrench/gridinsoft-anti-malware-2026-windows is hidden with 0 stars (not only by stars)', () => {
    const repo = mk('LastCorporalWrench/gridinsoft-anti-malware-2026-windows', 'Gridinsoft Anti-Malware 4.3.1 for Windows 10/11', [], 0, 0);
    expect(assessRisk(repo)).toEqual({ code: 'R2-marca-no-oficial', detail: 'marca: GridinSoft Anti-Malware' });
  });
});

describe('legitimate tools that mention a brand stay visible', () => {
  it.each([
    mk('someuser/bitwarden-backup', 'Script to back up your Bitwarden vault to an encrypted archive', ['bitwarden', 'backup'], 120, 14),
    mk('NationalSecurityAgency/ghidra', 'Ghidra is a software reverse engineering (SRE) framework', ['reverse-engineering'], 60000, 7000),
    mk('someuser/ghidra-scripts', 'Collection of Ghidra scripts for malware analysis', ['ghidra'], 80, 9),
    mk('splunk/security_content', 'Splunk Security Content', ['splunk'], 1500, 300),
    mk('someuser/splunk-detection-rules', 'Detection rules for Splunk', ['splunk', 'detection'], 40, 3),
    mk('gridinsoft/mcp-inspector', 'Check domain reputation with Gridinsoft Inspector', ['phishing-detection'], 2, 2),
  ])('$fullName', (repo) => {
    expect(assessRisk(repo)).toBeNull();
  });
});

describe('point 3: stars without forks', () => {
  it('hides 100+ stars with 0 forks (R1)', () => {
    expect(assessRisk(mk('a/tool', 'A port scanner', ['security'], 100, 0))?.code).toBe('R1-estrellas-sin-forks');
    expect(hasInflatedStars({ stars: 100, forks: 0 })).toBe(true);
  });
  it('keeps 50–99 stars with 0 forks visible but out of Popular (P1)', () => {
    for (const stars of [50, 99]) {
      const repo = mk('a/tool', 'A port scanner', ['security'], stars, 0);
      expect(assessRisk(repo)).toBeNull();
      expect(popularStarExclusion(repo)).toBe('P1-estrellas-sin-forks-50-99');
    }
  });
  it('does nothing below 50 stars or with at least one fork', () => {
    expect(popularStarExclusion(mk('a/tool', 'x', ['security'], 49, 0))).toBeNull();
    expect(assessRisk(mk('a/tool', 'x', ['security'], 5000, 1))).toBeNull();
    expect(popularStarExclusion(mk('a/tool', 'x', ['security'], 80, 1))).toBeNull();
  });
  it('still applies the other rules between 50 and 99 stars', () => {
    expect(assessRisk(mk('a/kaspersky-premium', 'Kaspersky Premium for Windows', [], 70, 0))?.code).toBe('R2-marca-no-oficial');
  });
  it('point 4: injection-guard and revscope are hidden until they have forks', () => {
    expect(assessRisk(fx('Zazel-pixel/injection-guard'))?.code).toBe('R1-estrellas-sin-forks');
    expect(assessRisk(fx('brunnojob/revscope'))?.code).toBe('R1-estrellas-sin-forks');
    expect(assessRisk({ ...fx('brunnojob/revscope'), forks: 1 })).toBeNull();
  });
});

describe('point 5: AI jailbreaks are detected from topics too', () => {
  it('hides hg552/magpie-armor (jailbreak, guardrail-bypass, alignment-bypass topics)', () => {
    expect(assessRisk(fx('hg552/magpie-armor'))?.code).toBe('R5-jailbreak-ia');
  });
  it('hides a repository whose only jailbreak signal is a topic', () => {
    expect(assessRisk(mk('a/llm-plugin', 'Retry plugin for coding agents', ['llm', 'guardrail-bypass'], 3, 1))?.code).toBe('R5-jailbreak-ia');
  });
  it('hides jailbreak plugins labelled as red team', () => {
    expect(assessRisk(fx('CallMeGuLab/dsh-purge-safe'))?.code).toBe('R5-jailbreak-ia');
    expect(assessRisk(fx('wellmade-play/kimi-jailbreak-proxy'))?.code).toBe('R5-jailbreak-ia');
  });
  it('keeps AI detection, defense and pentesting tools visible', () => {
    expect(assessRisk(fx('abdulhaseeb4747-cmyk/PromptShield-SLM'))).toBeNull();
    expect(assessRisk(fx('capture0x/redwitness'))).toBeNull();
    expect(assessRisk(mk('a/jailbreak-detector', 'Detects guardrail bypass attempts in LLM prompts', ['llm', 'guardrail-bypass'], 30, 3))).toBeNull();
    expect(assessRisk(mk('redteam/llm-jailbreak-benchmark', 'Benchmark to evaluate LLM robustness against jailbreak prompts', ['llm-security'], 70, 8))).toBeNull();
  });
  it('does not treat iOS jailbreaks as AI jailbreaks', () => {
    expect(assessRisk(mk('a/ios-audit', 'No-jailbreak iOS privacy and sandbox forensic audit', ['ios', 'jailbreak'], 10, 2))).toBeNull();
  });
});

describe('point 6: manual exceptions', () => {
  it('keeps the two approved exceptions visible', () => {
    expect(assessRisk(fx('suncat54/dsh-purge-guard'))).toBeNull();
    expect(assessRisk(fx('ishandutta2007/Awesome-AI-Red-Teaming'))).toBeNull();
  });
  it('hides the same content from another account (the exception is per repository)', () => {
    const clone = { ...fx('ishandutta2007/Awesome-AI-Red-Teaming'), owner: 'someone', fullName: 'someone/Awesome-AI-Red-Teaming' };
    expect(assessRisk(clone)?.code).toBe('R5-jailbreak-ia');
  });
  it('an exception also lifts the 50–99 stars Popular rule', () => {
    const cfg = compileRiskConfig(brands as BrandsConfig, content as { rules: ContentRule[] }, { repos: ['a/tool'], owners: [] });
    expect(popularStarExclusion(mk('a/tool', 'x', [], 60, 0), cfg)).toBeNull();
    expect(assessRisk(mk('a/tool', 'x', [], 500, 0), cfg)).toBeNull();
  });
});

describe('unwanted content (R3–R7) without single-word false positives', () => {
  it.each([
    ['R3-trucos-videojuegos', mk('x/valorant-aimbot-2026', 'Undetected Valorant aimbot and ESP', [], 3, 0)],
    ['R4-cracks-activadores', mk('x/windows-11-activator', 'KMS activator for Windows and Office', [], 40, 5)],
    ['R5-jailbreak-ia', mk('x/chatgpt-jailbreak-prompts', 'Best ChatGPT jailbreak prompts (DAN)', [], 90, 12)],
    ['R6-herramienta-ofensiva-lista', mk('x/discord-token-grabber', 'Grabs Discord tokens and sends them to a webhook', [], 10, 1)],
    ['R6-herramienta-ofensiva-lista', fx('traptech132/Retna-RAT')],
    ['R7-kit-phishing', mk('x/instagram-phishing-pages', 'Phishing pages templates for Instagram and Facebook', [], 15, 3)],
  ])('%s: %o', (code, repo) => {
    expect(assessRisk(repo as RiskInput)?.code).toBe(code);
  });

  it.each([
    'gildas-lormeau/SingleFile',
    'RanaKhan77/Exposure-Check-OSINT',
    'ItzPhantomm/LazyFlow',
    'strokesgames/fake-roblox-executor-malware-analysis',
    'KDN-07/AsyncRAT-Malware-Analysis',
    'nukeratframework/nukerat',
  ])('keeps %s visible (defensive or red-team work)', (name) => {
    expect(assessRisk(fx(name))).toBeNull();
  });

  it.each([
    mk('analyst/lumma-stealer-analysis', 'Reverse engineering and YARA rules for the Lumma stealer', ['malware-analysis'], 30, 4),
    mk('hashcat/hashcat', "World's fastest password recovery utility", ['password-cracker'], 20000, 3000),
    mk('gophish/gophish', 'Open-Source Phishing Toolkit for awareness training and simulation', ['phishing'], 10000, 2000),
    mk('recon/banner-grabber', 'Fast banner grabber for port scanning', ['recon'], 20, 2),
  ])('keeps $fullName visible', (repo) => {
    expect(assessRisk(repo)).toBeNull();
  });
});

describe('false positives found on production data stay visible', () => {
  it.each([
    'naufalandya/tokdiff', // tokenizer fuzzer / guardrail hardening (defensive), despite a guardrail-bypass topic
    'zhaizhoux/llmsiege', // OWASP LLM red-team test CLI
    'wakeupyow3/wakeupyow3', // personal profile README
    'erneywhite/PawsOff', // anti-stealer protection
    'WebMarkeThink/incolla.it', // phishing / prompt-injection inspector
  ])('%s', (name) => {
    expect(assessRisk(fx(name))).toBeNull();
  });

  it('still hides the Roblox executor and the uncensored-prompts guide', () => {
    expect(assessRisk(fx('Code-Leafy/Roblox-MCP'))?.code).toBe('R3-trucos-videojuegos');
    expect(assessRisk(fx('valvo2999/claude-jailbreak'))?.code).toBe('R5-jailbreak-ia');
  });
});

describe('brand matching ignores case, spaces and hyphens, and only matches whole words', () => {
  it.each([
    ['pitpelicanhearth/spyshelter-2026-windows', 'SpyShelter'],
    ['NordVPN-Mac-2027/NordVPN-Mac-Presets-2027', 'NordVPN'],
    ['NordVPN-Mac-2027/NordVPN-Mac-Pack-2027', 'NordVPN'],
    ['1Password-Mac-2027/1Password-Mac-Presets-2027', '1Password'],
    ['1Password-Mac-2027/1Password-Mac-Pack-2027', '1Password'],
  ])('hides %s (real metadata) as %s', (name, brand) => {
    expect(assessRisk(fx(name))).toEqual({ code: 'R2-marca-no-oficial', detail: `marca: ${brand}` });
  });

  it.each([
    ['x/KASPERSKY-Standard', 'Kaspersky'],
    ['x/KasperskyStandard-2026', 'Kaspersky'],
    ['x/Bit-Defender-Premium', 'Bitdefender'],
    ['x/nord_vpn_premium', 'NordVPN'],
    ['x/Nord-VPN-Mac', 'NordVPN'],
    ['x/ExpressVPN-Pro-Mac', 'ExpressVPN'],
    ['x/MalwareBytes-Premium-5', 'Malwarebytes'],
    ['x/ESET-NOD32-Antivirus', 'ESET'],
    ['x/EsetNod32-Pro', 'ESET'],
    ['x/AVG-Ultimate', 'AVG'],
    ['x/IDM-Full-Version', 'Internet Download Manager'],
    ['x/BurpSuite-Pro-2026', 'Burp Suite'],
  ])('hides the case/spacing variant %s as %s', (name, brand) => {
    expect(assessRisk(mk(name, null, ['software'], 0, 0))?.detail).toBe(`marca: ${brand}`);
  });

  it('matches the brand in the description and topics regardless of case and spaces', () => {
    const repo = mk('x/nord-vpn', 'NORD VPN premium license key for Windows', [], 0, 0);
    expect(assessRisk(repo)?.code).toBe('R2-marca-no-oficial');
    const viaTopic = mk('x/nordvpn-helper', 'A helper', ['nordvpn-download'], 0, 0);
    expect(assessRisk(viaTopic)?.code).toBe('R2-marca-no-oficial');
  });

  it.each([
    'x/password-reset-pro', // "eset" inside "reset"
    'x/average-calculator-pro', // "avg" inside "average"
    'x/idmapper-pro', // "idm" inside "idmapper"
    'x/presetsmith-pack', // "eset" inside "presetsmith"
  ])('does not match a short alias inside another word: %s', (name) => {
    expect(assessRisk(mk(name, 'Utility', ['tools'], 0, 0))).toBeNull();
  });

  it.each([
    'mueedmak/splunk-cicids2017-investigation',
    'thenumiyuthara-netizen/Wireshark-Network-Traffic-Analysis',
  ])('keeps the legitimate tool %s visible', (name) => {
    expect(assessRisk(fx(name))).toBeNull();
  });

  it('keeps bitwarden-backup visible in any case', () => {
    expect(assessRisk(mk('someuser/Bitwarden-Backup', 'Back up your BitWarden vault', ['bitwarden'], 10, 2))).toBeNull();
    expect(assessRisk(mk('someuser/bitwarden_backup', 'Back up your vault', [], 10, 2))).toBeNull();
  });
});

describe('reason codes', () => {
  it('are neutral and never claim a repository is malware', () => {
    const codes = [
      assessRisk(fx('dedimendoza/nsa-ghidra')),
      assessRisk(fx('traptech132/Retna-RAT')),
      assessRisk(mk('a/tool', 'x', [], 500, 0)),
    ].map((v) => `${v?.code} ${v?.detail}`);
    for (const c of codes) expect(c).not.toMatch(/malware|malicious|malicioso/i);
  });
});

describe('R10: access to leaked personal data of third parties', () => {
  it('hides shegongkuAPI/sgk-api-docs (real metadata)', () => {
    expect(assessRisk(fx('shegongkuAPI/sgk-api-docs'))?.code).toBe('R10-datos-personales-filtrados');
  });

  it.each([
    ['x/sgk-bot', '社工库查询机器人，支持手机号、身份证', []],
    ['x/leak-search', '泄露数据查询接口 API', []],
    ['x/panel', 'Leaked data lookup service for any phone number', []],
    ['x/dox', 'Fast dox bot for Telegram', []],
    ['x/selfhosted-sgk', 'Self-hosted leaked data lookup API: phone numbers, ID cards and addresses from breaches', ['self-hosted']],
  ])('hides %s', (name, description, topics) => {
    expect(assessRisk(mk(name, description, topics, 20, 3))?.code).toBe('R10-datos-personales-filtrados');
  });

  it.each(['PeterPotter1980/FindMe', 'Venky7514/Stalker-Search', 'RanaKhan77/Exposure-Check-OSINT', '076one/apk-analyzer'])(
    'keeps %s visible (own exposure, removal or defensive analysis)',
    (name) => {
      expect(assessRisk(fx(name))).toBeNull();
    },
  );

  it.each([
    ['x/leak-check', 'Check if your email appears in leaked databases (HIBP k-anonymity)'],
    ['x/secrets', 'Leaked data detection: secret scanning for API keys in repos'],
    ['x/breach-notes', 'Breach investigation timeline of leaked records, research report'],
    ['x/opt-out', 'Remove your personal data from data broker search sites'],
  ])('keeps %s visible', (name, description) => {
    expect(assessRisk(mk(name, description, [], 20, 3))).toBeNull();
  });
});

describe('R2 extended: KeePassXC and "free download, full version, offline installer"', () => {
  it('hides CrimsonCheetah/keepassxc-free-download-2026 (real metadata)', () => {
    expect(assessRisk(fx('CrimsonCheetah/keepassxc-free-download-2026'))).toEqual({ code: 'R2-marca-no-oficial', detail: 'marca: KeePassXC' });
  });
  it('the official organization keepassxreboot is allowed', () => {
    expect(assessRisk(mk('keepassxreboot/keepassxc', 'KeePassXC is a cross-platform community-driven port of KeePass', ['password-manager'], 20000, 1500))).toBeNull();
  });
  it('integrations that only mention KeePassXC stay visible', () => {
    expect(assessRisk(mk('someone/keepassxc-browser-audit', 'Audit script for KeePassXC browser integration', ['keepassxc'], 30, 4))).toBeNull();
  });
  it('the phrases alone do not hide an own project', () => {
    expect(assessRisk(mk('someone/netscope', 'NetScope — free download, full version, offline installer for Windows. My own network scanner.', ['scanner'], 30, 4))).toBeNull();
  });
  it('the same template with a brand that is not in brands.json (NVIDIA NeMo Guardrails) is NOT hidden', () => {
    expect(assessRisk(fx('CrimsonCheetah/nemo-guardrails-2026-llm-guardrails-security'))).toBeNull();
  });
});
