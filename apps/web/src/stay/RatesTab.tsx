/**
 * E18 (règle 3, F19.2) — tarifs de l'hôtel : par type de chambre, une devise,
 * un prix de base, des prix par jour de la semaine et des saisons ; tarifs
 * négociés pour un client ou une société. Les réservations déjà faites
 * gardent leurs prix (règle 5).
 * Passage (chambre prise quelques heures) : un bloc d'heures à prix fixe,
 * puis un prix par heure commencée ; horaires d'arrivée et de départ de l'hôtel.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMoney, parseMoneyInput, type RateCard, type RoomType } from '@restokasa/shared';
import {
  cardCls,
  dangerBtn,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { Plus } from '../components/icons';
import { useGuests, useRates, useStaySettings, useStayMutation } from './api';
import { toMoneyInput } from './ui';

type Cur = 'CDF' | 'USD';
/** Lundi en premier, comme au mur de la réception */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
/** Champ à la largeur demandée (sans « w-full ») */
const fit = inputCls.replace('w-full', '');

export function RatesTab({ types }: { types: RoomType[] }) {
  const { t } = useTranslation();
  const { data } = useRates();
  if (!data) return <p className="text-sm text-muted">{t('catalog.loading')}</p>;
  return (
    <div className="flex flex-col gap-4" data-testid="rates-tab">
      <p className="text-sm text-muted">{t('stay.rates.hint')}</p>
      <HotelHoursForm />
      {types.map((tp) => {
        const card = data.cards.find((c) => c.roomTypeId === tp.id);
        return card ? <RateCardForm key={tp.id} type={tp} card={card} /> : null;
      })}
      <NegotiatedRates types={types} />
    </div>
  );
}

function RateCardForm({ type, card }: { type: RoomType; card: RateCard }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const { saveRates } = useStayMutation();
  const [currency, setCurrency] = useState<Cur>(card.currency);
  const [base, setBase] = useState(toMoneyInput(card.basePrice, card.currency));
  const [weekdays, setWeekdays] = useState<Record<number, string>>(
    Object.fromEntries(card.weekdays.map((w) => [w.weekday, toMoneyInput(w.price, card.currency)])),
  );
  const [seasons, setSeasons] = useState(
    card.seasons.map((s) => ({ ...s, price: toMoneyInput(s.price, card.currency) })),
  );
  const [passageOn, setPassageOn] = useState(card.passage !== null);
  const [passageHours, setPassageHours] = useState(String(card.passage?.hours ?? 3));
  const [passagePrice, setPassagePrice] = useState(
    card.passage ? toMoneyInput(card.passage.price, card.currency) : '',
  );
  const [passageExtra, setPassageExtra] = useState(
    card.passage ? toMoneyInput(card.passage.extraHour, card.currency) : '',
  );
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dayName = (wd: number) =>
    new Date(Date.UTC(2026, 11, 6 + wd)).toLocaleDateString(i18n.language, {
      weekday: 'long',
      timeZone: 'UTC',
    });

  const save = () => {
    const basePrice = parseMoneyInput(base, currency);
    const wd = Object.entries(weekdays)
      .filter(([, v]) => v.trim() !== '')
      .map(([k, v]) => ({ weekday: Number(k), price: parseMoneyInput(v, currency) }));
    const ss = seasons.map((s) => ({ ...s, price: parseMoneyInput(s.price, currency) }));
    const hours = Number(passageHours);
    const pPrice = parseMoneyInput(passagePrice, currency);
    const pExtra = passageExtra.trim() === '' ? 0 : parseMoneyInput(passageExtra, currency);
    const passageBad =
      passageOn &&
      (!Number.isInteger(hours) || hours < 1 || hours > 12 || pPrice === null || pExtra === null);
    if (
      basePrice === null ||
      wd.some((w) => w.price === null) ||
      ss.some((s) => s.price === null) ||
      passageBad
    ) {
      setMessage({ ok: false, text: t('stay.rates.invalidAmount') });
      return;
    }
    saveRates.mutate(
      {
        roomTypeId: type.id,
        body: {
          currency,
          basePrice,
          weekdays: wd.map((w) => ({ weekday: w.weekday, price: w.price as number })),
          seasons: ss.map((s) => ({
            name: s.name,
            startDate: s.startDate,
            endDate: s.endDate,
            price: s.price as number,
          })),
          passage: passageOn
            ? { hours, price: pPrice as number, extraHour: pExtra as number }
            : null,
        },
      },
      {
        onSuccess: (r) => r && setMessage({ ok: true, text: t('stay.rates.saved') }),
        onError: (err) => setMessage({ ok: false, text: errorText(err) }),
      },
    );
  };

  return (
    <section
      className={`${cardCls} flex flex-col gap-3 p-4`}
      data-testid={`rate-card-${type.name}`}
    >
      <div className="flex flex-wrap items-end gap-3">
        <h3 className="mr-auto text-lg font-semibold">{type.name}</h3>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t('stay.money.currency')}
          <select
            className={`${inputCls} w-28`}
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Cur)}
          >
            <option value="USD">USD</option>
            <option value="CDF">CDF</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t('stay.rates.base')}
          <input
            className={`${inputCls} w-36`}
            inputMode="decimal"
            data-testid={`rate-base-${type.name}`}
            value={base}
            onChange={(e) => setBase(e.target.value)}
          />
        </label>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t('stay.rates.weekdays')}</span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {WEEK.map((wd) => (
            <label key={wd} className="flex flex-col gap-1 text-xs capitalize text-muted">
              {dayName(wd)}
              <input
                className={inputCls}
                inputMode="decimal"
                placeholder={base}
                data-testid={`rate-weekday-${type.name}-${wd}`}
                value={weekdays[wd] ?? ''}
                onChange={(e) => setWeekdays({ ...weekdays, [wd]: e.target.value })}
              />
            </label>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">{t('stay.rates.seasons')}</span>
        {seasons.map((s, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input
              className={`${inputCls} max-w-48`}
              placeholder={t('stay.rates.seasonName')}
              aria-label={t('stay.rates.seasonName')}
              value={s.name}
              onChange={(e) =>
                setSeasons(seasons.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
              }
            />
            <input
              type="date"
              className={inputCls.replace('w-full', 'w-auto')}
              aria-label={t('stay.rates.from')}
              value={s.startDate}
              onChange={(e) =>
                setSeasons(
                  seasons.map((x, j) => (j === i ? { ...x, startDate: e.target.value } : x)),
                )
              }
            />
            <input
              type="date"
              className={inputCls.replace('w-full', 'w-auto')}
              aria-label={t('stay.rates.to')}
              value={s.endDate}
              onChange={(e) =>
                setSeasons(seasons.map((x, j) => (j === i ? { ...x, endDate: e.target.value } : x)))
              }
            />
            <input
              className={`${inputCls} max-w-32`}
              inputMode="decimal"
              aria-label={t('stay.rates.price')}
              value={s.price}
              onChange={(e) =>
                setSeasons(seasons.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))
              }
            />
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => setSeasons(seasons.filter((_, j) => j !== i))}
            >
              {t('catalog.delete')}
            </button>
          </div>
        ))}
        <button
          type="button"
          className={`${secondaryBtn} self-start`}
          onClick={() =>
            setSeasons([...seasons, { name: '', startDate: '', endDate: '', price: base }])
          }
        >
          <Plus size={16} aria-hidden="true" />
          {t('stay.rates.addSeason')}
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="size-5"
            data-testid={`rate-passage-on-${type.name}`}
            checked={passageOn}
            onChange={(e) => setPassageOn(e.target.checked)}
          />
          {t('stay.rates.passage')}
        </label>
        {passageOn && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted">
              {t('stay.rates.passageHours')}
              <input
                className={`${fit} w-24`}
                inputMode="numeric"
                data-testid={`rate-passage-hours-${type.name}`}
                value={passageHours}
                onChange={(e) => setPassageHours(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted">
              {t('stay.rates.passagePrice')}
              <input
                className={`${fit} w-32`}
                inputMode="decimal"
                data-testid={`rate-passage-price-${type.name}`}
                value={passagePrice}
                onChange={(e) => setPassagePrice(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted">
              {t('stay.rates.passageExtra')}
              <input
                className={`${fit} w-32`}
                inputMode="decimal"
                data-testid={`rate-passage-extra-${type.name}`}
                value={passageExtra}
                onChange={(e) => setPassageExtra(e.target.value)}
              />
            </label>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={primaryBtn}
          data-testid={`rate-save-${type.name}`}
          disabled={saveRates.isPending}
          onClick={save}
        >
          {t('catalog.save')}
        </button>
        {message && (
          <span
            role="status"
            className={`text-sm ${message.ok ? 'text-success-ink' : 'text-danger-ink'}`}
          >
            {message.text}
          </span>
        )}
        <span className="text-xs text-muted">
          {t('stay.rates.example', {
            price: formatMoney(parseMoneyInput(base, currency) ?? 0, currency, i18n.language),
          })}
        </span>
      </div>
    </section>
  );
}

function NegotiatedRates({ types }: { types: RoomType[] }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const { data } = useRates();
  const { saveNegotiated, removeNegotiated } = useStayMutation();
  const [mode, setMode] = useState<'company' | 'guest'>('company');
  const [company, setCompany] = useState('');
  const [search, setSearch] = useState('');
  const [guest, setGuest] = useState<{ id: string; name: string } | null>(null);
  const [roomTypeId, setRoomTypeId] = useState(types[0]?.id ?? '');
  const [price, setPrice] = useState('');
  const [passage, setPassage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { data: guests } = useGuests(search, mode === 'guest' && !guest && Boolean(search.trim()));
  const typeOf = new Map(types.map((tp) => [tp.id, tp]));
  const cur = typeOf.get(roomTypeId)?.currency ?? 'USD';
  const minor = parseMoneyInput(price, cur);
  const passageMinor = passage.trim() === '' ? null : parseMoneyInput(passage, cur);
  const passageBad = passage.trim() !== '' && passageMinor === null;

  const add = () => {
    if (minor === null) return;
    setError(null);
    saveNegotiated.mutate(
      {
        body: {
          guestId: mode === 'guest' ? (guest?.id ?? null) : null,
          company: mode === 'company' ? company : null,
          roomTypeId,
          price: minor,
          passagePrice: passageMinor,
        },
      },
      {
        onSuccess: () => {
          setCompany('');
          setGuest(null);
          setPrice('');
          setPassage('');
        },
        onError: (err) => setError(errorText(err)),
      },
    );
  };

  return (
    <section className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="negotiated-rates">
      <h3 className="text-lg font-semibold">{t('stay.rates.negotiated')}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {(data?.negotiated ?? []).map((n) => (
          <li
            key={n.id}
            className="flex items-center justify-between gap-2 rounded-xl px-2 py-1 hover:bg-sunken"
          >
            <span>
              <strong>{n.guestName ?? n.company}</strong> · {typeOf.get(n.roomTypeId)?.name}
            </span>
            <span className="flex items-center gap-2">
              {formatMoney(n.price, n.currency, i18n.language)}
              {n.passagePrice !== null && (
                <span className="text-muted">
                  · {t('stay.rates.passageShort')}{' '}
                  {formatMoney(n.passagePrice, n.currency, i18n.language)}
                </span>
              )}
              <button
                type="button"
                className={dangerBtn}
                onClick={() => removeNegotiated.mutate(n.id)}
              >
                {t('catalog.delete')}
              </button>
            </span>
          </li>
        ))}
        {data?.negotiated.length === 0 && (
          <li className="text-muted">{t('stay.rates.noNegotiated')}</li>
        )}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <select
          className={`${fit} w-36`}
          value={mode}
          onChange={(e) => setMode(e.target.value as typeof mode)}
          aria-label={t('stay.rates.for')}
        >
          <option value="company">{t('stay.guest.company')}</option>
          <option value="guest">{t('stay.booking.guest')}</option>
        </select>
        {mode === 'company' ? (
          <input
            className={`${fit} max-w-56`}
            placeholder={t('stay.guest.company')}
            data-testid="negotiated-company"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
          />
        ) : guest ? (
          <button type="button" className={secondaryBtn} onClick={() => setGuest(null)}>
            {guest.name} ✕
          </button>
        ) : (
          <div className="relative">
            <input
              className={`${fit} max-w-56`}
              placeholder={t('stay.guest.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {(guests ?? []).length > 0 && (
              <ul className="absolute z-10 mt-1 w-64 rounded-xl border border-line bg-surface shadow-lg">
                {(guests ?? []).slice(0, 8).map((g) => (
                  <li key={g.id}>
                    <button
                      type="button"
                      className="min-h-10 w-full px-3 text-left hover:bg-sunken"
                      onClick={() => setGuest({ id: g.id, name: g.name })}
                    >
                      {g.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <select
          className={`${fit} w-40`}
          value={roomTypeId}
          onChange={(e) => setRoomTypeId(e.target.value)}
          aria-label={t('stay.booking.roomType')}
        >
          {types.map((tp) => (
            <option key={tp.id} value={tp.id}>
              {tp.name}
            </option>
          ))}
        </select>
        <input
          className={`${fit} w-32`}
          inputMode="decimal"
          placeholder={cur}
          aria-label={t('stay.rates.price')}
          data-testid="negotiated-price"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
        <input
          className={`${fit} w-32`}
          inputMode="decimal"
          placeholder={t('stay.rates.passageShort')}
          aria-label={t('stay.rates.passagePrice')}
          data-testid="negotiated-passage"
          value={passage}
          onChange={(e) => setPassage(e.target.value)}
        />
        <button
          type="button"
          className={primaryBtn}
          data-testid="negotiated-add"
          disabled={minor === null || passageBad || (mode === 'company' ? !company.trim() : !guest)}
          onClick={add}
        >
          {t('stay.rates.addNegotiated')}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </section>
  );
}

/** Règle 4 du passage — heure d'arrivée et heure de départ des nuitées */
function HotelHoursForm() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data } = useStaySettings();
  const { saveSettings } = useStayMutation();
  const [edit, setEdit] = useState<{
    checkIn: string;
    checkOut: string;
    limit: string;
    taxMode: 'off' | 'room' | 'person';
    tax: string;
    taxCurrency: 'CDF' | 'USD';
    notes: string;
  } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (!data) return null;
  const value = edit ?? {
    checkIn: data.checkIn,
    checkOut: data.checkOut,
    limit: toMoneyInput(data.roomChargeLimit, 'USD'),
    taxMode: data.stayTax.mode,
    tax: toMoneyInput(data.stayTax.amount, data.stayTax.currency),
    taxCurrency: data.stayTax.currency,
    notes: data.invoiceNotes,
  };
  // E19 (règle 5) — plafond « porté sur la chambre » par séjour, en dollars
  const limit = parseMoneyInput(value.limit, 'USD');
  // E20 (règle 11) — taxe de séjour, montant fixe par nuit
  const tax = parseMoneyInput(value.tax || '0', value.taxCurrency);
  return (
    <section className={`${cardCls} flex flex-wrap items-end gap-3 p-4`} data-testid="hotel-hours">
      <h3 className="mr-auto text-lg font-semibold">{t('stay.rates.hours')}</h3>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t('stay.rates.checkIn')}
        <input
          type="time"
          className={`${fit} w-32`}
          data-testid="hotel-check-in"
          value={value.checkIn}
          onChange={(e) => setEdit({ ...value, checkIn: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t('stay.rates.checkOut')}
        <input
          type="time"
          className={`${fit} w-32`}
          data-testid="hotel-check-out"
          value={value.checkOut}
          onChange={(e) => setEdit({ ...value, checkOut: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t('stay.rates.roomChargeLimit')}
        <input
          className={`${fit} w-32`}
          inputMode="decimal"
          data-testid="hotel-room-charge-limit"
          value={value.limit}
          onChange={(e) => setEdit({ ...value, limit: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t('stay.rates.taxMode')}
        <select
          className={`${fit} w-44`}
          data-testid="hotel-tax-mode"
          value={value.taxMode}
          onChange={(e) =>
            setEdit({ ...value, taxMode: e.target.value as 'off' | 'room' | 'person' })
          }
        >
          {(['off', 'room', 'person'] as const).map((m) => (
            <option key={m} value={m}>
              {t(`stay.rates.tax.${m}`)}
            </option>
          ))}
        </select>
      </label>
      {value.taxMode !== 'off' && (
        <>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t('stay.rates.taxAmount')}
            <input
              className={`${fit} w-28`}
              inputMode="decimal"
              data-testid="hotel-tax-amount"
              value={value.tax}
              onChange={(e) => setEdit({ ...value, tax: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t('stay.money.currency')}
            <select
              className={`${fit} w-24`}
              value={value.taxCurrency}
              onChange={(e) => setEdit({ ...value, taxCurrency: e.target.value as 'CDF' | 'USD' })}
            >
              <option value="USD">USD</option>
              <option value="CDF">CDF</option>
            </select>
          </label>
        </>
      )}
      <label className="flex w-full flex-col gap-1 text-sm font-medium">
        {t('stay.rates.invoiceNotes')}
        <textarea
          className={`${fit} min-h-16 w-full`}
          data-testid="hotel-invoice-notes"
          value={value.notes}
          maxLength={1000}
          onChange={(e) => setEdit({ ...value, notes: e.target.value })}
        />
      </label>
      <button
        type="button"
        className={primaryBtn}
        data-testid="hotel-hours-save"
        disabled={!edit || limit === null || tax === null || saveSettings.isPending}
        onClick={() =>
          edit &&
          limit !== null &&
          tax !== null &&
          saveSettings.mutate(
            {
              checkIn: edit.checkIn,
              checkOut: edit.checkOut,
              roomChargeLimit: limit,
              stayTax: { mode: edit.taxMode, amount: tax, currency: edit.taxCurrency },
              invoiceNotes: edit.notes,
            },
            {
              onSuccess: (r) => {
                if (r) {
                  setEdit(null);
                  setMessage({ ok: true, text: t('stay.rates.saved') });
                }
              },
              onError: (err) => setMessage({ ok: false, text: errorText(err) }),
            },
          )
        }
      >
        {t('catalog.save')}
      </button>
      {message && (
        <span
          role="status"
          className={`w-full text-sm ${message.ok ? 'text-success-ink' : 'text-danger-ink'}`}
        >
          {message.text}
        </span>
      )}
    </section>
  );
}
