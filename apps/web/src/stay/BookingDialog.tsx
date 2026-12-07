/**
 * E18 (règles 6 et 8, F19.4) — fiche de réservation : client (existant ou
 * nouveau), dates, chambre précise ou type, personnes, source, note ;
 * annulation avec motif obligatoire. Passage : une chambre précise, un jour,
 * une heure de début et de fin (12 h au plus ; fin après minuit = lendemain).
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BOOKING_SOURCES,
  type Booking,
  type BookingKind,
  type BookingSource,
  type Guest,
  type Planning,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import {
  Field,
  Modal,
  dangerBtn,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { CheckInPanel, PoliceSheet } from './CheckIn';
import {
  dayDiff,
  localDay,
  shiftDay,
  useBookingDetail,
  useFolioMutation,
  useGuests,
  useQuote,
  useStayMutation,
} from './api';
import { BookingMoney, QuoteLine } from './BookingMoney';
import { FolioPanel } from './Folio';
import { BOOKING_STATUS_STYLE, passageLength } from './ui';

export type BookingDraft =
  | { booking: Booking }
  | {
      booking?: undefined;
      arrival: string;
      departure: string;
      roomId: string | null;
      kind?: BookingKind;
    };

export function BookingDialog({
  draft,
  planning,
  onClose,
}: {
  draft: BookingDraft;
  planning: Planning;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const can = useCan();
  // Fiche à jour après une action (arrivée…) : la réservation relue au serveur
  const { data: detail } = useBookingDetail(draft.booking?.id ?? null);
  const existing = detail?.booking ?? draft.booking;
  const editable = (!existing || existing.status === 'confirmed') && can('stay.book');
  const { saveBooking, saveGuest, cancelBooking } = useStayMutation();

  const initialRoom = draft.booking ? draft.booking.roomId : draft.roomId;
  const roomById = new Map(planning.rooms.map((r) => [r.id, r]));
  const [guest, setGuest] = useState<{ id: string; name: string } | null>(
    existing ? { id: existing.guestId, name: existing.guestName } : null,
  );
  const [newGuest, setNewGuest] = useState<{ name: string; phone: string } | null>(null);
  const [search, setSearch] = useState('');
  const [roomId, setRoomId] = useState<string | null>(initialRoom);
  const [roomTypeId, setRoomTypeId] = useState(
    existing?.roomTypeId ??
      (initialRoom ? roomById.get(initialRoom)?.roomTypeId : planning.roomTypes[0]?.id) ??
      '',
  );
  const [kind, setKind] = useState<BookingKind>(
    existing?.kind ?? (draft.booking ? 'night' : (draft.kind ?? 'night')),
  );
  const [startTime, setStartTime] = useState(existing?.startTime ?? '12:00');
  const [endTime, setEndTime] = useState(existing?.endTime ?? '15:00');
  const [arrival, setArrival] = useState(existing?.arrival ?? (draft.booking ? '' : draft.arrival));
  const [departure, setDeparture] = useState(
    existing?.departure ?? (draft.booking ? '' : draft.departure),
  );
  const [adults, setAdults] = useState(existing?.adults ?? 1);
  const [children, setChildren] = useState(existing?.children ?? 0);
  const [source, setSource] = useState<BookingSource>(existing?.source ?? 'direct');
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [noShowing, setNoShowing] = useState(false);
  const { noShow } = useFolioMutation(draft.booking?.id ?? '');
  const [checkingIn, setCheckingIn] = useState(false);
  const [printPolice, setPrintPolice] = useState(false);
  const [reason, setReason] = useState('');
  const [depositAction, setDepositAction] = useState<'refund' | 'keep' | null>(null);
  const { data: guests } = useGuests(
    search,
    editable && !guest && !newGuest && Boolean(search.trim()),
  );

  const passage = kind === 'passage';
  const nights = arrival && departure ? dayDiff(arrival, departure) : 0;
  // Passage : le départ se déduit des heures (le lendemain si la fin passe minuit)
  const length = passageLength(startTime, endTime);
  const passageDeparture = arrival && length ? shiftDay(arrival, length.nextDay ? 1 : 0) : arrival;
  const passageOk = Boolean(arrival && length && length.minutes <= 12 * 60 && roomId);
  // Règles 3 à 5 — le prix vient du serveur (nuits gardées : prix figé)
  const quote = useQuote(
    editable && roomTypeId && (passage ? passageOk : nights > 0)
      ? {
          roomTypeId,
          roomId,
          guestId: guest?.id ?? null,
          arrival,
          departure: passage ? passageDeparture : departure,
          bookingId: existing?.id ?? null,
          kind,
          ...(passage ? { startTime, endTime } : {}),
        }
      : null,
  );
  const hasDeposit = Boolean(
    detail && (detail.depositBalance.CDF > 0 || detail.depositBalance.USD > 0),
  );
  const roomsOfType = planning.rooms.filter((r) => r.roomTypeId === roomTypeId);
  const busy = saveBooking.isPending || saveGuest.isPending || cancelBooking.isPending;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      let guestId = guest?.id ?? null;
      if (!guestId && newGuest) {
        const created = await saveGuest.mutateAsync({
          body: { name: newGuest.name, phone: newGuest.phone || null },
        });
        if (!created) return;
        guestId = created.id;
        setGuest({ id: created.id, name: created.name });
        setNewGuest(null);
      }
      if (!guestId) {
        setError(t('stay.booking.guestRequired'));
        return;
      }
      const saved = await saveBooking.mutateAsync({
        ...(existing ? { id: existing.id } : {}),
        body: {
          guestId,
          roomTypeId,
          roomId,
          arrival,
          departure: passage ? passageDeparture : departure,
          adults,
          children,
          source,
          note: note || null,
          kind,
          ...(passage ? { startTime, endTime } : {}),
        },
      });
      if (saved) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** E19 règle 11 — non-présentation (gérant, à partir du lendemain de l'arrivée) */
  const confirmNoShow = async () => {
    setError(null);
    try {
      const done = await noShow.mutateAsync(hasDeposit && depositAction ? { depositAction } : {});
      if (done) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const confirmCancel = async () => {
    if (!existing) return;
    setError(null);
    try {
      const done = await cancelBooking.mutateAsync({
        id: existing.id,
        reason,
        ...(hasDeposit && depositAction ? { depositAction } : {}),
      });
      if (done) onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const title = existing ? `${t('stay.booking.title')} ${existing.number}` : t('stay.booking.new');

  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => void submit(e)}
        data-testid="booking-dialog"
      >
        {existing && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span
              className={`rounded-lg px-2 py-0.5 text-xs font-semibold ${BOOKING_STATUS_STYLE[existing.status]}`}
            >
              {t(`stay.status.${existing.status}`)}
            </span>
            {existing.cancelReason && (
              <span className="text-muted">
                {t('stay.booking.cancelledFor', { reason: existing.cancelReason })}
              </span>
            )}
          </p>
        )}

        {/* Client */}
        <fieldset className="flex flex-col gap-2" disabled={!editable}>
          <legend className="mb-1 text-base font-medium">{t('stay.booking.guest')}</legend>
          {guest ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
              <strong data-testid="booking-guest">{guest.name}</strong>
              {editable && (
                <button type="button" className={secondaryBtn} onClick={() => setGuest(null)}>
                  {t('stay.booking.changeGuest')}
                </button>
              )}
            </div>
          ) : newGuest ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                className={inputCls}
                placeholder={t('stay.guest.name')}
                aria-label={t('stay.guest.name')}
                data-testid="booking-guest-name"
                value={newGuest.name}
                onChange={(e) => setNewGuest({ ...newGuest, name: e.target.value })}
                required
              />
              <input
                className={inputCls}
                placeholder={t('stay.guest.phone')}
                aria-label={t('stay.guest.phone')}
                value={newGuest.phone}
                onChange={(e) => setNewGuest({ ...newGuest, phone: e.target.value })}
              />
              <button
                type="button"
                className={`${secondaryBtn} sm:col-span-2`}
                onClick={() => setNewGuest(null)}
              >
                {t('stay.booking.pickExisting')}
              </button>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <input
                  className={inputCls}
                  placeholder={t('stay.guest.search')}
                  aria-label={t('stay.guest.search')}
                  data-testid="booking-guest-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button
                  type="button"
                  className={`${secondaryBtn} whitespace-nowrap`}
                  data-testid="booking-guest-new"
                  onClick={() => setNewGuest({ name: search, phone: '' })}
                >
                  {t('stay.guest.new')}
                </button>
              </div>
              {search.trim() && (
                <GuestChoices
                  guests={guests ?? []}
                  onPick={(g) => setGuest({ id: g.id, name: g.name })}
                />
              )}
            </>
          )}
        </fieldset>

        <fieldset className="grid gap-3 sm:grid-cols-2" disabled={!editable}>
          <div
            className="flex gap-2 sm:col-span-2"
            role="radiogroup"
            aria-label={t('stay.booking.kind')}
          >
            {(['night', 'passage'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                data-testid={`booking-kind-${k}`}
                disabled={Boolean(existing) && existing?.kind !== k}
                onClick={() => setKind(k)}
                className="min-h-10 flex-1 rounded-xl border-2 border-line px-3 text-sm font-medium aria-checked:border-primary aria-checked:bg-primary aria-checked:text-on-primary disabled:opacity-50"
              >
                {t(`stay.kind.${k}`)}
              </button>
            ))}
          </div>
          {passage ? (
            <>
              <Field label={t('stay.booking.day')}>
                <input
                  type="date"
                  className={inputCls}
                  data-testid="booking-arrival"
                  value={arrival}
                  onChange={(e) => setArrival(e.target.value)}
                  required
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label={t('stay.booking.start')}>
                  <input
                    type="time"
                    className={inputCls}
                    data-testid="booking-start"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    required
                  />
                </Field>
                <Field label={t('stay.booking.end')}>
                  <input
                    type="time"
                    className={inputCls}
                    data-testid="booking-end"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    required
                  />
                </Field>
              </div>
              <p className="text-sm text-muted sm:col-span-2" data-testid="booking-nights">
                {length
                  ? `${t('stay.passage.length', { hours: Math.floor(length.minutes / 60), minutes: String(length.minutes % 60).padStart(2, '0') })}${length.nextDay ? ` · ${t('stay.passage.nextDay')}` : ''}`
                  : t('stay.passage.timesHint')}
                {length && length.minutes > 12 * 60 ? ` · ${t('stay.passage.tooLong')}` : ''}
                {!roomId ? ` · ${t('stay.passage.roomRequired')}` : ''}
              </p>
            </>
          ) : (
            <>
              <Field label={t('stay.booking.arrival')}>
                <input
                  type="date"
                  className={inputCls}
                  data-testid="booking-arrival"
                  value={arrival}
                  onChange={(e) => {
                    const v = e.target.value;
                    // Garde la durée du séjour quand on change l'arrivée
                    if (v && arrival && departure) setDeparture(shiftDay(v, Math.max(1, nights)));
                    setArrival(v);
                  }}
                  required
                />
              </Field>
              <Field label={t('stay.booking.departure')}>
                <input
                  type="date"
                  className={inputCls}
                  data-testid="booking-departure"
                  min={arrival ? shiftDay(arrival, 1) : undefined}
                  value={departure}
                  onChange={(e) => setDeparture(e.target.value)}
                  required
                />
              </Field>
              <p className="text-sm text-muted sm:col-span-2" data-testid="booking-nights">
                {nights > 0 ? t('stay.nights', { count: nights }) : t('stay.booking.datesHint')}
              </p>
            </>
          )}
          {editable && (
            <QuoteLine
              quote={quote.data}
              error={quote.error ? errorText(quote.error) : null}
              label={passage ? t('stay.kind.passage') : undefined}
            />
          )}
          <Field label={t('stay.booking.roomType')}>
            <select
              className={inputCls}
              data-testid="booking-room-type"
              value={roomTypeId}
              onChange={(e) => {
                setRoomTypeId(e.target.value);
                if (roomId && roomById.get(roomId)?.roomTypeId !== e.target.value) setRoomId(null);
              }}
            >
              {planning.roomTypes.map((tp) => (
                <option key={tp.id} value={tp.id}>
                  {tp.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('stay.booking.room')}>
            <select
              className={inputCls}
              data-testid="booking-room"
              value={roomId ?? ''}
              onChange={(e) => setRoomId(e.target.value || null)}
            >
              {!passage && <option value="">{t('stay.booking.anyRoom')}</option>}
              {passage && !roomId && <option value="">{t('stay.passage.pickRoom')}</option>}
              {roomsOfType.map((r) => (
                <option key={r.id} value={r.id} disabled={r.status === 'out_of_service'}>
                  {r.number}
                  {r.floor ? ` · ${r.floor}` : ''}
                  {r.status === 'out_of_service' ? ` · ${t('stay.roomStatus.out_of_service')}` : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('stay.booking.adults')}>
            <input
              type="number"
              min={1}
              max={20}
              className={inputCls}
              value={adults}
              onChange={(e) => setAdults(Math.max(1, Number(e.target.value) || 1))}
            />
          </Field>
          <Field label={t('stay.booking.children')}>
            <input
              type="number"
              min={0}
              max={20}
              className={inputCls}
              value={children}
              onChange={(e) => setChildren(Math.max(0, Number(e.target.value) || 0))}
            />
          </Field>
          <Field label={t('stay.booking.source')}>
            <select
              className={inputCls}
              value={source}
              onChange={(e) => setSource(e.target.value as BookingSource)}
            >
              {BOOKING_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {t(`stay.source.${s}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('stay.booking.note')}>
            <input
              className={inputCls}
              value={note}
              maxLength={300}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </fieldset>

        {detail &&
          (existing && (existing.status === 'checked_in' || existing.status === 'checked_out') ? (
            <FolioPanel booking={existing} planning={planning} />
          ) : (
            <BookingMoney detail={detail} />
          ))}

        {error && (
          <p
            role="alert"
            className="text-sm font-medium text-danger-ink"
            data-testid="booking-error"
          >
            {error}
          </p>
        )}

        {existing && existing.status === 'checked_in' && (
          <button
            type="button"
            className={`${secondaryBtn} self-start`}
            data-testid="booking-police"
            onClick={() => setPrintPolice(true)}
          >
            {t('stay.police.print')}
          </button>
        )}

        {checkingIn && existing ? (
          <CheckInPanel
            booking={existing}
            planning={planning}
            onDone={() => {
              setCheckingIn(false);
              setPrintPolice(true);
            }}
            onCancel={() => setCheckingIn(false)}
          />
        ) : noShowing ? (
          <div
            className="flex flex-col gap-2 rounded-xl border border-danger/40 bg-danger-soft p-3"
            data-testid="no-show-panel"
          >
            <p className="text-sm">{t('stay.noShow.explain')}</p>
            {hasDeposit && (
              <fieldset className="flex flex-col gap-1">
                <legend className="text-sm font-medium">{t('stay.money.depositOnCancel')}</legend>
                {(['refund', 'keep'] as const).map((a) => (
                  <label key={a} className="flex min-h-10 items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="no-show-deposit"
                      data-testid={`no-show-deposit-${a}`}
                      checked={depositAction === a}
                      onChange={() => setDepositAction(a)}
                    />
                    {t(`stay.money.depositAction.${a}`)}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={dangerBtn}
                data-testid="no-show-confirm"
                disabled={noShow.isPending || (hasDeposit && !depositAction)}
                onClick={() => void confirmNoShow()}
              >
                {t('stay.noShow.confirm')}
              </button>
              <button type="button" className={secondaryBtn} onClick={() => setNoShowing(false)}>
                {t('stay.booking.keep')}
              </button>
            </div>
          </div>
        ) : cancelling ? (
          <div className="flex flex-col gap-2 rounded-xl border border-danger/40 bg-danger-soft p-3">
            <Field label={t('stay.booking.cancelReason')}>
              <input
                className={inputCls}
                data-testid="booking-cancel-reason"
                value={reason}
                autoFocus
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            {hasDeposit && (
              <fieldset className="flex flex-col gap-1">
                <legend className="text-sm font-medium">{t('stay.money.depositOnCancel')}</legend>
                {(['refund', 'keep'] as const).map((a) => (
                  <label key={a} className="flex min-h-10 items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="deposit-action"
                      data-testid={`deposit-action-${a}`}
                      checked={depositAction === a}
                      onChange={() => setDepositAction(a)}
                    />
                    {t(`stay.money.depositAction.${a}`)}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={dangerBtn}
                data-testid="booking-cancel-confirm"
                disabled={reason.trim().length < 3 || busy || (hasDeposit && !depositAction)}
                onClick={() => void confirmCancel()}
              >
                {t('stay.booking.cancelConfirm')}
              </button>
              <button type="button" className={secondaryBtn} onClick={() => setCancelling(false)}>
                {t('stay.booking.keep')}
              </button>
            </div>
          </div>
        ) : (
          editable && (
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className={`${primaryBtn} min-h-12`}
                disabled={busy}
                data-testid="booking-save"
              >
                {t('stay.booking.save')}
              </button>
              {existing && localDay() >= existing.arrival && (
                <button
                  type="button"
                  className={`${primaryBtn} min-h-12`}
                  data-testid="booking-check-in"
                  onClick={() => setCheckingIn(true)}
                >
                  {t('stay.checkIn.open')}
                </button>
              )}
              {existing && localDay() > existing.arrival && can('stay.manage') && (
                <button
                  type="button"
                  className={secondaryBtn}
                  data-testid="booking-no-show"
                  onClick={() => setNoShowing(true)}
                >
                  {t('stay.noShow.open')}
                </button>
              )}
              {existing && (
                <button
                  type="button"
                  className={secondaryBtn}
                  data-testid="booking-cancel"
                  onClick={() => setCancelling(true)}
                >
                  {t('stay.booking.cancel')}
                </button>
              )}
            </div>
          )
        )}
      </form>
      {printPolice && existing?.status === 'checked_in' && (
        <PoliceSheet booking={existing} planning={planning} onDone={() => setPrintPolice(false)} />
      )}
    </Modal>
  );
}

function GuestChoices({ guests, onPick }: { guests: Guest[]; onPick: (g: Guest) => void }) {
  const { t } = useTranslation();
  if (guests.length === 0) return <p className="text-sm text-muted">{t('stay.guest.none')}</p>;
  return (
    <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
      {guests.slice(0, 20).map((g) => (
        <li key={g.id}>
          <button
            type="button"
            className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 text-left hover:bg-sunken"
            data-testid={`guest-pick-${g.name}`}
            onClick={() => onPick(g)}
          >
            <span className="font-medium">{g.name}</span>
            <span className="text-xs text-muted">
              {[g.phone, g.company].filter(Boolean).join(' · ')}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
