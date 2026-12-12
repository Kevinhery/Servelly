/**
 * F17.14 — pièces du site vitrine : cadres d'appareils (captures réelles de la
 * boutique de démonstration), ticket thermique et coupon de démonstration.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export function Laptop({
  src,
  alt,
  className = '',
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  return (
    <figure className={className}>
      <div className="overflow-hidden rounded-t-[18px] border-[10px] border-b-[12px] border-[#0f2a33] bg-[#0f2a33] shadow-[0_30px_60px_-20px_rgb(15_61_76/0.45)] sm:border-[14px]">
        <img src={src} alt={alt} className="block w-full" width={1600} height={1000} />
      </div>
      <div className="-mx-[5%] h-3 rounded-b-[18px] bg-gradient-to-b from-[#cfc8b8] to-[#a69f8f] sm:h-4" />
    </figure>
  );
}

export function Tablet({
  src,
  alt,
  className = '',
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  return (
    <figure
      className={`overflow-hidden rounded-[20px] border-[9px] border-[#0f2a33] bg-[#0f2a33] shadow-[0_24px_50px_-16px_rgb(15_61_76/0.5)] ${className}`}
    >
      <img
        src={src}
        alt={alt}
        className="block w-full rounded-[10px]"
        width={1600}
        height={1000}
        loading="lazy"
      />
    </figure>
  );
}

export function Phone({
  src,
  alt,
  className = '',
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  return (
    <figure
      className={`overflow-hidden rounded-[30px] border-[8px] border-[#0f2a33] bg-[#0f2a33] shadow-[0_24px_50px_-16px_rgb(15_61_76/0.55)] ${className}`}
    >
      <img
        src={src}
        alt={alt}
        className="block w-full rounded-[22px]"
        width={600}
        height={1298}
        loading="lazy"
      />
    </figure>
  );
}

/** Étiquette posée sur une capture (« Écran cuisine ») */
export function Tag({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`absolute z-10 rounded-full bg-surface px-3 py-1 text-xs font-extrabold text-primary-ink shadow-[0_4px_12px_-4px_rgb(15_61_76/0.35)] ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * Ticket de démonstration (données d'exemple) : mêmes montants que la
 * capture de la caisse, payé en M-Pesa, équivalent en dollars.
 */
export function DemoReceipt({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const lines: Array<[string, string]> = [
    ['1 Coca-Cola 33 cl', '2 000'],
    ['1 Fanta 33 cl', '2 000'],
    ['1 Primus 72 cl', '3 000'],
  ];
  return (
    <div
      className={`sv-paper bg-white px-5 pt-5 pb-8 font-mono text-[12px] leading-relaxed text-[#0f2a33] shadow-[0_18px_40px_-12px_rgb(15_42_51/0.35)] ${className}`}
      role="img"
      aria-label={t('site.receipt.aria')}
    >
      <p className="text-center font-sans text-base font-extrabold text-[#0f3d4c]">SERVELLY</p>
      <p className="text-center text-[#5b6b70]">{t('site.receipt.place')}</p>
      <hr className="my-2 border-t-[1.5px] border-dashed border-[#a69f8f]" />
      {lines.map(([l, a]) => (
        <p key={l} className="flex justify-between gap-3">
          <span>{l}</span>
          <span>{a}</span>
        </p>
      ))}
      <hr className="my-2 border-t-[1.5px] border-dashed border-[#a69f8f]" />
      <p className="flex justify-between font-bold">
        <span>TOTAL</span>
        <span>7 000 FC</span>
      </p>
      <p className="flex justify-between text-[#5b6b70]">
        <span>{t('site.receipt.or')}</span>
        <span>2,46 $</span>
      </p>
      <p className="flex justify-between">
        <span>M-Pesa</span>
        <span>7 000 FC</span>
      </p>
      <hr className="my-2 border-t-[1.5px] border-dashed border-[#a69f8f]" />
      <p className="text-center text-[#5b6b70]">1 $ = 2 850 FC</p>
      <p className="mt-2 rounded border-2 border-[#9a5b00] py-0.5 text-center font-sans text-[10px] font-extrabold tracking-[0.08em] text-[#9a5b00]">
        {t('site.receipt.demo')}
      </p>
    </div>
  );
}
