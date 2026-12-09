/**
 * E11 (F6.1, F6.2) — réservations de tables (module Table seulement).
 */
import { z } from 'zod';
import { reservationPhase, serviceOf } from '@restokasa/core/reservation';
import { clockSchema, stayDateSchema } from './stay';

export { reservationPhase, serviceOf };

const optText = (max: number) => z.string().trim().max(max).nullable().default(null);

export const reservationInputSchema = z.object({
  date: stayDateSchema,
  time: clockSchema,
  covers: z.number().int().min(1).max(200),
  name: z.string().trim().min(1).max(80),
  phone: optText(30),
  note: optText(300),
  tableId: z.string().min(1).nullable().default(null),
  /** Règle 2 — plus de personnes que la table n'a de places : confirmé */
  overCapacity: z.boolean().default(false),
});
export type ReservationInput = z.input<typeof reservationInputSchema>;

export const reservationsQuerySchema = z
  .object({ from: stayDateSchema, to: stayDateSchema })
  .refine((q) => q.from <= q.to, { path: ['to'], message: 'invalid_range' });

export const RESERVATION_PHASES = [
  'upcoming',
  'holding',
  'no_show',
  'seated',
  'cancelled',
] as const;

export const reservationSchema = z.object({
  id: z.string(),
  date: z.string(),
  service: z.enum(['lunch', 'dinner']),
  time: z.string(),
  covers: z.number(),
  name: z.string(),
  phone: z.string().nullable(),
  note: z.string().nullable(),
  tableId: z.string().nullable(),
  tableName: z.string().nullable(),
  status: z.enum(['booked', 'seated', 'cancelled']),
  /** Calculé par le serveur au moment de la lecture (règle 3) */
  phase: z.enum(RESERVATION_PHASES),
  ticketId: z.string().nullable(),
});
export type Reservation = z.infer<typeof reservationSchema>;
