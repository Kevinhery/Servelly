/**
 * Lot A — galerie d'images par défaut (demande de Nygma, 2026-12-12) :
 * dessins maison en SVG embarqués dans l'application (quelques Ko, aucun
 * réseau, aucune marque). Un produit peut prendre une image de la galerie à
 * la place d'une photo : le champ `photo` vaut alors « gallery:<clé> ».
 */
export const GALLERY_IMAGES = [
  'biere',
  'biere-verre',
  'soda',
  'jus',
  'eau',
  'vin',
  'whisky',
  'cocktail',
  'cafe',
  'the',
  'lait',
  'poulet',
  'poisson',
  'brochette',
  'viande',
  'frites',
  'riz',
  'plantain',
  'chikwangue',
  'legumes',
  'soupe',
  'salade',
  'pizza',
  'burger',
  'sandwich',
  'oeuf',
  'pain',
  'gateau',
  'glace',
  'fruits',
  'crepe',
] as const;
export type GalleryImage = (typeof GALLERY_IMAGES)[number];

export const GALLERY_PREFIX = 'gallery:';

export const galleryPhotoPattern = new RegExp(`^${GALLERY_PREFIX}(${GALLERY_IMAGES.join('|')})$`);

/** Clé de galerie d'une valeur `photo`, ou null pour une vraie photo */
export function galleryKeyOf(photo: string | null | undefined): GalleryImage | null {
  if (!photo?.startsWith(GALLERY_PREFIX)) return null;
  const key = photo.slice(GALLERY_PREFIX.length);
  return (GALLERY_IMAGES as readonly string[]).includes(key) ? (key as GalleryImage) : null;
}

/**
 * Mots qui font proposer une image, dans l'ordre de priorité (le premier qui
 * correspond l'emporte : « jus de mangue » donne le jus, pas les fruits).
 * Noms comparés sans majuscules ni accents ; le pluriel est accepté.
 */
const KEYWORDS: ReadonlyArray<readonly [GalleryImage, readonly string[]]> = [
  ['fruits', ['salade de fruits', 'fruit salad']],
  ['poisson', ['fruits de mer', 'seafood']],
  ['lait', ['milkshake', 'milk shake']],
  ['jus', ['jus', 'juice', 'smoothie', 'cocktail de fruits', 'orange pressee', 'citronnade']],
  [
    'cocktail',
    ['cocktail', 'mojito', 'margarita', 'pina colada', 'daiquiri', 'spritz', 'punch', 'caipirinha'],
  ],
  ['biere-verre', ['pression', 'chope', 'demi', 'draft']],
  [
    'biere',
    [
      'biere',
      'beer',
      'primus',
      'simba',
      'skol',
      'tembo',
      'castel',
      'heineken',
      'nkoyi',
      'mutzig',
      'doppel',
      'guinness',
      'turbo king',
      'legend',
    ],
  ],
  [
    'soda',
    [
      'soda',
      'coca',
      'fanta',
      'sprite',
      'pepsi',
      'limonade',
      'vitalo',
      'djino',
      'energy',
      'boisson gazeuse',
      'tonic',
      'malt',
    ],
  ],
  ['eau', ['eau', 'water']],
  ['vin', ['vin', 'wine', 'merlot', 'cabernet', 'champagne', 'mousseux', 'sangria', 'prosecco']],
  [
    'whisky',
    [
      'whisky',
      'whiskey',
      'cognac',
      'rhum',
      'rum',
      'vodka',
      'gin',
      'liqueur',
      'hennessy',
      'amarula',
      'pastis',
      'brandy',
      'tequila',
      'shot',
    ],
  ],
  [
    'cafe',
    ['cafe', 'coffee', 'expresso', 'espresso', 'cappuccino', 'latte', 'nescafe', 'macchiato'],
  ],
  ['lait', ['lait', 'milk', 'yaourt', 'yogourt', 'yoghurt', 'chocolat chaud']],
  ['burger', ['burger', 'hamburger', 'cheeseburger']],
  ['pizza', ['pizza']],
  ['sandwich', ['sandwich', 'panini', 'hot dog', 'hotdog', 'wrap', 'tacos', 'croque', 'shawarma']],
  ['brochette', ['brochette', 'kebab', 'mishkaki', 'nyama choma', 'satay']],
  [
    'poulet',
    [
      'poulet',
      'chicken',
      'aile',
      'ailes',
      'cuisse',
      'pilon',
      'nuggets',
      'coq',
      'poussin',
      'pintade',
      'canard',
    ],
  ],
  [
    'poisson',
    [
      'poisson',
      'fish',
      'tilapia',
      'capitaine',
      'thomson',
      'mbisi',
      'sardine',
      'maquereau',
      'ndakala',
      'crevette',
      'gambas',
      'calamar',
      'liboke',
      'makayabu',
      'thon',
      'saumon',
    ],
  ],
  [
    'viande',
    [
      'viande',
      'boeuf',
      'beef',
      'steak',
      'chevre',
      'goat',
      'porc',
      'pork',
      'mouton',
      'ntaba',
      'cote',
      'entrecote',
      'saucisse',
      'grillade',
      'cotelette',
      'filet',
      'lapin',
      'agneau',
    ],
  ],
  ['frites', ['frite', 'fries', 'chips', 'pomme de terre', 'potatoes']],
  ['riz', ['riz', 'rice', 'pilaf', 'biryani', 'risotto', 'jollof']],
  ['plantain', ['banane', 'plantain', 'alloco', 'makemba']],
  ['chikwangue', ['chikwangue', 'kwanga', 'fufu', 'foufou', 'ugali', 'bukari', 'semoule', 'pate']],
  [
    'legumes',
    [
      'pondu',
      'legume',
      'feuille',
      'epinard',
      'sombe',
      'matembele',
      'ngai ngai',
      'haricot',
      'madesu',
      'vegetable',
      'vegetarien',
      'lenga lenga',
    ],
  ],
  ['soupe', ['soupe', 'soup', 'bouillon', 'potage', 'pepe']],
  ['salade', ['salade', 'salad', 'crudite']],
  ['oeuf', ['oeuf', 'omelette', 'egg', 'petit dejeuner', 'petit-dejeuner', 'breakfast']],
  ['crepe', ['crepe', 'pancake', 'gaufre', 'waffle']],
  [
    'gateau',
    ['gateau', 'cake', 'tarte', 'patisserie', 'muffin', 'brownie', 'cheesecake', 'anniversaire'],
  ],
  ['glace', ['glace', 'ice cream', 'sorbet', 'gelato', 'sundae']],
  [
    'pain',
    ['pain', 'bread', 'baguette', 'croissant', 'viennoiserie', 'beignet', 'mikate', 'toast'],
  ],
  ['fruits', ['fruit', 'pasteque', 'papaye', 'mangue', 'ananas', 'avocat', 'orange']],
  ['the', ['the', 'tea', 'tisane', 'infusion', 'citronnelle']],
];

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const MATCHERS = KEYWORDS.map(
  ([key, words]) =>
    [
      key,
      words.map((w) => new RegExp(`(^| )${normalize(w).replace(/ /g, ' ')}(s|x)?( |$)`)),
    ] as const,
);

/** Image proposée pour un nom de produit (« Primus 72 cl » → bière), ou null */
export function suggestGalleryImage(name: string): GalleryImage | null {
  const n = normalize(name);
  if (!n) return null;
  for (const [key, res] of MATCHERS) if (res.some((re) => re.test(n))) return key;
  return null;
}
