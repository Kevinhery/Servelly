/**
 * Entrées du menu latéral (F1.1, F16.6), chacune liée au droit qui l'affiche.
 * L'interface ne fait que masquer : chaque route serveur vérifie le droit.
 */
import type { PermissionKey } from '@restokasa/shared';
import {
  BarChart3,
  Boxes,
  ChefHat,
  ConciergeBell,
  House,
  LayoutGrid,
  ListChecks,
  Settings,
  UserCog,
  Users,
  Vault,
  Wine,
  type LucideIcon,
} from 'lucide-react';
import type { AppModule } from '../store';

export interface NavItem {
  id: string;
  icon: LucideIcon;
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
  { id: 'home', icon: House, to: '', primary: true },
  {
    id: 'floor',
    icon: LayoutGrid,
    permission: 'pos.sell',
    to: 'floor',
    module: 'table',
    primary: true,
  },
  { id: 'bar', icon: Wine, permission: 'pos.sell', to: 'bar', module: 'bar', primary: true },
  { id: 'dashboard', icon: BarChart3, permission: 'report.view', to: 'dashboard', primary: true },
  { id: 'catalog', icon: ListChecks, permission: 'catalog.manage', to: 'catalog', primary: true },
  {
    id: 'availability',
    icon: ConciergeBell,
    permission: 'product.availability',
    to: 'catalog?tab=availability',
  },
  { id: 'kitchen', icon: ChefHat, permission: 'kitchen.view' },
  { id: 'cashClose', icon: Vault, permission: 'cash.close' },
  { id: 'customers', icon: Users, permission: 'customer.manage' },
  { id: 'stock', icon: Boxes, permission: 'stock.manage' },
  { id: 'users', icon: UserCog, permission: 'users.manage' },
  { id: 'settings', icon: Settings, permission: 'settings.manage' },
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
