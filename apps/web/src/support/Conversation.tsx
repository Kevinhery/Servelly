/**
 * Paiements d'abonnement, lot 2 — éléments communs du portail d'échange
 * (portail du titulaire et console Servelly), sur le modèle d'une messagerie
 * de téléphone (demande de Nygma, 2026-12-12) : liste des conversations avec
 * avatar, aperçu et pastille de non-lus ; bulles avec l'heure dedans,
 * séparateurs de jour ; zone de saisie arrondie avec trombone et bouton
 * d'envoi rond. Captures chargées avec la session, jamais par une adresse publique.
 */
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  SUPPORT_IMAGE_MAX_BYTES,
  SUPPORT_IMAGE_TYPES,
  type SupportMessage,
} from '@restokasa/shared';
import { Camera, Download, Paperclip, Send, X } from '../components/icons';
import { LogoMark } from '../brand/Logo';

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

/** Photo en plein écran sur fond noir, comme sur WhatsApp (Échap ou ✕ pour fermer) */
function ImageViewer({ url, onClose }: { url: string; onClose: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('support.image')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
      onClick={onClose}
      data-testid="support-image-viewer"
    >
      <img
        src={url}
        alt={t('support.image')}
        className="max-h-full max-w-full object-contain"
        onClick={(e) => e.stopPropagation()}
      />
      <div className="absolute right-3 top-3 flex gap-2">
        <a
          href={url}
          download
          onClick={(e) => e.stopPropagation()}
          className="inline-flex size-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          aria-label={t('support.download')}
          title={t('support.download')}
        >
          <Download size={18} aria-hidden="true" />
        </a>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex size-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          aria-label={t('support.closeImage')}
          data-testid="support-image-close"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * Photo d'un message : chargée avec la session (jamais d'adresse publique),
 * largeur fixe et bords arrondis dans la bulle ; un toucher l'ouvre en grand.
 */
function AttachmentImage({
  id,
  load,
  time,
}: {
  id: string;
  load: (id: string) => Promise<Blob>;
  /** Heure posée sur la photo quand le message n'a pas de texte */
  time?: string;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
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
  if (failed)
    return (
      <p className="flex h-24 items-center justify-center rounded-xl bg-sunken px-3 text-xs text-danger-ink">
        {t('support.imageFailed')}
      </p>
    );
  if (!url)
    return (
      <span
        className="block h-48 w-full animate-pulse rounded-xl bg-sunken"
        aria-label={t('support.imageLoading')}
      />
    );
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="relative block w-full overflow-hidden rounded-xl"
        aria-label={t('support.imageBigger')}
        data-testid="support-image"
      >
        <img
          src={url}
          alt={t('support.image')}
          className="block max-h-80 min-h-24 w-full bg-sunken object-cover"
        />
        {time && (
          <span className="absolute bottom-1.5 right-2 rounded-full bg-black/45 px-1.5 py-0.5 text-[11px] leading-none text-white">
            {time}
          </span>
        )}
      </button>
      {open && <ImageViewer url={url} onClose={() => setOpen(false)} />}
    </>
  );
}

const sameDay = (a: string, b: string) => a.slice(0, 10) === b.slice(0, 10);

/** « Aujourd'hui », « Hier » ou la date, comme une messagerie */
function useDayLabel() {
  const { t, i18n } = useTranslation();
  return (iso: string) => {
    const d = new Date(iso);
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86_400_000);
    if (d.toDateString() === today.toDateString()) return t('support.today');
    if (d.toDateString() === yesterday.toDateString()) return t('support.yesterday');
    return d.toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' });
  };
}

/** Heure seule (dans la bulle) ou date courte (dans la liste) */
export function useShortTime() {
  const { i18n } = useTranslation();
  return (iso: string, withDay = false) => {
    const d = new Date(iso);
    const isToday = d.toDateString() === new Date().toDateString();
    return withDay && !isToday
      ? d.toLocaleDateString(i18n.language, { day: '2-digit', month: '2-digit' })
      : d.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });
  };
}

/**
 * Photo de profil : logo de la boutique (`image`), logo Servelly
 * (`servelly`), sinon pastille ronde avec les initiales.
 */
export function Avatar({
  name,
  tone = 'primary',
  image,
  servelly = false,
}: {
  name: string;
  tone?: 'primary' | 'accent';
  image?: string | null;
  servelly?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  if (servelly)
    return (
      <span
        aria-hidden="true"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface"
        data-testid="avatar-servelly"
      >
        <LogoMark size={30} />
      </span>
    );
  if (image && !broken)
    return (
      <img
        src={image}
        alt=""
        onError={() => setBroken(true)}
        className="size-11 shrink-0 rounded-full border border-line bg-white object-contain"
        data-testid="avatar-logo"
      />
    );
  const initials =
    name
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?';
  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
        tone === 'primary' ? 'bg-primary text-on-primary' : 'bg-accent text-on-accent'
      }`}
    >
      {initials}
    </span>
  );
}

/** Ligne de la liste des conversations : avatar, nom, aperçu, heure, non-lus */
export function ThreadRow({
  title,
  subtitle,
  preview,
  at,
  unread,
  closed,
  onClick,
  testId,
  tone,
  selected = false,
  image,
}: {
  /** Logo de la boutique, en photo de profil */
  image?: string | null;
  title: string;
  subtitle: string | null;
  preview: string | null;
  at: string;
  unread: boolean;
  closed: boolean;
  onClick: () => void;
  testId: string;
  tone?: 'primary' | 'accent';
  /** Conversation ouverte à côté (écran large) */
  selected?: boolean;
}) {
  const { t } = useTranslation();
  const time = useShortTime();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected || undefined}
      className={`flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-sunken ${
        selected ? 'bg-sunken' : ''
      }`}
      data-testid={testId}
    >
      <Avatar name={title} image={image} {...(tone ? { tone } : {})} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-line pb-3">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`truncate text-base ${unread ? 'font-bold' : 'font-semibold'}`}>
            {title}
          </span>
          <span
            className={`shrink-0 text-xs ${unread ? 'font-bold text-success-ink' : 'text-muted'}`}
          >
            {time(at, true)}
          </span>
        </span>
        {subtitle && <span className="truncate text-xs text-muted">{subtitle}</span>}
        <span className="flex items-center justify-between gap-2">
          <span className={`truncate text-sm ${unread ? 'text-ink' : 'text-muted'}`}>
            {closed ? `${t('support.closed')} · ` : ''}
            {preview === '' ? (
              <span className="inline-flex items-center gap-1">
                <Camera size={13} aria-hidden="true" />
                {t('support.photo')}
              </span>
            ) : (
              (preview ?? '')
            )}
          </span>
          {unread && (
            <span
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-success text-[11px] font-bold text-white"
              aria-label={t('support.newReply')}
            >
              1
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

/** En-tête d'une conversation : retour, avatar, nom et sujet, action à droite */
export function ChatHeader({
  title,
  subtitle,
  onBack,
  onTitleClick,
  action,
  tone,
  backOnlySmall = false,
  image,
  servelly = false,
}: {
  image?: string | null;
  /** Interlocuteur Servelly : son logo en photo de profil */
  servelly?: boolean;
  title: string;
  subtitle: string;
  /** Absent : rien à quoi revenir (conversation unique du client) */
  onBack?: () => void;
  /** Masquer le retour sur écran large (liste visible à côté) */
  backOnlySmall?: boolean;
  onTitleClick?: () => void;
  action?: ReactNode;
  tone?: 'primary' | 'accent';
}) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-2 py-2">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className={`inline-flex size-10 shrink-0 items-center justify-center rounded-full text-xl hover:bg-sunken ${
            backOnlySmall ? 'lg:hidden' : ''
          }`}
          aria-label={t('support.back')}
          data-testid="support-back"
        >
          ‹
        </button>
      )}
      <Avatar name={title} image={image} servelly={servelly} {...(tone ? { tone } : {})} />
      <button
        type="button"
        className="flex min-w-0 flex-1 flex-col text-left"
        onClick={onTitleClick}
        disabled={!onTitleClick}
      >
        <span className="truncate font-bold">{title}</span>
        <span className="truncate text-xs text-muted">{subtitle}</span>
      </button>
      {action}
    </div>
  );
}

export function MessageList({
  messages,
  side,
  load,
  fill = false,
  notice,
}: {
  /** Occupe toute la hauteur restante (fenêtre de discussion), sinon hauteur limitée */
  fill?: boolean;
  /** Bandeau en tête de fil, comme l'avis de sécurité de WhatsApp */
  notice?: ReactNode;
  messages: SupportMessage[];
  /** Qui regarde : ses propres messages sont à droite, en vert */
  side: 'client' | 'admin';
  load: (id: string) => Promise<Blob>;
}) {
  const dayLabel = useDayLabel();
  const time = useShortTime();
  const end = useRef<HTMLLIElement>(null);
  const list = useRef<HTMLOListElement>(null);
  // Suivre le bas du fil tant que l'utilisateur n'est pas remonté lire plus haut
  const stick = useRef(true);
  useEffect(() => {
    stick.current = true;
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);
  // Les photos arrivent après le texte : la hauteur change, on reste en bas
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [messages.length]);
  return (
    <ol
      ref={list}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className={`flex flex-col gap-1 overflow-y-auto bg-sunken px-3 py-3 [overflow-anchor:none] ${
        fill ? 'min-h-0 flex-1' : 'max-h-[62vh] min-h-64'
      }`}
      data-testid="support-messages"
    >
      {notice && (
        <li className="mx-auto mb-2 max-w-md rounded-lg bg-accent-soft px-3 py-2 text-center text-xs text-accent-ink">
          {notice}
        </li>
      )}
      {messages.map((m, i) => {
        const mine = m.author === side;
        const prev = messages[i - 1];
        const newDay = !prev || !sameDay(prev.createdAt, m.createdAt);
        // Bulles d'un même auteur à la suite : moins d'espace, une seule « pointe »
        const first = newDay || prev?.author !== m.author;
        const photo = m.attachments.length > 0;
        return (
          <li key={m.id} className="flex flex-col">
            {newDay && (
              <span className="my-2 self-center rounded-lg bg-surface px-3 py-1 text-xs font-semibold text-muted shadow-sm">
                {dayLabel(m.createdAt)}
              </span>
            )}
            <div
              className={`flex flex-col gap-1 text-[15px] shadow-sm ${
                photo ? 'w-[17rem] max-w-[82%] p-1 sm:w-72' : 'max-w-[82%] px-2.5 pb-1.5 pt-1.5'
              } ${first ? 'mt-1.5' : ''} ${
                mine
                  ? `self-end rounded-2xl bg-success-soft ${first ? 'rounded-tr-sm' : ''}`
                  : `self-start rounded-2xl bg-surface ${first ? 'rounded-tl-sm' : ''}`
              }`}
            >
              {/* Discussion à deux, comme sur WhatsApp : pas de nom sur les bulles */}
              {m.attachments.map((a) => (
                <AttachmentImage
                  key={a.id}
                  id={a.id}
                  load={load}
                  {...(m.body ? {} : { time: time(m.createdAt) })}
                />
              ))}
              {m.body && (
                <>
                  <p className={`whitespace-pre-wrap break-words ${photo ? 'px-1.5 pt-0.5' : ''}`}>
                    {m.body}
                    {/* Place réservée pour l'heure, posée en bas à droite comme sur un téléphone */}
                    <span className="inline-block w-12" aria-hidden="true" />
                  </p>
                  <span
                    className={`-mt-4 self-end text-[11px] leading-none text-muted ${
                      photo ? 'px-1.5 pb-1' : ''
                    }`}
                  >
                    {time(m.createdAt)}
                  </span>
                </>
              )}
            </div>
          </li>
        );
      })}
      <li ref={end} aria-hidden="true" />
    </ol>
  );
}

/** Zone de saisie : trombone, texte arrondi, bouton d'envoi rond */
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
  const [image, setImage] = useState<{ name: string; url: string; data: ImageAttachment } | null>(
    null,
  );
  const [imageError, setImageError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  // Aperçu de la capture : l'adresse temporaire est libérée quand l'image change
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image.url);
    },
    [image],
  );
  const send = () => {
    if ((!body.trim() && !image) || pending) return;
    onSend(body.trim(), image?.data, () => {
      setBody('');
      setImage(null);
    });
  };
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    send();
  };
  // Ordinateur : Entrée envoie, Maj+Entrée va à la ligne (téléphone : la touche va à la ligne)
  const onKey = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
    if (ev.key === 'Enter' && !ev.shiftKey && window.matchMedia('(pointer: fine)').matches) {
      ev.preventDefault();
      send();
    }
  };
  return (
    <form
      className="flex flex-col gap-2 border-t border-line bg-sunken px-2 py-2"
      onSubmit={submit}
      data-testid="support-composer"
    >
      {image && (
        <div
          className="flex items-center gap-3 rounded-xl bg-surface p-2"
          data-testid="support-file-name"
        >
          <img src={image.url} alt="" className="h-20 w-20 rounded-lg object-cover" />
          <span className="min-w-0 flex-1 truncate text-sm">{image.name}</span>
          <button
            type="button"
            className="min-h-10 px-2 text-sm font-semibold text-danger-ink"
            onClick={() => setImage(null)}
          >
            {t('support.removeImage')}
          </button>
        </div>
      )}
      {(imageError ?? error) && (
        <p className="px-2 text-sm text-danger-ink">{imageError ?? error}</p>
      )}
      <div className="flex items-end gap-2">
        <div className="flex min-h-12 flex-1 items-end rounded-3xl bg-surface pl-1 pr-3 shadow-sm">
          <button
            type="button"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:text-ink"
            onClick={() => file.current?.click()}
            aria-label={t('support.attach')}
            title={t('support.attach')}
          >
            <Paperclip size={18} aria-hidden="true" />
          </button>
          <textarea
            className="max-h-36 min-h-11 flex-1 resize-none bg-transparent py-3 text-base outline-none"
            rows={1}
            value={body}
            maxLength={4000}
            onChange={(ev) => {
              setBody(ev.target.value);
              // La zone grandit avec le texte, comme sur un téléphone
              ev.target.style.height = 'auto';
              ev.target.style.height = `${Math.min(ev.target.scrollHeight, 144)}px`;
            }}
            onKeyDown={onKey}
            placeholder={image ? t('support.caption') : placeholder}
            aria-label={image ? t('support.caption') : placeholder}
            data-testid="support-body"
          />
        </div>
        <button
          type="submit"
          className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-success-strong text-white shadow-sm disabled:opacity-50"
          disabled={pending || (!body.trim() && !image)}
          aria-label={sendLabel ?? t('support.send')}
          title={sendLabel ?? t('support.send')}
          data-testid="support-send"
        >
          <Send size={18} aria-hidden="true" />
        </button>
      </div>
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
            .then((data) => setImage({ name: f.name, url: URL.createObjectURL(f), data }))
            .catch((err: Error) => setImageError(t(`support.errors.${err.message}`)));
        }}
      />
    </form>
  );
}
