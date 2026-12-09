/**
 * E11 (F6.1, F6.2) — réservations de tables, module Table (règles 1 à 4).
 * Droit `reservation.manage` (gérant, caissier, serveurs) ; chaque action est
 * tracée. L'installation passe par l'ouverture de l'addition (sales.ts).
 */
import type { FastifyInstance } from 'fastify';
import { blocksTable, reservationPhase, serviceOf, type HybridLogicalClock } from '@restokasa/core';
import {
  diningTable,
  findLive,
  reservation,
  reservationsBetween,
  type Db,
  type ReservationRow,
} from '@restokasa/db';
import {
  reservationInputSchema,
  reservationsQuerySchema,
  type Reservation,
  type ReservationInput,
} from '@restokasa/shared';
import type { BusinessTx } from '@restokasa/db';
import type { AuthApi } from './auth';
import { approvedBy, createWriter, idParams, notFound } from './crud';
import { AppError } from './errors';
import type { RealtimeHub } from './realtime';

export interface ReservationOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
}

const locked = () => new AppError(409, 'RESERVATION_LOCKED', 'errors.reservationLocked');

/**
 * Règle 2 — une réservation à honorer par table, service et jour ; plus de
 * personnes que de places seulement si c'est confirmé.
 */
export function checkReservationTable(
  db: Db,
  input: {
    date: string;
    time: string;
    covers: number;
    tableId: string | null;
    overCapacity: boolean;
  },
  now: Date,
  exceptId?: string,
): void {
  if (!input.tableId) return;
  const table = findLive(db, diningTable, input.tableId);
  if (!table)
    throw new AppError(400, 'INVALID_REFERENCE', 'errors.invalidReference', { field: 'tableId' });
  if (input.covers > table.capacity && !input.overCapacity) {
    throw new AppError(409, 'OVER_CAPACITY', 'errors.reservationOverCapacity', {
      table: table.name,
      capacity: table.capacity,
    });
  }
  const service = serviceOf(input.time);
  const clash = reservationsBetween(db, input.date, input.date).find(
    (r) =>
      r.id !== exceptId &&
      r.tableId === input.tableId &&
      r.service === service &&
      blocksTable(reservationPhase(r, now)),
  );
  if (clash) {
    throw new AppError(409, 'TABLE_RESERVED', 'errors.tableReserved', {
      table: table.name,
      name: clash.name,
      time: clash.time,
    });
  }
}

export function reservationView(db: Db, r: ReservationRow, now: Date): Reservation {
  return {
    id: r.id,
    date: r.date,
    service: r.service,
    time: r.time,
    covers: r.covers,
    name: r.name,
    phone: r.phone,
    note: r.note,
    tableId: r.tableId,
    tableName: r.tableId ? (findLive(db, diningTable, r.tableId)?.name ?? null) : null,
    status: r.status,
    phase: reservationPhase(r, now),
    ticketId: r.ticketId,
  };
}

/** Règle 3 — installer : appelée dans la transaction qui ouvre l'addition */
export function seatReservation(
  tx: BusinessTx,
  reservationId: string,
  table: { id: string; name: string },
  ticketId: string,
  now: Date,
): void {
  const r = findLive(tx.db, reservation, reservationId);
  if (!r) throw notFound();
  const phase = reservationPhase(r, now);
  if (r.status !== 'booked' || phase === 'no_show') throw locked();
  tx.update(reservation, r.id, { status: 'seated', ticketId, tableId: table.id });
  tx.audit({
    action: 'reservation.seat',
    entity: 'reservation',
    entityId: r.id,
    before: { tableId: r.tableId },
    after: { name: r.name, table: table.name, ticketId },
  });
}

export function registerReservations(app: FastifyInstance, options: ReservationOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());
  const write = createWriter({ db, stationId: options.stationId, hlc: options.hlc, now });
  const manage = { preHandler: auth.requirePermission('reservation.manage') };
  const changed = () => realtime.broadcast({ type: 'floor.changed' });
  const values = (input: ReturnType<typeof reservationInputSchema.parse>) => ({
    date: input.date,
    service: serviceOf(input.time),
    time: input.time,
    covers: input.covers,
    name: input.name,
    phone: input.phone,
    note: input.note,
    tableId: input.tableId,
  });

  app.get('/api/reservations', manage, async (request): Promise<Reservation[]> => {
    const q = reservationsQuerySchema.parse(request.query);
    const at = now();
    return reservationsBetween(db, q.from, q.to).map((r) => reservationView(db, r, at));
  });

  app.post('/api/reservations', manage, async (request, reply) => {
    const input = reservationInputSchema.parse(request.body as ReservationInput);
    const row = write(request, (tx) => {
      checkReservationTable(tx.db, input, now());
      const created = tx.insert(reservation, {
        ...values(input),
        status: 'booked',
        ticketId: null,
        userId: request.auth?.user.id ?? null,
      });
      tx.audit({
        action: 'reservation.create',
        entity: 'reservation',
        entityId: created.id,
        after: { ...values(input), overCapacity: input.overCapacity },
      });
      return created;
    });
    changed();
    return reply.status(201).send(reservationView(db, row, now()));
  });

  app.put('/api/reservations/:id', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const input = reservationInputSchema.parse(request.body as ReservationInput);
    const row = write(request, (tx) => {
      const before = findLive(tx.db, reservation, id);
      if (!before) throw notFound();
      if (before.status !== 'booked') throw locked();
      checkReservationTable(tx.db, input, now(), id);
      const updated = tx.update(reservation, id, values(input));
      tx.audit({
        action: 'reservation.update',
        entity: 'reservation',
        entityId: id,
        before: values({ ...before, overCapacity: false }),
        after: { ...values(input), approvedBy: approvedBy(request) },
      });
      return updated;
    });
    changed();
    return reservationView(db, row, now());
  });

  app.post('/api/reservations/:id/cancel', manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const row = write(request, (tx) => {
      const before = findLive(tx.db, reservation, id);
      if (!before) throw notFound();
      if (before.status !== 'booked') throw locked();
      const updated = tx.update(reservation, id, { status: 'cancelled' });
      tx.audit({
        action: 'reservation.cancel',
        entity: 'reservation',
        entityId: id,
        after: { name: before.name, date: before.date, time: before.time },
      });
      return updated;
    });
    changed();
    return reservationView(db, row, now());
  });
}
