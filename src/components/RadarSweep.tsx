import { useEffect, useMemo, useRef, useState } from 'react';
import { interpolate, useI18n } from '../i18n';
import { compactNumber } from '../lib/format';
import { CENTER, groupOf, kindText, MAX_DOT_Y, mainCategory, placeDots, placeLabel, RADAR_GROUPS, RADIUS, shortName, visibleMaxY, type RadarGroupId } from '../lib/radar';
import type { CategoryId, Repo } from '../lib/types';

interface Props {
  /** Repositories created in the last 24 hours (already filtered); null until recent or full data is loaded. */
  repos: Repo[] | null;
  pageCategory: CategoryId | null;
  detailHref: (fullName: string) => string;
}

/** Label size for a radar `width` px wide, and the area of the pause button (top-right corner). */
const labelSizeFor = (width: number) => ({ width: Math.min(224, width - 4), height: 40 });
const pauseRect = (width: number) => ({ left: width - 38, top: 0, width: 38, height: 38 });

const RINGS = [0.25, 0.5, 0.75, 1].map((f) => RADIUS * f);
const GUIDES = [30, 60, 90, 120, 150];
const arc = (r: number) => `M ${CENTER.x - r} ${CENTER.y} A ${r} ${r} 0 0 1 ${CENTER.x + r} ${CENTER.y}`;
const polar = (deg: number, r: number) => ({ x: CENTER.x + r * Math.cos((deg * Math.PI) / 180), y: CENTER.y - r * Math.sin((deg * Math.PI) / 180) });

function Shape({ group, size = 12 }: { group: RadarGroupId; size?: number }) {
  const { color, shape } = RADAR_GROUPS[group];
  const s = size;
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" aria-hidden="true" focusable="false" className="shrink-0 overflow-visible">
      {shape === 'circle' && <circle cx="6" cy="6" r="4.2" fill={color} />}
      {shape === 'square' && <rect x="2" y="2" width="8" height="8" rx="1" fill={color} />}
      {shape === 'triangle' && <path d="M6 1.4 10.8 10H1.2Z" fill={color} />}
      {shape === 'diamond' && <path d="M6 .8 11.2 6 6 11.2.8 6Z" fill={color} />}
      {shape === 'ring' && <circle cx="6" cy="6" r="3.8" fill="none" stroke={color} strokeWidth="1.8" />}
    </svg>
  );
}

/**
 * Half-circle radar shown from 1280 px above the three figure boxes (display: none below, so nothing
 * runs there). The base drawing is static SVG in the prerendered HTML; the beam is its own layer that
 * only rotates (transform), and dots only fade (opacity). Dots are real repositories created in the
 * last 24 hours; each one is a link to its detail view.
 */
export function RadarSweep({ repos, pageCategory, detailHref }: Props) {
  const { t, locale } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [userPaused, setUserPaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [offscreen, setOffscreen] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  // Dots stay in the band above the figure boxes: it depends on the radar's real size (smaller on
  // category pages, whose header is lower).
  const [maxY, setMaxY] = useState(MAX_DOT_Y);
  const [size, setSize] = useState({ width: 416, height: 208, covered: 68 });
  useEffect(() => {
    const el = ref.current;
    const boxes = el?.parentElement?.querySelector('dl');
    if (!el || !boxes || !('ResizeObserver' in window)) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      const covered = boxes.getBoundingClientRect().height;
      setMaxY(visibleMaxY(r.height, covered));
      setSize({ width: r.width, height: r.height, covered });
    };
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, []);

  // Stop the animation when the tab is hidden or the radar is out of view.
  useEffect(() => {
    const onVisibility = () => setTabHidden(document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    let io: IntersectionObserver | undefined;
    if (ref.current && 'IntersectionObserver' in window) {
      io = new IntersectionObserver(([entry]) => setOffscreen(!entry!.isIntersecting));
      io.observe(ref.current);
    }
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      io?.disconnect();
    };
  }, []);

  const dots = useMemo(() => {
    if (!repos?.length) return [];
    const byId = new Map(repos.map((r) => [r.id, r]));
    // Only spots where the dot's label fits without covering the pause button, the dot or the boxes.
    const toPx = (x: number, y: number) => ({ x: (x / 400) * size.width, y: (y / 200) * size.height });
    const fits = (x: number, y: number) =>
      placeLabel({ width: size.width, height: size.height, coveredBottom: size.covered }, toPx(x, y), labelSizeFor(size.width), [pauseRect(size.width)]).ok;
    return placeDots(repos.map((r) => r.id), maxY, fits).map((p, i) => {
      const repo = byId.get(p.id)!;
      const category = mainCategory(repo, pageCategory);
      return { ...p, repo, category, group: groupOf(category), delay: -((i * 0.7) % 2.8) };
    });
  }, [repos, pageCategory, maxY, size]);

  const paused = userPaused || tabHidden || offscreen;
  const current = dots.find((d) => d.id === active);
  // The label never covers the pause button, the active dot or the boxes, and stays inside the radar.
  const labelSize = labelSizeFor(size.width);
  const labelPos = current
    ? placeLabel(
        { width: size.width, height: size.height, coveredBottom: size.covered },
        { x: (current.x / 400) * size.width, y: (current.y / 200) * size.height },
        labelSize,
        [pauseRect(size.width)],
      )
    : null;

  return (
    <div
      ref={ref}
      className="radar pointer-events-none absolute bottom-0 left-1/2 hidden aspect-[2/1] h-[min(100%,13rem)] max-w-full -translate-x-1/2 overflow-hidden xl:block"
      data-paused={paused ? '' : undefined}
    >
      <svg viewBox="0 0 400 200" className="absolute inset-0 h-full w-full" aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id="radar-glow-bg" cx="200" cy="200" r="196" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.1" />
            <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path d={`${arc(RADIUS)} Z`} fill="url(#radar-glow-bg)" />
        {RINGS.map((r, i) => (
          <path key={r} d={arc(r)} fill="none" stroke={i === RINGS.length - 1 ? 'var(--color-line-strong)' : 'var(--color-accent)'} strokeOpacity={i === RINGS.length - 1 ? 1 : 0.16} strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        {GUIDES.map((deg) => {
          const p = polar(deg, RADIUS);
          return <line key={deg} x1={CENTER.x} y1={CENTER.y} x2={p.x} y2={p.y} stroke="var(--color-cyan)" strokeOpacity="0.14" strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />;
        })}
        {Array.from({ length: 19 }, (_, i) => {
          const deg = i * 10;
          const a = polar(deg, RADIUS);
          const b = polar(deg, RADIUS - (deg % 30 === 0 ? 8 : 4));
          return <line key={deg} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--color-accent)" strokeOpacity="0.3" vectorEffect="non-scaling-stroke" />;
        })}
        <circle cx={CENTER.x} cy={CENTER.y} r="3" fill="var(--color-accent)" fillOpacity="0.6" />
      </svg>

      {/* The beam: a square layer centred on the radar's centre that only rotates (compositor-friendly). */}
      <div className="radar-beam absolute inset-x-0 top-0 h-[200%]" aria-hidden="true">
        <svg viewBox="0 0 400 400" className="h-full w-full" focusable="false">
          <defs>
            <linearGradient id="radar-beam-grad" x1="200" y1="200" x2="200" y2="4" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.34" />
              <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <path d={`M200 200 L${200 - RADIUS * Math.sin(0.19)} ${200 - RADIUS * Math.cos(0.19)} A${RADIUS} ${RADIUS} 0 0 1 ${200 + RADIUS * Math.sin(0.19)} ${200 - RADIUS * Math.cos(0.19)} Z`} fill="url(#radar-beam-grad)" />
          <line x1="200" y1="200" x2="200" y2={200 - RADIUS} stroke="var(--color-accent)" strokeOpacity="0.5" strokeWidth="1" />
        </svg>
      </div>

      {dots.map((d) => {
        const label = interpolate(t.radar.dotLabel, {
          name: d.repo.name,
          kind: kindText(t.categories[d.category], t.radar.groups[d.group], ', '),
          stars: d.repo.stars === 1 ? t.radar.oneStar : interpolate(t.radar.stars, { count: d.repo.stars.toLocaleString(locale) }),
        });
        return (
          <a
            key={d.id}
            href={detailHref(d.repo.fullName)}
            aria-label={label}
            className="radar-dot pointer-events-auto absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full hover:bg-accent/10 focus-visible:bg-accent/10"
            style={{ left: `${(d.x / 400) * 100}%`, top: `${(d.y / 200) * 100}%` }}
            onMouseEnter={() => setActive(d.id)}
            onMouseLeave={() => setActive((a) => (a === d.id ? null : a))}
            onFocus={() => setActive(d.id)}
            onBlur={() => setActive((a) => (a === d.id ? null : a))}
          >
            <span className="radar-glow flex" style={{ animationDelay: `${d.delay}s` }}>
              <Shape group={d.group} />
            </span>
          </a>
        );
      })}

      {current && labelPos && (
        <div
          className="radar-label pointer-events-none absolute z-10 flex flex-col justify-center overflow-hidden rounded-md border border-line-strong bg-panel/95 px-2.5 leading-tight shadow-lg"
          style={{ left: labelPos.left, top: labelPos.top, width: labelSize.width, height: labelSize.height }}
          aria-hidden="true"
        >
          <p className="truncate font-mono text-[13px] font-semibold text-ink">{shortName(current.repo.name)}</p>
          <p className="flex items-center gap-1.5 truncate text-xs text-muted">
            <Shape group={current.group} size={10} />
            <span className="truncate">
              {kindText(t.categories[current.category], t.radar.groups[current.group])} · ★ {compactNumber(current.repo.stars, locale)}
            </span>
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={() => setUserPaused((p) => !p)}
        aria-pressed={userPaused}
        aria-label={userPaused ? t.radar.resume : t.radar.pause}
        title={userPaused ? t.radar.resume : t.radar.pause}
        className="pointer-events-auto absolute top-1 right-1 flex size-7 items-center justify-center rounded-md border border-line bg-panel/80 text-muted transition-colors hover:border-line-strong hover:text-ink"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          {userPaused ? <path d="M3 1.5v9l7.5-4.5Z" fill="currentColor" /> : <path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" fill="currentColor" />}
        </svg>
      </button>
    </div>
  );
}
