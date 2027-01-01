import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './index.css';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import App from './App';
import { TranslationProvider } from './hooks/useTranslation';
import { I18nProvider, redirectToPreferredLocale } from './i18n';
import { readBoot, setHydrating } from './lib/boot';
import { isLandingHash } from './lib/url-state';

if (!redirectToPreferredLocale()) {
  const container = document.getElementById('root')!;
  const app = (
    <StrictMode>
      <I18nProvider>
        <TranslationProvider>
          <App />
        </TranslationProvider>
      </I18nProvider>
    </StrictMode>
  );
  // The build prerenders the landing view (Popular). Hydrate it when that is the view asked for;
  // any other link (a tab, filter, search or repository) renders from scratch over it.
  if (container.firstElementChild && readBoot() && isLandingHash(location.hash)) {
    setHydrating(true);
    hydrateRoot(container, app, {
      onRecoverableError: (err) => {
        if (import.meta.env.DEV) console.warn('Hydration mismatch', err);
      },
    });
  } else {
    container.textContent = '';
    createRoot(container).render(app);
  }
}
