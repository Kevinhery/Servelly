/**
 * Écran cuisine / bar (E6 : F1.3, F4.1, F4.3, F4.4).
 *
 * Les articles envoyés arrivent sur le poste de préparation de leur produit
 * (routage fait à la saisie, F4.1). Une carte = une addition × un poste ;
 * son minuteur part du plus ancien envoi et passe à l'orange puis au rouge
 * selon les seuils du poste (F4.3). « Prêt » prévient le serveur (F4.4).
 */
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import {
  listCatalog,
  loadTicketContents,
  orderLine,
  tableNameOf,
  ticketsWithSentLines,
  userNameOf,
  findTicket,
  type Db,
  type TicketContent,
} from '@restokasa/db';
import {
  kitchenReadySchema,
  stationSlug,
  type KitchenCard,
  type KitchenResponse,
  type KitchenStation,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { notFound, type Writer } from './crud';
import { AppError } from './errors';
import type { RealtimeHub } from './realtime';

export interface KitchenOptions {
  db: Db;
  auth: AuthApi;
  write: Writer;
  realtime: RealtimeHub;
  now?: () => Date;
}

type Line = TicketContent['lines'][number];

/** Lignes encore à préparer d'une addition, quantité nette des annulations */
function pendingLines(content: TicketContent): Array<{ line: Line; quantity: number }> {
  const reversed = new Map<string, number>();
  for (const l of content.lines) {
    if (l.reversesLineId) reversed.set(l.reversesLineId, (reversed.get(l.reversesLineId) ?? 0) + l.quantity);
  }
  return content.lines
    .filter((l) => !l.reversesLineId && !l.comboId && l.kitchenStatus === 'sent')
    .map((l) => ({ line: l, quantity: l.quantity + (reversed.get(l.id) ?? 0) }))
    .filter((x) => x.quantity > 0);
}

export function registerKitchen(app: FastifyInstance, options: KitchenOptions): void {
  const { db, auth, write, realtime } = options;
  const now = options.now ?? (() => new Date());

  // Écran cuisine appairé : son jeton suffit ; sinon un utilisateur avec le droit
  const requireKitchen: preHandlerHookHandler = async (request) => {
    if (request.device?.type === 'kds') return;
    auth.ensurePermission(request, 'kitchen.view');
  };

  const stations = (): KitchenStation[] =>
    listCatalog(db).prepStations.map((s) => ({
      id: s.id,
      name: s.name,
      slug: stationSlug(s.name),
      warnMinutes: s.warnMinutes,
      lateMinutes: s.lateMinutes,
    }));

  /** `tout` (ou absent) = tous les postes ; sinon adresse courte ou identifiant */
  const pickStation = (all: KitchenStation[], key: string | undefined) => {
    if (!key || key === 'tout' || key === 'all') return null;
    const s = all.find((x) => x.slug === key || x.id === key);
    if (!s) throw notFound();
    return s;
  };

  const cards = (station: KitchenStation | null): KitchenCard[] => {
    const tickets = ticketsWithSentLines(db);
    const contents = loadTicketContents(
      db,
      tickets.map((t) => t.id),
    );
    const result: KitchenCard[] = [];
    for (const t of tickets) {
      const content = contents.get(t.id) as TicketContent;
      const byStation = new Map<string | null, Array<{ line: Line; quantity: number }>>();
      for (const x of pendingLines(content)) {
        if (station && x.line.prepStationId !== station.id) continue;
        const key = x.line.prepStationId;
        byStation.set(key, [...(byStation.get(key) ?? []), x]);
      }
      for (const [prepStationId, items] of byStation) {
        result.push({
          ticketId: t.id,
          number: t.number,
          type: t.type,
          tableName: t.tableId ? tableNameOf(db, t.tableId) : null,
          tabName: t.tabName,
          waiterId: t.waiterId,
          waiterName: userNameOf(db, t.waiterId),
          prepStationId,
          sentAt: items.map((i) => i.line.sentAt ?? i.line.createdAt).sort()[0] as string,
          lines: items.map(({ line, quantity }) => ({
            lineId: line.id,
            name: line.name,
            quantity,
            comment: line.comment,
            modifiers: content.modifiers.filter((m) => m.lineId === line.id).map((m) => m.name),
            course: line.course,
          })),
        });
      }
    }
    // Les plus anciennes d'abord (F4.3)
    return result.sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  };

  app.get(
    '/api/kitchen',
    { preHandler: requireKitchen },
    async (request: FastifyRequest): Promise<KitchenResponse> => {
      const all = stations();
      const station = pickStation(all, (request.query as { station?: string }).station);
      return { stations: all, station, cards: cards(station), serverTime: now().toISOString() };
    },
  );

  // F4.4 — « Prêt » : toute la carte d'un poste ; le serveur est prévenu
  app.post('/api/kitchen/ready', { preHandler: requireKitchen }, async (request) => {
    const input = kitchenReadySchema.parse(request.body);
    const t = findTicket(db, input.ticketId);
    if (!t) throw notFound();
    const readyAt = now().toISOString();
    const count = write(request, (tx) => {
      const content = loadTicketContents(tx.db, [t.id]).get(t.id) as TicketContent;
      const lines = content.lines.filter(
        (l) =>
          !l.reversesLineId &&
          l.kitchenStatus === 'sent' &&
          l.prepStationId === input.prepStationId,
      );
      if (lines.length === 0) throw new AppError(409, 'NOTHING_TO_PREPARE', 'errors.nothingToPrepare');
      for (const l of lines) tx.update(orderLine, l.id, { kitchenStatus: 'ready', readyAt });
      tx.audit({
        action: 'kitchen.ready',
        entity: 'ticket',
        entityId: t.id,
        after: {
          number: t.number,
          prepStationId: input.prepStationId,
          lines: lines.length,
          device: request.device?.name ?? null,
        },
      });
      return lines.length;
    });
    const station = stations().find((s) => s.id === input.prepStationId);
    realtime.broadcast({ type: 'kitchen.changed' });
    realtime.broadcast({ type: 'ticket.changed', ticketId: t.id });
    realtime.broadcast({
      type: 'kitchen.ready',
      ticketId: t.id,
      waiterId: t.waiterId,
      number: t.number,
      tableName: t.tableId ? tableNameOf(db, t.tableId) : null,
      tabName: t.tabName,
      station: station?.name ?? null,
    });
    return { ready: count };
  });
}
