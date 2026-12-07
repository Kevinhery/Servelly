/**
 * Accueil du module Stay : la journée de l'hôtel d'un coup d'œil — état des
 * chambres, occupation de la nuit, arrivées, départs et passages du jour.
 * Tout vient du planning (aucun calcul d'argent ici).
 */
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { Booking, Room } from '@restokasa/shared';
import { useCan } from '../auth/store';
import { cardCls, primaryBtn, secondaryBtn } from '../catalog/ui';
import {
  BedDouble,
  CalendarDays,
  Clock,
  DoorOpen,
  House,
  type IconType,
} from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { useProfileBase } from '../components/Sidebar';
import { localDay, shiftDay, usePlanning } from './api';
import { ROOM_STATUS_STYLE } from './ui';

const ACTIVE = new Set(['confirmed', 'checked_in']);

export function HotelHomePage() {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const base = useProfileBase();
  const today = localDay();
  const { data } = usePlanning(shiftDay(today, -1), 2);
  const rooms = data?.rooms ?? [];
  const bookings = (data?.bookings ?? []).filter((b) => ACTIVE.has(b.status));
  const nights = bookings.filter((b) => b.kind === 'night');
  const roomNumber = new Map(rooms.map((r) => [r.id, r.number]));

  const arrivals = nights.filter((b) => b.arrival === today);
  const departures = nights.filter((b) => b.departure === today);
  const passages = bookings
    .filter((b) => b.kind === 'passage' && b.arrival === today)
    .sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''));
  const tonight = nights.filter((b) => b.arrival <= today && today < b.departure).length;
  const usable = rooms.filter((r) => r.status !== 'out_of_service').length;
  const count = (s: Room['status']) => rooms.filter((r) => r.status === s).length;

  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left" data-testid="hotel-home">
      <PageHeader
        title={t('stay.home.title')}
        subtitle={new Date(`${today}T12:00:00Z`).toLocaleDateString(i18n.language, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          timeZone: 'UTC',
        })}
        icon={House}
        actions={
          can('stay.book') ? (
            <Link to={`${base}/planning`} className={primaryBtn} data-testid="hotel-home-planning">
              <CalendarDays size={16} aria-hidden="true" />
              {t('stay.home.openPlanning')}
            </Link>
          ) : (
            <Link to={`${base}/rooms`} className={primaryBtn}>
              <DoorOpen size={16} aria-hidden="true" />
              {t('nav.rooms')}
            </Link>
          )
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          icon={BedDouble}
          label={t('stay.home.tonight')}
          value={`${tonight} / ${usable}`}
          hint={
            usable > 0
              ? t('stay.home.occupancy', { percent: Math.round((tonight / usable) * 100) })
              : ''
          }
          testId="hotel-stat-tonight"
        />
        {(['free', 'occupied', 'dirty'] as const).map((s) => (
          <Stat
            key={s}
            dot={ROOM_STATUS_STYLE[s].dot}
            label={t(`stay.roomStatus.${s}`)}
            value={String(count(s))}
            hint={t('stay.home.rooms')}
            testId={`hotel-stat-${s}`}
          />
        ))}
      </div>

      {can('stay.book') && (
        <div className="grid gap-3 lg:grid-cols-3">
          <List
            title={t('stay.home.arrivals')}
            items={arrivals}
            roomNumber={roomNumber}
            empty={t('stay.home.noArrivals')}
            testId="hotel-arrivals"
          />
          <List
            title={t('stay.home.departures')}
            items={departures}
            roomNumber={roomNumber}
            empty={t('stay.home.noDepartures')}
            testId="hotel-departures"
          />
          <List
            title={t('stay.home.passages')}
            items={passages}
            roomNumber={roomNumber}
            empty={t('stay.home.noPassages')}
            testId="hotel-passages"
            showHours
          />
        </div>
      )}

      {count('dirty') > 0 && (
        <Link
          to={`${base}/rooms`}
          className={`${secondaryBtn} self-start`}
          data-testid="hotel-home-dirty"
        >
          {t('stay.home.dirtyRooms', { count: count('dirty') })}
        </Link>
      )}
    </div>
  );
}

function Stat({
  icon: Icon,
  dot,
  label,
  value,
  hint,
  testId,
}: {
  icon?: IconType;
  dot?: string;
  label: string;
  value: string;
  hint: string;
  testId: string;
}) {
  return (
    <div className={`${cardCls} flex flex-col gap-1 p-4`} data-testid={testId}>
      <span className="flex items-center gap-2 text-sm font-medium text-muted">
        {Icon && <Icon size={16} aria-hidden="true" />}
        {dot && <span className={`h-2.5 w-2.5 rounded-full ${dot}`} aria-hidden="true" />}
        {label}
      </span>
      <strong className="text-2xl">{value}</strong>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </div>
  );
}

function List({
  title,
  items,
  roomNumber,
  empty,
  testId,
  showHours = false,
}: {
  title: string;
  items: Booking[];
  roomNumber: Map<string, string>;
  empty: string;
  testId: string;
  showHours?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <section className={`${cardCls} flex flex-col gap-2 p-4`} data-testid={testId}>
      <h2 className="flex items-center justify-between text-base font-semibold">
        {title}
        <span className="rounded-full bg-sunken px-2 text-sm">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {items.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">{b.guestName}</span>
              <span className="flex shrink-0 items-center gap-2 text-muted">
                {showHours && (
                  <span className="flex items-center gap-1">
                    <Clock size={14} aria-hidden="true" />
                    {b.startTime}–{b.endTime}
                  </span>
                )}
                {b.roomId ? roomNumber.get(b.roomId) : t('stay.home.toAssign')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
