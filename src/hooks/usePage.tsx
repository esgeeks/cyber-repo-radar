import { createContext, useContext, type ReactNode } from 'react';
import type { PageCategory } from '../lib/pages';

const PageContext = createContext<PageCategory | null>(null);

/** Category of the landing page being rendered (null on "/" and "/es/"). */
export function PageProvider({ category, children }: { category: PageCategory | null; children: ReactNode }) {
  return <PageContext.Provider value={category}>{children}</PageContext.Provider>;
}

export function usePageCategory(): PageCategory | null {
  return useContext(PageContext);
}
