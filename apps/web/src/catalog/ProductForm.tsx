import { useState, type FormEvent } from 'react';
import { Camera, ImagePlus, Images } from '../components/icons';
import { useTranslation } from 'react-i18next';
import {
  formatMoney,
  GALLERY_PREFIX,
  suggestGalleryImage,
  minuteToTime,
  moneyToInput,
  parseMoneyInput,
  timeToMinute,
  type CatalogResponse,
  type Product,
} from '@restokasa/shared';
import { useCatalogMutation } from './api';
import { ModifierLinks, Variants } from './ProductExtras';
import {
  dangerBtn,
  Field,
  inputCls,
  Modal,
  primaryBtn,
  resizePhoto,
  secondaryBtn,
  useErrorText,
} from './ui';
import { GALLERY_IMAGES, galleryUrl, photoSrc } from '../gallery/gallery';

const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** Nom de famille avec son parent : « Boissons › Bières » */
export function familyLabel(catalog: CatalogResponse, familyId: string): string {
  const family = catalog.families.find((f) => f.id === familyId);
  if (!family) return '';
  const parent = family.parentId ? catalog.families.find((f) => f.id === family.parentId) : null;
  return parent ? `${parent.name} › ${family.name}` : family.name;
}

/** F7.1 — fiche produit : nom, famille, prix TTC, TVA, poste, couleur, code-barres, photo. */
/**
 * Famille proposée pour un nouveau produit : la première sous-famille, sinon la
 * première famille. Jamais une valeur vide quand une famille existe (le menu
 * afficherait un nom sans qu'il soit vraiment choisi).
 */
export function defaultFamilyId(catalog: CatalogResponse): string {
  return (catalog.families.find((f) => f.parentId) ?? catalog.families[0])?.id ?? '';
}

/** Couleurs proposées aux nouvelles familles, à tour de rôle */
const FAMILY_COLORS = ['#0F3D4C', '#C2410C', '#15803D', '#7C3AED', '#B45309', '#0E7490', '#BE123C'];

export function ProductForm({
  catalog,
  product,
  onClose,
}: {
  catalog: CatalogResponse;
  product: Product | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const { save, remove } = useCatalogMutation();
  const defaultTax = catalog.taxRates.find((r) => r.rateBp === 1600) ?? catalog.taxRates[0];
  const [form, setForm] = useState({
    name: product?.name ?? '',
    familyId: product?.familyId ?? defaultFamilyId(catalog),
    currency: product?.currency ?? ('CDF' as 'CDF' | 'USD'),
    price: product ? moneyToInput(product.basePrice, product.currency) : '',
    taxRateId: product?.taxRateId ?? defaultTax?.id ?? '',
    prepStationId: product?.prepStationId ?? '',
    color: product?.color ?? '',
    barcode: product?.barcode ?? '',
    photo: product?.photo ?? null,
    featured: product?.featured ?? false,
  });
  const [error, setError] = useState<string | null>(null);
  // Lot A — galerie d'images ouverte sous la photo ; image proposée d'après le nom
  const [galleryOpen, setGalleryOpen] = useState(false);
  const suggestion = form.photo ? null : suggestGalleryImage(form.name);
  const [addingFamily, setAddingFamily] = useState(false);
  const [familyName, setFamilyName] = useState('');
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  /** Nouvelle famille créée depuis la fiche produit, puis choisie */
  const addFamily = async () => {
    const name = familyName.trim();
    if (!name) return;
    setError(null);
    try {
      const created = await save.mutateAsync({
        entity: 'families',
        body: {
          name,
          parentId: null,
          color: FAMILY_COLORS[catalog.families.length % FAMILY_COLORS.length],
          icon: null,
        },
      });
      if (created) {
        set({ familyId: created.id });
        setAddingFamily(false);
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** Photo choisie ou prise : réduite, sinon message clair (format non lu, ex. HEIC) */
  const pickPhoto = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setError(null);
    try {
      set({ photo: await resizePhoto(file) });
    } catch {
      setError(t('catalog.photoUnreadable'));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.familyId) return setError(t('catalog.chooseFamily'));
    const basePrice = parseMoneyInput(form.price, form.currency);
    if (basePrice === null) return setError(t('catalog.invalidPrice'));
    try {
      const result = await save.mutateAsync({
        entity: 'products',
        id: product?.id ?? null,
        body: {
          name: form.name,
          familyId: form.familyId,
          basePrice,
          currency: form.currency,
          taxRateId: form.taxRateId,
          prepStationId: form.prepStationId || null,
          color: form.color || null,
          barcode: form.barcode.trim() || null,
          photo: form.photo,
          featured: form.featured,
          sortOrder: product?.sortOrder ?? 0,
        },
      });
      if (result) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const del = async () => {
    if (!product || !window.confirm(t('catalog.confirmDelete', { name: product.name }))) return;
    try {
      if ((await remove.mutateAsync({ entity: 'products', id: product.id })) !== null) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Modal title={product ? product.name : t('catalog.newProduct')} onClose={onClose}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} data-testid="product-form">
        <Field label={t('catalog.name')}>
          <input
            className={inputCls}
            required
            maxLength={80}
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
            data-testid="product-name"
          />
        </Field>
        <div className="flex flex-col gap-1 text-left text-base font-medium">
          <span id="product-family-label">{t('catalog.family')}</span>
          {addingFamily ? (
            <div className="flex gap-2">
              <input
                className={inputCls}
                autoFocus
                maxLength={60}
                placeholder={t('catalog.newFamilyName')}
                aria-labelledby="product-family-label"
                value={familyName}
                onChange={(e) => setFamilyName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void addFamily();
                  }
                }}
                data-testid="product-new-family-name"
              />
              <button
                type="button"
                className={primaryBtn}
                disabled={!familyName.trim() || save.isPending}
                onClick={() => void addFamily()}
                data-testid="product-new-family-save"
              >
                {t('catalog.add')}
              </button>
              <button type="button" className={secondaryBtn} onClick={() => setAddingFamily(false)}>
                {t('catalog.cancel')}
              </button>
            </div>
          ) : catalog.families.length === 0 ? (
            <p
              className="rounded-xl border border-dashed border-line-strong px-3 py-2 text-sm font-normal text-muted"
              data-testid="product-no-family"
            >
              {t('catalog.noFamilyYet')}
            </p>
          ) : (
            <select
              className={inputCls}
              required
              aria-labelledby="product-family-label"
              value={form.familyId}
              onChange={(e) => set({ familyId: e.target.value })}
              data-testid="product-family"
            >
              {catalog.families.map((f) => (
                <option key={f.id} value={f.id}>
                  {familyLabel(catalog, f.id)}
                </option>
              ))}
            </select>
          )}
          {!addingFamily && (
            <button
              type="button"
              className="self-start text-sm font-semibold text-primary-ink underline-offset-4 hover:underline"
              onClick={() => {
                setFamilyName('');
                setAddingFamily(true);
              }}
              data-testid="product-add-family"
            >
              {t('catalog.addFamilyInline')}
            </button>
          )}
        </div>
        <Field label={t('catalog.priceTtc')}>
          <div className="flex gap-2">
            <input
              className={inputCls}
              inputMode="decimal"
              required
              value={form.price}
              onChange={(e) => set({ price: e.target.value })}
              data-testid="product-price"
            />
            <select
              className={`${inputCls} w-28`}
              value={form.currency}
              onChange={(e) => set({ currency: e.target.value as 'CDF' | 'USD' })}
              aria-label={t('catalog.currency')}
              data-testid="product-currency"
            >
              <option value="CDF">CDF</option>
              <option value="USD">USD</option>
            </select>
          </div>
        </Field>
        <Field label={t('catalog.tax')}>
          <select
            className={inputCls}
            value={form.taxRateId}
            onChange={(e) => set({ taxRateId: e.target.value })}
          >
            {catalog.taxRates.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('catalog.prepStation')}>
          <select
            className={inputCls}
            value={form.prepStationId}
            onChange={(e) => set({ prepStationId: e.target.value })}
          >
            <option value="">{t('catalog.none')}</option>
            {catalog.prepStations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('catalog.barcode')}>
          <input
            className={inputCls}
            value={form.barcode}
            onChange={(e) => set({ barcode: e.target.value })}
          />
        </Field>
        {/* F16.6 — plat du jour mis en avant sur l'accueil */}
        <label className="flex min-h-12 items-center gap-3 self-end text-base font-medium">
          <input
            type="checkbox"
            className="h-6 w-6 accent-[var(--sv-primary)]"
            checked={form.featured}
            onChange={(e) => set({ featured: e.target.checked })}
            data-testid="product-featured"
          />
          {t('catalog.featured')}
        </label>
        <Field label={t('catalog.buttonColor')}>
          <div className="flex items-center gap-2">
            <input
              type="color"
              className="h-12 w-16 rounded-lg"
              value={form.color || '#0F3D4C'}
              onChange={(e) => set({ color: e.target.value })}
            />
            {form.color && (
              <button type="button" className={secondaryBtn} onClick={() => set({ color: '' })}>
                {t('catalog.familyColor')}
              </button>
            )}
          </div>
        </Field>
        <div className="sm:col-span-2">
          <Field label={t('catalog.photo')}>
            <div className="flex flex-wrap items-center gap-3">
              {form.photo ? (
                <img
                  src={photoSrc(form.photo)}
                  alt=""
                  className="h-20 w-20 rounded-xl border border-line object-cover"
                  data-testid="product-photo-preview"
                />
              ) : (
                <span className="flex h-20 w-20 items-center justify-center rounded-xl border border-dashed border-line-strong text-muted">
                  <ImagePlus size={26} aria-hidden />
                </span>
              )}
              <label className={`${secondaryBtn} cursor-pointer`}>
                <ImagePlus size={18} aria-hidden />
                {form.photo ? t('catalog.changePhoto') : t('catalog.choosePhoto')}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => void pickPhoto(e.currentTarget)}
                  data-testid="product-photo"
                />
              </label>
              {/* Téléphone ou tablette : l'appareil photo s'ouvre directement */}
              <label className={`${secondaryBtn} cursor-pointer [@media(pointer:fine)]:hidden`}>
                <Camera size={18} aria-hidden />
                {t('catalog.takePhoto')}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  onChange={(e) => void pickPhoto(e.currentTarget)}
                />
              </label>
              <button
                type="button"
                className={secondaryBtn}
                aria-expanded={galleryOpen}
                onClick={() => setGalleryOpen((o) => !o)}
                data-testid="product-gallery-open"
              >
                <Images size={18} aria-hidden />
                {t('gallery.choose')}
              </button>
              {form.photo && (
                <button type="button" className={secondaryBtn} onClick={() => set({ photo: null })}>
                  {t('catalog.removePhoto')}
                </button>
              )}
            </div>
          </Field>
          {suggestion && (
            <button
              type="button"
              className="mt-2 flex items-center gap-3 self-start rounded-xl border border-line bg-surface p-2 pr-4 text-left text-sm hover:bg-sunken"
              onClick={() => set({ photo: `${GALLERY_PREFIX}${suggestion}` })}
              data-testid="product-gallery-suggestion"
            >
              <img src={galleryUrl(suggestion)} alt="" className="size-12 rounded-lg" />
              <span>
                <span className="block font-semibold">{t('gallery.suggested')}</span>
                <span className="text-muted">{t(`gallery.images.${suggestion}`)}</span>
              </span>
            </button>
          )}
          {galleryOpen && (
            <ul
              ref={(el) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}
              className="mt-2 grid grid-cols-4 gap-2 rounded-xl border border-line bg-sunken p-2 sm:grid-cols-6 lg:grid-cols-8"
              data-testid="product-gallery"
            >
              {GALLERY_IMAGES.map((key) => {
                const chosen = form.photo === `${GALLERY_PREFIX}${key}`;
                return (
                  <li key={key}>
                    <button
                      type="button"
                      className={`flex w-full flex-col items-center gap-1 rounded-lg p-1 text-xs ${
                        chosen ? 'bg-surface ring-2 ring-primary' : 'hover:bg-surface'
                      }`}
                      aria-pressed={chosen}
                      onClick={() => {
                        set({ photo: `${GALLERY_PREFIX}${key}` });
                        setGalleryOpen(false);
                      }}
                      data-testid={`product-gallery-${key}`}
                    >
                      <img src={galleryUrl(key)} alt="" className="size-14 rounded-lg" />
                      <span className="w-full truncate text-center">
                        {t(`gallery.images.${key}`)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && (
          <p role="alert" className="text-base text-danger-ink sm:col-span-2">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-between gap-3 sm:col-span-2">
          <button
            type="submit"
            className={primaryBtn}
            disabled={save.isPending}
            data-testid="product-save"
          >
            {t('catalog.save')}
          </button>
          {product && (
            <button type="button" className={dangerBtn} onClick={del}>
              {t('catalog.delete')}
            </button>
          )}
        </div>
      </form>

      {product && <Variants catalog={catalog} product={product} locale={i18n.language} />}
      {product && <ModifierLinks catalog={catalog} product={product} />}
      {product && <PriceRules catalog={catalog} product={product} locale={i18n.language} />}
    </Modal>
  );
}

/** F7.4 — prix spéciaux du produit : par zone, par horaire, ou les deux. */
function PriceRules({
  catalog,
  product,
  locale,
}: {
  catalog: CatalogResponse;
  product: Product;
  locale: string;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { save, remove } = useCatalogMutation();
  const rules = catalog.priceRules.filter((r) => r.productId === product.id);
  const variants = catalog.variants.filter((v) => v.productId === product.id);
  const variantName = (id: string | null) =>
    id ? (variants.find((v) => v.id === id)?.name ?? '?') : null;
  const [form, setForm] = useState({
    label: '',
    variantId: '',
    zoneId: '',
    start: '',
    end: '',
    days: 0,
    price: '',
  });
  const [error, setError] = useState<string | null>(null);
  const zoneName = (id: string | null) =>
    id ? (catalog.zones.find((z) => z.id === id)?.name ?? '?') : t('catalog.allZones');

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const price = parseMoneyInput(form.price, product.currency);
    if (price === null) return setError(t('catalog.invalidPrice'));
    const startMinute = form.start ? timeToMinute(form.start) : null;
    const endMinute = form.end ? timeToMinute(form.end) : null;
    if ((form.start && startMinute === null) || (form.end && endMinute === null)) {
      return setError(t('catalog.invalidTime'));
    }
    try {
      const result = await save.mutateAsync({
        entity: 'price-rules',
        body: {
          productId: product.id,
          variantId: form.variantId || null,
          zoneId: form.zoneId || null,
          startMinute,
          endMinute,
          daysMask: form.days || null,
          price,
          label: form.label.trim() || null,
        },
      });
      if (result) {
        setForm({ label: '', variantId: '', zoneId: '', start: '', end: '', days: 0, price: '' });
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <section className="mt-8 border-t border-line pt-6">
      <h4 className="mb-1 text-lg font-semibold">{t('catalog.priceRules')}</h4>
      <p className="mb-4 text-base opacity-70">
        {t('catalog.priceRulesHelp', {
          price: formatMoney(product.basePrice, product.currency, locale),
        })}
      </p>
      <ul className="mb-4 flex flex-col gap-2" data-testid="price-rules">
        {rules.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sunken px-4 py-2"
          >
            <span className="text-base">
              <strong>{r.label ?? t('catalog.specialPrice')}</strong>
              {variantName(r.variantId) && <> · {variantName(r.variantId)}</>} ·{' '}
              {zoneName(r.zoneId)}
              {r.startMinute !== null && r.endMinute !== null && (
                <>
                  {' '}
                  · {minuteToTime(r.startMinute)}–{minuteToTime(r.endMinute)}
                </>
              )}
              {r.daysMask !== null && (
                <>
                  {' '}
                  ·{' '}
                  {DAY_KEYS.filter((_, i) => (r.daysMask ?? 0) & (1 << i))
                    .map((d) => t(`catalog.days.${d}`))
                    .join(', ')}
                </>
              )}{' '}
              → <strong>{formatMoney(r.price, product.currency, locale)}</strong>
            </span>
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => remove.mutate({ entity: 'price-rules', id: r.id })}
            >
              {t('catalog.delete')}
            </button>
          </li>
        ))}
        {rules.length === 0 && <li className="opacity-60">{t('catalog.noPriceRule')}</li>}
      </ul>
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={add}>
        <Field label={t('catalog.ruleLabel')}>
          <input
            className={inputCls}
            placeholder={t('catalog.ruleLabelHint')}
            value={form.label}
            onChange={(e) => setForm({ ...form, label: e.target.value })}
          />
        </Field>
        {variants.length > 0 && (
          <Field label={t('catalog.variant')}>
            <select
              className={inputCls}
              value={form.variantId}
              onChange={(e) => setForm({ ...form, variantId: e.target.value })}
            >
              <option value="">{t('catalog.withoutVariant')}</option>
              {variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t('catalog.zone')}>
          <select
            className={inputCls}
            value={form.zoneId}
            onChange={(e) => setForm({ ...form, zoneId: e.target.value })}
          >
            <option value="">{t('catalog.allZones')}</option>
            {catalog.zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`${t('catalog.price')} (${product.currency})`}>
          <input
            className={inputCls}
            inputMode="decimal"
            required
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
          />
        </Field>
        <Field label={t('catalog.from')}>
          <input
            type="time"
            className={inputCls}
            value={form.start}
            onChange={(e) => setForm({ ...form, start: e.target.value })}
          />
        </Field>
        <Field label={t('catalog.to')}>
          <input
            type="time"
            className={inputCls}
            value={form.end}
            onChange={(e) => setForm({ ...form, end: e.target.value })}
          />
        </Field>
        <fieldset className="flex flex-col gap-1 text-left">
          <legend className="text-base font-medium">{t('catalog.daysLabel')}</legend>
          <div className="flex flex-wrap gap-1">
            {DAY_KEYS.map((d, i) => {
              const on = (form.days & (1 << i)) !== 0;
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  className="min-h-12 min-w-12 rounded-lg border border-line-strong px-2 aria-pressed:bg-primary aria-pressed:text-on-primary"
                  onClick={() => setForm({ ...form, days: form.days ^ (1 << i) })}
                >
                  {t(`catalog.days.${d}`)}
                </button>
              );
            })}
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="text-base text-danger-ink sm:col-span-3">
            {error}
          </p>
        )}
        <div className="sm:col-span-3">
          <button type="submit" className={primaryBtn} disabled={save.isPending}>
            {t('catalog.addRule')}
          </button>
        </div>
      </form>
    </section>
  );
}
