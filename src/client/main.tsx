import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// Only the faces the UI uses: Instrument Serif regular (display) and Hanken Grotesk (UI).
// Latin subsets only — Finnish, Swedish and Norwegian need nothing beyond Latin + Latin-1.
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource-variable/hanken-grotesk/wght.css';
import './design/tokens.css';
import './design/base.css';
import './design/components.css';
import './design/layout.css';
import './design/features.css';
import { App } from './App.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      retryDelay: (n) => Math.min(30_000, 1500 * 2 ** n),
      refetchOnWindowFocus: true,
      // No placeholderData: data from one query key (e.g. Helsinki's weather) must never be
      // shown under another key (Inari). Same-key refetches keep their data anyway.
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
