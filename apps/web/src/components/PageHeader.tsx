import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * En-tête commun des écrans de travail (F16.6) : pictogramme, titre,
 * sous-titre et actions à droite. Le retour à l'accueil passe par le menu.
 */
export function PageHeader({
  title,
  subtitle,
  icon: Icon,
  actions,
}: {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-4 text-left">
      {Icon && (
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-ink">
          <Icon size={26} aria-hidden="true" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="text-2xl font-extrabold tracking-tight lg:text-3xl">{title}</h2>
        {subtitle && <p className="text-base text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Carte de chiffre clé (tableau du jour, résumés). */
export function StatCard({
  id,
  label,
  value,
  sub,
  icon: Icon,
}: {
  id: string;
  label: string;
  value: string;
  sub?: string;
  icon: LucideIcon;
}) {
  return (
    <div
      className="flex items-start gap-4 rounded-2xl border border-line bg-surface p-5 text-left shadow-sm"
      id={id}
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sunken text-primary-ink">
        <Icon size={24} aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-base font-medium text-muted">{label}</span>
        <strong className="text-3xl font-extrabold" data-testid={`dash-${id}`}>
          {value}
        </strong>
        {sub && <span className="text-sm text-muted">{sub}</span>}
      </div>
    </div>
  );
}
