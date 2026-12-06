import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

/** Longueur unique du PIN (F12.1) : 4 chiffres, ni plus ni moins */
export const PIN_LENGTH = 4;

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

// Base commune sans couleur ni taille de texte (pas de classes en conflit)
const keyBase =
  'h-12 rounded-xl font-semibold shadow-sm border active:scale-95 disabled:opacity-40';
const key = `${keyBase} border-line bg-surface text-xl active:bg-sunken`;

/**
 * Pavé numérique tactile (F12.1). Le PIN n'est jamais affiché en clair :
 * seuls des points indiquent le nombre de chiffres saisis.
 * Le clavier physique fonctionne aussi (chiffres, Retour arrière, Entrée).
 */
export function PinPad({
  value,
  onChange,
  onSubmit,
  disabled = false,
  maxLength = PIN_LENGTH,
}: {
  value: string;
  onChange(next: string): void;
  onSubmit(): void;
  disabled?: boolean;
  maxLength?: number;
}) {
  const { t } = useTranslation();
  const press = (digit: string) => {
    if (!disabled && value.length < maxLength) onChange(value + digit);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled) return;
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        if (value.length < maxLength) onChange(value + e.key);
      } else if (e.key === 'Backspace') {
        onChange(value.slice(0, -1));
      } else if (e.key === 'Enter' && value.length === maxLength) {
        onSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [value, disabled, maxLength, onChange, onSubmit]);

  return (
    <div className="flex w-full max-w-[16rem] flex-col gap-3">
      <div
        className="flex h-8 items-center justify-center gap-3"
        aria-label={t('auth.pinDigits', { count: value.length })}
        data-testid="pin-dots"
      >
        {Array.from({ length: maxLength }, (_, i) => (
          <span
            key={i}
            className={`h-3.5 w-3.5 rounded-full ${i < value.length ? 'bg-primary' : 'bg-line'}`}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {KEYS.map((d) => (
          <button
            key={d}
            type="button"
            className={key}
            disabled={disabled}
            onClick={() => press(d)}
          >
            {d}
          </button>
        ))}
        <button
          type="button"
          className={`${keyBase} border-line bg-surface text-sm active:bg-sunken`}
          disabled={disabled || value.length === 0}
          onClick={() => onChange('')}
        >
          {t('auth.clear')}
        </button>
        <button type="button" className={key} disabled={disabled} onClick={() => press('0')}>
          0
        </button>
        <button
          type="button"
          className={`${keyBase} border-primary bg-primary text-base text-on-primary`}
          disabled={disabled || value.length < maxLength}
          onClick={onSubmit}
        >
          {t('auth.ok')}
        </button>
      </div>
    </div>
  );
}
