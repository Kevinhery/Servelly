/** Petits éléments d'interface du catalogue (tactile : ≥ 48 px). */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api';

export const inputCls =
  'min-h-12 w-full rounded-xl border border-stone-300 bg-white px-3 text-lg text-stone-900 ' +
  'dark:border-stone-600 dark:bg-stone-800 dark:text-stone-100';
export const btnCls =
  'min-h-12 rounded-xl px-5 text-lg font-medium disabled:opacity-50 active:scale-95';
export const primaryBtn = `${btnCls} bg-orange-700 text-white`;
export const secondaryBtn = `${btnCls} border-2 border-stone-400 dark:border-stone-500`;
export const dangerBtn = `${btnCls} bg-red-700 text-white`;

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
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/50 p-4"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-stone-50 p-6 text-left shadow-xl dark:bg-stone-900">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h3 className="text-2xl font-semibold">{title}</h3>
          <button type="button" className={secondaryBtn} onClick={onClose}>
            {t('catalog.close')}
          </button>
        </div>
        {children}
      </div>
    </div>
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
