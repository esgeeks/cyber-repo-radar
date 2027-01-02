import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AdSlot } from './components/AdSlot';
import { FilterPanel } from './components/FilterPanel';
import { CloseIcon, FilterIcon, SearchIcon, ShieldIcon } from './components/Icons';
import { AboutPage, Footer, Header, PrivacyPage } from './components/Layout';
import { RepoCard } from './components/RepoCard';
import { RadarSweep } from './components/RadarSweep';
import { RepoDetail } from './components/RepoDetail';
import { SkeletonGrid, StateMessage } from './components/StateMessage';
import { SyncBadge, SyncWarnings } from './components/SyncStatus';
import { Tabs } from './components/Tabs';
import { useDataset, type DataSources } from './hooks/useDataset';
import { useDebounced } from './hooks/useDebounced';
import { useFavorites } from './hooks/useFavorites';
import { useHashState } from './hooks/useHashState';
import { useNow } from './hooks/useNow';
import { useMediaQuery } from './hooks/useMediaQuery';
import { usePageCategory } from './hooks/usePage';
import { CATEGORY_PAGES, PAGE_CATEGORIES, type PageCategory } from './lib/pages';
import { selectRadarRepos } from './lib/radar';
import { relativePageHref } from './lib/paths';
import { useTranslationControl } from './hooks/useTranslation';
import { interpolate, useI18n } from './i18n';
import {
  applyFilters,
  countByCategory,
  DEFAULT_FILTERS,
  filtersKey,
  inTab,
  languageOptions,
  sortRepos,
  TABS,
  type Filters,
  type TabId,
} from './lib/filters';
import { freshness } from './lib/format';
import type { CategoryId, Repo } from './lib/types';
import { setHydrating } from './lib/boot';
import { buildHash, type HashState } from './lib/url-state';

const PAGE_SIZE = 24;
/** Tabs fully answerable with recent.json (repos created in the last 7 days). */
const COVERED_BY_RECENT = new Set<TabId>(['new24h', 'week']);

/**
 * No search, filter or custom sort besides the page's category: the view that popular.json
 * (or popular-<category>.json) answers, i.e. the first page of Popular.
 */
function isUnfiltered(f: Filters, category: CategoryId | 'all' = 'all'): boolean {
  return !f.query.trim() && f.category === category && f.language === 'all' && f.minStars === 0 && f.dateRange === 0 && f.sort === 'default';
}
const SLOT_TOP = import.meta.env.VITE_ADSENSE_SLOT_TOP;
const SLOT_FEED = import.meta.env.VITE_ADSENSE_SLOT_FEED;

export default function App() {
  const { t, locale } = useI18n();
  const pageCategory = usePageCategory();
  const pageTexts = pageCategory ? CATEGORY_PAGES[pageCategory][locale] : null;
  const { state, navigate } = useHashState();
  const { route, filters, demo } = state;
  const { state: data, retry } = useDataset(demo, pageCategory);
  const { favorites, toggle } = useFavorites();
  const now = useNow();
  // Children's effects (favorites) run first and still see the hydration flag.
  useEffect(() => setHydrating(false), []);

  useEffect(() => {
    document.title = pageTexts?.title ?? t.meta.title;
  }, [pageTexts, t]);

  /** Relative link from this page to the landing page of its language ("../" on a category page). */
  const portal = pageCategory ? relativePageHref({ es: locale === 'es', category: pageCategory }, { es: locale === 'es', category: null }) : '';
  /**
   * Link to a view. On a category page, views of another category (or none), About and Privacy live
   * on the landing page, so the link leaves the page; everything else stays on it.
   */
  const linkTo = useCallback(
    (s: HashState) => {
      const leaves = pageCategory && (s.route.name === 'about' || s.route.name === 'privacy' || s.filters.category !== pageCategory);
      return leaves ? `${portal}${buildHash(s)}` : buildHash(s, pageCategory);
    },
    [pageCategory, portal],
  );
  const hrefFor = useCallback((patch: Partial<HashState>) => linkTo({ ...state, ...patch }), [state, linkTo]);
  const homeHref = pageCategory ? portal : hrefFor({ route: { name: 'home' } });
  const aboutHref = hrefFor({ route: { name: 'about' } });
  const privacyHref = hrefFor({ route: { name: 'privacy' } });
  /** Link that applies a category or topic filter on the radar (keeps the current tab and other filters). */
  const filterHref = useCallback(
    (patch: { category?: CategoryId; query?: string }) => linkTo({ ...state, route: { name: 'home' }, filters: { ...state.filters, ...patch } }),
    [state, linkTo],
  );
  /** Filter changes; leaving the page's category continues on the landing page with the same view. */
  const onFilters = useCallback(
    (next: Filters) => {
      const target = { ...state, filters: next, route: { name: 'home' as const } };
      if (pageCategory && next.category !== pageCategory) location.assign(`${portal}${buildHash(target)}`);
      else navigate(target, { replace: true });
    },
    [state, pageCategory, portal, navigate],
  );
  // A link such as /osint/#/?cat=red-team names another category: show it on the landing page.
  useEffect(() => {
    if (pageCategory && filters.category !== pageCategory) location.replace(`${portal}${buildHash(state)}`);
  }, [pageCategory, filters.category, portal, state]);

  const dataset = data.status === 'ready' ? data.data : null;
  const isDemo = dataset?.meta.demo ?? demo;

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
        className="sr-only z-50 rounded bg-accent px-3 py-2 font-mono text-sm text-bg focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      {isDemo && dataset && (
        <div className="border-b border-warn/40 bg-warn/10 px-4 py-2 text-center font-mono text-xs text-warn" role="note">
          {t.demo.banner}{' '}
          {demo && (
            <a href={buildHash({ ...state, demo: false }, pageCategory)} className="underline underline-offset-2 hover:text-ink">
              {t.demo.exit}
            </a>
          )}
        </div>
      )}
      <Header
        route={route}
        homeHref={homeHref}
        aboutHref={aboutHref}
        privacyHref={privacyHref}
        right={dataset && !dataset.meta.demo ? <SyncBadge meta={dataset.meta} now={now} /> : null}
      />

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 focus:outline-none">
        {route.name === 'about' ? (
          <AboutPage />
        ) : route.name === 'privacy' ? (
          <PrivacyPage />
        ) : data.status === 'loading' ? (
          <SkeletonGrid label={t.states.loading} />
        ) : data.status === 'error' ? (
          <StateMessage
            tone="error"
            code={`ERR: ${data.message}`}
            title={t.states.errorTitle}
            actions={
              <>
                <button type="button" className="btn-primary" onClick={retry}>
                  {t.states.retry}
                </button>
                {!demo && (
                  <a className="btn-ghost" href={buildHash({ ...state, demo: true }, pageCategory)}>
                    {t.states.viewDemo}
                  </a>
                )}
              </>
            }
          >
            {t.states.errorBody}
          </StateMessage>
        ) : (
          <Radar
            sources={data.sources}
            fullError={data.fullError}
            onRetry={retry}
            filters={filters}
            favorites={favorites}
            onToggleFavorite={toggle}
            onFilters={onFilters}
            detailHref={(fullName) => hrefFor({ route: { name: 'repo', fullName } })}
            filterHref={filterHref}
            pageCategory={pageCategory}
            portal={portal}
          />
        )}
      </main>

      {route.name === 'repo' && dataset && (data.status === 'ready' && (data.complete || dataset.repos.some((r) => r.fullName.toLowerCase() === route.fullName.toLowerCase()))) && (
        <RepoDetail
          key={route.fullName}
          fullName={route.fullName}
          repo={dataset.repos.find((r) => r.fullName.toLowerCase() === route.fullName.toLowerCase()) ?? null}
          now={new Date(dataset.meta.generatedAt).getTime()}
          favorite={favorites.has(route.fullName)}
          demo={dataset.meta.demo}
          filterHref={filterHref}
          onToggleFavorite={toggle}
          onClose={() => navigate({ ...state, route: { name: 'home' } }, { replace: true })}
        />
      )}

      <Footer aboutHref={aboutHref} privacyHref={privacyHref} />
    </div>
  );
}

interface RadarProps {
  sources: DataSources;
  fullError?: string;
  onRetry: () => void;
  filters: Filters;
  favorites: Set<string>;
  onToggleFavorite: (fullName: string) => void;
  onFilters: (f: Filters) => void;
  detailHref: (fullName: string) => string;
  filterHref: (patch: { category?: CategoryId; query?: string }) => string;
  /** Category of this landing page (null on "/" and "/es/"). */
  pageCategory: PageCategory | null;
  /** Relative link to the landing page of this language (category pages only). */
  portal: string;
}

function Radar({ sources, fullError, onRetry, filters, favorites, onToggleFavorite, onFilters, detailHref, filterHref, pageCategory, portal }: RadarProps) {
  const { t, locale } = useI18n();
  const pageTexts = pageCategory ? CATEGORY_PAGES[pageCategory][locale] : null;
  /** Default filters of this page: Popular, plus the page's category on a category page. */
  const pageDefaults = useMemo(() => ({ ...DEFAULT_FILTERS, category: pageCategory ?? ('all' as const) }), [pageCategory]);
  const { full, recent, popular } = sources;
  const meta = (full ?? recent ?? popular)!.meta;
  const generatedAt = meta.generatedAt;
  const clock = useNow();
  // Below 640 px the long placeholder is cut, so a shorter one is used (false while hydrating: no mismatch).
  const narrowScreen = useMediaQuery('(max-width: 639.98px)');
  // Time windows are measured from the dataset generation time, so tabs stay consistent with the data.
  const now = useMemo(() => new Date(generatedAt).getTime(), [generatedAt]);
  const [query, setQuery] = useState(filters.query);
  const debouncedQuery = useDebounced(query, 200);
  const [showFilters, setShowFilters] = useState(false);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const searchRef = useRef<HTMLInputElement>(null);

  const update = useCallback((patch: Partial<Filters>) => onFilters({ ...filters, ...patch }), [filters, onFilters]);

  // Sync the debounced search box into the URL.
  useEffect(() => {
    if (debouncedQuery !== filters.query) update({ query: debouncedQuery });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery]);
  // Reflect external URL changes (back button, shared links) in the search box.
  useEffect(() => {
    setQuery((q) => (q === filters.query ? q : filters.query));
  }, [filters.query]);

  // "/" focuses the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === '/' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const effective = useMemo(() => ({ ...filters, query: debouncedQuery }), [filters, debouncedQuery]);

  // Which loaded file answers the current view: the full dataset, or a small first-load file that
  // holds the whole answer (recent.json for the 7-day windows, popular.json for unfiltered Popular).
  const popularSubset = popular?.meta.subset?.kind === 'popular' ? popular.meta.subset : null;
  const unfiltered = isUnfiltered(effective, popularSubset?.category ?? 'all');
  const popularTotal = popularSubset?.total ?? 0;
  const source = useMemo((): { repos: Repo[]; kind: 'full' | 'recent' | 'popular' } | null => {
    if (full) return { repos: full.repos, kind: 'full' };
    if (recent && COVERED_BY_RECENT.has(effective.tab)) return { repos: recent.repos, kind: 'recent' };
    if (popular && effective.tab === 'popular' && unfiltered) return { repos: popular.repos, kind: 'popular' };
    return null;
  }, [full, recent, popular, effective.tab, unfiltered]);

  const results = useMemo(
    () => (source ? sortRepos(applyFilters(source.repos, effective, now, favorites), effective.sort, effective.tab) : []),
    [source, effective, now, favorites],
  );
  const total = source?.kind === 'popular' ? popularTotal : results.length;

  const tabCounts = useMemo(() => {
    const counts = {} as Record<TabId, number | null>;
    for (const tab of TABS) {
      if (full) counts[tab] = applyFilters(full.repos, { ...effective, tab }, now, favorites).length;
      else if (recent && COVERED_BY_RECENT.has(tab)) counts[tab] = applyFilters(recent.repos, { ...effective, tab }, now, favorites).length;
      else if (popular && tab === 'popular' && unfiltered) counts[tab] = popularTotal;
      else counts[tab] = null;
    }
    return counts;
  }, [full, recent, popular, popularTotal, unfiltered, effective, now, favorites]);

  const baseRepos = full?.repos ?? source?.repos ?? recent?.repos ?? popular?.repos ?? [];
  const languages = useMemo(() => languageOptions(baseRepos), [baseRepos]);
  // Category counts only when the loaded file holds the whole tab (not the first page of Popular).
  const categoryCounts = useMemo(
    () =>
      source && source.kind !== 'popular'
        ? countByCategory(source.repos.filter((r) => inTab(r, effective.tab, now, favorites)))
        : null,
    [source, effective.tab, now, favorites],
  );
  const new24h = useMemo(
    () => meta.summary?.new24h ?? (full ?? recent)?.repos.filter((r) => inTab(r, 'new24h', now)).length ?? 0,
    [meta, full, recent, now],
  );
  const languageCount = meta.summary?.languages ?? languages.length;
  // Radar dots: repositories created in the last 24 hours, from data already loaded (recent.json or the
  // full dataset; not the Popular first page, so the prerendered HTML has no dots and hydrates cleanly).
  const radarSource = full ?? recent;
  const radarRepos = useMemo(
    () => (radarSource ? selectRadarRepos(radarSource.repos, now, pageCategory) : null),
    [radarSource, now, pageCategory],
  );

  // Reset the "show more" counter only when the list itself changes (tab, filters, sort or search), not
  // when opening or closing a repository re-creates an equal filters object.
  const listKey = filtersKey(effective);
  useEffect(() => setVisible(PAGE_SIZE), [listKey]);

  const canReset = JSON.stringify({ ...filters, tab: pageDefaults.tab }) !== JSON.stringify(pageDefaults) || query !== '';
  const reset = () => {
    setQuery('');
    onFilters({ ...pageDefaults, tab: filters.tab });
  };

  const activeFilterCount =
    Number(filters.category !== 'all') + Number(filters.language !== 'all') + Number(filters.minStars > 0) + Number(filters.dateRange > 0);
  const stale = !meta.demo && freshness(generatedAt, clock) !== 'fresh';
  const shown = results.slice(0, visible);
  const waitingForFull = !source;
  // "Show more" pressed on the first page of Popular before the full dataset arrived.
  const moreLoading = source?.kind === 'popular' && visible > source.repos.length;

  return (
    <div className="space-y-6">
      {/* From 1280 px the three figures sit to the right of the title (HTML order unchanged), so the cards start higher. */}
      <section aria-labelledby="hero-title" className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-end xl:gap-x-10">
        <div>
          {pageCategory && (
            <a href={portal} className="mb-3 inline-block font-mono text-xs text-muted hover:text-accent">
              {t.page.back}
            </a>
          )}
          <p className="font-mono text-xs text-accent-dim" aria-hidden="true">
            $ radar --scan github --topics {pageCategory ?? 'security'} --window {filters.tab}
          </p>
          <h1 id="hero-title" className="mt-2 max-w-3xl text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {pageTexts?.h1 ?? t.hero.title}
          </h1>
          <p className="mt-2 max-w-3xl text-base leading-relaxed text-muted sm:text-[17px]">{pageTexts?.intro ?? t.hero.intro}</p>
          {!pageCategory && (
            <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <span>{t.page.lists}</span>
              {/* The buttons wrap together, below the label, when the line is too short. */}
              <span className="flex gap-2">
              {PAGE_CATEGORIES.map((c) => (
                <a
                  key={c}
                  href={`./${c}/`}
                  className="inline-flex min-h-11 items-center rounded-md border border-line bg-panel/60 px-3 font-mono text-sm text-accent-dim transition-colors hover:border-accent/50 hover:bg-accent/10 hover:text-accent active:bg-accent/20 sm:min-h-8"
                >
                  {t.categories[c]}
                </a>
              ))}
              </span>
            </p>
          )}
        </div>
        {/* Right column from 1280 px: the figures, with the radar rising from behind them (decorative,
            absolutely positioned, so it never changes the layout). Below 1280 px the radar is not rendered visibly. */}
        <div className="relative xl:flex xl:flex-col xl:justify-end xl:self-stretch">
          <dl className="relative z-10 grid grid-cols-3 gap-2 sm:max-w-xl xl:max-w-none xl:bg-bg">
            {[
              // Only this label is tightened on very narrow screens ("NUEVOS 24H" did not fit at 320 px).
              { label: t.stats.new24h, value: new24h, accent: true, narrow: 'max-[360px]:tracking-normal' },
              { label: t.stats.tracked, value: meta.repoCount, narrow: '' },
              { label: t.stats.languages, value: languageCount, narrow: '' },
            ].map((s) => (
              <div key={s.label} className="panel px-3 py-2.5 max-[360px]:px-2">
                <dt className={`truncate font-mono text-xs tracking-wider text-muted uppercase ${s.narrow}`}>{s.label}</dt>
                <dd className={`mt-0.5 font-mono text-xl font-semibold ${s.accent ? 'text-accent' : 'text-ink'}`}>
                  {s.value.toLocaleString(locale)}
                </dd>
              </div>
            ))}
          </dl>
          <RadarSweep repos={radarRepos} pageCategory={pageCategory} detailHref={detailHref} />
        </div>
        <div className="xl:col-span-2 empty:hidden">
          <SyncWarnings meta={meta} now={clock} />
        </div>
      </section>

      <div className="relative">
        <label htmlFor="search" className="sr-only">
          {t.filters.search}
        </label>
        <SearchIcon size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-faint" />
        <input
          ref={searchRef}
          id="search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={narrowScreen ? t.filters.searchPlaceholderShort : t.filters.searchPlaceholder}
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          className="field py-3 pr-3 pl-11 font-mono text-base sm:pr-12 sm:text-[15px]"
        />
        <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded border border-line px-1.5 font-mono text-xs text-faint sm:block">
          /
        </kbd>
      </div>

      <Tabs active={filters.tab} counts={tabCounts} onSelect={(tab) => update({ tab })} />

      <AdSlot slot={SLOT_TOP} />

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <aside className="lg:sticky lg:top-20 lg:self-start" aria-label={t.filters.title}>
          <button
            type="button"
            className="btn-ghost w-full lg:hidden"
            aria-expanded={showFilters}
            aria-controls="filter-panel"
            onClick={() => setShowFilters((v) => !v)}
          >
            {showFilters ? <CloseIcon size={14} /> : <FilterIcon size={14} />}
            {showFilters ? t.filters.hide : t.filters.show}
            {activeFilterCount > 0 && <span className="rounded bg-accent/15 px-1.5 text-accent">{activeFilterCount}</span>}
          </button>
          <div id="filter-panel" className={`panel mt-3 p-4 lg:mt-0 lg:block ${showFilters ? 'block' : 'hidden'}`}>
            <h2 className="mb-4 hidden font-mono text-xs tracking-wider text-muted uppercase lg:block">{t.filters.title}</h2>
            <FilterPanel
              filters={filters}
              languages={languages}
              categoryCounts={categoryCounts}
              onChange={update}
              onReset={reset}
              canReset={canReset}
            />
          </div>
          {/* Outside the collapsible panel, so it is visible on phones without opening the filters. */}
          <div className="mt-4 flex gap-3 rounded-lg border border-warn/30 bg-warn/[0.05] p-3 text-[13px] leading-relaxed text-muted">
            <ShieldIcon size={18} className="shrink-0 text-warn" />
            <p>
              <strong className="text-warn">{t.security.title}.</strong> {t.security.body}
            </p>
          </div>
        </aside>

        <section id="results-panel" role="tabpanel" aria-labelledby={`tab-${filters.tab}`} aria-live="polite" aria-busy={query !== debouncedQuery}>
          {/* The translate control appears after load (only in browsers that support it): it sits in this row,
              which reserves its height, so it never pushes the cards down. */}
          <div className="mb-4 flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between xl:gap-x-3">
            <p className="text-sm text-muted">{t.tabHints[filters.tab]}</p>
            <div className="flex min-h-8 items-center justify-between gap-3 xl:justify-end">
              <TranslateToggle />
              <p className="font-mono text-xs text-faint">
                {waitingForFull
                  ? '…'
                  : total === 1
                    ? t.filters.oneResult
                    : interpolate(t.filters.results, { count: total.toLocaleString(locale) })}
              </p>
            </div>
          </div>

          {waitingForFull && fullError ? (
            <StateMessage
              tone="error"
              code={`ERR: ${fullError}`}
              title={t.states.errorTitle}
              actions={
                <button type="button" className="btn-primary" onClick={onRetry}>
                  {t.states.retry}
                </button>
              }
            >
              {t.states.errorBody}
            </StateMessage>
          ) : waitingForFull ? (
            <SkeletonGrid label={t.states.loadingFull} />
          ) : results.length === 0 ? (
            <StateMessage code="0 matches" title={t.states.emptyTitle}>
              <p>{filters.tab === 'favorites' && favorites.size === 0 ? t.states.emptyFavorites : t.states.emptyBody}</p>
              {stale && filters.tab !== 'favorites' && <p className="mt-2 text-warn">{t.states.emptyStale}</p>}
              {canReset && (
                <button type="button" onClick={reset} className="btn-ghost mt-4">
                  {t.filters.reset}
                </button>
              )}
            </StateMessage>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {shown.map((repo, i) => (
                  <FeedItem key={repo.id} index={i}>
                    <RepoCard
                      repo={repo}
                      now={now}
                      favorite={favorites.has(repo.fullName)}
                      demo={meta.demo}
                      detailHref={detailHref(repo.fullName)}
                      filterHref={filterHref}
                      onToggleFavorite={onToggleFavorite}
                    />
                  </FeedItem>
                ))}
              </div>
              {visible < total || moreLoading ? (
                <div className="mt-6 flex flex-col items-center gap-2">
                  {moreLoading ? (
                    <p className="font-mono text-xs text-muted" role="status">
                      {t.states.loadingFull}
                    </p>
                  ) : (
                    <button type="button" className="btn-primary px-6" onClick={() => setVisible((v) => v + PAGE_SIZE)}>
                      {t.states.loadMore}
                    </button>
                  )}
                  <p className="font-mono text-[13px] text-faint">
                    {interpolate(t.states.showing, { shown: shown.length, total })}
                  </p>
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/** Inserts an in-feed ad slot after every 12 cards when ads are configured. */
function FeedItem({ index, children }: { index: number; children: ReactNode }) {
  if (!SLOT_FEED || index === 0 || index % 12 !== 0) return <>{children}</>;
  return (
    <>
      <div className="sm:col-span-2 xl:col-span-3">
        <AdSlot slot={SLOT_FEED} />
      </div>
      {children}
    </>
  );
}

/** Shown only for the Spanish UI in browsers with Chrome's built-in Translator API. */
function TranslateToggle() {
  const { t } = useI18n();
  const { available, status, progress, toggle } = useTranslationControl();
  if (!available) return null;
  const label =
    status === 'on'
      ? t.translate.disable
      : status === 'preparing'
        ? interpolate(t.translate.preparing, { pct: Math.round(progress * 100) })
        : t.translate.enable;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <button
        type="button"
        className="shrink-0 rounded-md border border-line bg-panel/70 px-2 py-0.5 font-mono text-[13px] text-muted transition-colors hover:border-line-strong hover:text-ink disabled:opacity-60 aria-pressed:border-accent/60 aria-pressed:text-accent"
        aria-pressed={status === 'on'}
        disabled={status === 'preparing'}
        onClick={toggle}
        title={t.translate.hint}
      >
        <span aria-hidden="true">↻</span> {label}
      </button>
      {status === 'failed' && (
        <span className="min-w-0 truncate text-xs text-warn" role="status">
          {t.translate.failed}
        </span>
      )}
    </span>
  );
}
