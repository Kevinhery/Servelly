/**
 * F17.14 — création du compte et de la boutique sur le site, en trois étapes
 * (vous, votre boutique, derniers détails), puis téléchargement de la version
 * installable. La caisse se connecte ensuite avec cet e-mail et ce mot de
 * passe ; la fiche de la boutique y descend.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ACTIVITIES,
  PASSWORD_MIN_LENGTH,
  passwordProblem,
  type CloudSessionResponse,
  type PasswordProblem,
} from '@restokasa/shared';
import {
  AuthCard,
  AuthError,
  AuthScene,
  AuthSubmit,
  ChoiceChips,
  GoogleButton,
  OrLine,
  PasswordInput,
  PillInput,
} from '../components/auth';
import {
  Check,
  ChevronLeft,
  Download,
  IdCard,
  Mail,
  MapPin,
  Phone,
  Store,
  User,
} from '../components/icons';
import { SiteError, useAuthOptions, useDownload, useGoogleSignup, useSignup } from './api';
import { DOWNLOAD_URL, PORTAL_PATH } from './links';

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

type Step = 1 | 2 | 3;
type Activity = (typeof ACTIVITIES)[number];

/** Erreurs qui concernent l'étape 1 (e-mail, Google) : on y revient */
const STEP1_ERRORS = new Set(['EMAIL_TAKEN', 'GOOGLE_EXPIRED', 'ACCOUNT_BLOCKED', 'WEAK_PASSWORD']);

export function Signup() {
  const { t } = useTranslation();
  const hash = useMemo(readHash, []);
  const auth = useAuthOptions();
  const signup = useSignup();
  const googleSignup = useGoogleSignup();
  const [done, setDone] = useState<CloudSessionResponse | null>(null);
  const [step, setStep] = useState<Step>(1);

  const [name, setName] = useState(hash.google?.name ?? '');
  const [email, setEmail] = useState(hash.google?.email ?? '');
  const [password, setPassword] = useState('');
  // Sécurité, lot 2 — mot de passe vérifié avant de passer à l'étape suivante
  const [weak, setWeak] = useState<PasswordProblem | null>(null);
  const [activity, setActivity] = useState<Activity>('restaurant');
  const [shop, setShop] = useState('');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [taxId, setTaxId] = useState('');
  const [rccm, setRccm] = useState('');

  const pending = signup.isPending || googleSignup.isPending;
  const error = signup.error ?? googleSignup.error;
  const errorCode = error instanceof SiteError ? error.code : error ? 'UNKNOWN' : hash.error;
  const errorText = weak
    ? t(`auth.passwordProblems.${weak}`, { min: PASSWORD_MIN_LENGTH })
    : errorCode
      ? t(`site.signup.errors.${errorCode}`, { defaultValue: t('site.signup.errors.UNKNOWN') })
      : null;
  // Une erreur s'affiche à l'étape qu'elle concerne
  const errorStep: Step = weak || (errorCode && STEP1_ERRORS.has(errorCode)) ? 1 : 3;

  const next = (e: FormEvent) => {
    e.preventDefault();
    signup.reset();
    googleSignup.reset();
    if (step === 1) {
      const problem = passwordProblem(password, { email: hash.google?.email ?? email, name });
      setWeak(problem);
      if (!problem) setStep(2);
    } else if (step === 2) setStep(3);
    else create();
  };

  const create = () => {
    const profile = { city, phone, address, taxId, rccm };
    const onSuccess = (s: CloudSessionResponse) => {
      setDone(s);
      window.scrollTo({ top: 0 });
    };
    const onError = (err: unknown) => {
      if (err instanceof SiteError && STEP1_ERRORS.has(err.code)) setStep(1);
    };
    if (hash.google) {
      googleSignup.mutate(
        { googleToken: hash.google.token, password, activity, establishmentName: shop, profile },
        { onSuccess, onError },
      );
    } else {
      signup.mutate(
        { name, email, password, activity, establishmentName: shop, profile },
        { onSuccess, onError },
      );
    }
  };

  if (done) return <Done session={done} />;

  const titles: Record<Step, string> = {
    1: t('site.signup.step1.title'),
    2: t('site.signup.step2.title'),
    3: t('site.signup.step3.title'),
  };
  const leads: Record<Step, string> = {
    1: t('site.signup.step1.lead'),
    2: t('site.signup.step2.lead'),
    3: t('site.signup.step3.lead'),
  };

  return (
    <AuthScene testId="site-signup">
      <AuthCard
        title={titles[step]}
        lead={leads[step]}
        top={<Stepper step={step} onBack={step > 1 ? () => setStep((step - 1) as Step) : null} />}
      >
        <form onSubmit={next} className="flex flex-col gap-3.5" data-testid="site-signup-form">
          {step === 1 && (
            <>
              {auth.data?.google && !hash.google && (
                <>
                  <GoogleButton
                    href="/auth/google"
                    label={t('site.signup.google')}
                    testId="site-google"
                  />
                  <OrLine>{t('site.signup.or')}</OrLine>
                </>
              )}
              {hash.google ? (
                <p
                  className="flex items-center gap-2 rounded-2xl bg-success-soft p-3 text-sm text-success-ink"
                  data-testid="site-google-ok"
                >
                  <Check size={16} aria-hidden="true" />
                  {t('site.signup.googleOk', { email: hash.google.email })}
                </p>
              ) : (
                <>
                  <PillInput
                    icon={<User size={15} />}
                    label={t('site.signup.fields.name')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    minLength={2}
                    maxLength={120}
                    autoComplete="name"
                    data-testid="signup-name"
                  />
                  <PillInput
                    icon={<Mail size={15} />}
                    label={t('site.signup.fields.email')}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    data-testid="signup-email"
                  />
                </>
              )}
              <PasswordInput
                label={t(
                  hash.google ? 'site.signup.fields.tillPassword' : 'site.signup.fields.password',
                )}
                hint={t('site.signup.passwordHint')}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setWeak(null);
                }}
                required
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={200}
                autoComplete="new-password"
                data-testid="signup-password"
              />
            </>
          )}

          {step === 2 && (
            <>
              <PillInput
                icon={<Store size={15} />}
                label={t('site.signup.fields.shop')}
                value={shop}
                onChange={(e) => setShop(e.target.value)}
                required
                minLength={2}
                maxLength={120}
                autoFocus
                data-testid="signup-shop"
              />
              <PillInput
                icon={<MapPin size={15} />}
                label={t('site.signup.fields.city')}
                placeholder={t('site.signup.fields.cityPlaceholder')}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                required
                maxLength={80}
                autoComplete="address-level2"
                data-testid="signup-city"
              />
              <PillInput
                icon={<Phone size={15} />}
                label={t('site.signup.fields.phone')}
                placeholder={t('site.signup.fields.phonePlaceholder')}
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                maxLength={40}
                autoComplete="tel"
                data-testid="signup-phone"
              />
              <div className="mt-2">
                <ChoiceChips<Activity>
                  label={t('site.signup.fields.activity')}
                  value={activity}
                  onChange={setActivity}
                  options={ACTIVITIES.map((a) => ({
                    value: a,
                    label: t(`site.signup.activities.${a}`),
                  }))}
                  testId="signup-activity"
                />
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <PillInput
                icon={<MapPin size={15} />}
                label={t('site.signup.fields.address')}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                maxLength={200}
                autoComplete="street-address"
                autoFocus
                data-testid="signup-address"
              />
              <PillInput
                icon={<IdCard size={15} />}
                label={t('site.signup.fields.taxId')}
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                maxLength={60}
                data-testid="signup-taxid"
              />
              <PillInput
                icon={<IdCard size={15} />}
                label={t('site.signup.fields.rccm')}
                value={rccm}
                onChange={(e) => setRccm(e.target.value)}
                maxLength={60}
                data-testid="signup-rccm"
              />
              <dl
                className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-2xl border border-line px-5 py-4 text-sm"
                data-testid="signup-recap"
              >
                <dt className="text-muted">{t('site.signup.recap.account')}</dt>
                <dd className="truncate font-bold text-ink">
                  {hash.google ? hash.google.email : email}
                </dd>
                <dt className="text-muted">{t('site.signup.recap.shop')}</dt>
                <dd className="truncate font-bold text-ink">
                  {shop} · {t(`site.signup.activities.${activity}`)}
                </dd>
                <dt className="text-muted">{t('site.signup.recap.where')}</dt>
                <dd className="truncate font-bold text-ink">
                  {city} · {phone}
                </dd>
              </dl>
            </>
          )}

          {errorText && errorStep === step && (
            <AuthError testId="signup-error">{errorText}</AuthError>
          )}

          <div className="mt-2">
            <AuthSubmit pending={pending} testId={step === 3 ? 'signup-submit' : 'signup-next'}>
              {step === 3
                ? pending
                  ? t('site.signup.creating')
                  : t('site.signup.submit')
                : t('site.signup.next')}
            </AuthSubmit>
          </div>
          <p className="text-center text-sm text-muted">
            {t('site.signup.already')}{' '}
            <a
              href={PORTAL_PATH}
              className="font-bold text-primary-ink underline underline-offset-4"
            >
              {t('site.nav.login')}
            </a>
          </p>
        </form>
      </AuthCard>
    </AuthScene>
  );
}

/** Étape 1, 2, 3 : trois segments et le bouton pour revenir */
function Stepper({ step, onBack }: { step: Step; onBack: (() => void) | null }) {
  const { t } = useTranslation();
  return (
    <div className="mb-5 flex items-center gap-3" data-testid="signup-stepper" data-step={step}>
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label={t('site.signup.back')}
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-line text-primary-ink hover:bg-sunken"
          data-testid="signup-back"
        >
          <ChevronLeft size={14} aria-hidden="true" />
        </button>
      ) : (
        <span className="size-10 shrink-0" aria-hidden="true" />
      )}
      <div className="flex flex-1 flex-col items-center gap-1.5">
        <div className="flex w-full max-w-[180px] gap-1.5" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span
              key={n}
              className={`h-1.5 flex-1 rounded-full ${n <= step ? 'bg-accent' : 'bg-line'}`}
            />
          ))}
        </div>
        <p className="text-xs font-bold text-muted">
          {t('site.signup.stepOf', { step, total: 3 })}
        </p>
      </div>
      <span className="size-10 shrink-0" aria-hidden="true" />
    </div>
  );
}

function Done({ session }: { session: CloudSessionResponse }) {
  const { t } = useTranslation();
  const download = useDownload();
  const shop = session.establishments[0]?.name ?? '';
  const size = download.data?.sizeBytes ? Math.round(download.data.sizeBytes / 1_000_000) : null;
  return (
    <AuthScene testId="site-signup-done">
      <AuthCard
        top={
          <p className="mb-4 flex justify-center">
            <span className="inline-flex items-center gap-2 rounded-full bg-success-soft px-3 py-1 text-sm font-bold text-success-ink">
              <Check size={14} aria-hidden="true" />
              {t('site.done.badge')}
            </span>
          </p>
        }
        title={t('site.done.title', { shop })}
        lead={t('site.done.lead', { email: session.account.email })}
      >
        {download.data?.available ? (
          <a
            href={DOWNLOAD_URL}
            className="inline-flex min-h-[52px] w-full items-center justify-center gap-3 rounded-full bg-accent px-6 text-[0.95rem] font-extrabold text-on-accent shadow-[0_14px_28px_-16px_rgb(154_91_0/0.8)] hover:brightness-105"
            data-testid="site-done-download"
          >
            <Download size={16} aria-hidden="true" />
            {t('site.done.download', { version: download.data.version, size })}
          </a>
        ) : (
          <p className="rounded-2xl bg-sunken p-3 text-center text-sm" data-testid="site-done-soon">
            {t('site.coupon.soon')}
          </p>
        )}
        <ol className="mt-6 space-y-3 border-t border-line pt-5">
          {(t('site.done.steps', { returnObjects: true }) as string[]).map((s, i) => (
            <li key={s} className="flex gap-3 text-sm text-ink">
              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-extrabold text-on-primary">
                {i + 1}
              </span>
              <span className="pt-1">{s}</span>
            </li>
          ))}
        </ol>
        <p className="mt-6 text-center">
          <a
            href={PORTAL_PATH}
            className="text-sm font-bold text-primary-ink underline underline-offset-4"
            data-testid="site-done-portal"
          >
            {t('site.done.portal')}
          </a>
        </p>
      </AuthCard>
    </AuthScene>
  );
}
