import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import './i18n';
import './index.css';
import { ApprovalDialog } from './auth/approval';
import { NotFoundPage, ProfilePage, type Section } from './pages/ProfilePage';
import { initUi } from './store';

const SECTIONS: readonly Section[] = [
  'catalog',
  'floor',
  'bar',
  'ticket',
  'dashboard',
  'settings',
  'cash',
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
  { path: '/kds/:station', element: <ProfilePage profile="kds" /> },
  { path: '/kiosk', element: <ProfilePage profile="kiosk" /> },
  { path: '/m/:tableToken', element: <ProfilePage profile="menu" /> },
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
