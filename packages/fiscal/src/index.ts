/**
 * E13 — conformité fiscale (F15.1 → F15.3).
 *
 * Code pur, sans accès réseau ni base : TVA par taux, document à normaliser,
 * interface d'un dispositif électronique fiscal (DEF) et simulateur.
 * Aucune hypothèse sur le protocole réel du DEF (voir docs/FISCAL-DEF.md).
 */
export * from './vat';
export * from './device';
