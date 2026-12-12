/**
 * F17.14 — accueil du site vitrine (direction « la salle reliée » + coupon de
 * démonstration, choisie par Nygma le 12/12/2026). Preuves : captures réelles
 * de la boutique de démonstration ; prix : ceux saisis dans la console.
 */
import { useTranslation } from 'react-i18next';
import { formatMoney, type LicensedModule, type PublicOffers } from '@restokasa/shared';
import {
  ArrowRight,
  BedDouble,
  Check,
  ChefHat,
  Martini,
  MonitorSmartphone,
  Plus,
  QrCode,
  Smartphone,
  UtensilsCrossed,
  Wallet,
  type IconType,
} from '../components/icons';
import { useDownload, useOffers, useOnlineDemo } from './api';
import { DemoReceipt, Laptop, Phone, Tablet, Tag } from './parts';
import { CONTACT, DOWNLOAD_URL, SIGNUP_PATH } from './links';
import floor from './shots/floor.webp';
import kitchen from './shots/kitchen.webp';
import order from './shots/order.webp';
import qrAdmin from './shots/qr-admin.webp';
import qrMenu from './shots/qr-menu.webp';
import waiterOrder from './shots/waiter-order.webp';

const primaryCta =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-6 text-base font-extrabold text-on-accent shadow-[0_10px_24px_-10px_rgb(154_91_0/0.6)] transition hover:brightness-105 active:translate-y-px';
const secondaryCta =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-primary-ink px-6 text-base font-bold text-primary-ink transition hover:bg-surface';

export function Home() {
  return (
    <>
      <Hero />
      <Stations />
      <Modules />
      <CouponSection />
      <Pricing />
      <Faq />
    </>
  );
}

function Hero() {
  const { t } = useTranslation();
  return (
    <section className="relative mx-auto grid max-w-[1320px] gap-10 px-5 pt-8 pb-16 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-6 lg:pt-14 lg:pb-24">
      <div className="max-w-xl">
        <h1 className="text-[2.6rem] leading-[1.03] font-extrabold tracking-[-0.03em] text-primary-ink sm:text-6xl">
          {t('site.hero.title')}
        </h1>
        <p className="mt-5 text-lg leading-relaxed text-muted sm:text-xl">{t('site.hero.lead')}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a href={DOWNLOAD_URL} className={primaryCta} data-testid="site-hero-demo">
            {t('site.cta.demo')}
          </a>
          <a href={SIGNUP_PATH} className={secondaryCta} data-testid="site-hero-signup">
            {t('site.cta.signup')}
          </a>
        </div>
        <OnlineDemoLink className="mt-4" testId="site-hero-online" />
        <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm font-bold text-primary-ink">
          {(['currencies', 'mobileMoney', 'multi'] as const).map((k) => (
            <li key={k} className="flex items-center gap-2">
              <Check size={14} className="text-success-ink" aria-hidden="true" />
              {t(`site.hero.facts.${k}`)}
            </li>
          ))}
        </ul>
      </div>

      {/* La salle reliée : caisse, cuisine, menu QR et le ticket qui sort */}
      <div className="relative pb-10 sm:pb-24 lg:pb-28" data-testid="site-hero-devices">
        <Tag className="top-0 left-6 -translate-y-1/2">{t('site.devices.till')}</Tag>
        <Laptop src={order} alt={t('site.devices.tillAlt')} className="mr-[14%]" />
        <div className="absolute bottom-0 left-0 hidden w-[42%] sm:block">
          <Tag className="-top-3 left-4">{t('site.devices.kitchen')}</Tag>
          <Tablet src={kitchen} alt={t('site.devices.kitchenAlt')} />
        </div>
        <div className="absolute top-[22%] right-0 w-[24%] min-w-[110px]">
          <Tag className="-top-3 left-1/2 -translate-x-1/2 whitespace-nowrap">
            {t('site.devices.qr')}
          </Tag>
          <Phone src={qrMenu} alt={t('site.devices.qrAlt')} />
        </div>
        <DemoReceipt className="sv-print absolute right-[26%] -bottom-6 hidden w-[200px] sm:block lg:w-[220px]" />
      </div>
    </section>
  );
}

interface StationProps {
  id: string;
  icon: IconType;
  media: React.ReactNode;
  flip?: boolean;
}

function Station({ id, icon: Icon, media, flip = false }: StationProps) {
  const { t } = useTranslation();
  const points = t(`site.stations.${id}.points`, { returnObjects: true }) as string[];
  return (
    <div
      className={`grid items-center gap-8 lg:gap-16 ${flip ? 'lg:grid-cols-[7fr_5fr]' : 'lg:grid-cols-[5fr_7fr]'}`}
      data-testid={`site-station-${id}`}
    >
      <div className={flip ? 'lg:order-2' : ''}>
        <span className="inline-flex size-11 items-center justify-center rounded-xl bg-primary text-on-primary">
          <Icon size={20} aria-hidden="true" />
        </span>
        <h3 className="mt-4 text-3xl font-extrabold tracking-[-0.02em] text-primary-ink">
          {t(`site.stations.${id}.title`)}
        </h3>
        <p className="mt-3 max-w-[60ch] text-lg leading-relaxed text-muted">
          {t(`site.stations.${id}.text`)}
        </p>
        <ul className="mt-5 space-y-2">
          {points.map((p) => (
            <li key={p} className="flex gap-3 text-base text-ink">
              <Check size={16} className="mt-1 shrink-0 text-success-ink" aria-hidden="true" />
              {p}
            </li>
          ))}
        </ul>
      </div>
      <div className={flip ? 'lg:order-1' : ''}>{media}</div>
    </div>
  );
}

function Stations() {
  const { t } = useTranslation();
  return (
    <section id="fonctions" className="bg-page py-20 sm:py-28">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <h2 className="max-w-3xl text-4xl font-extrabold tracking-[-0.025em] text-primary-ink sm:text-5xl">
          {t('site.stations.title')}
        </h2>
        <p className="mt-4 max-w-[62ch] text-lg text-muted">{t('site.stations.lead')}</p>
        <div className="mt-16 space-y-24">
          <Station
            id="offline"
            icon={MonitorSmartphone}
            media={<Laptop src={floor} alt={t('site.stations.offline.alt')} />}
          />
          <Station
            id="kitchen"
            icon={ChefHat}
            flip
            media={<Tablet src={kitchen} alt={t('site.stations.kitchen.alt')} />}
          />
          <Station
            id="qr"
            icon={QrCode}
            media={
              <div className="relative">
                <Tablet src={qrAdmin} alt={t('site.stations.qr.altAdmin')} className="mr-[22%]" />
                <Phone
                  src={qrMenu}
                  alt={t('site.stations.qr.alt')}
                  className="absolute right-0 -bottom-8 w-[30%]"
                />
              </div>
            }
          />
          <Station
            id="waiter"
            icon={Smartphone}
            flip
            media={
              <div className="flex justify-center gap-6">
                <Phone
                  src={waiterOrder}
                  alt={t('site.stations.waiter.alt')}
                  className="w-[44%] max-w-[260px]"
                />
              </div>
            }
          />
          <Station
            id="money"
            icon={Wallet}
            media={
              <div className="flex justify-center">
                <DemoReceipt className="w-[260px] rotate-2" />
              </div>
            }
          />
        </div>
      </div>
    </section>
  );
}

const MODULE_ICONS: Record<LicensedModule, IconType> = {
  table: UtensilsCrossed,
  bar: Martini,
  stay: BedDouble,
};

function Modules() {
  const { t } = useTranslation();
  return (
    <section id="modules" className="py-20 sm:py-28">
      <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
        <h2 className="max-w-3xl text-4xl font-extrabold tracking-[-0.025em] text-primary-ink sm:text-5xl">
          {t('site.modules.title')}
        </h2>
        <p className="mt-4 max-w-[62ch] text-lg text-muted">{t('site.modules.lead')}</p>
        <div className="mt-12 divide-y divide-line border-y border-line">
          {(['table', 'bar', 'stay'] as const).map((m) => {
            const Icon = MODULE_ICONS[m];
            return (
              <div
                key={m}
                id={m}
                className="grid gap-4 py-8 md:grid-cols-[260px_1fr] md:gap-12"
                data-testid={`site-module-${m}`}
              >
                <h3 className="flex items-center gap-3 text-2xl font-extrabold text-primary-ink">
                  <Icon size={22} aria-hidden="true" />
                  {t(`site.modules.${m}.name`)}
                </h3>
                <div>
                  <p className="text-lg font-bold text-ink">{t(`site.modules.${m}.for`)}</p>
                  <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-muted">
                    {t(`site.modules.${m}.text`)}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** F17.15 — « Essayer en ligne, même sur téléphone », seulement si la démo en ligne tourne */
function OnlineDemoLink({ className = '', testId }: { className?: string; testId: string }) {
  const { t } = useTranslation();
  const demo = useOnlineDemo();
  if (!demo.data?.url) return null;
  return (
    <a
      href={demo.data.url}
      target="_blank"
      rel="noopener"
      className={`inline-flex min-h-10 items-center gap-2 font-bold text-primary-ink underline underline-offset-4 hover:no-underline ${className}`}
      data-testid={testId}
    >
      <Smartphone size={16} aria-hidden="true" />
      {t('site.cta.online')}
      <ArrowRight size={14} aria-hidden="true" />
    </a>
  );
}

function CouponSection() {
  const { t } = useTranslation();
  const download = useDownload();
  const size = download.data?.sizeBytes ? Math.round(download.data.sizeBytes / 1_000_000) : null;
  const steps = t('site.coupon.steps', { returnObjects: true }) as string[];
  return (
    <section id="demo" className="bg-page py-20 sm:py-28">
      <div className="mx-auto max-w-[1100px] px-5 sm:px-8">
        <h2 className="max-w-3xl text-4xl font-extrabold tracking-[-0.025em] text-primary-ink sm:text-5xl">
          {t('site.coupon.title')}
        </h2>
        <div
          className="mt-10 flex flex-col drop-shadow-[0_24px_30px_rgb(15_61_76/0.28)] md:flex-row"
          data-testid="site-coupon"
        >
          <div className="sv-coupon-main flex-1 rounded-t-2xl bg-[#0f3d4c] p-7 text-[#fbf9f4] sm:p-9 md:rounded-l-2xl md:rounded-tr-none">
            <p className="text-sm font-extrabold tracking-[0.1em] text-[#f2a33a] uppercase">
              {t('site.coupon.label')}
            </p>
            <p className="mt-3 text-3xl font-extrabold sm:text-4xl">{t('site.coupon.name')}</p>
            <p className="mt-3 max-w-[52ch] text-base text-[#cfe3e8]">{t('site.coupon.text')}</p>
            <ul className="mt-6 grid gap-2 text-sm text-[#cfe3e8] sm:grid-cols-2">
              {(t('site.coupon.includes', { returnObjects: true }) as string[]).map((i) => (
                <li key={i} className="flex items-center gap-2">
                  <Check size={14} className="text-[#f2a33a]" aria-hidden="true" />
                  {i}
                </li>
              ))}
            </ul>
          </div>
          <div className="sv-coupon-stub flex flex-col justify-between gap-6 rounded-b-2xl border-t-[3px] border-dashed border-[#0f3d4c] bg-[#f2a33a] p-7 text-[#0f3d4c] md:w-[300px] md:rounded-r-2xl md:rounded-bl-none md:border-t-0 md:border-l-[3px]">
            <div>
              <p className="text-3xl font-extrabold">{t('site.coupon.free')}</p>
              <p className="mt-1 text-sm font-bold">{t('site.coupon.freeNote')}</p>
            </div>
            <div className="flex flex-col gap-3">
              <a
                href={DOWNLOAD_URL}
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-[#0f3d4c] px-5 text-base font-extrabold text-white hover:bg-[#0b2f3b]"
                data-testid="site-coupon-download"
              >
                {t('site.cta.demo')}
              </a>
              <OnlineDemoLink className="justify-center text-sm" testId="site-coupon-online" />
              <p className="text-center text-xs font-bold" data-testid="site-download-info">
                {download.data?.available
                  ? t('site.coupon.version', { version: download.data.version, size })
                  : t('site.coupon.soon')}
              </p>
            </div>
          </div>
        </div>
        <ol className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s} className="flex gap-3">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-extrabold text-on-primary">
                {i + 1}
              </span>
              <span className="pt-1 text-base font-semibold text-ink">{s}</span>
            </li>
          ))}
        </ol>
        <a href={SIGNUP_PATH} className={`${secondaryCta} mt-10`}>
          {t('site.cta.signup')}
          <ArrowRight size={16} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}

function offerName(t: (k: string) => string, modules: LicensedModule[]) {
  return modules.map((m) => t(`site.modules.${m}.name`)).join(' + ');
}

function Pricing() {
  const { t, i18n } = useTranslation();
  const offers = useOffers();
  const list: PublicOffers['offers'] = offers.data?.offers ?? [];
  return (
    <section id="tarifs" className="py-20 sm:py-28">
      <div className="mx-auto max-w-[1100px] px-5 sm:px-8">
        <h2 className="text-4xl font-extrabold tracking-[-0.025em] text-primary-ink sm:text-5xl">
          {t('site.pricing.title')}
        </h2>
        <p className="mt-4 max-w-[62ch] text-lg text-muted">{t('site.pricing.lead')}</p>
        {offers.isPending ? (
          <p className="mt-10 text-muted">{t('site.pricing.loading')}</p>
        ) : list.length === 0 ? (
          <p
            className="mt-10 rounded-2xl border border-line bg-surface p-6 text-lg"
            data-testid="site-pricing-empty"
          >
            {t('site.pricing.empty')}
          </p>
        ) : (
          <div
            className="mt-10 overflow-hidden rounded-2xl border border-line bg-surface"
            data-testid="site-pricing"
          >
            {list.map((o) => (
              <div
                key={o.key}
                className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-line px-6 py-5 last:border-b-0"
                data-testid={`site-price-${o.key}`}
              >
                <div>
                  <p className="text-xl font-extrabold text-primary-ink">
                    {offerName(t, o.modules)}
                  </p>
                  {o.modules.length > 1 && (
                    <p className="text-sm text-accent-ink font-bold">{t('site.pricing.combo')}</p>
                  )}
                </div>
                <p className="text-right">
                  <span className="text-3xl font-extrabold text-ink">
                    {formatMoney(o.monthlyTtcCents, 'USD', i18n.language)}
                  </span>
                  <span className="text-muted"> {t('site.pricing.perMonth')}</span>
                  <span className="block text-sm text-muted">
                    {t('site.pricing.ht', {
                      amount: formatMoney(o.monthlyHtCents, 'USD', i18n.language),
                    })}
                  </span>
                  {o.yearlyTtcCents != null && (
                    <span className="block text-sm font-bold text-accent-ink">
                      {t('site.pricing.yearly', {
                        amount: formatMoney(o.yearlyTtcCents, 'USD', i18n.language),
                      })}
                    </span>
                  )}
                </p>
              </div>
            ))}
          </div>
        )}
        <p className="mt-4 text-sm text-muted">{t('site.pricing.note')}</p>
      </div>
    </section>
  );
}

function Faq() {
  const { t } = useTranslation();
  const items = t('site.faq.items', { returnObjects: true }) as Array<{ q: string; a: string }>;
  return (
    <section id="questions" className="bg-page py-20 sm:py-28">
      <div className="mx-auto grid max-w-[1100px] gap-10 px-5 sm:px-8 lg:grid-cols-[1fr_2fr]">
        <div>
          <h2 className="text-4xl font-extrabold tracking-[-0.025em] text-primary-ink sm:text-5xl">
            {t('site.faq.title')}
          </h2>
          <p className="mt-4 text-lg text-muted">{t('site.faq.lead')}</p>
          <p className="mt-6 text-base">
            <a
              href={CONTACT.whatsappUrl}
              className="font-bold text-primary-ink underline underline-offset-4"
            >
              WhatsApp {CONTACT.whatsapp}
            </a>
          </p>
        </div>
        <div className="divide-y divide-line border-y border-line">
          {items.map((i) => (
            <details key={i.q} className="group py-5">
              <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-4 text-lg font-bold text-ink">
                {i.q}
                <Plus
                  size={18}
                  className="shrink-0 text-primary-ink transition group-open:rotate-45"
                  aria-hidden="true"
                />
              </summary>
              <p className="mt-3 max-w-[65ch] text-base leading-relaxed text-muted">{i.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
