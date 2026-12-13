/**
 * Personnel (F12.1, F12.2) — écran du gérant : l'équipe, ajouter une personne,
 * changer son nom ou son rôle, lui donner un nouveau PIN, enregistrer son badge,
 * la désactiver quand elle part (son historique reste). Le serveur contrôle tout.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PERMISSION_KEYS,
  STAFF_ROLES,
  isWeakPin,
  type PermissionKey,
  type StaffMember,
} from '@restokasa/shared';
import { ROLE_COLORS } from '../auth/LoginScreen';
import { useAuthStore } from '../auth/store';
import {
  Field,
  Modal,
  cardCls,
  dangerBtn,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { IdCard, KeyRound, Lock, UserCog, UserPlus, UserSlash } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { HoursTab } from './HoursTab';
import { useQueryClient } from '@tanstack/react-query';
import { useSetCommission } from '../reports/api';
import {
  STAFF_KEY,
  useSaveStaffPermissions,
  useStaff,
  useStaffMutation,
  useStaffPermissions,
} from './api';

type StaffRole = (typeof STAFF_ROLES)[number];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';

export function StaffPage() {
  const { t } = useTranslation();
  const { data: staff } = useStaff();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const active = staff?.filter((m) => m.active) ?? [];
  const gone = staff?.filter((m) => !m.active) ?? [];
  const member = staff?.find((m) => m.id === open) ?? null;
  const [tab, setTab] = useState<'team' | 'hours'>('team');
  return (
    <div className="flex w-full max-w-4xl flex-col gap-4 text-left" data-testid="staff-page">
      <PageHeader title={t('staff.title')} subtitle={t('staff.subtitle')} icon={UserCog} />
      <div role="tablist" className="flex flex-wrap gap-2">
        {(['team', 'hours'] as const).map((value) => (
          <button
            key={value}
            role="tab"
            type="button"
            aria-selected={tab === value}
            data-testid={`staff-tab-${value}`}
            className="min-h-10 rounded-xl border-2 border-line px-4 text-sm font-medium aria-selected:border-primary aria-selected:bg-primary aria-selected:text-on-primary"
            onClick={() => setTab(value)}
          >
            {t(`staff.tabs.${value}`)}
          </button>
        ))}
      </div>
      {tab === 'hours' ? (
        <HoursTab />
      ) : (
        <>
          <div>
            <button
              type="button"
              className={`${primaryBtn} min-h-12`}
              onClick={() => setOpen('new')}
              data-testid="staff-new"
            >
              <UserPlus size={18} aria-hidden="true" />
              {t('staff.add')}
            </button>
          </div>
          {!staff ? (
            <p className="text-sm text-muted">{t('catalog.loading')}</p>
          ) : (
            <>
              <StaffList members={active} onOpen={setOpen} />
              {gone.length > 0 && (
                <section className="flex flex-col gap-2">
                  <h2 className="text-sm font-semibold text-muted">
                    {t('staff.inactiveTitle', { count: gone.length })}
                  </h2>
                  <StaffList members={gone} onOpen={setOpen} />
                </section>
              )}
            </>
          )}
        </>
      )}
      {open === 'new' && <NewMember onClose={() => setOpen(null)} />}
      {member && <MemberSheet member={member} onClose={() => setOpen(null)} />}
    </div>
  );
}

function StaffList({ members, onOpen }: { members: StaffMember[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const now = Date.now();
  return (
    <ul className={`${cardCls} divide-y divide-line`}>
      {members.map((m) => {
        const locked = m.lockedUntil !== null && new Date(m.lockedUntil).getTime() > now;
        return (
          <li key={m.id}>
            <button
              type="button"
              className="flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-sunken"
              onClick={() => onOpen(m.id)}
              data-testid={`staff-row-${m.name}`}
            >
              <span
                aria-hidden="true"
                className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${
                  m.active ? ROLE_COLORS[m.role] : 'bg-line-strong'
                }`}
              >
                {initials(m.name)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={`truncate font-semibold ${m.active ? '' : 'text-muted'}`}>
                  {m.name}
                </span>
                <span className="text-sm text-muted">{t(`roles.${m.role}`)}</span>
              </span>
              <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                {locked && (
                  <Tag tone="danger">
                    <Lock size={12} aria-hidden="true" />
                    {t('staff.locked')}
                  </Tag>
                )}
                {m.hasBadge && (
                  <Tag>
                    <IdCard size={12} aria-hidden="true" />
                    {t('staff.badge')}
                  </Tag>
                )}
                {!m.active && <Tag>{t('staff.inactive')}</Tag>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Tag({ children, tone }: { children: ReactNode; tone?: 'danger' }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
        tone === 'danger' ? 'bg-danger-soft text-danger-ink' : 'bg-sunken text-muted'
      }`}
    >
      {children}
    </span>
  );
}

/** Choix du rôle : des boutons avec une phrase qui dit ce que la personne pourra faire */
function RolePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: StaffRole;
  onChange: (r: StaffRole) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 text-base font-medium">{t('staff.role')}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {STAFF_ROLES.map((r) => (
          <label
            key={r}
            className={`flex min-h-14 cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 ${
              value === r ? 'border-primary bg-primary/5' : 'border-line hover:bg-sunken'
            } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
          >
            <input
              type="radio"
              name="staff-role"
              className="mt-1 size-4 accent-[var(--color-primary)]"
              checked={value === r}
              onChange={() => onChange(r)}
              data-testid={`staff-role-${r}`}
            />
            <span className="flex flex-col">
              <span className="font-semibold">{t(`roles.${r}`)}</span>
              <span className="text-xs text-muted">{t(`staff.roleHelp.${r}`)}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** PIN de 4 chiffres, tapé deux fois ; les PIN trop faciles sont refusés tout de suite */
function usePinFields() {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const problem =
    pin.length < 4
      ? null
      : isWeakPin(pin)
        ? t('staff.pinWeak')
        : again.length === 4 && again !== pin
          ? t('staff.pinMismatch')
          : null;
  const ready = /^\d{4}$/.test(pin) && again === pin && !isWeakPin(pin);
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4);
  const fields = (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t('staff.pin')}>
        <input
          className={`${inputCls} tracking-[0.5em]`}
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(digits(e.target.value))}
          required
          data-testid="staff-pin"
        />
      </Field>
      <Field label={t('staff.pinAgain')}>
        <input
          className={`${inputCls} tracking-[0.5em]`}
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          maxLength={4}
          value={again}
          onChange={(e) => setAgain(digits(e.target.value))}
          required
          data-testid="staff-pin-again"
        />
      </Field>
      <p
        className={`text-xs sm:col-span-2 ${problem ? 'text-danger-ink' : 'text-muted'}`}
        role={problem ? 'alert' : undefined}
      >
        {problem ?? t('staff.pinHelp')}
      </p>
    </div>
  );
  return { pin, ready, fields, reset: () => (setPin(''), setAgain('')) };
}

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-danger-ink">
      {error}
    </p>
  );
}

function NewMember({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { create } = useStaffMutation();
  const [name, setName] = useState('');
  const [role, setRole] = useState<StaffRole>('waiter');
  const pin = usePinFields();
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!pin.ready) return;
    setError(null);
    create.mutate(
      { name: name.trim(), role, pin: pin.pin },
      { onSuccess: (r) => r && onClose(), onError: (err) => setError(errorText(err)) },
    );
  };
  return (
    <Modal title={t('staff.add')} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={submit} data-testid="staff-form">
        <Field label={t('staff.name')}>
          <input
            className={inputCls}
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
            data-testid="staff-name"
          />
        </Field>
        <RolePicker value={role} onChange={setRole} />
        {pin.fields}
        <ErrorLine error={error} />
        <div>
          <button
            type="submit"
            className={`${primaryBtn} min-h-12`}
            disabled={create.isPending || !pin.ready || !name.trim()}
            data-testid="staff-save"
          >
            {t('staff.addSubmit')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Fiche d'une personne : nom et rôle, nouveau PIN, badge, départ */
function MemberSheet({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const { t } = useTranslation();
  const me = useAuthStore((s) => s.session?.user.id);
  const self = member.id === me;
  return (
    <Modal title={member.name} onClose={onClose}>
      <div className="flex flex-col gap-5" data-testid="staff-sheet">
        {!member.active && (
          <p className="rounded-xl bg-sunken p-3 text-sm text-muted">{t('staff.inactiveHelp')}</p>
        )}
        <IdentitySection member={member} self={self} />
        <RightsSection member={member} self={self} />
        <CommissionSection member={member} />
        <PinSection member={member} />
        <BadgeSection member={member} />
        <ActiveSection member={member} self={self} />
      </div>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <h4 className="font-semibold">{title}</h4>
      {children}
    </section>
  );
}

function IdentitySection({ member, self }: { member: StaffMember; self: boolean }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { update } = useStaffMutation();
  const [name, setName] = useState(member.name);
  const [role, setRole] = useState<StaffRole>(
    member.role === 'kiosk' ? 'waiter' : (member.role as StaffRole),
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const changed = name.trim() !== member.name || role !== member.role;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(false);
    update.mutate(
      { id: member.id, body: { name: name.trim(), role } },
      { onSuccess: (r) => r && setSaved(true), onError: (err) => setError(errorText(err)) },
    );
  };
  return (
    <Section title={t('staff.identity')}>
      <form className="sv-inline-form flex flex-col gap-4" onSubmit={submit}>
        <Field label={t('staff.name')}>
          <input
            className={inputCls}
            value={name}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
            required
            data-testid="staff-edit-name"
          />
        </Field>
        <RolePicker
          value={role}
          onChange={(r) => {
            setRole(r);
            setSaved(false);
          }}
          disabled={self}
        />
        {self && <p className="text-xs text-muted">{t('staff.ownRoleHelp')}</p>}
        <ErrorLine error={error} />
        <div className="flex items-center gap-3">
          <button
            type="submit"
            className={primaryBtn}
            disabled={update.isPending || !changed || !name.trim()}
            data-testid="staff-edit-save"
          >
            {t('catalog.save')}
          </button>
          {saved && (
            <span role="status" className="text-sm font-semibold text-success-ink">
              {t('staff.saved')}
            </span>
          )}
        </div>
      </form>
    </Section>
  );
}

function PinSection({ member }: { member: StaffMember }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { pin: setPin } = useStaffMutation();
  const pin = usePinFields();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const locked = member.lockedUntil !== null && new Date(member.lockedUntil) > new Date();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!pin.ready) return;
    setError(null);
    setPin.mutate(
      { id: member.id, pin: pin.pin },
      {
        onSuccess: (r) => {
          if (!r) return;
          pin.reset();
          setDone(true);
        },
        onError: (err) => setError(errorText(err)),
      },
    );
  };
  return (
    <Section title={t('staff.newPin')}>
      {locked && (
        <p className="flex items-center gap-2 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">
          <Lock size={14} aria-hidden="true" />
          {t('staff.lockedHelp')}
        </p>
      )}
      <p className="text-sm text-muted">{t('staff.newPinHelp')}</p>
      <form className="sv-inline-form flex flex-col gap-3" onSubmit={submit}>
        {pin.fields}
        <ErrorLine error={error} />
        <div className="flex items-center gap-3">
          <button
            type="submit"
            className={secondaryBtn}
            disabled={setPin.isPending || !pin.ready}
            data-testid="staff-pin-save"
          >
            <KeyRound size={16} aria-hidden="true" />
            {t('staff.newPinSubmit')}
          </button>
          {done && (
            <span role="status" className="text-sm font-semibold text-success-ink">
              {t('staff.pinChanged')}
            </span>
          )}
        </div>
      </form>
    </Section>
  );
}

function BadgeSection({ member }: { member: StaffMember }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { badge } = useStaffMutation();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = (value: string | null) => {
    setError(null);
    badge.mutate(
      { id: member.id, badge: value },
      { onSuccess: (r) => r && setCode(''), onError: (err) => setError(errorText(err)) },
    );
  };
  return (
    <Section title={t('staff.badgeTitle')}>
      <p className="text-sm text-muted" data-testid="staff-badge-state">
        {member.hasBadge ? t('staff.badgeSet') : t('staff.badgeNone')}
      </p>
      <form
        className="sv-inline-form flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim().length >= 4) save(code.trim());
        }}
      >
        <div className="min-w-56 flex-1">
          <Field label={t('staff.badgeScan')}>
            <input
              className={inputCls}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
              data-testid="staff-badge"
            />
          </Field>
        </div>
        <button
          type="submit"
          className={secondaryBtn}
          disabled={badge.isPending || code.trim().length < 4}
          data-testid="staff-badge-save"
        >
          {member.hasBadge ? t('staff.badgeReplace') : t('staff.badgeSave')}
        </button>
        {member.hasBadge && (
          <button
            type="button"
            className={secondaryBtn}
            disabled={badge.isPending}
            onClick={() => save(null)}
            data-testid="staff-badge-remove"
          >
            {t('staff.badgeRemove')}
          </button>
        )}
      </form>
      <ErrorLine error={error} />
    </Section>
  );
}

function ActiveSection({ member, self }: { member: StaffMember; self: boolean }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { active } = useStaffMutation();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (value: boolean) => {
    setError(null);
    active.mutate(
      { id: member.id, active: value },
      { onSuccess: () => setConfirm(false), onError: (err) => setError(errorText(err)) },
    );
  };
  if (self) return null;
  return (
    <Section title={member.active ? t('staff.leaveTitle') : t('staff.backTitle')}>
      <p className="text-sm text-muted">
        {member.active ? t('staff.leaveHelp') : t('staff.backHelp')}
      </p>
      <ErrorLine error={error} />
      {member.active ? (
        confirm ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">
              {t('staff.leaveConfirm', { name: member.name })}
            </span>
            <button
              type="button"
              className={dangerBtn}
              disabled={active.isPending}
              onClick={() => run(false)}
              data-testid="staff-deactivate-confirm"
            >
              {t('staff.leaveYes')}
            </button>
            <button type="button" className={secondaryBtn} onClick={() => setConfirm(false)}>
              {t('staff.cancel')}
            </button>
          </div>
        ) : (
          <div>
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => setConfirm(true)}
              data-testid="staff-deactivate"
            >
              <UserSlash size={16} aria-hidden="true" />
              {t('staff.leave')}
            </button>
          </div>
        )
      ) : (
        <div>
          <button
            type="button"
            className={primaryBtn}
            disabled={active.isPending}
            onClick={() => run(true)}
            data-testid="staff-reactivate"
          >
            {t('staff.back')}
          </button>
        </div>
      )}
    </Section>
  );
}

/** Les droits rangés par thème, dans des mots simples (clés i18n « permissions.* ») */
const RIGHT_GROUPS: ReadonlyArray<{ id: string; keys: readonly PermissionKey[] }> = [
  {
    id: 'sales',
    keys: [
      'pos.sell',
      'payment.take',
      'discount.apply',
      'line.void_after_send',
      'ticket.reopen',
      'credit_note.create',
      'drawer.open',
      'cash.outflow',
      'cash.close',
      'cash.close_all',
      'day.emergency_open',
      'exchange_rate.set',
      'customer.manage',
      'credit.over_limit',
      'reservation.manage',
    ],
  },
  {
    id: 'manage',
    keys: [
      'report.view',
      'catalog.manage',
      'product.availability',
      'kitchen.view',
      'stock.manage',
      'stock.inventory_validate',
      'supplier.pay',
    ],
  },
  {
    id: 'hotel',
    keys: [
      'stay.manage',
      'stay.book',
      'stay.price_override',
      'room.status',
      'guest.id_view',
      'payment.room',
      'room_charge.over_limit',
      'folio.correct',
    ],
  },
  {
    id: 'admin',
    keys: ['users.manage', 'settings.manage', 'audit.verify', 'backup.manage', 'fiscal_year.close'],
  },
];
// Un droit ajouté plus tard sans être rangé apparaît quand même, en Administration
const ORPHANS = PERMISSION_KEYS.filter((k) => !RIGHT_GROUPS.some((g) => g.keys.includes(k)));

/** Lot 2 — cocher ou décocher des droits par rapport au rôle de la personne */
function RightsSection({ member, self }: { member: StaffMember; self: boolean }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data } = useStaffPermissions(member.id);
  const save = useSaveStaffPermissions(member.id);
  const [picked, setPicked] = useState<Set<PermissionKey> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  if (!data) return null;
  const current = picked ?? new Set(data.effective);
  const template = new Set<PermissionKey>(data.template);
  const changed =
    current.size !== data.effective.length || data.effective.some((k) => !current.has(k));
  const custom = PERMISSION_KEYS.some((k) => current.has(k) !== template.has(k));
  const toggle = (k: PermissionKey) => {
    const next = new Set(current);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setPicked(next);
    setSaved(false);
  };
  const submit = (keys: PermissionKey[]) => {
    setError(null);
    save.mutate(keys, {
      onSuccess: (r) => {
        if (!r) return;
        setPicked(null);
        setSaved(true);
      },
      onError: (err) => setError(errorText(err)),
    });
  };
  const groups = RIGHT_GROUPS.map((g) => ({
    ...g,
    keys: g.id === 'admin' ? [...g.keys, ...ORPHANS] : g.keys,
  }));
  return (
    <Section title={t('staff.rights')}>
      <p className="text-sm text-muted">
        {self ? t('staff.ownRightsHelp') : t('staff.rightsHelp', { role: t(`roles.${data.role}`) })}
      </p>
      <div className="flex flex-col gap-4" data-testid="staff-rights">
        {groups.map((g) => (
          <fieldset key={g.id} className="flex flex-col gap-1" disabled={self}>
            <legend className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">
              {t(`staff.rightGroups.${g.id}`)}
            </legend>
            <div className="grid gap-x-4 sm:grid-cols-2">
              {g.keys.map((k) => {
                const on = current.has(k);
                const differs = on !== template.has(k);
                return (
                  <label
                    key={k}
                    className={`flex min-h-10 items-center gap-2.5 rounded-lg px-1.5 py-1 text-sm hover:bg-sunken ${
                      self ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-[var(--color-primary)]"
                      checked={on}
                      onChange={() => toggle(k)}
                      data-testid={`staff-right-${k}`}
                    />
                    <span className="min-w-0 flex-1">
                      {t(`permissions.${k.replace('.', '_')}`)}
                    </span>
                    {differs && (
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                          on ? 'bg-success-soft text-success-ink' : 'bg-danger-soft text-danger-ink'
                        }`}
                      >
                        {on ? t('staff.rightAdded') : t('staff.rightRemoved')}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      <ErrorLine error={error} />
      {!self && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={primaryBtn}
            disabled={save.isPending || !changed}
            onClick={() => submit([...current])}
            data-testid="staff-rights-save"
          >
            {t('staff.rightsSave')}
          </button>
          {custom && (
            <button
              type="button"
              className={secondaryBtn}
              disabled={save.isPending}
              onClick={() => submit([...template])}
              data-testid="staff-rights-reset"
            >
              {t('staff.rightsReset')}
            </button>
          )}
          {saved && !changed && (
            <span role="status" className="text-sm font-semibold text-success-ink">
              {t('staff.rightsSaved')}
            </span>
          )}
        </div>
      )}
    </Section>
  );
}

/** Commission sur les ventes de la personne (F12.4), en pourcentage */
function CommissionSection({ member }: { member: StaffMember }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const save = useSetCommission();
  const [text, setText] = useState((member.commissionBp / 100).toLocaleString(i18n.language));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const parsed = /^\d{1,3}([.,]\d{1,2})?$/.test(text.trim())
    ? Math.round(Number(text.trim().replace(',', '.')) * 100)
    : null;
  const valid = parsed !== null && parsed <= 10_000;
  return (
    <Section title={t('staff.commission')}>
      <p className="text-sm text-muted">{t('staff.commissionHelp')}</p>
      <form
        className="sv-inline-form flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          setError(null);
          save.mutate(
            { id: member.id, commissionBp: parsed },
            {
              onSuccess: () => {
                setSaved(true);
                void qc.invalidateQueries({ queryKey: STAFF_KEY });
              },
              onError: (err) => setError(errorText(err)),
            },
          );
        }}
      >
        <input
          className={`${inputCls} w-24`}
          inputMode="decimal"
          value={text}
          aria-label={t('staff.commission')}
          onChange={(e) => {
            setText(e.target.value);
            setSaved(false);
          }}
          data-testid="staff-commission"
        />
        <span>%</span>
        <button
          type="submit"
          className={secondaryBtn}
          disabled={!valid || parsed === member.commissionBp || save.isPending}
          data-testid="staff-commission-save"
        >
          {t('catalog.save')}
        </button>
        {saved && (
          <span role="status" className="text-sm font-semibold text-success-ink">
            {t('staff.saved')}
          </span>
        )}
      </form>
      <ErrorLine error={error} />
    </Section>
  );
}
