import { KioskPage } from './kiosk/KioskPage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import './i18n';
import './index.css';
import { ApprovalDialog } from './auth/approval';
import { PairPage } from './devices/PairPage';
import { loadDevice } from './devices/token';
import { SetupPage } from './sync/SetupPage';
import { WizardPage } from './setup/WizardPage';
import { KdsPage, NotFoundPage, ProfilePage, type Section } from './pages/ProfilePage';
import { initUi } from './store';

const SECTIONS: readonly Section[] = [
  'catalog',
  'floor',
  'bar',
  'ticket',
  'dashboard',
  'settings',
  'cash',
  'kitchen',
  'stock',
  'purchases',
  'customers',
  'staff',
  'reports',
  'planning',
  'rooms',
  'guests',
  'reservations',
];

initUi();

// Un seul code pour tous les appareils : le profil dépend de l'adresse (ARCHITECTURE §1)
const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/pos" replace /> },
  // Profils du personnel : mêmes écrans sous /pos, /waiter et /admin (menu latéral)
  ...(['pos', 'waiter', 'admin'] as const).flatMap((profile) => [
    { path: `/${profile}`, element: <ProfilePage profile={profile} /> },
    ...SECTIONS.map((section) => ({
      path: `/${profile}/${section === 'ticket' ? 'ticket/:ticketId' : section}`,
      element: <ProfilePage profile={profile} section={section} />,
    })),
  ]),
  { path: '/kds', element: <Navigate to="/kds/tout" replace /> },
  { path: '/kds/:station', element: <KdsPage /> },
  // F2.12 — adresse du QR code d'appairage
  { path: '/pair', element: <PairPage /> },
  // E7 — premier démarrage : poste principal ou secondaire
  { path: '/setup', element: <SetupPage /> },
  // E12 — assistant de premier démarrage
  { path: '/setup/wizard', element: <WizardPage /> },
  // Appli Android : rouvre l'écran de l'appareil appairé (serveur ou cuisine)
  { path: '/device', element: <Navigate to={loadDevice()?.home ?? '/waiter'} replace /> },
  // E11 — borne libre-service (tablette appairée, sans PIN)
  { path: '/kiosk', element: <KioskPage /> },
  { path: '*', element: <NotFoundPage /> },
]);

const queryClient = new QueryClient();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <ApprovalDialog />
    </QueryClientProvider>
  </StrictMode>,
);
