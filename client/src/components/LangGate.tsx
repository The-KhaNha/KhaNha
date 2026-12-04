import { useEffect, useState, type ReactNode } from 'react';
import { LangContext, isCatalogLoaded, loadCatalog, useLang, type Lang } from '../lib/i18n';
import { Skeleton } from './Skeleton';

/**
 * Around each staff route: puts the saved language in force for everything below it, and only there, so the customer
 * pages stay English on a phone that chose Hindi. The Hindi chunk is fetched here, once.
 *
 * - First visit with Hindi saved and the chunk not here yet: a placeholder, never a flash of English.
 * - A switch while a page is up: the page stays mounted in the language it has (its forms, focus and scroll are
 *   untouched) and changes when the chunk lands.
 * - The chunk cannot load: English, the saved choice kept; the next switch or visit tries again.
 */
export function LangGate({ children }: { children: ReactNode }) {
  const wanted = useLang((s) => s.lang);
  const ready = isCatalogLoaded(wanted);
  const [bootedReady] = useState(ready);
  // Counts finished loads, success or not: either way the page has something to show, and a success must re-render.
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    if (ready) return;
    let live = true;
    void loadCatalog(wanted).then(() => {
      if (live) setLoads((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [wanted, ready]);

  if (!bootedReady && loads === 0 && !ready)
    return (
      <div className="space-y-3 pt-4" aria-busy aria-label="Loading / लोड हो रहा है">
        <Skeleton className="h-24" />
      </div>
    );

  const shown: Lang = ready ? wanted : 'en';
  return (
    <LangContext.Provider value={shown}>
      {/* `contents`: the wrapper only carries lang for screen readers and font choice, it takes no box in the layout. */}
      <div lang={shown === 'hi' ? 'hi' : undefined} className="contents">
        {children}
      </div>
    </LangContext.Provider>
  );
}
