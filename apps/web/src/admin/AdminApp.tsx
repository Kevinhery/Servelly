/**
 * Console Servelly — espace du propriétaire du SaaS (7 règles validées par
 * Nygma le 2026-12-11). Connexion d'un administrateur créé sur le serveur,
 * puis trois onglets : vue d'ensemble, clients (recherche, détail, boutiques,
 * postes, coupons, blocage) et journal des actions. Jamais le détail des
 * ventes des clients (F17.7).
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LICENSED_MODULES,
  type AdminAccountSummary,
  type AdminCoupon,
  type AdminEstablishment,
  type LicensedModule,
} from '@restokasa/shared';
import { Logo } from '../brand/Logo';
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
  ClipboardList,
  Copy,
  LogOut,
  Plus,
  Search,
  ShieldCheck,
  Users,
} from '../components/icons';
import {
  AdminError,
  getAdminName,
  useAccount,
  useAccounts,
  useAddEstablishment,
  useAudit,
  useBlock,
  useIssueCoupon,
  useLogin,
  useLogout,
  useOverview,
  useRevokeCoupon,
  useRevokeStation,
  useToken,
} from './api';

type Tab = 'overview' | 'accounts' | 'audit';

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
  return useToken() ? <Shell /> : <Login />;
}

function Login() {
  const { t } = useTranslation();
  const login = useLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ email: email.trim(), password });
  };
  return (
    <main className="flex min-h-screen items-center justify-center bg-page p-4 text-ink">
      <form
        onSubmit={submit}
        className={`${cardCls} flex w-full max-w-sm flex-col gap-4 p-6`}
        data-testid="admin-login"
      >
        <Logo size={44} tagline />
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <ShieldCheck size={20} aria-hidden="true" />
            {t('admin.login.title')}
          </h1>
          <p className="text-sm text-muted">{t('admin.login.hint')}</p>
        </div>
        <Field label={t('admin.login.email')}>
          <input
            className={inputCls}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            data-testid="admin-email"
          />
        </Field>
        <Field label={t('admin.login.password')}>
          <input
            className={inputCls}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            data-testid="admin-password"
          />
        </Field>
        <ErrorLine error={login.error} />
        <button
          type="submit"
          className={primaryBtn}
          disabled={login.isPending}
          data-testid="admin-login-submit"
        >
          {t('admin.login.submit')}
        </button>
      </form>
    </main>
  );
}

function Shell() {
  const { t } = useTranslation();
  const logout = useLogout();
  const [tab, setTab] = useState<Tab>('overview');
  const [accountId, setAccountId] = useState<string | null>(null);
  const tabs: { id: Tab; icon: ReactNode }[] = [
    { id: 'overview', icon: <BarChart3 size={18} aria-hidden="true" /> },
    { id: 'accounts', icon: <Users size={18} aria-hidden="true" /> },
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
        <nav className="mx-auto flex max-w-6xl gap-1 px-3" aria-label={t('admin.title')}>
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => {
                setTab(x.id);
                if (x.id === 'accounts') setAccountId(null);
              }}
              className={`flex min-h-10 items-center gap-2 border-b-2 px-3 text-sm font-semibold ${
                tab === x.id ? 'border-primary text-primary' : 'border-transparent text-muted'
              }`}
              aria-current={tab === x.id ? 'page' : undefined}
              data-testid={`admin-tab-${x.id}`}
            >
              {x.icon}
              {t(`admin.tabs.${x.id}`)}
            </button>
          ))}
        </nav>
      </header>
      <main className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
        {tab === 'overview' && <Overview onOpen={open} />}
        {tab === 'accounts' &&
          (accountId ? (
            <AccountDetail id={accountId} onBack={() => setAccountId(null)} />
          ) : (
            <Accounts onOpen={setAccountId} />
          ))}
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

function Overview({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const { data, error } = useOverview();
  const accounts = useAccounts('');
  const watch = (accounts.data?.accounts ?? []).filter(
    (a) => a.lateUploads || a.blockedAt || expiryTone(a.expiresOn) !== null,
  );
  return (
    <section className="flex flex-col gap-4" data-testid="admin-overview">
      <ErrorLine error={error} />
      {data && !data.couponIssuing && (
        <p role="alert" className={`${cardCls} p-3 text-sm font-semibold text-warning-ink`}>
          {t('admin.overview.noCouponKey')}
        </p>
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

const DAY = 86_400_000;
function expiryTone(expiresOn: string | null): 'warning' | 'danger' | null {
  if (!expiresOn) return null;
  const left = Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.now()) / DAY);
  return left < 0 ? 'danger' : left <= 15 ? 'warning' : null;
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
                  {a.blockedAt ? (
                    <span className="font-semibold text-danger-ink">
                      {t('admin.accounts.blocked')}
                    </span>
                  ) : a.lateUploads ? (
                    <span className="font-semibold text-warning-ink">
                      {t('admin.accounts.late')}
                    </span>
                  ) : (
                    <span className="text-success-ink">{t('admin.accounts.ok')}</span>
                  )}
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
  const { data, error, isLoading } = useAccounts(query);
  return (
    <section className="flex flex-col gap-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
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
      <ErrorLine error={error} />
      {data && data.accounts.length === 0 && !isLoading && (
        <p className="text-sm text-muted">{t('admin.accounts.none')}</p>
      )}
      {data && data.accounts.length > 0 && (
        <AccountTable accounts={data.accounts} onOpen={onOpen} />
      )}
    </section>
  );
}

function AccountDetail({ id, onBack }: { id: string; onBack: () => void }) {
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

function IssueCoupon({ e, onClose }: { e: AdminEstablishment; onClose: () => void }) {
  const { t } = useTranslation();
  const { date } = useFormat();
  const issue = useIssueCoupon();
  const [modules, setModules] = useState<LicensedModule[]>(e.subscription.modules);
  const [months, setMonths] = useState(1);
  const [paymentRef, setPaymentRef] = useState('');
  const issued = issue.data;
  return (
    <Modal title={t('admin.coupons.issueTitle', { name: e.name })} onClose={onClose}>
      {issued ? (
        <div className="flex flex-col gap-3" data-testid="admin-coupon-issued">
          <p className="text-sm font-semibold text-success-ink">
            {t('admin.coupons.issuedFor', {
              from: date(issued.startsOn),
              to: date(issued.coupon.expiresOn),
            })}
          </p>
          <p className="text-sm text-muted">{t('admin.coupons.sendHint')}</p>
          {issued.coupon.code && <CopyCode code={issued.coupon.code} />}
          <button type="button" className={`${primaryBtn} self-start`} onClick={onClose}>
            {t('admin.done')}
          </button>
        </div>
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
          <p className="text-sm text-muted">{t('admin.coupons.renewHint')}</p>
          <ErrorLine error={issue.error} />
          <button
            type="submit"
            className={`${primaryBtn} self-start`}
            disabled={issue.isPending || modules.length === 0 || months < 1 || months > 36}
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

function Audit() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const { data, error } = useAudit();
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
              {data.entries.map((e) => (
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
    </section>
  );
}
