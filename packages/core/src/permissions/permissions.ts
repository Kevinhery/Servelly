/**
 * Droits des utilisateurs (F12.2, F12.3).
 *
 * Les rôles sont des modèles : chaque rôle donne un ensemble de droits par
 * défaut, que le gérant peut compléter ou retirer utilisateur par utilisateur.
 * Logique pure, sans I/O.
 */

export const PERMISSION_KEYS = [
  /** Vendre : ouvrir des tables, saisir des commandes */
  'pos.sell',
  /** Encaisser une addition */
  'payment.take',
  /** Saisir le taux de change du jour (F3.2) */
  'exchange_rate.set',
  /** Vendre à crédit au-delà du plafond du client (F3.6) */
  'credit.over_limit',
  /** Créer un avoir sur un ticket payé */
  'credit_note.create',
  /** Fiches clients et plafonds de crédit */
  'customer.manage',
  /** Remises et offerts (F2.10) */
  'discount.apply',
  /** Annuler un article déjà envoyé en cuisine (F2.11) */
  'line.void_after_send',
  /** Rouvrir un ticket (F12.2) */
  'ticket.reopen',
  /** Ouvrir le tiroir-caisse sans vente */
  'drawer.open',
  /** Sortie de caisse : dépense payée en espèces (F11.6) */
  'cash.outflow',
  /** Clôturer sa caisse (F11.5) */
  'cash.close',
  /** Clôture générale de la journée */
  'cash.close_all',
  /** F18.6 — ouvrir une journée sans accusé de l'envoi précédent (secours) */
  'day.emergency_open',
  /** Voir les rapports et le tableau de bord gérant */
  'report.view',
  /** Modifier le catalogue et les prix */
  'catalog.manage',
  /** Déclarer un article en rupture ou de nouveau disponible (F7.7) */
  'product.availability',
  /** Stock, réceptions, inventaires */
  'stock.manage',
  /** F8.6 — valider un inventaire (correction du stock) */
  'stock.inventory_validate',
  /** E9 — factures et paiements fournisseurs */
  'supplier.pay',
  /** Utilisateurs et droits */
  'users.manage',
  /** Paramètres de l'établissement */
  'settings.manage',
  /** Vérifier l'intégrité du journal d'audit */
  'audit.verify',
  /** Écran cuisine / bar */
  'kitchen.view',
  /** E18 — chambres, types de chambre et tarifs de l'hôtel */
  'stay.manage',
  /** E18 — réservations et fiches clients de l'hôtel */
  'stay.book',
  /** E18 — changer le prix d'une nuit à la main (motif obligatoire) */
  'stay.price_override',
  /** E18 — changer l'état d'une chambre (ménage) */
  'room.status',
  /** E18 (F19.13) — voir et modifier la pièce d'identité d'un client de l'hôtel */
  'guest.id_view',
  /** E19 (règle 5) — porter un ticket sur la chambre d'un client de l'hôtel */
  'payment.room',
  /** E19 (règle 5) — porter sur la chambre au-delà du plafond du séjour */
  'room_charge.over_limit',
  /** E19 (règle 4) — corriger une ligne de la note de chambre (motif obligatoire) */
  'folio.correct',
  /** E11 (F6.1, F6.2) — réservations de tables */
  'reservation.manage',
  /** E12 (F14.4, F14.5) — sauvegardes, clé USB et restauration */
  'backup.manage',
  /** E12 (F14.1) — clôturer l'exercice de l'année */
  'fiscal_year.close',
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const ROLES = [
  'owner',
  'cashier',
  'waiter',
  'kitchen',
  'storekeeper',
  'kiosk',
  'receptionist',
  'housekeeping',
] as const;
export type Role = (typeof ROLES)[number];

/** Droits par défaut de chaque rôle (modèles modifiables par utilisateur). */
export const ROLE_TEMPLATES: Readonly<Record<Role, readonly PermissionKey[]>> = {
  owner: PERMISSION_KEYS,
  cashier: [
    'pos.sell',
    'payment.take',
    'payment.room',
    'cash.close',
    'kitchen.view',
    'product.availability',
    'reservation.manage',
  ],
  waiter: ['pos.sell', 'reservation.manage'],
  kitchen: ['kitchen.view', 'product.availability'],
  storekeeper: ['stock.manage'],
  kiosk: [],
  // E18 — hôtel : la réception encaisse les séjours ; le ménage ne change que l'état des chambres
  receptionist: ['payment.take', 'cash.close', 'stay.book', 'room.status', 'guest.id_view'],
  housekeeping: ['room.status'],
};

export interface PermissionOverride {
  key: string;
  /** true = droit ajouté, false = droit retiré */
  granted: boolean;
}

export function isPermissionKey(value: string): value is PermissionKey {
  return (PERMISSION_KEYS as readonly string[]).includes(value);
}

/**
 * Droits effectifs = modèle du rôle + ajouts − retraits.
 * Les clés inconnues (ex. droit supprimé d'une version) sont ignorées.
 */
export function effectivePermissions(
  role: Role,
  overrides: readonly PermissionOverride[] = [],
): PermissionKey[] {
  const set = new Set<PermissionKey>(ROLE_TEMPLATES[role]);
  for (const o of overrides) {
    if (!isPermissionKey(o.key)) continue;
    if (o.granted) set.add(o.key);
    else set.delete(o.key);
  }
  // Ordre stable, celui du catalogue
  return PERMISSION_KEYS.filter((k) => set.has(k));
}

/**
 * Personnel, lot 2 — à partir de la liste complète des droits voulus pour une
 * personne, les seuls écarts à garder par rapport au modèle de son rôle.
 */
export function overridesFor(role: Role, wanted: readonly string[]): PermissionOverride[] {
  const template = new Set<string>(ROLE_TEMPLATES[role]);
  const want = new Set(wanted.filter(isPermissionKey));
  return PERMISSION_KEYS.flatMap((key): PermissionOverride[] => {
    if (want.has(key) && !template.has(key)) return [{ key, granted: true }];
    if (!want.has(key) && template.has(key)) return [{ key, granted: false }];
    return [];
  });
}

export function hasPermission(granted: readonly string[], key: PermissionKey): boolean {
  return granted.includes(key);
}
