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

/** Mots du nom qui trahissent la catégorie (fr/en), essayés dans l'ordre. */
const NAME_HINTS: Array<[RegExp, FamilyIcon]> = [
  [/bi[eè]re|beer/, 'beer'],
  [/\bvins?\b|wine/, 'wine'],
  [/cocktail|spiritueu|liqueur|whisky|spirit/, 'cocktail'],
  [/caf[eé]|\bth[eé]\b|coffee|\btea\b/, 'coffee'],
  [/boisson|drink|\bjus\b|soda|sucr[eé]|\beaux?\b|juice|water/, 'drink'],
  [/dessert|g[aâ]teau|cake/, 'dessert'],
  [/glace|ice ?cream/, 'icecream'],
  [/grill|brochette|viande|meat/, 'grill'],
  [/poulet|chicken/, 'chicken'],
  [/poisson|fish/, 'fish'],
  [/pizza/, 'pizza'],
  [/soupe|soup/, 'soup'],
  [/entr[eé]e|salade|starter|salad/, 'starter'],
  [/snack|sandwich|burger/, 'snack'],
  [/formule|menu/, 'menu'],
];

/** Icône devinée d'après le nom quand le gérant n'en a pas choisi. */
export function guessFamilyIcon(name: string): FamilyIcon | null {
  const n = name.toLowerCase();
  return NAME_HINTS.find(([re]) => re.test(n))?.[1] ?? null;
}

/**
 * Icône d'une catégorie. Sans icône choisie, on la devine d'après le nom
 * (« Boissons » → verres) ; couverts par défaut sinon.
 */
export function FamilyIconView({
  icon,
  name,
  size = 28,
}: {
  icon: FamilyIcon | null | undefined;
  name?: string;
  size?: number;
}) {
  const chosen = icon ?? (name ? guessFamilyIcon(name) : null);
  const Icon = chosen ? FAMILY_ICON_COMPONENTS[chosen] : Utensils;
  return <Icon size={size} aria-hidden="true" />;
}
