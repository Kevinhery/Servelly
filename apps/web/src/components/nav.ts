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
  /** Module où l'entrée apparaît ; absent = tous */
  module?: AppModule;
  /** Entrée principale, gardée dans la barre du bas sur téléphone */
  primary?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'home', group: 'service', icon: House, to: '', primary: true },
  {
    id: 'floor',
    group: 'service',
    icon: LayoutGrid,
    permission: 'pos.sell',
    to: 'floor',
    module: 'table',
    primary: true,
  },
  {
    id: 'bar',
    group: 'service',
    icon: Wine,
    permission: 'pos.sell',
    to: 'bar',
    module: 'bar',
    primary: true,
  },
  {
    id: 'dashboard',
    group: 'cash',
    icon: BarChart3,
    permission: 'report.view',
    to: 'dashboard',
    primary: true,
  },
  {
    id: 'catalog',
    group: 'manage',
    icon: ListChecks,
    permission: 'catalog.manage',
    to: 'catalog',
    primary: true,
  },
  {
    id: 'availability',
    group: 'service',
    icon: ConciergeBell,
    permission: 'product.availability',
    to: 'catalog?tab=availability',
  },
  { id: 'kitchen', group: 'service', icon: ChefHat, permission: 'kitchen.view', to: 'kitchen' },
  // E10 — rapports ; sans report.view, un serveur n'y voit que ses ventes et sa commission
  { id: 'reports', group: 'cash', icon: ChartSpline, to: 'reports' },
  { id: 'cashClose', group: 'cash', icon: Vault, permission: 'payment.take', to: 'cash' },
  { id: 'customers', group: 'manage', icon: Users, permission: 'customer.manage', to: 'customers' },
  { id: 'stock', group: 'manage', icon: Boxes, permission: 'stock.manage', to: 'stock' },
  {
    id: 'purchases',
    group: 'manage',
    icon: ShoppingBasket,
    permission: 'stock.manage',
    to: 'purchases',
  },
  // E18 — hôtel : planning (écran de départ), chambres et ménage, clients
  {
    id: 'planning',
    group: 'service',
    icon: CalendarDays,
    permission: 'stay.book',
    to: 'planning',
    module: 'stay',
    primary: true,
  },
  { id: 'rooms', group: 'service', icon: DoorOpen, permission: 'room.status', to: 'rooms', module: 'stay', primary: true },
  { id: 'guests', group: 'manage', icon: IdCard, permission: 'stay.book', to: 'guests', module: 'stay' },
  { id: 'users', group: 'admin', icon: UserCog, permission: 'users.manage' },
  { id: 'settings', group: 'admin', icon: Settings, permission: 'settings.manage', to: 'settings' },
];

/** Entrées visibles pour un utilisateur et un module. */
export function visibleNav(can: (key: PermissionKey) => boolean, module: AppModule): NavItem[] {
  return NAV_ITEMS.filter(
    (item) =>
      (!item.permission || can(item.permission)) && (!item.module || item.module === module),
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
