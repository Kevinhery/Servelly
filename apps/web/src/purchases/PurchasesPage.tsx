/**
 * E9 — achats : bons de commande, réceptions, retours et fournisseurs
 * (factures, paiements, historique des prix).
 * Les totaux, dettes et coûts moyens sont calculés par le serveur.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  establishmentLines,
  SUPPLIER_PAYMENT_METHODS,
  establishmentHeaderSchema,
  formatMoney,
  parseMoneyInput,
  type GoodsReceipt,
  type PurchaseOrder,
  type StockItemView,
  type StockOverview,
  type Supplier,
  type SupplierPaymentMethod,
} from '@restokasa/shared';
import { api } from '../api';
import {
  Field,
  Modal,
  cardCls,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { Plus, Printer, ShoppingBasket } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { PrintSheet } from '../components/PrintSheet';
import { useStock } from '../stock/api';
import { useQuantityText } from '../stock/StockPage';
import {
  useOrders,
  usePurchaseMutation,
  useReceipts,
  useSupplierAccount,
  useSupplierPrices,
  useSuppliers,
} from './api';

const TABS = ['orders', 'receipts', 'suppliers'] as const;
type Tab = (typeof TABS)[number];
type Cur = 'CDF' | 'USD';
type PerCurrency = { CDF: number; USD: number };

function useMoney() {
  const { i18n } = useTranslation();
  const one = (amount: number, currency: Cur) => formatMoney(amount, currency, i18n.language);
  /** Totaux par devise, sans les devises à zéro */
  const totals = (v: PerCurrency) =>
    (['CDF', 'USD'] as const)
      .filter((c) => v[c] !== 0)
      .map((c) => one(v[c], c))
      .join(' + ') || one(0, 'CDF');
  return { one, totals };
}

export function useEstablishment() {
  return useQuery({
    queryKey: ['establishment'],
    queryFn: async () => establishmentHeaderSchema.parse(await api('/api/establishment')),
    staleTime: 300_000,
  });
}

function Message({ ok, error }: { ok?: string | null; error?: string | null }) {
  if (error)
    return (
      <p role="alert" className="text-sm text-danger-ink">
        {error}
      </p>
    );
  if (ok)
    return (
      <p role="status" className="text-sm text-success-ink" data-testid="purchases-message">
        {ok}
      </p>
    );
  return null;
}

export function PurchasesPage() {
  const { t } = useTranslation();
  const { data: stock } = useStock();
  const { data: suppliers } = useSuppliers();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = requested && TABS.includes(requested) ? requested : 'orders';
  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left" data-testid="purchases-page">
      <PageHeader
        title={t('purchases.title')}
        subtitle={t('purchases.subtitle')}
        icon={ShoppingBasket}
      />
      <div role="tablist" className="flex flex-wrap gap-2">
        {TABS.map((value) => (
          <button
            key={value}
            role="tab"
            type="button"
            aria-selected={tab === value}
            data-testid={`purchases-tab-${value}`}
            className="min-h-10 rounded-xl border-2 border-line px-4 text-sm font-medium aria-selected:border-primary aria-selected:bg-primary aria-selected:text-on-primary"
            onClick={() => setParams({ tab: value }, { replace: true })}
          >
            {t(`purchases.tabs.${value}`)}
          </button>
        ))}
      </div>
      {!stock || !suppliers ? (
        <p className="text-sm text-muted">{t('catalog.loading')}</p>
      ) : (
        <>
          {tab === 'orders' && <OrdersTab stock={stock} suppliers={suppliers} />}
          {tab === 'receipts' && <ReceiptsTab stock={stock} suppliers={suppliers} />}
          {tab === 'suppliers' && <SuppliersTab stock={stock} suppliers={suppliers} />}
        </>
      )}
    </div>
  );
}

// ——— Lignes d'achat (commande et réception) ———

interface DraftLine {
  key: number;
  stockItemId: string;
  /** Nom de l'unité d'achat (null = unité de base) */
  unit: string | null;
  packFactor: number;
  quantity: string;
  currency: Cur;
  price: string;
  warehouseId: string;
  purchaseOrderLineId: string | null;
}

let nextKey = 1;

function unitsOf(item: StockItemView | undefined) {
  return item
    ? [
        { name: null, factor: 1 },
        ...item.conversions.map((c) => ({ name: c.name, factor: c.factor })),
      ]
    : [];
}

function priceText(minor: number, currency: Cur) {
  return currency === 'USD' ? (minor / 100).toFixed(2) : String(minor);
}

/** Ligne proposée pour un article : prix et unité du fournisseur s'il le fournit */
function lineFor(
  item: StockItemView,
  supplier: Supplier | undefined,
  warehouseId: string,
): DraftLine {
  const offer = supplier?.products.find((p) => p.stockItemId === item.id);
  const conv = item.conversions.find((c) => c.name === item.purchaseUnit);
  const unit = offer ? offer.purchaseUnit : (conv?.name ?? null);
  const packFactor = offer ? offer.packFactor : (conv?.factor ?? 1);
  const currency = offer?.currency ?? item.costCurrency;
  const price = offer ? offer.price : item.packFactor === packFactor ? item.packCost : 0;
  return {
    key: nextKey++,
    stockItemId: item.id,
    unit,
    packFactor,
    quantity: '1',
    currency,
    price: price ? priceText(price, currency) : '',
    warehouseId,
    purchaseOrderLineId: null,
  };
}

function parsedLines(lines: DraftLine[]) {
  return lines.map((l) => ({
    ...l,
    qty: /^\d+$/.test(l.quantity) ? Number(l.quantity) : 0,
    minor: l.price.trim() === '' ? 0 : parseMoneyInput(l.price, l.currency),
  }));
}

function LinesEditor({
  stock,
  supplier,
  lines,
  onChange,
  withWarehouse,
}: {
  stock: StockOverview;
  supplier: Supplier | undefined;
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  withWarehouse: boolean;
}) {
  const { t } = useTranslation();
  const { one } = useMoney();
  const defaultWh = stock.warehouses.find((w) => w.isDefault)?.id ?? stock.warehouses[0]?.id ?? '';
  const [adding, setAdding] = useState('');
  const set = (key: number, patch: Partial<DraftLine>) =>
    onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // Articles fournis par ce fournisseur d'abord
  const offered = new Set(supplier?.products.map((p) => p.stockItemId) ?? []);
  const items = [...stock.items].sort(
    (a, b) => Number(offered.has(b.id)) - Number(offered.has(a.id)) || a.name.localeCompare(b.name),
  );
  return (
    <div className="flex flex-col gap-2" data-testid="purchase-lines">
      {lines.map((l, index) => {
        const item = stock.items.find((i) => i.id === l.stockItemId);
        const parsed = parsedLines([l])[0];
        const total = parsed && parsed.minor !== null ? parsed.qty * parsed.minor : null;
        return (
          <div
            key={l.key}
            className={`${cardCls} flex flex-col gap-2 p-3`}
            data-testid={`purchase-line-${index}`}
          >
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm">{item?.name ?? '?'}</strong>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => onChange(lines.filter((x) => x.key !== l.key))}
              >
                {t('purchases.removeLine')}
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-4">
              <Field label={t('purchases.quantity')}>
                <input
                  className={inputCls}
                  inputMode="numeric"
                  value={l.quantity}
                  onChange={(e) => set(l.key, { quantity: e.target.value })}
                  data-testid={`purchase-line-qty-${index}`}
                />
              </Field>
              <Field label={t('purchases.unit')}>
                <select
                  className={inputCls}
                  value={l.unit ?? ''}
                  onChange={(e) => {
                    const u = unitsOf(item).find((x) => (x.name ?? '') === e.target.value);
                    set(l.key, { unit: u?.name ?? null, packFactor: u?.factor ?? 1 });
                  }}
                >
                  {unitsOf(item).map((u) => (
                    <option key={u.name ?? ''} value={u.name ?? ''}>
                      {u.name ?? t(`stock.units.${item?.baseUnit ?? 'piece'}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('purchases.unitPrice')}>
                <input
                  className={inputCls}
                  inputMode="decimal"
                  value={l.price}
                  onChange={(e) => set(l.key, { price: e.target.value })}
                  data-testid={`purchase-line-price-${index}`}
                />
              </Field>
              <Field label={t('purchases.currency')}>
                <select
                  className={inputCls}
                  value={l.currency}
                  onChange={(e) => set(l.key, { currency: e.target.value as Cur })}
                >
                  <option value="CDF">CDF</option>
                  <option value="USD">USD</option>
                </select>
              </Field>
            </div>
            {withWarehouse && (
              <Field label={t('purchases.warehouse')}>
                <select
                  className={inputCls}
                  value={l.warehouseId || defaultWh}
                  onChange={(e) => set(l.key, { warehouseId: e.target.value })}
                >
                  {stock.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <span className="text-xs text-muted">
              {total === null
                ? t('purchases.badPrice')
                : t('purchases.lineTotal', { total: one(total, l.currency) })}
            </span>
          </div>
        );
      })}
      <div className="flex gap-2">
        <select
          className={inputCls}
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          data-testid="purchase-add-item"
        >
          <option value="">{t('purchases.chooseItem')}</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
              {offered.has(i.id) ? ' ★' : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={secondaryBtn}
          disabled={!adding}
          data-testid="purchase-add-line"
          onClick={() => {
            const item = stock.items.find((i) => i.id === adding);
            if (item) onChange([...lines, lineFor(item, supplier, defaultWh)]);
            setAdding('');
          }}
        >
          <Plus size={16} aria-hidden="true" />
          {t('purchases.addLine')}
        </button>
      </div>
    </div>
  );
}

function linesValid(lines: DraftLine[]) {
  const p = parsedLines(lines);
  return p.length > 0 && p.every((l) => l.qty > 0 && l.minor !== null);
}

const toPayload = (lines: DraftLine[]) =>
  parsedLines(lines).map((l) => ({
    stockItemId: l.stockItemId,
    purchaseUnit: l.unit,
    packFactor: l.packFactor,
    quantity: l.qty,
    currency: l.currency,
    unitPrice: l.minor ?? 0,
  }));

// ——— Bons de commande (règle 2) ———

function StatusBadge({ status }: { status: PurchaseOrder['status'] }) {
  const { t } = useTranslation();
  const tone =
    status === 'received'
      ? 'bg-success/15 text-success-ink'
      : status === 'cancelled'
        ? 'bg-sunken text-muted'
        : status === 'draft'
          ? 'bg-warning/15 text-warning-ink'
          : 'bg-primary/10 text-primary';
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}
      data-testid="order-status"
    >
      {t(`purchases.status.${status}`)}
    </span>
  );
}

function OrdersTab({ stock, suppliers }: { stock: StockOverview; suppliers: Supplier[] }) {
  const { t, i18n } = useTranslation();
  const { totals } = useMoney();
  const errorText = useErrorText();
  const { data: orders = [] } = useOrders();
  const { fromAlerts } = usePurchaseMutation();
  const [open, setOpen] = useState<PurchaseOrder | 'new' | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const alerts = stock.items.filter((i) => i.belowMin).length;
  const current = open && open !== 'new' ? (orders.find((o) => o.id === open.id) ?? open) : open;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setOpen('new')}
          disabled={suppliers.length === 0}
          data-testid="order-new"
        >
          <Plus size={16} aria-hidden="true" />
          {t('purchases.newOrder')}
        </button>
        <button
          type="button"
          className={secondaryBtn}
          disabled={alerts === 0 || fromAlerts.isPending}
          data-testid="order-from-alerts"
          onClick={async () => {
            setMsg(null);
            try {
              const res = await fromAlerts.mutateAsync();
              if (!res) return;
              setMsg({
                ok: [
                  t('purchases.fromAlertsDone', { count: res.created.length }),
                  ...(res.skipped.length
                    ? [
                        t('purchases.fromAlertsSkipped', {
                          names: res.skipped.map((s) => s.name).join(', '),
                        }),
                      ]
                    : []),
                ].join(' '),
              });
            } catch (err) {
              setMsg({ error: errorText(err) });
            }
          }}
        >
          {t('purchases.fromAlerts', { count: alerts })}
        </button>
        {suppliers.length === 0 && (
          <span className="text-sm text-muted">{t('purchases.noSupplierYet')}</span>
        )}
      </div>
      <Message ok={msg?.ok ?? null} error={msg?.error ?? null} />
      {orders.length === 0 ? (
        <p className="text-sm text-muted">{t('purchases.noOrders')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {orders.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className={`${cardCls} flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left`}
                onClick={() => setOpen(o)}
                data-testid={`order-${o.number}`}
              >
                <span className="flex flex-col">
                  <strong className="text-sm">
                    {o.number} · {o.supplierName}
                  </strong>
                  <span className="text-xs text-muted">
                    {new Date(o.createdAt).toLocaleDateString(i18n.language)} ·{' '}
                    {t('purchases.lineCount', { count: o.lines.length })}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-sm font-bold tabular-nums">{totals(o.totals)}</span>
                  <StatusBadge status={o.status} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {current && (
        <OrderDialog
          stock={stock}
          suppliers={suppliers}
          order={current === 'new' ? null : current}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function OrderDialog({
  stock,
  suppliers,
  order,
  onClose,
}: {
  stock: StockOverview;
  suppliers: Supplier[];
  order: PurchaseOrder | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { saveOrder, orderAction } = usePurchaseMutation();
  const editable = !order || order.status === 'draft';
  const [supplierId, setSupplierId] = useState(order?.supplierId ?? suppliers[0]?.id ?? '');
  const [expectedAt, setExpectedAt] = useState(order?.expectedAt ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<DraftLine[]>(
    order?.lines.map((l) => ({
      key: nextKey++,
      stockItemId: l.stockItemId,
      unit: l.purchaseUnit,
      packFactor: l.packFactor,
      quantity: String(l.quantity),
      currency: l.currency,
      price: priceText(l.unitPrice, l.currency),
      warehouseId: '',
      purchaseOrderLineId: l.id,
    })) ?? [],
  );
  const [error, setError] = useState<string | null>(null);
  const [receiving, setReceiving] = useState(false);
  const [a4, setA4] = useState(false);
  const supplier = suppliers.find((s) => s.id === supplierId);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(errorText(err));
      return undefined;
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!linesValid(lines) || !supplierId) return;
    const res = await run(() =>
      saveOrder.mutateAsync({
        ...(order ? { id: order.id } : {}),
        body: {
          supplierId,
          warehouseId: order?.warehouseId ?? stock.warehouses.find((w) => w.isDefault)?.id ?? null,
          expectedAt: expectedAt || null,
          note: note.trim() || null,
          lines: toPayload(lines),
        },
      }),
    );
    if (res) onClose();
  };
  if (receiving && order) {
    return <ReceiveDialog stock={stock} suppliers={suppliers} order={order} onClose={onClose} />;
  }
  return (
    <Modal
      title={order ? `${order.number} · ${order.supplierName}` : t('purchases.newOrder')}
      onClose={onClose}
    >
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="order-form">
        {order && <StatusBadge status={order.status} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('purchases.supplier')}>
            <select
              className={inputCls}
              value={supplierId}
              disabled={Boolean(order)}
              onChange={(e) => setSupplierId(e.target.value)}
              data-testid="order-supplier"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('purchases.expectedAt')}>
            <input
              type="date"
              className={inputCls}
              value={expectedAt}
              disabled={!editable}
              onChange={(e) => setExpectedAt(e.target.value)}
            />
          </Field>
        </div>
        {editable ? (
          <LinesEditor
            stock={stock}
            supplier={supplier}
            lines={lines}
            onChange={setLines}
            withWarehouse={false}
          />
        ) : (
          <OrderLinesView order={order as PurchaseOrder} stock={stock} />
        )}
        <Field label={t('purchases.note')}>
          <input
            className={inputCls}
            value={note}
            disabled={!editable}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <Message error={error} />
        <div className="flex flex-wrap gap-2">
          {editable && (
            <button
              type="submit"
              className={primaryBtn}
              disabled={!linesValid(lines) || saveOrder.isPending}
              data-testid="order-save"
            >
              {t('purchases.saveDraft')}
            </button>
          )}
          {order?.status === 'draft' && (
            <button
              type="button"
              className={primaryBtn}
              data-testid="order-send"
              onClick={() => run(() => orderAction.mutateAsync({ id: order.id, action: 'send' }))}
            >
              {t('purchases.markSent')}
            </button>
          )}
          {order && ['draft', 'sent', 'partial'].includes(order.status) && (
            <button
              type="button"
              className={primaryBtn}
              onClick={() => setReceiving(true)}
              data-testid="order-receive"
            >
              {t('purchases.receive')}
            </button>
          )}
          {order && (
            <>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() =>
                  run(() => orderAction.mutateAsync({ id: order.id, action: 'print' }))
                }
              >
                <Printer size={16} aria-hidden="true" />
                {t('purchases.printTicket')}
              </button>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => setA4(true)}
                data-testid="order-print-a4"
              >
                <Printer size={16} aria-hidden="true" />
                {t('purchases.printA4')}
              </button>
            </>
          )}
          {order && ['draft', 'sent'].includes(order.status) && (
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => run(() => orderAction.mutateAsync({ id: order.id, action: 'cancel' }))}
            >
              {t('purchases.cancelOrder')}
            </button>
          )}
        </div>
      </form>
      {a4 && order && (
        <PrintSheet onDone={() => setA4(false)}>
          <OrderSheet order={order} stock={stock} supplier={supplier} />
        </PrintSheet>
      )}
    </Modal>
  );
}

function OrderLinesView({ order, stock }: { order: PurchaseOrder; stock: StockOverview }) {
  const { t } = useTranslation();
  const { one, totals } = useMoney();
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {order.lines.map((l) => (
        <li key={l.id} className="flex justify-between gap-2">
          <span>
            {l.quantity} × {l.purchaseUnit ?? t('purchases.baseUnit')}{' '}
            {stock.items.find((i) => i.id === l.stockItemId)?.name}
            {order.status !== 'draft' && (
              <span className="text-muted">
                {' '}
                · {t('purchases.receivedCount', { count: l.received })}
              </span>
            )}
          </span>
          <span className="tabular-nums">{one(l.total, l.currency)}</span>
        </li>
      ))}
      <li className="flex justify-between border-t border-line pt-1 font-bold">
        <span>{t('purchases.total')}</span>
        <span className="tabular-nums">{totals(order.totals)}</span>
      </li>
    </ul>
  );
}

/** Règle 2 — bon de commande sur une page A4 */
function OrderSheet({
  order,
  stock,
  supplier,
}: {
  order: PurchaseOrder;
  stock: StockOverview;
  supplier: Supplier | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { one } = useMoney();
  const { data: est } = useEstablishment();
  return (
    <div>
      <SheetHeader title={`${t('purchases.orderSheet')} ${order.number}`}>
        <div>{new Date(order.sentAt ?? order.createdAt).toLocaleDateString(i18n.language)}</div>
        {order.expectedAt && (
          <div>{t('purchases.expectedAtValue', { date: order.expectedAt })}</div>
        )}
      </SheetHeader>
      <p>
        <strong>{t('purchases.supplier')} :</strong> {order.supplierName}
        {supplier?.phone ? ` · ${supplier.phone}` : ''}
        {supplier?.nif ? ` · NIF ${supplier.nif}` : ''}
      </p>
      <table>
        <thead>
          <tr>
            <th>{t('purchases.item')}</th>
            <th>{t('purchases.reference')}</th>
            <th className="num">{t('purchases.quantity')}</th>
            <th className="num">{t('purchases.unitPrice')}</th>
            <th className="num">{t('purchases.total')}</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l) => (
            <tr key={l.id}>
              <td>{stock.items.find((i) => i.id === l.stockItemId)?.name}</td>
              <td>
                {supplier?.products.find((p) => p.stockItemId === l.stockItemId)?.reference ?? ''}
              </td>
              <td className="num">
                {l.quantity} {l.purchaseUnit ?? ''}
              </td>
              <td className="num">{one(l.unitPrice, l.currency)}</td>
              <td className="num">{one(l.total, l.currency)}</td>
            </tr>
          ))}
          {(['CDF', 'USD'] as const)
            .filter((c) => order.totals[c] !== 0)
            .map((c) => (
              <tr key={c}>
                <td colSpan={4}>
                  <strong>
                    {t('purchases.total')} {c}
                  </strong>
                </td>
                <td className="num">
                  <strong>{one(order.totals[c], c)}</strong>
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      {order.note && <p>{order.note}</p>}
      {est && <p style={{ marginTop: '24mm' }}>{t('purchases.signature', { name: est.name })}</p>}
    </div>
  );
}

export function SheetHeader({ title, children }: { title: string; children?: ReactNode }) {
  const { data: est } = useEstablishment();
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8mm' }}>
      <div style={{ display: 'flex', gap: '4mm', alignItems: 'flex-start' }}>
        {/* Lot B — logo de l'établissement */}
        {est?.logo && <img src={est.logo} alt="" style={{ maxHeight: '22mm', maxWidth: '40mm' }} />}
        <div>
          <div style={{ fontSize: '16pt', fontWeight: 700 }}>{est?.name}</div>
          {est && establishmentLines(est).map((l) => <div key={l}>{l}</div>)}
        </div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <div style={{ fontSize: '14pt', fontWeight: 700 }}>{title}</div>
        {children}
      </div>
    </div>
  );
}

// ——— Réceptions (règle 3) ———

function ReceiveDialog({
  stock,
  suppliers,
  order,
  onClose,
}: {
  stock: StockOverview;
  suppliers: Supplier[];
  order: PurchaseOrder | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { receive } = usePurchaseMutation();
  const defaultWh =
    order?.warehouseId ??
    stock.warehouses.find((w) => w.isDefault)?.id ??
    stock.warehouses[0]?.id ??
    '';
  const [supplierId, setSupplierId] = useState(order?.supplierId ?? suppliers[0]?.id ?? '');
  const [deliveryRef, setDeliveryRef] = useState('');
  const [lines, setLines] = useState<DraftLine[]>(
    order?.lines
      .filter((l) => l.received < l.quantity)
      .map((l) => ({
        key: nextKey++,
        stockItemId: l.stockItemId,
        unit: l.purchaseUnit,
        packFactor: l.packFactor,
        quantity: String(l.quantity - l.received),
        currency: l.currency,
        price: priceText(l.unitPrice, l.currency),
        warehouseId: defaultWh,
        purchaseOrderLineId: l.id,
      })) ?? [],
  );
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<GoodsReceipt | null>(null);
  const qty = useQuantityText();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!linesValid(lines)) return;
    setError(null);
    try {
      const res = await receive.mutateAsync({
        supplierId,
        purchaseOrderId: order?.id ?? null,
        deliveryRef: deliveryRef.trim() || null,
        lines: toPayload(lines).map((l, i) => ({
          ...l,
          warehouseId: lines[i]?.warehouseId || defaultWh,
          purchaseOrderLineId: lines[i]?.purchaseOrderLineId ?? null,
        })),
      });
      if (res) setDone(res);
    } catch (err) {
      setError(errorText(err));
    }
  };
  if (done) {
    return (
      <Modal title={done.number} onClose={onClose}>
        <div className="flex flex-col gap-3" data-testid="receipt-done">
          <p className="text-sm text-success-ink">{t('purchases.receivedOk')}</p>
          {done.overReceived.length > 0 && (
            <p role="alert" className="text-sm text-warning-ink" data-testid="receipt-over">
              {t('purchases.overReceived', {
                items: done.overReceived
                  .map((o) => {
                    const item = stock.items.find((i) => i.id === o.stockItemId);
                    const line = done.lines.find((l) => l.stockItemId === o.stockItemId);
                    return item && line
                      ? `${item.name} (+${qty(o.extra * line.packFactor, item)})`
                      : '';
                  })
                  .join(', '),
              })}
            </p>
          )}
          <button type="button" className={primaryBtn} onClick={onClose}>
            {t('catalog.close')}
          </button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      title={
        order ? t('purchases.receiveOrder', { number: order.number }) : t('purchases.receiveFree')
      }
      onClose={onClose}
    >
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="receipt-form">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('purchases.supplier')}>
            <select
              className={inputCls}
              value={supplierId}
              disabled={Boolean(order)}
              onChange={(e) => setSupplierId(e.target.value)}
              data-testid="receipt-supplier"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('purchases.deliveryRef')}>
            <input
              className={inputCls}
              value={deliveryRef}
              onChange={(e) => setDeliveryRef(e.target.value)}
            />
          </Field>
        </div>
        <p className="text-xs text-muted">{t('purchases.receiveHint')}</p>
        <LinesEditor
          stock={stock}
          supplier={suppliers.find((s) => s.id === supplierId)}
          lines={lines}
          onChange={setLines}
          withWarehouse
        />
        <Message error={error} />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={primaryBtn}
            disabled={!linesValid(lines) || receive.isPending}
            data-testid="receipt-save"
          >
            {t('purchases.confirmReceipt')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ReceiptsTab({ stock, suppliers }: { stock: StockOverview; suppliers: Supplier[] }) {
  const { t, i18n } = useTranslation();
  const { one, totals } = useMoney();
  const { data: receipts = [] } = useReceipts();
  const [free, setFree] = useState(false);
  const [returning, setReturning] = useState<GoodsReceipt | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setFree(true)}
          disabled={suppliers.length === 0}
          data-testid="receipt-new"
        >
          <Plus size={16} aria-hidden="true" />
          {t('purchases.receiveFree')}
        </button>
      </div>
      {receipts.length === 0 ? (
        <p className="text-sm text-muted">{t('purchases.noReceipts')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {receipts.map((r) => (
            <li
              key={r.id}
              className={`${cardCls} flex flex-col gap-1 px-3 py-2`}
              data-testid={`receipt-${r.number}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">
                  {r.number} · {r.supplierName}
                  {r.orderNumber ? ` · ${r.orderNumber}` : ''}
                </strong>
                <span className="text-sm font-bold tabular-nums">{totals(r.totals)}</span>
              </div>
              <span className="text-xs text-muted">
                {new Date(r.createdAt).toLocaleString(i18n.language)}
                {r.userName ? ` · ${r.userName}` : ''}
                {r.deliveryRef ? ` · ${t('purchases.deliveryRef')} ${r.deliveryRef}` : ''}
              </span>
              <ul className="text-xs">
                {r.lines.map((l) => (
                  <li key={l.id}>
                    {l.quantity} × {l.purchaseUnit ?? t('purchases.baseUnit')}{' '}
                    {stock.items.find((i) => i.id === l.stockItemId)?.name} ·{' '}
                    {one(l.unitPrice, l.currency)}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={`${secondaryBtn} self-start`}
                onClick={() => setReturning(r)}
                data-testid={`receipt-return-${r.number}`}
              >
                {t('purchases.returnGoods')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {free && (
        <ReceiveDialog
          stock={stock}
          suppliers={suppliers}
          order={null}
          onClose={() => setFree(false)}
        />
      )}
      {returning && (
        <ReturnDialog stock={stock} receipt={returning} onClose={() => setReturning(null)} />
      )}
    </div>
  );
}

// ——— Retour fournisseur (règle 4) ———

function ReturnDialog({
  stock,
  receipt,
  onClose,
}: {
  stock: StockOverview;
  receipt: GoodsReceipt;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { giveBack } = usePurchaseMutation();
  const [reason, setReason] = useState('');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const lines = receipt.lines
    .map((l) => ({ l, n: /^\d+$/.test(counts[l.id] ?? '') ? Number(counts[l.id]) : 0 }))
    .filter((x) => x.n > 0);
  const valid = reason.trim().length >= 2 && lines.length > 0;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setError(null);
    try {
      const res = await giveBack.mutateAsync({
        supplierId: receipt.supplierId,
        goodsReceiptId: receipt.id,
        reason: reason.trim(),
        lines: lines.map(({ l, n }) => ({
          stockItemId: l.stockItemId,
          warehouseId: l.warehouseId,
          quantity: n * l.packFactor,
        })),
      });
      if (res !== undefined) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Modal title={t('purchases.returnTitle', { number: receipt.number })} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="return-form">
        <p className="text-xs text-muted">{t('purchases.returnHint')}</p>
        {receipt.lines.map((l) => (
          <Field
            key={l.id}
            label={`${stock.items.find((i) => i.id === l.stockItemId)?.name ?? ''} (${l.purchaseUnit ?? t('purchases.baseUnit')}, max ${l.quantity})`}
          >
            <input
              className={inputCls}
              inputMode="numeric"
              value={counts[l.id] ?? ''}
              onChange={(e) => setCounts({ ...counts, [l.id]: e.target.value })}
              data-testid={`return-qty-${l.stockItemId}`}
            />
          </Field>
        ))}
        <Field label={t('purchases.reason')}>
          <input
            className={inputCls}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            data-testid="return-reason"
          />
        </Field>
        <Message error={error} />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={primaryBtn}
            disabled={!valid || giveBack.isPending}
            data-testid="return-save"
          >
            {t('purchases.confirmReturn')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ——— Fournisseurs (règles 1, 5, 6) ———

function SuppliersTab({ stock, suppliers }: { stock: StockOverview; suppliers: Supplier[] }) {
  const { t } = useTranslation();
  const { totals } = useMoney();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setOpen('new')}
          data-testid="supplier-new"
        >
          <Plus size={16} aria-hidden="true" />
          {t('purchases.newSupplier')}
        </button>
      </div>
      {suppliers.length === 0 ? (
        <p className="text-sm text-muted">{t('purchases.noSupplierYet')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {suppliers.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className={`${cardCls} flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left`}
                onClick={() => setOpen(s.id)}
                data-testid={`supplier-${s.name}`}
              >
                <span className="flex flex-col">
                  <strong className="text-sm">{s.name}</strong>
                  <span className="text-xs text-muted">
                    {[s.contact, s.phone].filter(Boolean).join(' · ') || '—'} ·{' '}
                    {t('purchases.productCount', { count: s.products.length })}
                  </span>
                </span>
                <span className="text-sm tabular-nums" data-testid={`supplier-balance-${s.name}`}>
                  {s.balance.CDF === 0 && s.balance.USD === 0
                    ? t('purchases.nothingOwed')
                    : t('purchases.owed', { amount: totals(s.balance) })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open === 'new' && <SupplierForm supplier={null} onClose={() => setOpen(null)} />}
      {open && open !== 'new' && (
        <SupplierDialog
          stock={stock}
          supplier={suppliers.find((s) => s.id === open) ?? null}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function SupplierForm({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { saveSupplier } = usePurchaseMutation();
  const [form, setForm] = useState({
    name: supplier?.name ?? '',
    phone: supplier?.phone ?? '',
    contact: supplier?.contact ?? '',
    nif: supplier?.nif ?? '',
    note: supplier?.note ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setError(null);
    const clean = (v: string) => v.trim() || null;
    try {
      const res = await saveSupplier.mutateAsync({
        ...(supplier ? { id: supplier.id } : {}),
        body: {
          name: form.name.trim(),
          phone: clean(form.phone),
          contact: clean(form.contact),
          nif: clean(form.nif),
          note: clean(form.note),
        },
      });
      if (res) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const field = (key: keyof typeof form, label: string) => (
    <Field label={label}>
      <input
        className={inputCls}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        data-testid={`supplier-${key}`}
      />
    </Field>
  );
  const body = (
    <form className="flex flex-col gap-3" onSubmit={submit} data-testid="supplier-form">
      {field('name', t('catalog.name'))}
      <div className="grid gap-3 sm:grid-cols-2">
        {field('contact', t('purchases.contact'))}
        {field('phone', t('purchases.phone'))}
      </div>
      {field('nif', t('purchases.nif'))}
      {field('note', t('purchases.note'))}
      <Message error={error} />
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={primaryBtn}
          disabled={!form.name.trim()}
          data-testid="supplier-save"
        >
          {t('catalog.save')}
        </button>
      </div>
    </form>
  );
  return supplier ? (
    body
  ) : (
    <Modal title={t('purchases.newSupplier')} onClose={onClose}>
      {body}
    </Modal>
  );
}

function SupplierDialog({
  stock,
  supplier,
  onClose,
}: {
  stock: StockOverview;
  supplier: Supplier | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [section, setSection] = useState<'account' | 'products' | 'details'>('account');
  if (!supplier) return null;
  return (
    <Modal title={supplier.name} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {(['account', 'products', 'details'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={section === s}
              className={`${secondaryBtn} aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary`}
              onClick={() => setSection(s)}
              data-testid={`supplier-section-${s}`}
            >
              {t(`purchases.sections.${s}`)}
            </button>
          ))}
        </div>
        {section === 'details' && (
          <SupplierForm supplier={supplier} onClose={() => setSection('account')} />
        )}
        {section === 'products' && <SupplierProducts stock={stock} supplier={supplier} />}
        {section === 'account' && <SupplierAccountView stock={stock} supplier={supplier} />}
      </div>
    </Modal>
  );
}

function SupplierProducts({ stock, supplier }: { stock: StockOverview; supplier: Supplier }) {
  const { t, i18n } = useTranslation();
  const { one } = useMoney();
  const errorText = useErrorText();
  const { saveProduct, removeProduct } = usePurchaseMutation();
  const [itemId, setItemId] = useState('');
  const [unit, setUnit] = useState<string>('');
  const [currency, setCurrency] = useState<Cur>('CDF');
  const [price, setPrice] = useState('');
  const [reference, setReference] = useState('');
  const [history, setHistory] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: prices = [] } = useSupplierPrices(supplier.id, history);
  const item = stock.items.find((i) => i.id === itemId);
  const minor = parseMoneyInput(price, currency);
  const pick = (id: string) => {
    setItemId(id);
    const it = stock.items.find((i) => i.id === id);
    const offer = supplier.products.find((p) => p.stockItemId === id);
    setUnit(offer?.purchaseUnit ?? it?.purchaseUnit ?? '');
    setCurrency(offer?.currency ?? it?.costCurrency ?? 'CDF');
    setPrice(offer ? priceText(offer.price, offer.currency) : '');
    setReference(offer?.reference ?? '');
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!item || minor === null) return;
    setError(null);
    try {
      await saveProduct.mutateAsync({
        id: supplier.id,
        body: {
          stockItemId: item.id,
          purchaseUnit: unit || null,
          packFactor: item.conversions.find((c) => c.name === unit)?.factor ?? 1,
          currency,
          price: minor,
          reference: reference.trim() || null,
        },
      });
      setItemId('');
      setPrice('');
      setReference('');
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-1">
        {supplier.products.length === 0 && (
          <li className="text-sm text-muted">{t('purchases.noProducts')}</li>
        )}
        {supplier.products.map((p) => (
          <li key={p.id} className="flex flex-col gap-1 border-b border-line py-1 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>{stock.items.find((i) => i.id === p.stockItemId)?.name}</strong>
                {p.reference ? ` · ${p.reference}` : ''}
              </span>
              <span className="flex items-center gap-2">
                <span className="tabular-nums" data-testid={`supplier-price-${p.stockItemId}`}>
                  {t('purchases.pricePer', {
                    price: one(p.price, p.currency),
                    unit: p.purchaseUnit ?? t('purchases.baseUnit'),
                  })}
                </span>
                <button type="button" className={secondaryBtn} onClick={() => pick(p.stockItemId)}>
                  {t('stock.edit')}
                </button>
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={() => setHistory(history === p.stockItemId ? null : p.stockItemId)}
                >
                  {t('purchases.priceHistory')}
                </button>
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={() => removeProduct.mutate({ id: supplier.id, productId: p.id })}
                >
                  {t('purchases.removeLine')}
                </button>
              </span>
            </div>
            {history === p.stockItemId && (
              <ul className="pl-3 text-xs text-muted" data-testid="price-history">
                {prices.map((h) => (
                  <li key={h.id}>
                    {new Date(h.createdAt).toLocaleDateString(i18n.language)} ·{' '}
                    {one(h.price, h.currency)} · {t(`purchases.priceSource.${h.source}`)}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <form
        className={`${cardCls} flex flex-col gap-2 p-3`}
        onSubmit={submit}
        data-testid="supplier-product-form"
      >
        <strong className="text-sm">{t('purchases.addProduct')}</strong>
        <select
          className={inputCls}
          value={itemId}
          onChange={(e) => pick(e.target.value)}
          data-testid="supplier-product-item"
        >
          <option value="">{t('purchases.chooseItem')}</option>
          {stock.items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
        {item && (
          <div className="grid gap-2 sm:grid-cols-4">
            <Field label={t('purchases.unit')}>
              <select
                className={inputCls}
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                data-testid="supplier-product-unit"
              >
                <option value="">{t(`stock.units.${item.baseUnit}`)}</option>
                {item.conversions.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('purchases.unitPrice')}>
              <input
                className={inputCls}
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                data-testid="supplier-product-price"
              />
            </Field>
            <Field label={t('purchases.currency')}>
              <select
                className={inputCls}
                value={currency}
                onChange={(e) => setCurrency(e.target.value as Cur)}
                data-testid="supplier-product-currency"
              >
                <option value="CDF">CDF</option>
                <option value="USD">USD</option>
              </select>
            </Field>
            <Field label={t('purchases.reference')}>
              <input
                className={inputCls}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </Field>
          </div>
        )}
        <Message error={error} />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={`${primaryBtn} self-start`}
            disabled={!item || minor === null}
            data-testid="supplier-product-save"
          >
            {t('catalog.save')}
          </button>
        </div>
      </form>
    </div>
  );
}

function SupplierAccountView({ stock, supplier }: { stock: StockOverview; supplier: Supplier }) {
  const { t, i18n } = useTranslation();
  const { one, totals } = useMoney();
  const { data: account } = useSupplierAccount(supplier.id);
  const [dialog, setDialog] = useState<'invoice' | 'payment' | null>(null);
  void stock;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-base font-semibold" data-testid="supplier-account-balance">
        {supplier.balance.CDF === 0 && supplier.balance.USD === 0
          ? t('purchases.nothingOwed')
          : t('purchases.owed', { amount: totals(supplier.balance) })}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setDialog('invoice')}
          data-testid="supplier-invoice-new"
        >
          {t('purchases.newInvoice')}
        </button>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setDialog('payment')}
          data-testid="supplier-payment-new"
        >
          {t('purchases.newPayment')}
        </button>
      </div>
      {account && (
        <>
          <h4 className="text-sm font-semibold">{t('purchases.invoices')}</h4>
          {account.invoices.length === 0 && (
            <p className="text-sm text-muted">{t('purchases.noInvoices')}</p>
          )}
          <ul className="flex flex-col gap-1 text-sm">
            {account.invoices.map((i) => (
              <li
                key={i.id}
                className="flex flex-wrap justify-between gap-2 border-b border-line py-1"
              >
                <span>
                  {i.number} · {i.invoiceDate}
                  {i.dueDate ? ` · ${t('purchases.dueDateValue', { date: i.dueDate })}` : ''}
                  {i.overdue && (
                    <span className="ml-2 font-semibold text-danger-ink">
                      {t('purchases.overdue')}
                    </span>
                  )}
                </span>
                <span className="tabular-nums">
                  {one(i.amount, i.currency)}
                  {i.paid > 0 && (
                    <span className="text-muted">
                      {' '}
                      · {t('purchases.paidValue', { amount: one(i.paid, i.currency) })}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <h4 className="text-sm font-semibold">{t('purchases.payments')}</h4>
          {account.payments.length === 0 && (
            <p className="text-sm text-muted">{t('purchases.noPayments')}</p>
          )}
          <ul className="flex flex-col gap-1 text-sm">
            {account.payments.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap justify-between gap-2 border-b border-line py-1"
              >
                <span>
                  {new Date(p.createdAt).toLocaleDateString(i18n.language)} ·{' '}
                  {t(`purchases.payMethods.${p.method}`)}
                  {p.reference ? ` · ${p.reference}` : ''}
                </span>
                <span className="tabular-nums">{one(p.amount, p.currency)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {dialog === 'invoice' && account && (
        <InvoiceDialog
          supplier={supplier}
          receipts={account.receipts}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'payment' && account && (
        <PaymentDialog
          supplier={supplier}
          invoices={account.invoices}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function InvoiceDialog({
  supplier,
  receipts,
  onClose,
}: {
  supplier: Supplier;
  receipts: GoodsReceipt[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { invoice } = usePurchaseMutation();
  const [number, setNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today());
  const [dueDate, setDueDate] = useState('');
  const [currency, setCurrency] = useState<Cur>('CDF');
  const [amount, setAmount] = useState('');
  const [linked, setLinked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const minor = parseMoneyInput(amount, currency);
  const valid = number.trim() && minor !== null && minor > 0 && invoiceDate;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setError(null);
    try {
      const res = await invoice.mutateAsync({
        supplierId: supplier.id,
        number: number.trim(),
        invoiceDate,
        dueDate: dueDate || null,
        currency,
        amount: minor as number,
        goodsReceiptIds: linked,
      });
      if (res !== undefined) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Modal title={t('purchases.newInvoice')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="invoice-form">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('purchases.invoiceNumber')}>
            <input
              className={inputCls}
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              data-testid="invoice-number"
            />
          </Field>
          <Field label={t('purchases.invoiceDate')}>
            <input
              type="date"
              className={inputCls}
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </Field>
          <Field label={t('purchases.dueDate')}>
            <input
              type="date"
              className={inputCls}
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('purchases.amount')}>
              <input
                className={inputCls}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                data-testid="invoice-amount"
              />
            </Field>
            <Field label={t('purchases.currency')}>
              <select
                className={inputCls}
                value={currency}
                onChange={(e) => setCurrency(e.target.value as Cur)}
                data-testid="invoice-currency"
              >
                <option value="CDF">CDF</option>
                <option value="USD">USD</option>
              </select>
            </Field>
          </div>
        </div>
        {receipts.length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium">{t('purchases.linkedReceipts')}</legend>
            {receipts.map((r) => (
              <label key={r.id} className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={linked.includes(r.id)}
                  onChange={(e) =>
                    setLinked(
                      e.target.checked ? [...linked, r.id] : linked.filter((x) => x !== r.id),
                    )
                  }
                />
                {r.number} · {new Date(r.createdAt).toLocaleDateString()}
              </label>
            ))}
          </fieldset>
        )}
        <Message error={error} />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={primaryBtn}
            disabled={!valid || invoice.isPending}
            data-testid="invoice-save"
          >
            {t('catalog.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PaymentDialog({
  supplier,
  invoices,
  onClose,
}: {
  supplier: Supplier;
  invoices: { id: string; number: string; currency: Cur; amount: number; paid: number }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { one } = useMoney();
  const errorText = useErrorText();
  const { pay } = usePurchaseMutation();
  const [method, setMethod] = useState<SupplierPaymentMethod>('cash_register');
  const [currency, setCurrency] = useState<Cur>(
    supplier.balance.USD > 0 && supplier.balance.CDF <= 0 ? 'USD' : 'CDF',
  );
  const [amount, setAmount] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const minor = parseMoneyInput(amount, currency);
  const open = invoices.filter((i) => i.currency === currency && i.paid < i.amount);
  const valid = minor !== null && minor > 0;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setError(null);
    try {
      const res = await pay.mutateAsync({
        supplierId: supplier.id,
        supplierInvoiceId: invoiceId || null,
        method,
        currency,
        amount: minor as number,
        reference: reference.trim() || null,
      });
      if (res !== undefined) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <Modal title={t('purchases.newPayment')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="payment-form">
        <p className="text-sm text-muted">
          {t('purchases.owedIn', {
            amount: one(Math.max(0, supplier.balance[currency]), currency),
          })}
        </p>
        <Field label={t('purchases.payMethod')}>
          <select
            className={inputCls}
            value={method}
            onChange={(e) => setMethod(e.target.value as SupplierPaymentMethod)}
            data-testid="payment-method"
          >
            {SUPPLIER_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`purchases.payMethods.${m}`)}
              </option>
            ))}
          </select>
        </Field>
        {method === 'cash_register' && (
          <p className="text-xs text-muted">{t('purchases.cashRegisterHint')}</p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('purchases.amount')}>
            <input
              className={inputCls}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              data-testid="payment-amount"
            />
          </Field>
          <Field label={t('purchases.currency')}>
            <select
              className={inputCls}
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value as Cur);
                setInvoiceId('');
              }}
            >
              <option value="CDF">CDF</option>
              <option value="USD">USD</option>
            </select>
          </Field>
        </div>
        {open.length > 0 && (
          <Field label={t('purchases.forInvoice')}>
            <select
              className={inputCls}
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
            >
              <option value="">{t('purchases.noInvoiceLink')}</option>
              {open.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.number} · {one(i.amount - i.paid, i.currency)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t('purchases.reference')}>
          <input
            className={inputCls}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
        <Message error={error} />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={primaryBtn}
            disabled={!valid || pay.isPending}
            data-testid="payment-save"
          >
            {t('purchases.confirmPayment')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
