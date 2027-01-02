import categoriesConfig from '../../config/categories.json';
import { CATEGORY_IDS, type CategoryId, type RepoFlag } from './types';

export interface CategoryRule {
  /** Strong topics: describe the category without ambiguity. */
  topics: string[];
  /** Weak topics: general or shared with other areas; they only count with support. */
  weakTopics?: string[];
  /** Strong phrases, matched as whole words in the name or the description. */
  keywords: string[];
  /** Weak phrases: general or shared with other areas. */
  weakKeywords?: string[];
}

export type CategoryRules = Record<CategoryId, CategoryRule>;

export const DEFAULT_RULES = categoriesConfig.categories as CategoryRules;

/** Descriptions about defending against attacks: their offensive words describe the target. */
export const DEFENSIVE_FRAMING = categoriesConfig.defensiveFraming as { cues: string[]; targets: string[]; offensiveCategories: CategoryId[] };

/**
 * Evidence points. A category needs MIN_CATEGORY_SCORE: one strong topic, a strong phrase in the name
 * or the description, or a weak signal backed by another one (two weak topics, a weak topic and a
 * weak phrase...). A weak topic alone is never enough.
 */
export const WEIGHTS = {
  strongTopic: 3,
  extraStrongTopic: 1,
  weakTopic: 1,
  strongName: 3,
  weakName: 1,
  strongDescription: 2,
  weakDescription: 1,
  trustedQueryHint: 2,
} as const;
export const MIN_CATEGORY_SCORE = 2;
const MAX_EXTRA_STRONG_TOPICS = 2;
const MAX_WEAK_TOPICS = 2;

export interface ClassifyInput {
  name: string;
  description: string | null;
  topics: string[];
}

export interface ClassifyHints {
  /**
   * Categories of the search queries that returned this repo. They add nothing: a topic or keyword
   * query only returns what the topics, the name or the description already show.
   */
  hinted?: Iterable<CategoryId>;
  /** Categories of trusted queries (README searches) that returned this repo: evidence we cannot see. */
  trusted?: Iterable<CategoryId>;
}

/** "AI-PentestAgent_v2" -> "ai pentest agent v2" */
export function normalizeName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .toLowerCase()
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const keywordCache = new Map<string, RegExp>();
function keywordRegExp(keyword: string): RegExp {
  let re = keywordCache.get(keyword);
  if (!re) {
    // Treat hyphens/spaces as interchangeable and require word boundaries. A trailing "*" matches
    // any word that starts with the phrase ("saldır*" -> "saldırganların").
    const prefix = keyword.endsWith('*');
    const body =
      keyword
        .replace(/\*$/, '')
        .toLowerCase()
        .split(/[\s-]+/)
        .map(escapeRegExp)
        .join('[\\s-]+') + (prefix ? '[^\\s]*' : '');
    re = new RegExp(`(^|[^a-z0-9])(${body})(?=$|[^a-z0-9])`, 'g');
    keywordCache.set(keyword, re);
  }
  return re;
}

export function matchesKeyword(text: string, keyword: string): boolean {
  const re = keywordRegExp(keyword);
  re.lastIndex = 0;
  return re.test(text);
}

interface Span {
  category: CategoryId;
  strong: boolean;
  start: number;
  end: number;
}

/** Every phrase match in `text`, minus those inside a longer match of another category. */
function phraseMatches(text: string, rules: CategoryRules): Span[] {
  if (!text) return [];
  const spans: Span[] = [];
  for (const id of CATEGORY_IDS) {
    const rule = rules[id];
    if (!rule) continue;
    for (const [list, strong] of [[rule.keywords, true], [rule.weakKeywords ?? [], false]] as const) {
      for (const k of list) {
        const re = keywordRegExp(k);
        re.lastIndex = 0;
        for (let m = re.exec(text); m; m = re.exec(text)) {
          const start = m.index + m[1]!.length;
          spans.push({ category: id, strong, start, end: start + m[2]!.length });
          if (re.lastIndex === m.index) re.lastIndex++;
        }
      }
    }
  }
  // A phrase inside a longer phrase of another category belongs to the longer one, unless it is the
  // last word of it: "penetration testing agents" is about agents (AI security only), while
  // "agentic pentesting" is still pentesting (and AI security).
  return spans.filter(
    (a) => !spans.some((b) => b.category !== a.category && b.end - b.start > a.end - a.start && b.start <= a.start && b.end > a.end),
  );
}

const specificTopicsCache = new WeakMap<CategoryRules, Set<string>>();
/** Every topic (strong or weak) of the specific categories. */
function specificTopics(rules: CategoryRules): Set<string> {
  let set = specificTopicsCache.get(rules);
  if (!set) {
    set = new Set(CATEGORY_IDS.filter((id) => id !== 'cybersecurity').flatMap((id) => [...(rules[id]?.topics ?? []), ...(rules[id]?.weakTopics ?? [])]));
    specificTopicsCache.set(rules, set);
  }
  return set;
}

export interface CategoryEvidence {
  score: number;
  /** Points from the name, the description or a trusted (README) query. */
  text: number;
  /** Points from topics. */
  topics: number;
  /** Generic bucket only: points lent by other categories' topics or phrases (they rescue, not label). */
  support: number;
  /** How many of the repository's topics belong to this category. */
  topicCount: number;
  /** How many of them are strong topics. */
  strongTopicCount: number;
  /** Points from the name alone. */
  name: number;
}

/** Whole-word mentions of AI in a name or description (they only confirm a strong AI security topic). */
export const AI_MENTIONS = categoriesConfig.aiMentions as string[];

export function mentionsAI(repo: Pick<ClassifyInput, 'name' | 'description'>): boolean {
  const texts = [normalizeName(repo.name), (repo.description ?? '').toLowerCase()];
  return AI_MENTIONS.some((w) => texts.some((t) => matchesKeyword(t, w)));
}

/** True when the description is about defending against attacks (see DEFENSIVE_FRAMING). */
export function isDefensive(description: string | null): boolean {
  const text = (description ?? '').toLowerCase();
  return DEFENSIVE_FRAMING.cues.some((c) => matchesKeyword(text, c)) && DEFENSIVE_FRAMING.targets.some((t) => matchesKeyword(text, t));
}

export function categoryEvidence(
  repo: ClassifyInput,
  rules: CategoryRules = DEFAULT_RULES,
  hints: ClassifyHints = {},
): Map<CategoryId, CategoryEvidence> {
  const nameSpans = phraseMatches(normalizeName(repo.name), rules);
  const description = (repo.description ?? '').toLowerCase();
  const defensive = isDefensive(description);
  const offensive = new Set<CategoryId>(DEFENSIVE_FRAMING.offensiveCategories);
  const descriptionSpans = phraseMatches(description, rules).filter((s) => !(defensive && offensive.has(s.category)));
  const topics = new Set(repo.topics.map((t) => t.toLowerCase()));
  const out = new Map<CategoryId, CategoryEvidence>();
  // A trusted (README) hint only counts when the visible data show some security subject.
  let trusted = new Set<CategoryId>();

  for (const id of CATEGORY_IDS) {
    const rule = rules[id];
    if (!rule) continue;
    const strongTopics = rule.topics.filter((t) => topics.has(t)).length;
    const weakTopics = (rule.weakTopics ?? []).filter((t) => topics.has(t)).length;
    let topicPoints = 0;
    // The generic bucket is also backed by topics of any specific category ("incident-response",
    // "sandbox"...): they show a security subject even when their own category lacks support.
    const supportTopics = id === 'cybersecurity' && weakTopics < MAX_WEAK_TOPICS && repo.topics.some((t) => specificTopics(rules).has(t.toLowerCase())) ? 1 : 0;
    let support = supportTopics;
    if (strongTopics > 0) topicPoints += WEIGHTS.strongTopic + Math.min(strongTopics - 1, MAX_EXTRA_STRONG_TOPICS) * WEIGHTS.extraStrongTopic;
    topicPoints += Math.min(weakTopics + supportTopics, MAX_WEAK_TOPICS) * WEIGHTS.weakTopic;

    const best = (spans: Span[], strong: number, weak: number) => {
      // Any specific category's phrase also backs the generic bucket (weakly).
      if (id === 'cybersecurity' && !spans.some((s) => s.category === id) && spans.length > 0) {
        support += weak;
        return weak;
      }
      const mine = spans.filter((s) => s.category === id);
      return mine.some((s) => s.strong) ? strong : mine.length ? weak : 0;
    };
    const namePoints = best(nameSpans, WEIGHTS.strongName, WEIGHTS.weakName);
    let text = namePoints + best(descriptionSpans, WEIGHTS.strongDescription, WEIGHTS.weakDescription);
    const score = topicPoints + text;
    if (score > 0) out.set(id, { score, text, topics: topicPoints, support, topicCount: strongTopics + weakTopics, strongTopicCount: strongTopics, name: namePoints });
  }
  if (out.size > 0) trusted = new Set(hints.trusted ?? []);
  for (const id of trusted) {
    const e = out.get(id) ?? { score: 0, text: 0, topics: 0, support: 0, topicCount: 0, strongTopicCount: 0, name: 0 };
    out.set(id, { ...e, score: e.score + WEIGHTS.trustedQueryHint, text: e.text + WEIGHTS.trustedQueryHint });
  }
  return out;
}

/** Scores only (kept for callers and tests that only need the numbers). */
export function scoreCategories(repo: ClassifyInput, rules: CategoryRules = DEFAULT_RULES, hints: ClassifyHints = {}): Map<CategoryId, number> {
  return new Map([...categoryEvidence(repo, rules, hints)].map(([id, e]) => [id, e.score]));
}

/** Latin letters in a description; without them we cannot read it well enough to judge it. */
const LATIN_RE = /[a-z]/i;

/**
 * Returns the categories a repo belongs to, strongest evidence first.
 * - A category needs MIN_CATEGORY_SCORE points (a weak topic alone is not enough).
 * - A specific category backed only by topics is dropped when another specific category is backed by
 *   the name, the description or a trusted query (the author's words beat a stray tag).
 * - The generic "cybersecurity" bucket goes last when a more specific category exists.
 * - An empty array means the repo is off topic and is discarded. That only happens with enough
 *   evidence: a readable description or name that gives no support. With no description, or one in a
 *   script we cannot read, a repo with some security signal is kept in the generic bucket.
 */
export function classify(repo: ClassifyInput, rules: CategoryRules = DEFAULT_RULES, hints: ClassifyHints = {}): CategoryId[] {
  const evidence = categoryEvidence(repo, rules, hints);
  const order = (id: CategoryId) => CATEGORY_IDS.indexOf(id);
  let kept = [...evidence.entries()].filter(([, e]) => e.score >= MIN_CATEGORY_SCORE);

  // A specific category backed by a single topic gives way to one backed by the author's words that is
  // at least as strong; a passing mention in a long description does not override a strong topic,
  // and two or more topics of the same category are more than a stray tag.
  const textScores = kept.filter(([id, e]) => id !== 'cybersecurity' && e.text > 0).map(([, e]) => e.score);
  const bestText = textScores.length ? Math.max(...textScores) : 0;
  // AI is combined with other areas: a strong AI security topic confirmed by an AI mention in the name or
  // the description keeps the category next to them (the mention adds no points and never enters alone).
  const aiConfirmed = mentionsAI(repo);
  kept = kept.filter(
    ([id, e]) => id === 'cybersecurity' || e.text > 0 || e.topicCount > 1 || e.score > bestText || (id === 'ai-security' && e.strongTopicCount > 0 && aiConfirmed),
  );
  // In a defensive description, offensive categories need the name: their topics alone do not count.
  if (isDefensive(repo.description)) {
    const offensive = new Set<CategoryId>(DEFENSIVE_FRAMING.offensiveCategories);
    kept = kept.filter(([id, e]) => !offensive.has(id) || e.name > 0);
  }
  // With specific categories, the generic bucket needs its own evidence (the lent support only rescues).
  if (kept.some(([id]) => id !== 'cybersecurity')) kept = kept.filter(([id, e]) => id !== 'cybersecurity' || e.score - e.support >= MIN_CATEGORY_SCORE);

  const ids = kept
    .sort((a, b) => b[1].score - a[1].score || b[1].text - a[1].text || order(a[0]) - order(b[0]))
    .map(([id]) => id);
  if (ids.length > 1 && ids.includes('cybersecurity')) return [...ids.filter((c) => c !== 'cybersecurity'), 'cybersecurity'];
  if (ids.length > 0) return ids;

  // Nothing reaches the minimum. Discard only when we could read the repository and it gave no support.
  const description = (repo.description ?? '').trim();
  const readable = description.length > 0 && LATIN_RE.test(description);
  if (!readable && evidence.size > 0) return ['cybersecurity'];
  return [];
}

const POC_RE = /(^|[^a-z0-9])(cve[\s_-]?\d{4}[\s_-]?\d{3,}|poc|proof[\s-]of[\s-]concept|exploit|exploits|0day|zero[\s-]?day|rce)($|[^a-z0-9])/;

/** Flags repos that claim to contain exploits / proofs of concept, so the UI can warn users. */
export function detectFlags(repo: ClassifyInput): RepoFlag[] {
  const haystack = [normalizeName(repo.name), (repo.description ?? '').toLowerCase(), repo.topics.join(' ')].join(' ');
  return POC_RE.test(haystack) ? ['poc'] : [];
}
