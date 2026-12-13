/**
 * Console Servelly — espace du propriétaire du SaaS (7 règles validées par
 * Nygma le 2026-12-11). Connexion d'un administrateur créé sur le serveur,
 * puis trois onglets : vue d'ensemble, clients (recherche, détail, boutiques,
 * postes, coupons, blocage) et journal des actions. Jamais le détail des
 * ventes des clients (F17.7).
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LICENSED_MODULES,
  formatMoney,
  type AdminAccountSummary,
  type AdminCoupon,
  type AdminCouponIssued,
  type AdminPayment,
  type AdminEstablishment,
  type AdminOverview,
  type AdminQuoteResponse,
  accountStatus,
  billingComplete,
  ADMIN_PAGE_SIZE,
  type AccountFilter,
  type AccountStatus,
  type Company,
  type InvoiceSummary,
  type LicensedModule,
} from '@restokasa/shared';
import { Logo } from '../brand/Logo';
import { BarChart, Donut } from '../components/charts';
import { ChatHeader, Composer, MessageList, ThreadRow } from '../support/Conversation';
import { AuthCard, AuthScene, AuthSubmit, PasswordInput, PillInput } from '../components/auth';
import {
  Field,
  Modal,
  cardCls,
  dangerBtn,
  inputCls,
  primaryBtn,
  secondaryBtn,
} from '../catalog/ui';
import {
  BarChart3,
  Ban,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  LogOut,
  Plus,
  Receipt,
  CloudUpload,
  Search,
  ShieldCheck,
  Users,
  Mail,
  Wallet,
  Messages,
} from '../components/icons';
import {
  AdminError,
  getAdminName,
  useAccount,
  useAccounts,
  useAddEstablishment,
  useAudit,
  useHandleReport,
  useSecurityReports,
  useBlock,
  useIssueCoupon,
  useLogin,
  useAdminForgot,
  useAdminReset,
  useLogout,
  openInvoicePdf,
  useCompany,
  useDeletePrice,
  useOverview,
  usePayments,
  useApprovePayment,
  useRejectPayment,
  useConversations,
  useConversation,
  useSendToClient,
  useCloseConversation,
  useClientLogo,
  loadAttachment,
  usePrices,
  useQuote,
  useResendCoupon,
  useRevokeCoupon,
  useRevokeStation,
  useSetCompany,
  useSetPrice,
  useToken,
  useSecurityActivity,
  useBlockIp,
  useUnblockIp,
  useEnableTotp,
  usePublishUpdate,
  useSetupRequired,
  useUpdates,
  useWithdrawUpdate,
  useTotpSetup,
  finishTotpSetup,
} from './api';

type Tab =
  'overview' | 'payments' | 'messages' | 'accounts' | 'prices' | 'updates' | 'security' | 'audit';

function useFormat() {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return {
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
    const code = err instanceof AdminError ? err.code : 'INTERNAL';
    return t(`admin.errors.${code}`, { defaultValue: t('admin.errors.INTERNAL') });
  };
}

function ErrorLine({ error }: { error: unknown }) {
  const message = useErrorMessage();
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-danger-ink">
      {message(error)}
    </p>
  );
}

export function AdminApp() {
  const token = useToken();
  const setup = useSetupRequired();
  if (!token) return <LoginGate />;
  return setup ? <TotpSetup /> : <Shell />;
}

/**
 * Sécurité, lot 2 bis — première connexion : relier une application
 * d'authentification au compte, puis noter les codes de secours.
 */
function TotpSetup() {
  const { t } = useTranslation();
  const logout = useLogout();
  const setup = useTotpSetup();
  const enable = useEnableTotp();
  const [code, setCode] = useState('');
  const [noted, setNoted] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    enable.mutate(code.replace(/\s/g, ''));
  };
  const groups = setup.data?.secret.match(/.{1,4}/g) ?? [];
  return (
    <AuthScene testId="admin-totp-page">
      <AuthCard
        top={
          <p className="mb-3 flex justify-center text-primary-ink">
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-accent-soft">
              <ShieldCheck size={22} aria-hidden="true" />
            </span>
          </p>
        }
        title={t('admin.totp.title')}
        lead={t('admin.totp.lead')}
      >
        {enable.data ? (
          <div className="flex flex-col gap-3" data-testid="admin-totp-recovery">
            <p className="text-sm font-semibold">{t('admin.totp.recoveryTitle')}</p>
            <p className="text-sm text-muted">{t('admin.totp.recoveryHelp')}</p>
            <ul className="grid grid-cols-2 gap-2 rounded-2xl bg-sunken p-3 font-mono text-sm">
              {enable.data.recoveryCodes.map((c) => (
                <li key={c} data-testid="admin-recovery-code">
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
                data-testid="admin-recovery-noted"
              />
              {t('admin.totp.noted')}
            </label>
            <button
              type="button"
              className={primaryBtn}
              disabled={!noted}
              onClick={finishTotpSetup}
              data-testid="admin-totp-done"
            >
              {t('admin.totp.open')}
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3.5" data-testid="admin-totp-setup">
            <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
              <li>{t('admin.totp.step1')}</li>
              <li>{t('admin.totp.step2')}</li>
              <li>{t('admin.totp.step3')}</li>
            </ol>
            <ErrorLine error={setup.error} />
            {setup.data && (
              <div className="flex flex-col gap-2 rounded-2xl bg-sunken p-3 text-center">
                <span className="text-xs text-muted">{t('admin.totp.key')}</span>
                <code
                  className="flex flex-wrap justify-center gap-x-2 font-mono text-base font-bold tracking-wider"
                  data-testid="admin-totp-secret"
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
                  {t('admin.totp.openOnPhone')}
                </a>
              </div>
            )}
            <PillInput
              icon={<ShieldCheck size={15} />}
              label={t('admin.totp.code')}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              data-testid="admin-totp-code"
            />
            <ErrorLine error={enable.error} />
            <div className="mt-2">
              <AuthSubmit pending={enable.isPending} testId="admin-totp-enable">
                {t('admin.totp.enable')}
              </AuthSubmit>
            </div>
            <button
              type="button"
              className="text-sm font-semibold text-muted underline underline-offset-4"
              onClick={() => logout.mutate()}
            >
              {t('admin.logout')}
            </button>
          </form>
        )}
      </AuthCard>
    </AuthScene>
  );
}

/** Connexion, mot de passe oublié, ou nouveau mot de passe (lien « #reset=… » reçu par e-mail) */
function LoginGate() {
  const [resetToken, setResetToken] = useState(
    () => /^#reset=([A-Za-z0-9_-]{20,200})$/.exec(window.location.hash)?.[1] ?? null,
  );
  const [forgot, setForgot] = useState(false);
  // Lien collé dans un onglet déjà ouvert sur la console
  useEffect(() => {
    const onHash = () => {
      const m = /^#reset=([A-Za-z0-9_-]{20,200})$/.exec(window.location.hash);
      if (m?.[1]) setResetToken(m[1]);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const back = () => {
    if (window.location.hash) history.replaceState(null, '', window.location.pathname);
    setResetToken(null);
    setForgot(false);
  };
  if (resetToken) return <ResetPassword token={resetToken} onDone={back} />;
  if (forgot) return <ForgotPassword onBack={back} />;
  return <Login onForgot={() => setForgot(true)} />;
}

function ForgotPassword({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const forgot = useAdminForgot();
  const [email, setEmail] = useState('');
  return (
    <AuthScene testId="admin-forgot-page">
      <AuthCard title={t('admin.forgot.title')} lead={t('admin.forgot.lead')}>
        {forgot.isSuccess ? (
          <p className="rounded-2xl bg-accent-soft p-4 text-sm" data-testid="admin-forgot-sent">
            {t('admin.forgot.sent', { email: email.trim() })}
          </p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              forgot.mutate(email.trim());
            }}
            className="flex flex-col gap-3.5"
          >
            <PillInput
              icon={<Mail size={15} />}
              label={t('admin.login.email')}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              data-testid="admin-forgot-email"
            />
            <ErrorLine error={forgot.error} />
            <div className="mt-2">
              <AuthSubmit pending={forgot.isPending} testId="admin-forgot-submit">
                {t('admin.forgot.submit')}
              </AuthSubmit>
            </div>
          </form>
        )}
        <p className="mt-4 text-center text-sm">
          <button
            type="button"
            className="font-bold text-primary-ink underline underline-offset-4"
            onClick={onBack}
            data-testid="admin-forgot-back"
          >
            {t('admin.forgot.back')}
          </button>
        </p>
      </AuthCard>
    </AuthScene>
  );
}

function ResetPassword({ token, onDone }: { token: string; onDone: () => void }) {
  const { t } = useTranslation();
  const reset = useAdminReset();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  return (
    <AuthScene testId="admin-reset-page">
      <AuthCard title={t('admin.reset.title')} lead={t('admin.reset.lead')}>
        {reset.isSuccess ? (
          <div className="flex flex-col gap-3">
            <p className="rounded-2xl bg-success-soft p-4 text-sm" data-testid="admin-reset-done">
              {t('admin.reset.done')}
            </p>
            <AuthSubmit pending={false} testId="admin-reset-login" onClick={onDone}>
              {t('admin.reset.toLogin')}
            </AuthSubmit>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reset.mutate({ token, password, code: code.trim() });
            }}
            className="flex flex-col gap-3.5"
          >
            <PasswordInput
              label={t('admin.reset.password')}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              data-testid="admin-reset-password"
            />
            <PillInput
              icon={<ShieldCheck size={15} />}
              label={t('admin.totp.code')}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={11}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              data-testid="admin-reset-code"
            />
            <p className="text-xs text-muted">{t('admin.totp.codeHelp')}</p>
            <ErrorLine error={reset.error} />
            <div className="mt-2">
              <AuthSubmit pending={reset.isPending} testId="admin-reset-submit">
                {t('admin.reset.submit')}
              </AuthSubmit>
            </div>
          </form>
        )}
      </AuthCard>
    </AuthScene>
  );
}

function Login({ onForgot }: { onForgot: () => void }) {
  const { t } = useTranslation();
  const login = useLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Sécurité, lot 2 bis — le serveur demande le code à 6 chiffres après le mot de passe
  const [code, setCode] = useState('');
  const needCode =
    login.error instanceof AdminError &&
    ['TOTP_REQUIRED', 'INVALID_CODE'].includes(login.error.code);
  const [askCode, setAskCode] = useState(false);
  if (needCode && !askCode) setAskCode(true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ email: email.trim(), password, ...(askCode && code ? { code } : {}) });
  };
  return (
    <AuthScene testId="admin-login-page">
      <AuthCard
        top={
          <p className="mb-3 flex justify-center text-primary-ink">
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-accent-soft">
              <ShieldCheck size={22} aria-hidden="true" />
            </span>
          </p>
        }
        title={t('admin.login.title')}
        lead={t('admin.login.hint')}
      >
        <form onSubmit={submit} className="flex flex-col gap-3.5" data-testid="admin-login">
          <PillInput
            icon={<Mail size={15} />}
            label={t('admin.login.email')}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            data-testid="admin-email"
          />
          <PasswordInput
            label={t('admin.login.password')}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            data-testid="admin-password"
          />
          {askCode && (
            <PillInput
              icon={<ShieldCheck size={15} />}
              label={t('admin.totp.code')}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={11}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              autoFocus
              data-testid="admin-code"
            />
          )}
          {askCode && <p className="text-xs text-muted">{t('admin.totp.codeHelp')}</p>}
          {!(login.error instanceof AdminError && login.error.code === 'TOTP_REQUIRED') && (
            <ErrorLine error={login.error} />
          )}
          <div className="mt-2">
            <AuthSubmit pending={login.isPending} testId="admin-login-submit">
              {t('admin.login.submit')}
            </AuthSubmit>
          </div>
        </form>
        <p className="mt-4 text-center text-sm">
          <button
            type="button"
            className="font-bold text-primary-ink underline underline-offset-4"
            onClick={onForgot}
            data-testid="admin-forgot-link"
          >
            {t('admin.login.forgot')}
          </button>
        </p>
      </AuthCard>
    </AuthScene>
  );
}

function Shell() {
  const { t } = useTranslation();
  const logout = useLogout();
  const [tab, setTab] = useState<Tab>('overview');
  const [accountId, setAccountId] = useState<string | null>(null);
  // Conversation à ouvrir dans l'onglet Messages (« Écrire au client »)
  const [chatWith, setChatWith] = useState<string | null>(null);
  // Badge des paiements à vérifier (rafraîchi chaque minute)
  const overview = useOverview();
  const tabs: { id: Tab; icon: ReactNode }[] = [
    { id: 'overview', icon: <BarChart3 size={18} aria-hidden="true" /> },
    { id: 'payments', icon: <Wallet size={18} aria-hidden="true" /> },
    { id: 'messages', icon: <Messages size={18} aria-hidden="true" /> },
    { id: 'accounts', icon: <Users size={18} aria-hidden="true" /> },
    { id: 'prices', icon: <Receipt size={18} aria-hidden="true" /> },
    { id: 'updates', icon: <CloudUpload size={18} aria-hidden="true" /> },
    { id: 'security', icon: <ShieldCheck size={18} aria-hidden="true" /> },
    { id: 'audit', icon: <ClipboardList size={18} aria-hidden="true" /> },
  ];
  const open = (id: string) => {
    setAccountId(id);
    setTab('accounts');
  };
  return (
    <div className="min-h-screen bg-page text-ink">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 p-3">
          <div className="flex items-center gap-3">
            <Logo size={34} />
            <span className="rounded-full bg-sunken px-3 py-1 text-xs font-semibold text-muted">
              {t('admin.badge')}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-muted" data-testid="admin-name">
              {getAdminName()}
            </span>
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => logout.mutate()}
              data-testid="admin-logout"
            >
              <LogOut size={16} aria-hidden="true" />
              {t('admin.logout')}
            </button>
          </div>
        </div>
        <nav
          className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3"
          aria-label={t('admin.title')}
        >
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => {
                setTab(x.id);
                if (x.id === 'accounts') setAccountId(null);
              }}
              className={`flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-semibold ${
                tab === x.id ? 'border-primary text-primary' : 'border-transparent text-muted'
              }`}
              aria-current={tab === x.id ? 'page' : undefined}
              data-testid={`admin-tab-${x.id}`}
            >
              {x.icon}
              {t(`admin.tabs.${x.id}`)}
              {x.id === 'messages' && (overview.data?.unreadMessages ?? 0) > 0 && (
                <span
                  className="min-w-6 rounded-full bg-danger px-2 text-xs leading-6 text-white"
                  data-testid="admin-messages-badge"
                  aria-label={t('support.unread', { count: overview.data?.unreadMessages ?? 0 })}
                >
                  {overview.data?.unreadMessages}
                </span>
              )}
              {x.id === 'payments' && (overview.data?.pendingPayments ?? 0) > 0 && (
                <span
                  className="min-w-6 rounded-full bg-danger px-2 text-xs leading-6 text-white"
                  data-testid="admin-payments-badge"
                  aria-label={t('admin.payments.badge', {
                    count: overview.data?.pendingPayments ?? 0,
                  })}
                >
                  {overview.data?.pendingPayments}
                </span>
              )}
            </button>
          ))}
        </nav>
      </header>
      <main className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
        {tab === 'overview' && <Overview onOpen={open} onPayments={() => setTab('payments')} />}
        {tab === 'payments' && <Payments onOpen={open} />}
        {tab === 'messages' && (
          <AdminMessages onOpen={open} openId={chatWith} setOpenId={setChatWith} />
        )}
        {tab === 'accounts' &&
          (accountId ? (
            <AccountDetail
              id={accountId}
              onBack={() => setAccountId(null)}
              onWrite={() => {
                setChatWith(accountId);
                setTab('messages');
              }}
            />
          ) : (
            <Accounts onOpen={setAccountId} />
          ))}
        {tab === 'prices' && <Prices />}
        {tab === 'updates' && <Updates />}
        {tab === 'security' && <Security onOpen={open} />}
        {tab === 'audit' && <Audit />}
      </main>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: 'warning' | 'danger';
}) {
  const color =
    tone === 'danger' ? 'text-danger-ink' : tone === 'warning' ? 'text-warning-ink' : '';
  return (
    <div className={`${cardCls} flex flex-col gap-1 p-4`}>
      <span className="text-sm text-muted">{label}</span>
      <span className={`text-2xl font-bold ${color}`}>{value}</span>
    </div>
  );
}

function Overview({
  onOpen,
  onPayments,
}: {
  onOpen: (id: string) => void;
  onPayments: () => void;
}) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const { data, error } = useOverview();
  // Lot E — seuls les clients à surveiller, première page (le reste dans l'onglet Clients)
  const accounts = useAccounts('', 'watch');
  const watch = accounts.data?.accounts ?? [];
  return (
    <section className="flex flex-col gap-4" data-testid="admin-overview">
      <ErrorLine error={error} />
      {data && !data.couponIssuing && (
        <p role="alert" className={`${cardCls} p-3 text-sm font-semibold text-warning-ink`}>
          {t('admin.overview.noCouponKey')}
        </p>
      )}
      {data && (data.pendingPayments ?? 0) > 0 && (
        <button
          type="button"
          onClick={onPayments}
          className={`${cardCls} flex min-h-12 items-center gap-3 p-3 text-left font-semibold text-accent-ink`}
          data-testid="admin-overview-payments"
        >
          <Wallet size={18} aria-hidden="true" />
          {t('admin.payments.toCheck', { count: data.pendingPayments ?? 0 })}
        </button>
      )}
      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={t('admin.overview.accounts')} value={data.accounts} />
          <Stat label={t('admin.overview.establishments')} value={data.establishments} />
          <Stat label={t('admin.overview.stations')} value={data.stations} />
          <Stat label={t('admin.overview.active')} value={data.activeSubscriptions} />
          <Stat
            label={t('admin.overview.expiringSoon')}
            value={data.expiringSoon}
            tone={data.expiringSoon ? 'warning' : undefined}
          />
          <Stat
            label={t('admin.overview.expired')}
            value={data.expired}
            tone={data.expired ? 'danger' : undefined}
          />
          <Stat
            label={t('admin.overview.late')}
            value={data.lateUploads}
            tone={data.lateUploads ? 'warning' : undefined}
          />
          <Stat
            label={t('admin.overview.blocked')}
            value={data.blockedAccounts}
            tone={data.blockedAccounts ? 'danger' : undefined}
          />
        </div>
      )}
      {data?.trends && <Trends trends={data.trends} />}
      {data && data.pending.length > 0 && (
        <section className="flex flex-col gap-2" data-testid="admin-pending">
          <h2 className="text-lg font-bold">
            {t('admin.overview.pending')} ({data.pending.length})
          </h2>
          <p className="text-sm text-muted">{t('admin.overview.pendingHint')}</p>
          <ul className={`${cardCls} divide-y divide-line`}>
            {data.pending.map((p) => (
              <li
                key={p.establishmentId}
                className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
              >
                <span>
                  <span className="block font-semibold">
                    {p.name} · {p.reference}
                  </span>
                  <span className="text-xs text-muted">
                    {p.accountName} · {p.accountEmail} ·{' '}
                    {t('admin.overview.pendingCreated', { date: date(p.createdAt) })}
                  </span>
                </span>
                <button
                  type="button"
                  className={primaryBtn}
                  onClick={() => onOpen(p.accountId)}
                  data-testid={`admin-pending-${p.reference}`}
                >
                  {t('admin.overview.pendingOpen')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <h2 className="text-lg font-bold">{t('admin.overview.watch')}</h2>
      {watch.length === 0 ? (
        <p className="text-sm text-muted">{t('admin.overview.nothing')}</p>
      ) : (
        <AccountTable accounts={watch} onOpen={onOpen} />
      )}
    </section>
  );
}

/** Lot F — courbes de la vue d'ensemble : encaissements, nouveaux clients, abonnements par module */
function Trends({ trends }: { trends: NonNullable<AdminOverview['trends']> }) {
  const { t, i18n } = useTranslation();
  const usd = useUsd();
  const monthLabel = (m: string, long = false) =>
    new Date(`${m}-01T12:00:00Z`).toLocaleDateString(
      i18n.language,
      long ? { month: 'long', year: 'numeric' } : { month: 'short' },
    );
  const labels = trends.months.map((m) => monthLabel(m.month));
  const titles = trends.months.map((m) => monthLabel(m.month, true));
  const year = trends.months.reduce((n, m) => n + m.revenueCents, 0);
  const modules = [
    { key: 'table', value: trends.activeByModule.table, color: 'var(--sv-primary)' },
    { key: 'bar', value: trends.activeByModule.bar, color: 'var(--sv-accent)' },
    { key: 'stay', value: trends.activeByModule.stay, color: 'var(--sv-success)' },
  ] as const;
  const active = modules.reduce((n, m) => n + m.value, 0);
  return (
    <div className="grid gap-3 lg:grid-cols-3" data-testid="admin-trends">
      <div className={`${cardCls} flex flex-col gap-1 p-4 lg:col-span-2`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-bold">{t('admin.trends.revenue')}</h2>
          <span className="text-sm text-muted">
            {t('admin.trends.revenueYear', { amount: usd(year) })}
          </span>
        </div>
        <BarChart
          values={trends.months.map((m) => m.revenueCents)}
          labels={labels}
          titles={titles}
          format={usd}
          ariaLabel={t('admin.trends.revenue')}
          testId="admin-chart-revenue"
        />
      </div>
      <div className={`${cardCls} flex flex-col items-center gap-3 p-4`}>
        <h2 className="self-start text-base font-bold">{t('admin.trends.modules')}</h2>
        <Donut segments={[...modules]} center={String(active)} />
        <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
          {modules.map((m) => (
            <li key={m.key} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rounded-full"
                style={{ background: m.color }}
              />
              {t(`portal.modules.${m.key}`)} : <strong className="tabular-nums">{m.value}</strong>
            </li>
          ))}
        </ul>
      </div>
      <div className={`${cardCls} flex flex-col gap-1 p-4 lg:col-span-3`}>
        <h2 className="text-base font-bold">{t('admin.trends.newAccounts')}</h2>
        <BarChart
          values={trends.months.map((m) => m.newAccounts)}
          labels={labels}
          titles={titles}
          format={(v) => t('admin.trends.accountsCount', { count: v })}
          ariaLabel={t('admin.trends.newAccounts')}
          testId="admin-chart-accounts"
          height={110}
        />
      </div>
    </div>
  );
}

const DAY = 86_400_000;
function expiryTone(expiresOn: string | null): 'warning' | 'danger' | null {
  if (!expiresOn) return null;
  const left = Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.now()) / DAY);
  return left < 0 ? 'danger' : left <= 15 ? 'warning' : null;
}

const STATUS_TONE: Record<AccountStatus, string> = {
  blocked: 'font-semibold text-danger-ink',
  unpaid: 'font-semibold text-accent-ink',
  expired: 'font-semibold text-danger-ink',
  late: 'font-semibold text-warning-ink',
  endsSoon: 'font-semibold text-warning-ink',
  ok: 'text-success-ink',
};
const STATUS_KEY: Record<AccountStatus, string> = {
  blocked: 'admin.accounts.blocked',
  unpaid: 'admin.accounts.unpaid',
  expired: 'admin.accounts.expired',
  late: 'admin.accounts.late',
  endsSoon: 'admin.accounts.endsSoon',
  ok: 'admin.accounts.ok',
};

function StatusLabel({ status }: { status: AccountStatus }) {
  const { t } = useTranslation();
  return (
    <span className={STATUS_TONE[status]} data-testid={`admin-status-${status}`}>
      {t(STATUS_KEY[status])}
    </span>
  );
}

/** Lot E — « 26 à 50 sur 312 », Précédent / Suivant */
function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <nav
      className="flex flex-wrap items-center justify-between gap-2"
      aria-label={t('admin.pager.label')}
      data-testid="admin-pager"
    >
      <span className="text-sm text-muted" data-testid="admin-pager-range">
        {t('admin.pager.range', {
          from: (page - 1) * pageSize + 1,
          to: Math.min(page * pageSize, total),
          total,
        })}
      </span>
      <span className="flex gap-2">
        <button
          type="button"
          className={secondaryBtn}
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          data-testid="admin-pager-prev"
        >
          <ChevronLeft size={16} aria-hidden="true" />
          {t('admin.pager.prev')}
        </button>
        <button
          type="button"
          className={secondaryBtn}
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          data-testid="admin-pager-next"
        >
          {t('admin.pager.next')}
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </span>
    </nav>
  );
}

/** Lot E — découpe une liste déjà chargée en pages de 25 (paiements, messages, journal) */
function usePaged<T>(items: T[]) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / ADMIN_PAGE_SIZE));
  const current = Math.min(page, pages);
  return {
    items: items.slice((current - 1) * ADMIN_PAGE_SIZE, current * ADMIN_PAGE_SIZE),
    pager: (
      <Pager
        page={current}
        pageSize={ADMIN_PAGE_SIZE}
        total={items.length}
        onPage={(p) => {
          setPage(p);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    ),
  };
}

function AccountTable({
  accounts,
  onOpen,
}: {
  accounts: AdminAccountSummary[];
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const now = Date.now();
  return (
    <div className={`${cardCls} overflow-x-auto`}>
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line text-muted">
          <tr>
            <th className="p-3">{t('admin.accounts.client')}</th>
            <th className="p-3">{t('admin.accounts.activity')}</th>
            <th className="p-3">{t('admin.accounts.establishments')}</th>
            <th className="p-3">{t('admin.accounts.until')}</th>
            <th className="p-3">{t('admin.accounts.status')}</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => {
            const tone = expiryTone(a.expiresOn);
            return (
              <tr
                key={a.id}
                className="cursor-pointer border-b border-line last:border-0 hover:bg-sunken"
                onClick={() => onOpen(a.id)}
                data-testid={`admin-account-${a.email}`}
              >
                <td className="p-3">
                  <span className="block font-semibold">{a.name}</span>
                  <span className="text-xs text-muted">{a.email}</span>
                </td>
                <td className="p-3">
                  {t(`admin.activities.${a.activity}`, { defaultValue: a.activity })}
                </td>
                <td className="p-3">{a.establishments}</td>
                <td
                  className={`p-3 ${tone === 'danger' ? 'text-danger-ink' : tone === 'warning' ? 'text-warning-ink' : ''}`}
                >
                  {a.expiresOn ? date(a.expiresOn) : t('admin.accounts.noSubscription')}
                </td>
                <td className="p-3">
                  <StatusLabel status={accountStatus(a, now)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Accounts({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<AccountFilter>('all');
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useAccounts(query, status, page);
  return (
    <section className="flex flex-col gap-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
          setPage(1);
        }}
      >
        <input
          className={`${inputCls} min-w-64 flex-1`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('admin.accounts.search')}
          aria-label={t('admin.accounts.search')}
          data-testid="admin-search"
        />
        <button type="submit" className={secondaryBtn} data-testid="admin-search-submit">
          <Search size={16} aria-hidden="true" />
          {t('admin.accounts.searchButton')}
        </button>
      </form>
      <p className="text-sm text-muted">{t('admin.accounts.signupHint')}</p>
      <div
        className="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label={t('admin.accounts.filter')}
      >
        {(['all', 'unpaid', 'endsSoon', 'expired', 'late', 'blocked', 'ok'] as const).map((f) => (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={status === f}
            onClick={() => {
              setStatus(f);
              setPage(1);
            }}
            className={`min-h-10 rounded-full border px-4 text-sm font-semibold ${
              status === f ? 'border-primary bg-primary text-on-primary' : 'border-line'
            }`}
            data-testid={`admin-filter-${f}`}
          >
            {t(f === 'all' ? 'admin.accounts.filterAll' : STATUS_KEY[f])}
          </button>
        ))}
      </div>
      <ErrorLine error={error} />
      {data && data.accounts.length === 0 && !isLoading && (
        <p className="text-sm text-muted">{t('admin.accounts.none')}</p>
      )}
      {data && data.accounts.length > 0 && (
        <>
          <AccountTable accounts={data.accounts} onOpen={onOpen} />
          <Pager
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPage={(p) => {
              setPage(p);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </>
      )}
    </section>
  );
}

function AccountDetail({
  id,
  onBack,
  onWrite,
}: {
  id: string;
  onBack: () => void;
  /** Ouvre la conversation du client dans l'onglet Messages */
  onWrite: () => void;
}) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const { data, error } = useAccount(id);
  const [blocking, setBlocking] = useState(false);
  const [adding, setAdding] = useState(false);
  return (
    <section className="flex flex-col gap-4" data-testid="admin-account-detail">
      <button type="button" className={`${secondaryBtn} self-start`} onClick={onBack}>
        <ChevronLeft size={16} aria-hidden="true" />
        {t('admin.accounts.back')}
      </button>
      <ErrorLine error={error} />
      {data && (
        <>
          <article className={`${cardCls} flex flex-wrap items-start justify-between gap-3 p-4`}>
            <div>
              <h2 className="text-lg font-bold">{data.name}</h2>
              <p className="text-sm text-muted">
                {data.email} ·{' '}
                {t(`admin.activities.${data.activity}`, { defaultValue: data.activity })} ·{' '}
                {t('admin.accounts.since', { date: date(data.createdAt) })}
              </p>
              {data.blockedAt && (
                <p
                  className="mt-2 text-sm font-semibold text-danger-ink"
                  data-testid="admin-blocked"
                >
                  {t('admin.accounts.blockedSince', {
                    date: date(data.blockedAt),
                    reason: data.blockReason ?? '',
                  })}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={secondaryBtn}
                onClick={onWrite}
                data-testid="admin-write-client"
              >
                <Messages size={16} aria-hidden="true" />
                {t('support.writeClient')}
              </button>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => setAdding(true)}
                data-testid="admin-add-establishment"
              >
                <Plus size={16} aria-hidden="true" />
                {t('admin.establishments.add')}
              </button>
              <button
                type="button"
                className={data.blockedAt ? secondaryBtn : dangerBtn}
                onClick={() => setBlocking(true)}
                data-testid="admin-block"
              >
                {data.blockedAt ? (
                  <Check size={16} aria-hidden="true" />
                ) : (
                  <Ban size={16} aria-hidden="true" />
                )}
                {t(data.blockedAt ? 'admin.accounts.unblock' : 'admin.accounts.block')}
              </button>
            </div>
          </article>
          <div className="grid gap-4 lg:grid-cols-2">
            {data.establishmentsList.map((e) => (
              <EstablishmentCard
                key={e.id}
                e={e}
                coupons={data.coupons.filter((c) => c.establishmentId === e.id)}
              />
            ))}
          </div>
          <Invoices invoices={data.invoices} />
          {blocking && (
            <ReasonModal
              title={t(
                data.blockedAt ? 'admin.accounts.unblockTitle' : 'admin.accounts.blockTitle',
                {
                  name: data.name,
                },
              )}
              hint={t(data.blockedAt ? 'admin.accounts.unblockHint' : 'admin.accounts.blockHint')}
              danger={!data.blockedAt}
              action={useBlock}
              input={(reason) => ({ id: data.id, block: !data.blockedAt, reason })}
              onClose={() => setBlocking(false)}
            />
          )}
          {adding && <AddEstablishment accountId={data.id} onClose={() => setAdding(false)} />}
        </>
      )}
    </section>
  );
}

function ModulesText({ modules }: { modules: LicensedModule[] }) {
  const { t } = useTranslation();
  if (modules.length === 0) return <>{t('admin.subscription.none')}</>;
  return <>{modules.map((m) => t(`portal.modules.${m}`)).join(' + ')}</>;
}

function EstablishmentCard({ e, coupons }: { e: AdminEstablishment; coupons: AdminCoupon[] }) {
  const { t } = useTranslation();
  const { date, dateTime } = useFormat();
  const [issuing, setIssuing] = useState(false);
  const [revokeStation, setRevokeStation] = useState<{ id: string; label: string } | null>(null);
  const [revokeCoupon, setRevokeCoupon] = useState<AdminCoupon | null>(null);
  const uploadsCls =
    e.uploads === 'ok'
      ? 'text-success-ink'
      : e.uploads === 'late'
        ? 'text-warning-ink'
        : 'text-muted';
  return (
    <article
      className={`${cardCls} flex flex-col gap-3 p-4`}
      data-testid={`admin-est-${e.reference}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Building2 size={16} aria-hidden="true" />
          {e.name}
        </h3>
        <span className="text-xs font-semibold text-muted">{e.reference}</span>
      </div>
      <p className="text-sm" data-testid={`admin-subscription-${e.reference}`}>
        <ModulesText modules={e.subscription.modules} />
        {e.subscription.expiresOn &&
          ` · ${t('admin.subscription.until', { date: date(e.subscription.expiresOn) })}`}
      </p>
      <p className="text-sm">
        <span className={`font-semibold ${uploadsCls}`}>{t(`portal.uploads.${e.uploads}`)}</span>
        {e.lastZ &&
          ` · ${t('admin.establishments.lastZ', { number: e.lastZ.number, at: dateTime(e.lastZ.receivedAt) })}`}
        {` · ${t('admin.establishments.zCount', { count: e.zCount })}`}
      </p>
      {/* Lot C — coordonnées de facturation du client */}
      <div className="text-sm" data-testid={`admin-billing-${e.reference}`}>
        {billingComplete(e.billing) && e.billing ? (
          <p className="text-muted">
            <span className="font-semibold text-ink">{t('admin.billing.title')} : </span>
            {[
              e.billing.legalName,
              e.billing.address,
              e.billing.city,
              e.billing.taxId && `NIF ${e.billing.taxId}`,
              e.billing.rccm && `RCCM ${e.billing.rccm}`,
              e.billing.idNat && `Id. Nat. ${e.billing.idNat}`,
              e.billing.billingEmail,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : (
          <p className="font-semibold text-warning-ink">{t('admin.billing.incomplete')}</p>
        )}
      </div>

      <div className="border-t border-line pt-2">
        <h4 className="text-sm font-semibold">{t('admin.stations.title')}</h4>
        {e.stations.length === 0 ? (
          <p className="text-sm text-muted">{t('admin.stations.none')}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {e.stations.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className={s.revokedAt ? 'text-muted line-through' : ''}>
                  {s.label}
                  <span className="ml-2 text-xs text-muted">
                    {s.lastSeenAt
                      ? t('admin.stations.lastSeen', { at: dateTime(s.lastSeenAt) })
                      : t('admin.stations.activated', { at: dateTime(s.activatedAt) })}
                  </span>
                </span>
                {!s.revokedAt && (
                  <button
                    type="button"
                    className="min-h-10 px-2 text-sm font-semibold text-danger-ink"
                    onClick={() => setRevokeStation({ id: s.id, label: s.label })}
                  >
                    {t('admin.stations.revoke')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-line pt-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">{t('admin.coupons.title')}</h4>
          <button
            type="button"
            className={primaryBtn}
            onClick={() => setIssuing(true)}
            data-testid={`admin-issue-${e.reference}`}
          >
            <Plus size={16} aria-hidden="true" />
            {t('admin.coupons.issue')}
          </button>
        </div>
        {coupons.length === 0 ? (
          <p className="text-sm text-muted">{t('admin.coupons.none')}</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {coupons.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 rounded-xl bg-sunken p-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={c.revokedAt ? 'text-muted line-through' : 'font-semibold'}>
                    <ModulesText modules={c.modules} /> ·{' '}
                    {t('admin.subscription.until', { date: date(c.expiresOn) })}
                  </span>
                  <span className="text-xs text-muted">
                    {c.revokedAt
                      ? t('admin.coupons.revoked')
                      : c.redeemedAt
                        ? t('admin.coupons.redeemed', { at: dateTime(c.redeemedAt) })
                        : t('admin.coupons.waiting')}
                  </span>
                </div>
                <span className="text-xs text-muted">
                  {t('admin.coupons.issuedAt', { at: dateTime(c.issuedAt) })}
                  {c.paymentRef && ` · ${t('admin.coupons.payment', { ref: c.paymentRef })}`}
                </span>
                {c.code && <CopyCode code={c.code} />}
                {c.code && <ResendButton couponId={c.id} />}
                {!c.revokedAt && (
                  <button
                    type="button"
                    className="min-h-10 self-start text-sm font-semibold text-danger-ink"
                    onClick={() => setRevokeCoupon(c)}
                  >
                    {t('admin.coupons.revoke')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {issuing && <IssueCoupon e={e} onClose={() => setIssuing(false)} />}
      {revokeStation && (
        <ReasonModal
          title={t('admin.stations.revokeTitle', { name: revokeStation.label })}
          hint={t('admin.stations.revokeHint')}
          danger
          action={useRevokeStation}
          input={(reason) => ({ id: revokeStation.id, reason })}
          onClose={() => setRevokeStation(null)}
        />
      )}
      {revokeCoupon && (
        <ReasonModal
          title={t('admin.coupons.revokeTitle')}
          hint={t('admin.coupons.revokeHint')}
          danger
          action={useRevokeCoupon}
          input={(reason) => ({ id: revokeCoupon.id, reason })}
          onClose={() => setRevokeCoupon(null)}
        />
      )}
    </article>
  );
}

function CopyCode({ code }: { code: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code
        className="max-w-full break-all rounded-lg bg-surface p-2 text-xs"
        data-testid="admin-coupon-code"
      >
        {code}
      </code>
      <button
        type="button"
        className={secondaryBtn}
        onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => setCopied(true));
        }}
      >
        {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        {t(copied ? 'admin.coupons.copied' : 'admin.coupons.copy')}
      </button>
    </div>
  );
}

/**
 * Paiements d'abonnement, lot 1 — paiements déclarés par les clients.
 * Vérifier sur le téléphone Mobile Money, puis valider (coupon + facture,
 * envoyés au client) ou refuser avec un motif (envoyé au client).
 */
function Payments({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'pending' | 'all'>('pending');
  const { data, error } = usePayments(status);
  const paged = usePaged(data?.payments ?? []);
  const [approving, setApproving] = useState<AdminPayment | null>(null);
  const [rejecting, setRejecting] = useState<AdminPayment | null>(null);
  return (
    <section className="flex flex-col gap-4" data-testid="admin-payments">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">{t('admin.payments.title')}</h2>
          <p className="text-sm text-muted">{t('admin.payments.hint')}</p>
        </div>
        <div className="flex gap-1" role="radiogroup">
          {(['pending', 'all'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={status === s}
              onClick={() => setStatus(s)}
              className={`min-h-10 rounded-full border px-4 text-sm font-semibold ${
                status === s ? 'border-primary bg-primary text-on-primary' : 'border-line'
              }`}
            >
              {t(`admin.payments.filter.${s}`)}
            </button>
          ))}
        </div>
      </div>
      <ErrorLine error={error} />
      {data && data.payments.length === 0 && (
        <p className={`${cardCls} p-4 text-sm text-muted`}>{t('admin.payments.none')}</p>
      )}
      <ul className="flex flex-col gap-3">
        {paged.items.map((p) => (
          <PaymentCard
            key={p.id}
            p={p}
            onOpen={onOpen}
            onApprove={() => setApproving(p)}
            onReject={() => setRejecting(p)}
          />
        ))}
      </ul>
      {paged.pager}
      {approving && <ApprovePayment p={approving} onClose={() => setApproving(null)} />}
      {rejecting && <RejectPayment p={rejecting} onClose={() => setRejecting(null)} />}
    </section>
  );
}

function paidText(p: AdminPayment, locale: string) {
  return formatMoney(p.amount, p.currency, locale);
}

function PaymentCard({
  p,
  onOpen,
  onApprove,
  onReject,
}: {
  p: AdminPayment;
  onOpen: (id: string) => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { dateTime } = useFormat();
  const usd = useUsd();
  const offer = p.modules.map((m) => t(`portal.modules.${m}`)).join(' + ');
  const tone =
    p.status === 'approved'
      ? 'text-success-ink'
      : p.status === 'rejected'
        ? 'text-danger-ink'
        : p.status === 'cancelled'
          ? 'text-muted'
          : 'text-accent-ink';
  return (
    <li className={`${cardCls} flex flex-col gap-2 p-4`} data-testid={`admin-payment-${p.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <button
          type="button"
          className="text-left text-base font-bold text-primary"
          onClick={() => onOpen(p.accountId)}
        >
          {p.establishmentName}
        </button>
        <span className={`text-sm font-semibold ${tone}`}>
          {t(`portal.pay.status.${p.status}`)}
        </span>
      </div>
      <p className="text-sm text-muted">
        {p.accountName} · {p.accountEmail} · {p.reference} · {dateTime(p.createdAt)}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{t('admin.payments.offer')}</dt>
        <dd>
          {offer} ·{' '}
          {p.yearly ? t('portal.pay.oneYear') : t('portal.pay.months', { count: p.months })}
          {p.yearly && ` (${t('admin.payments.yearly')})`}
        </dd>
        <dt className="text-muted">{t('admin.payments.expected')}</dt>
        <dd className="tabular-nums">{usd(p.expectedTtcCents)}</dd>
        <dt className="text-muted">{t('admin.payments.declared')}</dt>
        <dd className="font-semibold tabular-nums">
          {paidText(p, i18n.language)} · {p.network} · {p.payerPhone}
        </dd>
        <dt className="text-muted">{t('admin.payments.ref')}</dt>
        <dd className="font-mono">{p.operatorRef}</dd>
        {p.note && (
          <>
            <dt className="text-muted">{t('admin.payments.note')}</dt>
            <dd>« {p.note} »</dd>
          </>
        )}
        {p.reason && (
          <>
            <dt className="text-muted">{t('admin.payments.reason')}</dt>
            <dd>{p.reason}</dd>
          </>
        )}
      </dl>
      {p.status === 'pending' && (
        <>
          {p.duplicateRef && (
            <p
              className="rounded-lg bg-danger-soft p-2 text-sm font-semibold text-danger-ink"
              data-testid="admin-payment-duplicate"
            >
              {t('admin.payments.duplicate')}
            </p>
          )}
          {p.amountMismatch === true && (
            <p
              className="rounded-lg bg-accent-soft p-2 text-sm font-semibold text-accent-ink"
              data-testid="admin-payment-mismatch"
            >
              {t('admin.payments.mismatch')}
            </p>
          )}
          {p.amountMismatch === null && (
            <p className="rounded-lg bg-accent-soft p-2 text-sm text-accent-ink">
              {t('admin.payments.francs')}
            </p>
          )}
          <p className="text-xs text-muted">{t('admin.payments.checkPhone')}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryBtn}
              onClick={onApprove}
              data-testid={`admin-payment-approve-${p.id}`}
            >
              <Check size={16} aria-hidden="true" />
              {t('admin.payments.approve')}
            </button>
            <button
              type="button"
              className={secondaryBtn}
              onClick={onReject}
              data-testid={`admin-payment-reject-${p.id}`}
            >
              {t('admin.payments.reject')}
            </button>
          </div>
        </>
      )}
    </li>
  );
}

function ApprovePayment({ p, onClose }: { p: AdminPayment; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const approve = useApprovePayment();
  return (
    <Modal
      title={t('admin.payments.approveTitle', { name: p.establishmentName })}
      onClose={onClose}
    >
      {approve.data ? (
        <IssuedResult issued={approve.data} onClose={onClose} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            {t('admin.payments.approveConfirm', {
              amount: paidText(p, i18n.language),
              network: p.network,
              ref: p.operatorRef,
            })}
          </p>
          <ErrorLine error={approve.error} />
          <button
            type="button"
            className={`${primaryBtn} self-start`}
            disabled={approve.isPending}
            onClick={() => approve.mutate(p.id)}
            data-testid="admin-payment-approve-confirm"
          >
            {t('admin.payments.approveGo')}
          </button>
        </div>
      )}
    </Modal>
  );
}

function RejectPayment({ p, onClose }: { p: AdminPayment; onClose: () => void }) {
  const { t } = useTranslation();
  const reject = useRejectPayment();
  const [reason, setReason] = useState('');
  return (
    <Modal title={t('admin.payments.rejectTitle', { name: p.establishmentName })} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          reject.mutate({ id: p.id, reason: reason.trim() }, { onSuccess: onClose });
        }}
      >
        <Field label={t('admin.payments.rejectReason')}>
          <textarea
            className={`${inputCls} min-h-24`}
            value={reason}
            maxLength={300}
            onChange={(ev) => setReason(ev.target.value)}
            placeholder={t('admin.payments.rejectPlaceholder')}
            data-testid="admin-payment-reject-reason"
          />
        </Field>
        <p className="text-xs text-muted">{t('admin.payments.rejectHint')}</p>
        <ErrorLine error={reject.error} />
        <button
          type="submit"
          className={`${dangerBtn} self-start`}
          disabled={reject.isPending || reason.trim().length < 3}
          data-testid="admin-payment-reject-confirm"
        >
          {t('admin.payments.rejectGo')}
        </button>
      </form>
    </Modal>
  );
}

/**
 * Messagerie façon WhatsApp : une conversation par client, à son nom. Sur
 * écran large, la liste à gauche et la discussion à droite (WhatsApp Web) ;
 * sur téléphone, l'une puis l'autre. Le client voit « Servelly ».
 */
function AdminMessages({
  onOpen,
  openId,
  setOpenId,
}: {
  onOpen: (id: string) => void;
  openId: string | null;
  setOpenId: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'open' | 'all'>('open');
  const [q, setQ] = useState('');
  const { data, error } = useConversations(status);
  const term = q.trim().toLowerCase();
  const list = (data?.conversations ?? []).filter(
    (c) =>
      !term ||
      c.accountName.toLowerCase().includes(term) ||
      c.accountEmail.toLowerCase().includes(term),
  );
  const paged = usePaged(list);
  return (
    <section className="flex flex-col gap-3" data-testid="admin-messages">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">{t('support.title')}</h2>
          <p className="text-sm text-muted">{t('support.adminHint')}</p>
        </div>
        <div className="flex gap-1" role="radiogroup">
          {(['open', 'all'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={status === s}
              onClick={() => setStatus(s)}
              className={`min-h-10 rounded-full border px-4 text-sm font-semibold ${
                status === s ? 'border-primary bg-primary text-on-primary' : 'border-line'
              }`}
            >
              {t(`support.filter.${s}`)}
            </button>
          ))}
        </div>
      </div>
      <ErrorLine error={error} />
      <div
        className={`${cardCls} grid h-[min(80vh,800px)] overflow-hidden lg:grid-cols-[22rem_1fr]`}
      >
        <div
          className={`${openId ? 'hidden lg:flex' : 'flex'} min-h-0 flex-col border-line lg:border-r`}
        >
          <div className="shrink-0 border-b border-line p-2">
            <input
              className={`${inputCls} rounded-full`}
              type="search"
              value={q}
              onChange={(ev) => setQ(ev.target.value)}
              placeholder={t('support.searchClient')}
              aria-label={t('support.searchClient')}
              data-testid="admin-conversation-search"
            />
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {data && list.length === 0 && (
              <li className="p-4 text-sm text-muted">{t('support.none')}</li>
            )}
            {paged.items.map((x) => (
              <li key={x.accountId}>
                <ClientRow
                  title={x.accountName}
                  subtitle={x.shopName}
                  preview={x.preview}
                  at={x.lastMessageAt}
                  unread={x.unread}
                  closed={x.status === 'closed'}
                  onClick={() => setOpenId(x.accountId)}
                  testId={`admin-thread-${x.accountId}`}
                  tone="accent"
                  accountId={x.accountId}
                  hasLogo={x.hasLogo}
                  selected={x.accountId === openId}
                />
              </li>
            ))}
          </ul>
          {list.length > 25 && <div className="shrink-0 px-2 pb-2">{paged.pager}</div>}
        </div>
        <div className={`${openId ? 'flex' : 'hidden lg:flex'} min-h-0 flex-col`}>
          {openId ? (
            <AdminChat
              key={openId}
              accountId={openId}
              onBack={() => setOpenId(null)}
              onOpen={onOpen}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-sunken p-6 text-center text-sm text-muted">
              <Messages size={40} aria-hidden="true" />
              {t('support.pick')}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** Ligne d'un client : son logo en photo de profil, s'il a été reçu de la caisse */
function ClientRow({
  accountId,
  hasLogo,
  ...props
}: Parameters<typeof ThreadRow>[0] & { accountId: string; hasLogo: boolean }) {
  const logo = useClientLogo(accountId, hasLogo);
  return <ThreadRow {...props} image={logo} />;
}

function AdminChat({
  accountId,
  onBack,
  onOpen,
}: {
  accountId: string;
  onBack: () => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorMessage();
  const { data, error } = useConversation(accountId);
  const logo = useClientLogo(accountId, data?.hasLogo ?? false);
  const send = useSendToClient(accountId);
  const close = useCloseConversation();
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="admin-thread">
      <ChatHeader
        title={data?.accountName ?? '…'}
        subtitle={[data?.shopName, data?.accountEmail].filter(Boolean).join(' · ')}
        image={logo}
        onBack={onBack}
        backOnlySmall
        tone="accent"
        onTitleClick={() => onOpen(accountId)}
        action={
          data &&
          data.messages.length > 0 && (
            <button
              type="button"
              className="min-h-10 shrink-0 rounded-full px-3 text-sm font-semibold text-primary hover:bg-sunken"
              disabled={close.isPending}
              onClick={() => close.mutate({ accountId, open: data.status === 'closed' })}
              data-testid="admin-thread-close"
            >
              {t(data.status === 'closed' ? 'support.reopen' : 'support.close')}
            </button>
          )
        }
      />
      <ErrorLine error={error ?? close.error} />
      <MessageList fill messages={data?.messages ?? []} side="admin" load={loadAttachment} />
      {data?.status === 'closed' && data.messages.length > 0 && (
        <p className="bg-sunken px-3 pb-2 text-center text-xs text-muted">
          {t('support.closedHint')}
        </p>
      )}
      <Composer
        placeholder={t('support.replyPlaceholder')}
        pending={send.isPending}
        error={send.error ? errorText(send.error) : null}
        sendLabel={t('support.sendToClient')}
        onSend={(body, attachment, done) =>
          send.mutate({ body, ...(attachment ? { attachment } : {}) }, { onSuccess: done })
        }
      />
    </div>
  );
}

/** Coupon émis : dates, facture, e-mail parti ou non, code à copier */
function IssuedResult({ issued, onClose }: { issued: AdminCouponIssued; onClose: () => void }) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const usd = useUsd();
  return (
    <div className="flex flex-col gap-3" data-testid="admin-coupon-issued">
      <p className="text-sm font-semibold text-success-ink">
        {t('admin.coupons.issuedFor', {
          from: date(issued.startsOn),
          to: date(issued.coupon.expiresOn),
        })}
      </p>
      <p className="text-sm" data-testid="admin-issued-invoice">
        {t('admin.invoices.issued', {
          number: issued.invoice.number,
          amount: usd(issued.invoice.ttcCents),
        })}
      </p>
      <p
        className={`text-sm ${issued.emailed ? 'text-muted' : 'font-semibold text-warning-ink'}`}
        data-testid="admin-issued-email"
      >
        {t(issued.emailed ? 'admin.coupons.emailed' : 'admin.coupons.emailFailed', {
          email: issued.emailTo,
        })}
      </p>
      <p className="text-sm text-muted">{t('admin.coupons.sendHint')}</p>
      {issued.coupon.code && <CopyCode code={issued.coupon.code} />}
      <button
        type="button"
        className={`${secondaryBtn} self-start`}
        onClick={() => void openInvoicePdf(issued.invoice.id)}
      >
        <Receipt size={16} aria-hidden="true" />
        {t('admin.invoices.open')}
      </button>
      <button type="button" className={`${primaryBtn} self-start`} onClick={onClose}>
        {t('admin.done')}
      </button>
    </div>
  );
}

function IssueCoupon({ e, onClose }: { e: AdminEstablishment; onClose: () => void }) {
  const { t } = useTranslation();
  const issue = useIssueCoupon();
  const [modules, setModules] = useState<LicensedModule[]>(e.subscription.modules);
  const [months, setMonths] = useState(1);
  const [paymentRef, setPaymentRef] = useState('');
  const [discount, setDiscount] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const discountCents = discount.trim() ? parseUsdToCents(discount) : 0;
  const quote = useQuote({ modules, months, discountCents: discountCents ?? 0 });
  const issued = issue.data;
  return (
    <Modal title={t('admin.coupons.issueTitle', { name: e.name })} onClose={onClose}>
      {issued ? (
        <IssuedResult issued={issued} onClose={onClose} />
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            issue.mutate({
              establishmentId: e.id,
              modules,
              months,
              ...(paymentRef.trim() ? { paymentRef: paymentRef.trim() } : {}),
              ...(discountCents ? { discountCents, discountReason: discountReason.trim() } : {}),
            });
          }}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-base font-medium">{t('admin.coupons.modules')}</legend>
            {LICENSED_MODULES.map((m) => (
              <label key={m} className="flex min-h-10 items-center gap-2 text-sm">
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
                  data-testid={`admin-module-${m}`}
                />
                {t(`portal.modules.${m}`)}
              </label>
            ))}
          </fieldset>
          <Field label={t('admin.coupons.months')}>
            <input
              className={inputCls}
              type="number"
              min={1}
              max={36}
              value={months}
              onChange={(ev) => setMonths(Number(ev.target.value))}
              required
              data-testid="admin-months"
            />
          </Field>
          <Field label={t('admin.coupons.paymentRef')}>
            <input
              className={inputCls}
              value={paymentRef}
              onChange={(ev) => setPaymentRef(ev.target.value)}
              maxLength={80}
              placeholder={t('admin.coupons.paymentRefHint')}
              data-testid="admin-payment-ref"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('admin.coupons.discount')}>
              <input
                className={inputCls}
                inputMode="decimal"
                value={discount}
                onChange={(ev) => setDiscount(ev.target.value)}
                placeholder="0"
                data-testid="admin-discount"
              />
            </Field>
            {discountCents !== 0 && (
              <Field label={t('admin.coupons.discountReason')}>
                <input
                  className={inputCls}
                  value={discountReason}
                  onChange={(ev) => setDiscountReason(ev.target.value)}
                  minLength={3}
                  maxLength={300}
                  required
                  data-testid="admin-discount-reason"
                />
              </Field>
            )}
          </div>
          <QuoteBox
            quote={quote.data}
            error={quote.error}
            invalidDiscount={discountCents === null}
          />
          <p className="text-sm text-muted">{t('admin.coupons.renewHint')}</p>
          <ErrorLine error={issue.error} />
          <button
            type="submit"
            className={`${primaryBtn} self-start`}
            disabled={
              issue.isPending ||
              modules.length === 0 ||
              months < 1 ||
              months > 36 ||
              !quote.data ||
              discountCents === null ||
              (discountCents > 0 && discountReason.trim().length < 3)
            }
            data-testid="admin-issue-submit"
          >
            {t('admin.coupons.issueSubmit')}
          </button>
        </form>
      )}
    </Modal>
  );
}

/** Action sensible : motif obligatoire, gardé au journal (règles 5 et 7) */
function ReasonModal<T>({
  title,
  hint,
  danger,
  action,
  input,
  onClose,
}: {
  title: string;
  hint: string;
  danger?: boolean;
  action: () => {
    mutate: (v: T, o: { onSuccess: () => void }) => void;
    isPending: boolean;
    error: unknown;
  };
  input: (reason: string) => T;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const mutation = action();
  const [reason, setReason] = useState('');
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate(input(reason.trim()), { onSuccess: onClose });
        }}
      >
        <p className="text-sm text-muted">{hint}</p>
        <Field label={t('admin.reason')}>
          <input
            className={inputCls}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            minLength={3}
            maxLength={300}
            required
            data-testid="admin-reason"
          />
        </Field>
        <ErrorLine error={mutation.error} />
        <button
          type="submit"
          className={`${danger ? dangerBtn : primaryBtn} self-start`}
          disabled={mutation.isPending || reason.trim().length < 3}
          data-testid="admin-reason-submit"
        >
          {t('admin.confirm')}
        </button>
      </form>
    </Modal>
  );
}

function AddEstablishment({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const add = useAddEstablishment();
  const [name, setName] = useState('');
  return (
    <Modal title={t('admin.establishments.add')} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate({ accountId, name: name.trim() }, { onSuccess: onClose });
        }}
      >
        <Field label={t('admin.establishments.name')}>
          <input
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            minLength={2}
            maxLength={120}
            required
            data-testid="admin-establishment-name"
          />
        </Field>
        <p className="text-sm text-muted">{t('admin.establishments.addHint')}</p>
        <ErrorLine error={add.error} />
        <button
          type="submit"
          className={`${primaryBtn} self-start`}
          disabled={add.isPending || name.trim().length < 2}
          data-testid="admin-establishment-save"
        >
          {t('admin.establishments.create')}
        </button>
      </form>
    </Modal>
  );
}

/** Sécurité, lot 1 — messages suspects signalés par les clients */
/** Sécurité, lot 4 — surveillance des connexions (portail et console, 24 h) */
function Activity() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const { data, error } = useSecurityActivity();
  const block = useBlockIp();
  const unblock = useUnblockIp();
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [hours, setHours] = useState(24);
  const wave = data ? data.failed10min >= data.alertThreshold : false;
  const submitBlock = (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    block.mutate(
      { ip: target, reason: reason.trim(), hours },
      {
        onSuccess: () => {
          setTarget(null);
          setReason('');
        },
      },
    );
  };
  return (
    <div className="flex flex-col gap-4" data-testid="admin-activity">
      <div>
        <h2 className="text-lg font-bold">{t('admin.activity.title')}</h2>
        <p className="text-sm text-muted">
          {t('admin.activity.help', { threshold: data?.alertThreshold ?? 50 })}
        </p>
      </div>
      <ErrorLine error={error ?? block.error ?? unblock.error} />
      {wave && (
        <p
          role="alert"
          className="rounded-xl bg-danger-soft px-4 py-3 text-sm font-semibold text-danger-ink"
          data-testid="admin-activity-wave"
        >
          {t('admin.activity.wave', { count: data?.failed10min ?? 0 })}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label={t('admin.activity.ok24h')} value={data?.ok24h ?? 0} />
        <Stat
          label={t('admin.activity.failed24h')}
          value={data?.failed24h ?? 0}
          {...((data?.failed24h ?? 0) > 0 ? { tone: 'warning' as const } : {})}
        />
        <Stat
          label={t('admin.activity.failed10min')}
          value={data?.failed10min ?? 0}
          {...(wave ? { tone: 'danger' as const } : {})}
        />
      </div>

      <div className={`${cardCls} flex flex-col gap-3 p-4`}>
        <h3 className="font-semibold">{t('admin.activity.topIps')}</h3>
        {data && data.topIps.length === 0 && (
          <p className="text-sm text-muted">{t('admin.activity.noFailures')}</p>
        )}
        <ul className="flex flex-col divide-y divide-line">
          {(data?.topIps ?? []).map((ip) => (
            <li
              key={ip.ip}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              data-testid={`admin-ip-${ip.ip}`}
            >
              <span className="flex flex-col">
                <span className="font-mono font-semibold">{ip.ip}</span>
                <span className="text-xs text-muted">
                  {t('admin.activity.ipLine', {
                    failed: ip.failed,
                    emails: ip.emails,
                    when: dateTime(ip.lastAt),
                  })}
                </span>
              </span>
              {ip.blocked ? (
                <span className="rounded-full bg-danger-soft px-3 py-1 text-xs font-semibold text-danger-ink">
                  {t('admin.activity.blockedTag')}
                </span>
              ) : (
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={() => setTarget(ip.ip)}
                  data-testid={`admin-ip-block-${ip.ip}`}
                >
                  <Ban size={14} aria-hidden="true" /> {t('admin.activity.block')}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      {(data?.blocked.length ?? 0) > 0 && (
        <div className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="admin-blocked-ips">
          <h3 className="font-semibold">{t('admin.activity.blockedTitle')}</h3>
          <ul className="flex flex-col divide-y divide-line">
            {(data?.blocked ?? []).map((b) => (
              <li
                key={b.ip}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span className="flex flex-col">
                  <span className="font-mono font-semibold">{b.ip}</span>
                  <span className="text-xs text-muted">
                    {t('admin.activity.blockedLine', {
                      reason: b.reason,
                      until: dateTime(b.expiresAt),
                    })}
                  </span>
                </span>
                <button
                  type="button"
                  className={secondaryBtn}
                  disabled={unblock.isPending}
                  onClick={() => unblock.mutate(b.ip)}
                  data-testid={`admin-ip-unblock-${b.ip}`}
                >
                  {t('admin.activity.unblock')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={`${cardCls} flex flex-col gap-2 p-4`}>
        <h3 className="font-semibold">{t('admin.activity.recent')}</h3>
        {data && data.recent.length === 0 && (
          <p className="text-sm text-muted">{t('admin.activity.noFailures')}</p>
        )}
        <ul className="flex flex-col gap-1 text-sm" data-testid="admin-activity-recent">
          {(data?.recent ?? []).map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex flex-wrap gap-x-3">
              <span className="text-muted">{dateTime(e.at)}</span>
              <span className="font-semibold">{e.email}</span>
              <span className="font-mono text-muted">{e.ip ?? '—'}</span>
              <span className="text-muted">
                {t(`admin.activity.methods.${e.method}`, { defaultValue: e.method })} ·{' '}
                {t(`admin.activity.reasons.${e.reason ?? 'OTHER'}`, {
                  defaultValue: e.reason ?? '',
                })}{' '}
                · {e.device}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {target && (
        <Modal
          title={t('admin.activity.blockTitle', { ip: target })}
          onClose={() => setTarget(null)}
        >
          <form className="flex flex-col gap-3" onSubmit={submitBlock}>
            <p className="rounded-xl bg-accent-soft px-4 py-3 text-sm text-accent-ink">
              {t('admin.activity.sharedIpWarning')}
            </p>
            <Field label={t('admin.activity.reason')}>
              <input
                className={inputCls}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                minLength={3}
                maxLength={200}
                data-testid="admin-block-reason"
              />
            </Field>
            <Field label={t('admin.activity.duration')}>
              <select
                className={inputCls}
                value={hours}
                onChange={(e) => setHours(Number(e.target.value))}
                data-testid="admin-block-hours"
              >
                {[1, 24, 168, 720].map((h) => (
                  <option key={h} value={h}>
                    {t(`admin.activity.hours.${h}`)}
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className={dangerBtn}
                disabled={block.isPending}
                data-testid="admin-block-confirm"
              >
                {t('admin.activity.block')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Security({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const { data, error } = useSecurityReports();
  const handle = useHandleReport();
  const open = data?.reports.filter((r) => !r.handledAt).length ?? 0;
  return (
    <section className="flex flex-col gap-4" data-testid="admin-security">
      <Activity />
      <ErrorLine error={error ?? handle.error} />
      <div>
        <h2 className="text-lg font-bold">{t('admin.security.reports')}</h2>
        <p className="text-sm text-muted">{t('admin.security.reportsHelp', { count: open })}</p>
      </div>
      {data && data.reports.length === 0 && (
        <p className="text-sm text-muted">{t('admin.security.none')}</p>
      )}
      <ul className="flex flex-col gap-3">
        {(data?.reports ?? []).map((r) => (
          <li
            key={r.id}
            className={`${cardCls} flex flex-col gap-2 p-4 ${r.handledAt ? 'opacity-60' : ''}`}
            data-testid={`admin-report-${r.id}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <button
                type="button"
                className="font-semibold text-primary underline-offset-2 hover:underline"
                onClick={() => onOpen(r.accountId)}
              >
                {r.accountName} · {r.accountEmail}
              </button>
              <span className="text-muted">
                {t(`portal.security.report.channels.${r.channel}`, { defaultValue: r.channel })} ·{' '}
                {dateTime(r.createdAt)}
              </span>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm">{r.message}</p>
            {r.handledAt ? (
              <p className="text-xs font-semibold text-success-ink">
                {t('admin.security.handledOn', { date: dateTime(r.handledAt) })}
              </p>
            ) : (
              <button
                type="button"
                className={`${secondaryBtn} self-start`}
                disabled={handle.isPending}
                onClick={() => handle.mutate(r.id)}
                data-testid={`admin-report-handle-${r.id}`}
              >
                {t('admin.security.markHandled')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Audit() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const { data, error } = useAudit();
  const paged = usePaged(data?.entries ?? []);
  return (
    <section className="flex flex-col gap-4" data-testid="admin-audit">
      <ErrorLine error={error} />
      {data && (
        <p
          className={`text-sm font-semibold ${data.chainOk ? 'text-success-ink' : 'text-danger-ink'}`}
        >
          {t(data.chainOk ? 'admin.audit.chainOk' : 'admin.audit.chainBroken')}
        </p>
      )}
      {data && (
        <div className={`${cardCls} overflow-x-auto`}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="p-3">{t('admin.audit.when')}</th>
                <th className="p-3">{t('admin.audit.who')}</th>
                <th className="p-3">{t('admin.audit.what')}</th>
                <th className="p-3">{t('admin.audit.target')}</th>
                <th className="p-3">{t('admin.reason')}</th>
              </tr>
            </thead>
            <tbody>
              {paged.items.map((e) => (
                <tr key={e.seq} className="border-b border-line last:border-0">
                  <td className="whitespace-nowrap p-3">{dateTime(e.at)}</td>
                  <td className="p-3">{e.adminName ?? '—'}</td>
                  <td className="p-3">{t(`admin.audit.actions.${e.action}`)}</td>
                  <td className="p-3">{e.targetLabel ?? '—'}</td>
                  <td className="p-3">{e.reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && paged.pager}
    </section>
  );
}

/** Montants en dollars (cents entiers), avec la langue de la console */
function useUsd() {
  const { i18n } = useTranslation();
  return (cents: number) => formatMoney(cents, 'USD', i18n.language);
}

/** Saisie en dollars (« 25 », « 25,50 ») → cents ; null si invalide. Jamais de nombre à virgule. */
function parseUsdToCents(input: string): number | null {
  const m = /^\s*(\d{1,7})(?:[.,](\d{1,2}))?\s*$/.exec(input);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
}

/** F17.12 — montant calculé par le serveur avant d'émettre */
function QuoteBox({
  quote,
  error,
  invalidDiscount,
}: {
  quote: AdminQuoteResponse | undefined;
  error: unknown;
  invalidDiscount: boolean;
}) {
  const { t } = useTranslation();
  const usd = useUsd();
  if (invalidDiscount)
    return <p className="text-sm text-danger-ink">{t('admin.coupons.discountInvalid')}</p>;
  if (error) return <ErrorLine error={error} />;
  if (!quote) return null;
  return (
    <dl
      className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-sunken p-3 text-sm"
      data-testid="admin-quote"
    >
      <dt className="text-muted">
        {quote.yearly
          ? t('admin.quote.yearly')
          : t(quote.source === 'combo' ? 'admin.quote.monthlyCombo' : 'admin.quote.monthlySum')}
      </dt>
      <dd className="text-right" data-testid="admin-quote-unit">
        {usd(quote.monthlyHtCents)}
      </dd>
      {quote.discountCents > 0 && (
        <>
          <dt className="text-muted">{t('admin.quote.discount')}</dt>
          <dd className="text-right">{usd(-quote.discountCents)}</dd>
        </>
      )}
      <dt className="text-muted">{t('admin.quote.ht')}</dt>
      <dd className="text-right">{usd(quote.htCents)}</dd>
      <dt className="text-muted">{t('admin.quote.vat', { rate: quote.vatRateBp / 100 })}</dt>
      <dd className="text-right">{usd(quote.vatCents)}</dd>
      <dt className="font-semibold">{t('admin.quote.ttc')}</dt>
      <dd className="text-right font-semibold" data-testid="admin-quote-ttc">
        {usd(quote.ttcCents)}
      </dd>
    </dl>
  );
}

function ResendButton({ couponId }: { couponId: string }) {
  const { t } = useTranslation();
  const resend = useResendCoupon();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="min-h-10 text-sm font-semibold text-primary"
        disabled={resend.isPending}
        onClick={() => resend.mutate(couponId)}
      >
        {t('admin.coupons.resend')}
      </button>
      {resend.isSuccess && (
        <span className="text-xs text-success-ink">{t('admin.coupons.resent')}</span>
      )}
      <ErrorLine error={resend.error} />
    </div>
  );
}

/** F17.12 — factures et avoirs du client */
function Invoices({ invoices }: { invoices: InvoiceSummary[] }) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const usd = useUsd();
  return (
    <section className={`${cardCls} flex flex-col gap-2 p-4`} data-testid="admin-invoices">
      <h3 className="flex items-center gap-2 text-base font-bold">
        <Receipt size={16} aria-hidden="true" />
        {t('admin.invoices.title')}
      </h3>
      {invoices.length === 0 ? (
        <p className="text-sm text-muted">{t('admin.invoices.none')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {invoices.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              <span>
                <span className="font-semibold">{i.number}</span> · {date(i.issuedAt)} ·{' '}
                {i.establishmentName}
                {i.creditedBy && (
                  <span className="ml-2 text-xs text-muted">
                    {t('admin.invoices.creditedBy', { number: i.creditedBy })}
                  </span>
                )}
              </span>
              <span className="flex items-center gap-3">
                <span className={i.kind === 'credit' ? 'text-danger-ink' : 'font-semibold'}>
                  {usd(i.ttcCents)}
                </span>
                <button
                  type="button"
                  className="min-h-10 text-sm font-semibold text-primary"
                  onClick={() => void openInvoicePdf(i.id)}
                >
                  {t('admin.invoices.pdf')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** F17.12 — onglet Tarifs : prix mensuels HT et mentions légales des factures */
function Prices() {
  const { t } = useTranslation();
  const usd = useUsd();
  const { data, error } = usePrices();
  const setPrice = useSetPrice();
  const del = useDeletePrice();
  const [modules, setModules] = useState<LicensedModule[]>([]);
  const [amount, setAmount] = useState('');
  const cents = parseUsdToCents(amount);
  // Tarif annuel propre (facultatif) : vide = 12 × le prix mensuel
  const [yearAmount, setYearAmount] = useState('');
  const yearCents = yearAmount.trim() === '' ? null : parseUsdToCents(yearAmount);
  const yearInvalid = yearAmount.trim() !== '' && yearCents === null;
  const toText = (c: number) => String(c / 100).replace('.', ',');
  // « Modifier » remplit le formulaire plus bas : on l'amène à l'écran et on met le curseur dans le prix
  const formRef = useRef<HTMLFormElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const edit = (m: LicensedModule[], c: number, y: number | null) => {
    setModules(m);
    setAmount(toText(c));
    setYearAmount(y === null ? '' : toText(y));
    setEditing(m.map((x) => t(`portal.modules.${x}`)).join(' + '));
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      amountRef.current?.focus({ preventScroll: true });
      amountRef.current?.select();
    });
  };
  const ttc = (c: number) => c + Math.floor((c * (data?.vatRateBp ?? 1600) + 5000) / 10000);
  const label = (m: LicensedModule[]) => m.map((x) => t(`portal.modules.${x}`)).join(' + ');
  return (
    <section className="flex flex-col gap-4" data-testid="admin-prices">
      <div>
        <h2 className="text-lg font-bold">{t('admin.prices.title')}</h2>
        <p className="text-sm text-muted">
          {t('admin.prices.hint', { rate: (data?.vatRateBp ?? 1600) / 100 })}
        </p>
      </div>
      <ErrorLine error={error} />
      {data && (
        <div className={`${cardCls} overflow-x-auto`}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="p-3">{t('admin.prices.offer')}</th>
                <th className="p-3 text-right">{t('admin.prices.monthlyHt')}</th>
                <th className="p-3 text-right">{t('admin.prices.monthlyTtc')}</th>
                <th className="p-3 text-right">{t('admin.prices.yearlyHt')}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {data.prices.length === 0 && (
                <tr>
                  <td className="p-3 text-muted" colSpan={5}>
                    {t('admin.prices.none')}
                  </td>
                </tr>
              )}
              {data.prices.map((p) => (
                <tr
                  key={p.key}
                  className="border-b border-line last:border-0"
                  data-testid={`admin-price-${p.key}`}
                >
                  <td className="p-3 font-semibold">{label(p.modules)}</td>
                  <td className="whitespace-nowrap p-3 text-right">{usd(p.monthlyHtCents)}</td>
                  <td className="p-3 text-right text-muted">{usd(ttc(p.monthlyHtCents))}</td>
                  <td className="p-3 text-right" data-testid={`admin-price-yearly-${p.key}`}>
                    {p.yearlyHtCents === null ? (
                      <span className="text-muted">
                        {t('admin.prices.yearlyDefault', { amount: usd(p.monthlyHtCents * 12) })}
                      </span>
                    ) : (
                      <>
                        {usd(p.yearlyHtCents)}
                        <span className="block text-xs text-muted">
                          {t('admin.prices.yearlyTtc', { amount: usd(ttc(p.yearlyHtCents)) })}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      className="min-h-10 whitespace-nowrap px-2 font-semibold text-primary"
                      onClick={() => edit(p.modules, p.monthlyHtCents, p.yearlyHtCents)}
                      data-testid={`admin-price-edit-${p.key}`}
                    >
                      {t('admin.prices.edit')}
                    </button>
                    <button
                      type="button"
                      className="min-h-10 px-2 font-semibold text-danger-ink"
                      onClick={() => del.mutate(p.key)}
                    >
                      {t('admin.prices.delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form
        ref={formRef}
        className={`${cardCls} flex flex-col gap-3 p-4`}
        onSubmit={(e) => {
          e.preventDefault();
          if (cents === null || modules.length === 0 || yearInvalid) return;
          setPrice.mutate(
            { modules, monthlyHtCents: cents, yearlyHtCents: yearCents },
            {
              onSuccess: () => {
                setModules([]);
                setAmount('');
                setYearAmount('');
                setEditing(null);
              },
            },
          );
        }}
      >
        <h3 className="text-base font-bold" data-testid="admin-price-form-title">
          {editing ? t('admin.prices.editTitle', { offer: editing }) : t('admin.prices.formTitle')}
        </h3>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-1 text-sm text-muted">{t('admin.prices.formHint')}</legend>
          {LICENSED_MODULES.map((m) => (
            <label key={m} className="flex min-h-10 items-center gap-2 text-sm">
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
                data-testid={`admin-price-module-${m}`}
              />
              {t(`portal.modules.${m}`)}
            </label>
          ))}
        </fieldset>
        <Field label={t('admin.prices.amount')}>
          <input
            className={`${inputCls} max-w-48`}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="25,00"
            required
            ref={amountRef}
            data-testid="admin-price-amount"
          />
        </Field>
        <Field label={t('admin.prices.yearlyAmount')}>
          <input
            className={`${inputCls} max-w-48`}
            inputMode="decimal"
            value={yearAmount}
            onChange={(e) => setYearAmount(e.target.value)}
            placeholder={cents !== null ? toText(cents * 12) : '250,00'}
            data-testid="admin-price-yearly"
          />
        </Field>
        <p className="-mt-1 text-xs text-muted">
          {cents !== null && yearCents !== null && yearCents < cents * 12
            ? t('admin.prices.yearlySaving', {
                amount: usd(cents * 12 - yearCents),
                months: Math.round(((cents * 12 - yearCents) / (cents || 1)) * 10) / 10,
              })
            : t('admin.prices.yearlyHint')}
        </p>
        {((amount.trim() !== '' && cents === null) || yearInvalid) && (
          <p className="text-sm text-danger-ink">{t('admin.coupons.discountInvalid')}</p>
        )}
        <ErrorLine error={setPrice.error ?? del.error} />
        <button
          type="submit"
          className={`${primaryBtn} self-start`}
          disabled={setPrice.isPending || cents === null || modules.length === 0 || yearInvalid}
          data-testid="admin-price-save"
        >
          {t('admin.prices.save')}
        </button>
      </form>
      <CompanyForm />
    </section>
  );
}

const COMPANY_FIELDS: (keyof Company)[] = [
  'name',
  'address',
  'rccm',
  'idNat',
  'nif',
  'phone',
  'email',
];

function CompanyForm() {
  const { t } = useTranslation();
  const { data } = useCompany();
  const save = useSetCompany();
  const [draft, setDraft] = useState<Company | null>(null);
  const value = draft ?? data?.company;
  if (!value) return null;
  return (
    <form
      className={`${cardCls} flex flex-col gap-3 p-4`}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(value, { onSuccess: () => setDraft(null) });
      }}
      data-testid="admin-company"
    >
      <h3 className="text-base font-bold">{t('admin.company.title')}</h3>
      {data?.sample && !draft && (
        <p className="text-sm font-semibold text-warning-ink">{t('admin.company.sample')}</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {COMPANY_FIELDS.map((k) => (
          <Field key={k} label={t(`admin.company.${k}`)}>
            <input
              className={inputCls}
              value={value[k]}
              onChange={(e) => setDraft({ ...value, [k]: e.target.value })}
              maxLength={200}
              required={k === 'name'}
              data-testid={`admin-company-${k}`}
            />
          </Field>
        ))}
      </div>
      <ErrorLine error={save.error} />
      {save.isSuccess && !draft && (
        <p className="text-sm text-success-ink">{t('admin.company.saved')}</p>
      )}
      <button
        type="submit"
        className={`${primaryBtn} self-start`}
        disabled={save.isPending || !draft}
        data-testid="admin-company-save"
      >
        {t('admin.company.save')}
      </button>
    </form>
  );
}

/**
 * Mises à jour par Internet : Servelly dépose le fichier `.svupd` fabriqué
 * avec sa clé ; les caisses activées le téléchargent après leur envoi de
 * clôture et le gérant choisit le moment de l'installer.
 */
function Updates() {
  const { t, i18n } = useTranslation();
  const { date } = useFormat();
  const { data, error } = useUpdates();
  const publish = usePublishUpdate();
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [withdraw, setWithdraw] = useState<{ id: string; version: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const size = (bytes: number) =>
    `${(bytes / 1024 / 1024).toLocaleString(i18n.language, { maximumFractionDigits: 1 })} Mo`;
  const current = data?.updates.find((u) => !u.withdrawnAt) ?? null;
  return (
    <section className="flex flex-col gap-4" data-testid="admin-updates">
      <div>
        <h2 className="text-lg font-bold">{t('admin.updates.title')}</h2>
        <p className="text-sm text-muted">{t('admin.updates.hint')}</p>
      </div>
      <ErrorLine error={error} />

      <form
        className={`${cardCls} flex flex-col gap-3 p-4`}
        onSubmit={(e) => {
          e.preventDefault();
          if (!file) return;
          setDone(null);
          publish.mutate(
            { file, notes },
            {
              onSuccess: (r) => {
                setDone((r as { version?: string }).version ?? '');
                setFile(null);
                setNotes('');
                if (inputRef.current) inputRef.current.value = '';
              },
            },
          );
        }}
      >
        <h3 className="font-semibold">{t('admin.updates.publish')}</h3>
        <Field label={t('admin.updates.file')}>
          <input
            ref={inputRef}
            type="file"
            accept=".svupd"
            className="text-sm"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setDone(null);
              publish.reset();
            }}
            data-testid="admin-update-file"
          />
        </Field>
        <Field label={t('admin.updates.notes')}>
          <textarea
            className={`${inputCls} min-h-20`}
            value={notes}
            maxLength={2000}
            placeholder={t('admin.updates.notesPlaceholder')}
            onChange={(e) => setNotes(e.target.value)}
            data-testid="admin-update-notes"
          />
        </Field>
        <ErrorLine error={publish.error} />
        {done !== null && (
          <p role="status" className="text-sm font-semibold text-success-ink">
            {t('admin.updates.published', { version: done })}
          </p>
        )}
        <button
          type="submit"
          className={`${primaryBtn} self-start`}
          disabled={!file || publish.isPending}
          data-testid="admin-update-submit"
        >
          <CloudUpload size={16} aria-hidden="true" />
          {publish.isPending ? t('admin.updates.sending') : t('admin.updates.send')}
        </button>
      </form>

      {data && (
        <div className={`${cardCls} overflow-x-auto`}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="p-3">{t('admin.updates.version')}</th>
                <th className="p-3">{t('admin.updates.date')}</th>
                <th className="p-3 text-right">{t('admin.updates.size')}</th>
                <th className="p-3 text-right">{t('admin.updates.downloads')}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {data.updates.length === 0 && (
                <tr>
                  <td className="p-3 text-muted" colSpan={5}>
                    {t('admin.updates.none')}
                  </td>
                </tr>
              )}
              {data.updates.map((u) => (
                <tr
                  key={u.id}
                  className="border-b border-line last:border-0"
                  data-testid={`admin-update-${u.version}`}
                >
                  <td className="p-3">
                    <span className="font-semibold">{u.version}</span>
                    {u.id === current?.id && (
                      <span className="ml-2 rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-ink">
                        {t('admin.updates.offered')}
                      </span>
                    )}
                    {u.withdrawnAt && (
                      <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger-ink">
                        {t('admin.updates.withdrawn')}
                      </span>
                    )}
                    {u.notes && <span className="block text-xs text-muted">{u.notes}</span>}
                  </td>
                  <td className="whitespace-nowrap p-3">
                    {date(u.publishedAt)}
                    {u.publishedBy && (
                      <span className="block text-xs text-muted">{u.publishedBy}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap p-3 text-right">{size(u.size)}</td>
                  <td className="p-3 text-right tabular-nums">{u.downloads}</td>
                  <td className="p-3 text-right">
                    {!u.withdrawnAt && (
                      <button
                        type="button"
                        className="min-h-10 px-2 text-sm font-semibold text-danger-ink"
                        onClick={() => setWithdraw({ id: u.id, version: u.version })}
                        data-testid={`admin-update-withdraw-${u.version}`}
                      >
                        {t('admin.updates.withdraw')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {withdraw && (
        <ReasonModal
          title={t('admin.updates.withdrawTitle', { version: withdraw.version })}
          hint={t('admin.updates.withdrawHint')}
          danger
          action={useWithdrawUpdate}
          input={(reason) => ({ id: withdraw.id, reason })}
          onClose={() => setWithdraw(null)}
        />
      )}
    </section>
  );
}
