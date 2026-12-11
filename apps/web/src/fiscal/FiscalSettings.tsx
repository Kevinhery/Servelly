/**
 * E13 — Paramètres : rappel quand l'établissement n'a pas de NIF (F15.1).
 * La facture doit porter le NIF ; chaque établissement déclare lui-même à
 * la DGI (régime déclaratif), sans appareil fiscal.
 */
import { useTranslation } from 'react-i18next';
import { useCan } from '../auth/store';
import { cardCls } from '../catalog/ui';
import { useEstablishment } from '../purchases/PurchasesPage';

export function FiscalSettings() {
  const { t } = useTranslation();
  const can = useCan();
  const { data: est } = useEstablishment();
  if (!can('settings.manage') || !est || est.taxId) return null;
  return (
    <section className={`${cardCls} flex flex-col gap-2 p-4`} data-testid="settings-fiscal">
      <h3 className="text-base font-bold">{t('fiscalDevice.title')}</h3>
      <p
        className="text-sm font-semibold text-warning-ink"
        role="alert"
        data-testid="fiscal-no-nif"
      >
        {t('fiscalDevice.noTaxId')}
      </p>
    </section>
  );
}
