import { useTranslation } from 'react-i18next';
import { useFloor } from './api';
import { QuickSales } from './FloorService';

/** Écran de départ du module Bar (F17.4) : vente comptoir et onglets au nom du client. */
export function BarPage() {
  const { t } = useTranslation();
  const { data: floor, isPending, isError } = useFloor();
  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left" data-testid="bar-page">
      <h2 className="text-2xl font-bold">{t('bar.title')}</h2>
      <p className="text-lg text-muted">{t('bar.hint')}</p>
      {isPending && <p className="text-lg">{t('catalog.loading')}</p>}
      {isError && <p className="text-lg text-red-700 dark:text-red-400">{t('errors.internal')}</p>}
      {floor && <QuickSales floor={floor} />}
    </div>
  );
}
