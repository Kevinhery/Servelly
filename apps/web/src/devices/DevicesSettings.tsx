/**
 * Paramètres > Appareils (E6 : F2.12). Le gérant crée un code d'appairage :
 * la caisse l'affiche en QR code ; le téléphone (ou la tablette cuisine)
 * le scanne avec son appareil photo et reçoit son propre jeton. Chaque
 * appareil peut être révoqué : il est alors refusé par le poste.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import qrcode from 'qrcode-generator';
import {
  deviceListSchema,
  pairingResponseSchema,
  type DeviceView,
  type PairingResponse,
} from '@restokasa/shared';
import { api } from '../api';
import { useCatalog } from '../catalog/api';
import {
  Field,
  cardCls,
  dangerBtn,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { QrCode, Smartphone, Tv, Vault } from '../components/icons';

const DEVICES_KEY = ['devices'] as const;
type DeviceType = DeviceView['type'];

/** QR code dessiné en SVG (aucune image externe) */
export function QrSvg({ text, size = 220 }: { text: string; size?: number }) {
  const path = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
    return { d, n: n + 4 };
  }, [text]);
  return (
    <svg
      role="img"
      aria-label={text}
      width={size}
      height={size}
      viewBox={`0 0 ${path.n} ${path.n}`}
      shapeRendering="crispEdges"
      className="rounded-xl bg-white"
    >
      <path d={path.d} fill="#000" />
    </svg>
  );
}

function PairingCard({ pairing, onClose }: { pairing: PairingResponse; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [index, setIndex] = useState(0);
  const url = pairing.urls[index] ?? pairing.urls[0] ?? '';
  const until = new Date(pairing.expiresAt).toLocaleTimeString(i18n.language, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-sunken p-4"
      data-testid="pairing-card"
    >
      <QrSvg text={url} />
      <p className="text-center text-sm">{t('devices.scanHint')}</p>
      <p
        className="text-center text-2xl font-extrabold tracking-[0.3em]"
        data-testid="pairing-code"
      >
        {pairing.code}
      </p>
      <p className="break-all text-center text-xs text-muted" data-testid="pairing-url">
        {url}
      </p>
      {pairing.urls.length > 1 && (
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => setIndex((i) => (i + 1) % pairing.urls.length)}
        >
          {t('devices.otherAddress')}
        </button>
      )}
      <p className="text-xs text-muted">{t('devices.expires', { time: until })}</p>
      <button type="button" className={secondaryBtn} onClick={onClose}>
        {t('catalog.close')}
      </button>
    </div>
  );
}

function DeviceRow({ device, stationName }: { device: DeviceView; stationName?: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const revoke = useMutation({
    mutationFn: () => api(`/api/devices/${device.id}/revoke`, { method: 'POST', body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: DEVICES_KEY }),
  });
  const Icon = device.type === 'kds' ? Tv : device.type === 'station' ? Vault : Smartphone;
  const seen = device.lastSeenAt
    ? new Date(device.lastSeenAt).toLocaleString(i18n.language, {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '—';
  return (
    <li className="flex flex-wrap items-center gap-3 py-2" data-testid="device-row">
      <Icon className="h-5 w-5 text-muted" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-semibold">{device.name}</span>
        <span className="text-xs text-muted">
          {t(`devices.types.${device.type}`)}
          {stationName ? ` · ${stationName}` : ''} · {t('devices.lastSeen', { date: seen })}
        </span>
        {revoke.isError && (
          <span className="text-xs text-danger-ink">{errorText(revoke.error)}</span>
        )}
      </div>
      {device.revokedAt ? (
        <span className="text-sm font-semibold text-danger-ink" data-testid="device-revoked">
          {t('devices.revoked')}
        </span>
      ) : (
        <button
          type="button"
          className={dangerBtn}
          disabled={revoke.isPending}
          onClick={() => {
            if (window.confirm(t('devices.revokeConfirm', { name: device.name }))) revoke.mutate();
          }}
        >
          {t('devices.revoke')}
        </button>
      )}
    </li>
  );
}

export function DevicesSettings() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data: catalog } = useCatalog();
  const { data: devices = [] } = useQuery({
    queryKey: DEVICES_KEY,
    queryFn: async () => deviceListSchema.parse(await api('/api/devices')),
  });
  const [type, setType] = useState<DeviceType>('mobile');
  const [name, setName] = useState('');
  const [prepStationId, setPrepStationId] = useState('');
  const [pairing, setPairing] = useState<PairingResponse | null>(null);
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: async () =>
      pairingResponseSchema.parse(
        await api('/api/devices/pairing', {
          method: 'POST',
          body: {
            type,
            name,
            prepStationId: type === 'kds' && prepStationId ? prepStationId : null,
          },
        }),
      ),
    onSuccess: (p) => {
      setPairing(p);
      setName('');
      // La liste se remplit quand l'appareil a scanné le code
      window.setTimeout(() => void qc.invalidateQueries({ queryKey: DEVICES_KEY }), 15_000);
    },
  });
  const stations = catalog?.prepStations ?? [];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <section className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="settings-devices">
      <h3 className="flex items-center gap-2 text-lg font-bold">
        <QrCode className="h-5 w-5" aria-hidden />
        {t('devices.title')}
      </h3>
      <p className="text-sm text-muted">{t('devices.hint')}</p>
      {pairing ? (
        <PairingCard
          pairing={pairing}
          onClose={() => {
            setPairing(null);
            void qc.invalidateQueries({ queryKey: DEVICES_KEY });
          }}
        />
      ) : (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <Field label={t('devices.type')}>
            <select
              className={inputCls}
              value={type}
              data-testid="device-type"
              onChange={(e) => setType(e.target.value as DeviceType)}
            >
              <option value="mobile">{t('devices.types.mobile')}</option>
              <option value="kds">{t('devices.types.kds')}</option>
              {/* E7 — caisse secondaire : elle tape ce code dans son écran d'installation */}
              <option value="station">{t('devices.types.station')}</option>
              {/* E11 — borne libre-service */}
              <option value="kiosk">{t('devices.types.kiosk')}</option>
            </select>
          </Field>
          <Field label={t('devices.name')}>
            <input
              className={inputCls}
              value={name}
              required
              maxLength={40}
              data-testid="device-name"
              placeholder={t(
                type === 'kds'
                  ? 'devices.namePlaceholderKds'
                  : type === 'station'
                    ? 'devices.namePlaceholderStation'
                    : type === 'kiosk'
                      ? 'devices.namePlaceholderKiosk'
                      : 'devices.namePlaceholder',
              )}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {type === 'kds' && (
            <Field label={t('devices.station')}>
              <select
                className={inputCls}
                value={prepStationId}
                data-testid="device-station"
                onChange={(e) => setPrepStationId(e.target.value)}
              >
                <option value="">{t('kitchen.allStations')}</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <button
            type="submit"
            className={primaryBtn}
            disabled={create.isPending}
            data-testid="device-pair"
          >
            {t('devices.pair')}
          </button>
        </form>
      )}
      {create.isError && (
        <p role="alert" className="text-sm text-danger-ink">
          {errorText(create.error)}
        </p>
      )}
      {devices.length === 0 ? (
        <p className="text-sm text-muted">{t('devices.none')}</p>
      ) : (
        <ul className="divide-y divide-line" data-testid="device-list">
          {devices.map((d) => (
            <DeviceRow
              key={d.id}
              device={d}
              stationName={stations.find((s) => s.id === d.prepStationId)?.name}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
