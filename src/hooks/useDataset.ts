import { useCallback, useEffect, useState } from 'react';
import { readBoot } from '../lib/boot';
import { popularFile, type PageCategory } from '../lib/pages';
import { ROOT } from '../lib/paths';
import type { Dataset } from '../lib/types';

/**
 * Data available so far. `full` is repos.json; `recent` (last 7 days) and `popular` (first page of
 * Popular) are small files for the first paint. `data` is the best general dataset loaded so far.
 */
export type DatasetState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: Dataset; complete: boolean; fullError?: string; sources: DataSources };

export interface DataSources {
  full?: Dataset;
  recent?: Dataset;
  popular?: Dataset;
}

export const REAL_URL = `${ROOT}data/repos.json`;
export const RECENT_URL = `${ROOT}data/recent.json`;
export const popularUrl = (category: PageCategory | null) => `${ROOT}data/${popularFile(category)}`;
export const DEMO_URL = `${ROOT}data/demo.json`;

export function isDataset(value: unknown): value is Dataset {
  const d = value as Dataset;
  return Boolean(
    d && typeof d === 'object' && d.meta && d.meta.schemaVersion === 1 && typeof d.meta.generatedAt === 'string' && Array.isArray(d.repos),
  );
}

async function load(url: string): Promise<Dataset> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: unknown = await res.json();
  if (!isDataset(data)) throw new Error('Invalid dataset format');
  return data;
}

function ready(sources: DataSources, fullError?: string): DatasetState {
  const data = sources.full ?? sources.recent ?? sources.popular!;
  return { status: 'ready', data, complete: Boolean(sources.full), fullError, sources };
}

/** Boot data of this page: the first page of Popular for its category (or for all on "/" and "/es/"). */
function pageBoot(demo: boolean, category: PageCategory | null) {
  const boot = demo ? null : readBoot();
  const subset = boot?.dataset.meta.subset;
  return boot && subset?.kind === 'popular' && (subset.category ?? null) === category ? boot : null;
}

function initialState(demo: boolean, category: PageCategory | null): DatasetState {
  const boot = pageBoot(demo, category);
  return boot ? ready({ popular: boot.dataset }) : { status: 'loading' };
}

/**
 * Starts from the Popular first page embedded in the prerendered HTML (or popular.json), adds
 * recent.json, then the full repos.json in the background. `demo` loads the fictional dataset instead.
 * In development, falls back to the demo dataset if no real data has been generated yet.
 */
export function useDataset(demo: boolean, category: PageCategory | null = null) {
  const [state, setState] = useState<DatasetState>(() => initialState(demo, category));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const sources: DataSources = {};
    const boot = pageBoot(demo, category);
    if (boot) sources.popular = boot.dataset;
    if (attempt > 0 || !boot) setState(boot ? ready({ ...sources }) : { status: 'loading' });
    const publish = (fullError?: string) => {
      if (!cancelled && (sources.full || sources.recent || sources.popular)) setState(ready({ ...sources }, fullError));
    };

    (async () => {
      if (demo) {
        try {
          sources.full = await load(DEMO_URL);
          publish();
        } catch (err) {
          if (!cancelled) setState({ status: 'error', message: (err as Error).message });
        }
        return;
      }

      const full = load(REAL_URL);
      full.catch(() => {}); // handled below
      const small: Promise<void>[] = [
        load(RECENT_URL).then((d) => {
          if (d.meta.subset?.kind === 'recent' && !sources.full) {
            sources.recent = d;
            publish();
          }
        }),
      ];
      if (!sources.popular) {
        small.push(
          load(popularUrl(category)).then((d) => {
            if (d.meta.subset?.kind === 'popular' && (d.meta.subset.category ?? null) === category && !sources.full) {
              sources.popular = d;
              publish();
            }
          }),
        );
      }
      // Older deployments have no recent.json or popular.json: the full file is awaited below.
      await Promise.allSettled(small);
      try {
        sources.full = await full;
        publish();
      } catch (err) {
        if (cancelled) return;
        if (import.meta.env.DEV) {
          try {
            sources.full = await load(DEMO_URL);
            publish();
            return;
          } catch {
            /* fall through */
          }
        }
        if (sources.recent || sources.popular) publish((err as Error).message);
        else setState({ status: 'error', message: (err as Error).message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [demo, attempt, category]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, retry };
}
