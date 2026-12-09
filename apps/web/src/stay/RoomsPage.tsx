/**
 * E18 (règle 2, F19.1) — chambres : tableau des états pour le ménage et la
 * réception (libre, occupée, sale, hors service) ; pour le gérant, gestion
 * des types de chambre et des chambres.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ROOM_STATUSES,
  type Booking,
  type Room,
  type RoomStatus,
  type RoomType,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import {
  Field,
  Modal,
  cardCls,
  dangerBtn,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { DoorOpen, Plus } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { localDay, usePlanning, useStayMutation } from './api';
import { RatesTab } from './RatesTab';
import { StayReportTab } from './StayReport';
import { ROOM_STATUS_STYLE } from './ui';

type Tab = 'board' | 'manage' | 'rates' | 'report';

export function RoomsPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [tab, setTab] = useState<Tab>('board');
  const { data } = usePlanning(localDay(), 1);
  const manage = can('stay.manage');
  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left" data-testid="rooms-page">
      <PageHeader
        title={t('stay.rooms.title')}
        subtitle={t('stay.rooms.subtitle')}
        icon={DoorOpen}
      />
      {manage && (
        <div role="tablist" className="flex flex-wrap gap-2">
          {(['board', 'manage', 'rates', 'report'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              data-testid={`rooms-tab-${value}`}
              className="min-h-10 rounded-xl border-2 border-line px-4 text-sm font-medium aria-selected:border-primary aria-selected:bg-primary aria-selected:text-on-primary"
              onClick={() => setTab(value)}
            >
              {t(`stay.rooms.tabs.${value}`)}
            </button>
          ))}
        </div>
      )}
      {!data ? (
        <p className="text-sm text-muted">{t('catalog.loading')}</p>
      ) : tab === 'report' && manage ? (
        <StayReportTab />
      ) : tab === 'rates' && manage ? (
        <RatesTab types={data.roomTypes} />
      ) : tab === 'manage' && manage ? (
        <ManageRooms rooms={data.rooms} types={data.roomTypes} />
      ) : (
        <StatusBoard rooms={data.rooms} types={data.roomTypes} bookings={data.bookings} />
      )}
    </div>
  );
}

function StatusBoard({
  rooms,
  types,
  bookings,
}: {
  rooms: Room[];
  types: RoomType[];
  bookings: Booking[];
}) {
  const { t } = useTranslation();
  const can = useCan();
  const errorText = useErrorText();
  const { setRoomStatus } = useStayMutation();
  const [open, setOpen] = useState<Room | null>(null);
  const [error, setError] = useState<string | null>(null);
  // E20 (règle 7) — hors service : motif demandé avant d'enregistrer
  const [outReason, setOutReason] = useState<string | null>(null);
  // E20 (règle 5) — à faire : chambres sales, puis départs du jour
  const today = localDay();
  const leaving = new Set(
    bookings
      .filter((b) => b.status === 'checked_in' && b.departure === today && b.roomId)
      .map((b) => b.roomId as string),
  );
  const todo = [
    ...rooms.filter((r) => r.status === 'dirty'),
    ...rooms.filter((r) => r.status === 'occupied' && leaving.has(r.id)),
  ];
  const typeName = new Map(types.map((tp) => [tp.id, tp.name]));
  const counts = Object.fromEntries(
    ROOM_STATUSES.map((s) => [s, rooms.filter((r) => r.status === s).length]),
  );
  const floors = [...new Set(rooms.map((r) => r.floor ?? ''))];

  const choose = (room: Room, status: RoomStatus, reason?: string) => {
    setError(null);
    if (status === 'out_of_service' && reason === undefined) {
      setOutReason('');
      return;
    }
    setRoomStatus.mutate(
      { id: room.id, status, ...(reason !== undefined ? { reason } : {}) },
      {
        onSuccess: () => {
          setOpen(null);
          setOutReason(null);
        },
        onError: (err) => setError(errorText(err)),
      },
    );
  };

  if (rooms.length === 0)
    return <p className={`${cardCls} p-4 text-sm text-muted`}>{t('stay.planning.noRooms')}</p>;
  return (
    <>
      {can('room.status') && (
        <section className={`${cardCls} flex flex-col gap-2 p-4`} data-testid="rooms-todo">
          <h3 className="text-base font-semibold">
            {t('stay.rooms.todo')}{' '}
            <span className="rounded-full bg-sunken px-2 text-sm">{todo.length}</span>
          </h3>
          {todo.length === 0 ? (
            <p className="text-sm text-muted">{t('stay.rooms.todoEmpty')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {todo.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  data-testid={`rooms-todo-${r.number}`}
                  onClick={() => (r.status === 'dirty' ? choose(r, 'free') : setOpen(r))}
                  className={`flex min-h-14 items-center gap-2 rounded-2xl border-2 px-4 text-base font-semibold ${ROOM_STATUS_STYLE[r.status].card}`}
                >
                  <span className="text-xl font-extrabold">{r.number}</span>
                  <span className="text-sm">
                    {r.status === 'dirty'
                      ? t('stay.rooms.markClean')
                      : t('stay.rooms.leavingToday')}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
      <div className="flex flex-wrap gap-3 text-sm">
        {ROOM_STATUSES.map((s) => (
          <span key={s} className="flex items-center gap-1.5" data-testid={`rooms-count-${s}`}>
            <span className={`h-3 w-3 rounded-full ${ROOM_STATUS_STYLE[s].dot}`} />
            {t(`stay.roomStatus.${s}`)} : <strong>{counts[s]}</strong>
          </span>
        ))}
      </div>
      {floors.map((floor) => (
        <section key={floor} className="flex flex-col gap-2">
          {floor && <h3 className="text-sm font-semibold text-muted">{floor}</h3>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {rooms
              .filter((r) => (r.floor ?? '') === floor)
              .map((r) => (
                <button
                  key={r.id}
                  type="button"
                  disabled={!can('room.status')}
                  data-testid={`room-card-${r.number}`}
                  data-status={r.status}
                  onClick={() => setOpen(r)}
                  className={`flex min-h-24 flex-col items-start gap-1 rounded-2xl border-2 p-3 text-left shadow-sm transition-transform active:scale-[0.98] ${ROOM_STATUS_STYLE[r.status].card}`}
                >
                  <span className="text-2xl font-extrabold">{r.number}</span>
                  <span className="text-xs text-muted">{typeName.get(r.roomTypeId)}</span>
                  <span className="mt-auto flex items-center gap-1.5 text-sm font-semibold">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${ROOM_STATUS_STYLE[r.status].dot}`}
                    />
                    {t(`stay.roomStatus.${r.status}`)}
                  </span>
                  {r.status === 'out_of_service' && r.statusReason && (
                    <span className="text-xs text-muted">{r.statusReason}</span>
                  )}
                </button>
              ))}
          </div>
        </section>
      ))}
      {open && (
        <Modal
          title={t('stay.rooms.statusOf', { room: open.number })}
          onClose={() => {
            setOpen(null);
            setOutReason(null);
          }}
        >
          {outReason !== null && (
            <div className="mb-3 flex flex-col gap-2" data-testid="room-out-reason-form">
              <Field label={t('stay.rooms.outReason')}>
                <input
                  className={inputCls}
                  autoFocus
                  data-testid="room-out-reason"
                  value={outReason}
                  onChange={(e) => setOutReason(e.target.value)}
                />
              </Field>
              <button
                type="button"
                className={dangerBtn}
                data-testid="room-out-confirm"
                disabled={outReason.trim().length < 3 || setRoomStatus.isPending}
                onClick={() => choose(open, 'out_of_service', outReason.trim())}
              >
                {t('stay.rooms.outConfirm')}
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {ROOM_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={open.status === s}
                data-testid={`room-status-${s}`}
                disabled={setRoomStatus.isPending}
                onClick={() => choose(open, s)}
                className={`flex min-h-16 items-center gap-2 rounded-2xl border-2 px-4 text-base font-semibold aria-pressed:ring-2 aria-pressed:ring-primary ${ROOM_STATUS_STYLE[s].card}`}
              >
                <span className={`h-3 w-3 rounded-full ${ROOM_STATUS_STYLE[s].dot}`} />
                {t(`stay.roomStatus.${s}`)}
              </button>
            ))}
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger-ink">
              {error}
            </p>
          )}
        </Modal>
      )}
    </>
  );
}

function ManageRooms({ rooms, types }: { rooms: Room[]; types: RoomType[] }) {
  const { t } = useTranslation();
  const [editType, setEditType] = useState<RoomType | 'new' | null>(null);
  const [editRoom, setEditRoom] = useState<Room | 'new' | null>(null);
  const typeName = new Map(types.map((tp) => [tp.id, tp.name]));
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
      <section className={`${cardCls} flex flex-col gap-3 p-4`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">{t('stay.rooms.types')}</h3>
          <button
            type="button"
            className={secondaryBtn}
            data-testid="room-type-new"
            onClick={() => setEditType('new')}
          >
            <Plus size={16} aria-hidden="true" />
            {t('stay.rooms.newType')}
          </button>
        </div>
        <ul className="flex flex-col gap-1">
          {types.map((tp) => (
            <li key={tp.id}>
              <button
                type="button"
                className="flex min-h-10 w-full items-center justify-between rounded-xl px-3 text-left hover:bg-sunken"
                onClick={() => setEditType(tp)}
              >
                <span className="font-medium">{tp.name}</span>
                <span className="text-sm text-muted">
                  {t('stay.rooms.persons', { count: tp.capacity })} ·{' '}
                  {t('stay.rooms.count', {
                    count: rooms.filter((r) => r.roomTypeId === tp.id).length,
                  })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className={`${cardCls} flex flex-col gap-3 p-4`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">{t('stay.rooms.list')}</h3>
          <button
            type="button"
            className={secondaryBtn}
            data-testid="room-new"
            disabled={types.length === 0}
            onClick={() => setEditRoom('new')}
          >
            <Plus size={16} aria-hidden="true" />
            {t('stay.rooms.newRoom')}
          </button>
        </div>
        <table className="w-full text-sm">
          <thead className="text-left text-muted">
            <tr>
              <th className="py-1">{t('stay.rooms.number')}</th>
              <th>{t('stay.booking.roomType')}</th>
              <th>{t('stay.rooms.floor')}</th>
              <th>{t('stay.rooms.capacity')}</th>
              <th>{t('stay.rooms.amenities')}</th>
            </tr>
          </thead>
          <tbody>
            {rooms.map((r) => (
              <tr
                key={r.id}
                className="cursor-pointer border-t border-line hover:bg-sunken"
                data-testid={`room-row-${r.number}`}
                onClick={() => setEditRoom(r)}
              >
                <td className="py-2 font-bold">{r.number}</td>
                <td>{typeName.get(r.roomTypeId)}</td>
                <td>{r.floor}</td>
                <td>{r.capacity}</td>
                <td className="text-muted">{r.amenities.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {editType && (
        <RoomTypeForm
          type={editType === 'new' ? null : editType}
          onClose={() => setEditType(null)}
        />
      )}
      {editRoom && (
        <RoomForm
          room={editRoom === 'new' ? null : editRoom}
          types={types}
          onClose={() => setEditRoom(null)}
        />
      )}
    </div>
  );
}

function RoomTypeForm({ type, onClose }: { type: RoomType | null; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { saveRoomType, removeRoomType } = useStayMutation();
  const [name, setName] = useState(type?.name ?? '');
  const [capacity, setCapacity] = useState(type?.capacity ?? 2);
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    saveRoomType.mutate(
      {
        ...(type ? { id: type.id } : {}),
        body: { name, capacity, sortOrder: type?.sortOrder ?? 0 },
      },
      { onSuccess: onClose, onError: (err) => setError(errorText(err)) },
    );
  };
  return (
    <Modal title={type ? type.name : t('stay.rooms.newType')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <Field label={t('stay.rooms.typeName')}>
          <input
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            data-testid="room-type-name"
          />
        </Field>
        <Field label={t('stay.rooms.capacity')}>
          <input
            type="number"
            min={1}
            max={20}
            className={inputCls}
            value={capacity}
            onChange={(e) => setCapacity(Number(e.target.value) || 1)}
          />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryBtn} data-testid="room-type-save">
            {t('catalog.save')}
          </button>
          {type && (
            <button
              type="button"
              className={dangerBtn}
              onClick={() =>
                removeRoomType.mutate(type.id, {
                  onSuccess: onClose,
                  onError: (err) => setError(errorText(err)),
                })
              }
            >
              {t('catalog.delete')}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

function RoomForm({
  room,
  types,
  onClose,
}: {
  room: Room | null;
  types: RoomType[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { saveRoom, removeRoom } = useStayMutation();
  const [number, setNumber] = useState(room?.number ?? '');
  const [roomTypeId, setRoomTypeId] = useState(room?.roomTypeId ?? types[0]?.id ?? '');
  const [floor, setFloor] = useState(room?.floor ?? '');
  const [capacity, setCapacity] = useState(room?.capacity ?? 2);
  const [amenities, setAmenities] = useState((room?.amenities ?? []).join(', '));
  const [note, setNote] = useState(room?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    saveRoom.mutate(
      {
        ...(room ? { id: room.id } : {}),
        body: {
          number,
          roomTypeId,
          floor: floor || null,
          capacity,
          amenities: amenities
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean),
          note: note || null,
          sortOrder: room?.sortOrder ?? 0,
        },
      },
      { onSuccess: onClose, onError: (err) => setError(errorText(err)) },
    );
  };
  return (
    <Modal
      title={room ? t('stay.rooms.roomTitle', { room: room.number }) : t('stay.rooms.newRoom')}
      onClose={onClose}
    >
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        <Field label={t('stay.rooms.number')}>
          <input
            className={inputCls}
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            required
            data-testid="room-number"
          />
        </Field>
        <Field label={t('stay.booking.roomType')}>
          <select
            className={inputCls}
            value={roomTypeId}
            onChange={(e) => setRoomTypeId(e.target.value)}
          >
            {types.map((tp) => (
              <option key={tp.id} value={tp.id}>
                {tp.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('stay.rooms.floor')}>
          <input className={inputCls} value={floor} onChange={(e) => setFloor(e.target.value)} />
        </Field>
        <Field label={t('stay.rooms.capacity')}>
          <input
            type="number"
            min={1}
            max={20}
            className={inputCls}
            value={capacity}
            onChange={(e) => setCapacity(Number(e.target.value) || 1)}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t('stay.rooms.amenitiesHint')}>
            <input
              className={inputCls}
              value={amenities}
              onChange={(e) => setAmenities(e.target.value)}
            />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label={t('stay.booking.note')}>
            <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger-ink sm:col-span-2">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button type="submit" className={primaryBtn} data-testid="room-save">
            {t('catalog.save')}
          </button>
          {room && (
            <button
              type="button"
              className={dangerBtn}
              onClick={() =>
                removeRoom.mutate(room.id, {
                  onSuccess: onClose,
                  onError: (err) => setError(errorText(err)),
                })
              }
            >
              {t('catalog.delete')}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
