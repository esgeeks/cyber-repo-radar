import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import type { Route } from '../lib/url-state';
import { RadarLogo } from './Icons';
import { useNow } from '../hooks/useNow';

interface HeaderProps {
  route: Route;
  homeHref: string;
  aboutHref: string;
  privacyHref: string;
  right?: ReactNode;
}

export function Header({ route, homeHref, aboutHref, privacyHref, right }: HeaderProps) {
  const { t, locale, setLocale } = useI18n();
  const navItem = (href: string, label: string, active: boolean) => (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`rounded px-1.5 py-1 font-mono text-sm whitespace-nowrap transition-colors md:px-2 ${active ? 'text-accent' : 'text-muted hover:text-ink'}`}
    >
      {label}
    </a>
  );

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur supports-[backdrop-filter]:bg-bg/70">
      <div className="mx-auto flex max-w-7xl items-center gap-2 px-4 py-3 md:gap-3">
        {/* The logo and the full name never shrink or get cut; the tagline is shown only where it fits (1280 px and up). */}
        <a href={homeHref} className="flex shrink-0 items-center gap-2.5" aria-label="Cyber Repo Radar — home">
          <span className="flex shrink-0">
            <RadarLogo size={30} />
          </span>
          <span>
            <span className="block font-mono text-xs font-bold tracking-[0.08em] whitespace-nowrap text-ink md:text-sm md:tracking-[0.18em]">
              CYBER<span className="text-accent">_</span>REPO<span className="text-accent">_</span>RADAR
            </span>
            <span className="hidden max-w-[24rem] truncate text-xs text-faint xl:block">{t.header.tagline}</span>
          </span>
        </a>
        <nav className="ml-auto hidden items-center gap-0.5 sm:flex md:gap-1" aria-label="Main">
          {navItem(homeHref, t.header.nav.radar, route.name === 'home' || route.name === 'repo')}
          {navItem(aboutHref, t.header.nav.about, route.name === 'about')}
          {navItem(privacyHref, t.header.nav.privacy, route.name === 'privacy')}
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:ml-2">
          {right}
          <button
            type="button"
            onClick={() => setLocale(locale === 'en' ? 'es' : 'en')}
            className="rounded-md border border-line px-2 py-1.5 font-mono text-xs text-muted transition-colors hover:border-line-strong hover:text-ink"
            aria-label={t.header.switchLang}
            title={t.header.switchLang}
          >
            <span className={locale === 'en' ? 'text-accent' : ''}>EN</span>
            <span className="px-1 text-faint">/</span>
            <span className={locale === 'es' ? 'text-accent' : ''}>ES</span>
          </button>
        </div>
      </div>
    </header>
  );
}

export function Footer({ aboutHref, privacyHref }: { aboutHref: string; privacyHref: string }) {
  const { t } = useI18n();
  const year = new Date(useNow()).getFullYear();
  return (
    <footer className="mt-16 border-t border-line">
      <div className="mx-auto max-w-7xl space-y-3 px-4 py-8 text-xs leading-relaxed text-faint">
        <p>{t.footer.disclaimer}</p>
        <p>{t.security.body}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono">
          <span>
            {t.footer.by}{' '}
            <a href="https://esgeeks.com/" className="text-muted hover:text-accent" rel="noopener">
              EsGeeks
            </a>
          </span>
          <span>{t.footer.notAffiliated}</span>
          <a href={aboutHref} className="text-muted hover:text-accent">
            {t.header.nav.about}
          </a>
          <a href={privacyHref} className="text-muted hover:text-accent">
            {t.header.nav.privacy}
          </a>
          <span>© {year} EsGeeks</span>
        </div>
      </div>
    </footer>
  );
}

export function AboutPage() {
  const { t } = useI18n();
  return (
    <article className="panel mx-auto max-w-3xl p-6 sm:p-8">
      <p className="font-mono text-xs text-accent-dim">$ cat ABOUT.md</p>
      <h1 className="mt-2 font-mono text-2xl font-semibold text-ink">{t.about.title}</h1>
      <div className="mt-5 space-y-4 leading-relaxed text-ink/85">
        {t.about.paragraphs.map((p) => (
          <p key={p}>{p}</p>
        ))}
      </div>
      <h2 className="mt-8 font-mono text-lg font-semibold text-ink">{t.about.datesTitle}</h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed text-ink/85 marker:text-accent">
        {t.about.dates.map((d) => (
          <li key={d}>{d}</li>
        ))}
      </ul>
      <div className="mt-8 rounded-md border border-warn/30 bg-warn/[0.05] p-4 text-sm text-muted">
        <strong className="text-warn">{t.security.title}.</strong> {t.security.body}
      </div>
    </article>
  );
}

export function PrivacyPage() {
  const { t } = useI18n();
  return (
    <article className="panel mx-auto max-w-3xl p-6 sm:p-8">
      <p className="font-mono text-xs text-accent-dim">$ cat PRIVACY.md</p>
      <h1 className="mt-2 font-mono text-2xl font-semibold text-ink">{t.privacy.title}</h1>
      <div className="mt-5 space-y-4 leading-relaxed text-ink/85">
        {t.privacy.paragraphs.map((p) => (
          <p key={p}>{p}</p>
        ))}
        {import.meta.env.VITE_CF_ANALYTICS_TOKEN && <p>{t.privacy.analytics}</p>}
      </div>
      <p className="mt-6 font-mono text-xs text-faint">{t.privacy.updated}</p>
    </article>
  );
}
