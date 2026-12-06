/**
 * Interrupteurs clair/sombre et FR/EN (SPEC F16.4).
 * Vrais `role="switch"` : utilisables au clavier et lus par les lecteurs d'écran.
 */
import { Moon, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useUiStore } from '../store';

function Switch({
  checked,
  onChange,
  label,
  left,
  right,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  left: ReactNode;
  right: ReactNode;
  testId: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className="relative inline-flex min-h-11 items-center rounded-full border border-line bg-sunken p-1 text-sm font-bold text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {/* Curseur qui glisse sous l'option choisie */}
      <span
        aria-hidden="true"
        className={`absolute top-1 bottom-1 w-[calc(50%-4px)] rounded-full bg-primary shadow transition-transform ${
          checked ? 'translate-x-full' : 'translate-x-0'
        }`}
      />
      <span
        className={`relative z-10 flex h-9 w-10 items-center justify-center sm:h-10 sm:w-12 ${checked ? '' : 'text-on-primary'}`}
      >
        {left}
      </span>
      <span
        className={`relative z-10 flex h-9 w-10 items-center justify-center sm:h-10 sm:w-12 ${checked ? 'text-on-primary' : ''}`}
      >
        {right}
      </span>
    </button>
  );
}

export function ThemeSwitch() {
  const { t } = useTranslation();
  const { theme, setTheme } = useUiStore();
  return (
    <Switch
      checked={theme === 'dark'}
      onChange={(dark) => setTheme(dark ? 'dark' : 'light')}
      label={t('settings.darkMode')}
      left={<Sun size={20} aria-hidden="true" />}
      right={<Moon size={20} aria-hidden="true" />}
      testId="theme-switch"
    />
  );
}

export function LanguageSwitch() {
  const { t } = useTranslation();
  const { language, setLanguage } = useUiStore();
  return (
    <Switch
      checked={language === 'en'}
      onChange={(en) => setLanguage(en ? 'en' : 'fr')}
      label={t('settings.english')}
      left="FR"
      right="EN"
      testId="language-switch"
    />
  );
}
