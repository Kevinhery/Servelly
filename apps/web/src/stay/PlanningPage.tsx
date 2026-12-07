/**
 * E18 (règle 11, F19.3) — planning de l'hôtel : chambres en lignes, jours en
 * colonnes. On glisse une réservation pour la déplacer (autre chambre, autres
 * dates) et on tire son bord droit pour la prolonger ou la raccourcir.
 * Le serveur refuse tout chevauchement ; l'écran ne fait que proposer.
 * Un passage (quelques heures) s'affiche dans la case de son jour, avec un
 * repère « P » et ses heures ; il se déplace mais ne s'étire pas.
 */
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Booking, Room } from '@restokasa/shared';
import { cardCls, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { dayDiff, localDay, shiftDay, usePlanning, useStayMutation } from './api';
import { BookingDialog, type BookingDraft } from './BookingDialog';
import { BOOKING_STATUS_STYLE, ROOM_STATUS_STYLE } from './ui';

const RANGES = [7, 14, 30] as const;
type Range = (typeof RANGES)[number];
const COL_WIDTH: Record<Range, number> = { 7: 112, 14: 68, 30: 40 };
const ROW_HEIGHT = 44;
/** Réservations visibles sur le planning (les annulées restent dans l'historique) */
const SHOWN = new Set(['confirmed', 'checked_in', 'checked_out', 'no_show']);

interface Drag {
  booking: Booking;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  days: number;
  /** Chambre visée ; null = « à attribuer » */
  roomId: string | null;
  moved: boolean;
}

export function PlanningPage() {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const [range, setRange] = useState<Range>(14);
  const [from, setFrom] = useState(() => shiftDay(localDay(), -1));
  const { data } = usePlanning(from, range);
  const { moveBooking } = useStayMutation();
  const [draft, setDraft] = useState<BookingDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const colW = COL_WIDTH[range];
  const today = localDay();
  const days = useMemo(
    () => Array.from({ length: range }, (_, i) => shiftDay(from, i)),
    [from, range],
  );

  const bookings = (data?.bookings ?? []).filter((b) => SHOWN.has(b.status));
  const unassigned = bookings.filter((b) => !b.roomId);
  const typeName = new Map((data?.roomTypes ?? []).map((tp) => [tp.id, tp.name]));

  const setDragState = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };

  const onPointerDown = (e: ReactPointerEvent, booking: Booking, mode: Drag['mode']) => {
    if (booking.status !== 'confirmed') return; // arrivées et départs : E19
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragState({
      booking,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      days: 0,
      roomId: booking.roomId,
      moved: false,
    });
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const days = Math.round((e.clientX - d.startX) / colW);
    let roomId = d.roomId;
    if (d.mode === 'move') {
      const row = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-room-row]');
      if (row) roomId = row.dataset['roomRow'] || null;
    }
    const moved =
      d.moved || Math.abs(e.clientX - d.startX) > 6 || Math.abs(e.clientY - d.startY) > 6;
    if (days !== d.days || roomId !== d.roomId || moved !== d.moved)
      setDragState({ ...d, days, roomId, moved });
  };

  const onPointerUp = () => {
    const d = dragRef.current;
    setDragState(null);
    if (!d) return;
    if (!d.moved) {
      setDraft({ booking: d.booking });
      return;
    }
    const target = preview(d);
    if (
      target.arrival === d.booking.arrival &&
      target.departure === d.booking.departure &&
      target.roomId === d.booking.roomId
    ) {
      return;
    }
    setError(null);
    moveBooking.mutate(
      { id: d.booking.id, body: target },
      { onError: (err) => setError(errorText(err)) },
    );
  };

  const weekday = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(i18n.language, {
      weekday: 'short',
      timeZone: 'UTC',
    });
  const dayNum = (day: string) => Number(day.slice(8, 10));
  const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
  const monthLabel = new Date(`${from}T12:00:00Z`).toLocaleDateString(i18n.language, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  /** Barre d'une réservation, coupée aux bords de la période affichée */
  const barStyle = (arrival: string, departure: string) => {
    const start = Math.max(0, dayDiff(from, arrival));
    const end = Math.min(range, dayDiff(from, departure));
    return { left: start * colW + 2, width: Math.max(0, end - start) * colW - 4 };
  };

  /** Passage : dans la case de son jour, en haut ; plusieurs le même jour se partagent la case */
  const passageStyle = (arrival: string, slot = 0, count = 1) => {
    const idx = dayDiff(from, arrival);
    if (idx < 0 || idx >= range) return null;
    const w = (colW - 4) / count;
    return {
      left: idx * colW + 2 + slot * w,
      width: w - (count > 1 ? 2 : 0),
      top: 2,
      height: ROW_HEIGHT / 2 - 2,
    };
  };

  const renderPassage = (b: Booking, all: Booking[]) => {
    const sameDay = all.filter((x) => x.kind === 'passage' && x.arrival === b.arrival);
    const style = passageStyle(b.arrival, sameDay.indexOf(b), sameDay.length);
    if (!style) return null;
    const dragging = drag?.booking.id === b.id && drag.moved;
    const hours = `${b.startTime ?? ''}–${b.endTime ?? ''}`;
    return (
      <div
        key={b.id}
        role="button"
        tabIndex={0}
        data-testid={`booking-${b.number}`}
        data-kind="passage"
        title={`${b.number} · ${b.guestName} · ${t('stay.kind.passage')} ${hours}`}
        onPointerDown={(e) => onPointerDown(e, b, 'move')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => e.key === 'Enter' && setDraft({ booking: b })}
        onClick={(e) => {
          if (b.status !== 'confirmed') {
            e.stopPropagation();
            setDraft({ booking: b });
          }
        }}
        className={`absolute z-[5] flex touch-none select-none items-center gap-1 overflow-hidden rounded-md px-1 text-[0.7rem] font-semibold shadow ring-1 ring-surface ${BOOKING_STATUS_STYLE[b.status]} ${b.status === 'confirmed' ? 'cursor-grab' : 'cursor-pointer'} ${dragging ? 'opacity-40' : ''}`}
        style={style}
      >
        <span className="rounded bg-black/20 px-1">{t('stay.passage.mark')}</span>
        <span className="truncate">{colW >= 68 ? hours : (b.startTime ?? '')}</span>
      </div>
    );
  };

  const renderBar = (b: Booking, lane = 0) => {
    const dragging = drag?.booking.id === b.id && drag.moved;
    const style = barStyle(b.arrival, b.departure);
    if (style.width <= 0) return null;
    return (
      <div
        key={b.id}
        role="button"
        tabIndex={0}
        data-testid={`booking-${b.number}`}
        title={`${b.number} · ${b.guestName} · ${t('stay.nights', { count: b.nights })}`}
        onPointerDown={(e) => onPointerDown(e, b, 'move')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => e.key === 'Enter' && setDraft({ booking: b })}
        onClick={(e) => {
          // Réservation verrouillée (arrivée, départ) : un simple clic ouvre la fiche
          if (b.status !== 'confirmed') {
            e.stopPropagation();
            setDraft({ booking: b });
          }
        }}
        className={`absolute flex touch-none select-none items-center overflow-hidden rounded-lg px-2 text-xs font-semibold shadow-sm ${BOOKING_STATUS_STYLE[b.status]} ${b.status === 'confirmed' ? 'cursor-grab' : 'cursor-pointer'} ${dragging ? 'opacity-40' : ''}`}
        style={{ ...style, top: 4 + lane * (ROW_HEIGHT - 8), height: ROW_HEIGHT - 8 }}
      >
        <span className="truncate">{b.guestName}</span>
        {b.status === 'confirmed' && b.kind !== 'passage' && (
          <span
            aria-hidden="true"
            data-testid={`booking-resize-${b.number}`}
            onPointerDown={(e) => onPointerDown(e, b, 'resize')}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            className="absolute inset-y-0 right-0 w-3 cursor-ew-resize rounded-r-lg bg-black/15"
          />
        )}
      </div>
    );
  };

  const ghost = (rowRoomId: string | null) => {
    if (!drag?.moved || drag.roomId !== rowRoomId) return null;
    const p = preview(drag);
    const passage = drag.booking.kind === 'passage' ? passageStyle(p.arrival) : null;
    const style = passage ?? {
      ...barStyle(p.arrival, p.departure),
      top: 4,
      height: ROW_HEIGHT - 8,
    };
    if (style.width <= 0) return null;
    return (
      <div
        className="pointer-events-none absolute z-10 rounded-lg border-2 border-dashed border-primary bg-primary/20"
        style={style}
      />
    );
  };

  /** Réservations sans chambre : une voie par réservation qui se chevauche */
  const lanes = useMemo(() => {
    const result: Booking[][] = [];
    for (const b of [...unassigned].sort((a, c) => a.arrival.localeCompare(c.arrival))) {
      const lane = result.find((l) =>
        l.every((x) => x.departure <= b.arrival || b.departure <= x.arrival),
      );
      if (lane) lane.push(b);
      else result.push([b]);
    }
    return result;
  }, [unassigned]);

  const gridWidth = range * colW;

  return (
    <div className="flex w-full max-w-7xl flex-col gap-4 text-left" data-testid="planning-page">
      <PageHeader
        title={t('stay.planning.title')}
        subtitle={t('stay.planning.subtitle')}
        icon={CalendarDays}
        actions={
          <button
            type="button"
            className={primaryBtn}
            data-testid="booking-new"
            onClick={() =>
              setDraft({ arrival: today, departure: shiftDay(today, 1), roomId: null })
            }
          >
            <Plus size={16} aria-hidden="true" />
            {t('stay.booking.new')}
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={secondaryBtn}
          aria-label={t('stay.planning.previous')}
          onClick={() => setFrom(shiftDay(from, -range))}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <button type="button" className={secondaryBtn} onClick={() => setFrom(shiftDay(today, -1))}>
          {t('stay.planning.today')}
        </button>
        <button
          type="button"
          className={secondaryBtn}
          aria-label={t('stay.planning.next')}
          onClick={() => setFrom(shiftDay(from, range))}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        <input
          type="date"
          className={inputCls.replace('w-full', 'w-auto')}
          aria-label={t('stay.planning.from')}
          value={from}
          onChange={(e) => e.target.value && setFrom(e.target.value)}
        />
        <span className="font-semibold capitalize">{monthLabel}</span>
        <div role="tablist" className="ml-auto flex gap-1">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              role="tab"
              aria-selected={range === r}
              data-testid={`planning-range-${r}`}
              onClick={() => setRange(r)}
              className="min-h-10 rounded-xl border-2 border-line px-3 text-sm font-medium aria-selected:border-primary aria-selected:bg-primary aria-selected:text-on-primary"
            >
              {t('stay.planning.days', { count: r })}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-danger/40 bg-danger-soft px-4 py-2 text-sm text-danger-ink"
          data-testid="planning-error"
        >
          {error}
        </p>
      )}

      {!data ? (
        <p className="text-sm text-muted">{t('catalog.loading')}</p>
      ) : data.rooms.length === 0 ? (
        <p className={`${cardCls} p-4 text-sm text-muted`}>{t('stay.planning.noRooms')}</p>
      ) : (
        <div className={`${cardCls} overflow-x-auto`} data-testid="planning-grid">
          <div style={{ minWidth: gridWidth + 128 }}>
            {/* En-tête des jours */}
            <div className="flex border-b border-line">
              <div className="sticky left-0 z-20 w-32 shrink-0 bg-surface px-3 py-2 text-xs font-semibold text-muted">
                {t('stay.planning.room')}
              </div>
              {days.map((day) => (
                <div
                  key={day}
                  className={`flex shrink-0 flex-col items-center justify-center border-l border-line py-1 text-xs ${day === today ? 'bg-accent-soft font-bold text-accent-ink' : isWeekend(day) ? 'bg-sunken' : ''}`}
                  style={{ width: colW }}
                >
                  <span className="capitalize">{weekday(day)}</span>
                  <span className="text-sm font-semibold">{dayNum(day)}</span>
                </div>
              ))}
            </div>

            {/* À attribuer : réservations « par type » sans chambre */}
            {(lanes.length > 0 || drag?.roomId === null) && (
              <PlanningRow
                label={t('stay.planning.unassigned')}
                sub={t('stay.planning.unassignedHint')}
                roomId={null}
                days={days}
                colW={colW}
                today={today}
                height={Math.max(1, lanes.length) * (ROW_HEIGHT - 8) + 8}
                onCell={null}
              >
                {lanes.flatMap((lane, i) => lane.map((b) => renderBar(b, i)))}
                {ghost(null)}
              </PlanningRow>
            )}

            {data.rooms.map((room) => (
              <PlanningRow
                key={room.id}
                room={room}
                label={room.number}
                sub={typeName.get(room.roomTypeId) ?? ''}
                roomId={room.id}
                days={days}
                colW={colW}
                today={today}
                height={ROW_HEIGHT}
                onCell={
                  room.status === 'out_of_service'
                    ? null
                    : (day) =>
                        setDraft({ arrival: day, departure: shiftDay(day, 1), roomId: room.id })
                }
              >
                {(() => {
                  const mine = bookings.filter((b) => b.roomId === room.id);
                  return mine.map((b) =>
                    b.kind === 'passage' ? renderPassage(b, mine) : renderBar(b),
                  );
                })()}
                {ghost(room.id)}
              </PlanningRow>
            ))}
          </div>
        </div>
      )}

      <Legend />

      {draft && data && (
        <BookingDialog draft={draft} planning={data} onClose={() => setDraft(null)} />
      )}
    </div>
  );
}

/** Position proposée pendant un glissement */
function preview(d: Drag): { roomId: string | null; arrival: string; departure: string } {
  const b = d.booking;
  if (d.mode === 'resize' && b.kind !== 'passage') {
    const nights = Math.max(1, b.nights + d.days);
    return { roomId: b.roomId, arrival: b.arrival, departure: shiftDay(b.arrival, nights) };
  }
  return {
    roomId: d.roomId,
    arrival: shiftDay(b.arrival, d.days),
    departure: shiftDay(b.departure, d.days),
  };
}

function PlanningRow({
  room,
  label,
  sub,
  roomId,
  days,
  colW,
  today,
  height,
  onCell,
  children,
}: {
  room?: Room;
  label: string;
  sub: string;
  roomId: string | null;
  days: string[];
  colW: number;
  today: string;
  height: number;
  onCell: ((day: string) => void) | null;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="flex border-b border-line last:border-b-0"
      data-room-row={roomId ?? ''}
      data-testid={`planning-row-${room?.number ?? 'unassigned'}`}
    >
      <div
        className="sticky left-0 z-20 flex w-32 shrink-0 items-center gap-2 bg-surface px-3"
        style={{ height }}
      >
        {room && (
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${ROOM_STATUS_STYLE[room.status].dot}`}
            title={t(`stay.roomStatus.${room.status}`)}
          />
        )}
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-sm font-bold">{label}</span>
          <span className="truncate text-xs text-muted">{sub}</span>
        </span>
      </div>
      <div className="relative flex" style={{ height }}>
        {days.map((day) =>
          onCell ? (
            <button
              key={day}
              type="button"
              aria-label={t('stay.planning.bookCell', { room: label, date: day })}
              data-testid={`cell-${label}-${day}`}
              onClick={() => onCell(day)}
              className={`shrink-0 border-l border-line hover:bg-primary/10 ${day === today ? 'bg-accent-soft/50' : ''}`}
              style={{ width: colW, height }}
            />
          ) : (
            <div
              key={day}
              className={`shrink-0 border-l border-line ${room ? 'bg-sunken [background-image:repeating-linear-gradient(45deg,transparent,transparent_6px,rgba(0,0,0,0.05)_6px,rgba(0,0,0,0.05)_12px)]' : ''}`}
              style={{ width: colW, height }}
            />
          ),
        )}
        {children}
      </div>
    </div>
  );
}

function Legend() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap gap-4 text-xs text-muted">
      {(['confirmed', 'checked_in', 'checked_out', 'no_show'] as const).map((s) => (
        <span key={s} className="flex items-center gap-1.5">
          <span className={`h-3 w-5 rounded ${BOOKING_STATUS_STYLE[s]}`} />
          {t(`stay.status.${s}`)}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className="rounded bg-primary px-1 font-semibold text-on-primary">
          {t('stay.passage.mark')}
        </span>
        {t('stay.kind.passage')}
      </span>
      <span>{t('stay.planning.dragHint')}</span>
    </div>
  );
}
