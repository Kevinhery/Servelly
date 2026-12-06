import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

const key =
  'h-20 rounded-2xl text-3xl font-semibold bg-white shadow-sm border border-stone-200 ' +
  'active:scale-95 active:bg-stone-100 dark:bg-stone-800 dark:border-stone-700 dark:active:bg-stone-700 ' +
  'disabled:opacity-40';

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
  maxLength = 8,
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
      } else if (e.key === 'Enter' && value.length >= 4) {
        onSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [value, disabled, maxLength, onChange, onSubmit]);

  return (
    <div className="flex w-full max-w-xs flex-col gap-4">
      <div
        className="flex h-12 items-center justify-center gap-3"
        aria-label={t('auth.pinDigits', { count: value.length })}
        data-testid="pin-dots"
      >
        {Array.from({ length: Math.max(4, value.length) }, (_, i) => (
          <span
            key={i}
            className={`h-4 w-4 rounded-full ${i < value.length ? 'bg-orange-700 dark:bg-orange-400' : 'bg-stone-300 dark:bg-stone-600'}`}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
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
          className={`${key} text-lg`}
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
          className={`${key} bg-orange-700 text-lg text-white dark:bg-orange-600`}
          disabled={disabled || value.length < 4}
          onClick={onSubmit}
        >
          {t('auth.ok')}
        </button>
      </div>
    </div>
  );
}
