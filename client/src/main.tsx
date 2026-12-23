// First: moves the old prefix's storage to khanha_ before any store reads it (lib/legacyStorage.ts).
import './lib/legacyStorage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { prefetchForPath } from './services/stores';
import { getSupabase, mayHaveSession } from './lib/supabase';
import { installErrorReporter } from './lib/errorReporter';
import { preconnect } from './lib/preconnect';
import { runtimeEnv } from './lib/runtimeEnv';
import './index.css';

installErrorReporter();

// The landing page's data starts now, while the app renders its skeleton, not after the first render has run its
// effects (render-as-you-fetch). Only the page the visitor landed on, and only public data.
prefetchForPath(window.location.pathname);

// A signed-in visit needs supabase-js for its first request (the access token). Start the chunk now, alongside the
// page's own lazy chunk, rather than from the first render's effects; an anonymous visitor never loads it. A load
// that fails twice is kept, and the first request then asks for a reload (CLIENT_RELOAD_REQUIRED in services/api.ts).
if (mayHaveSession()) {
  // Its first call may be a token refresh at Supabase, another origin: open that connection now, while the app's own
  // code downloads, instead of after it (DNS, TCP and TLS cost about four round trips on a slow link).
  preconnect(runtimeEnv.supabaseUrl);
  getSupabase().catch(() => undefined);
}

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
