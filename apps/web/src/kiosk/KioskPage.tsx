/**
 * E11 (F5.1, règles 10 et 11) — borne libre-service : tablette appairée au
 * poste principal, sans PIN. Le client choisit, donne son prénom (ou reçoit
 * un numéro) ; la commande attend la caisse, qui la confirme. Le paiement se
 * fait ensuite à la caisse.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery } from '@tanstack/react-query';
import { APP_NAME, formatMoney, publicMenuSchema, type PublicMenu } from '@restokasa/shared';
import { api } from '../api';
import { inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { loadDevice } from '../devices/token';

type Choice = {
  product: PublicMenu['products'][number];
  variant: { id: string; name: string; price: number } | null;
};
const keyOf = (c: Choice) => `${c.product.id}|${c.variant?.id ?? ''}`;
const RESET_AFTER_MS = 20_000;

export function KioskPage() {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = `${t('profiles.kiosk')} · ${APP_NAME}`;
  }, [t]);
  if (loadDevice()?.type !== 'kiosk') {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-bold">{t('kiosk.title')}</h1>
        <p className="max-w-md text-base text-muted" data-testid="kiosk-not-paired">
          {t('kiosk.notPaired')}
        </p>
      </main>
    );
  }
  return <KioskScreen />;
}

function KioskScreen() {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const { data: menu, isError } = useQuery({
    queryKey: ['kiosk', 'menu'],
    queryFn: async () => publicMenuSchema.parse(await api('/api/kiosk/menu')),
    refetchInterval: 60_000,
  });
  const [family, setFamily] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, { choice: Choice; q: number }>>({});
  const [name, setName] = useState('');
  const [sent, setSent] = useState<{ id: string; number: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const money = (a: number, c: 'CDF' | 'USD') => formatMoney(a, c, i18n.language);

  const choices = useMemo<Choice[]>(
    () =>
      (menu?.products ?? []).flatMap((p): Choice[] =>
        p.variants.length
          ? p.variants.map((v) => ({ product: p, variant: v }))
          : [{ product: p, variant: null }],
      ),
    [menu],
  );
  const lines = Object.values(cart);
  const total = { CDF: 0, USD: 0 };
  for (const l of lines)
    total[l.choice.product.currency] += (l.choice.variant?.price ?? l.choice.product.price) * l.q;

  const order = useMutation({
    mutationFn: () =>
      api<{ id: string; number: number }>('/api/kiosk/orders', {
        method: 'POST',
        body: {
          items: lines.map((l) => ({
            productId: l.choice.product.id,
            variantId: l.choice.variant?.id ?? null,
            quantity: l.q,
          })),
          label: name.trim() || null,
        },
      }),
    onSuccess: (r) => {
      setSent({ id: r.id, number: r.number, label: name.trim() });
      setCart({});
      setName('');
    },
    onError: (err) => setError(errorText(err)),
  });

  if (isError) return <p className="p-6 text-lg text-danger-ink">{t('kiosk.offline')}</p>;
  if (!menu) return <p className="p-6 text-lg">{t('catalog.loading')}</p>;
  if (sent) return <SentScreen sent={sent} onDone={() => setSent(null)} />;

  const add = (c: Choice, delta: number) => {
    const k = keyOf(c);
    const q = Math.max(0, Math.min(20, (cart[k]?.q ?? 0) + delta));
    const next = Object.fromEntries(Object.entries(cart).filter(([key]) => key !== k));
    if (q > 0) next[k] = { choice: c, q };
    setCart(next);
  };

  return (
    <main
      className="flex min-h-screen flex-col gap-4 p-4 text-left lg:flex-row"
      data-testid="kiosk"
    >
      <section className="flex flex-1 flex-col gap-3">
        <h1 className="text-3xl font-extrabold">{menu.establishment}</h1>
        <div className="flex flex-wrap gap-2">
          {[{ id: null, name: t('kiosk.all'), color: '#5B6B70' }, ...menu.families].map((f) => (
            <button
              key={f.id ?? 'all'}
              type="button"
              aria-pressed={family === f.id}
              className="min-h-12 rounded-full border-2 px-5 text-base font-semibold aria-pressed:text-white"
              style={{
                borderColor: f.color,
                backgroundColor: family === f.id ? f.color : undefined,
              }}
              onClick={() => setFamily(f.id)}
            >
              {f.name}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {choices
            .filter((c) => family === null || c.product.familyId === family)
            .map((c) => {
              const color = menu.families.find((f) => f.id === c.product.familyId)?.color;
              const q = cart[keyOf(c)]?.q ?? 0;
              return (
                <button
                  key={keyOf(c)}
                  type="button"
                  data-testid={`kiosk-product-${c.product.name}`}
                  onClick={() => add(c, 1)}
                  className="relative flex min-h-28 flex-col items-start justify-between rounded-2xl border-l-8 bg-surface p-4 text-left shadow active:scale-[0.98]"
                  style={{ borderLeftColor: color }}
                >
                  <span className="text-lg font-bold">
                    {c.product.name}
                    {c.variant ? ` (${c.variant.name})` : ''}
                  </span>
                  <span className="text-base text-muted">
                    {money(c.variant?.price ?? c.product.price, c.product.currency)}
                  </span>
                  {q > 0 && (
                    <span className="absolute right-3 top-3 flex h-9 min-w-9 items-center justify-center rounded-full bg-primary px-2 text-base font-bold text-on-primary">
                      {q}
                    </span>
                  )}
                </button>
              );
            })}
        </div>
      </section>
      <aside className="flex w-full flex-col gap-3 rounded-2xl bg-surface p-4 shadow lg:w-96">
        <h2 className="text-xl font-bold">{t('kiosk.cart')}</h2>
        {lines.length === 0 ? (
          <p className="text-base text-muted">{t('kiosk.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {lines.map((l) => (
              <li key={keyOf(l.choice)} className="flex items-center gap-2">
                <button
                  type="button"
                  className={`${secondaryBtn} h-12 w-12 px-0`}
                  onClick={() => add(l.choice, -1)}
                >
                  −
                </button>
                <span className="w-8 text-center text-lg font-bold">{l.q}</span>
                <button
                  type="button"
                  className={`${secondaryBtn} h-12 w-12 px-0`}
                  onClick={() => add(l.choice, 1)}
                >
                  +
                </button>
                <span className="flex-1">
                  {l.choice.product.name}
                  {l.choice.variant ? ` (${l.choice.variant.name})` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-lg font-bold" data-testid="kiosk-total">
          {[total.USD ? money(total.USD, 'USD') : '', total.CDF ? money(total.CDF, 'CDF') : '']
            .filter(Boolean)
            .join(' + ')}
        </p>
        <label className="flex flex-col gap-1 text-base font-medium">
          {t('kiosk.name')}
          <input
            className={inputCls}
            data-testid="kiosk-name"
            value={name}
            maxLength={30}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={`${primaryBtn} min-h-14 text-lg`}
          data-testid="kiosk-order"
          disabled={lines.length === 0 || order.isPending}
          onClick={() => {
            setError(null);
            order.mutate();
          }}
        >
          {t('kiosk.order')}
        </button>
        <p className="text-sm text-muted">{t('kiosk.payLater')}</p>
        {error && (
          <p role="alert" className="text-base text-danger-ink">
            {error}
          </p>
        )}
      </aside>
    </main>
  );
}

function SentScreen({
  sent,
  onDone,
}: {
  sent: { id: string; number: number; label: string };
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['kiosk', 'order', sent.id],
    queryFn: () =>
      api<{ status: 'pending' | 'accepted' | 'refused'; reason: string | null }>(
        `/api/kiosk/orders/${sent.id}`,
      ),
    refetchInterval: 4000,
  });
  const status = data?.status ?? 'pending';
  useEffect(() => {
    if (status === 'pending') return;
    const timer = window.setTimeout(onDone, RESET_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [status, onDone]);
  const who = sent.label || `n° ${sent.number}`;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6 text-center">
      <p className="text-6xl font-extrabold" data-testid="kiosk-number">
        {sent.number}
      </p>
      <p className="max-w-xl text-2xl" data-testid="kiosk-status" data-status={status}>
        {status === 'accepted'
          ? t('kiosk.accepted', { who })
          : status === 'refused'
            ? t('kiosk.refused', { who, reason: data?.reason ?? '' })
            : t('kiosk.pending', { who })}
      </p>
      <button type="button" className={`${primaryBtn} min-h-14 text-lg`} onClick={onDone}>
        {t('kiosk.again')}
      </button>
    </main>
  );
}
