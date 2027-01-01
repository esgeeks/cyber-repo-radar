/**
 * Build-time renderer (vite build --ssr). scripts/prerender.ts renders the landing view of "/",
 * "/es/" and the category pages with the first page of Popular, and the browser hydrates that
 * HTML (src/main.tsx).
 */
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import { PageProvider } from './hooks/usePage';
import { TranslationProvider } from './hooks/useTranslation';
import { I18nProvider, type Locale } from './i18n';
import { setServerBoot, type Boot } from './lib/boot';
import type { PageCategory } from './lib/pages';

export function render(locale: Locale, boot: Boot, category: PageCategory | null = null): string {
  setServerBoot(boot);
  try {
    return renderToString(
      <StrictMode>
        <I18nProvider locale={locale}>
          <PageProvider category={category}>
            <TranslationProvider>
              <App />
            </TranslationProvider>
          </PageProvider>
        </I18nProvider>
      </StrictMode>,
    );
  } finally {
    setServerBoot(null);
  }
}
