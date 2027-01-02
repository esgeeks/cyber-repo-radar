import { describe, expect, it } from 'vitest';
import { classify, detectFlags, matchesKeyword, mentionsAI, normalizeName, scoreCategories } from './classify';
import examples from '../test/classify-examples.json';

const repo = (name: string, description: string | null = null, topics: string[] = []) => ({ name, description, topics });

describe('normalizeName', () => {
  it('splits camelCase, dashes, underscores and dots', () => {
    expect(normalizeName('AI-PentestAgent_v2.0')).toBe('ai pentest agent v2 0');
    expect(normalizeName('OSINTFramework')).toBe('osint framework');
  });
});

describe('matchesKeyword', () => {
  it('matches whole words only', () => {
    expect(matchesKeyword('a recon tool', 'recon')).toBe(true);
    expect(matchesKeyword('reconcile accounts', 'recon')).toBe(false);
  });
  it('supports a trailing * for words with suffixes', () => {
    expect(matchesKeyword('saldırganların', 'saldır*')).toBe(true);
    expect(matchesKeyword('asaldır', 'saldır*')).toBe(false);
  });
  it('treats spaces and hyphens as equivalent', () => {
    expect(matchesKeyword('a red-team toolkit', 'red team')).toBe(true);
  });
});

describe('scoreCategories', () => {
  it('weights strong topics > strong name > strong description, and weak signals at 1', () => {
    expect(scoreCategories(repo('x', null, ['osint'])).get('osint')).toBe(3);
    expect(scoreCategories(repo('osint-kit')).get('osint')).toBe(3);
    expect(scoreCategories(repo('x', 'an osint helper')).get('osint')).toBe(2);
    expect(scoreCategories(repo('x', null, ['recon'])).get('osint')).toBe(1);
    expect(scoreCategories(repo('x', 'a recon helper')).get('osint')).toBe(1);
  });
  it('ignores untrusted query hints and counts trusted (README) ones', () => {
    expect(scoreCategories(repo('x', null, ['cybersecurity']), undefined, { hinted: ['cybersecurity'] }).get('cybersecurity')).toBe(1);
    expect(scoreCategories(repo('x', null, ['security']), undefined, { trusted: ['ai-security'] }).get('ai-security')).toBe(2);
  });
  it('a trusted (README) hint needs some visible security support', () => {
    expect(classify(repo('awesome-list', 'Curated AI skills and tools for developers', ['ai-tools', 'mcp']), undefined, { trusted: ['ai-security'] })).toEqual([]);
    expect(classify(repo('target', 'Deliberately vulnerable SaaS for offensive security agents'), undefined, { trusted: ['ai-security'] })).toContain('ai-security');
  });
});

describe('classify: strong and weak topics', () => {
  it('a strong topic is enough on its own', () => {
    expect(classify(repo('x', null, ['malware-analysis']))).toEqual(['malware-analysis']);
  });
  it('a weak topic alone is not enough', () => {
    for (const t of ['recon', 'sandbox', 'iam', 'exploit', 'soc', 'c2']) {
      expect(classify(repo('my-tool', 'A small utility for teams', [t]))).not.toContain(expect.stringMatching(/osint|malware-analysis|cloud-security|pentesting|blue-team|red-team/));
    }
    expect(classify(repo('my-tool', 'A small utility for teams', ['cybersecurity']))).toEqual([]);
  });
  it('a weak topic counts with support from the name, the description or a related topic', () => {
    expect(classify(repo('my-tool', 'Passive recon of domains', ['recon']))).toContain('osint');
    expect(classify(repo('recon-kit', 'Utility', ['recon']))).toContain('osint');
    expect(classify(repo('my-tool', 'Utility', ['recon', 'reconnaissance']))).toContain('osint');
    expect(classify(repo('my-tool', 'Network monitor', ['cybersecurity', 'packet-capture']))).toEqual(['cybersecurity']);
  });
  it('a single topic gives way to a category backed by the name or description at least as strongly', () => {
    expect(classify(repo('x', 'An agentic pentesting environment', ['pentesting', 'recon', 'red-team', 'bug-bounty']))).toEqual(['pentesting', 'ai-security']);
  });
  it('a passing mention does not override a stronger topic', () => {
    const cats = classify(repo('find-me', 'Shows leaks and password-stealing malware about you', ['osint', 'privacy']));
    expect(cats[0]).toBe('osint');
  });
  it('orders categories by the strength of the evidence and puts the generic bucket last', () => {
    const cats = classify(repo('subdomain-recon', 'Subdomain enumeration for bug bounty hunters', ['bug-bounty', 'osint', 'cybersecurity', 'security']));
    expect(cats[0]).toBe('bug-bounty');
    expect(cats.at(-1)).toBe('cybersecurity');
  });
  it('the generic bucket needs its own evidence when a specific category exists', () => {
    expect(classify(repo('x', null, ['cybersecurity', 'malware-analysis']))).toEqual(['malware-analysis']);
    expect(classify(repo('x', null, ['cybersecurity', 'security', 'malware-analysis']))).toEqual(['malware-analysis', 'cybersecurity']);
  });
  it('a defensive description needs a cue and an attacker target; offensive tools that detect things keep their categories', () => {
    expect(classify(repo('honeypot-detector', 'Signature based honeypot detector tool', ['red-team']))).toContain('red-team');
    expect(classify(repo('secrets-scan', 'Secrets scanner with 487 detection rules', ['pentesting']))).toContain('pentesting');
    expect(classify(repo('port-hunter', 'Detects open services during a pentest', ['pentesting']))).toContain('pentesting');
    expect(classify(repo('agent-maze', 'A deception layer that sends autonomous pentest agents chasing a fake app', ['pentest', 'security']))).not.toContain('pentesting');
  });
  it('phrases about AI pentest agents as a target count for AI security, not pentesting, in a defensive description', () => {
    expect(classify(repo('agent-signatures', 'Detection methodology for AI-powered penetration-testing agents', ['pentest', 'ai-security']))).not.toContain('pentesting');
    expect(classify(repo('agent', 'Autonomous pentesting agent with Kali tools', ['pentesting']))).toContain('pentesting');
  });
});

describe('classify: AI security combined with other areas', () => {
  it('a strong AI security topic confirmed by an AI mention keeps the category next to a stronger one', () => {
    expect(classify(repo('bug-hunter', 'A Claude Code skill bundle for bug hunting and red-team work', ['ai-security', 'bug-bounty', 'red-team']))).toContain('ai-security');
  });
  it('without the AI mention the single topic still gives way', () => {
    expect(classify(repo('bug-hunter', 'A skill bundle for bug hunting and red-team work', ['ai-security', 'bug-bounty', 'red-team']))).not.toContain('ai-security');
  });
  it('an AI mention without a strong AI security topic is not enough', () => {
    expect(classify(repo('ai-recon', 'AI assisted LLM agentic MCP recon for pentesters', ['pentesting']))).not.toContain('ai-security');
    expect(classify(repo('kali-box', 'Kali Linux for a game console, AI ready', ['jailbreak', 'kali-linux']))).not.toContain('ai-security');
  });
  it('matches AI mentions as whole words only', () => {
    expect(mentionsAI({ name: 'ai2root', description: 'Maintain tooling' })).toBe(false);
    expect(mentionsAI({ name: 'x', description: 'Said the claimant' })).toBe(false);
    expect(mentionsAI({ name: 'x', description: 'AI-powered red team' })).toBe(true);
    expect(mentionsAI({ name: 'x', description: 'Plataforma con IA para pentesting' })).toBe(true);
  });
  it('the AI mention adds no points and no support for the generic bucket', () => {
    expect(scoreCategories(repo('x', 'An AI LLM agentic tool', ['ai-security'])).get('ai-security')).toBe(3);
    expect(classify(repo('x', 'An AI LLM agentic MCP helper for teams', ['productivity']))).toEqual([]);
  });
});

describe('classify: missing description and other languages', () => {
  it('keeps a repo with no description and only weak signals (doubt)', () => {
    expect(classify(repo('tool', null, ['cybersecurity']))).toEqual(['cybersecurity']);
    expect(classify(repo('tool', '   ', ['security']))).toEqual(['cybersecurity']);
  });
  it('keeps a repo whose description is in a script we cannot read', () => {
    expect(classify(repo('tool', '소규모 웹 서버용 프로그램', ['cybersecurity']))).toEqual(['cybersecurity']);
  });
  it('recognizes security words in Spanish, Portuguese, Chinese, Russian and Turkish', () => {
    expect(classify(repo('x', 'Registro de brechas de seguridad', ['cybersecurity']))).toEqual(['cybersecurity']);
    expect(classify(repo('x', 'Análise de pacotes maliciosos', ['cybersecurity']))).toEqual(['cybersecurity']);
    expect(classify(repo('x', '网站漏洞检测工具', ['cybersecurity']))).toEqual(['cybersecurity']);
    expect(classify(repo('x', 'AI 自动化渗透平台', []))).toContain('pentesting');
    expect(classify(repo('x', 'Система обнаружения уязвимостей сети', ['cybersecurity']))).toEqual(['cybersecurity']);
    expect(classify(repo('x', 'Yapay zekâ destekli saldırganların analizi', ['cybersecurity']))).toEqual(['cybersecurity']);
    expect(classify(repo('x', '渗透测试工具', []))).toContain('pentesting');
  });
  it('does not take words that mean both security and safety as signals', () => {
    expect(classify(repo('casa', 'Jogo para atravessar um apagão em casa com segurança', ['cybersecurity', 'jogo']))).toEqual([]);
  });
  it('discards an off-topic repo with a readable description and only a generic tag', () => {
    expect(classify(repo('study-tube', 'Distraction-free YouTube study workstation for students', ['cybersecurity', 'productivity']))).toEqual([]);
  });
});

describe('classify: examples from real data', () => {
  // expected: exact categories, or 'off-topic', 'visible', 'has:<cat>', 'not:<cat>', 'first:<cat>',
  // 'off-topic-with-readme-hint' / 'readme-hint-kept' (with a trusted AI security README hint).
  const cases = examples as { fullName: string; description: string | null; topics: string[]; expected: string[] | string }[];
  for (const c of cases) {
    it(`${c.fullName}: ${Array.isArray(c.expected) ? c.expected.join(', ') : c.expected}`, () => {
      const input = { name: c.fullName.split('/')[1]!, description: c.description, topics: c.topics };
      const cats = classify(input);
      const e = c.expected;
      if (Array.isArray(e)) expect(cats).toEqual(e);
      else if (e === 'off-topic') expect(cats).toEqual([]);
      else if (e === 'visible') expect(cats.length).toBeGreaterThan(0);
      else if (e === 'off-topic-with-readme-hint') expect(classify(input, undefined, { trusted: ['ai-security'] })).toEqual([]);
      else if (e === 'readme-hint-kept') expect(classify(input, undefined, { trusted: ['ai-security'] })).toContain('ai-security');
      else if (e.startsWith('has:')) expect(cats).toContain(e.slice(4));
      else if (e.startsWith('not:')) expect(cats).not.toContain(e.slice(4));
      else if (e.startsWith('first:')) expect(cats[0]).toBe(e.slice(6));
    });
  }
});

describe('classify: basics', () => {
  it('returns [] for irrelevant repositories', () => {
    expect(classify(repo('todo-app', 'A simple todo list in React', ['react']))).toEqual([]);
  });
  it('does not classify on a single weak description match', () => {
    expect(classify(repo('dashboard', 'Shows sandbox metrics'))).toEqual([]);
  });
  it('detects AI security repositories', () => {
    expect(classify(repo('autonomous-pentest-agent', 'LLM driven autonomous pentesting'))).toContain('ai-security');
    expect(classify(repo('x', null, ['prompt-injection']))).toEqual(['ai-security']);
  });
});

describe('detectFlags', () => {
  it('flags CVE PoCs and exploits', () => {
    expect(detectFlags(repo('CVE-2026-12345', null))).toEqual(['poc']);
    expect(detectFlags(repo('tool', 'Proof of concept for a bug'))).toEqual(['poc']);
    expect(detectFlags(repo('x', null, ['exploit']))).toEqual(['poc']);
  });
  it('does not flag unrelated words', () => {
    expect(detectFlags(repo('pocket-scanner', 'Exploitation-free hardening checks'))).toEqual([]);
  });
});
