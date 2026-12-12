/**
 * F17.14 — site vitrine public de Servelly : accueil (/) et création du
 * compte (/creer-mon-compte). En ligne ; rien n'est chargé d'un autre site.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LogoMark } from '../brand/Logo';
import { LanguageSwitch, ThemeSwitch } from '../components/Switches';
import { Home } from './Home';
import { CONTACT, PORTAL_PATH, SIGNUP_PATH } from './links';
import { Signup } from './Signup';

export function SiteApp() {
  const { t, i18n } = useTranslation();
  const signup = typeof window !== 'undefined' && window.location.pathname.startsWith(SIGNUP_PATH);
  useEffect(() => {
    document.documentElement.lang = i18n.language;
    document.title = signup ? t('site.signup.pageTitle') : t('site.pageTitle');
  }, [i18n.language, signup, t]);
  // Création du compte : page à part, sur le modèle des pages de connexion
  if (signup) return <Signup />;
  return (
    <div className="site min-h-full bg-sunken text-ink">
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-3"
      >
        {t('site.skip')}
      </a>
      <Header compact={false} />
      <main id="contenu">
        <Home />
      </main>
      <Footer />
    </div>
  );
}

function Header({ compact }: { compact: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const links: Array<[string, string]> = [
    ['/#table', t('site.nav.restaurant')],
    ['/#bar', t('site.nav.bar')],
    ['/#stay', t('site.nav.hotel')],
    ['/#tarifs', t('site.nav.pricing')],
  ];
  return (
    <header className="sticky top-0 z-40 border-b border-line/60 bg-sunken/90 backdrop-blur-md">
      <div className="mx-auto flex h-[72px] max-w-[1320px] items-center gap-6 px-5 sm:px-8">
        <a href="/" className="mr-auto flex items-center gap-2" aria-label={t('site.home')}>
          <LogoMark size={34} />
          <span
            className="text-2xl font-extrabold tracking-tight"
            style={{ color: 'var(--sv-logo-bell)' }}
          >
            Servelly
          </span>
        </a>
        {!compact && (
          <nav
            aria-label={t('site.nav.label')}
            className="hidden items-center gap-6 text-[15px] font-semibold text-muted lg:flex"
          >
            {links.map(([href, label]) => (
              <a key={href} href={href} className="hover:text-primary-ink">
                {label}
              </a>
            ))}
          </nav>
        )}
        <div className="hidden items-center gap-2 md:flex">
          <LanguageSwitch />
          <ThemeSwitch />
        </div>
        <a
          href={PORTAL_PATH}
          className="hidden text-[15px] font-bold text-primary-ink sm:inline"
          data-testid="site-login"
        >
          {t('site.nav.login')}
        </a>
        {!compact && (
          <a
            href={SIGNUP_PATH}
            className="hidden min-h-11 items-center rounded-xl bg-primary px-4 text-[15px] font-extrabold text-on-primary hover:bg-primary-hover sm:inline-flex"
            data-testid="site-nav-signup"
          >
            {t('site.cta.signup')}
          </a>
        )}
        <button
          type="button"
          className="inline-flex min-h-11 items-center rounded-xl border border-line-strong px-3 text-sm font-bold md:hidden"
          aria-expanded={open}
          aria-controls="site-menu"
          onClick={() => setOpen((v) => !v)}
        >
          {t('site.nav.menu')}
        </button>
      </div>
      {open && (
        <div id="site-menu" className="border-t border-line bg-sunken px-5 pb-5 md:hidden">
          <nav
            aria-label={t('site.nav.label')}
            className="flex flex-col py-2 text-lg font-semibold"
          >
            {[
              ...links,
              [PORTAL_PATH, t('site.nav.login')],
              [SIGNUP_PATH, t('site.cta.signup')],
            ].map(([href, label]) => (
              <a key={href} href={href} className="py-3" onClick={() => setOpen(false)}>
                {label}
              </a>
            ))}
          </nav>
          <div className="flex gap-3">
            <LanguageSwitch />
            <ThemeSwitch />
          </div>
        </div>
      )}
    </header>
  );
}

function Footer() {
  const { t } = useTranslation();
  return (
    <footer className="bg-[#0f3d4c] text-[#cfe3e8]">
      <div className="mx-auto grid max-w-[1200px] gap-10 px-5 py-14 sm:px-8 md:grid-cols-[2fr_1fr_1fr]">
        <div>
          <p
            className="flex items-center gap-2 text-2xl font-extrabold text-white"
            style={
              { '--sv-logo-bell': '#fbf9f4', '--sv-logo-mark': '#0f3d4c' } as React.CSSProperties
            }
          >
            <LogoMark size={32} />
            Servelly
          </p>
          <p className="mt-3 text-[#f2a33a]">{t('app.tagline')}</p>
          <p className="mt-4 max-w-[48ch] text-sm">{t('site.footer.about')}</p>
        </div>
        <div>
          <p className="font-extrabold text-white">{t('site.footer.contact')}</p>
          <p className="mt-3 text-sm" data-testid="site-contact">
            <a href={CONTACT.whatsappUrl} className="underline underline-offset-4 hover:text-white">
              WhatsApp {CONTACT.whatsapp}
            </a>
            <br />
            <a
              href={`mailto:${CONTACT.email}`}
              className="underline underline-offset-4 hover:text-white"
            >
              {CONTACT.email}
            </a>
            {CONTACT.sample && (
              <span className="mt-2 block text-xs text-[#b9cbd0]">{t('site.footer.sample')}</span>
            )}
          </p>
        </div>
        <div>
          <p className="font-extrabold text-white">{t('site.footer.links')}</p>
          <ul className="mt-3 space-y-2 text-sm">
            <li>
              <a href={SIGNUP_PATH} className="hover:text-white">
                {t('site.cta.signup')}
              </a>
            </li>
            <li>
              <a href={PORTAL_PATH} className="hover:text-white">
                {t('site.nav.login')}
              </a>
            </li>
            <li>
              <a href="/#demo" className="hover:text-white">
                {t('site.cta.demo')}
              </a>
            </li>
          </ul>
        </div>
      </div>
      <p className="border-t border-[#2a5666] py-5 text-center text-xs text-[#b9cbd0]">
        © 2026 Servelly · {t('site.footer.rdc')}
      </p>
    </footer>
  );
}
