import { Wine } from '../components/icons';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../components/PageHeader';
import { useFloor } from './api';
import { QuickSales } from './FloorService';

/** Écran de départ du module Bar (F17.4) : vente comptoir et onglets au nom du client. */
export function BarPage() {
  const { t } = useTranslation();
  const { data: floor, isPending, isError } = useFloor();
  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left" data-testid="bar-page">
      <PageHeader title={t('bar.title')} subtitle={t('bar.hint')} icon={Wine} />
      {isPending && <p className="text-base">{t('catalog.loading')}</p>}
      {isError && <p className="text-base text-danger-ink">{t('errors.internal')}</p>}
      {floor && <QuickSales floor={floor} />}
    </div>
  );
}
