import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// Only the faces the UI uses: Plus Jakarta Sans (display) and Hanken Grotesk (UI), both
// variable and self-hosted. unicode-range means browsers fetch only the subsets they need.
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource-variable/hanken-grotesk/wght.css';
import './design/tokens.css';
import './design/base.css';
import './design/components.css';
import './design/layout.css';
import './design/features.css';
import './design/interaction.css';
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
