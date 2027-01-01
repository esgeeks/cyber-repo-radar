/**
 * Build-time renderer (vite build --ssr). scripts/prerender.ts renders the landing view of "/" and
 * "/es/" with the first page of Popular, and the browser hydrates that HTML (src/main.tsx).
 */
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import { TranslationProvider } from './hooks/useTranslation';
import { I18nProvider, type Locale } from './i18n';
import { setServerBoot, type Boot } from './lib/boot';

export function render(locale: Locale, boot: Boot): string {
  setServerBoot(boot);
  try {
    return renderToString(
      <StrictMode>
        <I18nProvider locale={locale}>
          <TranslationProvider>
            <App />
          </TranslationProvider>
        </I18nProvider>
      </StrictMode>,
    );
  } finally {
    setServerBoot(null);
  }
}
