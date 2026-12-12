/**
 * Lot B — Paramètres > « Mon établissement » : nom, coordonnées imprimées sur
 * les tickets et factures, et logo. Le logo est préparé ici en deux versions :
 * une image réduite pour les écrans et les pages A4, une version noir et
 * blanc tramée pour l'imprimante de tickets (aperçu avant d'enregistrer).
 * Une modification ne change pas les factures déjà faites : le serveur garde
 * les coordonnées de chaque période.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LOGO_MAX_CHARS,
  establishmentLines,
  establishmentSettingsSchema,
  parseLogoRaster,
  type EstablishmentSettings,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { useCan } from '../auth/store';
import { Field, cardCls, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';

const KEY = ['settings', 'establishment'] as const;

/** Largeur et hauteur maximales du logo imprimé, en points (≈ 32 × 20 mm) */
const PRINT_W = 256;
const PRINT_H = 160;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('unreadable'));
    };
    img.src = url;
  });
}

/** Version écran : 400 px au plus, PNG si l'original a de la transparence possible, sinon JPEG */
function screenLogo(img: HTMLImageElement, png: boolean): string {
  for (const size of [400, 300, 200]) {
    const scale = Math.min(1, size / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    const ctx = c.getContext('2d');
    if (!ctx) break;
    if (!png) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const url = png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.85);
    if (url.length <= LOGO_MAX_CHARS) return url;
  }
  throw new Error('tooBig');
}

/**
 * Version imprimante : fond blanc, gris → noir et blanc par tramage
 * (Floyd–Steinberg), largeur arrondie à 8 points. « LxH:base64 ».
 */
function printLogo(img: HTMLImageElement): string {
  const scale = Math.min(1, PRINT_W / img.width, PRINT_H / img.height);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const width = Math.ceil(w / 8) * 8;
  const c = document.createElement('canvas');
  c.width = width;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('unreadable');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, h);
  ctx.drawImage(img, Math.floor((width - w) / 2), 0, w, h);
  const px = ctx.getImageData(0, 0, width, h).data;
  const lum = new Float32Array(width * h);
  for (let i = 0; i < width * h; i++) {
    lum[i] =
      0.299 * (px[i * 4] ?? 255) + 0.587 * (px[i * 4 + 1] ?? 255) + 0.114 * (px[i * 4 + 2] ?? 255);
  }
  const bytes = new Uint8Array((width / 8) * h);
  // Diffusion de l'erreur sur les voisins pas encore traités
  const spread = (k: number, amount: number) => {
    lum[k] = (lum[k] ?? 0) + amount;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const old = lum[i] ?? 255;
      const black = old < 128;
      const at = y * (width / 8) + (x >> 3);
      if (black) bytes[at] = (bytes[at] ?? 0) | (0x80 >> (x & 7));
      const err = old - (black ? 0 : 255);
      if (x + 1 < width) spread(i + 1, (err * 7) / 16);
      if (y + 1 < h) {
        if (x > 0) spread(i + width - 1, (err * 3) / 16);
        spread(i + width, (err * 5) / 16);
        if (x + 1 < width) spread(i + width + 1, err / 16);
      }
    }
  }
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `${width}x${h}:${btoa(bin)}`;
}

/** Aperçu du logo tel que l'imprimante le sortira */
function RasterPreview({ raster }: { raster: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const r = parseLogoRaster(raster);
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!r || !c || !ctx) return;
    c.width = r.width;
    c.height = r.height;
    const img = ctx.createImageData(r.width, r.height);
    for (let y = 0; y < r.height; y++) {
      for (let x = 0; x < r.width; x++) {
        const on = ((r.data[y * (r.width / 8) + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
        const o = (y * r.width + x) * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = on ? 0 : 255;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [raster]);
  return <canvas ref={ref} className="max-w-full" style={{ imageRendering: 'pixelated' }} />;
}

export function EstablishmentSettings() {
  const { t } = useTranslation();
  const can = useCan();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const allowed = can('settings.manage');
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: async () => (await api('/api/settings/establishment')) as EstablishmentSettings,
    enabled: allowed,
  });
  const [form, setForm] = useState<EstablishmentSettings | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  const save = useMutation({
    mutationFn: (body: EstablishmentSettings) =>
      withApproval((approvalToken) =>
        api('/api/settings/establishment', {
          method: 'PUT',
          body,
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      await qc.invalidateQueries({ queryKey: ['establishment'] });
    },
  });
  if (!allowed || !form) return null;
  const parsed = establishmentSettingsSchema.safeParse(form);
  const set = (patch: Partial<EstablishmentSettings>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (parsed.success) save.mutate(parsed.data);
  };
  const field = (
    key: 'legalName' | 'city' | 'phone' | 'email' | 'taxId' | 'rccm' | 'idNat',
    type = 'text',
  ) => (
    <Field label={t(`establishment.fields.${key}`)}>
      <input
        className={inputCls}
        type={type}
        value={form[key] ?? ''}
        maxLength={160}
        onChange={(e) => set({ [key]: e.target.value })}
        data-testid={`est-${key}`}
      />
    </Field>
  );
  return (
    <form
      className={`${cardCls} flex flex-col gap-3 p-4`}
      onSubmit={submit}
      data-testid="settings-establishment"
    >
      <div>
        <h3 className="text-base font-bold">{t('establishment.title')}</h3>
        <p className="text-sm text-muted">{t('establishment.hint')}</p>
      </div>

      {/* Logo : écran et impression côte à côte */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex size-28 items-center justify-center overflow-hidden rounded-xl border border-line bg-surface">
          {form.logo ? (
            <img src={form.logo} alt={t('establishment.logo')} className="max-h-full max-w-full" />
          ) : (
            <span className="px-2 text-center text-xs text-muted">{t('establishment.noLogo')}</span>
          )}
        </div>
        {form.logoRaster && (
          <div className="flex flex-col items-center gap-1 rounded-xl border border-line bg-white p-2">
            <RasterPreview raster={form.logoRaster} />
            <span className="text-xs text-neutral-600">{t('establishment.printPreview')}</span>
          </div>
        )}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => file.current?.click()}
            data-testid="est-logo-choose"
          >
            {t(form.logo ? 'establishment.changeLogo' : 'establishment.chooseLogo')}
          </button>
          {form.logo && (
            <button
              type="button"
              className="min-h-10 text-sm font-semibold text-danger-ink"
              onClick={() => set({ logo: null, logoRaster: null })}
              data-testid="est-logo-remove"
            >
              {t('establishment.removeLogo')}
            </button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg"
          className="hidden"
          data-testid="est-logo-file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setLogoError(null);
            loadImage(f)
              .then((img) =>
                set({ logo: screenLogo(img, f.type === 'image/png'), logoRaster: printLogo(img) }),
              )
              .catch((err: Error) =>
                setLogoError(
                  t(
                    err.message === 'tooBig'
                      ? 'establishment.logoTooBig'
                      : 'establishment.logoUnreadable',
                  ),
                ),
              );
          }}
        />
      </div>
      <p className="text-xs text-muted">{t('establishment.logoHint')}</p>
      {logoError && <p className="text-sm text-danger-ink">{logoError}</p>}

      <Field label={t('establishment.fields.name')}>
        <input
          className={inputCls}
          value={form.name}
          maxLength={120}
          onChange={(e) => set({ name: e.target.value })}
          data-testid="est-name"
        />
      </Field>
      {field('legalName')}
      <Field label={t('establishment.fields.address')}>
        <textarea
          className={`${inputCls} min-h-16 py-2`}
          value={form.address ?? ''}
          maxLength={200}
          onChange={(e) => set({ address: e.target.value })}
          data-testid="est-address"
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {field('city')}
        {field('phone', 'tel')}
        {field('email', 'email')}
        {field('taxId')}
        {field('rccm')}
        {field('idNat')}
      </div>

      {/* Ce qui sera imprimé sous le nom */}
      <div className="rounded-xl bg-sunken p-3 font-mono text-xs" data-testid="est-preview">
        <p className="font-bold">{form.name}</p>
        {establishmentLines({
          ...form,
          email: form.email || null,
        }).map((l) => (
          <p key={l}>{l}</p>
        ))}
      </div>
      <p className="text-xs text-muted">{t('establishment.historyHint')}</p>

      {!parsed.success && form.name.trim().length >= 2 && (
        <p className="text-sm text-danger-ink">{t('establishment.invalid')}</p>
      )}
      {save.isError && <p className="text-sm text-danger-ink">{errorText(save.error)}</p>}
      {save.isSuccess && (
        <p role="status" className="text-sm text-success-ink">
          {t('establishment.saved')}
        </p>
      )}
      <button
        type="submit"
        className={`${primaryBtn} self-start`}
        disabled={!parsed.success || save.isPending}
        data-testid="est-save"
      >
        {t('establishment.save')}
      </button>
    </form>
  );
}
