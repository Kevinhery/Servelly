/**
 * E8 — stock et fiches techniques (F8.1 → F8.8).
 *
 * Onglets : articles (stock par dépôt, alertes, valeur), mouvements (entrées,
 * pertes, casse, personnel, transferts), inventaire (comptage sur téléphone,
 * validation du gérant), fiches techniques, marges, dépôts.
 * Les coûts, valeurs et marges sont calculés par le serveur.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import {
  BASE_UNITS,
  MANUAL_MOVEMENTS,
  formatMoney,
  parseMoneyInput,
  type BaseUnit,
  type CatalogResponse,
  type StockItemView,
  type StockOverview,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import { useCatalog, useCatalogMutation } from '../catalog/api';
import {
  Field,
  Modal,
  cardCls,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { Boxes, Plus } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import {
  useInventories,
  useInventory,
  useMargins,
  useMovements,
  useRecipes,
  useStock,
  useStockMutation,
} from './api';

const TABS = ['items', 'movements', 'inventory', 'recipes', 'margins', 'warehouses'] as const;
type Tab = (typeof TABS)[number];

type Unit = { name: string | null; factor: number };

/** Unités proposées pour saisir une quantité : l'unité de base puis les conversions */
function unitsOf(item: Pick<StockItemView, 'conversions'>): Unit[] {
  return [
    { name: null, factor: 1 },
    ...item.conversions.map((c) => ({ name: c.name, factor: c.factor })),
  ];
}

/** « 2 casiers + 3 pièces » : décomposition pour l'affichage (pas d'argent ici) */
export function useQuantityText() {
  const { t } = useTranslation();
  return (quantity: number, item: Pick<StockItemView, 'baseUnit' | 'conversions'>) => {
    const unit = t(`stock.units.${item.baseUnit}`);
    const sign = quantity < 0 ? '−' : '';
    let rest = Math.abs(quantity);
    const parts: string[] = [];
    for (const c of [...item.conversions].sort((a, b) => b.factor - a.factor)) {
      const n = Math.floor(rest / c.factor);
      if (n > 0) parts.push(`${n} × ${c.name}`);
      rest -= n * c.factor;
    }
    if (rest > 0 || parts.length === 0) parts.push(`${rest} ${unit}`);
    return sign + parts.join(' + ');
  };
}

function Tabs({
  tabs,
  tab,
  onChange,
}: {
  tabs: readonly Tab[];
  tab: Tab;
  onChange: (t: Tab) => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="tablist" className="flex flex-wrap gap-2">
      {tabs.map((value) => (
        <button
          key={value}
          role="tab"
          type="button"
          aria-selected={tab === value}
          data-testid={`stock-tab-${value}`}
          className="min-h-10 rounded-xl border-2 border-line px-4 text-sm font-medium aria-selected:border-primary aria-selected:bg-primary aria-selected:text-on-primary"
          onClick={() => onChange(value)}
        >
          {t(`stock.tabs.${value}`)}
        </button>
      ))}
    </div>
  );
}

export function StockPage() {
  const { t } = useTranslation();
  const can = useCan();
  const { data } = useStock();
  const [params, setParams] = useSearchParams();
  const tabs = TABS.filter((x) => x !== 'margins' || can('report.view'));
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = requested && tabs.includes(requested) ? requested : 'items';
  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left" data-testid="stock-page">
      <PageHeader title={t('stock.title')} subtitle={t('stock.subtitle')} icon={Boxes} />
      <Tabs tabs={tabs} tab={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} />
      {!data ? (
        <p className="text-sm text-muted">{t('catalog.loading')}</p>
      ) : (
        <>
          {tab === 'items' && <ItemsTab stock={data} />}
          {tab === 'movements' && <MovementsTab stock={data} />}
          {tab === 'inventory' && <InventoryTab stock={data} />}
          {tab === 'recipes' && <RecipesTab stock={data} />}
          {tab === 'margins' && <MarginsTab />}
          {tab === 'warehouses' && <WarehousesTab stock={data} />}
        </>
      )}
    </div>
  );
}

// ——— Articles ———

function ItemsTab({ stock }: { stock: StockOverview }) {
  const { t, i18n } = useTranslation();
  const qty = useQuantityText();
  const [editing, setEditing] = useState<StockItemView | 'new' | null>(null);
  const alerts = stock.items.filter((i) => i.belowMin);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setEditing('new')}
          data-testid="stock-new-item"
        >
          <Plus size={16} aria-hidden="true" />
          {t('stock.newItem')}
        </button>
        <span className="text-sm text-muted" data-testid="stock-value">
          {t('stock.value', {
            cdf: formatMoney(stock.value.CDF, 'CDF', i18n.language),
            usd: formatMoney(stock.value.USD, 'USD', i18n.language),
          })}
        </span>
      </div>
      {alerts.length > 0 && (
        <div
          className={`${cardCls} flex flex-col gap-1 border-danger p-3`}
          data-testid="stock-alerts"
        >
          <strong className="text-sm text-danger-ink">
            {t('stock.alertsTitle', { count: alerts.length })}
          </strong>
          {alerts.map((i) => (
            <span key={i.id} className="text-sm">
              {t('stock.alertLine', { name: i.name, stock: qty(i.total, i) })}
              {i.reorder > 0 &&
                ` · ${t('stock.reorder', { count: i.reorder, unit: i.purchaseUnit ?? t(`stock.units.${i.baseUnit}`) })}`}
            </span>
          ))}
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {stock.items.map((i) => (
          <li
            key={i.id}
            className={`${cardCls} flex flex-wrap items-center justify-between gap-2 px-3 py-2`}
            data-testid={`stock-item-${i.name}`}
          >
            <span className="flex flex-col">
              <strong className="text-sm">{i.name}</strong>
              <span className="text-xs text-muted">
                {stock.warehouses
                  .filter((w) => i.byWarehouse[w.id] !== undefined)
                  .map((w) => `${w.name} : ${qty(i.byWarehouse[w.id] ?? 0, i)}`)
                  .join(' · ') || t('stock.empty')}
              </span>
            </span>
            <span className="flex items-center gap-3">
              <span
                className={`text-sm font-bold tabular-nums ${i.belowMin ? 'text-danger-ink' : ''}`}
                data-testid={`stock-total-${i.name}`}
              >
                {qty(i.total, i)}
              </span>
              <span className="text-xs text-muted">
                {t('stock.costPer', {
                  cost: formatMoney(i.packCost, i.costCurrency, i18n.language),
                  unit: i.packFactor > 1 ? (i.purchaseUnit ?? '') : t(`stock.units.${i.baseUnit}`),
                })}
              </span>
              <button type="button" className={secondaryBtn} onClick={() => setEditing(i)}>
                {t('stock.edit')}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {editing && (
        <ItemDialog item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function ItemDialog({ item, onClose }: { item: StockItemView | null; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { saveItem, removeItem } = useStockMutation();
  const [name, setName] = useState(item?.name ?? '');
  const [baseUnit, setBaseUnit] = useState<BaseUnit>(item?.baseUnit ?? 'piece');
  const [conversions, setConversions] = useState(
    item?.conversions.map((c) => ({ name: c.name, factor: String(c.factor) })) ?? [],
  );
  const [minLevel, setMinLevel] = useState(String(item?.minLevel ?? 0));
  const [targetLevel, setTargetLevel] = useState(String(item?.targetLevel ?? 0));
  const [purchaseUnit, setPurchaseUnit] = useState(item?.purchaseUnit ?? '');
  const [currency, setCurrency] = useState<'CDF' | 'USD'>(item?.costCurrency ?? 'USD');
  const [price, setPrice] = useState('');
  const [per, setPer] = useState(item?.purchaseUnit ?? '');
  const convList = conversions
    .filter((c) => c.name.trim() && /^\d+$/.test(c.factor) && Number(c.factor) >= 2)
    .map((c) => ({ name: c.name.trim(), factor: Number(c.factor) }));
  const priceMinor = price.trim() ? parseMoneyInput(price, currency) : null;
  const perFactor = convList.find((c) => c.name === per)?.factor ?? 1;
  const valid = name.trim().length > 0 && (price.trim() === '' || priceMinor !== null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const res = await saveItem
      .mutateAsync({
        ...(item ? { id: item.id } : {}),
        body: {
          name: name.trim(),
          baseUnit,
          conversions: convList,
          minLevel: Number(minLevel) || 0,
          targetLevel: Number(targetLevel) || 0,
          purchaseUnit: convList.some((c) => c.name === purchaseUnit) ? purchaseUnit : null,
          costCurrency: currency,
          costPrice: priceMinor,
          costPer: perFactor,
        },
      })
      .catch(() => undefined);
    if (res !== undefined) onClose();
  };
  const unitLabel = t(`stock.units.${baseUnit}`);
  return (
    <Modal title={item ? item.name : t('stock.newItem')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="stock-item-form">
        <Field label={t('catalog.name')}>
          <input
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-testid="stock-item-name"
          />
        </Field>
        <Field label={t('stock.baseUnit')}>
          <select
            className={inputCls}
            value={baseUnit}
            onChange={(e) => setBaseUnit(e.target.value as BaseUnit)}
            data-testid="stock-item-unit"
          >
            {BASE_UNITS.map((u) => (
              <option key={u} value={u}>
                {t(`stock.units.${u}`)}
              </option>
            ))}
          </select>
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{t('stock.conversions')}</legend>
          <p className="text-xs text-muted">{t('stock.conversionsHint', { unit: unitLabel })}</p>
          {conversions.map((c, i) => (
            <div key={i} className="flex gap-2">
              <input
                className={inputCls}
                placeholder={t('stock.conversionName')}
                value={c.name}
                onChange={(e) =>
                  setConversions(
                    conversions.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                  )
                }
                data-testid={`stock-conv-name-${i}`}
              />
              <input
                className={`${inputCls} w-28`}
                inputMode="numeric"
                placeholder={unitLabel}
                value={c.factor}
                onChange={(e) =>
                  setConversions(
                    conversions.map((x, j) => (j === i ? { ...x, factor: e.target.value } : x)),
                  )
                }
                data-testid={`stock-conv-factor-${i}`}
              />
            </div>
          ))}
          <button
            type="button"
            className={`${secondaryBtn} self-start`}
            onClick={() => setConversions([...conversions, { name: '', factor: '' }])}
            data-testid="stock-conv-add"
          >
            {t('stock.addConversion')}
          </button>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('stock.minLevel', { unit: unitLabel })}>
            <input
              className={inputCls}
              inputMode="numeric"
              value={minLevel}
              onChange={(e) => setMinLevel(e.target.value)}
            />
          </Field>
          <Field label={t('stock.targetLevel', { unit: unitLabel })}>
            <input
              className={inputCls}
              inputMode="numeric"
              value={targetLevel}
              onChange={(e) => setTargetLevel(e.target.value)}
            />
          </Field>
        </div>
        <Field label={t('stock.purchaseUnit')}>
          <select
            className={inputCls}
            value={purchaseUnit}
            onChange={(e) => setPurchaseUnit(e.target.value)}
          >
            <option value="">{unitLabel}</option>
            {convList.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{t('stock.cost')}</legend>
          <p className="text-xs text-muted">{t('stock.costHint')}</p>
          <div className="grid grid-cols-3 gap-2">
            <select
              className={inputCls}
              value={currency}
              onChange={(e) => setCurrency(e.target.value as 'CDF' | 'USD')}
            >
              <option value="USD">USD</option>
              <option value="CDF">CDF</option>
            </select>
            <input
              className={inputCls}
              inputMode="decimal"
              placeholder={item ? '' : '0'}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              data-testid="stock-item-price"
            />
            <select className={inputCls} value={per} onChange={(e) => setPer(e.target.value)}>
              <option value="">{t('stock.perUnit', { unit: unitLabel })}</option>
              {convList.map((c) => (
                <option key={c.name} value={c.name}>
                  {t('stock.perUnit', { unit: c.name })}
                </option>
              ))}
            </select>
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={`${primaryBtn} min-h-12`}
            disabled={!valid || saveItem.isPending}
            data-testid="stock-item-save"
          >
            {t('catalog.save')}
          </button>
          {item && (
            <button
              type="button"
              className={secondaryBtn}
              onClick={async () => {
                const ok = await removeItem.mutateAsync(item.id).catch(() => undefined);
                if (ok !== undefined) onClose();
              }}
            >
              {t('catalog.delete')}
            </button>
          )}
        </div>
        {(saveItem.isError || removeItem.isError) && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorText(saveItem.error ?? removeItem.error)}
          </p>
        )}
      </form>
    </Modal>
  );
}

// ——— Mouvements ———

function QuantityInput({
  item,
  value,
  unit,
  onValue,
  onUnit,
  testid,
}: {
  item: StockItemView | undefined;
  value: string;
  unit: number;
  onValue: (v: string) => void;
  onUnit: (factor: number) => void;
  testid: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2">
      <input
        className={`${inputCls} w-28`}
        inputMode="numeric"
        value={value}
        onChange={(e) => onValue(e.target.value)}
        data-testid={testid}
      />
      <select className={inputCls} value={unit} onChange={(e) => onUnit(Number(e.target.value))}>
        {(item ? unitsOf(item) : [{ name: null, factor: 1 }]).map((u) => (
          <option key={u.factor} value={u.factor}>
            {u.name ?? (item ? t(`stock.units.${item.baseUnit}`) : '')}
          </option>
        ))}
      </select>
    </div>
  );
}

function MovementsTab({ stock }: { stock: StockOverview }) {
  const { t, i18n } = useTranslation();
  const qty = useQuantityText();
  const [dialog, setDialog] = useState<'move' | 'transfer' | null>(null);
  const { data: moves = [] } = useMovements();
  const itemOf = (id: string) => stock.items.find((i) => i.id === id);
  const whOf = (id: string) => stock.warehouses.find((w) => w.id === id)?.name ?? '';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setDialog('move')}
          data-testid="stock-new-movement"
        >
          {t('stock.newMovement')}
        </button>
        {stock.warehouses.length > 1 && (
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => setDialog('transfer')}
            data-testid="stock-new-transfer"
          >
            {t('stock.newTransfer')}
          </button>
        )}
      </div>
      <ul className="flex flex-col gap-1" data-testid="stock-movements">
        {moves.map((m) => {
          const item = itemOf(m.stockItemId);
          return (
            <li
              key={m.id}
              className="flex flex-wrap justify-between gap-2 rounded-xl bg-sunken px-3 py-2 text-sm"
            >
              <span>
                <strong>{t(`stock.types.${m.type}`)}</strong> · {item?.name ?? ''} ·{' '}
                {whOf(m.warehouseId)}
                {m.reason && m.reason !== 'inventory' && m.reason !== 'credit_note'
                  ? ` · ${m.reason}`
                  : ''}
              </span>
              <span className="flex gap-3">
                <span
                  className={`tabular-nums ${m.quantity < 0 ? 'text-danger-ink' : 'text-success-ink'}`}
                >
                  {m.quantity > 0 ? '+' : ''}
                  {item ? qty(m.quantity, item) : m.quantity}
                </span>
                <span className="text-muted">
                  {new Date(m.createdAt).toLocaleString(i18n.language)}
                  {m.userName ? ` · ${m.userName}` : ''}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {dialog === 'move' && <MovementDialog stock={stock} onClose={() => setDialog(null)} />}
      {dialog === 'transfer' && <TransferDialog stock={stock} onClose={() => setDialog(null)} />}
    </div>
  );
}

function MovementDialog({ stock, onClose }: { stock: StockOverview; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { move } = useStockMutation();
  const [type, setType] = useState<(typeof MANUAL_MOVEMENTS)[number]>('entry');
  const [itemId, setItemId] = useState(stock.items[0]?.id ?? '');
  const [warehouseId, setWarehouseId] = useState(
    stock.warehouses.find((w) => w.isDefault)?.id ?? stock.warehouses[0]?.id ?? '',
  );
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState(1);
  const [price, setPrice] = useState('');
  const [reason, setReason] = useState('');
  const item = stock.items.find((i) => i.id === itemId);
  const n = /^\d+$/.test(quantity) ? Number(quantity) * unit : 0;
  const totalCost =
    type === 'entry' && price.trim() && item ? parseMoneyInput(price, item.costCurrency) : null;
  const valid = n > 0 && reason.trim().length >= 2 && (price.trim() === '' || totalCost !== null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const res = await move
      .mutateAsync({
        type,
        stockItemId: itemId,
        warehouseId,
        quantity: n,
        totalCost,
        reason: reason.trim(),
      })
      .catch(() => undefined);
    if (res !== undefined) onClose();
  };
  return (
    <Modal title={t('stock.newMovement')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {MANUAL_MOVEMENTS.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={type === m}
              className={`${secondaryBtn} aria-checked:border-primary aria-checked:bg-primary aria-checked:text-on-primary`}
              onClick={() => setType(m)}
              data-testid={`movement-type-${m}`}
            >
              {t(`stock.types.${m}`)}
            </button>
          ))}
        </div>
        <Field label={t('stock.item')}>
          <select
            className={inputCls}
            value={itemId}
            onChange={(e) => {
              setItemId(e.target.value);
              setUnit(1);
            }}
            data-testid="movement-item"
          >
            {stock.items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </Field>
        {stock.warehouses.length > 1 && (
          <Field label={t('stock.warehouse')}>
            <select
              className={inputCls}
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
            >
              {stock.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t('stock.quantity')}>
          <QuantityInput
            item={item}
            value={quantity}
            unit={unit}
            onValue={setQuantity}
            onUnit={setUnit}
            testid="movement-quantity"
          />
        </Field>
        {type === 'entry' && item && (
          <Field label={t('stock.totalPaid', { currency: item.costCurrency })}>
            <input
              className={inputCls}
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              data-testid="movement-price"
            />
          </Field>
        )}
        <Field label={t('upload.reason')}>
          <input
            className={inputCls}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            data-testid="movement-reason"
          />
        </Field>
        <button
          type="submit"
          className={`${primaryBtn} min-h-12`}
          disabled={!valid || move.isPending}
          data-testid="movement-save"
        >
          {t('catalog.save')}
        </button>
        {move.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorText(move.error)}
          </p>
        )}
      </form>
    </Modal>
  );
}

function TransferDialog({ stock, onClose }: { stock: StockOverview; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { transfer } = useStockMutation();
  const [itemId, setItemId] = useState(stock.items[0]?.id ?? '');
  const [from, setFrom] = useState(stock.warehouses[0]?.id ?? '');
  const [to, setTo] = useState(stock.warehouses[1]?.id ?? '');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState(1);
  const item = stock.items.find((i) => i.id === itemId);
  const n = /^\d+$/.test(quantity) ? Number(quantity) * unit : 0;
  const valid = n > 0 && from !== to;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const res = await transfer
      .mutateAsync({ stockItemId: itemId, fromWarehouseId: from, toWarehouseId: to, quantity: n })
      .catch(() => undefined);
    if (res !== undefined) onClose();
  };
  const select = (value: string, set: (v: string) => void) => (
    <select className={inputCls} value={value} onChange={(e) => set(e.target.value)}>
      {stock.warehouses.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
        </option>
      ))}
    </select>
  );
  return (
    <Modal title={t('stock.newTransfer')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <Field label={t('stock.item')}>
          <select
            className={inputCls}
            value={itemId}
            onChange={(e) => {
              setItemId(e.target.value);
              setUnit(1);
            }}
          >
            {stock.items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('stock.from')}>{select(from, setFrom)}</Field>
          <Field label={t('stock.to')}>{select(to, setTo)}</Field>
        </div>
        <Field label={t('stock.quantity')}>
          <QuantityInput
            item={item}
            value={quantity}
            unit={unit}
            onValue={setQuantity}
            onUnit={setUnit}
            testid="transfer-quantity"
          />
        </Field>
        <button
          type="submit"
          className={`${primaryBtn} min-h-12`}
          disabled={!valid || transfer.isPending}
        >
          {t('catalog.save')}
        </button>
        {transfer.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorText(transfer.error)}
          </p>
        )}
      </form>
    </Modal>
  );
}

// ——— Inventaire (F8.6) ———

function InventoryTab({ stock }: { stock: StockOverview }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const errorText = useErrorText();
  const qty = useQuantityText();
  const { data: list = [] } = useInventories();
  const m = useStockMutation();
  const open = list.find((i) => i.status === 'open');
  const { data: inv } = useInventory(open?.id ?? null);
  const [warehouseId, setWarehouseId] = useState(
    stock.warehouses.find((w) => w.isDefault)?.id ?? '',
  );
  const [counts, setCounts] = useState<Record<string, string>>({});
  // Comptage dans l'unité choisie (bouteilles, casiers…) ; converti en unité de base
  const [units, setUnits] = useState<Record<string, number>>({});
  const whName = (id: string) => stock.warehouses.find((w) => w.id === id)?.name ?? '';
  const error = [m.startInventory, m.count, m.validateInventory, m.cancelInventory].find(
    (x) => x.isError,
  )?.error;

  if (!open || !inv) {
    return (
      <div className={`${cardCls} flex flex-col gap-3 p-4`}>
        <p className="text-sm text-muted">{t('stock.inventoryHint')}</p>
        <div className="flex flex-wrap gap-2">
          {stock.warehouses.length > 1 && (
            <select
              className={`${inputCls} w-auto`}
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
            >
              {stock.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={primaryBtn}
            onClick={() => m.startInventory.mutate(warehouseId || (stock.warehouses[0]?.id ?? ''))}
            data-testid="inventory-start"
          >
            {t('stock.inventoryStart')}
          </button>
        </div>
        {list
          .filter((i) => i.status !== 'open')
          .slice(0, 5)
          .map((i) => (
            <p key={i.id} className="text-xs text-muted">
              {t(`stock.inventoryStatus.${i.status}`)} · {whName(i.warehouseId)} ·{' '}
              {new Date(i.closedAt ?? i.createdAt).toLocaleString(i18n.language)}
            </p>
          ))}
        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorText(error)}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="inventory-open">
      <p className="text-sm">{t('stock.inventoryOpen', { warehouse: whName(inv.warehouseId) })}</p>
      <ul className="flex flex-col gap-2">
        {stock.items.map((item) => {
          const c = inv.counts.find((x) => x.stockItemId === item.id);
          return (
            <li
              key={item.id}
              className={`${cardCls} flex flex-wrap items-center justify-between gap-2 px-3 py-2`}
            >
              <span className="flex flex-col">
                <strong className="text-sm">{item.name}</strong>
                {c && (
                  <span
                    className={`text-xs ${c.difference === 0 ? 'text-success-ink' : 'text-danger-ink'}`}
                    data-testid={`inventory-diff-${item.name}`}
                  >
                    {t('stock.counted', {
                      counted: qty(c.counted, item),
                      expected: qty(c.expectedAtCount, item),
                    })}
                    {c.difference !== 0 &&
                      ` · ${t('stock.difference', { diff: (c.difference > 0 ? '+' : '') + qty(c.difference, item) })}`}
                  </span>
                )}
              </span>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = counts[item.id] ?? '';
                  if (!/^\d+$/.test(v)) return;
                  m.count.mutate({
                    id: inv.id,
                    stockItemId: item.id,
                    counted: Number(v) * (units[item.id] ?? 1),
                  });
                  setCounts({ ...counts, [item.id]: '' });
                }}
              >
                <QuantityInput
                  item={item}
                  value={counts[item.id] ?? ''}
                  unit={units[item.id] ?? 1}
                  onValue={(v) => setCounts({ ...counts, [item.id]: v })}
                  onUnit={(f) => setUnits({ ...units, [item.id]: f })}
                  testid={`inventory-count-${item.name}`}
                />
                <button
                  type="submit"
                  className={secondaryBtn}
                  data-testid={`inventory-save-${item.name}`}
                >
                  {t('stock.count')}
                </button>
              </form>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        {can('stock.inventory_validate') ? (
          <button
            type="button"
            className={`${primaryBtn} min-h-12`}
            onClick={() => m.validateInventory.mutate(inv.id)}
            data-testid="inventory-validate"
          >
            {t('stock.inventoryValidate')}
          </button>
        ) : (
          <p className="text-sm text-muted">{t('stock.inventoryManager')}</p>
        )}
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => m.cancelInventory.mutate(inv.id)}
        >
          {t('stock.inventoryCancel')}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {errorText(error)}
        </p>
      )}
    </div>
  );
}

// ——— Fiches techniques (F8.2) ———

type Owner = { type: 'product' | 'variant' | 'modifier'; id: string; name: string };

function ownersOf(catalog: CatalogResponse): Owner[] {
  const out: Owner[] = [];
  for (const p of catalog.products) {
    out.push({ type: 'product', id: p.id, name: p.name });
    for (const v of catalog.variants.filter((x) => x.productId === p.id)) {
      out.push({ type: 'variant', id: v.id, name: `${p.name} — ${v.name}` });
    }
  }
  for (const m of catalog.modifiers) out.push({ type: 'modifier', id: m.id, name: `+ ${m.name}` });
  return out;
}

function RecipesTab({ stock }: { stock: StockOverview }) {
  const { t } = useTranslation();
  const { data: catalog } = useCatalog();
  const { data: recipes = [] } = useRecipes();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Owner | null>(null);
  if (!catalog) return null;
  const q = search.trim().toLowerCase();
  const owners = ownersOf(catalog).filter((o) => !q || o.name.toLowerCase().includes(q));
  const linesOf = (o: Owner) => recipes.filter((r) => r.ownerType === o.type && r.ownerId === o.id);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">{t('stock.recipesHint')}</p>
      <input
        className={inputCls}
        placeholder={t('stock.search')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <ul className="flex flex-col gap-1">
        {owners.map((o) => {
          const lines = linesOf(o);
          return (
            <li
              key={`${o.type}-${o.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sunken px-3 py-2 text-sm"
              data-testid={`recipe-${o.name}`}
            >
              <span className="flex flex-col">
                <strong>{o.name}</strong>
                <span className="text-xs text-muted">
                  {lines.length === 0
                    ? t('stock.noRecipe')
                    : lines
                        .map((l) => {
                          const item = stock.items.find((i) => i.id === l.stockItemId);
                          return `${item?.name ?? ''} ${l.quantity} ${item ? t(`stock.units.${item.baseUnit}`) : ''}`;
                        })
                        .join(' · ')}
                </span>
              </span>
              <button type="button" className={secondaryBtn} onClick={() => setEditing(o)}>
                {t('stock.edit')}
              </button>
            </li>
          );
        })}
      </ul>
      {editing && (
        <RecipeDialog
          owner={editing}
          stock={stock}
          initial={linesOf(editing).map((l) => ({
            stockItemId: l.stockItemId,
            quantity: String(l.quantity),
          }))}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function RecipeDialog({
  owner,
  stock,
  initial,
  onClose,
}: {
  owner: Owner;
  stock: StockOverview;
  initial: { stockItemId: string; quantity: string }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { saveRecipe } = useStockMutation();
  const [lines, setLines] = useState(initial);
  const clean = lines.filter(
    (l) => l.stockItemId && /^\d+$/.test(l.quantity) && Number(l.quantity) > 0,
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await saveRecipe
      .mutateAsync({
        ownerType: owner.type,
        ownerId: owner.id,
        lines: clean.map((l) => ({ stockItemId: l.stockItemId, quantity: Number(l.quantity) })),
      })
      .catch(() => undefined);
    if (res !== undefined) onClose();
  };
  return (
    <Modal title={t('stock.recipeOf', { name: owner.name })} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="recipe-form">
        <p className="text-xs text-muted">{t('stock.recipeHint')}</p>
        {lines.map((l, i) => {
          const item = stock.items.find((x) => x.id === l.stockItemId);
          return (
            <div key={i} className="flex gap-2">
              <select
                className={inputCls}
                value={l.stockItemId}
                onChange={(e) =>
                  setLines(
                    lines.map((x, j) => (j === i ? { ...x, stockItemId: e.target.value } : x)),
                  )
                }
                data-testid={`recipe-item-${i}`}
              >
                <option value="">—</option>
                {stock.items.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                className={`${inputCls} w-24`}
                inputMode="numeric"
                value={l.quantity}
                onChange={(e) =>
                  setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))
                }
                data-testid={`recipe-qty-${i}`}
              />
              <span className="self-center text-sm text-muted">
                {item ? t(`stock.units.${item.baseUnit}`) : ''}
              </span>
            </div>
          );
        })}
        <button
          type="button"
          className={`${secondaryBtn} self-start`}
          onClick={() => setLines([...lines, { stockItemId: '', quantity: '' }])}
          data-testid="recipe-add"
        >
          {t('stock.addIngredient')}
        </button>
        <button
          type="submit"
          className={`${primaryBtn} min-h-12`}
          disabled={saveRecipe.isPending}
          data-testid="recipe-save"
        >
          {t('catalog.save')}
        </button>
        {saveRecipe.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorText(saveRecipe.error)}
          </p>
        )}
      </form>
    </Modal>
  );
}

// ——— Marges (F8.8) ———

function MarginsTab() {
  const { t, i18n } = useTranslation();
  const { data = [] } = useMargins();
  const money = (n: number, c: 'CDF' | 'USD') => formatMoney(n, c, i18n.language);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted">{t('stock.marginsHint')}</p>
      <table className="w-full text-sm" data-testid="stock-margins">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 font-medium">{t('stock.product')}</th>
            <th className="py-1 text-right font-medium">{t('stock.priceHt')}</th>
            <th className="py-1 text-right font-medium">{t('stock.recipeCost')}</th>
            <th className="py-1 text-right font-medium">{t('stock.margin')}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((m) => (
            <tr key={`${m.productId}-${m.variantId ?? ''}`} className="border-t border-line">
              <td className="py-1">{m.name}</td>
              <td className="py-1 text-right tabular-nums">{money(m.priceHt, m.currency)}</td>
              <td className="py-1 text-right tabular-nums">
                {m.hasRecipe ? money(m.cost, m.currency) : t('stock.noRecipe')}
              </td>
              <td
                className={`py-1 text-right font-bold tabular-nums ${m.margin < 0 ? 'text-danger-ink' : ''}`}
              >
                {m.hasRecipe
                  ? `${money(m.margin, m.currency)}${m.marginBp !== null ? ` · ${Math.round(m.marginBp / 100)} %` : ''}`
                  : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ——— Dépôts (règle 6) ———

function WarehousesTab({ stock }: { stock: StockOverview }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data: catalog } = useCatalog();
  const { saveWarehouse } = useStockMutation();
  const { save } = useCatalogMutation();
  const [name, setName] = useState('');
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-1">
        {stock.warehouses.map((w) => (
          <li key={w.id} className="rounded-xl bg-sunken px-3 py-2 text-sm">
            <strong>{w.name}</strong>
            {w.isDefault && <span className="text-muted"> · {t('stock.defaultWarehouse')}</span>}
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const res = await saveWarehouse.mutateAsync({ name: name.trim() }).catch(() => undefined);
          if (res !== undefined) setName('');
        }}
      >
        <input
          className={inputCls}
          placeholder={t('stock.warehouseName')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-testid="warehouse-name"
        />
        <button type="submit" className={primaryBtn} data-testid="warehouse-add">
          {t('stock.addWarehouse')}
        </button>
      </form>
      {catalog && stock.warehouses.length > 1 && (
        <section className={`${cardCls} flex flex-col gap-2 p-4`}>
          <h4 className="text-sm font-bold">{t('stock.prepStationWarehouse')}</h4>
          {catalog.prepStations.map((ps) => (
            <label key={ps.id} className="flex items-center justify-between gap-2 text-sm">
              {ps.name}
              <select
                className={`${inputCls} w-auto`}
                value={ps.warehouseId ?? ''}
                onChange={(e) =>
                  save.mutate({
                    entity: 'prep-stations',
                    id: ps.id,
                    body: {
                      name: ps.name,
                      printer: ps.printer,
                      warnMinutes: ps.warnMinutes,
                      lateMinutes: ps.lateMinutes,
                      sortOrder: ps.sortOrder,
                      warehouseId: e.target.value || null,
                    },
                  })
                }
                data-testid={`prep-warehouse-${ps.name}`}
              >
                <option value="">{t('stock.defaultWarehouse')}</option>
                {stock.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </section>
      )}
      {(saveWarehouse.isError || save.isError) && (
        <p role="alert" className="text-sm text-danger-ink">
          {errorText(saveWarehouse.error ?? save.error)}
        </p>
      )}
    </div>
  );
}
