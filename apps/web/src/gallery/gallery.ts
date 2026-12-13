/**
 * Lot A — images de la galerie, embarquées dans l'application (aucun réseau).
 * Un produit garde « gallery:<clé> » dans son champ photo ; l'affichage passe
 * toujours par `photoSrc`.
 */
import { GALLERY_IMAGES, galleryKeyOf, type GalleryImage } from '@restokasa/shared';

const files = import.meta.glob('./images/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

export function galleryUrl(key: GalleryImage): string {
  return files[`./images/${key}.svg`] ?? '';
}

/** Adresse à afficher pour la photo d'un produit (vraie photo ou image de la galerie) */
export function photoSrc(photo: string | null | undefined): string | undefined {
  if (!photo) return undefined;
  const key = galleryKeyOf(photo);
  return key ? galleryUrl(key) : photo;
}

export { GALLERY_IMAGES };
