import type { Profile } from '@restokasa/shared';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { RequireAuth } from '../auth/session';
import { loadDevice } from '../devices/token';
import { KitchenPage } from '../kitchen/KitchenPage';
import { ReadyAlerts } from '../kitchen/readyAlert';
import { useRealtime } from '../realtime';
import { Layout } from '../components/Layout';
import { CatalogPage } from '../catalog/CatalogPage';
import { BarPage } from '../floor/BarPage';
import { FloorPage } from '../floor/FloorPage';
import { OrderScreen } from '../sales/OrderScreen';
import { DashboardPage } from '../payments/DashboardPage';
import { SettingsPage } from '../printing/SettingsPage';
import { StockPage } from '../stock/StockPage';
import { PurchasesPage } from '../purchases/PurchasesPage';
import { CustomersPage } from '../customers/CustomersPage';
import { StaffPage } from '../staff/StaffPage';
import { CashPage } from '../cash/CashPage';
import { ReportsPage } from '../reports/ReportsPage';
import { PlanningPage } from '../stay/PlanningPage';
import { RoomsPage } from '../stay/RoomsPage';
import { GuestsPage } from '../stay/GuestsPage';
import { HotelHomePage } from '../stay/HotelHomePage';
import { sectionInModule } from '../components/nav';
import { startSection, useUiStore } from '../store';
import { HomePage } from './HomePage';
import { CustomerOrdersButton } from '../sales/CustomerOrders';
import { ReservationsPage } from '../floor/ReservationsPage';

/** Profils réservés au personnel connecté (borne et menu QR liés à l'appareil en E11). */
const STAFF_PROFILES: readonly Profile[] = ['pos', 'waiter', 'admin'];

export type Section =
  | 'catalog'
  | 'floor'
  | 'bar'
  | 'ticket'
  | 'dashboard'
  | 'settings'
  | 'cash'
  | 'kitchen'
  | 'stock'
  | 'purchases'
  | 'customers'
  | 'staff'
  | 'reports'
  | 'planning'
  | 'rooms'
  | 'guests'
  | 'reservations';

/** Écran cuisine dans le menu du personnel : poste choisi dans l'adresse (?station=) */
function StaffKitchen() {
  const [params, setParams] = useSearchParams();
  return (
    <KitchenPage
      station={params.get('station') ?? 'tout'}
      onStation={(slug) => setParams({ station: slug }, { replace: true })}
    />
  );
}

/** Écran cuisine qui tourne seul sur sa tablette appairée (sans PIN) */
function KdsDeviceScreen({ station }: { station: string }) {
  useRealtime(true);
  return <KitchenScreen station={station} />;
}

function KitchenScreen({ station }: { station: string }) {
  const navigate = useNavigate();
  return (
    <KitchenPage
      station={station}
      onStation={(slug) => navigate(`/kds/${slug}`, { replace: true })}
    />
  );
}

/** /kds/:station — tablette cuisine appairée, sinon personnel avec le droit */
export function KdsPage() {
  const { t } = useTranslation();
  const { station = 'tout' } = useParams();
  const title = t('profiles.kds');
  if (loadDevice()?.type === 'kds') {
    return (
      <Layout title={title}>
        <KdsDeviceScreen station={station} />
      </Layout>
    );
  }
  return (
    <RequireAuth title={title}>
      <Layout title={title}>
        <KitchenScreen station={station} />
      </Layout>
    </RequireAuth>
  );
}

/** Écran provisoire d'un profil (rempli dans les étapes E1 à E11). */
export function ProfilePage({ profile, section }: { profile: Profile; section?: Section }) {
  const { t } = useTranslation();
  const { tableToken } = useParams();
  const staff = STAFF_PROFILES.includes(profile);
  const title = t(`profiles.${profile}`);
  const module = useUiStore((s) => s.module);
  // Chaque module n'ouvre que ses écrans : sinon, écran de départ du module
  if (staff && section && !sectionInModule(section, module)) {
    return <Navigate to={`/${profile}/${startSection(module)}`} replace />;
  }
  const page = (
    <Layout title={title} nav={staff}>
      {staff ? (
        <>
          {section === 'catalog' ? (
            <CatalogPage />
          ) : section === 'floor' ? (
            <FloorPage />
          ) : section === 'bar' ? (
            <BarPage />
          ) : section === 'ticket' ? (
            <OrderScreen />
          ) : section === 'dashboard' ? (
            <DashboardPage />
          ) : section === 'settings' ? (
            <SettingsPage />
          ) : section === 'cash' ? (
            <CashPage />
          ) : section === 'stock' ? (
            <StockPage />
          ) : section === 'purchases' ? (
            <PurchasesPage />
          ) : section === 'staff' ? (
            <StaffPage />
          ) : section === 'customers' ? (
            <CustomersPage />
          ) : section === 'reports' ? (
            <ReportsPage />
          ) : section === 'planning' ? (
            <PlanningPage />
          ) : section === 'rooms' ? (
            <RoomsPage />
          ) : section === 'guests' ? (
            <GuestsPage />
          ) : section === 'reservations' ? (
            <ReservationsPage />
          ) : section === 'kitchen' ? (
            <StaffKitchen />
          ) : module === 'stay' ? (
            <HotelHomePage />
          ) : (
            <HomePage />
          )}
        </>
      ) : (
        <p className="text-lg opacity-80">{t('app.tagline')}</p>
      )}
      {tableToken && <p className="text-base">{t('placeholder.table', { table: tableToken })}</p>}
      {!STAFF_PROFILES.includes(profile) && (
        <p className="mt-6 text-base opacity-60">{t('placeholder.comingSoon')}</p>
      )}
      {staff && <ReadyAlerts />}
      {staff && <CustomerOrdersButton />}
    </Layout>
  );
  // L'écran de connexion occupe tout l'écran, sans la coquille (F16.5)
  return staff ? <RequireAuth title={title}>{page}</RequireAuth> : page;
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <Layout title="404">
      <p className="text-xl">{t('errors.notFound')}</p>
    </Layout>
  );
}
