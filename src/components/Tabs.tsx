import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useI18n } from '../i18n';
import { TABS, type TabId } from '../lib/filters';

interface Props {
  active: TabId;
  /** null while the full dataset is still loading. */
  counts: Record<TabId, number | null>;
  onSelect: (tab: TabId) => void;
}

/** Accessible tablist: arrow keys / Home / End move between tabs. */
export function Tabs({ active, counts, onSelect }: Props) {
  const { t } = useI18n();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const scroller = useRef<HTMLDivElement>(null);

  // On narrow screens the strip scrolls sideways: keep the active tab (Popular on the landing page) in view.
  useEffect(() => {
    const box = scroller.current;
    const el = refs.current[TABS.indexOf(active)];
    if (!box || !el || box.scrollWidth <= box.clientWidth) return;
    const left = el.offsetLeft - box.offsetLeft;
    if (left < box.scrollLeft || left + el.offsetWidth > box.scrollLeft + box.clientWidth) {
      box.scrollLeft = Math.max(0, left - (box.clientWidth - el.offsetWidth) / 2);
    }
  }, [active]);

  const onKeyDown = (e: KeyboardEvent, index: number) => {
    let next = -1;
    if (e.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next >= 0) {
      e.preventDefault();
      refs.current[next]?.focus();
      onSelect(TABS[next]!);
    }
  };

  return (
    <div ref={scroller} className="-mx-4 overflow-x-auto px-4 py-1 sm:-mx-1 sm:px-1 [scrollbar-width:none]">
      <div role="tablist" aria-label={t.tabs.label} className="flex min-w-max gap-2">
        {TABS.map((tab, i) => {
          const selected = tab === active;
          return (
            <button
              key={tab}
              ref={(el) => {
                refs.current[i] = el;
              }}
              role="tab"
              type="button"
              id={`tab-${tab}`}
              aria-selected={selected}
              aria-controls="results-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => onSelect(tab)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={`flex min-h-11 items-center gap-2 rounded-md border px-3 font-mono text-sm whitespace-nowrap transition-colors sm:min-h-10 ${
                selected
                  ? 'border-accent/70 bg-accent/10 text-accent'
                  : 'border-line bg-panel/70 text-muted hover:border-line-strong hover:bg-panel-2 hover:text-ink active:bg-line'
              }`}
            >
              {tab === 'favorites' && <span aria-hidden="true">★</span>}
              {t.tabs[tab]}
              <span
                className={`min-w-[4ch] rounded px-1.5 py-px text-center text-xs tabular-nums ${selected ? 'bg-accent/15 text-accent' : 'bg-panel-2 text-muted'}`}
              >
                {counts[tab] ?? '…'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
