/**
 * Entrées du menu latéral (F1.1, F16.6), chacune liée au droit qui l'affiche.
 * L'interface ne fait que masquer : chaque route serveur vérifie le droit.
 */
import type { PermissionKey } from '@restokasa/shared';
import {
  BarChart3,
  Boxes,
  CalendarDays,
  DoorOpen,
  IdCard,
  ChartSpline,
  ChefHat,
  ConciergeBell,
  House,
  LayoutGrid,
  ListChecks,
  Settings,
  ShoppingBasket,
  UserCog,
  Users,
  Vault,
  Wine,
  type IconType,
} from './icons';
import type { AppModule } from '../store';

/** Catégories du menu latéral, chacune avec un petit sous-titre */
export const NAV_GROUPS = ['service', 'cash', 'manage', 'admin'] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

export interface NavItem {
  id: string;
  group: NavGroup;
  icon: IconType;
  /** Droit requis ; absent = tout utilisateur connecté */
  permission?: PermissionKey;
  /** Chemin relatif au profil (/pos, /waiter, /admin) ; absent = bientôt disponible */
  to?: string;
  /** Modules où l'entrée apparaît ; absent = tous */
  modules?: readonly AppModule[];
  /** Entrée principale, gardée dans la barre du bas sur téléphone */
  primary?: boolean;
}

/** Restaurant et bar partagent la vente, le catalogue, le stock et les rapports de ventes */
const SALES: readonly AppModule[] = ['table', 'bar'];
const STAY: readonly AppModule[] = ['stay'];

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'home', group: 'service', icon: House, to: '', primary: true },
  {
    id: 'floor',
    group: 'service',
    icon: LayoutGrid,
    permission: 'pos.sell',
    to: 'floor',
    modules: ['table'],
    primary: true,
  },
  // E11 — réservations de tables (module Table seulement)
  {
    id: 'reservations',
    group: 'service',
    icon: CalendarDays,
    permission: 'reservation.manage',
    to: 'reservations',
    modules: ['table'],
  },
  {
    id: 'bar',
    group: 'service',
    icon: Wine,
    permission: 'pos.sell',
    to: 'bar',
    modules: ['bar'],
    primary: true,
  },
  {
    id: 'dashboard',
    group: 'cash',
    icon: BarChart3,
    permission: 'report.view',
    to: 'dashboard',
    modules: SALES,
    primary: true,
  },
  {
    id: 'catalog',
    group: 'manage',
    icon: ListChecks,
    permission: 'catalog.manage',
    to: 'catalog',
    modules: SALES,
    primary: true,
  },
  {
    id: 'availability',
    group: 'service',
    icon: ConciergeBell,
    permission: 'product.availability',
    to: 'catalog?tab=availability',
    modules: SALES,
  },
  {
    id: 'kitchen',
    group: 'service',
    icon: ChefHat,
    permission: 'kitchen.view',
    to: 'kitchen',
    modules: ['table'],
  },
  // E10 — rapports ; sans report.view, un serveur n'y voit que ses ventes et sa commission
  // Rapports de ventes : Table et Bar ; les rapports de l'hôtel arrivent en E20
  { id: 'reports', group: 'cash', icon: ChartSpline, to: 'reports', modules: SALES },
  { id: 'cashClose', group: 'cash', icon: Vault, permission: 'payment.take', to: 'cash' },
  {
    id: 'customers',
    group: 'manage',
    icon: Users,
    permission: 'customer.manage',
    to: 'customers',
    modules: SALES,
  },
  {
    id: 'stock',
    group: 'manage',
    icon: Boxes,
    permission: 'stock.manage',
    to: 'stock',
    modules: SALES,
  },
  {
    id: 'purchases',
    group: 'manage',
    icon: ShoppingBasket,
    permission: 'stock.manage',
    to: 'purchases',
    modules: SALES,
  },
  // E18 — hôtel : planning (écran de départ), chambres et ménage, clients
  {
    id: 'planning',
    group: 'service',
    icon: CalendarDays,
    permission: 'stay.book',
    to: 'planning',
    modules: STAY,
    primary: true,
  },
  {
    id: 'rooms',
    group: 'service',
    icon: DoorOpen,
    permission: 'room.status',
    to: 'rooms',
    modules: STAY,
    primary: true,
  },
  {
    id: 'guests',
    group: 'manage',
    icon: IdCard,
    permission: 'stay.book',
    to: 'guests',
    modules: STAY,
  },
  { id: 'users', group: 'admin', icon: UserCog, permission: 'users.manage', to: 'staff' },
  { id: 'settings', group: 'admin', icon: Settings, permission: 'settings.manage', to: 'settings' },
];

/** Entrées visibles pour un utilisateur et un module. */
export function visibleNav(can: (key: PermissionKey) => boolean, module: AppModule): NavItem[] {
  return NAV_ITEMS.filter(
    (item) =>
      (!item.permission || can(item.permission)) &&
      (!item.modules || item.modules.includes(module)),
  ).filter(
    // « Disponibilités » fait doublon avec le catalogue pour qui peut le gérer
    (item) => !(item.id === 'availability' && can('catalog.manage')),
  );
}

/** Entrées regroupées par catégorie, dans l'ordre du menu ; catégories vides omises. */
export function groupedNav(items: NavItem[]): Array<{ group: NavGroup; items: NavItem[] }> {
  return NAV_GROUPS.map((group) => ({
    group,
    items: items.filter((i) => i.group === group),
  })).filter((g) => g.items.length > 0);
}

/**
 * Écrans de chaque module (adresse /pos/<écran>) : un écran d'un autre module
 * renvoie à l'écran de départ du module courant. L'accueil, la caisse et les
 * réglages sont communs ; l'addition appartient à Table et Bar.
 */
export function sectionInModule(section: string, module: AppModule): boolean {
  if (section === 'ticket') return SALES.includes(module);
  const item = NAV_ITEMS.find((i) => i.to !== undefined && i.to.split('?')[0] === section);
  return !item?.modules || item.modules.includes(module);
}

/**
 * Connexion — rôles mis en avant pour chaque module. Le gérant apparaît
 * partout ; un choix par personne viendra avec la gestion des utilisateurs (E12).
 */
const ROLE_MODULES: Record<string, readonly AppModule[]> = {
  owner: ['table', 'bar', 'stay'],
  cashier: SALES,
  waiter: SALES,
  storekeeper: SALES,
  kiosk: SALES,
  kitchen: ['table'],
  receptionist: STAY,
  housekeeping: STAY,
};

export function roleInModule(role: string, module: AppModule): boolean {
  return ROLE_MODULES[role]?.includes(module) ?? true;
}
