/**
 * E17 — portail en ligne du titulaire (F17.2, F17.5, F17.6 ; règles 1 à 7
 * validées par Nygma). Connexion par e-mail et mot de passe du compte, puis
 * trois onglets : établissements (postes, envois, Z), tableau de bord et
 * abonnements. Tout est en lecture seule, sauf l'ajout d'un établissement et
 * le retrait d'un poste. F17.12 : un établissement créé ici reste « en attente
 * d'activation » jusqu'au coupon émis par Servelly (envoyé par SMS, jamais
 * affiché dans le portail).
 */
import {
  BarChart3,
  Building2,
  ChevronLeft,
  CreditCard,
  LogOut,
  MonitorSmartphone,
  Plus,
  Printer,
  Receipt,
  ShieldCheck,
  Download,
  Mail,
  MonitorSmartphone as Monitor,
  Smartphone,
  Sparkles,
  Store,
  Messages,
} from '../components/icons';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  PASSWORD_MIN_LENGTH,
  SECURITY_REPORT_CHANNELS,
  passwordProblem,
  formatMoney,
  LICENSED_MODULES,
  SUBSCRIPTION_MONTHS,
  type LicensedModule,
  type PortalPayment,
  type PortalDashboard,
  type PortalEstablishment,
  type PortalOverview,
  billingComplete,
  billingDetailsSchema,
  type BillingDetails,
} from '@restokasa/shared';
import { Logo } from '../brand/Logo';
import { ChatHeader, Composer, MessageList, ThreadRow } from '../support/Conversation';
import {
  AuthCard,
  AuthError,
  AuthScene,
  AuthSubmit,
  GoogleButton,
  OrLine,
  PasswordInput,
  PillInput,
} from '../components/auth';
import { useAuthOptions, useDownloads, useOnlineDemo } from '../site/api';
import {
  Field,
  Modal,
  cardCls,
  dangerBtn,
  inputCls,
  primaryBtn,
  secondaryBtn,
} from '../catalog/ui';
import { AreaChart, BarChart, Donut } from '../components/charts';
import { formatRate } from '../payments/format';
import {
  PortalError,
  openInvoicePdf,
  useAddEstablishment,
  useInvoices,
  useCoupons,
  useSupportThreads,
  useSupportThread,
  useCreateThread,
  useReplyThread,
  loadAttachment,
  useCancelPayment,
  useDeclarePayment,
  usePaymentQuote,
  usePayments,
  useDashboard,
  useLogin,
  useLogout,
  useOverview,
  useForgotPassword,
  useLoginEvents,
  useReportSuspicious,
  useResendVerification,
  useResetPassword,
  useTotpSetup,
  useEnableTotp,
  useDisableTotp,
  useMfaLogin,
  useRevokeSession,
  useSessions,
  useVerifyEmail,
  useRevokeStation,
  useSaveBilling,
  useSetPhrase,
  useSignedIn,
  useZDetail,
  useZList,
} from './api';

type PerCurrency = { CDF: number; USD: number };
type Tab =
  | 'downloads'
  | 'establishments'
  | 'dashboard'
  | 'subscriptions'
  | 'messages'
  | 'invoices'
  | 'security';

function useFormat() {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return {
    locale,
    one: (amount: number, currency: 'CDF' | 'USD') => formatMoney(amount, currency, locale),
    both: (v: PerCurrency) =>
      `${formatMoney(v.CDF, 'CDF', locale)} · ${formatMoney(v.USD, 'USD', locale)}`,
    date: (iso: string) =>
      new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    dateTime: (iso: string) =>
      new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
  };
}

function useErrorMessage() {
  const { t } = useTranslation();
  return (err: unknown) => {
    const code = err instanceof PortalError ? err.code : 'INTERNAL';
    return t(`portal.errors.${code}`, { defaultValue: t('portal.errors.INTERNAL') });
  };
}

/**
 * Sécurité, lot 2 — lien reçu par e-mail : « #token=… » lu une fois, puis
 * effacé de la barre d'adresse (jamais envoyé dans l'adresse au serveur).
 */
function readLinkToken(): string {
  const m = /^#token=([\w-]+)$/.exec(window.location.hash);
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
  return m?.[1] ?? '';
}
const backToPortal = () => window.history.replaceState(null, '', '/portal');

/** Lot 2 bis — connexion Google d'un compte protégé : « #mfa=… » lu une fois */
function readMfaChallenge(): string {
  const m = /^#mfa=([\w-]+)$/.exec(window.location.hash);
  if (m) window.history.replaceState(null, '', window.location.pathname);
  return m?.[1] ?? '';
}

/** Lot 2 bis — le serveur a demandé le code à 6 chiffres */
const needsCode = (err: unknown) =>
  err instanceof PortalError && ['TOTP_REQUIRED', 'INVALID_CODE'].includes(err.code);

/** Champ du code à 6 chiffres (ou code de secours) */
function CodeField({
  value,
  onChange,
  testId,
}: {
  value: string;
  onChange: (v: string) => void;
  testId: string;
}) {
  const { t } = useTranslation();
  return (
    <>
      <PillInput
        icon={<ShieldCheck size={15} />}
        label={t('portal.totp.code')}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={11}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        autoFocus
        data-testid={testId}
      />
      <p className="-mt-1 text-xs text-muted">{t('portal.totp.codeHelp')}</p>
    </>
  );
}

/** Lot 2 bis — fin de la connexion Google : le code de l'application */
function MfaLogin({ challenge, onCancel }: { challenge: string; onCancel: () => void }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const mfa = useMfaLogin();
  const [code, setCode] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    mfa.mutate({ challenge, code: code.trim() });
  };
  return (
    <AuthScene testId="portal-mfa-page">
      <AuthCard title={t('portal.totp.loginTitle')} lead={t('portal.totp.loginLead')}>
        <form onSubmit={submit} className="flex flex-col gap-3.5" data-testid="portal-mfa">
          <CodeField value={code} onChange={setCode} testId="portal-mfa-code" />
          {mfa.isError && <AuthError>{errorMessage(mfa.error)}</AuthError>}
          <div className="mt-2">
            <AuthSubmit pending={mfa.isPending} testId="portal-mfa-submit">
              {t('portal.login.submit')}
            </AuthSubmit>
          </div>
        </form>
        <p className="mt-4 text-center text-sm">
          <button
            type="button"
            className="font-bold text-primary-ink underline underline-offset-4"
            onClick={onCancel}
          >
            {t('portal.reset.backToLogin')}
          </button>
        </p>
      </AuthCard>
    </AuthScene>
  );
}

export function PortalApp() {
  const signedIn = useSignedIn();
  const [path, setPath] = useState(() => window.location.pathname);
  const [challenge, setChallenge] = useState(readMfaChallenge);
  const done = () => {
    backToPortal();
    setPath('/portal');
  };
  if (path.startsWith('/portal/nouveau-mot-de-passe')) return <ResetPassword onDone={done} />;
  if (path.startsWith('/portal/verifier')) return <VerifyEmail onDone={done} />;
  if (challenge && !signedIn)
    return <MfaLogin challenge={challenge} onCancel={() => setChallenge('')} />;
  return signedIn ? <Shell /> : <Login />;
}

/** Sécurité, lot 2 — choisir un nouveau mot de passe avec le lien reçu */
function ResetPassword({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const reset = useResetPassword();
  const [token] = useState(readLinkToken);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [askCode, setAskCode] = useState(false);
  if (needsCode(reset.error) && !askCode) setAskCode(true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const weak = passwordProblem(password);
    if (weak) return setProblem(t(`auth.passwordProblems.${weak}`, { min: PASSWORD_MIN_LENGTH }));
    if (password !== confirm) return setProblem(t('auth.passwordsDiffer'));
    setProblem(null);
    reset.mutate(
      { token, password, ...(askCode && code ? { code: code.trim() } : {}) },
      { onSuccess: onDone },
    );
  };
  return (
    <AuthScene testId="portal-reset-page">
      <AuthCard title={t('portal.reset.title')} lead={t('portal.reset.lead')}>
        {!token ? (
          <AuthError>{t('portal.errors.LINK_EXPIRED')}</AuthError>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3.5" data-testid="portal-reset">
            <PasswordInput
              label={t('portal.reset.password')}
              hint={t('auth.passwordRule', { min: PASSWORD_MIN_LENGTH })}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={PASSWORD_MIN_LENGTH}
              data-testid="portal-reset-password"
            />
            <PasswordInput
              label={t('portal.reset.confirm')}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              data-testid="portal-reset-confirm"
            />
            {askCode && <CodeField value={code} onChange={setCode} testId="portal-reset-code" />}
            {(problem ?? reset.isError) && (
              <AuthError>{problem ?? errorMessage(reset.error)}</AuthError>
            )}
            <div className="mt-2">
              <AuthSubmit pending={reset.isPending} testId="portal-reset-submit">
                {t('portal.reset.submit')}
              </AuthSubmit>
            </div>
          </form>
        )}
        <p className="mt-4 text-center text-sm">
          <button
            type="button"
            className="font-bold text-primary-ink underline underline-offset-4"
            onClick={onDone}
          >
            {t('portal.reset.backToLogin')}
          </button>
        </p>
      </AuthCard>
    </AuthScene>
  );
}

/** Sécurité, lot 2 — confirmation de l'adresse e-mail par le lien reçu */
function VerifyEmail({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const verify = useVerifyEmail();
  const [token] = useState(readLinkToken);
  const started = useRef(false);
  const { mutate } = verify;
  useEffect(() => {
    // Une seule fois, même si React monte deux fois la page en développement
    if (started.current || !token) return;
    started.current = true;
    mutate(token);
  }, [mutate, token]);
  return (
    <AuthScene testId="portal-verify-page">
      <AuthCard title={t('portal.verify.title')}>
        <div className="flex flex-col gap-4" data-testid="portal-verify">
          {verify.isPending && <p className="text-sm text-muted">{t('portal.verify.checking')}</p>}
          {verify.isSuccess && (
            <p className="text-sm font-semibold text-success-ink" data-testid="portal-verify-ok">
              {t('portal.verify.ok')}
            </p>
          )}
          {(!token || verify.isError) && (
            <AuthError>
              {token ? errorMessage(verify.error) : t('portal.errors.LINK_EXPIRED')}
            </AuthError>
          )}
          <AuthSubmit onClick={onDone} testId="portal-verify-continue">
            {t('portal.verify.continue')}
          </AuthSubmit>
        </div>
      </AuthCard>
    </AuthScene>
  );
}

/** Sécurité, lot 2 — mot de passe oublié : un lien part par e-mail */
function ForgotPassword({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const forgot = useForgotPassword();
  const [email, setEmail] = useState(initialEmail);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    forgot.mutate(email.trim());
  };
  return (
    <AuthCard title={t('portal.forgot.title')} lead={t('portal.forgot.lead')}>
      {forgot.isSuccess ? (
        <p className="rounded-2xl bg-accent-soft p-4 text-sm" data-testid="portal-forgot-sent">
          {t('portal.forgot.sent', { email: email.trim() })}
        </p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3.5" data-testid="portal-forgot">
          <PillInput
            icon={<Mail size={15} />}
            label={t('portal.login.email')}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            data-testid="portal-forgot-email"
          />
          {forgot.isError && <AuthError>{errorMessage(forgot.error)}</AuthError>}
          <div className="mt-2">
            <AuthSubmit pending={forgot.isPending} testId="portal-forgot-submit">
              {t('portal.forgot.submit')}
            </AuthSubmit>
          </div>
        </form>
      )}
      <p className="mt-4 text-center text-sm">
        <button
          type="button"
          className="font-bold text-primary-ink underline underline-offset-4"
          onClick={onBack}
          data-testid="portal-forgot-back"
        >
          {t('portal.reset.backToLogin')}
        </button>
      </p>
    </AuthCard>
  );
}

function Login() {
  const { t } = useTranslation();
  const login = useLogin();
  const auth = useAuthOptions();
  const errorMessage = useErrorMessage();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [forgotten, setForgotten] = useState(false);
  const [code, setCode] = useState('');
  const [askCode, setAskCode] = useState(false);
  if (needsCode(login.error) && !askCode) setAskCode(true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({
      email: email.trim(),
      password,
      ...(askCode && code ? { code: code.trim() } : {}),
    });
  };
  if (forgotten)
    return (
      <AuthScene testId="portal-login-page">
        <ForgotPassword initialEmail={email} onBack={() => setForgotten(false)} />
      </AuthScene>
    );
  return (
    <AuthScene testId="portal-login-page">
      <AuthCard title={t('portal.login.title')} lead={t('portal.login.hint')}>
        {auth.data?.google && (
          <>
            <GoogleButton
              href="/auth/google"
              label={t('portal.login.google')}
              testId="portal-google"
            />
            <OrLine>{t('portal.login.or')}</OrLine>
          </>
        )}
        <form onSubmit={submit} className="flex flex-col gap-3.5" data-testid="portal-login">
          <PillInput
            icon={<Mail size={15} />}
            label={t('portal.login.email')}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            data-testid="portal-email"
          />
          <PasswordInput
            label={t('portal.login.password')}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            data-testid="portal-password"
          />
          {askCode && <CodeField value={code} onChange={setCode} testId="portal-code" />}
          <button
            type="button"
            className="-mt-1 self-end text-sm font-semibold text-primary-ink underline underline-offset-4"
            onClick={() => setForgotten(true)}
            data-testid="portal-forgot-link"
          >
            {t('portal.forgot.link')}
          </button>
          {login.isError &&
            !(login.error instanceof PortalError && login.error.code === 'TOTP_REQUIRED') && (
              <AuthError>{errorMessage(login.error)}</AuthError>
            )}
          <div className="mt-2">
            <AuthSubmit pending={login.isPending} testId="portal-login-submit">
              {t('portal.login.submit')}
            </AuthSubmit>
          </div>
          <p className="text-center text-sm text-muted">
            {t('auth.noAccount')}{' '}
            <a
              href="/creer-mon-compte"
              className="font-bold text-primary-ink underline underline-offset-4"
            >
              {t('auth.createAccount')}
            </a>
          </p>
        </form>
      </AuthCard>
    </AuthScene>
  );
}

/**
 * F17.14 — téléchargements, dans l'ordre où on les utilise : la démo d'abord
 * (l'installateur Windows démarre en mode démo, sans compte ni Internet),
 * puis le passage à sa boutique, puis l'application des serveurs (Android).
 */
function Downloads({ overview }: { overview: PortalOverview }) {
  const { t } = useTranslation();
  const dl = useDownloads();
  const online = useOnlineDemo();
  const mb = (n: number | null) => (n ? Math.round(n / 1_000_000) : null);
  const shop = overview.establishments[0]?.name ?? '';
  const win = dl.data?.windows;
  const apk = dl.data?.android;
  const big =
    'inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 text-base font-bold';
  const soon = (
    <p className="rounded-xl bg-sunken px-4 py-3 text-sm text-muted">
      {t('portal.downloads.soon')}
    </p>
  );
  return (
    <section className="flex flex-col gap-4" data-testid="portal-downloads">
      <div>
        <h2 className="text-2xl font-extrabold text-primary-ink">{t('portal.downloads.title')}</h2>
        <p className="text-muted">{t('portal.downloads.lead')}</p>
      </div>
      <ol className="grid gap-4 lg:grid-cols-3">
        {/* 1. La démo d'abord */}
        <li
          className="flex flex-col gap-3 rounded-3xl border-2 border-accent bg-accent-soft/40 p-5"
          data-testid="portal-download-demo"
        >
          <StepHead n={1} icon={<Sparkles size={20} aria-hidden="true" />}>
            {t('portal.downloads.demo.title')}
          </StepHead>
          <p className="flex-1 text-sm">{t('portal.downloads.demo.text')}</p>
          {win?.available ? (
            <a
              href={win.url ?? '#'}
              className={`${big} bg-accent text-on-accent hover:brightness-105`}
              data-testid="portal-download-windows"
            >
              <Download size={16} aria-hidden="true" />
              {t('portal.downloads.demo.button')}
            </a>
          ) : (
            soon
          )}
          {win?.available && (
            <p className="text-center text-xs text-muted">
              {t('portal.downloads.version', { version: win.version, size: mb(win.sizeBytes) })}
            </p>
          )}
          {online.data?.url && (
            <a
              href={online.data.url}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-10 items-center justify-center gap-2 text-sm font-bold text-primary-ink underline underline-offset-4"
              data-testid="portal-demo-online"
            >
              <Smartphone size={16} aria-hidden="true" />
              {t('portal.downloads.demo.online')}
            </a>
          )}
          <p className="text-xs text-muted">{t('portal.downloads.demo.note')}</p>
        </li>
        {/* 2. Sa vraie boutique */}
        <li className={`${cardCls} flex flex-col gap-3 p-5`} data-testid="portal-download-activate">
          <StepHead n={2} icon={<Store size={20} aria-hidden="true" />}>
            {t('portal.downloads.activate.title')}
          </StepHead>
          <p className="text-sm">{t('portal.downloads.activate.text', { shop })}</p>
          <p className="rounded-xl bg-sunken px-4 py-3 text-sm">
            {t('portal.downloads.activate.with')}{' '}
            <strong className="break-all">{overview.account.email}</strong>
          </p>
          <p className="text-xs text-muted">{t('portal.downloads.activate.note')}</p>
        </li>
        {/* 3. Les téléphones des serveurs */}
        <li className={`${cardCls} flex flex-col gap-3 p-5`} data-testid="portal-download-android">
          <StepHead n={3} icon={<Smartphone size={20} aria-hidden="true" />}>
            {t('portal.downloads.android.title')}
          </StepHead>
          <p className="flex-1 text-sm">{t('portal.downloads.android.text')}</p>
          {apk?.available ? (
            <a
              href={apk.url ?? '#'}
              className={`${big} bg-primary text-on-primary hover:bg-primary-hover`}
              data-testid="portal-download-apk"
            >
              <Download size={16} aria-hidden="true" />
              {t('portal.downloads.android.button', {
                version: apk.version,
                size: mb(apk.sizeBytes),
              })}
            </a>
          ) : (
            soon
          )}
          {apk?.available && (
            <p className="text-center text-xs text-muted">
              {t('portal.downloads.version', { version: apk.version, size: mb(apk.sizeBytes) })}
            </p>
          )}
          {apk?.debug && (
            <p className="text-xs font-semibold text-accent-ink" data-testid="portal-apk-debug">
              {t('portal.downloads.android.debug')}
            </p>
          )}
          <p className="text-xs text-muted">{t('portal.downloads.android.note')}</p>
        </li>
      </ol>
      <p className="flex items-center gap-2 text-sm text-muted">
        <Monitor size={16} aria-hidden="true" />
        {t('portal.downloads.requirements')}
      </p>
    </section>
  );
}

function StepHead({ n, icon, children }: { n: number; icon: ReactNode; children: ReactNode }) {
  return (
    <h3 className="flex items-center gap-3 text-lg font-extrabold text-primary-ink">
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
        {icon}
      </span>
      <span>
        <span className="sr-only">{n}. </span>
        {children}
      </span>
    </h3>
  );
}

function Shell() {
  const { t } = useTranslation();
  const { data, isError, error } = useOverview();
  const logout = useLogout();
  const errorMessage = useErrorMessage();
  const [chosen, setTab] = useState<Tab | null>(null);
  // Tant qu'aucune caisse n'est reliée, on commence par « Télécharger » (démo d'abord)
  const hasStation = data?.establishments.some((e) => e.stations.some((s) => !s.revokedAt));
  const tab: Tab = chosen ?? (data && !hasStation ? 'downloads' : 'establishments');
  // Lot 2 — réponses de Servelly pas encore lues
  const support = useSupportThreads();
  const unread = support.data?.threads.filter((x) => x.unread).length ?? 0;
  const tabs: { id: Tab; icon: ReactNode }[] = [
    { id: 'downloads', icon: <Download size={18} aria-hidden="true" /> },
    { id: 'establishments', icon: <Building2 size={18} aria-hidden="true" /> },
    { id: 'dashboard', icon: <BarChart3 size={18} aria-hidden="true" /> },
    { id: 'subscriptions', icon: <CreditCard size={18} aria-hidden="true" /> },
    { id: 'messages', icon: <Messages size={18} aria-hidden="true" /> },
    { id: 'invoices', icon: <Receipt size={18} aria-hidden="true" /> },
    { id: 'security', icon: <ShieldCheck size={18} aria-hidden="true" /> },
  ];
  return (
    <div className="min-h-screen bg-page text-ink">
      <header className="border-b border-line bg-surface print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 p-3">
          <Logo size={34} />
          <div className="flex items-center gap-3">
            {data && (
              <span className="text-sm text-muted" data-testid="portal-account">
                {data.account.name} · {data.account.email}
              </span>
            )}
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => logout.mutate()}
              data-testid="portal-logout"
            >
              <LogOut size={16} aria-hidden="true" />
              {t('portal.logout')}
            </button>
          </div>
        </div>
        <nav
          className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3"
          aria-label={t('portal.title')}
        >
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => setTab(x.id)}
              className={`flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-semibold ${
                tab === x.id ? 'border-primary text-primary' : 'border-transparent text-muted'
              }`}
              aria-current={tab === x.id ? 'page' : undefined}
              data-testid={`portal-tab-${x.id}`}
            >
              {x.icon}
              {t(`portal.tabs.${x.id}`)}
              {x.id === 'messages' && unread > 0 && (
                <span
                  className="min-w-6 rounded-full bg-danger px-2 text-xs leading-6 text-white"
                  data-testid="portal-messages-badge"
                  aria-label={t('support.unread', { count: unread })}
                >
                  {unread}
                </span>
              )}
            </button>
          ))}
        </nav>
      </header>
      <main className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
        {isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorMessage(error)}
          </p>
        )}
        {data && data.account.emailVerified === false && (
          <VerifyBanner email={data.account.email} />
        )}
        {data && <ExpiryAlerts overview={data} />}
        {data && tab === 'downloads' && <Downloads overview={data} />}
        {data && tab === 'establishments' && <Establishments overview={data} />}
        {data && tab === 'dashboard' && <Dashboard overview={data} />}
        {data && tab === 'subscriptions' && <Subscriptions overview={data} />}
        {data && tab === 'messages' && <PortalMessages overview={data} />}
        {data && tab === 'invoices' && <Invoices />}
        {data && tab === 'security' && <Security overview={data} />}
      </main>
    </div>
  );
}

/** Règle 6 — alerte 15 jours avant la fin de l'abonnement, et après */
function ExpiryAlerts({ overview }: { overview: PortalOverview }) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const alerts = overview.establishments.filter(
    (e) => e.subscription.daysLeft !== null && e.subscription.daysLeft <= 15,
  );
  if (alerts.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 print:hidden" data-testid="portal-expiry">
      {alerts.map((e) => (
        <p
          key={e.id}
          role="alert"
          className="rounded-xl border border-line bg-surface p-3 text-sm font-semibold text-warning-ink"
        >
          {(e.subscription.daysLeft ?? 0) < 0
            ? t('portal.subscription.ended', {
                name: e.name,
                date: date(e.subscription.expiresOn ?? ''),
              })
            : t('portal.subscription.endsSoon', {
                name: e.name,
                count: e.subscription.daysLeft ?? 0,
                date: date(e.subscription.expiresOn ?? ''),
              })}
        </p>
      ))}
    </div>
  );
}

function ModulesText({ modules }: { modules: PortalEstablishment['subscription']['modules'] }) {
  const { t } = useTranslation();
  if (modules.length === 0) return <>{t('portal.subscription.noModule')}</>;
  return <>{modules.map((m) => t(`portal.modules.${m}`)).join(' + ')}</>;
}

function UploadBadge({ e }: { e: PortalEstablishment }) {
  const { t } = useTranslation();
  const cls =
    e.uploads === 'ok'
      ? 'text-success-ink'
      : e.uploads === 'late'
        ? 'text-warning-ink'
        : 'text-muted';
  return (
    <span className={`text-sm font-semibold ${cls}`} data-testid={`portal-uploads-${e.id}`}>
      {t(`portal.uploads.${e.uploads}`)}
    </span>
  );
}

function Establishments({ overview }: { overview: PortalOverview }) {
  const { t } = useTranslation();
  const [zOf, setZOf] = useState<PortalEstablishment | null>(null);
  const [adding, setAdding] = useState(false);
  if (zOf) return <ZReports establishment={zOf} onBack={() => setZOf(null)} />;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{t('portal.tabs.establishments')}</h2>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setAdding(true)}
          data-testid="portal-add-establishment"
        >
          <Plus size={16} aria-hidden="true" />
          {t('portal.establishments.add')}
        </button>
      </div>
      <SalesGlance />
      <div className="grid gap-4 lg:grid-cols-2">
        {overview.establishments.map((e) => (
          <EstablishmentCard key={e.id} e={e} onShowZ={() => setZOf(e)} />
        ))}
      </div>
      {adding && <AddEstablishment onClose={() => setAdding(false)} />}
    </section>
  );
}

/** Lot F — coup d'œil sur les ventes des 30 derniers jours, tous établissements */
function SalesGlance() {
  const { t } = useTranslation();
  const { one, locale } = useFormat();
  const { data } = useDashboard(null);
  // Rien tant qu'aucun Z n'est arrivé : la carte de l'établissement le dit déjà
  if (!data?.lastZAt) return null;
  const total = data.series.reduce((n, d) => n + d.revenueInCdf, 0);
  const first = data.series[0];
  const last = data.series.at(-1);
  const day = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  return (
    <div className={`${cardCls} flex flex-col gap-1 p-4`} data-testid="portal-sales-glance">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">{t('portal.dashboard.last30')}</p>
        <p className="text-lg font-bold tabular-nums">{one(total, 'CDF')}</p>
      </div>
      <AreaChart
        values={data.series.map((d) => d.revenueInCdf)}
        labels={first && last ? [day(first.date), day(last.date)] : []}
        ariaLabel={t('portal.dashboard.last30')}
        height={90}
      />
    </div>
  );
}

/** F17.12 — établissement créé par le client, activé par le coupon de Servelly */
function PendingNote({ id }: { id: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1" data-testid={`portal-pending-${id}`}>
      <span className="self-start rounded-full bg-sunken px-3 py-1 text-xs font-semibold text-accent-ink">
        {t('portal.subscription.pending')}
      </span>
      <p className="text-sm text-muted">{t('portal.subscription.pendingHint')}</p>
    </div>
  );
}

function EstablishmentCard({ e, onShowZ }: { e: PortalEstablishment; onShowZ: () => void }) {
  const { t } = useTranslation();
  const { date, dateTime } = useFormat();
  const [revoking, setRevoking] = useState<string | null>(null);
  const active = e.stations.filter((s) => !s.revokedAt);
  const removed = e.stations.filter((s) => s.revokedAt);
  return (
    <article className={`${cardCls} flex flex-col gap-3 p-4`} data-testid={`portal-est-${e.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-bold">{e.name}</h3>
        <span className="text-xs text-muted">
          {t('portal.establishments.reference')} {e.reference}
        </span>
      </div>
      {e.subscription.expiresOn === null ? (
        <PendingNote id={e.id} />
      ) : (
        <p className="text-sm">
          <ModulesText modules={e.subscription.modules} />
          {` · ${t('portal.subscription.until', { date: date(e.subscription.expiresOn) })}`}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
        <div className="text-sm">
          {e.lastZ ? (
            <>
              {t('portal.establishments.lastZ', {
                number: e.lastZ.number,
                date: date(e.lastZ.businessDate),
              })}
              <span className="block text-xs text-muted">
                {t('portal.establishments.receivedAt', { at: dateTime(e.lastZ.receivedAt) })}
              </span>
            </>
          ) : (
            t('portal.establishments.noZ')
          )}
        </div>
        <UploadBadge e={e} />
      </div>
      <button
        type="button"
        className={`${secondaryBtn} self-start`}
        onClick={onShowZ}
        disabled={!e.lastZ}
        data-testid={`portal-show-z-${e.id}`}
      >
        {t('portal.establishments.showZ')}
      </button>
      <div className="flex flex-col gap-2 border-t border-line pt-2">
        <p className="text-sm font-semibold">{t('portal.stations.title')}</p>
        {active.length === 0 && <p className="text-sm text-muted">{t('portal.stations.none')}</p>}
        <ul className="flex flex-col gap-2">
          {active.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <MonitorSmartphone size={16} aria-hidden="true" />
                <span>
                  <strong>{s.label}</strong>
                  <span className="block text-xs text-muted">
                    {s.lastSeenAt
                      ? t('portal.stations.lastSeen', { at: dateTime(s.lastSeenAt) })
                      : t('portal.stations.neverSeen')}
                  </span>
                </span>
              </span>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => setRevoking(s.id)}
                data-testid={`portal-revoke-${s.id}`}
              >
                {t('portal.stations.revoke')}
              </button>
            </li>
          ))}
        </ul>
        {removed.length > 0 && (
          <p className="text-xs text-muted">
            {t('portal.stations.removed', { names: removed.map((s) => s.label).join(', ') })}
          </p>
        )}
      </div>
      <BillingPanel e={e} />
      {revoking && (
        <RevokeStation
          name={e.stations.find((s) => s.id === revoking)?.label ?? ''}
          id={revoking}
          onClose={() => setRevoking(null)}
        />
      )}
    </article>
  );
}

const EMPTY_BILLING: BillingDetails = {
  legalName: null,
  address: null,
  city: null,
  phone: null,
  taxId: null,
  rccm: null,
  idNat: null,
  billingEmail: null,
};

/**
 * Lot C — coordonnées de facturation : reprises dans le bloc « Client » des
 * factures Servelly ; l'adresse de facturation reçoit une copie de chaque facture.
 */
function BillingPanel({ e }: { e: PortalEstablishment }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const save = useSaveBilling(e.id);
  const saved = e.billing ?? EMPTY_BILLING;
  const [form, setForm] = useState<BillingDetails | null>(null);
  const complete = billingComplete(saved);
  const parsed = form ? billingDetailsSchema.safeParse(form) : null;
  const field = (key: keyof BillingDetails, wide = false, type = 'text') =>
    form && (
      <Field label={t(`portal.billing.fields.${key}`)}>
        <input
          className={`${inputCls} ${wide ? 'sm:col-span-2' : ''}`}
          type={type}
          value={form[key] ?? ''}
          maxLength={200}
          onChange={(ev) => {
            save.reset();
            setForm({ ...form, [key]: ev.target.value });
          }}
          data-testid={`portal-billing-${key}`}
        />
      </Field>
    );
  return (
    <div
      className="flex flex-col gap-2 border-t border-line pt-2"
      data-testid={`portal-billing-${e.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{t('portal.billing.title')}</p>
        {!form && (
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => setForm(saved)}
            data-testid={`portal-billing-edit-${e.id}`}
          >
            {t(complete ? 'portal.billing.edit' : 'portal.billing.complete')}
          </button>
        )}
      </div>
      {!form &&
        (complete ? (
          <p className="whitespace-pre-line text-sm text-muted">
            {[
              saved.legalName,
              saved.address,
              saved.city,
              [
                saved.taxId && `NIF ${saved.taxId}`,
                saved.rccm && `RCCM ${saved.rccm}`,
                saved.idNat && `Id. Nat. ${saved.idNat}`,
              ]
                .filter(Boolean)
                .join(' · '),
              saved.billingEmail && t('portal.billing.copyTo', { email: saved.billingEmail }),
            ]
              .filter(Boolean)
              .join('\n')}
          </p>
        ) : (
          <p className="text-sm text-muted">{t('portal.billing.missing')}</p>
        ))}
      {form && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (parsed?.success) save.mutate(parsed.data, { onSuccess: () => setForm(null) });
          }}
        >
          <p className="text-sm text-muted">{t('portal.billing.hint')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('legalName', true)}
            {field('address', true)}
            {field('city')}
            {field('phone', false, 'tel')}
            {field('taxId')}
            {field('rccm')}
            {field('idNat')}
            {field('billingEmail', false, 'email')}
          </div>
          {parsed && !parsed.success && (
            <p className="text-sm text-danger-ink">{t('portal.billing.invalid')}</p>
          )}
          {save.isError && (
            <p role="alert" className="text-sm text-danger-ink">
              {errorMessage(save.error)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={primaryBtn}
              disabled={save.isPending || !parsed?.success}
              data-testid={`portal-billing-save-${e.id}`}
            >
              {t('portal.billing.save')}
            </button>
            <button type="button" className={secondaryBtn} onClick={() => setForm(null)}>
              {t('portal.billing.cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Règle 3 — retrait définitif, confirmé */
function RevokeStation({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const revoke = useRevokeStation();
  const errorMessage = useErrorMessage();
  return (
    <Modal title={t('portal.stations.revokeTitle', { name })} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-sm">{t('portal.stations.revokeWarning')}</p>
        {revoke.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorMessage(revoke.error)}
          </p>
        )}
        <button
          type="button"
          className={`${dangerBtn} self-start`}
          disabled={revoke.isPending}
          onClick={() => revoke.mutate(id, { onSuccess: onClose })}
          data-testid="portal-revoke-confirm"
        >
          {t('portal.stations.revokeConfirm')}
        </button>
      </div>
    </Modal>
  );
}

function AddEstablishment({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const add = useAddEstablishment();
  const errorMessage = useErrorMessage();
  const [name, setName] = useState('');
  return (
    <Modal title={t('portal.establishments.add')} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(name.trim(), { onSuccess: onClose });
        }}
      >
        <Field label={t('portal.establishments.name')}>
          <input
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            minLength={2}
            maxLength={120}
            required
            data-testid="portal-establishment-name"
          />
        </Field>
        <p className="text-sm text-muted">{t('portal.establishments.addHint')}</p>
        {add.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorMessage(add.error)}
          </p>
        )}
        <button
          type="submit"
          className={`${primaryBtn} self-start`}
          disabled={add.isPending || name.trim().length < 2}
          data-testid="portal-establishment-save"
        >
          {t('portal.establishments.create')}
        </button>
      </form>
    </Modal>
  );
}

/** Règle 4 — liste des Z reçus, puis un Z en entier (lecture seule, imprimable) */
function ZReports({
  establishment,
  onBack,
}: {
  establishment: PortalEstablishment;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { both, date } = useFormat();
  const { data } = useZList(establishment.id);
  const [number, setNumber] = useState<number | null>(null);
  if (number !== null) {
    return (
      <ZDetail establishmentId={establishment.id} number={number} onBack={() => setNumber(null)} />
    );
  }
  return (
    <section className="flex flex-col gap-3" data-testid="portal-z-list">
      <button type="button" className={`${secondaryBtn} self-start`} onClick={onBack}>
        <ChevronLeft size={16} aria-hidden="true" />
        {t('portal.back')}
      </button>
      <h2 className="text-lg font-bold">{t('portal.z.listTitle', { name: establishment.name })}</h2>
      <div className={`${cardCls} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead className="text-left text-muted">
            <tr>
              <th className="p-3">{t('portal.z.number')}</th>
              <th className="p-3">{t('portal.z.day')}</th>
              <th className="p-3 text-right">{t('dash.tickets')}</th>
              <th className="p-3 text-right">{t('dash.revenue')}</th>
            </tr>
          </thead>
          <tbody>
            {(data?.reports ?? []).map((r) => (
              <tr key={r.number} className="border-t border-line">
                <td className="p-3">
                  <button
                    type="button"
                    className="font-semibold text-primary underline"
                    onClick={() => setNumber(r.number)}
                    data-testid={`portal-z-${r.number}`}
                  >
                    Z {r.number}
                  </button>
                </td>
                <td className="p-3">{date(r.businessDate)}</td>
                <td className="p-3 text-right tabular-nums">{r.tickets}</td>
                <td className="p-3 text-right tabular-nums">{both(r.revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 text-sm ${strong ? 'font-bold' : ''}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function ZDetail({
  establishmentId,
  number,
  onBack,
}: {
  establishmentId: string;
  number: number;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { both, one, date, dateTime, locale } = useFormat();
  const { data } = useZDetail(establishmentId, number);
  if (!data) return null;
  const r = data.report;
  const extra = (
    [
      ['settlements', r.sales.settlements],
      ['deposits', r.sales.deposits],
      ['stayRevenue', r.sales.stayRevenue],
      ['stayTax', r.sales.stayTax],
    ] as const
  ).filter(([, v]) => v && v.count > 0);
  return (
    <section className="flex flex-col gap-3" data-testid="portal-z-detail">
      <div className="flex flex-wrap gap-2 print:hidden">
        <button type="button" className={secondaryBtn} onClick={onBack}>
          <ChevronLeft size={16} aria-hidden="true" />
          {t('portal.back')}
        </button>
        <button type="button" className={secondaryBtn} onClick={() => window.print()}>
          <Printer size={16} aria-hidden="true" />
          {t('portal.z.print')}
        </button>
      </div>
      <article className={`${cardCls} flex flex-col gap-3 p-4`}>
        <div>
          <h2 className="text-lg font-bold">
            {data.establishment.name} — Z {data.number}
          </h2>
          <p className="text-sm text-muted">
            {date(data.businessDate)} ·{' '}
            {t('portal.establishments.receivedAt', { at: dateTime(data.receivedAt) })}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Row label={t('dash.revenue')} value={both(r.sales.revenue)} strong />
            {r.sales.revenueInCdf !== null && r.rateScaled !== null && (
              <p className="text-right text-xs text-muted">
                {t('dash.inCdf', {
                  amount: one(r.sales.revenueInCdf, 'CDF'),
                  rate: formatRate(r.rateScaled, locale),
                })}
              </p>
            )}
            <Row label={t('dash.tickets')} value={String(r.sales.tickets)} />
            <Row label={t('dash.covers')} value={String(r.sales.covers)} />
            <Row
              label={t('cash.creditNotes', { count: r.sales.creditNotes.count })}
              value={both(r.sales.creditNotes.amount)}
            />
            {(r.invoiceRanges ?? []).map((x) => (
              <Row
                key={x.from}
                label={t('cash.invoices', { from: x.from, to: x.to })}
                value={String(x.count)}
              />
            ))}
            {extra.map(([key, v]) => (
              <Row
                key={key}
                label={t(`portal.z.${key}`, { count: v?.count ?? 0 })}
                value={both(v?.amount ?? { CDF: 0, USD: 0 })}
              />
            ))}
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold">{t('portal.z.payments')}</p>
            {r.byMethod.map((m) => (
              <Row key={m.method} label={t(`pay.methods.${m.method}`)} value={both(m.amount)} />
            ))}
            <p className="mt-2 text-sm font-semibold">{t('cash.allTills')}</p>
            <Row label={t('cash.float')} value={both(r.cash.float)} />
            <Row label={t('cash.received')} value={both(r.cash.received)} />
            <Row label={t('cash.change')} value={both(r.cash.change)} />
            <Row label={t('cash.outflows')} value={both(r.cash.outflows)} />
            <Row label={t('cash.refunds')} value={both(r.cash.refunds)} />
            <Row label={t('cash.expected')} value={both(r.cash.expected)} strong />
          </div>
        </div>
        {r.sessions.length > 0 && (
          <ul className="flex flex-col gap-2 border-t border-line pt-2">
            {r.sessions.map((s) => (
              <li key={s.id} className="flex flex-col gap-1 text-sm">
                <strong>{s.userName}</strong>
                <Row label={t('cash.expected')} value={both(s.cash.expected)} />
                {(s.differences ?? [])
                  .filter((d) => d.difference.CDF !== 0 || d.difference.USD !== 0)
                  .map((d) => (
                    <Row
                      key={d.method}
                      label={`${t('portal.z.difference')} · ${t(`pay.methods.${d.method}`)}`}
                      value={both(d.difference)}
                    />
                  ))}
              </li>
            ))}
          </ul>
        )}
        {(r.missingStations ?? []).length > 0 && (
          <p className="text-sm text-warning-ink">
            {t('portal.z.missing', { stations: (r.missingStations ?? []).join(', ') })}
          </p>
        )}
        <p className="break-all text-xs text-muted">
          {t('portal.z.hash')} {data.hash}
        </p>
      </article>
    </section>
  );
}

/** Règle 5 — tableau de bord sur 30 jours, à partir des Z reçus */
function Dashboard({ overview }: { overview: PortalOverview }) {
  const { t } = useTranslation();
  const { one, both, dateTime, locale } = useFormat();
  const [establishmentId, setEstablishmentId] = useState<string | null>(null);
  const { data } = useDashboard(establishmentId);
  return (
    <section className="flex flex-col gap-4" data-testid="portal-dashboard">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{t('portal.dashboard.title')}</h2>
          <p className="text-sm text-muted" data-testid="portal-dashboard-note">
            {data?.lastZAt
              ? t('portal.dashboard.asOf', { at: dateTime(data.lastZAt) })
              : t('portal.dashboard.noData')}
          </p>
        </div>
        {overview.establishments.length > 1 && (
          <select
            className={`${inputCls} w-auto`}
            value={establishmentId ?? ''}
            onChange={(e) => setEstablishmentId(e.target.value || null)}
            aria-label={t('portal.dashboard.establishment')}
            data-testid="portal-dashboard-establishment"
          >
            <option value="">{t('portal.dashboard.all')}</option>
            {overview.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Tile
              label={t('dash.revenue')}
              value={one(data.totals.revenueInCdf, 'CDF')}
              sub={both(data.totals.revenue)}
              id="portal-total-revenue"
            />
            <Tile
              label={t('dash.tickets')}
              value={String(data.totals.tickets)}
              id="portal-total-tickets"
            />
            <Tile
              label={t('portal.dashboard.average')}
              value={
                data.totals.averageTicketCdf === null
                  ? '—'
                  : one(data.totals.averageTicketCdf, 'CDF')
              }
            />
          </div>
          <div className={`${cardCls} flex flex-col gap-2 p-4`}>
            <p className="text-sm font-semibold">{t('portal.dashboard.byDay')}</p>
            <AreaChart
              values={data.series.map((d) => d.revenueInCdf)}
              labels={data.series.map((d) =>
                new Date(`${d.date}T12:00:00Z`).toLocaleDateString(locale, {
                  day: 'numeric',
                  month: 'short',
                }),
              )}
              ariaLabel={t('portal.dashboard.byDay')}
            />
          </div>
          {/* Lot F — mois par mois sur un an */}
          {data.months && (
            <div className={`${cardCls} flex flex-col gap-1 p-4`}>
              <p className="text-sm font-semibold">{t('portal.dashboard.byMonth')}</p>
              <BarChart
                values={data.months.map((m) => m.revenueInCdf)}
                labels={data.months.map((m) =>
                  new Date(`${m.month}-01T12:00:00Z`).toLocaleDateString(locale, {
                    month: 'short',
                  }),
                )}
                titles={data.months.map((m) =>
                  new Date(`${m.month}-01T12:00:00Z`).toLocaleDateString(locale, {
                    month: 'long',
                    year: 'numeric',
                  }),
                )}
                format={(v) => one(v, 'CDF')}
                ariaLabel={t('portal.dashboard.byMonth')}
                testId="portal-chart-months"
              />
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div className={`${cardCls} flex flex-col gap-1 p-4`}>
              <p className="text-sm font-semibold">{t('portal.z.payments')}</p>
              {data.totals.byMethod.length > 0 && (
                <div className="flex justify-center py-2">
                  <Donut
                    segments={data.totals.byMethod.map((m, i) => ({
                      key: m.method,
                      value: m.inCdf,
                      color: METHOD_COLORS[i % METHOD_COLORS.length] as string,
                    }))}
                  />
                </div>
              )}
              {data.totals.byMethod.length === 0 && (
                <p className="text-sm text-muted">{t('portal.dashboard.noData')}</p>
              )}
              {data.totals.byMethod.map((m) => (
                <Row key={m.method} label={t(`pay.methods.${m.method}`)} value={both(m.amount)} />
              ))}
            </div>
            <Comparison data={data} />
          </div>
        </>
      )}
    </section>
  );
}

/** Lot F — couleurs des moyens de paiement dans l'anneau (dans l'ordre de la liste) */
const METHOD_COLORS = [
  'var(--sv-primary)',
  'var(--sv-accent)',
  'var(--sv-success)',
  'var(--sv-accent-ink)',
  'var(--sv-muted)',
];

function Tile({
  label,
  value,
  sub,
  id,
}: {
  label: string;
  value: string;
  sub?: string;
  id?: string;
}) {
  return (
    <div className={`${cardCls} flex flex-col gap-1 p-4`}>
      <span className="text-sm text-muted">{label}</span>
      <strong className="text-2xl tabular-nums" {...(id ? { 'data-testid': id } : {})}>
        {value}
      </strong>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </div>
  );
}

function Comparison({ data }: { data: PortalDashboard }) {
  const { t } = useTranslation();
  const { one } = useFormat();
  const max = Math.max(1, ...data.comparison.map((c) => c.totals.revenueInCdf));
  return (
    <div className={`${cardCls} flex flex-col gap-2 p-4`} data-testid="portal-comparison">
      <p className="text-sm font-semibold">{t('portal.dashboard.comparison')}</p>
      {data.comparison.map((c) => (
        <div key={c.id} className="flex flex-col gap-1 text-sm">
          <div className="flex justify-between gap-2">
            <span>{c.name}</span>
            <span className="tabular-nums">
              {one(c.totals.revenueInCdf, 'CDF')} ·{' '}
              {t('portal.dashboard.ticketsCount', { count: c.totals.tickets })}
            </span>
          </div>
          <div className="h-2 rounded-full bg-sunken">
            <div
              className="h-2 rounded-full bg-primary"
              style={{ width: `${(c.totals.revenueInCdf / max) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Règle 6 — abonnements, coupons et renouvellement par Mobile Money */
function Subscriptions({ overview }: { overview: PortalOverview }) {
  const { t } = useTranslation();
  return (
    <section className="flex flex-col gap-4" data-testid="portal-subscriptions">
      <h2 className="text-lg font-bold">{t('portal.tabs.subscriptions')}</h2>
      {overview.establishments.map((e) => (
        <SubscriptionCard key={e.id} e={e} payment={overview.payment} />
      ))}
    </section>
  );
}

function SubscriptionCard({
  e,
  payment,
}: {
  e: PortalEstablishment;
  payment: PortalOverview['payment'];
}) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const { data } = useCoupons(e.id);
  const pending = e.subscription.expiresOn === null;
  const payments = usePayments();
  // Un paiement déclaré en attente : le panneau reste ouvert pour en montrer l'état
  const waiting = payments.data?.payments.some(
    (p) => p.establishmentId === e.id && p.status === 'pending',
  );
  const [renew, setRenew] = useState(pending);
  return (
    <article className={`${cardCls} flex flex-col gap-3 p-4`} data-testid={`portal-sub-${e.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-bold">{e.name}</h3>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setRenew((v) => !v)}
          data-testid={`portal-renew-${e.id}`}
        >
          {t(pending ? 'portal.subscription.activate' : 'portal.subscription.renew')}
        </button>
      </div>
      {pending ? (
        <PendingNote id={e.id} />
      ) : (
        <p className="text-sm">
          <ModulesText modules={e.subscription.modules} />
          {e.subscription.expiresOn &&
            ` · ${t('portal.subscription.until', { date: date(e.subscription.expiresOn) })}`}
        </p>
      )}
      {(renew || waiting) && <RenewPanel e={e} payment={payment} pending={pending} />}
      <div className="overflow-x-auto border-t border-line pt-2">
        <p className="mb-1 text-sm font-semibold">{t('portal.coupons.title')}</p>
        {data && data.coupons.length === 0 && (
          <p className="text-sm text-muted">{t('portal.coupons.none')}</p>
        )}
        <ul className="flex flex-col gap-2">
          {(data?.coupons ?? []).map((c) => (
            <li
              key={c.id}
              className="flex flex-col gap-1 text-sm"
              data-testid={`portal-coupon-${c.id}`}
            >
              <span className="flex flex-wrap justify-between gap-2">
                <span>
                  <ModulesText modules={c.modules} /> ·{' '}
                  {t('portal.subscription.until', { date: date(c.expiresOn) })}
                </span>
                <span className="text-muted">
                  {c.revokedAt
                    ? t('portal.coupons.revoked')
                    : c.redeemedAt
                      ? t('portal.coupons.used', { date: date(c.redeemedAt) })
                      : t('portal.coupons.unused')}
                </span>
              </span>
              <span className="text-xs text-muted">
                {t('portal.coupons.issued', { date: date(c.issuedAt) })}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}

/** F17.12 — factures payées et avoirs, à télécharger en PDF */
function Invoices() {
  const { t } = useTranslation();
  const { date, one } = useFormat();
  const { data, error } = useInvoices();
  const errorMessage = useErrorMessage();
  return (
    <section className="flex flex-col gap-4" data-testid="portal-invoices">
      <h2 className="text-lg font-bold">{t('portal.tabs.invoices')}</h2>
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {errorMessage(error)}
        </p>
      )}
      {data && data.invoices.length === 0 && (
        <p className="text-sm text-muted">{t('portal.invoices.none')}</p>
      )}
      {data && data.invoices.length > 0 && (
        <div className={`${cardCls} overflow-x-auto`}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="p-3">{t('portal.invoices.number')}</th>
                <th className="p-3">{t('portal.invoices.date')}</th>
                <th className="p-3">{t('portal.invoices.establishment')}</th>
                <th className="p-3 text-right">{t('portal.invoices.amount')}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {data.invoices.map((i) => (
                <tr key={i.id} className="border-b border-line last:border-0">
                  <td className="p-3 font-semibold">
                    {i.number}
                    {i.kind === 'credit' && (
                      <span className="ml-2 text-xs text-muted">{t('portal.invoices.credit')}</span>
                    )}
                    {i.creditedBy && (
                      <span className="block text-xs font-normal text-muted">
                        {t('portal.invoices.creditedBy', { number: i.creditedBy })}
                      </span>
                    )}
                  </td>
                  <td className="p-3">{date(i.issuedAt)}</td>
                  <td className="p-3">{i.establishmentName}</td>
                  <td className="p-3 text-right">{one(i.ttcCents, 'USD')}</td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      className="min-h-10 px-2 font-semibold text-primary"
                      onClick={() => void openInvoicePdf(i.id)}
                    >
                      {t('portal.invoices.pdf')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Sécurité, lot 2 — adresse e-mail pas encore confirmée */
function VerifyBanner({ email }: { email: string }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const resend = useResendVerification();
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent-soft p-4 text-sm"
      data-testid="portal-verify-banner"
    >
      <p>
        <strong>{t('portal.verify.bannerTitle')}</strong> {t('portal.verify.bannerText', { email })}
      </p>
      {resend.isSuccess ? (
        <span className="font-semibold text-success-ink" data-testid="portal-verify-resent">
          {t('portal.verify.resent')}
        </span>
      ) : (
        <button
          type="button"
          className={secondaryBtn}
          disabled={resend.isPending}
          onClick={() => resend.mutate()}
          data-testid="portal-verify-resend"
        >
          {t('portal.verify.resend')}
        </button>
      )}
      {resend.isError && (
        <p role="alert" className="w-full text-danger-ink">
          {errorMessage(resend.error)}
        </p>
      )}
    </div>
  );
}

/** Sécurité, lot 2 — appareils connectés et dernières connexions */
function Devices() {
  const { t, i18n } = useTranslation();
  const sessions = useSessions();
  const events = useLoginEvents();
  const revoke = useRevokeSession();
  const when = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const others = (sessions.data?.sessions ?? []).filter((x) => !x.current).length;
  return (
    <>
      <div className={`${cardCls} flex flex-col gap-3 p-5`} data-testid="portal-devices">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t('portal.security.devices.title')}</h3>
          {others > 0 && (
            <button
              type="button"
              className={dangerBtn}
              disabled={revoke.isPending}
              onClick={() => revoke.mutate('others')}
              data-testid="portal-devices-revoke-others"
            >
              {t('portal.security.devices.revokeOthers')}
            </button>
          )}
        </div>
        <p className="text-sm text-muted">{t('portal.security.devices.help')}</p>
        <ul className="flex flex-col divide-y divide-line">
          {(sessions.data?.sessions ?? []).map((x) => (
            <li
              key={x.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              <span>
                <strong>{x.device}</strong>
                {x.current && (
                  <span className="ml-2 rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-ink">
                    {t('portal.security.devices.current')}
                  </span>
                )}
                <span className="block text-muted">
                  {t('portal.security.devices.since', { date: when(x.createdAt) })}
                  {x.ip ? ` · ${x.ip}` : ''}
                </span>
              </span>
              {!x.current && (
                <button
                  type="button"
                  className={secondaryBtn}
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(x.id)}
                  data-testid={`portal-device-revoke-${x.id}`}
                >
                  {t('portal.security.devices.revoke')}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className={`${cardCls} flex flex-col gap-3 p-5`} data-testid="portal-login-events">
        <h3 className="font-semibold">{t('portal.security.events.title')}</h3>
        <ul className="flex flex-col divide-y divide-line">
          {(events.data?.events ?? []).map((e, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <strong className={e.ok ? 'text-success-ink' : 'text-danger-ink'}>
                  {t(e.ok ? 'portal.security.events.ok' : 'portal.security.events.failed')}
                </strong>{' '}
                · {t(`portal.security.events.methods.${e.method}`, { defaultValue: e.method })} ·{' '}
                {e.device}
                {e.ip ? ` · ${e.ip}` : ''}
              </span>
              <span className="text-muted">{when(e.at)}</span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/**
 * Sécurité, lot 1 — anti-hameçonnage : phrase reprise dans chaque e-mail,
 * règles simples pour reconnaître une arnaque, signalement d'un message suspect.
 */
/** Sécurité, lot 2 bis — code à 6 chiffres, au choix du titulaire */
function TwoFactor({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const [starting, setStarting] = useState(false);
  const setup = useTotpSetup(starting && !enabled);
  const enable = useEnableTotp();
  const disable = useDisableTotp();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [offCode, setOffCode] = useState('');
  const [noted, setNoted] = useState(false);
  const groups = setup.data?.secret.match(/.{1,4}/g) ?? [];
  const finish = () => {
    setStarting(false);
    setNoted(false);
    enable.reset();
    void qc.invalidateQueries({ queryKey: ['portal', 'overview'] });
  };
  return (
    <div className={`${cardCls} flex flex-col gap-3 p-5`} data-testid="portal-totp">
      <h3 className="font-semibold">{t('portal.totp.title')}</h3>
      <p className="text-sm text-muted">{t('portal.totp.help')}</p>
      {enable.data ? (
        <div className="flex flex-col gap-3" data-testid="portal-totp-recovery">
          <p className="text-sm font-semibold">{t('portal.totp.recoveryTitle')}</p>
          <p className="text-sm text-muted">{t('portal.totp.recoveryHelp')}</p>
          <ul className="grid max-w-md grid-cols-2 gap-2 rounded-2xl bg-sunken p-3 font-mono text-sm">
            {enable.data.recoveryCodes.map((c) => (
              <li key={c} data-testid="portal-recovery-code">
                {c}
              </li>
            ))}
          </ul>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5"
              checked={noted}
              onChange={(e) => setNoted(e.target.checked)}
              data-testid="portal-recovery-noted"
            />
            {t('portal.totp.noted')}
          </label>
          <button
            type="button"
            className={`${primaryBtn} self-start`}
            disabled={!noted}
            onClick={finish}
            data-testid="portal-totp-done"
          >
            {t('portal.totp.done')}
          </button>
        </div>
      ) : enabled ? (
        <>
          <p
            className="rounded-xl bg-success-soft px-4 py-3 text-sm font-semibold text-success-ink"
            data-testid="portal-totp-on"
          >
            {t('portal.totp.on')}
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              disable.mutate(offCode.trim(), { onSuccess: () => setOffCode('') });
            }}
          >
            <Field label={t('portal.totp.disableLabel')}>
              <input
                className={`${inputCls} w-48`}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={11}
                value={offCode}
                onChange={(e) => setOffCode(e.target.value)}
                required
                data-testid="portal-totp-off-code"
              />
            </Field>
            <button
              type="submit"
              className={secondaryBtn}
              disabled={disable.isPending}
              data-testid="portal-totp-disable"
            >
              {t('portal.totp.disable')}
            </button>
          </form>
          {disable.isError && (
            <p role="alert" className="text-sm text-danger-ink">
              {errorMessage(disable.error)}
            </p>
          )}
        </>
      ) : !starting ? (
        <button
          type="button"
          className={`${primaryBtn} self-start`}
          onClick={() => setStarting(true)}
          data-testid="portal-totp-start"
        >
          {t('portal.totp.start')}
        </button>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            enable.mutate(code.replace(/\s/g, ''), { onSuccess: () => setCode('') });
          }}
          data-testid="portal-totp-setup"
        >
          <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
            <li>{t('portal.totp.step1')}</li>
            <li>{t('portal.totp.step2')}</li>
            <li>{t('portal.totp.step3')}</li>
          </ol>
          {setup.isError && (
            <p role="alert" className="text-sm text-danger-ink">
              {errorMessage(setup.error)}
            </p>
          )}
          {setup.data && (
            <div className="flex max-w-md flex-col gap-2 rounded-2xl bg-sunken p-3 text-center">
              <span className="text-xs text-muted">{t('portal.totp.key')}</span>
              <code
                className="flex flex-wrap justify-center gap-x-2 font-mono text-base font-bold tracking-wider"
                data-testid="portal-totp-secret"
              >
                {groups.map((g, k) => (
                  <span key={k} className="whitespace-nowrap">
                    {g}
                  </span>
                ))}
              </code>
              <a
                href={setup.data.otpauthUrl}
                className="text-sm font-semibold text-primary-ink underline underline-offset-4"
              >
                {t('portal.totp.openOnPhone')}
              </a>
            </div>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('portal.totp.code')}>
              <input
                className={`${inputCls} w-48`}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                data-testid="portal-totp-code"
              />
            </Field>
            <button
              type="submit"
              className={primaryBtn}
              disabled={enable.isPending}
              data-testid="portal-totp-enable"
            >
              {t('portal.totp.enable')}
            </button>
            <button type="button" className={secondaryBtn} onClick={() => setStarting(false)}>
              {t('portal.totp.cancel')}
            </button>
          </div>
          {enable.isError && (
            <p role="alert" className="text-sm text-danger-ink">
              {errorMessage(enable.error)}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

function Security({ overview }: { overview: PortalOverview }) {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  const current = overview.account.antiPhishingPhrase ?? null;
  const setPhrase = useSetPhrase();
  const report = useReportSuspicious();
  const [phrase, setPhraseText] = useState('');
  const [channel, setChannel] = useState<(typeof SECURITY_REPORT_CHANNELS)[number]>('sms');
  const [message, setMessage] = useState('');
  const phraseOk = phrase.trim().length >= 4 && phrase.trim().length <= 40;
  const savePhrase = (e: FormEvent) => {
    e.preventDefault();
    if (!phraseOk) return;
    setPhrase.mutate(phrase.trim(), { onSuccess: () => setPhraseText('') });
  };
  const sendReport = (e: FormEvent) => {
    e.preventDefault();
    if (message.trim().length < 5) return;
    report.mutate({ channel, message: message.trim() }, { onSuccess: () => setMessage('') });
  };
  return (
    <section className="flex flex-col gap-4" data-testid="portal-security">
      <h2 className="text-lg font-bold">{t('portal.tabs.security')}</h2>

      <div className={`${cardCls} flex flex-col gap-3 p-5`}>
        <h3 className="font-semibold">{t('portal.security.phrase.title')}</h3>
        <p className="text-sm text-muted">{t('portal.security.phrase.help')}</p>
        {current ? (
          <p
            className="rounded-xl bg-accent-soft px-4 py-3 text-sm"
            data-testid="portal-phrase-current"
          >
            {t('portal.security.phrase.current')}{' '}
            <strong className="text-accent-ink">« {current} »</strong>
          </p>
        ) : (
          <p className="text-sm font-semibold text-accent-ink" data-testid="portal-phrase-none">
            {t('portal.security.phrase.none')}
          </p>
        )}
        <form className="flex flex-wrap items-end gap-2" onSubmit={savePhrase}>
          <Field
            label={t(current ? 'portal.security.phrase.change' : 'portal.security.phrase.choose')}
          >
            <input
              className={`${inputCls} w-72 max-w-full`}
              value={phrase}
              maxLength={40}
              autoComplete="off"
              placeholder={t('portal.security.phrase.placeholder')}
              onChange={(e) => setPhraseText(e.target.value)}
              data-testid="portal-phrase-input"
            />
          </Field>
          <button
            type="submit"
            className={primaryBtn}
            disabled={!phraseOk || setPhrase.isPending}
            data-testid="portal-phrase-save"
          >
            {t('portal.security.phrase.save')}
          </button>
          {current && (
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => setPhrase.mutate(null)}
              data-testid="portal-phrase-clear"
            >
              {t('portal.security.phrase.clear')}
            </button>
          )}
        </form>
        {setPhrase.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorMessage(setPhrase.error)}
          </p>
        )}
      </div>

      <TwoFactor enabled={overview.account.totpEnabled === true} />
      <Devices />

      <div className={`${cardCls} flex flex-col gap-2 p-5`} data-testid="portal-security-rules">
        <h3 className="font-semibold">{t('portal.security.rules.title')}</h3>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          {(['never', 'numbers', 'links', 'calls', 'pin'] as const).map((k) => (
            <li key={k}>{t(`portal.security.rules.${k}`)}</li>
          ))}
        </ul>
      </div>

      <form className={`${cardCls} flex flex-col gap-3 p-5`} onSubmit={sendReport}>
        <h3 className="font-semibold">{t('portal.security.report.title')}</h3>
        <p className="text-sm text-muted">{t('portal.security.report.help')}</p>
        <Field label={t('portal.security.report.channel')}>
          <select
            className={inputCls}
            value={channel}
            onChange={(e) => setChannel(e.target.value as typeof channel)}
            data-testid="portal-report-channel"
          >
            {SECURITY_REPORT_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {t(`portal.security.report.channels.${c}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('portal.security.report.message')}>
          <textarea
            className={`${inputCls} min-h-28 py-2`}
            value={message}
            maxLength={2000}
            placeholder={t('portal.security.report.placeholder')}
            onChange={(e) => setMessage(e.target.value)}
            data-testid="portal-report-message"
          />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className={primaryBtn}
            disabled={message.trim().length < 5 || report.isPending}
            data-testid="portal-report-send"
          >
            {t('portal.security.report.send')}
          </button>
          {report.isSuccess && (
            <span
              className="text-sm font-semibold text-success-ink"
              data-testid="portal-report-sent"
            >
              {t('portal.security.report.sent')}
            </span>
          )}
        </div>
        {report.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorMessage(report.error)}
          </p>
        )}
      </form>
    </section>
  );
}

/** « 290 », « 290,50 » ou « 290.5 » → cents ; null si illisible */
function parseDollars(input: string): number | null {
  const m = /^\s*(\d{1,7})(?:[.,](\d{1,2}))?\s*$/.exec(input);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
}
/** Francs entiers, espaces permis (« 812 000 ») */
function parseFrancs(input: string): number | null {
  const v = input.replace(/[\s.]/g, '');
  return /^\d{1,12}$/.test(v) && Number(v) > 0 ? Number(v) : null;
}

/**
 * Paiements d'abonnement, lot 1 — le client choisit l'offre et la durée, voit
 * le montant, paie par Mobile Money, puis déclare son paiement. Servelly
 * vérifie et envoie le code par e-mail ; rien ne s'active tout seul.
 */
function RenewPanel({
  e,
  payment,
  pending,
}: {
  e: PortalEstablishment;
  payment: PortalOverview['payment'];
  pending: boolean;
}) {
  const { t } = useTranslation();
  const { one, dateTime } = useFormat();
  const errorText = useErrorMessage();
  const payments = usePayments();
  const mine = (payments.data?.payments ?? []).filter((p) => p.establishmentId === e.id);
  const waiting = mine.find((p) => p.status === 'pending');
  const lastRejected = mine[0]?.status === 'rejected' ? mine[0] : undefined;
  const [modules, setModules] = useState<LicensedModule[]>(
    e.subscription.modules.length > 0 ? e.subscription.modules : ['table'],
  );
  const [months, setMonths] = useState<number>(12);
  const quote = usePaymentQuote(e.id, modules, months);
  const [declaring, setDeclaring] = useState(false);

  if (waiting) return <WaitingPayment p={waiting} />;

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-line bg-sunken p-3 text-sm"
      data-testid={`portal-renew-help-${e.id}`}
    >
      {lastRejected && (
        <p
          className="rounded-lg bg-danger-soft p-2 text-danger-ink"
          data-testid="portal-payment-rejected"
        >
          {t('portal.pay.rejected', { reason: lastRejected.reason ?? '' })}
        </p>
      )}
      <p className="font-semibold">
        {t(pending ? 'portal.subscription.howToActivate' : 'portal.subscription.howTo')}
      </p>
      {/* 1. Offre et durée */}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold">{t('portal.pay.step1')}</legend>
        <div className="flex flex-wrap gap-3">
          {LICENSED_MODULES.map((m) => (
            <label key={m} className="flex min-h-10 items-center gap-2">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={modules.includes(m)}
                onChange={(ev) =>
                  setModules((cur) =>
                    ev.target.checked
                      ? LICENSED_MODULES.filter((x) => x === m || cur.includes(x))
                      : cur.filter((x) => x !== m),
                  )
                }
                data-testid={`portal-pay-module-${m}`}
              />
              {t(`portal.modules.${m}`)}
            </label>
          ))}
        </div>
        <div
          className="flex flex-wrap gap-2"
          role="radiogroup"
          aria-label={t('portal.pay.duration')}
        >
          {SUBSCRIPTION_MONTHS.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={months === m}
              onClick={() => setMonths(m)}
              className={`min-h-10 rounded-full border px-4 font-semibold ${
                months === m
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-line bg-surface text-ink'
              }`}
              data-testid={`portal-pay-months-${m}`}
            >
              {m === 12 ? t('portal.pay.oneYear') : t('portal.pay.months', { count: m })}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="rounded-lg bg-surface p-3" data-testid="portal-pay-amount">
        {modules.length === 0 ? (
          <p className="text-muted">{t('portal.pay.pickModule')}</p>
        ) : quote.error ? (
          <p className="text-danger-ink">{errorText(quote.error)}</p>
        ) : quote.data ? (
          <>
            <p>
              {t('portal.pay.toPay')}{' '}
              <strong className="text-xl tabular-nums">{one(quote.data.ttcCents, 'USD')}</strong>
            </p>
            <p className="text-xs text-muted">
              {t('portal.pay.detail', {
                ht: one(quote.data.htCents, 'USD'),
                vat: one(quote.data.vatCents, 'USD'),
              })}
            </p>
            {quote.data.yearly &&
              quote.data.monthlyTimes12TtcCents !== null &&
              quote.data.monthlyTimes12TtcCents > quote.data.ttcCents && (
                <p className="mt-1 font-semibold text-success-ink" data-testid="portal-pay-saving">
                  {t('portal.pay.saving', {
                    amount: one(quote.data.monthlyTimes12TtcCents - quote.data.ttcCents, 'USD'),
                  })}
                </p>
              )}
          </>
        ) : (
          <p className="text-muted">…</p>
        )}
      </div>
      {/* 2. Payer */}
      <div className="flex flex-col gap-1">
        <p className="font-semibold">{t('portal.pay.step2')}</p>
        <ul className="flex flex-col gap-1">
          {payment.numbers.map((n) => (
            <li key={n.network}>
              <strong>{n.network}</strong> : <span className="tabular-nums">{n.number}</span>
            </li>
          ))}
        </ul>
        <p>{t('portal.subscription.step2', { reference: e.reference })}</p>
        {payment.example && (
          <p className="text-xs text-warning-ink">{t('portal.subscription.exampleNumbers')}</p>
        )}
        {/* Sécurité, lot 1 — seuls ces numéros sont ceux de Servelly */}
        <p className="text-xs font-semibold text-accent-ink" data-testid="portal-payment-warning">
          {t('portal.security.paymentWarning')}
        </p>
      </div>
      {/* 3. Déclarer */}
      <div className="flex flex-col gap-2">
        <p className="font-semibold">{t('portal.pay.step3')}</p>
        <button
          type="button"
          className={`${primaryBtn} self-start`}
          disabled={!quote.data}
          onClick={() => setDeclaring(true)}
          data-testid={`portal-pay-declare-${e.id}`}
        >
          {t('portal.pay.iPaid')}
        </button>
      </div>
      {declaring && quote.data && (
        <DeclareModal
          e={e}
          modules={modules}
          months={months}
          expectedTtcCents={quote.data.ttcCents}
          networks={payment.numbers.map((n) => n.network)}
          onClose={() => setDeclaring(false)}
        />
      )}
      {mine.length > 0 && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">{t('portal.pay.history')}</summary>
          <ul className="mt-1 flex flex-col gap-1">
            {mine.slice(0, 5).map((p) => (
              <li key={p.id}>
                {dateTime(p.createdAt)} ·{' '}
                {p.currency === 'USD' ? one(p.amount, 'USD') : one(p.amount, 'CDF')} ·{' '}
                {t(`portal.pay.status.${p.status}`)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function WaitingPayment({ p }: { p: PortalPayment }) {
  const { t } = useTranslation();
  const { one, dateTime } = useFormat();
  const errorText = useErrorMessage();
  const cancel = useCancelPayment();
  return (
    <div
      className="flex flex-col gap-2 rounded-xl border border-line bg-sunken p-3 text-sm"
      data-testid={`portal-pay-waiting-${p.establishmentId}`}
    >
      <span className="self-start rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-ink">
        {t('portal.pay.status.pending')}
      </span>
      <p>
        {t('portal.pay.waiting', {
          amount: p.currency === 'USD' ? one(p.amount, 'USD') : one(p.amount, 'CDF'),
          network: p.network,
          ref: p.operatorRef,
          date: dateTime(p.createdAt),
        })}
      </p>
      <p className="text-muted">{t('portal.pay.waitingHint')}</p>
      {cancel.error && <p className="text-danger-ink">{errorText(cancel.error)}</p>}
      <button
        type="button"
        className={`${secondaryBtn} self-start`}
        disabled={cancel.isPending}
        onClick={() => cancel.mutate(p.id)}
        data-testid="portal-pay-cancel"
      >
        {t('portal.pay.cancel')}
      </button>
    </div>
  );
}

function DeclareModal({
  e,
  modules,
  months,
  expectedTtcCents,
  networks,
  onClose,
}: {
  e: PortalEstablishment;
  modules: LicensedModule[];
  months: number;
  expectedTtcCents: number;
  networks: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { one } = useFormat();
  const errorText = useErrorMessage();
  const declare = useDeclarePayment();
  const [network, setNetwork] = useState(networks[0] ?? 'M-Pesa');
  const [phone, setPhone] = useState('+243 ');
  const [currency, setCurrency] = useState<'USD' | 'CDF'>('USD');
  const [amountText, setAmountText] = useState(String(expectedTtcCents / 100).replace('.', ','));
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const amount = currency === 'USD' ? parseDollars(amountText) : parseFrancs(amountText);
  const phoneOk = /^\+?[0-9 ]{8,20}$/.test(phone.trim());
  const refOk = /^[\w.\- ]{4,40}$/.test(ref.trim());
  const differs = currency === 'USD' && amount !== null && amount !== expectedTtcCents;
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (amount === null || !phoneOk || !refOk) return;
    declare.mutate(
      {
        establishmentId: e.id,
        modules,
        months,
        network,
        payerPhone: phone.trim(),
        amount,
        currency,
        operatorRef: ref.trim(),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Modal title={t('portal.pay.declareTitle')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="portal-pay-form">
        <p className="text-sm text-muted">
          {t('portal.pay.declareHint', { amount: one(expectedTtcCents, 'USD') })}
        </p>
        <Field label={t('portal.pay.network')}>
          <select
            className={inputCls}
            value={network}
            onChange={(ev) => setNetwork(ev.target.value)}
            data-testid="portal-pay-network"
          >
            {networks.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('portal.pay.phone')}>
          <input
            className={inputCls}
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(ev) => setPhone(ev.target.value)}
            data-testid="portal-pay-phone"
          />
        </Field>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('portal.pay.amount')}>
            <input
              className={`${inputCls} max-w-44`}
              inputMode="decimal"
              value={amountText}
              onChange={(ev) => setAmountText(ev.target.value)}
              data-testid="portal-pay-amount-input"
            />
          </Field>
          <div className="flex gap-1" role="radiogroup" aria-label={t('portal.pay.currency')}>
            {(['USD', 'CDF'] as const).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={currency === c}
                onClick={() => {
                  setCurrency(c);
                  if (c === 'CDF') setAmountText('');
                  else setAmountText(String(expectedTtcCents / 100).replace('.', ','));
                }}
                className={`min-h-12 rounded-xl border px-4 font-semibold ${
                  currency === c ? 'border-primary bg-primary text-on-primary' : 'border-line'
                }`}
              >
                {c === 'USD' ? '$' : 'FC'}
              </button>
            ))}
          </div>
        </div>
        {differs && <p className="text-sm text-warning-ink">{t('portal.pay.amountDiffers')}</p>}
        {currency === 'CDF' && <p className="text-sm text-muted">{t('portal.pay.francsHint')}</p>}
        <Field label={t('portal.pay.ref')}>
          <input
            className={inputCls}
            value={ref}
            onChange={(ev) => setRef(ev.target.value)}
            placeholder="ex. MP241212.1530.A12345"
            autoCapitalize="characters"
            data-testid="portal-pay-ref"
          />
        </Field>
        <p className="-mt-2 text-xs text-muted">{t('portal.pay.refHint')}</p>
        <Field label={t('portal.pay.note')}>
          <input
            className={inputCls}
            value={note}
            maxLength={300}
            onChange={(ev) => setNote(ev.target.value)}
          />
        </Field>
        {declare.error && <p className="text-sm text-danger-ink">{errorText(declare.error)}</p>}
        <button
          type="submit"
          className={primaryBtn}
          disabled={declare.isPending || amount === null || !phoneOk || !refOk}
          data-testid="portal-pay-submit"
        >
          {t('portal.pay.send')}
        </button>
      </form>
    </Modal>
  );
}

/**
 * Paiements d'abonnement, lot 2 — portail d'échange, façon messagerie de
 * téléphone : liste des conversations, puis fil avec bulles et saisie en bas.
 */
function PortalMessages({ overview }: { overview: PortalOverview }) {
  const { t } = useTranslation();
  const { data, error } = useSupportThreads();
  const errorText = useErrorMessage();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  if (open === 'new') return <NewThread overview={overview} onDone={setOpen} />;
  if (open) return <PortalThread id={open} onBack={() => setOpen(null)} />;
  return (
    <section className="flex flex-col gap-3" data-testid="portal-messages">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">{t('support.title')}</h2>
          <p className="text-sm text-muted">{t('support.portalHint')}</p>
        </div>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setOpen('new')}
          data-testid="portal-message-new"
        >
          {t('support.new')}
        </button>
      </div>
      {error && <p className="text-sm text-danger-ink">{errorText(error)}</p>}
      <div className={`${cardCls} overflow-hidden`}>
        {data && data.threads.length === 0 && (
          <p className="p-4 text-sm text-muted">{t('support.none')}</p>
        )}
        <ul>
          {(data?.threads ?? []).map((x) => (
            <li key={x.id}>
              <ThreadRow
                title={x.subject}
                subtitle={x.establishmentName}
                preview={x.preview}
                at={x.lastMessageAt}
                unread={x.unread}
                closed={x.status === 'closed'}
                onClick={() => setOpen(x.id)}
                testId={`portal-thread-${x.id}`}
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function NewThread({
  overview,
  onDone,
}: {
  overview: PortalOverview;
  onDone: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorMessage();
  const create = useCreateThread();
  const [subject, setSubject] = useState('');
  const [tried, setTried] = useState(false);
  const [establishmentId, setEstablishmentId] = useState(overview.establishments[0]?.id ?? '');
  return (
    <section className={`${cardCls} overflow-hidden`} data-testid="portal-message-form">
      <ChatHeader title="Servelly" subtitle={t('support.new')} onBack={() => onDone(null)} />
      <div className="flex flex-col gap-3 p-3">
        <Field label={t('support.subject')}>
          <input
            className={inputCls}
            value={subject}
            maxLength={120}
            onChange={(ev) => setSubject(ev.target.value)}
            placeholder={t('support.subjectPlaceholder')}
            data-testid="portal-message-subject"
          />
        </Field>
        {overview.establishments.length > 1 && (
          <Field label={t('support.establishment')}>
            <select
              className={inputCls}
              value={establishmentId}
              onChange={(ev) => setEstablishmentId(ev.target.value)}
            >
              {overview.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <p className="text-xs text-muted">{t('portal.security.paymentWarning')}</p>
      </div>
      <Composer
        placeholder={t('support.bodyPlaceholder')}
        pending={create.isPending}
        error={
          create.error
            ? errorText(create.error)
            : tried && subject.trim().length < 3
              ? t('support.subjectShort')
              : null
        }
        onSend={(body, attachment) => {
          setTried(true);
          if (subject.trim().length < 3) return;
          create.mutate(
            {
              subject: subject.trim(),
              body,
              ...(establishmentId ? { establishmentId } : {}),
              ...(attachment ? { attachment } : {}),
            },
            { onSuccess: (r) => onDone(r.thread.id) },
          );
        }}
      />
    </section>
  );
}

function PortalThread({ id, onBack }: { id: string; onBack: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorMessage();
  const { data, error } = useSupportThread(id);
  const reply = useReplyThread(id);
  const qc = useQueryClient();
  return (
    <section className={`${cardCls} overflow-hidden`} data-testid="portal-thread">
      <ChatHeader
        title="Servelly"
        subtitle={
          data
            ? [data.thread.subject, data.thread.establishmentName].filter(Boolean).join(' · ')
            : '…'
        }
        onBack={onBack}
      />
      {error && <p className="p-3 text-sm text-danger-ink">{errorText(error)}</p>}
      {data && (
        <>
          <MessageList messages={data.messages} side="client" load={loadAttachment} />
          {data.thread.status === 'closed' && (
            <p className="bg-sunken px-3 pb-2 text-center text-xs text-muted">
              {t('support.closedHint')}
            </p>
          )}
          <Composer
            placeholder={t('support.replyPlaceholder')}
            pending={reply.isPending}
            error={reply.error ? errorText(reply.error) : null}
            onSend={(body, attachment, done) =>
              reply.mutate(
                { body, ...(attachment ? { attachment } : {}) },
                {
                  onSuccess: () => {
                    done();
                    void qc.invalidateQueries({ queryKey: ['portal', 'support', id] });
                  },
                },
              )
            }
          />
        </>
      )}
    </section>
  );
}
