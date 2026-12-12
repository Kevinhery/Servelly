/**
 * F17.12 — contenu des e-mails envoyés aux clients (français, langue par
 * défaut de Servelly). Texte simple, sans jargon, lisible sur téléphone.
 */
import type { LicensedModule } from '@restokasa/shared';
import type { Mail, MailAttachment } from './mailer';

const MODULE_NAMES: Record<LicensedModule, string> = {
  table: 'Servelly Table',
  bar: 'Servelly Bar',
  stay: 'Servelly Stay',
};

const frDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );

export interface CouponMailInput {
  to: string;
  accountName: string;
  establishmentName: string;
  reference: string;
  modules: LicensedModule[];
  /** Début de validité ; inconnu lors d'un renvoi (seule la fin est rappelée) */
  startsOn: string | null;
  expiresOn: string;
  code: string;
  attachments?: MailAttachment[];
}

/** Code d'activation : où le saisir et jusqu'à quand il vaut */
export function couponMail(input: CouponMailInput): Mail {
  const modules = input.modules.map((m) => MODULE_NAMES[m]).join(' + ');
  const period = input.startsOn
    ? `du ${frDate(input.startsOn)} au ${frDate(input.expiresOn)} inclus`
    : `jusqu'au ${frDate(input.expiresOn)} inclus`;
  const text = [
    `Bonjour ${input.accountName},`,
    '',
    `Merci pour votre paiement. Voici le code d'activation de « ${input.establishmentName} » (${input.reference}).`,
    `Modules : ${modules}, ${period}.`,
    '',
    input.code,
    '',
    'Pour l’activer :',
    '1. Ouvrez Servelly sur le poste principal.',
    '2. Allez dans Paramètres > Compte Servelly.',
    '3. Collez le code ci-dessus, puis validez.',
    '',
    'Le code ne sert qu’une fois et seulement pour cet établissement.',
    '',
    'L’équipe Servelly',
  ].join('\n');
  const html = `<p>Bonjour ${escapeHtml(input.accountName)},</p>
<p>Merci pour votre paiement. Voici le code d'activation de <strong>${escapeHtml(input.establishmentName)}</strong> (${escapeHtml(input.reference)}).<br>
Modules : ${escapeHtml(modules)}, ${escapeHtml(period)}.</p>
<p style="font-family:monospace;font-size:14px;word-break:break-all;background:#f1f5f9;padding:12px;border-radius:8px">${escapeHtml(input.code)}</p>
<p><strong>Pour l’activer :</strong></p>
<ol><li>Ouvrez Servelly sur le poste principal.</li><li>Allez dans Paramètres &gt; Compte Servelly.</li><li>Collez le code ci-dessus, puis validez.</li></ol>
<p>Le code ne sert qu’une fois et seulement pour cet établissement.</p>
<p>L’équipe Servelly</p>`;
  return {
    to: input.to,
    subject: `Votre code d'activation Servelly — ${input.establishmentName}`,
    text,
    html,
    ...(input.attachments ? { attachments: input.attachments } : {}),
  };
}

export interface ReminderMailInput {
  to: string;
  accountName: string;
  establishmentName: string;
  reference: string;
  expiresOn: string;
  daysLeft: number;
}

/** F17.12 — rappel 15 jours avant la fin : comment renouveler */
export function reminderMail(input: ReminderMailInput): Mail {
  const when =
    input.daysLeft === 0
      ? 'se termine aujourd’hui'
      : `se termine dans ${input.daysLeft} jour${input.daysLeft > 1 ? 's' : ''}, le ${frDate(input.expiresOn)}`;
  const text = [
    `Bonjour ${input.accountName},`,
    '',
    `L’abonnement Servelly de « ${input.establishmentName} » ${when}.`,
    '',
    'Pour renouveler :',
    '1. Envoyez le montant de l’abonnement par Mobile Money (numéros dans votre portail Servelly, onglet Abonnements).',
    `2. Indiquez la référence ${input.reference} dans le message du paiement.`,
    '3. Vous recevrez votre nouveau code d’activation et votre facture par e-mail.',
    '',
    'Sans renouvellement, la caisse continue de fonctionner pendant 7 jours, puis le module passe en lecture seule à l’ouverture de la journée suivante.',
    '',
    'L’équipe Servelly',
  ].join('\n');
  return {
    to: input.to,
    subject: `Votre abonnement Servelly ${input.daysLeft === 0 ? 'se termine aujourd’hui' : `se termine le ${frDate(input.expiresOn)}`} — ${input.establishmentName}`,
    text,
    html: text
      .split('\n\n')
      .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
      .join('\n'),
  };
}
