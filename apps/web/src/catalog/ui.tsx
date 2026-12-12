/** Petits éléments d'interface (tactile : 40 px minimum, 48 px pour les actions principales). */
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api';

export const inputCls =
  'min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base text-ink ' +
  'placeholder:text-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30';
// Boutons compacts (40 px) à la largeur de leur texte ; les actions principales
// d'un écran (Envoyer, Encaisser, Valider du PIN) gardent leurs propres 48 px.
export const btnCls =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-[0.95rem] font-semibold ' +
  'transition-[background-color,transform] duration-150 disabled:opacity-50 active:scale-[0.97] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
export const primaryBtn = `${btnCls} bg-primary text-on-primary shadow-sm hover:bg-primary-hover`;
export const secondaryBtn = `${btnCls} border border-line-strong bg-surface text-ink hover:bg-sunken`;
export const dangerBtn = `${btnCls} bg-danger text-white hover:bg-danger-hover`;
/** Carte : surface claire, bordure fine, coins arrondis (maquette Servelly) */
export const cardCls = 'rounded-2xl border border-line bg-surface shadow-sm';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-left text-base font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Message d'erreur lisible à partir d'une erreur serveur (clé i18n). */
export function useErrorText() {
  const { t } = useTranslation();
  return (err: unknown): string =>
    err instanceof ApiError
      ? t(err.messageKey, (err.details ?? {}) as Record<string, unknown>)
      : t('errors.internal');
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  // Rendue dans <body> : un parent flouté (style « verre ») piégerait position: fixed
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-brand-blue/50 p-4 backdrop-blur-sm"
    >
      {/*
        Jamais plus haute que l'écran : le titre et « Fermer » restent visibles,
        le contenu défile à l'intérieur et la ligne des boutons d'un formulaire
        reste collée en bas (voir .sv-modal-body dans index.css).
      */}
      <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col rounded-3xl border border-line bg-page text-left shadow-xl">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line/70 px-6 pt-5 pb-4">
          <h3 className="text-xl font-semibold">{title}</h3>
          <button type="button" className={secondaryBtn} onClick={onClose}>
            {t('catalog.close')}
          </button>
        </div>
        <div className="sv-modal-body min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-4 pb-6">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Photo choisie sur l'appareil → image réduite à 256 px (JPEG), pour garder
 * la base légère et la synchronisation rapide.
 */
export function resizePhoto(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, size / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image illisible'));
    };
    img.src = url;
  });
}
