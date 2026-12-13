import { describe, expect, it } from 'vitest';
import { GALLERY_IMAGES } from '@restokasa/shared';
import { galleryUrl, photoSrc } from './gallery';

describe('Lot A — galerie embarquée', () => {
  it('chaque image de la liste a son dessin', () => {
    for (const key of GALLERY_IMAGES) expect(galleryUrl(key)).not.toBe('');
  });
  it('photoSrc : vraie photo inchangée, clé de galerie traduite', () => {
    expect(photoSrc('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(photoSrc('gallery:biere')).toBe(galleryUrl('biere'));
    expect(photoSrc(null)).toBeUndefined();
  });
});
