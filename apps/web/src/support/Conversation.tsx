/**
 * Paiements d'abonnement, lot 2 — éléments communs du portail d'échange
 * (portail du titulaire et console Servelly) : fil des messages, captures
 * d'écran chargées avec la session, zone de réponse avec pièce jointe.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SUPPORT_IMAGE_MAX_BYTES,
  SUPPORT_IMAGE_TYPES,
  type SupportMessage,
} from '@restokasa/shared';
import { primaryBtn, secondaryBtn } from '../catalog/ui';
import { Paperclip } from '../components/icons';

export type ImageAttachment = { mime: (typeof SUPPORT_IMAGE_TYPES)[number]; dataBase64: string };

/** Lit une capture choisie par l'utilisateur ; code d'erreur i18n si refusée */
export async function readImage(file: File): Promise<ImageAttachment> {
  if (!(SUPPORT_IMAGE_TYPES as readonly string[]).includes(file.type))
    throw new Error('IMAGE_INVALID');
  if (file.size > SUPPORT_IMAGE_MAX_BYTES) throw new Error('IMAGE_TOO_LARGE');
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000)
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { mime: file.type as ImageAttachment['mime'], dataBase64: btoa(bin) };
}

/** Capture chargée avec la session (jamais d'adresse publique), affichée en blob */
function AttachmentImage({ id, load }: { id: string; load: (id: string) => Promise<Blob> }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [big, setBig] = useState(false);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    load(id)
      .then((blob) => {
        if (!alive) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, load]);
  if (failed) return <p className="text-xs text-danger-ink">{t('support.imageFailed')}</p>;
  if (!url) return <p className="text-xs text-muted">…</p>;
  return (
    <button
      type="button"
      onClick={() => setBig((v) => !v)}
      className="self-start"
      aria-label={t(big ? 'support.imageSmaller' : 'support.imageBigger')}
    >
      <img
        src={url}
        alt={t('support.image')}
        className={`rounded-lg border border-line ${big ? 'max-w-full' : 'max-h-48 max-w-64'}`}
      />
    </button>
  );
}

export function MessageList({
  messages,
  side,
  load,
}: {
  messages: SupportMessage[];
  /** Qui regarde : ses propres messages sont alignés à droite */
  side: 'client' | 'admin';
  load: (id: string) => Promise<Blob>;
}) {
  const { t, i18n } = useTranslation();
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);
  return (
    <ol className="flex flex-col gap-3" data-testid="support-messages">
      {messages.map((m) => {
        const mine = m.author === side;
        return (
          <li
            key={m.id}
            className={`flex max-w-[85%] flex-col gap-1 rounded-2xl p-3 text-sm ${
              mine ? 'self-end bg-sunken' : 'self-start border border-line bg-surface'
            }`}
          >
            <span className="text-xs font-semibold text-muted">
              {m.author === 'client'
                ? side === 'client'
                  ? t('support.you')
                  : t('support.client')
                : m.authorName}{' '}
              ·{' '}
              {new Date(m.createdAt).toLocaleString(i18n.language, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </span>
            <p className="whitespace-pre-wrap break-words">{m.body}</p>
            {m.attachments.map((a) => (
              <AttachmentImage key={a.id} id={a.id} load={load} />
            ))}
          </li>
        );
      })}
      <li ref={end} aria-hidden="true" />
    </ol>
  );
}

/** Zone de réponse : texte + capture facultative */
export function Composer({
  onSend,
  pending,
  error,
  placeholder,
  sendLabel,
}: {
  onSend: (body: string, attachment: ImageAttachment | undefined, done: () => void) => void;
  pending: boolean;
  error: string | null;
  placeholder: string;
  sendLabel?: string;
}) {
  const { t } = useTranslation();
  const [body, setBody] = useState('');
  const [image, setImage] = useState<{ name: string; data: ImageAttachment } | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!body.trim()) return;
    onSend(body.trim(), image?.data, () => {
      setBody('');
      setImage(null);
    });
  };
  return (
    <form className="flex flex-col gap-2" onSubmit={submit} data-testid="support-composer">
      <textarea
        className="min-h-24 w-full rounded-xl border border-line-strong bg-surface p-3 text-base"
        value={body}
        maxLength={4000}
        onChange={(ev) => setBody(ev.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        data-testid="support-body"
      />
      <input
        ref={file}
        type="file"
        accept={SUPPORT_IMAGE_TYPES.join(',')}
        className="hidden"
        data-testid="support-file"
        onChange={(ev) => {
          const f = ev.target.files?.[0];
          ev.target.value = '';
          if (!f) return;
          setImageError(null);
          readImage(f)
            .then((data) => setImage({ name: f.name, data }))
            .catch((err: Error) => setImageError(t(`support.errors.${err.message}`)));
        }}
      />
      {image && (
        <p className="flex items-center gap-2 text-sm" data-testid="support-file-name">
          <Paperclip size={14} aria-hidden="true" />
          <span className="truncate">{image.name}</span>
          <button
            type="button"
            className="min-h-10 px-2 font-semibold text-danger-ink"
            onClick={() => setImage(null)}
          >
            {t('support.removeImage')}
          </button>
        </p>
      )}
      {(imageError ?? error) && <p className="text-sm text-danger-ink">{imageError ?? error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={secondaryBtn} onClick={() => file.current?.click()}>
          <Paperclip size={16} aria-hidden="true" />
          {t('support.attach')}
        </button>
        <button
          type="submit"
          className={primaryBtn}
          disabled={pending || !body.trim()}
          data-testid="support-send"
        >
          {sendLabel ?? t('support.send')}
        </button>
      </div>
    </form>
  );
}
