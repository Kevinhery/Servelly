/** F17.14 — point d'entrée du site vitrine (servi à la racine par le serveur Servelly). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../i18n';
import '../index.css';
import './site.css';
import { initUi } from '../store';
import { SiteApp } from './SiteApp';

initUi();
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SiteApp />
    </QueryClientProvider>
  </StrictMode>,
);
