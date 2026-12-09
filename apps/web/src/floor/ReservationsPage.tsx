/**
 * E11 (F6.1, F6.2) — réservations de tables, par jour et par service (midi,
 * soir). Le service se déduit de l'heure ; les conflits de table et la
 * capacité sont contrôlés par le serveur (règle 2).
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { DiningTable, Reservation } from '@restokasa/shared';
import { ApiError } from '../api';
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
import { CalendarDays, Plus } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { localDay } from '../stay/api';
import { useOpenTicket } from './FloorService';
import { useFloor, useReservationMutation, useReservations } from './api';

const shift = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return localDay(new Date(y, m - 1, d + n));
};

/** Couleur de la pastille selon la phase (règle 3) */
export const PHASE_STYLE: Record<Reservation['phase'], string> = {
  upcoming: 'bg-sunken text-ink',
  holding: 'bg-brand-blue text-white',
  no_show: 'bg-danger-soft text-danger-ink',
  seated: 'bg-success text-white',
  cancelled: 'bg-sunken text-muted line-through',
};

export function ReservationsPage() {
  const { t } = useTranslation();
  const [day, setDay] = useState(localDay());
  const { data: list = [] } = useReservations(day);
  const { data: floor } = useFloor();
  const [editing, setEditing] = useState<Reservation | 'new' | null>(null);
  const tables = floor?.tables ?? [];

  return (
    <div className="flex w-full max-w-5xl flex-col gap-4 text-left" data-testid="reservations-page">
      <PageHeader
        title={t('reservations.title')}
        subtitle={t('reservations.subtitle')}
        icon={CalendarDays}
        actions={
          <button
            type="button"
            className={primaryBtn}
            data-testid="reservation-new"
            onClick={() => setEditing('new')}
          >
            <Plus className="h-5 w-5" aria-hidden />
            {t('reservations.new')}
          </button>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={secondaryBtn} onClick={() => setDay(shift(day, -1))}>
          ‹
        </button>
        <input
          type="date"
          className={`${inputCls} w-44`}
          data-testid="reservations-day"
          value={day}
          onChange={(e) => e.target.value && setDay(e.target.value)}
        />
        <button type="button" className={secondaryBtn} onClick={() => setDay(shift(day, 1))}>
          ›
        </button>
        {day !== localDay() && (
          <button type="button" className={secondaryBtn} onClick={() => setDay(localDay())}>
            {t('reservations.today')}
          </button>
        )}
      </div>
      {(['lunch', 'dinner'] as const).map((service) => {
        const rows = list.filter((r) => r.service === service);
        const people = rows
          .filter((r) => r.status !== 'cancelled')
          .reduce((s, r) => s + r.covers, 0);
        return (
          <section
            key={service}
            className={`${cardCls} flex flex-col gap-2 p-4`}
            data-testid={`reservations-${service}`}
          >
            <h3 className="text-lg font-semibold">
              {t(`reservations.services.${service}`)}{' '}
              <span className="text-sm font-normal text-muted">
                {t('reservations.people', { count: people })}
              </span>
            </h3>
            {rows.length === 0 ? (
              <p className="text-sm text-muted">{t('reservations.none')}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {rows.map((r) => (
                  <ReservationRow key={r.id} r={r} tables={tables} onEdit={() => setEditing(r)} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {editing && (
        <ReservationDialog
          day={day}
          initial={editing === 'new' ? null : editing}
          tables={tables}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function ReservationRow({
  r,
  tables,
  onEdit,
}: {
  r: Reservation;
  tables: DiningTable[];
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const { openTicket, error } = useOpenTicket();
  const table = tables.find((tb) => tb.id === r.tableId);
  const active = r.status === 'booked' && r.phase !== 'no_show';
  return (
    <li
      className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3"
      data-testid={`reservation-${r.name}`}
      data-phase={r.phase}
    >
      <strong className="w-14 text-lg">{r.time}</strong>
      <div className="flex min-w-40 flex-1 flex-col">
        <span className="font-semibold">
          {r.name} · {t('order.covers', { count: r.covers })}
        </span>
        <span className="text-sm text-muted">
          {[
            r.tableName
              ? t('reservations.tableShort', { table: r.tableName })
              : t('reservations.noTable'),
            r.phone,
            r.note,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <span className={`rounded-full px-3 py-1 text-sm font-semibold ${PHASE_STYLE[r.phase]}`}>
        {t(`reservations.phases.${r.phase}`)}
      </span>
      {active && (
        <>
          {table && (
            <button
              type="button"
              className={primaryBtn}
              data-testid={`reservation-seat-${r.name}`}
              onClick={() =>
                void openTicket({
                  type: 'table',
                  tableId: table.id,
                  covers: Math.min(r.covers, 99),
                  reservationId: r.id,
                })
              }
            >
              {t('reservations.seat')}
            </button>
          )}
          <button type="button" className={secondaryBtn} onClick={onEdit}>
            {t('reservations.edit')}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="w-full text-sm text-danger-ink">
          {error}
        </p>
      )}
    </li>
  );
}

function ReservationDialog({
  day,
  initial,
  tables,
  onClose,
}: {
  day: string;
  initial: Reservation | null;
  tables: DiningTable[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { save, cancel } = useReservationMutation();
  const [form, setForm] = useState({
    date: initial?.date ?? day,
    time: initial?.time ?? '20:00',
    covers: String(initial?.covers ?? 2),
    name: initial?.name ?? '',
    phone: initial?.phone ?? '',
    note: initial?.note ?? '',
    tableId: initial?.tableId ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [overCapacity, setOverCapacity] = useState<string | null>(null);
  const covers = Number(form.covers);
  const valid = form.name.trim().length > 0 && Number.isInteger(covers) && covers >= 1;

  const submit = (e?: FormEvent, confirmOver = false) => {
    e?.preventDefault();
    if (!valid) return;
    setError(null);
    save.mutate(
      {
        ...(initial ? { id: initial.id } : {}),
        body: {
          date: form.date,
          time: form.time,
          covers,
          name: form.name.trim(),
          phone: form.phone.trim() || null,
          note: form.note.trim() || null,
          tableId: form.tableId || null,
          overCapacity: confirmOver,
        },
      },
      {
        onSuccess: onClose,
        onError: (err) => {
          // Règle 2 — plus de personnes que de places : on demande de confirmer
          if (err instanceof ApiError && err.code === 'OVER_CAPACITY') {
            setOverCapacity(errorText(err));
          } else setError(errorText(err));
        },
      },
    );
  };

  return (
    <Modal title={initial ? t('reservations.editTitle') : t('reservations.new')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="reservation-form">
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('reservations.date')}>
            <input
              type="date"
              className={inputCls}
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </Field>
          <Field label={t('reservations.time')}>
            <input
              type="time"
              className={inputCls}
              data-testid="reservation-time"
              value={form.time}
              onChange={(e) => setForm({ ...form, time: e.target.value })}
            />
          </Field>
          <Field label={t('reservations.covers')}>
            <input
              inputMode="numeric"
              className={inputCls}
              data-testid="reservation-covers"
              value={form.covers}
              onChange={(e) => setForm({ ...form, covers: e.target.value.replace(/\D/g, '') })}
            />
          </Field>
        </div>
        <Field label={t('reservations.name')}>
          <input
            className={inputCls}
            data-testid="reservation-name"
            value={form.name}
            maxLength={80}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </Field>
        <Field label={t('reservations.phone')}>
          <input
            type="tel"
            className={inputCls}
            value={form.phone}
            maxLength={30}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </Field>
        <Field label={t('reservations.table')}>
          <select
            className={inputCls}
            data-testid="reservation-table"
            value={form.tableId}
            onChange={(e) => setForm({ ...form, tableId: e.target.value })}
          >
            <option value="">{t('reservations.noTable')}</option>
            {tables.map((tb) => (
              <option key={tb.id} value={tb.id}>
                {tb.name} ({t('floor.seats', { count: tb.capacity })})
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('reservations.note')}>
          <input
            className={inputCls}
            value={form.note}
            maxLength={300}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </Field>
        {overCapacity && (
          <div className="flex flex-col gap-2 rounded-xl bg-accent-soft p-3" role="alert">
            <p className="text-sm">{overCapacity}</p>
            <button
              type="button"
              className={primaryBtn}
              data-testid="reservation-confirm-over"
              onClick={() => submit(undefined, true)}
            >
              {t('reservations.confirmOver')}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-between gap-2">
          {initial ? (
            <button
              type="button"
              className={dangerBtn}
              data-testid="reservation-cancel"
              disabled={cancel.isPending}
              onClick={() =>
                cancel.mutate(initial.id, {
                  onSuccess: onClose,
                  onError: (err) => setError(errorText(err)),
                })
              }
            >
              {t('reservations.cancel')}
            </button>
          ) : (
            <span />
          )}
          <button
            type="submit"
            className={primaryBtn}
            data-testid="reservation-save"
            disabled={!valid || save.isPending}
          >
            {t('reservations.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
