import type { Profile } from '@restokasa/shared';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { RequireAuth } from '../auth/session';
import { Layout } from '../components/Layout';
import { CatalogPage } from '../catalog/CatalogPage';
import { BarPage } from '../floor/BarPage';
import { FloorPage } from '../floor/FloorPage';
import { OrderScreen } from '../sales/OrderScreen';
import { DashboardPage } from '../payments/DashboardPage';
import { SettingsPage } from '../printing/SettingsPage';
import { CashPage } from '../cash/CashPage';
import { HomePage } from './HomePage';

/** Profils réservés au personnel connecté (les écrans cuisine, borne et menu QR
 * seront liés à l'appareil en E6/E11). */
const STAFF_PROFILES: readonly Profile[] = ['pos', 'waiter', 'admin'];

export type Section = 'catalog' | 'floor' | 'bar' | 'ticket' | 'dashboard' | 'settings' | 'cash';

/** Écran provisoire d'un profil (rempli dans les étapes E1 à E11). */
export function ProfilePage({ profile, section }: { profile: Profile; section?: Section }) {
  const { t } = useTranslation();
  const { station, tableToken } = useParams();
  const staff = STAFF_PROFILES.includes(profile);
  const title = t(`profiles.${profile}`);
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
          ) : (
            <HomePage />
          )}
        </>
      ) : (
        <p className="text-lg opacity-80">{t('app.tagline')}</p>
      )}
      {station && <p className="text-base">{t('placeholder.kdsStation', { station })}</p>}
      {tableToken && <p className="text-base">{t('placeholder.table', { table: tableToken })}</p>}
      {!STAFF_PROFILES.includes(profile) && (
        <p className="mt-6 text-base opacity-60">{t('placeholder.comingSoon')}</p>
      )}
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
