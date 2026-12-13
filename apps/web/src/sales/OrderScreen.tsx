import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { startSection, useUiStore } from '../store';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import {
  formatMoney,
  type CatalogResponse,
  type Combo,
  type Product,
  type ProductItemInput,
  type ComboItemInput,
  type TicketDetail,
} from '@restokasa/shared';
import { LayoutGrid, NotebookPen, Plus, Search, Users } from '../components/icons';
import { useQueryClient } from '@tanstack/react-query';
import { checkoutKey, useCheckout, useCustomers } from '../payments/api';
import { api } from '../api';
import { FamilyIconView } from '../catalog/familyIcons';
import { useCatalog } from '../catalog/api';
import { InHeader } from '../components/HeaderSlot';
import { CheckoutDialog } from '../payments/CheckoutDialog';
import { PaidView } from '../payments/PaidView';
import { inputCls, secondaryBtn, useErrorText } from '../catalog/ui';
import { useFloor } from '../floor/api';
import { ComboDialog, ProductDialog } from './ItemDialog';
import { ticketKey, useSalesMutations, useTicket } from './api';
import { PrintBillButton } from '../printing/PrintButtons';
import { TicketActions } from './TicketActions';
import { BillDiscountDialog, LineDialog } from './TicketEdit';
import { photoSrc } from '../gallery/gallery';

/** Total par devise : « 25 000 FC + 12,00 $ » (règle validée : pas de conversion avant l'encaissement) */
export function formatTotals(net: { CDF: number; USD: number }, locale: string): string {
  const parts: string[] = [];
  if (net.CDF !== 0 || net.USD === 0) parts.push(formatMoney(net.CDF, 'CDF', locale));
  if (net.USD !== 0) parts.push(formatMoney(net.USD, 'USD', locale));
  return parts.join(' + ');
}

const needsDialog = (catalog: CatalogResponse, p: Product) =>
  catalog.variants.some((v) => v.productId === p.id) ||
  catalog.productModifierGroups.some((l) => l.productId === p.id);

/** Prise de commande : grille produits tactile (F2.5) + addition en cours. */
export function OrderScreen() {
  const { ticketId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const { data: catalog } = useCatalog();
  const { data: ticket } = useTicket(ticketId);
  const { addItems, send } = useSalesMutations();
  const [familyId, setFamilyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<{ product?: Product; combo?: Combo } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const title = useTicketTitle(ticket);
  const navigate = useNavigate();
  const start = startSection(useUiStore((s) => s.module));

  // Produit choisi avant l'ouverture (recherche générale, suggestions de l'accueil)
  const location = useLocation();
  const pendingAdd = (location.state as { addProductId?: string } | null)?.addProductId;
  const consumed = useRef(false);
  useEffect(() => {
    if (!pendingAdd || consumed.current || !catalog || !ticket) return;
    consumed.current = true;
    void navigate(location.pathname, { replace: true, state: null });
    const p = catalog.products.find((x) => x.id === pendingAdd && x.available);
    if (p) tapProduct(p);
  }, [pendingAdd, catalog, ticket]);

  const add = async (item: ProductItemInput | ComboItemInput) => {
    setError(null);
    setDialog(null);
    try {
      await addItems.mutateAsync({ id: ticketId, items: [item] });
    } catch (err) {
      setError(errorText(err));
    }
  };

  const tapProduct = (p: Product) => {
    if (!catalog) return;
    if (needsDialog(catalog, p)) setDialog({ product: p });
    else void add({ productId: p.id, quantity: 1 });
  };

  // Code-barres (douchette = clavier + Entrée) ou recherche par nom
  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    const code = search.trim();
    const p = catalog?.products.find((x) => x.available && x.barcode === code);
    if (p) {
      tapProduct(p);
      setSearch('');
    }
  };

  if (!catalog || !ticket) return <p className="text-base">{t('catalog.loading')}</p>;
  // Reste ouvert après le paiement, pour annoncer la monnaie à rendre
  const checkoutDialog = paying && (
    <CheckoutDialog
      ticket={ticket}
      title={title}
      onClose={() => setPaying(false)}
      onDone={() => navigate(`../../${start}`, { relative: 'path' })}
    />
  );
  // Ticket payé = verrouillé : lecture seule, correction par avoir
  if (ticket.status !== 'open' && ticket.status !== 'bill_requested') {
    return (
      <>
        <PaidView ticket={ticket} title={title} />
        {checkoutDialog}
      </>
    );
  }

  const onSend = async (course?: number) => {
    setError(null);
    try {
      await send.mutateAsync({ id: ticket.id, course });
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="flex w-full max-w-7xl flex-col gap-4 pb-16 text-left lg:flex-row lg:pb-0">
      <PhoneTicketBar
        ticket={ticket}
        title={title}
        locale={i18n.language}
        sending={send.isPending}
        onSend={() => void onSend()}
      />
      <section className="flex flex-1 flex-col gap-3">
        {/* Recherche dans la barre du haut (F16.6) : nom ou code-barres (douchette + Entrée) */}
        <InHeader>
          <form onSubmit={submitSearch} className="relative w-full max-w-xl" role="search">
            <Search
              size={20}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
            />
            <input
              className={`${inputCls} rounded-full bg-sunken pl-10`}
              placeholder={t('order.search')}
              aria-label={t('order.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="order-search"
            />
          </form>
        </InHeader>
        <ProductGrid
          catalog={catalog}
          ticket={ticket}
          familyId={familyId}
          setFamilyId={setFamilyId}
          search={search}
          locale={i18n.language}
          onProduct={tapProduct}
          onCombo={(c) => setDialog({ combo: c })}
        />
      </section>
      <TicketPanel
        ticket={ticket}
        locale={i18n.language}
        error={error}
        sending={send.isPending}
        onPay={() => setPaying(true)}
        onSend={onSend}
      />
      {checkoutDialog}
      {dialog?.product && (
        <ProductDialog
          catalog={catalog}
          product={dialog.product}
          locale={i18n.language}
          onAdd={add}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.combo && (
        <ComboDialog
          catalog={catalog}
          combo={dialog.combo}
          locale={i18n.language}
          onAdd={add}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/** Initiales d'un produit sans photo : « Coca-Cola 33 cl » → « CC » */
function initials(name: string): string {
  const words = name.match(/\p{L}+/gu) ?? [name];
  return words
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Grille tactile (F2.5, F16.6) : catégories en cartes avec icône, produits en
 * cartes (photo ou couleur de la famille) ; les ruptures disparaissent (F7.7).
 * Toute la carte est le bouton (cible tactile large).
 */
function ProductGrid({
  catalog,
  ticket,
  familyId,
  setFamilyId,
  search,
  locale,
  onProduct,
  onCombo,
}: {
  catalog: CatalogResponse;
  ticket: TicketDetail;
  familyId: string | null;
  setFamilyId: (id: string | null) => void;
  search: string;
  locale: string;
  onProduct: (p: Product) => void;
  onCombo: (c: Combo) => void;
}) {
  const { t } = useTranslation();
  const tops = catalog.families.filter((f) => !f.parentId);
  const current = catalog.families.find((f) => f.id === familyId) ?? null;
  const topId = current?.parentId ?? current?.id ?? null;
  // Sous-catégories seulement quand une catégorie est choisie
  const subs = topId ? catalog.families.filter((f) => f.parentId === topId) : [];
  const query = search.trim().toLowerCase();

  const inFamily = useMemo(() => {
    if (!current) return () => true;
    const ids = new Set([
      current.id,
      ...catalog.families.filter((f) => f.parentId === current.id).map((f) => f.id),
    ]);
    return (fid: string) => ids.has(fid);
  }, [catalog.families, current]);

  const products = catalog.products.filter(
    (p) =>
      p.available &&
      (query ? p.name.toLowerCase().includes(query) || p.barcode === query : inFamily(p.familyId)),
  );
  const combos = catalog.combos.filter(
    (c) => c.available && (query ? c.name.toLowerCase().includes(query) : inFamily(c.familyId)),
  );
  const colorOf = (fid: string) => catalog.families.find((f) => f.id === fid)?.color ?? '#5B6B70';
  // Quantité déjà dans la commande, par produit ou formule
  const inTicket = new Map<string, number>();
  for (const l of ticket.lines) {
    const key = l.parentLineId ? null : (l.comboId ?? l.productId);
    if (key && l.quantity > 0) inTicket.set(key, (inTicket.get(key) ?? 0) + l.quantity);
  }

  const categoryCard = (
    id: string | null,
    label: string,
    icon: ReactNode,
    selected: boolean,
    testId: string,
  ) => (
    <button
      key={id ?? 'all'}
      type="button"
      aria-pressed={selected}
      data-testid={testId}
      className="flex min-h-16 w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-line bg-surface px-2 text-sm font-semibold text-ink shadow-sm active:scale-95 aria-pressed:border-primary aria-pressed:bg-accent-soft"
      onClick={() => setFamilyId(id)}
    >
      <span className="text-primary-ink">{icon}</span>
      <span className="line-clamp-2 leading-tight">{label}</span>
    </button>
  );

  const card = (opts: {
    key: string;
    testId: string;
    name: string;
    price: string;
    color: string;
    photo: string | null;
    count: number;
    onClick: () => void;
  }) => (
    <button
      key={opts.key}
      type="button"
      data-testid={opts.testId}
      className="relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface text-left shadow-sm transition active:scale-[0.97] hover:border-primary"
      onClick={opts.onClick}
    >
      <span className="relative block aspect-[16/9] w-full" aria-hidden="true">
        {opts.photo ? (
          <img src={photoSrc(opts.photo)} alt="" className="h-full w-full object-cover" />
        ) : (
          <span
            className="flex h-full w-full items-center justify-center text-xl font-extrabold text-white/90"
            style={{ backgroundColor: opts.color }}
          >
            {initials(opts.name)}
          </span>
        )}
        {opts.count > 0 && (
          <span
            className="absolute top-1.5 right-1.5 flex h-7 min-w-7 items-center justify-center rounded-full bg-accent px-2 text-sm font-extrabold text-on-accent shadow"
            title={t('order.inTicket', { count: opts.count })}
          >
            {opts.count}
          </span>
        )}
      </span>
      <span className="flex flex-1 flex-col gap-1 p-2.5">
        <span className="line-clamp-2 text-sm leading-snug font-semibold">{opts.name}</span>
        <span className="mt-auto flex items-center justify-between gap-2">
          <span className="text-sm font-extrabold whitespace-nowrap text-primary-ink">
            {opts.price}
          </span>
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary shadow-sm"
            aria-hidden="true"
          >
            <Plus size={16} />
          </span>
        </span>
      </span>
    </button>
  );

  return (
    <>
      <h2 className="sr-only">{t('order.categories')}</h2>
      <div className="flex gap-2 overflow-x-auto pb-1" data-testid="category-strip">
        {categoryCard(
          null,
          t('order.all'),
          <LayoutGrid size={22} aria-hidden="true" />,
          familyId === null,
          `family-${t('order.all')}`,
        )}
        {tops.map((f) =>
          categoryCard(
            f.id,
            f.name,
            <FamilyIconView icon={f.icon} name={f.name} size={22} />,
            topId === f.id,
            `family-${f.name}`,
          ),
        )}
      </div>
      {subs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {subs.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={familyId === f.id}
              data-testid={`family-${f.name}`}
              className="min-h-12 rounded-full border-2 border-line bg-surface px-4 text-base font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
              onClick={() => setFamilyId(familyId === f.id ? topId : f.id)}
            >
              {f.name}
            </button>
          ))}
        </div>
      )}
      <div
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
        data-testid="product-grid"
      >
        {combos.map((c) =>
          card({
            key: c.id,
            testId: `combo-tile-${c.name}`,
            name: c.name,
            price: formatMoney(c.price, c.currency, locale),
            color: c.color ?? colorOf(c.familyId),
            photo: null,
            count: inTicket.get(c.id) ?? 0,
            onClick: () => onCombo(c),
          }),
        )}
        {products.map((p) =>
          card({
            key: p.id,
            testId: `product-tile-${p.name}`,
            name: p.name,
            price: formatMoney(p.basePrice, p.currency, locale),
            color: p.color ?? colorOf(p.familyId),
            photo: p.photo,
            count: inTicket.get(p.id) ?? 0,
            onClick: () => onProduct(p),
          }),
        )}
      </div>
    </>
  );
}

/**
 * E6 — téléphone du serveur : l'addition est sous les produits ; ce bandeau
 * fixe garde le total et « Envoyer » sous le pouce, sans défiler.
 */
function PhoneTicketBar({
  ticket,
  title,
  locale,
  sending,
  onSend,
}: {
  ticket: TicketDetail;
  title: string;
  locale: string;
  sending: boolean;
  onSend: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="glass-bar fixed inset-x-0 bottom-14 z-20 flex items-center gap-2 border-t border-line px-3 py-2 md:bottom-0 lg:hidden"
      data-testid="phone-ticket-bar"
    >
      <button
        type="button"
        className="flex min-h-10 min-w-0 flex-1 flex-col items-start text-left"
        onClick={() =>
          document
            .querySelector('[data-testid="ticket-panel"]')
            ?.scrollIntoView({ behavior: 'smooth' })
        }
      >
        <span className="truncate text-sm font-bold">{title}</span>
        <span className="text-xs text-muted">
          {formatTotals(ticket.net, locale)} · {t('order.seeTicket')}
        </span>
      </button>
      <button
        type="button"
        className="min-h-12 shrink-0 rounded-xl bg-primary px-4 text-sm font-bold text-on-primary disabled:opacity-50 active:scale-95"
        disabled={ticket.pendingCount === 0 || sending}
        onClick={onSend}
        data-testid="phone-ticket-send"
      >
        {ticket.pendingCount > 0
          ? t('order.send', { count: ticket.pendingCount })
          : t('order.allSent')}
      </button>
    </div>
  );
}

function TicketPanel({
  ticket,
  locale,
  error,
  sending,
  onSend,
  onPay,
}: {
  ticket: TicketDetail;
  locale: string;
  error: string | null;
  sending: boolean;
  onSend: (course?: number) => void;
  onPay: () => void;
}) {
  const { t } = useTranslation();
  const [editLine, setEditLine] = useState<TicketDetail['lines'][number] | null>(null);
  const [billDiscount, setBillDiscount] = useState(false);
  const billDisc = ticket.discounts.find((d) => d.lineId === null);
  // Remise sur l'addition = somme des lignes nettes − total net, par devise
  const linesNet = (c: 'CDF' | 'USD') =>
    ticket.lines.reduce((sum, l) => sum + (l.currency === c ? l.net : 0), 0);
  const billOff = { CDF: linesNet('CDF') - ticket.net.CDF, USD: linesNet('USD') - ticket.net.USD };
  const title = useTicketTitle(ticket);
  const start = startSection(useUiStore((s) => s.module));
  const lines = ticket.lines.filter((l) => !l.parentLineId && l.quantity > 0);
  const children = (id: string) => ticket.lines.filter((l) => l.parentLineId === id);
  // F2.7 — envoi par étapes : un bouton par étape quand plusieurs attendent
  const pendingCourses = [
    ...new Set(lines.filter((l) => l.kitchenStatus === 'pending').map((l) => l.course)),
  ].sort();

  return (
    <aside
      className="flex w-full flex-col gap-3 self-start rounded-3xl border border-line bg-surface p-4 shadow-sm lg:sticky lg:top-24 lg:w-[26rem]"
      data-testid="ticket-panel"
      aria-label={t('order.current')}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-xl font-extrabold">{title}</h2>
          <p className="text-sm text-muted">
            {ticket.number} · {ticket.waiterName}
            {ticket.type === 'table' && ` · ${t('order.covers', { count: ticket.covers })}`}
          </p>
          <span
            className="mt-1 inline-block rounded-full bg-accent-soft px-3 py-0.5 text-sm font-bold text-accent-ink"
            data-testid="ticket-type"
          >
            {t(`order.types.${ticket.type}`)}
          </span>
        </div>
        <Link to={`../../${start}`} relative="path" className={`${secondaryBtn} flex items-center`}>
          {t(start === 'bar' ? 'order.backToBar' : 'order.backToFloor')}
        </Link>
      </div>
      <ul
        className="flex max-h-[40vh] flex-col gap-1 overflow-y-auto border-t border-line pt-2"
        data-testid="ticket-lines"
      >
        {lines.map((l) => (
          <li
            key={l.id}
            className="cursor-pointer rounded-xl px-2 py-2 hover:bg-sunken active:bg-accent-soft"
            data-status={l.kitchenStatus}
            data-testid={`line-${l.name}`}
            onClick={() => setEditLine(l)}
          >
            <div className="flex items-start justify-between gap-2 text-base">
              <span className="flex items-start gap-2">
                <span className="flex h-7 min-w-7 items-center justify-center rounded-lg bg-sunken px-1 text-sm font-extrabold">
                  {l.quantity}
                </span>
                <span>
                  <span className="font-semibold">{l.name}</span>
                  {l.kitchenStatus === 'pending' && (
                    <span className="ml-2 rounded bg-accent px-1 text-xs font-semibold text-on-accent">
                      {t('order.notSent')}
                    </span>
                  )}
                </span>
              </span>
              <span className="font-semibold whitespace-nowrap">
                {formatMoney(l.net, l.currency, locale)}
              </span>
            </div>
            {[...l.modifiers.map((m) => m.name), ...children(l.id).map((c) => c.name)].length >
              0 && (
              <p className="pl-9 text-sm text-muted">
                {[...children(l.id).map((c) => c.name), ...l.modifiers.map((m) => m.name)].join(
                  ', ',
                )}
              </p>
            )}
            {l.comment && <p className="pl-9 text-sm text-muted italic">« {l.comment} »</p>}
            {l.discount > 0 && (
              <p className="pl-9 text-sm text-success-ink">
                {l.discount === l.gross
                  ? t('order.edit.offered')
                  : `− ${formatMoney(l.discount, l.currency, locale)}`}
              </p>
            )}
            {l.course > 1 && (
              <p className="pl-9 text-sm text-muted">{t(`order.courses.${l.course}`)}</p>
            )}
          </li>
        ))}
        {lines.length === 0 && <li className="py-6 text-center text-muted">{t('order.empty')}</li>}
      </ul>
      <TicketNote ticket={ticket} />
      <TicketCustomer ticket={ticket} />

      <div className="flex flex-col gap-1 border-t border-line pt-3 text-base">
        <h3 className="text-base font-semibold text-muted">{t('order.summary')}</h3>
        {(ticket.discount.CDF !== 0 || ticket.discount.USD !== 0) && (
          <>
            <div className="flex justify-between">
              <span className="text-muted">{t('order.subtotal')}</span>
              <span>{formatTotals(ticket.gross, locale)}</span>
            </div>
            <div className="flex justify-between text-danger-ink">
              <span>{t('order.discounts')}</span>
              <span>− {formatTotals(ticket.discount, locale)}</span>
            </div>
          </>
        )}
        {billDisc && (
          <button
            type="button"
            className="flex justify-between text-left text-success-ink"
            onClick={() => setBillDiscount(true)}
            data-testid="bill-discount-line"
          >
            <span>
              {t('order.edit.billDiscount')} · {billDisc.reason}
            </span>
            <span>− {formatTotals(billOff, locale)}</span>
          </button>
        )}
        <div className="flex items-baseline justify-between pt-1">
          <span className="text-lg font-bold">{t('order.total')}</span>
          <span className="text-xl font-extrabold" data-testid="ticket-total">
            {formatTotals(ticket.net, locale)}
          </span>
        </div>
        <ToPay ticket={ticket} locale={locale} />
      </div>
      {error && (
        <p role="alert" className="text-base text-danger-ink">
          {error}
        </p>
      )}
      {pendingCourses.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {pendingCourses.map((c) => (
            <button
              key={c}
              type="button"
              className={`${secondaryBtn} flex-1`}
              disabled={sending}
              onClick={() => onSend(c)}
              data-testid={`ticket-send-course-${c}`}
            >
              {t('order.sendCourse', { course: t(`order.courses.${c}`) })}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="min-h-12 rounded-xl border-2 border-primary-ink bg-surface px-5 text-base font-bold text-primary-ink transition-colors hover:bg-sunken disabled:border-line disabled:text-muted active:scale-95"
        disabled={ticket.pendingCount === 0 || sending}
        onClick={() => onSend()}
        data-testid="ticket-send"
      >
        {ticket.pendingCount > 0
          ? t('order.send', { count: ticket.pendingCount })
          : t('order.allSent')}
      </button>
      {/* F3.1 — encaisser l'addition (les articles non envoyés restent à envoyer) */}
      <button
        type="button"
        className="min-h-12 rounded-xl bg-primary px-5 text-base font-bold text-on-primary shadow-sm hover:bg-primary-hover active:scale-95"
        onClick={onPay}
        data-testid="ticket-pay"
      >
        {t('pay.open')}
      </button>
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <h3 className="text-base font-semibold text-muted">{t('order.moreActions')}</h3>
        <TicketActions ticket={ticket} />
        <PrintBillButton ticketId={ticket.id} />
        {!billDisc && (
          <button
            type="button"
            className={`${secondaryBtn} text-base`}
            onClick={() => setBillDiscount(true)}
            data-testid="ticket-bill-discount"
          >
            {t('order.edit.billDiscount')}
          </button>
        )}
      </div>
      {editLine && (
        <LineDialog
          ticket={ticket}
          line={ticket.lines.find((l) => l.id === editLine.id) ?? editLine}
          onClose={() => setEditLine(null)}
        />
      )}
      {billDiscount && (
        <BillDiscountDialog ticket={ticket} onClose={() => setBillDiscount(false)} />
      )}
    </aside>
  );
}

/** E9 (règle 10) — client rattaché à l'addition (historique ; fidélité plus tard) */
function TicketCustomer({ ticket }: { ticket: TicketDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const { data: customers = [] } = useCustomers();
  const [error, setError] = useState<string | null>(null);
  if (customers.length === 0 && !ticket.customerId) return null;
  const change = async (customerId: string) => {
    setError(null);
    try {
      await api(`/api/tickets/${ticket.id}/customer`, {
        method: 'POST',
        body: { customerId: customerId || null },
      });
      void qc.invalidateQueries({ queryKey: ticketKey(ticket.id) });
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <label className="relative">
        <span className="sr-only">{t('order.customer')}</span>
        <Users
          size={18}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted"
        />
        <select
          className={`${inputCls} bg-sunken pr-10 text-base`}
          value={ticket.customerId ?? ''}
          onChange={(e) => void change(e.target.value)}
          data-testid="ticket-customer"
        >
          <option value="">{t('order.noCustomer')}</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.company ? ` · ${c.company}` : ''}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/** F16.6 — note libre de l'addition, enregistrée en quittant le champ ou avec Entrée. */
function TicketNote({ ticket }: { ticket: TicketDetail }) {
  const { t } = useTranslation();
  const { note } = useSalesMutations();
  const errorText = useErrorText();
  const [value, setValue] = useState(ticket.note ?? '');
  const [error, setError] = useState<string | null>(null);
  // Note changée depuis un autre écran : on suit la valeur du serveur
  useEffect(() => setValue(ticket.note ?? ''), [ticket.note]);
  const save = async () => {
    if (value.trim() === (ticket.note ?? '')) return;
    setError(null);
    try {
      await note.mutateAsync({ id: ticket.id, body: { note: value } });
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <label className="relative">
        <span className="sr-only">{t('order.note')}</span>
        <NotebookPen
          size={18}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted"
        />
        <input
          className={`${inputCls} bg-sunken pr-10 text-base`}
          placeholder={t('order.notePlaceholder')}
          maxLength={200}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          data-testid="ticket-note"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Reste à payer dans les deux devises, calculé par le serveur au taux du jour
 * (arrondi vers le haut, règle validée) : aucune conversion côté écran.
 */
function ToPay({ ticket, locale }: { ticket: TicketDetail; locale: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data } = useCheckout(ticket.id);
  // Le total a changé : on redemande le reste à payer
  useEffect(() => {
    void client.invalidateQueries({ queryKey: checkoutKey(ticket.id) });
  }, [client, ticket.id, ticket.net.CDF, ticket.net.USD]);
  if (!data?.rateScaled || data.settled) return null;
  return (
    <p className="flex justify-between text-sm text-muted" data-testid="ticket-to-pay">
      <span>{t('order.toPay')}</span>
      <span>
        {formatMoney(data.remaining.CDF, 'CDF', locale)} ·{' '}
        {t('order.equivalent', { amount: formatMoney(data.remaining.USD, 'USD', locale) })}
      </span>
    </p>
  );
}

/** Titre de l'addition : « Table 4 », « Onglet Papa Jean », « Comptoir » */
export function useTicketTitle(
  ticket: Pick<TicketDetail, 'type' | 'tableId' | 'tabName'> | undefined,
): string {
  const { t } = useTranslation();
  const { data: floor } = useFloor();
  if (!ticket) return '';
  const tableName = floor?.tables.find((tb) => tb.id === ticket.tableId)?.name;
  return ticket.type === 'table'
    ? t('order.tableTitle', { name: tableName ?? '' })
    : ticket.type === 'tab'
      ? t('order.tabTitle', { name: ticket.tabName })
      : ticket.type === 'kiosk'
        ? t('customerOrders.kiosk', { label: ticket.tabName ?? '' })
        : t('order.counterTitle');
}
