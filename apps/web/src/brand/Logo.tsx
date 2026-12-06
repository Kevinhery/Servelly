/**
 * Logo Servelly (SPEC F16.2) : cloche de service portant un S, point ambre.
 * SVG embarqué ; les couleurs suivent le thème (variables --sv-logo-*).
 */
import { useTranslation } from 'react-i18next';

/** Symbole seul (cloche). `fixed` : couleurs de marque, quel que soit le thème. */
export function LogoMark({ size = 40, fixed = false }: { size?: number; fixed?: boolean }) {
  const bell = fixed ? '#0F3D4C' : 'var(--sv-logo-bell)';
  const mark = fixed ? '#FBF9F4' : 'var(--sv-logo-mark)';
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="16" r="4" fill="#F2A33A" />
      <path d="M6 50 A26 26 0 0 1 58 50 Z" fill={bell} />
      <rect x="3" y="53" width="58" height="5" rx="2.5" fill={bell} />
      <path
        d="M39 31 C39 26.5 25 26.5 25 33 C25 39 39 37 39 43 C39 48.5 25 48.5 25 44"
        fill="none"
        stroke={mark}
        strokeWidth="3.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Symbole + nom « Servelly », avec le slogan en option. */
export function Logo({ size = 40, tagline = false }: { size?: number; tagline?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2" role="img" aria-label={t('app.name')}>
        <LogoMark size={size} />
        <span
          className="font-extrabold leading-none tracking-tight"
          style={{ fontSize: size * 0.75, color: 'var(--sv-logo-bell)' }}
          data-testid="app-title"
        >
          {t('app.name')}
        </span>
      </div>
      {tagline && <span className="text-base font-medium text-muted">{t('app.tagline')}</span>}
    </div>
  );
}
