import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { startSection, useUiStore } from '../store';
import { Link, useNavigate, useParams } from 'react-router';
import {
  formatMoney,
  type CatalogResponse,
  type Combo,
  type Product,
  type ProductItemInput,
  type ComboItemInput,
  type TicketDetail,
} from '@restokasa/shared';
import { Search } from 'lucide-react';
import { useCatalog } from '../catalog/api';
import { InHeader } from '../components/HeaderSlot';
import { CheckoutDialog } from '../payments/CheckoutDialog';
import { PaidView } from '../payments/PaidView';
import { inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { useFloor } from '../floor/api';
import { ComboDialog, ProductDialog } from './ItemDialog';
import { useSalesMutations, useTicket } from './api';
import { TicketActions } from './TicketActions';
import { BillDiscountDialog, LineDialog } from './TicketEdit';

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

  if (!catalog || !ticket) return <p className="text-lg">{t('catalog.loading')}</p>;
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

  return (
    <div className="flex w-full max-w-7xl flex-col gap-4 text-left lg:flex-row">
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
        onSend={async (course?: number) => {
          setError(null);
          try {
            await send.mutateAsync({ id: ticket.id, course });
          } catch (err) {
            setError(errorText(err));
          }
        }}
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

/** Grille tactile : familles colorées, sous-familles, recherche ; les ruptures disparaissent (F7.7). */
function ProductGrid({
  catalog,
  familyId,
  setFamilyId,
  search,
  locale,
  onProduct,
  onCombo,
}: {
  catalog: CatalogResponse;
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
  const subs = catalog.families.filter((f) => f.parentId === topId);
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

  const chip = (id: string | null, label: string, color: string, selected: boolean) => (
    <button
      key={id ?? 'all'}
      type="button"
      aria-pressed={selected}
      data-testid={`family-${label}`}
      className="min-h-12 rounded-xl border-2 px-4 text-lg font-semibold aria-pressed:text-on-primary"
      style={{ borderColor: color, backgroundColor: selected ? color : undefined }}
      onClick={() => setFamilyId(id)}
    >
      {label}
    </button>
  );

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {chip(null, t('order.all'), '#5B6B70', familyId === null)}
        {tops.map((f) => chip(f.id, f.name, f.color, topId === f.id && current?.id === f.id))}
      </div>
      {subs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {subs.map((f) => chip(f.id, f.name, f.color, familyId === f.id))}
        </div>
      )}
      <div
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4"
        data-testid="product-grid"
      >
        {combos.map((c) => (
          <button
            key={c.id}
            type="button"
            data-testid={`combo-tile-${c.name}`}
            className="flex min-h-24 flex-col items-center justify-center rounded-2xl p-3 text-center text-lg font-semibold text-white shadow active:scale-95"
            style={{ backgroundColor: c.color ?? colorOf(c.familyId) }}
            onClick={() => onCombo(c)}
          >
            <span>{c.name}</span>
            <span className="text-base font-normal">
              {formatMoney(c.price, c.currency, locale)}
            </span>
          </button>
        ))}
        {products.map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid={`product-tile-${p.name}`}
            className="relative flex min-h-24 flex-col items-center justify-center overflow-hidden rounded-2xl p-3 text-center text-lg font-semibold text-white shadow active:scale-95"
            style={{ backgroundColor: p.color ?? colorOf(p.familyId) }}
            onClick={() => onProduct(p)}
          >
            {p.photo && (
              <img
                src={p.photo}
                alt=""
                className="absolute inset-0 h-full w-full object-cover opacity-40"
              />
            )}
            <span className="relative">{p.name}</span>
            <span className="relative text-base font-normal">
              {formatMoney(p.basePrice, p.currency, locale)}
            </span>
          </button>
        ))}
      </div>
    </>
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
      className="flex w-full flex-col gap-3 rounded-2xl bg-surface p-4 shadow lg:w-96"
      data-testid="ticket-panel"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-2xl font-bold">{title}</h2>
          <p className="text-base opacity-70">
            {ticket.number} · {ticket.waiterName}
            {ticket.type === 'table' && ` · ${t('order.covers', { count: ticket.covers })}`}
          </p>
        </div>
        <Link to={`../../${start}`} relative="path" className={`${secondaryBtn} flex items-center`}>
          {t(start === 'bar' ? 'order.backToBar' : 'order.backToFloor')}
        </Link>
      </div>
      <ul className="flex max-h-[50vh] flex-col gap-1 overflow-y-auto" data-testid="ticket-lines">
        {lines.map((l) => (
          <li
            key={l.id}
            className="cursor-pointer rounded-lg px-2 py-1 odd:bg-sunken active:bg-accent-soft"
            data-status={l.kitchenStatus}
            data-testid={`line-${l.name}`}
            onClick={() => setEditLine(l)}
          >
            <div className="flex justify-between gap-2 text-lg">
              <span>
                <strong>{l.quantity}×</strong> {l.name}
                {l.kitchenStatus === 'pending' && (
                  <span className="ml-2 rounded bg-accent px-1 text-xs font-semibold text-on-accent">
                    {t('order.notSent')}
                  </span>
                )}
              </span>
              <span className="whitespace-nowrap">{formatMoney(l.net, l.currency, locale)}</span>
            </div>
            {[...l.modifiers.map((m) => m.name), ...children(l.id).map((c) => c.name)].length >
              0 && (
              <p className="pl-6 text-sm opacity-75">
                {[...children(l.id).map((c) => c.name), ...l.modifiers.map((m) => m.name)].join(
                  ', ',
                )}
              </p>
            )}
            {l.comment && <p className="pl-6 text-sm italic opacity-75">« {l.comment} »</p>}
            {l.discount > 0 && (
              <p className="pl-6 text-sm text-emerald-700 dark:text-emerald-400">
                {l.discount === l.gross
                  ? t('order.edit.offered')
                  : `− ${formatMoney(l.discount, l.currency, locale)}`}
              </p>
            )}
            {l.course > 1 && (
              <p className="pl-6 text-sm opacity-75">{t(`order.courses.${l.course}`)}</p>
            )}
          </li>
        ))}
        {lines.length === 0 && <li className="py-6 text-center opacity-60">{t('order.empty')}</li>}
      </ul>
      {billDisc && (
        <button
          type="button"
          className="flex justify-between text-lg text-emerald-700 dark:text-emerald-400"
          onClick={() => setBillDiscount(true)}
          data-testid="bill-discount-line"
        >
          <span>
            {t('order.edit.billDiscount')} · {billDisc.reason}
          </span>
          <span>− {formatTotals(billOff, locale)}</span>
        </button>
      )}
      <div className="flex items-baseline justify-between border-t border-line pt-3">
        <span className="text-xl font-semibold">{t('order.total')}</span>
        <span className="text-2xl font-bold" data-testid="ticket-total">
          {formatTotals(ticket.net, locale)}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-lg text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <TicketActions ticket={ticket} />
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
        className={`${primaryBtn} min-h-16 text-xl`}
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
        className="min-h-16 rounded-xl bg-primary px-5 text-xl font-semibold text-on-primary hover:bg-primary-hover active:scale-95"
        onClick={onPay}
        data-testid="ticket-pay"
      >
        {t('pay.open')}
      </button>
    </aside>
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
      : t('order.counterTitle');
}
