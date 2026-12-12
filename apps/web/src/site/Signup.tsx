/**
 * F17.14 — création du compte et de la boutique sur le site, puis
 * téléchargement de la version installable. La caisse se connecte ensuite
 * avec cet e-mail et ce mot de passe ; la fiche de la boutique y descend.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ACTIVITIES, type CloudSessionResponse } from '@restokasa/shared';
import { Check } from '../components/icons';
import { SiteError, useAuthOptions, useDownload, useGoogleSignup, useSignup } from './api';
import { DOWNLOAD_URL, PORTAL_PATH } from './links';

const input =
  'min-h-12 w-full rounded-xl border border-line-strong bg-surface px-4 text-base text-ink placeholder:text-muted focus:border-primary-ink focus:outline-none focus:ring-2 focus:ring-accent/50';

interface GoogleHint {
  token: string;
  email: string;
  name: string;
}

/** Ce que le retour de Google a mis dans l'adresse (#google=…&email=…) */
function readHash(): { google: GoogleHint | null; error: string | null } {
  if (typeof window === 'undefined') return { google: null, error: null };
  const h = new URLSearchParams(window.location.hash.slice(1));
  const token = h.get('google');
  return {
    google: token ? { token, email: h.get('email') ?? '', name: h.get('nom') ?? '' } : null,
    error: h.get('erreur'),
  };
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-bold text-ink">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

function GoogleMark() {
  return (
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
  );
}

export function Signup() {
  const { t } = useTranslation();
  const hash = useMemo(readHash, []);
  const auth = useAuthOptions();
  const signup = useSignup();
  const googleSignup = useGoogleSignup();
  const [done, setDone] = useState<CloudSessionResponse | null>(null);

  const [name, setName] = useState(hash.google?.name ?? '');
  const [email, setEmail] = useState(hash.google?.email ?? '');
  const [password, setPassword] = useState('');
  const [activity, setActivity] = useState<(typeof ACTIVITIES)[number]>('restaurant');
  const [shop, setShop] = useState('');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [taxId, setTaxId] = useState('');
  const [rccm, setRccm] = useState('');

  const pending = signup.isPending || googleSignup.isPending;
  const error = signup.error ?? googleSignup.error;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const profile = { city, phone, address, taxId, rccm };
    const onSuccess = (s: CloudSessionResponse) => {
      setDone(s);
      window.scrollTo({ top: 0 });
    };
    if (hash.google) {
      googleSignup.mutate(
        { googleToken: hash.google.token, password, activity, establishmentName: shop, profile },
        { onSuccess },
      );
    } else {
      signup.mutate(
        { name, email, password, activity, establishmentName: shop, profile },
        { onSuccess },
      );
    }
  };

  if (done) return <Done session={done} />;

  const errorCode = error instanceof SiteError ? error.code : error ? 'UNKNOWN' : hash.error;

  return (
    <section className="mx-auto grid max-w-[1100px] gap-12 px-5 py-12 sm:px-8 lg:grid-cols-[5fr_6fr] lg:py-20">
      <div>
        <h1 className="text-4xl leading-[1.05] font-extrabold tracking-[-0.025em] text-primary-ink sm:text-5xl">
          {t('site.signup.title')}
        </h1>
        <p className="mt-4 text-lg text-muted">{t('site.signup.lead')}</p>
        <ol className="mt-8 space-y-4">
          {(t('site.signup.steps', { returnObjects: true }) as string[]).map((s, i) => (
            <li key={s} className="flex gap-3">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-extrabold text-on-primary">
                {i + 1}
              </span>
              <span className="pt-1 text-base text-ink">{s}</span>
            </li>
          ))}
        </ol>
      </div>

      <form
        onSubmit={submit}
        className="rounded-2xl border border-line bg-surface p-6 shadow-[0_20px_40px_-24px_rgb(15_61_76/0.4)] sm:p-8"
        data-testid="site-signup-form"
      >
        {auth.data?.google && !hash.google && (
          <>
            <a
              href="/auth/google"
              className="flex min-h-12 items-center justify-center gap-3 rounded-xl border border-line-strong bg-surface text-base font-bold text-ink hover:bg-sunken"
              data-testid="site-google"
            >
              <GoogleMark />
              {t('site.signup.google')}
            </a>
            <p className="my-5 flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
              {t('site.signup.or')}
            </p>
          </>
        )}
        {hash.google && (
          <p
            className="mb-5 flex items-center gap-2 rounded-xl bg-success-soft p-3 text-sm text-success-ink"
            data-testid="site-google-ok"
          >
            <Check size={16} aria-hidden="true" />
            {t('site.signup.googleOk', { email: hash.google.email })}
          </p>
        )}

        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-lg font-extrabold text-primary-ink">
            {t('site.signup.you')}
          </legend>
          {!hash.google && (
            <>
              <Field label={t('site.signup.fields.name')}>
                <input
                  className={input}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  minLength={2}
                  maxLength={120}
                  autoComplete="name"
                  data-testid="signup-name"
                />
              </Field>
              <Field label={t('site.signup.fields.email')}>
                <input
                  className={input}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  data-testid="signup-email"
                />
              </Field>
            </>
          )}
          <div className="sm:col-span-2">
            <Field
              label={t(
                hash.google ? 'site.signup.fields.tillPassword' : 'site.signup.fields.password',
              )}
              hint={t('site.signup.passwordHint')}
            >
              <input
                className={input}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                maxLength={200}
                autoComplete="new-password"
                data-testid="signup-password"
              />
            </Field>
          </div>
        </fieldset>

        <fieldset className="mt-8 grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-lg font-extrabold text-primary-ink">
            {t('site.signup.shop')}
          </legend>
          <Field label={t('site.signup.fields.shop')}>
            <input
              className={input}
              value={shop}
              onChange={(e) => setShop(e.target.value)}
              required
              minLength={2}
              maxLength={120}
              data-testid="signup-shop"
            />
          </Field>
          <Field label={t('site.signup.fields.activity')}>
            <select
              className={input}
              value={activity}
              onChange={(e) => setActivity(e.target.value as (typeof ACTIVITIES)[number])}
              data-testid="signup-activity"
            >
              {ACTIVITIES.map((a) => (
                <option key={a} value={a}>
                  {t(`licence.activities.${a}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('site.signup.fields.city')}>
            <input
              className={input}
              value={city}
              onChange={(e) => setCity(e.target.value)}
              required
              maxLength={80}
              placeholder="Kinshasa"
              autoComplete="address-level2"
              data-testid="signup-city"
            />
          </Field>
          <Field label={t('site.signup.fields.phone')}>
            <input
              className={input}
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              maxLength={40}
              placeholder="+243 …"
              autoComplete="tel"
              data-testid="signup-phone"
            />
          </Field>
        </fieldset>

        <details className="mt-6 rounded-xl border border-line p-4">
          <summary className="cursor-pointer text-base font-bold text-primary-ink">
            {t('site.signup.more')}
          </summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label={t('site.signup.fields.address')}>
                <input
                  className={input}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  maxLength={200}
                  autoComplete="street-address"
                />
              </Field>
            </div>
            <Field label={t('site.signup.fields.taxId')}>
              <input
                className={input}
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                maxLength={60}
              />
            </Field>
            <Field label={t('site.signup.fields.rccm')}>
              <input
                className={input}
                value={rccm}
                onChange={(e) => setRccm(e.target.value)}
                maxLength={60}
              />
            </Field>
          </div>
        </details>

        {errorCode && (
          <p
            role="alert"
            className="mt-5 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink"
            data-testid="signup-error"
          >
            {t(`site.signup.errors.${errorCode}`, {
              defaultValue: t('site.signup.errors.UNKNOWN'),
            })}
          </p>
        )}
        <button
          type="submit"
          disabled={pending}
          className="mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-6 text-base font-extrabold text-on-accent shadow-[0_10px_24px_-10px_rgb(154_91_0/0.6)] hover:brightness-105 disabled:opacity-60"
          data-testid="signup-submit"
        >
          {pending ? t('site.signup.creating') : t('site.signup.submit')}
        </button>
        <p className="mt-4 text-center text-sm text-muted">
          {t('site.signup.already')}{' '}
          <a href={PORTAL_PATH} className="font-bold text-primary-ink underline underline-offset-4">
            {t('site.nav.login')}
          </a>
        </p>
      </form>
    </section>
  );
}

function Done({ session }: { session: CloudSessionResponse }) {
  const { t } = useTranslation();
  const download = useDownload();
  const shop = session.establishments[0]?.name ?? '';
  const size = download.data?.sizeBytes ? Math.round(download.data.sizeBytes / 1_000_000) : null;
  return (
    <section
      className="mx-auto max-w-[760px] px-5 py-14 sm:px-8 lg:py-20"
      data-testid="site-signup-done"
    >
      <p className="inline-flex items-center gap-2 rounded-full bg-success-soft px-3 py-1 text-sm font-bold text-success-ink">
        <Check size={14} aria-hidden="true" />
        {t('site.done.badge')}
      </p>
      <h1 className="mt-4 text-4xl leading-[1.05] font-extrabold tracking-[-0.025em] text-primary-ink sm:text-5xl">
        {t('site.done.title', { shop })}
      </h1>
      <p className="mt-4 text-lg text-muted">
        {t('site.done.lead', { email: session.account.email })}
      </p>
      <div className="mt-8 rounded-2xl border border-line bg-surface p-6 sm:p-8">
        <h2 className="text-2xl font-extrabold text-primary-ink">{t('site.done.downloadTitle')}</h2>
        <p className="mt-2 text-base text-muted">{t('site.done.downloadText')}</p>
        {download.data?.available ? (
          <a
            href={DOWNLOAD_URL}
            className="mt-5 inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-6 text-base font-extrabold text-on-accent hover:brightness-105"
            data-testid="site-done-download"
          >
            {t('site.done.download', { version: download.data.version, size })}
          </a>
        ) : (
          <p className="mt-5 rounded-xl bg-sunken p-3 text-sm" data-testid="site-done-soon">
            {t('site.coupon.soon')}
          </p>
        )}
        <ol className="mt-8 space-y-3 border-t border-line pt-6">
          {(t('site.done.steps', { returnObjects: true }) as string[]).map((s, i) => (
            <li key={s} className="flex gap-3 text-base text-ink">
              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-extrabold text-on-primary">
                {i + 1}
              </span>
              <span className="pt-0.5">{s}</span>
            </li>
          ))}
        </ol>
      </div>
      <a
        href={PORTAL_PATH}
        className="mt-6 inline-flex min-h-12 items-center font-bold text-primary-ink underline underline-offset-4"
        data-testid="site-done-portal"
      >
        {t('site.done.portal')}
      </a>
    </section>
  );
}
