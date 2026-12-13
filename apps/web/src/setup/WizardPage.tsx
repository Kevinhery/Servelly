/**
 * E12 (F14.2, règle 1) — assistant de premier démarrage du poste principal :
 * établissement, argent (devise, taux, arrondi, TVA), gérant, personnel,
 * salle ; puis, une fois créé, imprimante et code de secours. Les étapes
 * facultatives se refont plus tard dans Paramètres. « Essayer avec des
 * données de démonstration » reste proposé (réponse de Nygma).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import {
  WIZARD_STAFF_ROLES,
  isWeakPin,
  loginResponseSchema,
  wizardResultSchema,
  type WizardInput,
} from '@restokasa/shared';
import { api, useHealth } from '../api';
import { useAuthStore } from '../auth/store';
import { Field, cardCls, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { Layout } from '../components/Layout';
import { StationPrinting } from '../printing/SettingsPage';
import { RecoveryCodeCard, useRecoveryCode } from './RecoveryCode';

type Step =
  | 'test'
  | 'welcome'
  | 'establishment'
  | 'money'
  | 'owner'
  | 'staff'
  | 'floor'
  | 'printer'
  | 'recovery';
const FORM_STEPS: Step[] = ['establishment', 'money', 'owner', 'staff', 'floor'];
type StaffRole = (typeof WIZARD_STAFF_ROLES)[number];

const STEP_KEY = 'servelly.wizard.step';
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4);

export function WizardPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: health } = useHealth();
  const setSession = useAuthStore((s) => s.setSession);
  // L'étape survit à un nouvel affichage de la page (connexion du gérant après la création)
  const [step, setStepState] = useState<Step>(
    () => (sessionStorage.getItem(STEP_KEY) as Step | null) ?? 'welcome',
  );
  const setStep = (s: Step) => {
    sessionStorage.setItem(STEP_KEY, s);
    setStepState(s);
  };
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [est, setEst] = useState({ name: '', address: '', phone: '', taxId: '', rccm: '' });
  const [money, setMoney] = useState({
    mainCurrency: 'CDF' as 'CDF' | 'USD',
    rate: '',
    rounding: 50,
    vat: '16',
  });
  const [owner, setOwner] = useState({ name: '', pin: '', confirm: '' });
  const [staff, setStaff] = useState<Array<{ name: string; role: StaffRole; pin: string }>>([]);
  // Lot D — familles et sous-familles proposées (modifiables ensuite dans le catalogue)
  const [starterFamilies, setStarterFamilies] = useState(true);
  const [zones, setZones] = useState<Array<{ name: string; tables: string }>>([
    { name: t('wizard.defaultZone'), tables: '10' },
  ]);
  const recovery = useRecoveryCode(step === 'printer' || step === 'recovery');

  // Poste déjà installé (ou pas encore choisi) : rien à faire ici
  const afterCreation = step === 'printer' || step === 'recovery';
  if (health && !health.needsWizard && !afterCreation && !busy) {
    return <Navigate to={health.role === null ? '/setup' : '/pos'} replace />;
  }

  const index = FORM_STEPS.indexOf(step);
  const go = (next: Step) => {
    setError(null);
    setStep(next);
  };

  const validate = (): string | null => {
    if (step === 'establishment' && !est.name.trim()) return t('wizard.errors.name');
    if (step === 'money') {
      const vat = Number(money.vat.replace(',', '.'));
      if (!Number.isFinite(vat) || vat < 0 || vat > 50) return t('wizard.errors.vat');
      if (money.rate && !(Number(money.rate) > 0)) return t('wizard.errors.rate');
    }
    if (step === 'owner') {
      if (!owner.name.trim()) return t('wizard.errors.ownerName');
      if (owner.pin.length !== 4) return t('wizard.errors.pin');
      if (owner.pin !== owner.confirm) return t('wizard.errors.pinConfirm');
      // Sécurité, lot 5 — PIN trop faciles à deviner
      if (isWeakPin(owner.pin)) return t('wizard.errors.weakPin');
    }
    if (step === 'staff') {
      if (staff.some((s) => !s.name.trim() || s.pin.length !== 4)) return t('wizard.errors.staff');
      const pins = [owner.pin, ...staff.map((s) => s.pin)];
      if (new Set(pins).size !== pins.length) return t('wizard.errors.samePin');
      if (staff.some((s) => isWeakPin(s.pin))) return t('wizard.errors.weakPinStaff');
    }
    if (step === 'floor' && zones.some((z) => !z.name.trim())) return t('wizard.errors.zone');
    return null;
  };

  const next = async () => {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    const following = FORM_STEPS[index + 1];
    if (following) {
      go(following);
      return;
    }
    await create();
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    const body: WizardInput = {
      establishment: {
        name: est.name.trim(),
        ...(est.address.trim() ? { address: est.address.trim() } : {}),
        ...(est.phone.trim() ? { phone: est.phone.trim() } : {}),
        ...(est.taxId.trim() ? { taxId: est.taxId.trim() } : {}),
        ...(est.rccm.trim() ? { rccm: est.rccm.trim() } : {}),
      },
      mainCurrency: money.mainCurrency,
      // Taux saisi en francs pour 1 dollar, stocké × 10 000 (CLAUDE.md §5)
      rateScaled: money.rate ? Math.round(Number(money.rate) * 10_000) : null,
      cashRoundingCdf: money.rounding as WizardInput['cashRoundingCdf'],
      vatRateBp: Math.round(Number(money.vat.replace(',', '.')) * 100),
      owner: { name: owner.name.trim(), pin: owner.pin },
      users: staff.map((s) => ({ name: s.name.trim(), role: s.role, pin: s.pin })),
      zones: zones.map((z) => ({
        name: z.name.trim(),
        tables: Math.min(60, Number(z.tables) || 0),
      })),
      starterFamilies,
    };
    try {
      const { ownerId } = wizardResultSchema.parse(
        await api('/api/setup/wizard', { method: 'POST', body }),
      );
      // Établissement créé : on reste sur l'assistant pour l'imprimante et le code de secours
      setStep('printer');
      const session = loginResponseSchema.parse(
        await api('/api/auth/login', { method: 'POST', body: { userId: ownerId, pin: owner.pin } }),
      );
      setSession(session);
      await qc.invalidateQueries({ queryKey: ['health'] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const demo = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/setup/demo', { method: 'POST', body: {} });
      await qc.invalidateQueries({ queryKey: ['health'] });
      finish();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const finish = () => {
    sessionStorage.removeItem(STEP_KEY);
    navigate('/pos', { replace: true });
  };

  return (
    <Layout title={t('wizard.title')}>
      <div className="flex w-full max-w-2xl flex-col gap-4 text-left" data-testid="wizard-page">
        <h2 className="text-2xl font-extrabold">{t('wizard.title')}</h2>
        {index >= 0 && (
          <p className="text-sm text-muted" data-testid="wizard-progress">
            {t('wizard.progress', { step: index + 1, total: FORM_STEPS.length })} ·{' '}
            {t(`wizard.steps.${step}`)}
          </p>
        )}

        {step === 'welcome' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Choice
              title={t('wizard.start')}
              hint={t('wizard.startHint')}
              onClick={() => go('establishment')}
              testId="wizard-start"
              disabled={busy}
            />
            <Choice
              title={t('wizard.demo')}
              hint={t('wizard.demoHint')}
              onClick={() => void demo()}
              testId="wizard-demo"
              disabled={busy}
            />
            <Choice
              title={t('wizard.testAccount')}
              hint={t('wizard.testAccountHint')}
              onClick={() => go('test')}
              testId="wizard-test-account"
              disabled={busy}
            />
          </div>
        )}

        {step === 'test' && (
          <TestAccountForm
            onBack={() => go('welcome')}
            onDone={async () => {
              await qc.invalidateQueries();
              finish();
            }}
          />
        )}

        {step === 'establishment' && (
          <Panel>
            <Field label={t('wizard.est.name')}>
              <input
                className={inputCls}
                value={est.name}
                onChange={(e) => setEst({ ...est, name: e.target.value })}
                data-testid="wizard-name"
                autoFocus
              />
            </Field>
            <Field label={t('wizard.est.address')}>
              <input
                className={inputCls}
                value={est.address}
                onChange={(e) => setEst({ ...est, address: e.target.value })}
              />
            </Field>
            <Field label={t('wizard.est.phone')}>
              <input
                className={inputCls}
                value={est.phone}
                inputMode="tel"
                onChange={(e) => setEst({ ...est, phone: e.target.value })}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('wizard.est.taxId')}>
                <input
                  className={inputCls}
                  value={est.taxId}
                  onChange={(e) => setEst({ ...est, taxId: e.target.value })}
                />
              </Field>
              <Field label={t('wizard.est.rccm')}>
                <input
                  className={inputCls}
                  value={est.rccm}
                  onChange={(e) => setEst({ ...est, rccm: e.target.value })}
                />
              </Field>
            </div>
          </Panel>
        )}

        {step === 'money' && (
          <Panel>
            <Field label={t('wizard.money.currency')}>
              <select
                className={inputCls}
                value={money.mainCurrency}
                onChange={(e) =>
                  setMoney({ ...money, mainCurrency: e.target.value as 'CDF' | 'USD' })
                }
              >
                <option value="CDF">{t('wizard.money.cdf')}</option>
                <option value="USD">{t('wizard.money.usd')}</option>
              </select>
            </Field>
            <Field label={t('wizard.money.rate')}>
              <input
                className={inputCls}
                value={money.rate}
                inputMode="numeric"
                placeholder="2850"
                onChange={(e) => setMoney({ ...money, rate: e.target.value.replace(/[^\d]/g, '') })}
                data-testid="wizard-rate"
              />
            </Field>
            <p className="-mt-2 text-sm text-muted">{t('wizard.money.rateHint')}</p>
            <Field label={t('wizard.money.rounding')}>
              <select
                className={inputCls}
                value={money.rounding}
                onChange={(e) => setMoney({ ...money, rounding: Number(e.target.value) })}
              >
                {[1, 50, 100, 500].map((r) => (
                  <option key={r} value={r}>
                    {r === 1
                      ? t('wizard.money.noRounding')
                      : t('wizard.money.roundTo', { value: r })}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('wizard.money.vat')}>
              <input
                className={inputCls}
                value={money.vat}
                inputMode="decimal"
                onChange={(e) => setMoney({ ...money, vat: e.target.value })}
                data-testid="wizard-vat"
              />
            </Field>
          </Panel>
        )}

        {step === 'owner' && (
          <Panel>
            <p className="text-sm text-muted">{t('wizard.owner.hint')}</p>
            <Field label={t('wizard.owner.name')}>
              <input
                className={inputCls}
                value={owner.name}
                onChange={(e) => setOwner({ ...owner, name: e.target.value })}
                data-testid="wizard-owner-name"
                autoFocus
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('wizard.owner.pin')}>
                <input
                  className={`${inputCls} tracking-[0.4em]`}
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={owner.pin}
                  onChange={(e) => setOwner({ ...owner, pin: digits(e.target.value) })}
                  data-testid="wizard-owner-pin"
                />
              </Field>
              <Field label={t('wizard.owner.confirm')}>
                <input
                  className={`${inputCls} tracking-[0.4em]`}
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={owner.confirm}
                  onChange={(e) => setOwner({ ...owner, confirm: digits(e.target.value) })}
                  data-testid="wizard-owner-confirm"
                />
              </Field>
            </div>
          </Panel>
        )}

        {step === 'staff' && (
          <Panel>
            <p className="text-sm text-muted">{t('wizard.staff.hint')}</p>
            {staff.map((s, i) => (
              <div
                key={i}
                className="grid items-end gap-2 sm:grid-cols-[1fr_10rem_7rem_auto]"
                data-testid="wizard-staff-row"
              >
                <Field label={t('wizard.staff.name')}>
                  <input
                    className={inputCls}
                    value={s.name}
                    onChange={(e) =>
                      setStaff(staff.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                    }
                  />
                </Field>
                <Field label={t('wizard.staff.role')}>
                  <select
                    className={inputCls}
                    value={s.role}
                    onChange={(e) =>
                      setStaff(
                        staff.map((x, j) =>
                          j === i ? { ...x, role: e.target.value as StaffRole } : x,
                        ),
                      )
                    }
                  >
                    {WIZARD_STAFF_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(`roles.${r}`)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('wizard.staff.pin')}>
                  <input
                    className={`${inputCls} tracking-[0.3em]`}
                    inputMode="numeric"
                    autoComplete="off"
                    value={s.pin}
                    onChange={(e) =>
                      setStaff(
                        staff.map((x, j) => (j === i ? { ...x, pin: digits(e.target.value) } : x)),
                      )
                    }
                  />
                </Field>
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={() => setStaff(staff.filter((_, j) => j !== i))}
                >
                  {t('wizard.remove')}
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => setStaff([...staff, { name: '', role: 'waiter', pin: '' }])}
                data-testid="wizard-add-staff"
              >
                {t('wizard.staff.add')}
              </button>
            </div>
          </Panel>
        )}

        {step === 'floor' && (
          <Panel>
            <p className="text-sm text-muted">{t('wizard.floor.hint')}</p>
            {zones.map((z, i) => (
              <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_8rem_auto]">
                <Field label={t('wizard.floor.zone')}>
                  <input
                    className={inputCls}
                    value={z.name}
                    onChange={(e) =>
                      setZones(zones.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                    }
                  />
                </Field>
                <Field label={t('wizard.floor.tables')}>
                  <input
                    className={inputCls}
                    inputMode="numeric"
                    value={z.tables}
                    onChange={(e) =>
                      setZones(
                        zones.map((x, j) =>
                          j === i
                            ? { ...x, tables: e.target.value.replace(/\D/g, '').slice(0, 2) }
                            : x,
                        ),
                      )
                    }
                  />
                </Field>
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={() => setZones(zones.filter((_, j) => j !== i))}
                >
                  {t('wizard.remove')}
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => setZones([...zones, { name: '', tables: '4' }])}
              >
                {t('wizard.floor.add')}
              </button>
            </div>
            <label className="flex min-h-12 items-start gap-3 rounded-xl border border-line p-3">
              <input
                type="checkbox"
                className="mt-1 size-5 accent-[var(--sv-primary)]"
                checked={starterFamilies}
                onChange={(e) => setStarterFamilies(e.target.checked)}
                data-testid="wizard-starter-families"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold">{t('wizard.starterFamilies')}</span>
                <span className="text-sm text-muted">{t('wizard.starterFamiliesHint')}</span>
              </span>
            </label>
          </Panel>
        )}

        {index >= 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`${primaryBtn} min-h-12`}
              onClick={() => void next()}
              disabled={busy}
              data-testid="wizard-next"
            >
              {index === FORM_STEPS.length - 1 ? t('wizard.create') : t('wizard.next')}
            </button>
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => go(index === 0 ? 'welcome' : (FORM_STEPS[index - 1] as Step))}
              disabled={busy}
            >
              {t('wizard.back')}
            </button>
          </div>
        )}

        {step === 'printer' && (
          <>
            <p className="text-sm text-muted">{t('wizard.printerHint')}</p>
            <StationPrinting />
            <div className="flex gap-2">
              <button
                type="button"
                className={`${primaryBtn} min-h-12`}
                onClick={() => (recovery.data?.code ? go('recovery') : finish())}
                data-testid="wizard-printer-next"
              >
                {t('wizard.next')}
              </button>
            </div>
          </>
        )}

        {step === 'recovery' && <RecoveryCodeCard onDone={finish} />}

        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {error}
          </p>
        )}
      </div>
    </Layout>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <div className={`${cardCls} flex flex-col gap-3 p-4`}>{children}</div>;
}

function Choice(props: {
  title: string;
  hint: string;
  onClick: () => void;
  testId: string;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      className={`${cardCls} flex flex-col items-start gap-2 p-4 text-left hover:border-primary`}
      onClick={props.onClick}
      disabled={props.disabled}
      data-testid={props.testId}
    >
      <span className="text-lg font-bold">{props.title}</span>
      <span className="text-sm text-muted">{props.hint}</span>
    </button>
  );
}

/** Compte d'essai : connexion, puis la caisse se remplit et s'active d'un coup */
function TestAccountForm(props: { onBack: () => void; onDone: () => Promise<void> }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/setup/test-account', { method: 'POST', body: { email, password } });
      await props.onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <form className={`${cardCls} flex flex-col gap-3 p-4`} onSubmit={(e) => void submit(e)}>
      <h3 className="text-lg font-bold">{t('wizard.testAccount')}</h3>
      <p className="text-sm text-muted">{t('wizard.testAccountExplain')}</p>
      <Field label={t('wizard.testEmail')}>
        <input
          className={inputCls}
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          data-testid="test-account-email"
          required
          autoFocus
        />
      </Field>
      <Field label={t('wizard.testPassword')}>
        <input
          className={inputCls}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          data-testid="test-account-password"
          required
        />
      </Field>
      {busy && (
        <p className="text-sm text-muted" role="status" data-testid="test-account-working">
          {t('wizard.testWorking')}
        </p>
      )}
      {error && (
        <p className="text-sm text-danger-ink" role="alert" data-testid="test-account-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={secondaryBtn} onClick={props.onBack} disabled={busy}>
          {t('wizard.back')}
        </button>
        <button
          type="submit"
          className={primaryBtn}
          disabled={busy || !email || !password}
          data-testid="test-account-submit"
        >
          {t('wizard.testSubmit')}
        </button>
      </div>
    </form>
  );
}
