/**
 * F12.5 — heures du personnel (Personnel, lot 3) : la semaine de chacun,
 * jour par jour, d'après les pointages d'arrivée et de départ. Les oublis
 * (départ ou arrivée non pointés) sont signalés, jamais comptés.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ShiftView, StaffHours } from '@restokasa/shared';
import { cardCls, secondaryBtn } from '../catalog/ui';
import { ChevronLeft, ChevronRight, Download } from '../components/icons';
import { downloadHours, useStaffHours } from './api';

/** Lundi 00:00 (heure locale) de la semaine de `d` */
function mondayOf(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (iso: string, day: Date) => {
  const x = new Date(iso);
  return (
    x.getFullYear() === day.getFullYear() &&
    x.getMonth() === day.getMonth() &&
    x.getDate() === day.getDate()
  );
};
const anchorOf = (s: ShiftView) => s.inAt ?? s.outAt ?? '';
const flagged = (s: ShiftView) => s.missingIn || s.missingOut;

export function formatMinutes(minutes: number): string {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

export function HoursTab() {
  const { t, i18n } = useTranslation();
  const [monday, setMonday] = useState(() => mondayOf(new Date()));
  const sunday = addDays(monday, 6);
  const end = addDays(monday, 7);
  const { data } = useStaffHours(monday, end);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(monday, i)), [monday]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const thisWeek = mondayOf(new Date()).getTime() === monday.getTime();
  const fmtDay = (d: Date, opts: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString(i18n.language, opts);
  const fmtTime = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })
      : '—';

  const download = async (format: 'xlsx' | 'pdf') => {
    setFailed(!(await downloadHours(monday, end, format)));
  };

  return (
    <div className="flex flex-col gap-4" data-testid="staff-hours">
      <p className="text-sm text-muted">{t('staff.hours.help')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`${secondaryBtn} min-w-10 px-2.5`}
          aria-label={t('staff.hours.previous')}
          onClick={() => setMonday(addDays(monday, -7))}
          data-testid="staff-hours-prev"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className="min-w-52 text-center font-semibold" data-testid="staff-hours-week">
          {t('staff.hours.week', {
            from: fmtDay(monday, { day: 'numeric', month: 'long' }),
            to: fmtDay(sunday, { day: 'numeric', month: 'long', year: 'numeric' }),
          })}
        </span>
        <button
          type="button"
          className={`${secondaryBtn} min-w-10 px-2.5`}
          aria-label={t('staff.hours.next')}
          disabled={thisWeek}
          onClick={() => setMonday(addDays(monday, 7))}
          data-testid="staff-hours-next"
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        {!thisWeek && (
          <button
            type="button"
            className="min-h-10 px-2 text-sm font-semibold text-muted underline hover:text-ink"
            onClick={() => setMonday(mondayOf(new Date()))}
          >
            {t('staff.hours.thisWeek')}
          </button>
        )}
        <span className="flex-1" />
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => void download('xlsx')}
          data-testid="staff-hours-xlsx"
        >
          <Download size={16} aria-hidden="true" />
          Excel
        </button>
        <button type="button" className={secondaryBtn} onClick={() => void download('pdf')}>
          <Download size={16} aria-hidden="true" />
          PDF
        </button>
      </div>
      {failed && (
        <p role="alert" className="text-sm font-medium text-danger-ink">
          {t('staff.hours.downloadFailed')}
        </p>
      )}

      {!data ? (
        <p className="text-sm text-muted">{t('catalog.loading')}</p>
      ) : (
        <div className={`${cardCls} overflow-x-auto`}>
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-semibold">{t('staff.hours.person')}</th>
                {days.map((d) => (
                  <th key={d.getTime()} className="px-1.5 py-2.5 text-center font-semibold">
                    <span className="block capitalize">{fmtDay(d, { weekday: 'short' })}</span>
                    <span className="block font-normal">{d.getDate()}</span>
                  </th>
                ))}
                <th className="px-4 py-2.5 text-right font-semibold">{t('staff.hours.total')}</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <PersonRows
                  key={p.userId}
                  person={p}
                  days={days}
                  open={openId === p.userId}
                  onToggle={() => setOpenId(openId === p.userId ? null : p.userId)}
                  fmtTime={fmtTime}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PersonRows({
  person,
  days,
  open,
  onToggle,
  fmtTime,
}: {
  person: StaffHours['people'][number];
  days: Date[];
  open: boolean;
  onToggle(): void;
  fmtTime(iso: string | null): string;
}) {
  const { t, i18n } = useTranslation();
  const here = person.shifts.some((s) => s.open);
  const toCheck = person.shifts.filter(flagged).length;
  return (
    <>
      <tr className="border-b border-line last:border-b-0">
        <th scope="row" className="px-4 py-2 text-left font-normal">
          <button
            type="button"
            aria-expanded={open}
            disabled={person.shifts.length === 0}
            onClick={onToggle}
            className="flex min-h-10 flex-col items-start text-left disabled:cursor-default"
            data-testid={`staff-hours-row-${person.name}`}
          >
            <span className={`font-semibold ${person.active ? '' : 'text-muted'}`}>
              {person.name}
            </span>
            {(here || toCheck > 0) && (
              <span className="text-xs">
                {here && <span className="text-success-ink">{t('staff.hours.here')}</span>}
                {here && toCheck > 0 && ' · '}
                {toCheck > 0 && (
                  <span className="text-accent-ink">
                    {t('staff.hours.toCheck', { count: toCheck })}
                  </span>
                )}
              </span>
            )}
          </button>
        </th>
        {days.map((d) => {
          const list = person.shifts.filter((s) => sameDay(anchorOf(s), d));
          const minutes = list.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
          const warn = list.some(flagged);
          const live = list.some((s) => s.open);
          return (
            <td key={d.getTime()} className="px-1.5 py-2 text-center tabular-nums">
              {minutes > 0 ? (
                formatMinutes(minutes)
              ) : live ? (
                ''
              ) : (
                <span className="text-muted">·</span>
              )}
              {list
                .filter((x) => x.open)
                .map((x) => (
                  <span key="live" className="block text-xs font-semibold text-success-ink">
                    {t('staff.hours.since', { time: fmtTime(x.inAt) })}
                  </span>
                ))}
              {warn && (
                <span className="ml-0.5 font-bold text-accent-ink" title={t('staff.hours.missing')}>
                  !
                </span>
              )}
            </td>
          );
        })}
        <td
          className={`px-4 py-2 text-right font-bold tabular-nums ${person.minutes === 0 ? 'text-muted' : ''}`}
          data-testid={`staff-hours-total-${person.name}`}
        >
          {formatMinutes(person.minutes)}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-line bg-sunken">
          <td colSpan={9} className="px-4 py-2">
            <ul className="flex flex-col gap-1" data-testid="staff-hours-detail">
              {person.shifts.map((s) => (
                <li key={`${s.inAt}-${s.outAt}`} className="flex flex-wrap gap-x-3 text-sm">
                  <span className="min-w-36 capitalize">
                    {new Date(anchorOf(s)).toLocaleDateString(i18n.language, {
                      weekday: 'long',
                      day: 'numeric',
                    })}
                  </span>
                  <span className="tabular-nums">
                    {fmtTime(s.inAt)} → {fmtTime(s.outAt)}
                  </span>
                  {s.minutes !== null && (
                    <span className="font-semibold tabular-nums">{formatMinutes(s.minutes)}</span>
                  )}
                  {s.open && <span className="text-success-ink">{t('staff.hours.here')}</span>}
                  {s.missingOut && (
                    <span className="text-accent-ink">{t('staff.hours.missingOut')}</span>
                  )}
                  {s.missingIn && (
                    <span className="text-accent-ink">{t('staff.hours.missingIn')}</span>
                  )}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
