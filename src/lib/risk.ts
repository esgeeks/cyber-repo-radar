/**
 * Risk rules that keep likely traps (fake products, inflated stars, unwanted content) out of the
 * published data. Applied by the data pipeline to every repository — new and previously stored —
 * on each sync, before repos.json and recent.json are written.
 *
 * Pure functions: no network access, so everything here is unit-tested.
 * Reason codes are neutral on purpose: they describe which rule matched, never claim a repository is malware.
 */
import allowlistConfig from '../../config/allowlist.json';
import brandsConfig from '../../config/brands.json';
import contentConfig from '../../config/content-rules.json';
import { normalizeName } from './classify';

/** Codes for repositories removed from the published data. */
export type HideCode =
  | 'R1-estrellas-sin-forks'
  | 'R2-marca-no-oficial'
  | 'R3-trucos-videojuegos'
  | 'R4-cracks-activadores'
  | 'R5-jailbreak-ia'
  | 'R6-herramienta-ofensiva-lista'
  | 'R7-kit-phishing'
  | 'R8-repositorio-no-disponible';

/** Codes for repositories that stay visible but are kept out of the Popular tab. */
export type PopularExclusionCode = 'P1-estrellas-sin-forks-50-99' | 'P2-cuenta-menor-90-dias' | 'P3-cuenta-no-verificada';

export interface RiskInput {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  topics: string[];
  stars: number;
  forks: number;
}

export interface RiskVerdict {
  code: HideCode;
  /** Neutral detail for the private log, e.g. "marca: Kaspersky" or "regla: ai-jailbreak". */
  detail: string;
}

// ---------- configuration ----------

export interface BrandRule {
  brand: string;
  aliases: string[];
  officialOwners: string[];
}

export interface BrandsConfig {
  productWords: string[];
  brands: BrandRule[];
}

export interface ContentRule {
  id: string;
  code: string;
  label: string;
  terms: string[];
  requireAny?: string[];
  unlessAny?: string[];
  /** Matches that hide the repository even when an `unlessAny` exception also matches… */
  forceAny?: string[];
  /** …unless one of these shows defensive work (detection, defense, firewalls, classifiers, scanners). */
  protectAny?: string[];
}

export interface Allowlist {
  repos: string[];
  owners: string[];
}

interface CompiledContentRule {
  id: string;
  code: HideCode;
  label: string;
  terms: RegExp[];
  requireAny: RegExp[];
  unlessAny: RegExp[];
  forceAny: RegExp[];
  protectAny: RegExp[];
}

export interface RiskConfig {
  productWords: Set<string>;
  brands: (BrandRule & { aliasTokens: string[][]; owners: Set<string> })[];
  content: CompiledContentRule[];
  allowRepos: Set<string>;
  allowOwners: Set<string>;
  /** Stars with 0 forks from which a repository is hidden (R1). */
  hideMinStars: number;
  /** Stars with 0 forks from which a repository is kept out of Popular (P1). */
  popularMinStars: number;
}

export const HIDE_MIN_STARS_NO_FORKS = 100;
export const POPULAR_EXCLUDE_MIN_STARS_NO_FORKS = 50;

const HIDE_CODES = new Set<string>([
  'R1-estrellas-sin-forks',
  'R2-marca-no-oficial',
  'R3-trucos-videojuegos',
  'R4-cracks-activadores',
  'R5-jailbreak-ia',
  'R6-herramienta-ofensiva-lista',
  'R7-kit-phishing',
  'R8-repositorio-no-disponible',
]);

export function compileRiskConfig(
  brands: BrandsConfig,
  content: { rules: ContentRule[] },
  allow: Allowlist,
  thresholds: { hideMinStars?: number; popularMinStars?: number } = {},
): RiskConfig {
  const re = (p: string) => new RegExp(p, 'i');
  return {
    productWords: new Set(brands.productWords.map((w) => w.toLowerCase())),
    brands: brands.brands.map((b) => ({
      ...b,
      aliasTokens: b.aliases.map((a) => tokenize(a)),
      owners: new Set(b.officialOwners.map((o) => o.toLowerCase())),
    })),
    content: content.rules.map((r) => {
      if (!HIDE_CODES.has(r.code)) throw new Error(`Unknown code "${r.code}" in content rule ${r.id}`);
      return {
        id: r.id,
        code: r.code as HideCode,
        label: r.label,
        terms: r.terms.map(re),
        requireAny: (r.requireAny ?? []).map(re),
        unlessAny: (r.unlessAny ?? []).map(re),
        forceAny: (r.forceAny ?? []).map(re),
        protectAny: (r.protectAny ?? []).map(re),
      };
    }),
    allowRepos: new Set(allow.repos.map((r) => r.toLowerCase())),
    allowOwners: new Set(allow.owners.map((o) => o.toLowerCase())),
    hideMinStars: thresholds.hideMinStars ?? HIDE_MIN_STARS_NO_FORKS,
    popularMinStars: thresholds.popularMinStars ?? POPULAR_EXCLUDE_MIN_STARS_NO_FORKS,
  };
}

export const DEFAULT_RISK_CONFIG = compileRiskConfig(
  brandsConfig as BrandsConfig,
  contentConfig as { rules: ContentRule[] },
  allowlistConfig as Allowlist,
);

// ---------- helpers ----------

/** "GridinSoft-Anti-Malware_2026" -> ["gridinsoft", "anti", "malware", "2026"] */
export function tokenize(text: string): string[] {
  return normalizeName(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const isNumberish = (t: string) => /^v?\d+([.]\d+)*$/.test(t) || /^\d+(bit|x)$/.test(t);

/** Lowercase searchable text: name (split), description and topics, with - and _ as spaces. */
export function riskText(repo: Pick<RiskInput, 'name' | 'description' | 'topics'>): string {
  return [normalizeName(repo.name), repo.description ?? '', repo.topics.join(' ')]
    .join(' \n ')
    .toLowerCase()
    .replace(/[-_]+/g, ' ');
}

export function isAllowlisted(repo: Pick<RiskInput, 'owner' | 'fullName'>, config: RiskConfig = DEFAULT_RISK_CONFIG): boolean {
  return config.allowRepos.has(repo.fullName.toLowerCase()) || config.allowOwners.has(repo.owner.toLowerCase());
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------- R1 / P1: stars without forks ----------

/** R1: 100+ stars and 0 forks → hidden. */
export function hasInflatedStars(repo: Pick<RiskInput, 'stars' | 'forks'>, config: RiskConfig = DEFAULT_RISK_CONFIG): boolean {
  return repo.forks === 0 && repo.stars >= config.hideMinStars;
}

/** P1: 50–99 stars and 0 forks → visible, but not in Popular. */
export function hasSuspiciousStarsForPopular(repo: Pick<RiskInput, 'stars' | 'forks'>, config: RiskConfig = DEFAULT_RISK_CONFIG): boolean {
  return repo.forks === 0 && repo.stars >= config.popularMinStars && repo.stars < config.hideMinStars;
}

// ---------- R2: unofficial brand ----------

/** Removes every occurrence of `alias` (a token sequence) from `tokens`. Returns null when the alias is absent. */
function stripAlias(tokens: string[], alias: string[]): string[] | null {
  const out: string[] = [];
  let found = false;
  for (let i = 0; i < tokens.length; ) {
    if (alias.length && alias.every((a, k) => tokens[i + k] === a)) {
      found = true;
      i += alias.length;
    } else {
      out.push(tokens[i]!);
      i++;
    }
  }
  return found ? out : null;
}

const PROMO_WORDS =
  '(download|downloads|crack|cracked|keygen|key|keys|license|licence|serial|activation|activator|patch|repack|premium|full version|free version|trial|setup|installer|portable|baixar|descargar)';

/**
 * Returns the brand a repository presents itself as, when its owner is not the brand's official account.
 *  (a) its name is only the brand plus product words/numbers ("kaspersky-standard", "nsa-ghidra",
 *      "1password-individual-8", "gridinsoft-anti-malware-2026-windows"), or
 *  (b) its name contains the brand and its description or topics advertise downloads, cracks, keys or licenses, or
 *  (c) its name is exactly the product and the description introduces itself as it ("Jmp Pro is …").
 * Integrations keep other words in the name ("bitwarden-backup", "ghidra-scripts") and are not matched.
 */
export function unofficialBrand(repo: RiskInput, config: RiskConfig = DEFAULT_RISK_CONFIG): string | null {
  const owner = repo.owner.toLowerCase();
  const nameTokens = tokenize(repo.name);
  const description = (repo.description ?? '').toLowerCase().replace(/[-_]+/g, ' ');
  const topics = repo.topics.map((t) => t.replace(/[-_]+/g, ' '));

  for (const brand of config.brands) {
    if (brand.owners.has(owner)) continue;
    for (const alias of brand.aliasTokens) {
      const rest = stripAlias(nameTokens, alias);
      if (!rest) continue;

      const onlyProductWords = rest.every((t) => config.productWords.has(t) || isNumberish(t));
      if (onlyProductWords && rest.length > 0) return brand.brand;

      const aliasText = escapeRe(alias.join(' '));
      if (rest.length === 0) {
        const selfIntro = new RegExp(`^\\W*${aliasText}\\b|\\b${aliasText} (is|for windows|for mac|for pc)\\b`);
        if (selfIntro.test(description)) return brand.brand;
      }

      const promo = new RegExp(`\\b${aliasText}\\b.{0,60}\\b${PROMO_WORDS}\\b|\\b${PROMO_WORDS}\\b.{0,60}\\b${aliasText}\\b`);
      if (promo.test(description) || topics.some((t) => promo.test(t))) return brand.brand;
    }
  }
  return null;
}

// ---------- R3–R7: unwanted content ----------

export interface ContentMatch {
  id: string;
  code: HideCode;
  label: string;
}

/** Returns the first content rule the repository matches (name, description and topics), or null. */
export function unwantedContent(
  repo: Pick<RiskInput, 'name' | 'description' | 'topics'>,
  config: RiskConfig = DEFAULT_RISK_CONFIG,
): ContentMatch | null {
  const text = riskText(repo);
  for (const rule of config.content) {
    if (!rule.terms.some((t) => t.test(text))) continue;
    if (rule.requireAny.length && !rule.requireAny.some((t) => t.test(text))) continue;
    const forced = rule.forceAny.some((t) => t.test(text)) && !rule.protectAny.some((t) => t.test(text));
    if (!forced && rule.unlessAny.some((t) => t.test(text))) continue;
    return { id: rule.id, code: rule.code, label: rule.label };
  }
  return null;
}

// ---------- combined ----------

/**
 * Decides whether a repository must be removed from the published data.
 * Order: manual exceptions, unofficial brand, unwanted content, stars without forks.
 */
export function assessRisk(repo: RiskInput, config: RiskConfig = DEFAULT_RISK_CONFIG): RiskVerdict | null {
  if (isAllowlisted(repo, config)) return null;
  const brand = unofficialBrand(repo, config);
  if (brand) return { code: 'R2-marca-no-oficial', detail: `marca: ${brand}` };
  const content = unwantedContent(repo, config);
  if (content) return { code: content.code, detail: `regla: ${content.id}` };
  if (hasInflatedStars(repo, config)) return { code: 'R1-estrellas-sin-forks', detail: `${repo.stars} estrellas, 0 forks` };
  return null;
}

/**
 * Popular-tab exclusion that depends only on repository data (the account-age check needs the API
 * and lives in the pipeline). Returns null when the repository may enter Popular.
 */
export function popularStarExclusion(repo: RiskInput, config: RiskConfig = DEFAULT_RISK_CONFIG): PopularExclusionCode | null {
  if (isAllowlisted(repo, config)) return null;
  return hasSuspiciousStarsForPopular(repo, config) ? 'P1-estrellas-sin-forks-50-99' : null;
}
