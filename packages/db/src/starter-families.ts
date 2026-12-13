/**
 * Lot D — ajoute les familles proposées qui manquent, dans la transaction
 * métier de l'appelant (journal et sync compris). Rien n'est renommé ni
 * supprimé : une famille du même nom (sous le même parent) est réutilisée.
 */
import { STARTER_FAMILIES, familyNameKey } from '@restokasa/core';
import { productFamily } from './schema';
import type { BusinessTx } from './transaction';

export function addStarterFamilies(tx: BusinessTx): { added: number } {
  const live = tx.db
    .select({
      id: productFamily.id,
      name: productFamily.name,
      parentId: productFamily.parentId,
      sortOrder: productFamily.sortOrder,
      deletedAt: productFamily.deletedAt,
    })
    .from(productFamily)
    .all()
    .filter((f) => !f.deletedAt);
  const find = (name: string, parentId: string | null) =>
    live.find((f) => f.parentId === parentId && familyNameKey(f.name) === familyNameKey(name));
  const nextOrder = (parentId: string | null) =>
    Math.max(-1, ...live.filter((f) => f.parentId === parentId).map((f) => f.sortOrder)) + 1;

  let added = 0;
  for (const top of STARTER_FAMILIES) {
    let parent = find(top.name, null);
    if (!parent) {
      const row = tx.insert(productFamily, {
        name: top.name,
        color: top.color,
        icon: top.icon,
        parentId: null,
        sortOrder: nextOrder(null),
      });
      parent = { ...row, deletedAt: null };
      live.push(parent);
      added++;
    }
    for (const child of top.children) {
      if (find(child.name, parent.id)) continue;
      const row = tx.insert(productFamily, {
        name: child.name,
        color: top.color,
        icon: child.icon,
        parentId: parent.id,
        sortOrder: nextOrder(parent.id),
      });
      live.push({ ...row, deletedAt: null });
      added++;
    }
  }
  if (added > 0)
    tx.audit({ action: 'catalog.starter_families', entity: 'product_family', after: { added } });
  return { added };
}
