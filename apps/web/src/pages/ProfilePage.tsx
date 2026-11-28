import type { Profile } from '@restokasa/shared';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { Layout } from '../components/Layout';

/** Écran provisoire d'un profil (rempli dans les étapes E1 à E11). */
export function ProfilePage({ profile }: { profile: Profile }) {
  const { t } = useTranslation();
  const { station, tableToken } = useParams();
  return (
    <Layout title={t(`profiles.${profile}`)}>
      <p className="text-5xl font-bold" data-testid="app-title">
        {t('app.name')}
      </p>
      <p className="text-xl opacity-80">{t('app.tagline')}</p>
      {station && <p className="text-lg">{t('placeholder.kdsStation', { station })}</p>}
      {tableToken && <p className="text-lg">{t('placeholder.table', { table: tableToken })}</p>}
      <p className="mt-6 text-base opacity-60">{t('placeholder.comingSoon')}</p>
    </Layout>
  );
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <Layout title="404">
      <p className="text-2xl">{t('errors.notFound')}</p>
    </Layout>
  );
}
