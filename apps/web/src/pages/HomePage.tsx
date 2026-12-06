import { useMutation } from '@tanstack/react-query';
import {
  Ban,
  Banknote,
  ChartSpline,
  CreditCard,
  Flame,
  LayoutGrid,
  Plus,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Timer,
  Trophy,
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
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { PageHeader } from '../components/PageHeader';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import {
  auditVerifyResponseSchema,
  type PAYMENT_METHOD_VALUES,
  formatMoney,
  type CatalogResponse,
  type PermissionKey,
  type Product,
} from '@restokasa/shared';
import { useState } from 'react';
import { api, ApiError } from '../api';
import { withApproval } from '../auth/approval';
import { useAuthStore, useCan } from '../auth/store';
import { useCatalog } from '../catalog/api';
import { FamilyIconView } from '../catalog/familyIcons';
import { primaryBtn } from '../catalog/ui';
import { AreaChart, Donut } from '../components/charts';
import { useDashboard, useHomePayments, useSuggestions } from '../payments/api';
import { formatRate } from '../payments/format';
import { RateWidget } from '../payments/RateWidget';
import { NewOrderDialog } from '../sales/NewOrder';
import { formatTotals } from '../sales/OrderScreen';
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

/** Couleur de chaque moyen de paiement dans les graphiques (jetons du thème) */
const METHOD_STYLE: Record<
  (typeof PAYMENT_METHOD_VALUES)[number],
  { color: string; icon: LucideIcon }
> = {
  cash: { color: 'var(--sv-success)', icon: Banknote },
  mobile_money: { color: 'var(--sv-accent)', icon: Smartphone },
  card: { color: 'var(--sv-primary-ink)', icon: CreditCard },
  cheque: { color: 'var(--color-tile-indigo)', icon: Wallet },
  voucher: { color: 'var(--color-tile-violet)', icon: Sparkles },
  credit: { color: 'var(--color-tile-rose)', icon: Ban },
};

/** Initiales d'un produit sans photo : « Coca-Cola 33 cl » → « CC » */
function initials(name: string): string {
  return (name.match(/\p{L}+/gu) ?? [name])
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

function productColor(catalog: CatalogResponse, p: Product): string {
  return p.color ?? catalog.families.find((f) => f.id === p.familyId)?.color ?? '#5B6B70';
}

/** Bloc de l'accueil : carte « verre » avec titre et pictogramme. */
function Block({
  title,
  icon: Icon,
  aside,
  children,
  className = '',
  testId,
  index = 0,
}: {
  title: string;
  icon: LucideIcon;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  testId: string;
  index?: number;
}) {
  return (
    <section
      className={`glass-card fx-rise flex flex-col gap-4 rounded-3xl p-5 ${className}`}
      style={{ '--i': index } as CSSProperties}
      data-testid={testId}
    >
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
          <Icon size={22} aria-hidden="true" />
        </span>
        <h3 className="flex-1 text-xl font-extrabold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Carte produit de l'accueil : toute la carte ouvre une nouvelle commande. */
function ProductCard({
  catalog,
  product,
  locale,
  onAdd,
  index,
}: {
  catalog: CatalogResponse;
  product: Product;
  locale: string;
  onAdd: (p: Product) => void;
  index: number;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => onAdd(product)}
      data-testid={`home-product-${product.name}`}
      className="fx-rise fx-lift flex flex-col overflow-hidden rounded-2xl border border-line bg-surface text-left shadow-sm active:scale-95"
      style={{ '--i': index } as CSSProperties}
    >
      <span className="relative block aspect-[4/3] w-full overflow-hidden">
        {product.photo ? (
          <img src={product.photo} alt="" className="h-full w-full object-cover" />
        ) : (
          <span
            className="flex h-full w-full items-center justify-center text-3xl font-extrabold text-white/90"
            style={{ backgroundColor: productColor(catalog, product) }}
          >
            {initials(product.name)}
          </span>
        )}
        {product.featured && (
          <span className="absolute top-2 left-2 rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-on-accent">
            {t('homeV2.dayDish')}
          </span>
        )}
      </span>
      <span className="flex flex-1 flex-col gap-2 p-3">
        <span className="line-clamp-2 text-base leading-snug font-semibold">{product.name}</span>
        <span className="text-lg font-extrabold text-primary-ink">
          {formatMoney(product.basePrice, product.currency, locale)}
        </span>
        <span className="mt-auto flex min-h-10 items-center justify-center gap-1 rounded-full bg-primary text-sm font-bold text-on-primary">
          <Plus size={16} aria-hidden="true" />
          {t('homeV2.add')}
        </span>
      </span>
    </button>
  );
}

/** Catégories (cartes à icône), sous-catégories en petits boutons, produits. */
function CategoriesBlock({
  catalog,
  locale,
  onAdd,
}: {
  catalog: CatalogResponse;
  locale: string;
  onAdd: (p: Product) => void;
}) {
  const { t } = useTranslation();
  const [familyId, setFamilyId] = useState<string | null>(null);
  const [subId, setSubId] = useState<string | null>(null);
  const tops = catalog.families.filter((f) => !f.parentId);
  const subs = familyId ? catalog.families.filter((f) => f.parentId === familyId) : [];
  const shown = familyId
    ? catalog.products.filter(
        (p) =>
          p.available &&
          (subId
            ? p.familyId === subId
            : p.familyId === familyId || subs.some((s) => s.id === p.familyId)),
      )
    : [];
  const card =
    'flex min-h-24 min-w-24 shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border-2 px-3 text-base font-semibold transition-colors ' +
    'border-line bg-surface hover:border-primary aria-pressed:border-accent aria-pressed:bg-accent-soft';
  const chip =
    'min-h-10 shrink-0 rounded-full border border-line bg-surface px-4 text-sm font-semibold transition-colors ' +
    'aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary';
  return (
    <Block title={t('homeV2.categories')} icon={LayoutGrid} testId="home-categories" index={1}>
      <div className="flex gap-3 overflow-x-auto pb-1">
        <button
          type="button"
          className={card}
          aria-pressed={familyId === null}
          onClick={() => {
            setFamilyId(null);
            setSubId(null);
          }}
          data-testid="home-family-all"
        >
          <LayoutGrid size={28} aria-hidden="true" />
          {t('order.all')}
        </button>
        {tops.map((f) => (
          <button
            key={f.id}
            type="button"
            className={card}
            aria-pressed={familyId === f.id}
            onClick={() => {
              setFamilyId(f.id);
              setSubId(null);
            }}
            data-testid={`home-family-${f.name}`}
          >
            <FamilyIconView icon={f.icon} size={28} />
            {f.name}
          </button>
        ))}
      </div>
      {subs.length > 0 && (
        <div
          className="flex gap-2 overflow-x-auto"
          role="group"
          aria-label={t('homeV2.subcategories')}
        >
          <button
            type="button"
            className={chip}
            aria-pressed={subId === null}
            onClick={() => setSubId(null)}
          >
            {t('order.all')}
          </button>
          {subs.map((s) => (
            <button
              key={s.id}
              type="button"
              className={chip}
              aria-pressed={subId === s.id}
              onClick={() => setSubId(s.id)}
              data-testid={`home-sub-${s.name}`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      {familyId && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
          {shown.map((p, i) => (
            <ProductCard
              key={p.id}
              catalog={catalog}
              product={p}
              locale={locale}
              onAdd={onAdd}
              index={i}
            />
          ))}
        </div>
      )}
    </Block>
  );
}

function SuggestionsBlock({
  catalog,
  locale,
  onAdd,
}: {
  catalog: CatalogResponse;
  locale: string;
  onAdd: (p: Product) => void;
}) {
  const { t } = useTranslation();
  const { data } = useSuggestions(true);
  const products = useMemo(() => {
    const byId = new Map(catalog.products.filter((p) => p.available).map((p) => [p.id, p]));
    const picked = (data?.productIds ?? [])
      .map((id) => byId.get(id))
      .filter((p): p is Product => !!p);
    // Pas encore de ventes : les premiers produits de la carte
    return picked.length > 0 ? picked : [...byId.values()].slice(0, 8);
  }, [catalog, data]);
  const source =
    data?.source === 'featured' ? 'featured' : data?.productIds.length ? 'bestsellers' : 'menu';
  return (
    <Block
      title={t('homeV2.suggestions')}
      icon={Sparkles}
      testId="home-suggestions"
      index={2}
      aside={
        <span
          className="rounded-full bg-sunken px-3 py-1 text-sm font-semibold text-muted"
          data-testid="suggestions-source"
        >
          {t(`homeV2.source.${source}`)}
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
        {products.map((p, i) => (
          <ProductCard
            key={p.id}
            catalog={catalog}
            product={p}
            locale={locale}
            onAdd={onAdd}
            index={i}
          />
        ))}
      </div>
    </Block>
  );
}

/** Rapports en temps réel, meilleures ventes et expérience client (droit report.view). */
function ReportBlocks({ locale }: { locale: string }) {
  const { t } = useTranslation();
  const { data: d } = useDashboard();
  if (!d) return null;
  // Service de 6 h à 23 h
  const hours = d.hourlyCdf.slice(6, 24);
  const maxTop = Math.max(1, ...d.topProducts.map((p) => p.quantity));
  return (
    <>
      <Block
        title={t('homeV2.live')}
        icon={ChartSpline}
        testId="home-live"
        className="lg:col-span-2"
        index={3}
        aside={
          <span className="flex items-center gap-2 text-sm font-semibold text-success-ink">
            <span className="h-2 w-2 animate-pulse rounded-full bg-success" aria-hidden />
            {t('homeV2.liveBadge')}
          </span>
        }
      >
        <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
          <div className="flex flex-col">
            <span className="text-sm font-medium text-muted">{t('dash.revenue')}</span>
            <strong className="text-3xl font-extrabold" data-testid="dash-revenue">
              {formatTotals(d.revenue, locale)}
            </strong>
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-medium text-muted">{t('dash.tickets')}</span>
            <strong className="text-2xl font-extrabold">{d.tickets}</strong>
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-medium text-muted">
              {t('dash.open', { count: d.openTickets })}
            </span>
            <strong className="text-2xl font-extrabold">
              {formatTotals(d.openAmount, locale)}
            </strong>
          </div>
        </div>
        <AreaChart
          values={hours}
          labels={['6 h', '9 h', '12 h', '15 h', '18 h', '21 h', '23 h']}
          ariaLabel={t('homeV2.hourly')}
        />
      </Block>

      <Block title={t('homeV2.experience')} icon={Timer} testId="home-experience" index={4}>
        <dl className="grid grid-cols-1 gap-3">
          {[
            { k: 'average', v: formatMoney(d.averageTicketCdf, 'CDF', locale) },
            {
              k: 'tableTime',
              v:
                d.averageTableMinutes === null
                  ? '—'
                  : t('homeV2.minutes', { count: d.averageTableMinutes }),
            },
            { k: 'covers', v: String(d.covers) },
          ].map((x) => (
            <div
              key={x.k}
              className="flex items-center justify-between rounded-2xl bg-sunken px-4 py-3"
            >
              <dt className="text-base font-medium text-muted">{t(`homeV2.exp.${x.k}`)}</dt>
              <dd className="text-xl font-extrabold" data-testid={`exp-${x.k}`}>
                {x.v}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted">{t('homeV2.reviewsLater')}</p>
      </Block>

      <Block
        title={t('homeV2.best')}
        icon={Trophy}
        testId="home-best"
        className="lg:col-span-2"
        index={5}
      >
        {d.topProducts.length === 0 ? (
          <p className="text-base text-muted">{t('homeV2.noSales')}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {d.topProducts.map((p, i) => (
              <li
                key={p.productId}
                className="flex items-center gap-3"
                data-testid={`best-${p.name}`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-extrabold ${
                    i === 0 ? 'bg-accent text-on-accent' : 'bg-sunken text-muted'
                  }`}
                >
                  {i === 0 ? <Flame size={18} aria-hidden="true" /> : i + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex justify-between gap-2 text-base font-semibold">
                    <span className="truncate">{p.name}</span>
                    <span className="text-muted">{t('homeV2.sold', { count: p.quantity })}</span>
                  </span>
                  <span className="h-2 overflow-hidden rounded-full bg-sunken">
                    <span
                      className="block h-full rounded-full bg-primary-ink transition-[width] duration-700"
                      style={{ width: `${(p.quantity / maxTop) * 100}%` }}
                    />
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </Block>
    </>
  );
}

/** Paiement sécurisé : encaissements du jour par moyen, taux, journal scellé. */
function PaymentsBlock({
  locale,
  verifyButton,
  notice,
}: {
  locale: string;
  verifyButton: ReactNode;
  notice: ReactNode;
}) {
  const { t } = useTranslation();
  const { data } = useHomePayments(true);
  const segments = (data?.byMethod ?? []).map((m) => ({
    key: m.method,
    value: m.inCdf,
    color: METHOD_STYLE[m.method].color,
  }));
  return (
    <Block title={t('homeV2.secure')} icon={ShieldCheck} testId="home-secure" index={6}>
      <div className="flex flex-wrap items-center gap-4">
        <Donut segments={segments} size={112} center={String(data?.payments ?? 0)} />
        <ul className="flex min-w-48 flex-1 flex-col gap-2" data-testid="secure-methods">
          {(data?.byMethod ?? []).length === 0 && (
            <li className="text-base text-muted">{t('homeV2.noPayments')}</li>
          )}
          {data?.byMethod.map((m) => {
            const style = METHOD_STYLE[m.method];
            return (
              <li key={m.method} className="flex items-center gap-2 text-base">
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: style.color }}
                  aria-hidden
                />
                <style.icon size={18} aria-hidden="true" className="text-muted" />
                <span className="flex-1 font-medium">{t(`pay.methods.${m.method}`)}</span>
                <span className="font-bold whitespace-nowrap">
                  {formatTotals(m.amount, locale)}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
      {data?.rateScaled != null && (
        <p className="text-sm text-muted">
          {t('homeV2.rateUsed', { rate: formatRate(data.rateScaled, locale) })}
        </p>
      )}
      <div className="flex flex-col gap-3 rounded-2xl bg-success-soft px-4 py-3">
        <span className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck size={22} aria-hidden="true" className="shrink-0 text-success-ink" />
          {t('homeV2.sealed')}
        </span>
        {verifyButton}
      </div>
      {notice}
    </Block>
  );
}

/**
 * Accueil (F1.1, F16.6) d'après la maquette : accès rapides, catégories,
 * suggestions, rapports en temps réel, meilleures ventes et expérience client,
 * paiement sécurisé. Chaque bloc suit les droits de la personne ; l'interface
 * ne fait que masquer, chaque route serveur vérifie le droit de son côté.
 */
export function HomePage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const can = useCan();
  const module = useUiStore((s) => s.module);
  const { effects, setEffects } = useUiStore();
  const navigate = useNavigate();
  const name = useAuthStore((s) => s.session?.user.name ?? '');
  const { data: catalog } = useCatalog();
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ productId?: string } | null>(null);

  // Action protégée : « Vérifier le journal » (droit audit.verify).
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
  const sell = can('pos.sell');
  const reports = can('report.view');
  const payments = can('payment.take') || reports;
  const onAdd = (p: Product) => setAdding({ productId: p.id });

  const verifyButton = (
    <button
      type="button"
      data-testid="verify-audit"
      className="min-h-11 rounded-xl border-2 border-line-strong bg-surface px-4 text-base font-semibold"
      disabled={verify.isPending}
      onClick={() => {
        setNotice(null);
        verify.mutate();
      }}
    >
      {can('audit.verify') ? t('audit.verify') : `🔒 ${t('audit.verify')}`}
    </button>
  );
  const noticeEl = notice && (
    <p role="status" className="text-base" data-testid="home-notice">
      {notice}
    </p>
  );
  const today = new Date().toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div className="fx-aurora -m-4 flex w-[calc(100%+2rem)] max-w-none flex-col gap-5 p-4 text-left lg:-m-6 lg:w-[calc(100%+3rem)] lg:p-6">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
        <PageHeader
          title={t('home.hello', { name })}
          subtitle={today.charAt(0).toUpperCase() + today.slice(1)}
          icon={House}
          actions={
            sell && (
              <button
                type="button"
                className={primaryBtn}
                onClick={() => setAdding({})}
                data-testid="home-new-order"
              >
                <span className="flex items-center gap-2">
                  <Plus size={20} aria-hidden="true" />
                  {t('newOrder.title')}
                </span>
              </button>
            )
          }
        />
        <RateWidget />

        {/* Accès rapides : petits boutons vers les écrans permis */}
        <nav aria-label={t('home.menu')} className="fx-rise flex flex-wrap gap-2">
          {tiles.map((tile) => (
            <button
              key={tile.id}
              type="button"
              data-testid={`tile-${tile.id}`}
              className="glass-card fx-lift flex min-h-12 items-center gap-2 rounded-full py-1 pr-4 pl-1 text-base font-semibold active:scale-95"
              onClick={() =>
                tile.to
                  ? navigate(tile.to === 'start' ? startSection(module) : tile.to)
                  : setNotice(t('placeholder.comingSoon'))
              }
            >
              <span
                className={`${tile.color} flex h-10 w-10 items-center justify-center rounded-full text-white`}
              >
                <tile.icon size={20} aria-hidden="true" />
              </span>
              {t(`home.tiles.${tile.id}`)}
            </button>
          ))}
        </nav>

        {sell && catalog && (
          <>
            <CategoriesBlock catalog={catalog} locale={locale} onAdd={onAdd} />
            <SuggestionsBlock catalog={catalog} locale={locale} onAdd={onAdd} />
          </>
        )}

        {(reports || payments) && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {reports && <ReportBlocks locale={locale} />}
            {payments && (
              <PaymentsBlock locale={locale} verifyButton={verifyButton} notice={noticeEl} />
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4">
          {!payments && (
            <>
              {verifyButton}
              {noticeEl}
            </>
          )}
          {/* F16.6 — effets visuels : légers sur les petites machines */}
          <label className="ml-auto flex items-center gap-2 text-sm font-medium text-muted">
            {t('homeV2.effects')}
            <select
              className="min-h-10 rounded-xl border border-line bg-surface px-2 text-sm text-ink"
              value={effects}
              onChange={(e) => setEffects(e.target.value as typeof effects)}
              data-testid="effects-select"
            >
              {(['auto', 'full', 'light'] as const).map((v) => (
                <option key={v} value={v}>
                  {t(`homeV2.fx.${v}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {adding && <NewOrderDialog productId={adding.productId} onClose={() => setAdding(null)} />}
    </div>
  );
}
