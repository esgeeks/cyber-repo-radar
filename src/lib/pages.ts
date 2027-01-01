/**
 * Category landing pages with real URLs (no #): /osint/, /es/osint/, /pentesting/, /es/pentesting/.
 * Each one is the Popular tab already filtered by its category, with its own title, description,
 * H1 and introduction. Only these four pages exist (a trial); add a category here to create more.
 */
import type { CategoryId } from './types';

export const PAGE_CATEGORIES = ['osint', 'pentesting'] as const satisfies readonly CategoryId[];
export type PageCategory = (typeof PAGE_CATEGORIES)[number];

export interface PageTexts {
  title: string;
  meta: string;
  h1: string;
  intro: string;
}

export const CATEGORY_PAGES: Record<PageCategory, Record<'en' | 'es', PageTexts>> = {
  osint: {
    es: {
      title: 'GitHub OSINT: herramientas y repositorios recientes',
      h1: 'Repositorios OSINT de GitHub: nuevos y populares',
      meta: 'Descubre repositorios OSINT de GitHub: dominios, correos, usuarios y redes sociales. Ordénalos por estrellas, lenguaje o fecha. Explora la lista.',
      intro:
        'Herramientas y recursos de GitHub para investigar con fuentes abiertas. La lista se actualiza cada 3 horas y empieza por los repositorios con más estrellas de los últimos 90 días.',
    },
    en: {
      title: 'GitHub OSINT tools: new and most popular repositories',
      h1: 'OSINT repositories on GitHub: new and popular',
      meta: 'Discover OSINT repositories on GitHub for domains, emails, usernames and social media. Sort them by stars, language or date. Explore the list.',
      intro:
        'GitHub tools and resources for open source intelligence. The list updates every 3 hours and starts with the most starred repositories from the last 90 days.',
    },
  },
  pentesting: {
    es: {
      title: 'GitHub pentesting: herramientas y repositorios nuevos',
      h1: 'Repositorios de pentesting en GitHub: nuevos y populares',
      meta: 'Encuentra repositorios de pentesting en GitHub para web, redes, móvil y nube. Ordénalos por estrellas, lenguaje o fecha. Explora la lista.',
      intro:
        'Herramientas de GitHub para pruebas de penetración autorizadas. La lista se actualiza cada 3 horas y empieza por los repositorios con más estrellas de los últimos 90 días.',
    },
    en: {
      title: 'GitHub pentesting tools: new and popular repositories',
      h1: 'Pentesting repositories on GitHub: new and popular',
      meta: 'Find pentesting repositories on GitHub for web, network, mobile and cloud testing. Sort them by stars, language or date. Explore the list.',
      intro:
        'GitHub tools for authorized penetration testing. The list updates every 3 hours and starts with the most starred repositories from the last 90 days.',
    },
  },
};

export function isPageCategory(value: unknown): value is PageCategory {
  return (PAGE_CATEGORIES as readonly unknown[]).includes(value);
}

/** Site-relative path of a page: "", "es/", "osint/", "es/osint/"… */
export function pagePath(locale: 'en' | 'es', category: PageCategory | null): string {
  return `${locale === 'es' ? 'es/' : ''}${category ? `${category}/` : ''}`;
}

/** Name of the first-load file with the first page of Popular for a page (popular.json, popular-osint.json…). */
export function popularFile(category: PageCategory | null): string {
  return category ? `popular-${category}.json` : 'popular.json';
}
