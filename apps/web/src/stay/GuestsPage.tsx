/**
 * E18 (règle 10, F19.13) — clients de l'hôtel. La pièce d'identité n'est
 * affichée et modifiable qu'avec le droit « guest.id_view » ; sinon l'écran
 * indique seulement qu'une pièce est enregistrée.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Guest, GuestInput } from '@restokasa/shared';
import { useCan } from '../auth/store';
import { Field, Modal, cardCls, inputCls, primaryBtn, useErrorText } from '../catalog/ui';
import { IdCard, Plus } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { useGuest, useGuests, useStayMutation } from './api';

export function GuestsPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const { data: guests } = useGuests(search);
  return (
    <div className="flex w-full max-w-5xl flex-col gap-4 text-left" data-testid="guests-page">
      <PageHeader title={t('stay.guest.title')} subtitle={t('stay.guest.subtitle')} icon={IdCard} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryBtn}
          data-testid="guest-new"
          onClick={() => setOpen('new')}
        >
          <Plus size={16} aria-hidden="true" />
          {t('stay.guest.new')}
        </button>
        <input
          className={`${inputCls} max-w-sm`}
          placeholder={t('stay.guest.search')}
          aria-label={t('stay.guest.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {!guests ? (
        <p className="text-sm text-muted">{t('catalog.loading')}</p>
      ) : guests.length === 0 ? (
        <p className="text-sm text-muted">{t('stay.guest.none')}</p>
      ) : (
        <ul className={`${cardCls} divide-y divide-line`}>
          {guests.map((g) => (
            <li key={g.id}>
              <button
                type="button"
                className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-sunken"
                data-testid={`guest-row-${g.name}`}
                onClick={() => setOpen(g.id)}
              >
                <span className="flex flex-col">
                  <span className="font-semibold">{g.name}</span>
                  <span className="text-xs text-muted">
                    {[g.phone, g.company, g.nationality].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {g.hasIdDocument && (
                  <span className="flex items-center gap-1 text-xs text-muted">
                    <IdCard size={14} aria-hidden="true" />
                    {t('stay.guest.idRecorded')}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <GuestForm id={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function GuestForm({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data } = useGuest(id);
  if (id && !data) return null;
  return <GuestFormInner guest={data ?? null} onClose={onClose} />;
}

function GuestFormInner({ guest, onClose }: { guest: Guest | null; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const errorText = useErrorText();
  const { saveGuest } = useStayMutation();
  const showId = can('guest.id_view');
  const [form, setForm] = useState({
    name: guest?.name ?? '',
    phone: guest?.phone ?? '',
    email: guest?.email ?? '',
    nationality: guest?.nationality ?? '',
    company: guest?.company ?? '',
    note: guest?.note ?? '',
    idType: guest?.idDocument?.type ?? '',
    idNumber: guest?.idDocument?.number ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const body: GuestInput = {
      name: form.name,
      phone: form.phone || null,
      email: form.email || null,
      nationality: form.nationality || null,
      company: form.company || null,
      note: form.note || null,
      // La pièce n'est envoyée que par qui a le droit de la voir
      ...(showId
        ? { idDocument: { type: form.idType || null, number: form.idNumber || null } }
        : {}),
    };
    saveGuest.mutate(
      { ...(guest ? { id: guest.id } : {}), body },
      { onSuccess: (r) => r && onClose(), onError: (err) => setError(errorText(err)) },
    );
  };

  return (
    <Modal title={guest ? guest.name : t('stay.guest.new')} onClose={onClose}>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit} data-testid="guest-form">
        <Field label={t('stay.guest.name')}>
          <input
            className={inputCls}
            value={form.name}
            onChange={set('name')}
            required
            data-testid="guest-name"
          />
        </Field>
        <Field label={t('stay.guest.phone')}>
          <input className={inputCls} value={form.phone} onChange={set('phone')} />
        </Field>
        <Field label={t('stay.guest.email')}>
          <input type="email" className={inputCls} value={form.email} onChange={set('email')} />
        </Field>
        <Field label={t('stay.guest.nationality')}>
          <input className={inputCls} value={form.nationality} onChange={set('nationality')} />
        </Field>
        <Field label={t('stay.guest.company')}>
          <input className={inputCls} value={form.company} onChange={set('company')} />
        </Field>
        <Field label={t('stay.booking.note')}>
          <input className={inputCls} value={form.note} onChange={set('note')} />
        </Field>
        <fieldset className="grid gap-3 rounded-xl border border-line p-3 sm:col-span-2 sm:grid-cols-2">
          <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold">
            <IdCard size={16} aria-hidden="true" />
            {t('stay.guest.idDocument')}
          </legend>
          {showId ? (
            <>
              <Field label={t('stay.guest.idType')}>
                <input
                  className={inputCls}
                  value={form.idType}
                  onChange={set('idType')}
                  data-testid="guest-id-type"
                />
              </Field>
              <Field label={t('stay.guest.idNumber')}>
                <input
                  className={inputCls}
                  value={form.idNumber}
                  onChange={set('idNumber')}
                  autoComplete="off"
                  data-testid="guest-id-number"
                />
              </Field>
            </>
          ) : (
            <p className="text-sm text-muted sm:col-span-2" data-testid="guest-id-hidden">
              {guest?.hasIdDocument ? t('stay.guest.idHiddenRecorded') : t('stay.guest.idHidden')}
            </p>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-danger-ink sm:col-span-2">
            {error}
          </p>
        )}
        <div className="sm:col-span-2">
          <button
            type="submit"
            className={`${primaryBtn} min-h-12`}
            disabled={saveGuest.isPending}
            data-testid="guest-save"
          >
            {t('catalog.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
