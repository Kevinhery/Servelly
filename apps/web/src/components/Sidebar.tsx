/**
 * Menu latéral (F16.6) : choix du module (F17.4), entrées filtrées par les
 * droits, verrouillage. Sur téléphone, barre en bas avec les entrées principales.
 */
import { BedDouble, ConciergeBell, Lock, Wine, type IconType } from './icons';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { lock } from '../auth/session';
import { useCan } from '../auth/store';
import { LogoMark } from '../brand/Logo';
import { useModuleVisible } from '../licence/licence';
import { MODULES, startSection, useUiStore, type AppModule } from '../store';
import { groupedNav, visibleNav, type NavItem } from './nav';

/** Racine du profil courant : /pos, /waiter ou /admin. */
export function useProfileBase(): string {
  const { pathname } = useLocation();
  return `/${pathname.split('/')[1] ?? 'pos'}`;
}

const itemCls =
  'flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-semibold text-muted ' +
  'hover:bg-sunken hover:text-ink aria-[current=page]:bg-primary aria-[current=page]:text-on-primary';

function NavEntry({ item, base }: { item: NavItem; base: string }) {
  const { t } = useTranslation();
  const Icon = item.icon;
  const label = t(`nav.${item.id}`);
  if (item.to === undefined) {
    // Écran prévu dans une prochaine étape : visible mais inactif
    return (
      <span
        className={`${itemCls} cursor-not-allowed opacity-50 hover:bg-transparent hover:text-muted`}
        aria-disabled="true"
        title={t('nav.soon')}
        data-testid={`nav-${item.id}`}
      >
        <Icon size={18} aria-hidden="true" className="shrink-0" />
        <span className="hidden flex-1 lg:inline">{label}</span>
        <span className="hidden text-[0.7rem] font-medium lg:inline">{t('nav.soon')}</span>
      </span>
    );
  }
  return (
    <NavLink
      to={item.to ? `${base}/${item.to}` : base}
      end={item.to === ''}
      className={itemCls}
      title={label}
      aria-label={label}
      data-testid={`nav-${item.id}`}
    >
      <Icon size={18} aria-hidden="true" className="shrink-0" />
      <span className="hidden lg:inline">{label}</span>
    </NavLink>
  );
}

export const MODULE_ICONS: Record<AppModule | 'stay', IconType> = {
  table: ConciergeBell,
  bar: Wine,
  stay: BedDouble,
};

/** Bascule Table / Bar ; Stay annoncé (E18). */
export function ModuleSwitch() {
  const { t } = useTranslation();
  const { module, setModule } = useUiStore();
  const navigate = useNavigate();
  const base = useProfileBase();
  const { pathname } = useLocation();
  const visible = useModuleVisible();
  const choose = (next: AppModule) => {
    if (next === module) return;
    setModule(next);
    // Sur une addition, on reste dessus : rien n'est perdu ; ailleurs, écran de départ du module
    if (!pathname.includes('/ticket/')) navigate(`${base}/${startSection(next)}`);
  };
  // E15 — module retenu mais non acheté : bascule sur un module sous licence
  const fallback = MODULES.find((m) => visible(m));
  useEffect(() => {
    if (!visible(module) && fallback) setModule(fallback);
  }, [module, fallback, visible, setModule]);
  // E15 (F17.5) — seuls les modules sous licence apparaissent
  const shown = (['table', 'bar', 'stay'] as const).filter((m) => visible(m));
  return (
    <div
      role="group"
      aria-label={t('modules.choose')}
      className={`grid grid-cols-1 gap-1 ${shown.length >= 3 ? 'lg:grid-cols-3' : shown.length === 2 ? 'lg:grid-cols-2' : ''}`}
    >
      {shown.map((m) => {
        const Icon = MODULE_ICONS[m];
        const soon = m === 'stay';
        return (
          <button
            key={m}
            type="button"
            aria-pressed={m === module}
            disabled={soon}
            title={soon ? t('nav.soon') : t(`modules.${m}`)}
            data-testid={`module-${m}`}
            onClick={() => !soon && choose(m)}
            className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg border border-line text-[0.7rem] font-bold text-muted disabled:opacity-40 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
          >
            <Icon size={16} aria-hidden="true" />
            <span className="hidden lg:inline">{t(`modules.${m}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Sidebar() {
  const { t } = useTranslation();
  const can = useCan();
  const module = useUiStore((s) => s.module);
  const base = useProfileBase();
  const items = visibleNav(can, module);
  return (
    <aside
      className="sticky top-0 hidden h-screen w-20 shrink-0 flex-col gap-3 border-r border-line bg-surface p-3 md:flex lg:w-60"
      data-testid="sidebar"
    >
      <div className="flex items-center gap-2 px-1 py-1">
        <LogoMark size={34} />
        <span
          className="hidden text-lg font-extrabold tracking-tight lg:inline"
          style={{ color: 'var(--sv-logo-bell)' }}
        >
          {t('app.name')}
        </span>
      </div>
      <ModuleSwitch />
      <nav aria-label={t('home.menu')} className="flex flex-1 flex-col gap-3 overflow-y-auto">
        {groupedNav(items).map(({ group, items: entries }) => (
          <div key={group} role="group" aria-labelledby={`nav-group-${group}`}>
            {/* Petit sous-titre de la catégorie ; un trait suffit quand le menu est replié */}
            <p
              id={`nav-group-${group}`}
              className="mb-1 hidden px-3 text-xs font-semibold text-muted/80 lg:block"
              data-testid={`nav-group-${group}`}
            >
              {t(`nav.groups.${group}`)}
            </p>
            <hr className="mx-2 mb-1 border-line lg:hidden" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              {entries.map((item) => (
                <NavEntry key={item.id} item={item} base={base} />
              ))}
            </div>
          </div>
        ))}
      </nav>
      <button
        type="button"
        className={itemCls}
        onClick={() => lock('manual')}
        aria-label={t('auth.lock')}
      >
        <Lock size={18} aria-hidden="true" className="shrink-0" />
        <span className="hidden lg:inline">{t('auth.lock')}</span>
      </button>
    </aside>
  );
}

/** Téléphone : barre en bas avec les entrées principales (F16.6). */
export function BottomNav() {
  const { t } = useTranslation();
  const can = useCan();
  const module = useUiStore((s) => s.module);
  const base = useProfileBase();
  const items = visibleNav(can, module).filter((i) => i.primary && i.to !== undefined);
  return (
    <nav
      aria-label={t('home.menu')}
      className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-line bg-surface px-1 py-1 md:hidden"
      data-testid="bottom-nav"
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.id}
            to={item.to ? `${base}/${item.to}` : base}
            end={item.to === ''}
            className="flex min-h-14 min-w-14 flex-col items-center justify-center rounded-xl px-2 text-xs font-semibold text-muted aria-[current=page]:text-primary-ink"
          >
            <Icon size={22} aria-hidden="true" />
            {t(`nav.${item.id}`)}
          </NavLink>
        );
      })}
      <button
        type="button"
        className="flex min-h-14 min-w-14 flex-col items-center justify-center px-2 text-xs font-semibold text-muted"
        onClick={() => lock('manual')}
        aria-label={t('auth.lock')}
      >
        <Lock size={22} aria-hidden="true" />
      </button>
    </nav>
  );
}
