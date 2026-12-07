/**
 * E15 — compte Servelly : activation du poste principal, coupons, modules
 * affichés selon la licence et bandeaux d'alerte (F17.3, F17.5, F17.9, F17.10).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  ACTIVITIES,
  activateChoiceSchema,
  licenceResponseSchema,
  type ActivateRequest,
  type CloudEstablishment,
  type LicenceResponse,
  type LicensedModule,
  type ModuleStatus,
} from '@restokasa/shared';
import { api } from '../api';
import { useCan } from '../auth/store';
import { Field, cardCls, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { ShieldCheck } from '../components/icons';
import { useProfileBase } from '../components/Sidebar';

export const LICENCE_KEY = ['licence'] as const;

export function useLicence() {
  return useQuery({
    queryKey: LICENCE_KEY,
    queryFn: async () => licenceResponseSchema.parse(await api('/api/licence')),
    refetchInterval: 5 * 60_000,
    staleTime: 30_000,
  });
}

/** Module visible dans le menu : acheté (ou démonstration) */
export function useModuleVisible(): (m: LicensedModule) => boolean {
  const { data } = useLicence();
  return useCallback(
    (m: LicensedModule) => {
      if (!data) return true; // en attendant la réponse, on ne cache rien
      const s = data.modules.find((x) => x.module === m);
      return s ? s.status !== 'unlicensed' : true;
    },
    [data],
  );
}

function formatDate(iso: string, locale: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Message du bandeau pour l'état le plus urgent */
function bannerOf(l: LicenceResponse): { kind: ModuleStatus; modules: LicensedModule[]; days: number; date: string | null } | null {
  if (l.mode === 'demo') return { kind: 'demo', modules: [], days: 0, date: null };
  for (const kind of ['readonly', 'grace', 'expiring'] as const) {
    const list = l.modules.filter((m) => m.status === kind);
    if (list.length > 0) {
      return {
        kind,
        modules: list.map((m) => m.module),
        days: Math.abs(list[0]?.daysLeft ?? 0),
        date: list[0]?.expiresOn ?? null,
      };
    }
  }
  if (l.modules.every((m) => m.status === 'unlicensed')) return { kind: 'unlicensed', modules: [], days: 0, date: null };
  return null;
}

/** Bandeau sous la barre du haut : non activé, fin proche, grâce, lecture seule */
export function LicenceBanner() {
  const { t, i18n } = useTranslation();
  const { data } = useLicence();
  const can = useCan();
  const base = useProfileBase();
  if (!data) return null;
  const b = bannerOf(data);
  if (!b) return null;
  const names = b.modules.map((m) => t(`modules.${m}`)).join(' + ');
  const tone =
    b.kind === 'demo' || b.kind === 'expiring' ? 'bg-accent-soft text-ink' : 'bg-danger-soft text-danger-ink';
  return (
    <div
      role="status"
      data-testid="licence-banner"
      data-kind={b.kind}
      className={`flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-1.5 text-sm ${tone}`}
    >
      <span>
        {t(`licence.banner.${b.kind}`, {
          modules: names,
          count: b.days,
          date: b.date ? formatDate(b.date, i18n.language) : '',
        })}
      </span>
      {can('settings.manage') && (
        <Link to={`${base}/settings#servelly`} className="font-semibold underline">
          {t(b.kind === 'demo' ? 'licence.activateLink' : 'licence.renewLink')}
        </Link>
      )}
    </div>
  );
}

function ActivationForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [activity, setActivity] = useState<(typeof ACTIVITIES)[number]>('restaurant');
  const [establishmentName, setEstablishmentName] = useState('');
  const [choices, setChoices] = useState<CloudEstablishment[] | null>(null);

  const activate = useMutation({
    mutationFn: async (body: ActivateRequest) => api('/api/licence/activate', { method: 'POST', body }),
    onSuccess: (res) => {
      const choice = activateChoiceSchema.safeParse(res);
      if (choice.success) setChoices(choice.data.choose);
      else onDone();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    activate.mutate(
      mode === 'signup'
        ? { mode, account: { name, email, password, activity, establishmentName } }
        : { mode, email, password },
    );
  };

  if (choices) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">{t('licence.chooseEstablishment')}</p>
        {choices.map((c) => (
          <button
            key={c.id}
            type="button"
            className={secondaryBtn}
            disabled={activate.isPending}
            onClick={() => activate.mutate({ mode: 'login', email, password, establishmentId: c.id })}
          >
            {c.name}
          </button>
        ))}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" data-testid="activation-form">
      <div role="group" className="flex gap-2">
        {(['signup', 'login'] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            className={`${secondaryBtn} aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary`}
            onClick={() => {
              setMode(m);
              activate.reset();
            }}
          >
            {t(`licence.mode.${m}`)}
          </button>
        ))}
      </div>
      {mode === 'signup' && (
        <>
          <Field label={t('licence.fields.name')}>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoComplete="name" />
          </Field>
          <Field label={t('licence.fields.establishment')}>
            <input
              className={inputCls}
              value={establishmentName}
              onChange={(e) => setEstablishmentName(e.target.value)}
              required
              minLength={2}
            />
          </Field>
          <Field label={t('licence.fields.activity')}>
            <select
              className={inputCls}
              value={activity}
              onChange={(e) => setActivity(e.target.value as (typeof ACTIVITIES)[number])}
            >
              {ACTIVITIES.map((a) => (
                <option key={a} value={a}>
                  {t(`licence.activities.${a}`)}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
      <Field label={t('licence.fields.email')}>
        <input
          className={inputCls}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
        />
      </Field>
      <Field label={t('licence.fields.password')}>
        <input
          className={inputCls}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={mode === 'signup' ? 8 : 1}
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
        />
      </Field>
      <p className="text-xs text-muted">{t('licence.internetOnce')}</p>
      <button type="submit" className={`${primaryBtn} self-start`} disabled={activate.isPending}>
        {t(mode === 'signup' ? 'licence.createAndActivate' : 'licence.loginAndActivate')}
      </button>
      {activate.isError && (
        <p role="alert" className="text-sm text-danger-ink">
          {errorText(activate.error)}
        </p>
      )}
    </form>
  );
}

function CouponForm() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const apply = useMutation({
    mutationFn: async () =>
      licenceResponseSchema.parse(await api('/api/licence/coupons', { method: 'POST', body: { code } })),
    onSuccess: (data) => {
      qc.setQueryData(LICENCE_KEY, data);
      setCode('');
    },
  });
  return (
    <form
      className="flex flex-col gap-2"
      data-testid="coupon-form"
      onSubmit={(e) => {
        e.preventDefault();
        apply.mutate();
      }}
    >
      <Field label={t('licence.couponLabel')}>
        <textarea
          className={`${inputCls} min-h-20 py-2 font-mono text-sm`}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="SVL1-…"
          required
        />
      </Field>
      <p className="text-xs text-muted">{t('licence.couponHint')}</p>
      <button type="submit" className={`${primaryBtn} self-start`} disabled={apply.isPending || code.trim().length < 10}>
        {t('licence.applyCoupon')}
      </button>
      {apply.isSuccess && <p className="text-sm text-success-ink">{t('licence.couponApplied')}</p>}
      {apply.isError && (
        <p role="alert" className="text-sm text-danger-ink">
          {errorText(apply.error)}
        </p>
      )}
    </form>
  );
}

const STATUS_TONE: Record<ModuleStatus, string> = {
  demo: 'text-accent-ink',
  active: 'text-success-ink',
  expiring: 'text-accent-ink',
  grace: 'text-danger-ink',
  readonly: 'text-danger-ink',
  unlicensed: 'text-muted',
};

/** Paramètres > Compte Servelly (poste principal, gérant) */
export function LicenceSettings() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const can = useCan();
  const { data } = useLicence();
  if (!data || !can('settings.manage')) return null;
  return (
    <section id="servelly" className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="settings-licence">
      <h3 className="flex items-center gap-2 text-lg font-bold">
        <ShieldCheck className="h-5 w-5" aria-hidden />
        {t('licence.title')}
      </h3>
      {data.establishment ? (
        <p className="text-sm">
          {t('licence.activatedFor', {
            name: data.establishment.name,
            email: data.establishment.accountEmail,
          })}
        </p>
      ) : (
        <p className="text-sm text-muted">{t('licence.demoHint')}</p>
      )}
      <ul className="grid gap-2 sm:grid-cols-3" data-testid="licence-modules">
        {data.modules.map((m) => (
          <li key={m.module} className="rounded-xl border border-line p-3" data-testid={`licence-${m.module}`} data-status={m.status}>
            <span className="block font-semibold">{t(`modules.${m.module}`)}</span>
            <span className={`text-sm ${STATUS_TONE[m.status]}`}>
              {t(`licence.status.${m.status}`)}
              {m.expiresOn ? ` · ${t('licence.until', { date: formatDate(m.expiresOn, i18n.language) })}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {data.mode === 'demo' ? (
        <ActivationForm onDone={() => void qc.invalidateQueries({ queryKey: LICENCE_KEY })} />
      ) : (
        <>
          <CouponForm />
          {data.pendingOnlineCheck > 0 && (
            <p className="text-xs text-muted">{t('licence.pendingOnline', { count: data.pendingOnlineCheck })}</p>
          )}
          {data.coupons.some((c) => c.rejectedReason) && (
            <p className="text-sm text-danger-ink">{t('licence.couponRejected')}</p>
          )}
        </>
      )}
    </section>
  );
}
