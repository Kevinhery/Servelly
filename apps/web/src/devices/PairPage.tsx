/**
 * Page ouverte par le QR code d'appairage (E6 : F2.12) : /pair?code=XXXX.
 * L'appareil échange le code contre son jeton, le garde, puis ouvre son
 * écran (serveur mobile ou écran cuisine). Le code peut aussi être tapé.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { pairResponseSchema } from '@restokasa/shared';
import { api } from '../api';
import { inputCls, primaryBtn, useErrorText } from '../catalog/ui';
import { Layout } from '../components/Layout';
import { saveDevice } from './token';

export function PairPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const pair = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = pairResponseSchema.parse(
        await api('/api/devices/pair', { method: 'POST', body: { code: value.trim() } }),
      );
      saveDevice({ token: res.token, type: res.device.type, name: res.device.name, home: res.home });
      navigate(res.home, { replace: true });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  // Code présent dans l'adresse (QR code scanné) : appairage immédiat
  useEffect(() => {
    const fromUrl = params.get('code');
    if (fromUrl && !started.current) {
      started.current = true;
      void pair(fromUrl);
    }
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void pair(code);
  };

  return (
    <Layout title={t('devices.pairTitle')}>
      <form
        onSubmit={submit}
        className="flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-line bg-surface p-6 shadow-sm"
        data-testid="pair-page"
      >
        <h2 className="text-xl font-extrabold">{t('devices.pairTitle')}</h2>
        <p className="text-sm text-muted">{t('devices.pairHint')}</p>
        <input
          className={`${inputCls} text-center text-xl tracking-[0.3em] uppercase`}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          aria-label={t('devices.code')}
          data-testid="pair-code"
          autoComplete="off"
        />
        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {error}
          </p>
        )}
        <button type="submit" className={`${primaryBtn} min-h-12`} disabled={busy || code.trim().length < 4}>
          {busy ? t('devices.pairing') : t('devices.pairSubmit')}
        </button>
      </form>
    </Layout>
  );
}
