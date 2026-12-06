import { useMutation } from '@tanstack/react-query';
import {
  Ban,
  BarChart3,
  Boxes,
  ChefHat,
  House,
  ListChecks,
  Settings,
  ShoppingBasket,
  UserCog,
  Vault,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { auditVerifyResponseSchema, type PermissionKey } from '@restokasa/shared';
import { api, ApiError } from '../api';
import { withApproval } from '../auth/approval';
import { useAuthStore, useCan } from '../auth/store';
import { RateWidget } from '../payments/RateWidget';
import { startSection, useUiStore } from '../store';

/** Tuiles de l'écran d'accueil (F1.1), chacune liée au droit qui l'affiche. */
export const HOME_TILES: ReadonlyArray<{
  id: string;
  permission: PermissionKey;
  color: string;
  icon: LucideIcon;
  /** Écran déjà disponible (chemin relatif au profil) */
  to?: string;
}> = [
  { id: 'sale', permission: 'pos.sell', color: 'bg-primary', icon: ShoppingBasket, to: 'start' },
  { id: 'payment', permission: 'payment.take', color: 'bg-success', icon: Wallet, to: 'start' },
  { id: 'kitchen', permission: 'kitchen.view', color: 'bg-tile-rose', icon: ChefHat },
  { id: 'cashClose', permission: 'cash.close', color: 'bg-tile-teal', icon: Vault },
  {
    id: 'reports',
    permission: 'report.view',
    color: 'bg-tile-indigo',
    icon: BarChart3,
    to: 'dashboard',
  },
  {
    id: 'catalog',
    permission: 'catalog.manage',
    color: 'bg-tile-amber',
    icon: ListChecks,
    to: 'catalog',
  },
  {
    id: 'availability',
    permission: 'product.availability',
    color: 'bg-danger',
    icon: Ban,
    to: 'catalog?tab=availability',
  },
  { id: 'stock', permission: 'stock.manage', color: 'bg-tile-lime', icon: Boxes },
  { id: 'users', permission: 'users.manage', color: 'bg-tile-violet', icon: UserCog },
  { id: 'settings', permission: 'settings.manage', color: 'bg-brand-slate', icon: Settings },
];

/**
 * Accueil en tuiles filtrées par droits (F1.1). L'interface ne fait que
 * masquer : chaque route serveur vérifie le droit de son côté.
 */
export function HomePage() {
  const { t } = useTranslation();
  const can = useCan();
  const module = useUiStore((s) => s.module);
  const navigate = useNavigate();
  const name = useAuthStore((s) => s.session?.user.name ?? '');
  const [notice, setNotice] = useState<string | null>(null);

  // Action protégée de démonstration : « Vérifier le journal » (droit audit.verify).
  // Sans le droit, la fenêtre « Validation responsable » s'ouvre (F12.3).
  const verify = useMutation({
    mutationFn: () =>
      withApproval(async (approvalToken) =>
        auditVerifyResponseSchema.parse(
          await api('/api/admin/audit/verify', approvalToken ? { approvalToken } : {}),
        ),
      ),
    onSuccess: (result) => {
      if (!result) return setNotice(t('approval.cancelled'));
      setNotice(
        result.ok
          ? t('audit.ok', { count: result.checked })
          : t('audit.broken', { station: result.brokenAt?.stationId, seq: result.brokenAt?.seq }),
      );
    },
    onError: (err) => setNotice(err instanceof ApiError ? t(err.messageKey) : t('errors.internal')),
  });

  const tiles = HOME_TILES.filter((tile) => can(tile.permission));

  return (
    <div className="flex w-full max-w-5xl flex-col gap-6">
      <PageHeader title={t('home.hello', { name })} icon={House} />
      <RateWidget />
      <nav
        aria-label={t('home.menu')}
        className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
      >
        {tiles.map((tile) => (
          <button
            key={tile.id}
            type="button"
            data-testid={`tile-${tile.id}`}
            className={`${tile.color} flex min-h-32 flex-col items-start justify-between gap-3 rounded-2xl p-5 text-left text-xl font-bold text-white shadow-sm active:scale-95`}
            onClick={() =>
              tile.to
                ? navigate(tile.to === 'start' ? startSection(module) : tile.to)
                : setNotice(t('placeholder.comingSoon'))
            }
          >
            <tile.icon size={30} aria-hidden="true" />
            {t(`home.tiles.${tile.id}`)}
          </button>
        ))}
      </nav>

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          data-testid="verify-audit"
          className="min-h-12 rounded-xl border-2 border-line-strong bg-surface px-5 text-lg font-semibold"
          disabled={verify.isPending}
          onClick={() => {
            setNotice(null);
            verify.mutate();
          }}
        >
          {can('audit.verify') ? t('audit.verify') : `🔒 ${t('audit.verify')}`}
        </button>
        {notice && (
          <p role="status" className="text-lg" data-testid="home-notice">
            {notice}
          </p>
        )}
      </div>
    </div>
  );
}
