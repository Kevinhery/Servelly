/** Icônes des catégories (F16.6) : dessins SVG embarqués (Font Awesome Free). */
import type { FamilyIcon } from '@restokasa/shared';
import {
  Beef,
  Beer,
  BookOpen,
  CakeSlice,
  Coffee,
  CupSoda,
  Drumstick,
  Fish,
  IceCreamCone,
  Martini,
  Pizza,
  Salad,
  Sandwich,
  Soup,
  Utensils,
  UtensilsCrossed,
  Wine,
  type IconType,
} from '../components/icons';

export const FAMILY_ICON_COMPONENTS: Record<FamilyIcon, IconType> = {
  drink: CupSoda,
  beer: Beer,
  wine: Wine,
  cocktail: Martini,
  coffee: Coffee,
  starter: Salad,
  main: UtensilsCrossed,
  grill: Beef,
  chicken: Drumstick,
  fish: Fish,
  pizza: Pizza,
  soup: Soup,
  snack: Sandwich,
  dessert: CakeSlice,
  icecream: IceCreamCone,
  menu: BookOpen,
};

/** Icône d'une catégorie ; couverts par défaut quand le gérant n'en a pas choisi. */
export function FamilyIconView({
  icon,
  size = 28,
}: {
  icon: FamilyIcon | null | undefined;
  size?: number;
}) {
  const Icon = icon ? FAMILY_ICON_COMPONENTS[icon] : Utensils;
  return <Icon size={size} aria-hidden="true" />;
}
