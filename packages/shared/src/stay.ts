/**
 * E18 — Servelly Stay : schémas partagés (chambres, clients de l'hôtel,
 * réservations, planning). Dates de séjour : « AAAA-MM-JJ », le jour du
 * départ ne compte pas (règle 4).
 */
import { z } from 'zod';
import {
  BOOKING_KINDS,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  ROOM_STATUSES,
  isStayDate,
} from '@restokasa/core/stay';

export { BOOKING_KINDS, BOOKING_SOURCES, BOOKING_STATUSES, ROOM_STATUSES };
export type BookingKind = (typeof BOOKING_KINDS)[number];
export type RoomStatus = (typeof ROOM_STATUSES)[number];
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export type BookingSource = (typeof BOOKING_SOURCES)[number];

const id = z.string().min(1);
const CURRENCY = z.enum(['CDF', 'USD']);
const price = z.number().int().min(0).max(1_000_000_000_000);
const perCurrency = z.object({ CDF: z.number(), USD: z.number() });
const optText = (max: number) => z.string().trim().max(max).nullable().default(null);
export const stayDateSchema = z.string().refine(isStayDate, { message: 'invalid_date' });
/** Heure « HH:MM » (passage, horaires de l'hôtel) */
export const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Passage (règle 1) : bloc d'heures, prix du bloc, prix de l'heure commencée en plus */
const passageRateSchema = z.object({
  hours: z.number().int().min(1).max(12),
  price,
  extraHour: price,
});
export type PassageRate = z.infer<typeof passageRateSchema>;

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
  currency: CURRENCY,
  basePrice: z.number(),
  passage: passageRateSchema.nullable(),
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
  idDocument: z.object({ type: optText(30), number: optText(40) }).optional(),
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
  /** Passage : chambre précise, heures de début et de fin (le départ se déduit des heures) */
  kind: z.enum(BOOKING_KINDS).default('night'),
  startTime: clockSchema.nullable().default(null),
  endTime: clockSchema.nullable().default(null),
});
export type BookingInput = z.input<typeof bookingInputSchema>;

/** Planning : déplacer (autre chambre, autres dates) ou prolonger / raccourcir */
export const bookingMoveSchema = z.object({
  roomId: id.nullable(),
  ...bookingDates,
});
export type BookingMove = z.infer<typeof bookingMoveSchema>;

/**
 * Règle 9 — à l'annulation d'une réservation avec acompte, le gérant choisit :
 * rembourser (sortie de caisse) ou garder (recette du jour).
 */
export const bookingCancelSchema = z.object({
  reason: z.string().trim().min(3).max(200),
  depositAction: z.enum(['refund', 'keep']).optional(),
});

/** E19 — arrivée : chambre précise (à choisir si la réservation était « par type ») */
export const checkInSchema = z.object({ roomId: id.nullable().default(null) });
export type CheckInInput = z.input<typeof checkInSchema>;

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
  /** Règle 4 — devise et total du séjour (somme des nuits figées) */
  currency: CURRENCY,
  total: z.number(),
  /** Acomptes restants, en valeur dans la devise du séjour */
  deposited: z.number(),
  kind: z.enum(BOOKING_KINDS),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  /** E19 — arrivée et départ effectifs */
  checkedInAt: z.string().nullable(),
  checkedOutAt: z.string().nullable(),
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

// ——— Tarifs (règle 3) ———

export const rateCardInputSchema = z.object({
  currency: CURRENCY,
  basePrice: price,
  weekdays: z
    .array(z.object({ weekday: z.number().int().min(0).max(6), price }))
    .max(7)
    .default([]),
  seasons: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(40),
        startDate: stayDateSchema,
        endDate: stayDateSchema,
        price,
      }),
    )
    .max(50)
    .default([]),
  passage: passageRateSchema.nullable().default(null),
});
export type RateCardInput = z.input<typeof rateCardInputSchema>;
export const rateCardSchema = rateCardInputSchema.extend({ roomTypeId: z.string() });
export type RateCard = z.infer<typeof rateCardSchema>;

export const negotiatedRateInputSchema = z
  .object({
    guestId: id.nullable().default(null),
    company: optText(80),
    roomTypeId: id,
    price,
    passagePrice: price.nullable().default(null),
    note: optText(200),
  })
  .refine((v) => Boolean(v.guestId) !== Boolean(v.company), { message: 'guest_or_company' });
export type NegotiatedRateInput = z.input<typeof negotiatedRateInputSchema>;

export const negotiatedRateSchema = z.object({
  id: z.string(),
  guestId: z.string().nullable(),
  guestName: z.string().nullable(),
  company: z.string().nullable(),
  roomTypeId: z.string(),
  currency: CURRENCY,
  price: z.number(),
  passagePrice: z.number().nullable(),
  note: z.string().nullable(),
});
export type NegotiatedRate = z.infer<typeof negotiatedRateSchema>;

export const ratesSchema = z.object({
  cards: z.array(rateCardSchema),
  negotiated: z.array(negotiatedRateSchema),
});
export type Rates = z.infer<typeof ratesSchema>;

// ——— Nuits, devis et acomptes (règles 4, 5, 9) ———

export const NIGHT_SOURCES = [
  'base',
  'weekday',
  'season',
  'negotiated',
  'manual',
  'passage',
] as const;
export const nightSchema = z.object({
  date: z.string(),
  currency: CURRENCY,
  price: z.number(),
  source: z.enum(NIGHT_SOURCES),
  reason: z.string().nullable(),
});
export type Night = z.infer<typeof nightSchema>;

export const quoteInputSchema = z.object({
  roomTypeId: id,
  roomId: id.nullable().default(null),
  guestId: id.nullable().default(null),
  arrival: stayDateSchema,
  departure: stayDateSchema,
  /** Réservation modifiée : ses nuits gardées gardent leur prix */
  bookingId: id.nullable().default(null),
  kind: z.enum(BOOKING_KINDS).default('night'),
  startTime: clockSchema.nullable().default(null),
  endTime: clockSchema.nullable().default(null),
});
export type QuoteInput = z.input<typeof quoteInputSchema>;

export const quoteSchema = z.object({
  currency: CURRENCY,
  nights: z.array(nightSchema),
  total: z.number(),
});
export type Quote = z.infer<typeof quoteSchema>;

export const nightPriceInputSchema = z.object({
  price,
  reason: z.string().trim().min(3).max(200),
});

export const DEPOSIT_METHODS = ['cash', 'mobile_money', 'card'] as const;
export type DepositMethod = (typeof DEPOSIT_METHODS)[number];

export const depositInputSchema = z.object({
  method: z.enum(DEPOSIT_METHODS),
  operator: z.enum(['mpesa', 'airtel', 'orange']).nullable().default(null),
  currency: CURRENCY,
  amount: z.number().int().min(1).max(1_000_000_000_000),
  reference: optText(60),
});
export type DepositInput = z.input<typeof depositInputSchema>;

export const depositSchema = z.object({
  id: z.string(),
  number: z.string(),
  kind: z.enum(['deposit', 'refund', 'forfeit']),
  method: z.enum(DEPOSIT_METHODS).nullable(),
  currency: CURRENCY,
  amount: z.number(),
  rateScaled: z.number(),
  creditAmount: z.number(),
  reason: z.string().nullable(),
  userName: z.string().nullable(),
  createdAt: z.string(),
});
export type Deposit = z.infer<typeof depositSchema>;

export const bookingDetailSchema = z.object({
  booking: bookingSchema,
  nights: z.array(nightSchema),
  deposits: z.array(depositSchema),
  /** Acomptes restants par devise versée (ce qui serait remboursé) */
  depositBalance: perCurrency,
});
export type BookingDetail = z.infer<typeof bookingDetailSchema>;

// ——— Horaires de l'hôtel (règle 4 du passage) ———

export const staySettingsSchema = z.object({
  checkIn: clockSchema,
  checkOut: clockSchema,
});
export type StaySettings = z.infer<typeof staySettingsSchema>;
