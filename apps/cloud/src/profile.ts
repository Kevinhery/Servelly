/** F17.14 — fiche de la boutique saisie en ligne (site, portail) */
import type { EstablishmentProfile } from '@restokasa/shared';
import { establishment } from './schema';

/** F17.14 — colonnes de la fiche boutique (null quand non renseignées) */
export function profileValues(p: EstablishmentProfile | undefined) {
  return {
    city: p?.city ?? null,
    phone: p?.phone ?? null,
    address: p?.address ?? null,
    taxId: p?.taxId ?? null,
    rccm: p?.rccm ?? null,
  };
}

export const establishmentPublic = {
  id: establishment.id,
  name: establishment.name,
  city: establishment.city,
  phone: establishment.phone,
  address: establishment.address,
  taxId: establishment.taxId,
  rccm: establishment.rccm,
};

export function publicOf(e: typeof establishment.$inferSelect) {
  return {
    id: e.id,
    name: e.name,
    city: e.city,
    phone: e.phone,
    address: e.address,
    taxId: e.taxId,
    rccm: e.rccm,
  };
}
