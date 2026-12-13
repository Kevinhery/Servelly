/**
 * Lot D — familles et sous-familles proposées à l'installation (demande de
 * Nygma, 2026-12-12). Le client les renomme, les supprime ou en ajoute dans
 * le catalogue ; « Ajouter les familles proposées » n'ajoute que celles qui
 * manquent (comparées par nom, sans tenir compte des majuscules ni des accents).
 *
 * Les noms sont enregistrés en français : ce sont des données du client, pas
 * des textes de l'interface.
 */
/** Icônes : clés de FAMILY_ICONS (packages/shared), vérifiées par le test */
export interface StarterFamily {
  name: string;
  color: string;
  icon: string;
  children: ReadonlyArray<{ name: string; icon: string }>;
}

export const STARTER_FAMILIES: readonly StarterFamily[] = [
  {
    name: 'Boissons',
    color: '#0e7490',
    icon: 'drink',
    children: [
      { name: 'Bières', icon: 'beer' },
      { name: 'Boissons sucrées', icon: 'drink' },
      { name: 'Jus', icon: 'drink' },
      { name: 'Eaux', icon: 'drink' },
      { name: 'Vins', icon: 'wine' },
      { name: 'Liqueurs et whiskies', icon: 'cocktail' },
      { name: 'Cocktails', icon: 'cocktail' },
      { name: 'Boissons chaudes', icon: 'coffee' },
    ],
  },
  {
    name: 'Cuisine',
    color: '#c2410c',
    icon: 'main',
    children: [
      { name: 'Entrées', icon: 'starter' },
      { name: 'Plats', icon: 'main' },
      { name: 'Grillades', icon: 'grill' },
      { name: 'Poulet', icon: 'chicken' },
      { name: 'Poissons', icon: 'fish' },
      { name: 'Soupes', icon: 'soup' },
      { name: 'Accompagnements', icon: 'snack' },
      { name: 'Petit-déjeuner', icon: 'coffee' },
    ],
  },
  {
    name: 'À grignoter',
    color: '#a16207',
    icon: 'snack',
    children: [
      { name: 'Brochettes', icon: 'grill' },
      { name: 'Snacks', icon: 'snack' },
    ],
  },
  {
    name: 'Desserts',
    color: '#be185d',
    icon: 'dessert',
    children: [
      { name: 'Gâteaux', icon: 'dessert' },
      { name: 'Glaces', icon: 'icecream' },
      { name: 'Fruits', icon: 'dessert' },
    ],
  },
];

/** Clé de comparaison d'un nom : « Bières » = « bieres » = « BIÈRES » */
export function familyNameKey(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
}
