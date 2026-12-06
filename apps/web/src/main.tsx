import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import './i18n';
import './index.css';
import { ApprovalDialog } from './auth/approval';
import { NotFoundPage, ProfilePage } from './pages/ProfilePage';
import { initUi } from './store';

initUi();

// Un seul code pour tous les appareils : le profil dépend de l'adresse (ARCHITECTURE §1)
const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/pos" replace /> },
  { path: '/pos', element: <ProfilePage profile="pos" /> },
  { path: '/pos/catalog', element: <ProfilePage profile="pos" section="catalog" /> },
  { path: '/pos/floor', element: <ProfilePage profile="pos" section="floor" /> },
  { path: '/pos/ticket/:ticketId', element: <ProfilePage profile="pos" section="ticket" /> },
  { path: '/waiter/floor', element: <ProfilePage profile="waiter" section="floor" /> },
  { path: '/waiter/ticket/:ticketId', element: <ProfilePage profile="waiter" section="ticket" /> },
  { path: '/waiter', element: <ProfilePage profile="waiter" /> },
  { path: '/kds/:station', element: <ProfilePage profile="kds" /> },
  { path: '/kiosk', element: <ProfilePage profile="kiosk" /> },
  { path: '/m/:tableToken', element: <ProfilePage profile="menu" /> },
  { path: '/admin', element: <ProfilePage profile="admin" /> },
  { path: '/admin/catalog', element: <ProfilePage profile="admin" section="catalog" /> },
  { path: '/pos/dashboard', element: <ProfilePage profile="pos" section="dashboard" /> },
  { path: '/admin/dashboard', element: <ProfilePage profile="admin" section="dashboard" /> },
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
