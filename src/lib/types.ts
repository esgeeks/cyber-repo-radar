/**
 * Shared data model. Used by the data pipeline (scripts/) and the frontend (src/).
 * Every field comes from the GitHub REST Search API or is derived from it —
 * nothing is invented.
 */

export const CATEGORY_IDS = [
  'cybersecurity',
  'ethical-hacking',
  'pentesting',
  'osint',
  'threat-intelligence',
  'malware-analysis',
  'reverse-engineering',
  'digital-forensics',
  'blue-team',
  'red-team',
  'bug-bounty',
  'cloud-security',
  'web-security',
  'ai-security',
] as const;

export type CategoryId = (typeof CATEGORY_IDS)[number];

export type RepoFlag = 'poc';

export interface Review {
  url: string;
  title: string;
}

export interface Repo {
  id: number;
  fullName: string;
  owner: string;
  name: string;
  /** Always https://github.com/<owner>/<name> for real data. */
  url: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  topics: string[];
  /** SPDX id (e.g. "MIT") or "Other"; null when the repo declares no license. */
  license: string | null;
  /** When the repository was created on GitHub. */
  createdAt: string;
  /** Last push to any branch — the best signal of real activity. */
  pushedAt: string;
  /** Last change to the repository metadata (stars, description...). */
  updatedAt: string;
  /** First time this radar saw the repository. */
  firstSeen: string;
  /** Last sync in which this repository was returned by the API (metrics are as of this time). */
  lastSeen: string;
  categories: CategoryId[];
  flags: RepoFlag[];
  review?: Review;
  /**
   * True when the repository may appear in the Popular tab (verified account of 90+ days and no
   * 50–99 stars with 0 forks). Absent means it may not.
   */
  popularEligible?: boolean;
}

export interface DatasetMeta {
  schemaVersion: 1;
  generatedAt: string;
  demo: boolean;
  queriesTotal: number;
  queriesFailed: number;
  /** Raw items returned by the API before deduplication and filtering. */
  itemsFetched: number;
  repoCount: number;
  partial: boolean;
  notes: string[];
  /**
   * Present on the small first-load files:
   * - recent.json: only repos created in the last `days` days;
   * - popular.json: only the first page of the Popular tab, out of `total` Popular repos;
   * - popular-<category>.json: the same for one category (category landing pages).
   */
  subset?: { kind: 'recent'; days: number } | { kind: 'popular'; total: number; category?: CategoryId };
  /** Figures of the full dataset, so the header stats are right while only a subset is loaded. */
  summary?: DatasetSummary;
}

export interface DatasetSummary {
  /** Repos created in the 24 hours before generatedAt. */
  new24h: number;
  /** Distinct languages (including "unknown"), as in the language filter. */
  languages: number;
}

export interface Dataset {
  meta: DatasetMeta;
  repos: Repo[];
}

/** Subset of the GitHub Search API repository item that we consume. */
export interface GitHubRepoItem {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  fork: boolean;
  archived?: boolean;
  disabled?: boolean;
  private?: boolean;
  visibility?: string;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  topics?: string[];
  license: { spdx_id: string | null; name?: string | null } | null;
  created_at: string;
  pushed_at: string | null;
  updated_at: string;
  owner: { login: string; id?: number } | null;
  /** Project website. Used by the pipeline only (coordinated networks); never published. */
  homepage?: string | null;
}
