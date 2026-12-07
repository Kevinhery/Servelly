/**
 * E18 — Servelly Stay : schémas partagés (chambres, clients de l'hôtel,
 * réservations, planning). Dates de séjour : « AAAA-MM-JJ », le jour du
 * départ ne compte pas (règle 4).
 */
import { z } from 'zod';
import {
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  ROOM_STATUSES,
  isStayDate,
} from '@restokasa/core/stay';

export { BOOKING_SOURCES, BOOKING_STATUSES, ROOM_STATUSES };
export type RoomStatus = (typeof ROOM_STATUSES)[number];
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export type BookingSource = (typeof BOOKING_SOURCES)[number];

const id = z.string().min(1);
const optText = (max: number) => z.string().trim().max(max).nullable().default(null);
export const stayDateSchema = z.string().refine(isStayDate, { message: 'invalid_date' });

// ——— Chambres (règle 2) ———

export const roomTypeInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  capacity: z.number().int().min(1).max(20).default(2),
  color: optText(20),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});
export type RoomTypeInput = z.input<typeof roomTypeInputSchema>;

export const roomInputSchema = z.object({
  number: z.string().trim().min(1).max(12),
  roomTypeId: id,
  floor: optText(20),
  capacity: z.number().int().min(1).max(20).default(2),
  amenities: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  note: optText(200),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});
export type RoomInput = z.input<typeof roomInputSchema>;

export const roomStatusInputSchema = z.object({ status: z.enum(ROOM_STATUSES) });

export const roomTypeSchema = z.object({
  id: z.string(),
  name: z.string(),
  capacity: z.number(),
  color: z.string().nullable(),
  sortOrder: z.number(),
});
export type RoomType = z.infer<typeof roomTypeSchema>;

export const roomSchema = z.object({
  id: z.string(),
  number: z.string(),
  roomTypeId: z.string(),
  floor: z.string().nullable(),
  capacity: z.number(),
  amenities: z.array(z.string()),
  status: z.enum(ROOM_STATUSES),
  note: z.string().nullable(),
  sortOrder: z.number(),
});
export type Room = z.infer<typeof roomSchema>;

// ——— Clients de l'hôtel (règle 10, F19.13) ———

export const guestInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  phone: optText(30),
  email: optText(80),
  nationality: optText(40),
  company: optText(80),
  note: optText(200),
  /**
   * Pièce d'identité : absente = inchangée. Ne se lit et ne s'écrit qu'avec
   * le droit « guest.id_view ».
   */
  idDocument: z
    .object({ type: optText(30), number: optText(40) })
    .optional(),
});
export type GuestInput = z.input<typeof guestInputSchema>;

export const guestSchema = z.object({
  id: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  nationality: z.string().nullable(),
  company: z.string().nullable(),
  note: z.string().nullable(),
  /** Une pièce est enregistrée (visible par tous) */
  hasIdDocument: z.boolean(),
  /** La pièce elle-même : seulement avec le droit « guest.id_view » */
  idDocument: z.object({ type: z.string().nullable(), number: z.string().nullable() }).nullable(),
});
export type Guest = z.infer<typeof guestSchema>;

// ——— Réservations (règles 6 à 8) ———

const bookingDates = {
  arrival: stayDateSchema,
  departure: stayDateSchema,
};

export const bookingInputSchema = z.object({
  guestId: id,
  roomTypeId: id,
  roomId: id.nullable().default(null),
  ...bookingDates,
  adults: z.number().int().min(1).max(20).default(1),
  children: z.number().int().min(0).max(20).default(0),
  source: z.enum(BOOKING_SOURCES).default('direct'),
  note: optText(300),
});
export type BookingInput = z.input<typeof bookingInputSchema>;

/** Planning : déplacer (autre chambre, autres dates) ou prolonger / raccourcir */
export const bookingMoveSchema = z.object({
  roomId: id.nullable(),
  ...bookingDates,
});
export type BookingMove = z.infer<typeof bookingMoveSchema>;

export const bookingCancelSchema = z.object({ reason: z.string().trim().min(3).max(200) });

export const bookingSchema = z.object({
  id: z.string(),
  number: z.string(),
  guestId: z.string(),
  guestName: z.string(),
  roomTypeId: z.string(),
  roomId: z.string().nullable(),
  arrival: z.string(),
  departure: z.string(),
  nights: z.number(),
  adults: z.number(),
  children: z.number(),
  source: z.enum(BOOKING_SOURCES),
  status: z.enum(BOOKING_STATUSES),
  note: z.string().nullable(),
  cancelReason: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Booking = z.infer<typeof bookingSchema>;

export const planningQuerySchema = z.object({
  from: stayDateSchema,
  days: z.coerce.number().int().min(1).max(62).default(14),
});

export const planningSchema = z.object({
  from: z.string(),
  to: z.string(),
  roomTypes: z.array(roomTypeSchema),
  rooms: z.array(roomSchema),
  bookings: z.array(bookingSchema),
});
export type Planning = z.infer<typeof planningSchema>;
