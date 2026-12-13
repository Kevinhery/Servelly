/**
 * Logo de chaque boutique, pour la photo de profil de la messagerie (demande
 * de Nygma, 2026-12-12). Pas de nouvel envoi : la caisse transmet déjà la
 * ligne `establishment` (avec son logo, lot B) dans les changements de chaque
 * clôture. On prend la version la plus récente reçue.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { CloudDb } from './db';
import { establishment, uploadedChange } from './schema';

const LOGO = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

/** Dernier logo reçu de chaque établissement (absent : pas de logo) */
async function logosOfEstablishments(db: CloudDb, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([uploadedChange.establishmentId], {
      establishmentId: uploadedChange.establishmentId,
      logo: sql<string | null>`(${uploadedChange.rowJson})::json->>'logo'`,
    })
    .from(uploadedChange)
    .where(
      and(
        inArray(uploadedChange.establishmentId, ids),
        eq(uploadedChange.tableName, 'establishment'),
      ),
    )
    .orderBy(
      uploadedChange.establishmentId,
      sql`${uploadedChange.hlc} desc`,
      sql`${uploadedChange.seq} desc`,
    );
  return new Map(
    rows
      .filter((r) => r.logo && LOGO.test(r.logo))
      .map((r) => [r.establishmentId, r.logo as string]),
  );
}

/** Logo d'un client : celui de sa première boutique qui en a un */
export async function accountLogos(
  db: CloudDb,
  accountIds: string[],
): Promise<Map<string, string>> {
  if (accountIds.length === 0) return new Map();
  const ests = await db
    .select({ id: establishment.id, accountId: establishment.accountId })
    .from(establishment)
    .where(inArray(establishment.accountId, accountIds))
    .orderBy(asc(establishment.createdAt));
  const logos = await logosOfEstablishments(
    db,
    ests.map((e) => e.id),
  );
  const out = new Map<string, string>();
  for (const e of ests) {
    const logo = logos.get(e.id);
    if (logo && !out.has(e.accountId)) out.set(e.accountId, logo);
  }
  return out;
}

/** Image d'un logo (data URL) en octets, pour la servir comme fichier */
/** Nom de la première boutique de chaque compte : distingue deux clients au même nom */
export async function shopNames(db: CloudDb, accountIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!accountIds.length) return out;
  const rows = await db
    .select({ accountId: establishment.accountId, name: establishment.name })
    .from(establishment)
    .where(inArray(establishment.accountId, accountIds))
    .orderBy(asc(establishment.createdAt), asc(establishment.id));
  for (const r of rows) if (!out.has(r.accountId)) out.set(r.accountId, r.name);
  return out;
}

export function logoBytes(dataUrl: string): { mime: string; bytes: Buffer } {
  const [head, data] = dataUrl.split(',', 2) as [string, string];
  return { mime: head.slice(5, head.indexOf(';')), bytes: Buffer.from(data, 'base64') };
}
