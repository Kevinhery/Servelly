/**
 * Pages de connexion et d'inscription Servelly (site, portail du titulaire,
 * console) : même mise en scène, d'après la maquette validée par le
 * propriétaire. À gauche la marque et les trois modules ; à droite une carte
 * blanche aux champs arrondis, chacun avec son icône dans une pastille.
 */
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LogoMark } from '../brand/Logo';
import {
  ArrowRight,
  BedDouble,
  ChevronLeft,
  ConciergeBell,
  Eye,
  EyeOff,
  Lock,
  MartiniGlass,
} from './icons';
import { LanguageSwitch, ThemeSwitch } from './Switches';

/** Fond clair, formes décoratives orange, marque à gauche, carte à droite */
export function AuthScene({
  children,
  backHref = '/',
  testId,
}: {
  children: ReactNode;
  backHref?: string | null;
  testId?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="sv-auth relative isolate flex min-h-screen flex-col overflow-hidden bg-page text-ink"
      data-testid={testId}
    >
      {/* Formes décoratives (maquette) : disque orange, pavé pêche, cercle pointillé */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 -left-36 -z-10 size-[260px] rounded-full bg-accent sm:-top-56 sm:-left-40 sm:size-[440px]"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -bottom-48 -z-10 h-[360px] w-[520px] rounded-[160px] bg-accent-soft"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-[16%] -right-16 -z-10 hidden size-[150px] rounded-full border-2 border-dashed border-accent md:block"
      />

      <div className="mx-auto flex w-full max-w-[1140px] items-center justify-between gap-3 px-5 pt-5 sm:px-8">
        {backHref ? (
          <a
            href={backHref}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-primary-ink hover:bg-surface/70"
          >
            <ChevronLeft size={14} aria-hidden="true" />
            {t('auth.back')}
          </a>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <LanguageSwitch />
          <ThemeSwitch />
        </div>
      </div>

      <main className="mx-auto grid w-full max-w-[1140px] flex-1 items-center gap-10 px-5 py-10 sm:px-8 lg:grid-cols-[1fr_minmax(0,460px)] lg:gap-16 lg:py-14">
        <Brand />
        <div className="flex w-full flex-col gap-3 justify-self-center lg:justify-self-end">
          {children}
          {/* Sécurité, lot 1 — rappel anti-hameçonnage sous chaque formulaire */}
          <p
            className="mx-auto max-w-md px-4 text-center text-xs text-muted"
            data-testid="auth-security-reminder"
          >
            {t('auth.securityReminder')}
          </p>
        </div>
      </main>
    </div>
  );
}

/** Logo, devise et les trois modules (masqués sur téléphone, le logo reste) */
function Brand() {
  const { t } = useTranslation();
  const modules: { key: string; icon: ReactNode }[] = [
    { key: 'table', icon: <ConciergeBell size={26} aria-hidden="true" /> },
    { key: 'bar', icon: <MartiniGlass size={24} aria-hidden="true" /> },
    { key: 'stay', icon: <BedDouble size={26} aria-hidden="true" /> },
  ];
  return (
    <div className="flex flex-col items-center text-center">
      <p className="flex items-center gap-3 text-primary-ink sm:gap-4">
        <span className="sm:hidden">
          <LogoMark size={52} />
        </span>
        <span className="hidden sm:inline">
          <LogoMark size={92} />
        </span>
        <span className="text-5xl font-extrabold tracking-[-0.03em] sm:text-7xl">Servelly</span>
      </p>
      <p className="mt-4 text-lg font-bold text-primary-ink sm:text-xl">
        {t('auth.tagline')} <span className="text-accent-ink">{t('auth.taglineEnd')}</span>
      </p>
      <ul className="mt-8 hidden grid-cols-3 gap-4 sm:grid">
        {modules.map((m) => (
          <li
            key={m.key}
            className="flex h-[92px] w-[112px] flex-col items-center justify-center gap-2 rounded-2xl border border-line bg-surface/70 text-primary-ink"
          >
            {m.icon}
            <span className="text-base font-bold">{t(`auth.modules.${m.key}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Carte blanche à coins larges : titre et phrase d'accroche centrés */
export function AuthCard({
  title,
  lead,
  top,
  children,
}: {
  title: ReactNode;
  lead?: ReactNode;
  top?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="w-full max-w-[460px] rounded-[30px] border border-line/60 bg-surface p-6 shadow-[0_30px_60px_-34px_rgb(15_61_76/0.45)] sm:p-9">
      {top}
      <h1 className="text-center text-[1.7rem] leading-tight font-extrabold tracking-[-0.02em] text-primary-ink sm:text-3xl">
        {title}
      </h1>
      {lead && <p className="mx-auto mt-2 max-w-[34ch] text-center text-base text-muted">{lead}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

const pillCls =
  'flex min-h-[52px] items-center gap-3 rounded-full bg-[color-mix(in_srgb,var(--sv-sunken)_55%,var(--sv-surface))] py-1.5 pr-4 pl-1.5 ' +
  'ring-accent transition-shadow focus-within:ring-2';

/**
 * Champ arrondi avec pastille d'icône. Le libellé reste lisible par les
 * lecteurs d'écran et sert aussi de texte indicatif.
 */
export function PillInput({
  icon,
  label,
  trailing,
  hint,
  ...input
}: {
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
  hint?: string;
} & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className={pillCls}>
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary"
        >
          {icon}
        </span>
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <input
          id={id}
          placeholder={input.placeholder ?? label}
          {...input}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="min-w-0 flex-1 bg-transparent text-base text-ink placeholder:text-muted focus:outline-none"
        />
        {trailing}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="px-5 text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Mot de passe avec l'œil pour l'afficher */
export function PasswordInput(
  props: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>,
) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  return (
    <PillInput
      icon={<Lock size={15} />}
      {...props}
      type={shown ? 'text' : 'password'}
      trailing={
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? t('auth.hidePassword') : t('auth.showPassword')}
          aria-pressed={shown}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-ink"
        >
          {shown ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </button>
      }
    />
  );
}

/** Choix en pastilles (activité) : un vrai groupe de boutons radio */
export function ChoiceChips<T extends string>({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  testId?: string;
}) {
  return (
    <fieldset data-testid={testId}>
      <legend className="mb-2 text-xs font-bold tracking-[0.08em] text-muted uppercase">
        {label}
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <label
              key={o.value}
              className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border-[1.5px] px-5 text-[0.95rem] font-bold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
                on
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-primary-ink/70 text-primary-ink hover:bg-sunken'
              }`}
            >
              <input
                type="radio"
                className="sr-only"
                checked={on}
                onChange={() => onChange(o.value)}
                value={o.value}
              />
              {o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Bouton principal : pleine largeur, bleu Servelly, flèche orange */
export function AuthSubmit({
  children,
  pending,
  testId,
  onClick,
}: {
  children: ReactNode;
  pending?: boolean;
  testId?: string;
  /** Bouton hors formulaire (ex. « Continuer ») */
  onClick?: () => void;
}) {
  return (
    <button
      type={onClick ? 'button' : 'submit'}
      onClick={onClick}
      disabled={pending}
      className="inline-flex min-h-[52px] w-full items-center justify-center gap-3 rounded-full bg-primary px-6 text-[0.95rem] font-extrabold tracking-[0.06em] text-on-primary uppercase shadow-[0_14px_28px_-16px_rgb(15_61_76/0.8)] transition-[background-color,transform] hover:bg-primary-hover active:scale-[0.99] disabled:opacity-60"
      data-testid={testId}
    >
      {children}
      <ArrowRight size={16} aria-hidden="true" className="text-accent" />
    </button>
  );
}

/** Message d'erreur sous le formulaire */
export function AuthError({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p
      role="alert"
      className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger-ink"
      data-testid={testId}
    >
      {children}
    </p>
  );
}

/** Logo Google officiel (quatre couleurs), pour « Continuer avec Google » */
export function GoogleButton({
  href,
  label,
  testId,
}: {
  href: string;
  label: string;
  testId?: string;
}) {
  return (
    <a
      href={href}
      className="flex min-h-[52px] items-center justify-center gap-3 rounded-full border border-line-strong bg-surface text-base font-bold text-ink hover:bg-sunken"
      data-testid={testId}
    >
      <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
        <path
          fill="#EA4335"
          d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z"
        />
        <path
          fill="#FBBC05"
          d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"
        />
      </svg>
      {label}
    </a>
  );
}

/** Trait « ou » entre Google et l'e-mail */
export function OrLine({ children }: { children: ReactNode }) {
  return (
    <p className="my-5 flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
      {children}
    </p>
  );
}
