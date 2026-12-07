/**
 * E19 (règle 1, F19.5) — arrivée d'un client : chambre précise du type
 * réservé et libre, pièce d'identité obligatoire ; puis fiche de police
 * imprimable (page A4, champs non enregistrés à remplir à la main).
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Booking, Planning } from '@restokasa/shared';
import { Field, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { PrintSheet } from '../components/PrintSheet';
import { SheetHeader } from '../purchases/PurchasesPage';
import { useGuest, useStayMutation } from './api';

export function CheckInPanel({
  booking,
  planning,
  onDone,
  onCancel,
}: {
  booking: Booking;
  planning: Planning;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data: guest } = useGuest(booking.guestId);
  const { checkIn, saveGuest } = useStayMutation();
  const rooms = planning.rooms.filter((r) => r.roomTypeId === booking.roomTypeId);
  const [roomId, setRoomId] = useState<string>(
    booking.roomId ?? rooms.find((r) => r.status === 'free')?.id ?? '',
  );
  const [idType, setIdType] = useState('');
  const [idNumber, setIdNumber] = useState('');
  const [error, setError] = useState<string | null>(null);
  const needsId = guest ? !guest.hasIdDocument : false;
  const busy = checkIn.isPending || saveGuest.isPending;

  const confirm = async () => {
    setError(null);
    try {
      if (needsId && guest) {
        const saved = await saveGuest.mutateAsync({
          id: guest.id,
          body: {
            name: guest.name,
            phone: guest.phone,
            email: guest.email,
            nationality: guest.nationality,
            company: guest.company,
            note: guest.note,
            idDocument: { type: idType.trim(), number: idNumber.trim() },
          },
        });
        if (!saved) return;
      }
      const done = await checkIn.mutateAsync({ id: booking.id, roomId: roomId || null });
      if (done) onDone();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/5 p-3"
      data-testid="check-in-panel"
    >
      <p className="text-base font-semibold">{t('stay.checkIn.title')}</p>
      <Field label={t('stay.booking.room')}>
        <select
          className={inputCls}
          data-testid="check-in-room"
          value={roomId}
          onChange={(e) => setRoomId(e.target.value)}
        >
          {!roomId && <option value="">{t('stay.passage.pickRoom')}</option>}
          {rooms.map((r) => (
            <option
              key={r.id}
              value={r.id}
              disabled={r.status !== 'free' && r.id !== booking.roomId}
            >
              {r.number}
              {r.status !== 'free' ? ` · ${t(`stay.roomStatus.${r.status}`)}` : ''}
            </option>
          ))}
        </select>
      </Field>
      {needsId && (
        <div className="grid gap-2 sm:grid-cols-2">
          <p className="text-sm text-muted sm:col-span-2">{t('stay.checkIn.idRequired')}</p>
          <Field label={t('stay.guest.idType')}>
            <input
              className={inputCls}
              data-testid="check-in-id-type"
              value={idType}
              onChange={(e) => setIdType(e.target.value)}
            />
          </Field>
          <Field label={t('stay.guest.idNumber')}>
            <input
              className={inputCls}
              data-testid="check-in-id-number"
              value={idNumber}
              onChange={(e) => setIdNumber(e.target.value)}
            />
          </Field>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="text-sm font-medium text-danger-ink"
          data-testid="check-in-error"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={`${primaryBtn} min-h-12`}
          data-testid="check-in-confirm"
          disabled={busy || !roomId || (needsId && (!idType.trim() || !idNumber.trim()))}
          onClick={() => void confirm()}
        >
          {t('stay.checkIn.confirm')}
        </button>
        <button type="button" className={secondaryBtn} onClick={onCancel}>
          {t('stay.booking.keep')}
        </button>
      </div>
    </div>
  );
}

/** Fiche de police : identité, séjour, champs à remplir à la main, signature */
export function PoliceSheet({
  booking,
  planning,
  onDone,
}: {
  booking: Booking;
  planning: Planning;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { data: guest } = useGuest(booking.guestId);
  if (!guest) return null;
  const room = planning.rooms.find((r) => r.id === booking.roomId);
  const day = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  const blank = '……………………………………………';
  const rows: [string, string][] = [
    [t('stay.police.name'), guest.name],
    [t('stay.guest.nationality'), guest.nationality ?? blank],
    [t('stay.police.birth'), blank],
    [t('stay.police.profession'), blank],
    [t('stay.police.address'), blank],
    [t('stay.guest.phone'), guest.phone ?? blank],
    [t('stay.guest.idType'), guest.idDocument?.type ?? blank],
    [t('stay.guest.idNumber'), guest.idDocument?.number ?? blank],
    [t('stay.police.room'), room?.number ?? ''],
    [
      t('stay.booking.arrival'),
      booking.kind === 'passage'
        ? `${day(booking.arrival)} ${booking.startTime ?? ''}`
        : day(booking.arrival),
    ],
    [
      t('stay.booking.departure'),
      booking.kind === 'passage'
        ? `${day(booking.departure)} ${booking.endTime ?? ''}`
        : day(booking.departure),
    ],
    [t('stay.police.persons'), String(booking.adults + booking.children)],
    [t('stay.police.comingFrom'), blank],
    [t('stay.police.goingTo'), blank],
  ];
  return (
    <PrintSheet onDone={onDone}>
      <SheetHeader title={t('stay.police.title')}>
        <div>{booking.number}</div>
      </SheetHeader>
      <table>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td style={{ width: '45%' }}>
                <strong>{k}</strong>
              </td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ marginTop: '18mm', display: 'flex', justifyContent: 'space-between' }}>
        <span>{t('stay.police.guestSignature')}</span>
        <span>{t('stay.police.hotelSignature')}</span>
      </p>
    </PrintSheet>
  );
}
