/**
 * F17.12 — contenu des e-mails envoyés aux clients (français, langue par
 * défaut de Servelly). Texte simple, sans jargon, lisible sur téléphone ;
 * version HTML en tableaux et styles en ligne (Gmail, Outlook, téléphone).
 */
import type { Company, LicensedModule } from '@restokasa/shared';
import { usd, type InvoiceLine } from './billing';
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

/**
 * Sécurité, lot 1 — anti-hameçonnage. Chaque e-mail commence par la phrase
 * choisie par le client dans son portail et finit par le même rappel : un
 * message qui ne l'a pas n'est pas de Servelly.
 */
export const SECURITY_REMINDER =
  'Servelly ne vous demandera jamais votre mot de passe, votre code PIN, ni un paiement vers un numéro absent de votre portail.';

function phraseLine(phrase: string | null | undefined): string {
  return phrase
    ? `Votre phrase de sécurité : « ${phrase} »`
    : 'Astuce : choisissez une phrase de sécurité dans votre portail Servelly (onglet Sécurité) pour reconnaître nos vrais e-mails.';
}

function phraseRowHtml(phrase: string | null | undefined): string {
  return phrase
    ? `<tr><td style="padding:12px 32px;background:#fff7ea;border-bottom:1px solid ${C.line};color:${C.ink};font-size:14px">Votre phrase de sécurité : <strong>« ${escapeHtml(phrase)} »</strong></td></tr>`
    : `<tr><td style="padding:12px 32px;background:${C.cream};border-bottom:1px solid ${C.line};color:${C.slate};font-size:13px">${escapeHtml(phraseLine(null))}</td></tr>`;
}

function reminderRowHtml(): string {
  return `<tr><td style="padding:14px 32px;border-top:1px solid ${C.line};color:${C.slate};font-size:12px;line-height:1.5">${escapeHtml(SECURITY_REMINDER)}</td></tr>`;
}

/** Reçu de paiement repris dans l'e-mail (montants en cents, déjà calculés) */
export interface ReceiptInput {
  number: string;
  issuedAt: Date;
  paymentRef: string | null;
  lines: InvoiceLine[];
  grossHtCents: number;
  discountCents: number;
  htCents: number;
  vatRateBp: number;
  vatCents: number;
  ttcCents: number;
  seller: Company;
}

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
  /** F17.13 — reçu du paiement (absent pour un ancien coupon sans facture) */
  receipt?: ReceiptInput | null;
  /** Sécurité, lot 1 — phrase anti-hameçonnage du client */
  antiPhishingPhrase?: string | null;
  attachments?: MailAttachment[];
}

// Couleurs de la marque (e-mail : styles en ligne, pas de feuille externe)
const C = {
  blue: '#0f3d4c',
  amber: '#f2a33a',
  cream: '#fbf9f4',
  slate: '#5b6b70',
  line: '#e6e1d6',
  ink: '#1c2628',
};
const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const STEPS = [
  'Ouvrez Servelly sur le poste principal.',
  'Allez dans Paramètres > Compte Servelly.',
  'Collez le code ci-dessus, puis validez.',
];

function receiptRows(r: ReceiptInput): string {
  const row = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:6px 0;color:${strong ? C.ink : C.slate};${strong ? 'font-weight:700;' : ''}">${escapeHtml(label)}</td><td align="right" style="padding:6px 0;color:${C.ink};${strong ? 'font-weight:700;' : ''}white-space:nowrap">${escapeHtml(value)}</td></tr>`;
  const lines = r.lines
    .map(
      (l) =>
        `<tr><td style="padding:10px 0;border-bottom:1px solid ${C.line};color:${C.ink}">${escapeHtml(l.label)}<br><span style="color:${C.slate};font-size:13px">${l.yearly ? `12 mois, tarif annuel ${escapeHtml(usd(l.monthlyHtCents))} HT` : `${l.months} mois × ${escapeHtml(usd(l.monthlyHtCents))} HT`}</span></td><td align="right" valign="top" style="padding:10px 0;border-bottom:1px solid ${C.line};color:${C.ink};white-space:nowrap">${escapeHtml(usd(l.totalHtCents))}</td></tr>`,
    )
    .join('');
  return `${lines}
${r.discountCents ? row('Remise', usd(-r.discountCents)) : ''}
${row('Total HT', usd(r.htCents))}
${row(`TVA ${r.vatRateBp / 100} %`, usd(r.vatCents))}
<tr><td colspan="2" style="border-top:1px solid ${C.line};font-size:0;line-height:0;padding:0">&nbsp;</td></tr>
${row('Montant payé', usd(r.ttcCents), true)}`;
}

/**
 * F17.12–F17.13 — un seul e-mail : reçu du paiement en haut, code
 * d'activation juste dessous, facture PDF jointe.
 */
export function couponMail(input: CouponMailInput): Mail {
  const modules = input.modules.map((m) => MODULE_NAMES[m]).join(' + ');
  const period = input.startsOn
    ? `du ${frDate(input.startsOn)} au ${frDate(input.expiresOn)} inclus`
    : `jusqu'au ${frDate(input.expiresOn)} inclus`;
  const r = input.receipt ?? null;
  const paidOn = r ? frDate(r.issuedAt.toISOString()) : null;
  const method = r?.paymentRef ? `Mobile Money · réf. ${r.paymentRef}` : 'Mobile Money';

  const text = [
    phraseLine(input.antiPhishingPhrase),
    '',
    `Bonjour ${input.accountName},`,
    '',
    ...(r
      ? [
          `Reçu de paiement Servelly — ${usd(r.ttcCents)} payés le ${paidOn}.`,
          `Facture n° ${r.number} · ${method}`,
          ...r.lines.map((l) =>
            l.yearly
              ? `- ${l.label} : 12 mois, tarif annuel = ${usd(l.totalHtCents)} HT`
              : `- ${l.label} : ${l.months} mois × ${usd(l.monthlyHtCents)} HT = ${usd(l.totalHtCents)}`,
          ),
          ...(r.discountCents ? [`Remise : ${usd(-r.discountCents)}`] : []),
          `Total HT : ${usd(r.htCents)} · TVA ${r.vatRateBp / 100} % : ${usd(r.vatCents)} · Montant payé : ${usd(r.ttcCents)}`,
          '',
        ]
      : ['Merci pour votre paiement.', '']),
    `Code d'activation de « ${input.establishmentName} » (${input.reference}) — ${modules}, ${period} :`,
    '',
    input.code,
    '',
    'Pour l’activer :',
    ...STEPS.map((s, i) => `${i + 1}. ${s}`),
    '',
    'Le code ne sert qu’une fois et seulement pour cet établissement.',
    ...(r ? ['La facture en PDF est jointe à cet e-mail.'] : []),
    '',
    'L’équipe Servelly',
    '',
    SECURITY_REMINDER,
    ...(r
      ? ['', [r.seller.name, r.seller.address, `NIF ${r.seller.nif}`].filter(Boolean).join(' · ')]
      : []),
  ].join('\n');

  const receiptBlock = r
    ? `<tr><td style="padding:28px 32px 8px">
  <div style="color:${C.slate};font-size:13px;text-transform:uppercase;letter-spacing:.06em">Reçu de paiement</div>
  <div style="color:${C.blue};font-size:34px;font-weight:700;margin:6px 0 2px">${escapeHtml(usd(r.ttcCents))}</div>
  <div style="color:${C.slate};font-size:15px">Payé le ${escapeHtml(paidOn ?? '')}</div>
</td></tr>
<tr><td style="padding:16px 32px 0">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:14px">
    <tr><td style="padding:4px 0;color:${C.slate}">Facture n°</td><td align="right" style="padding:4px 0;color:${C.ink}">${escapeHtml(r.number)}</td></tr>
    <tr><td style="padding:4px 0;color:${C.slate}">Moyen de paiement</td><td align="right" style="padding:4px 0;color:${C.ink}">${escapeHtml(method)}</td></tr>
    <tr><td style="padding:4px 0;color:${C.slate}">Établissement</td><td align="right" style="padding:4px 0;color:${C.ink}">${escapeHtml(input.establishmentName)} (${escapeHtml(input.reference)})</td></tr>
  </table>
</td></tr>
<tr><td style="padding:20px 32px 4px">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:14px;border-top:1px solid ${C.line}">
    ${receiptRows(r)}
  </table>
</td></tr>`
    : `<tr><td style="padding:28px 32px 0;color:${C.ink};font-size:15px">Merci pour votre paiement.</td></tr>`;

  const html = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Servelly</title></head>
<body style="margin:0;padding:0;background:${C.cream};${FONT}">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(r ? `Reçu ${usd(r.ttcCents)} et votre code d'activation` : "Votre code d'activation Servelly")}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.cream}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid ${C.line};border-radius:14px;overflow:hidden">
<tr><td style="background:${C.blue};padding:20px 32px">
  <span style="color:#ffffff;font-size:22px;font-weight:700;letter-spacing:.01em">Servelly</span>
  <span style="color:${C.amber};font-size:13px;margin-left:8px">Servez mieux, gérez simplement</span>
</td></tr>
${phraseRowHtml(input.antiPhishingPhrase)}
<tr><td style="padding:24px 32px 0;color:${C.ink};font-size:15px">Bonjour ${escapeHtml(input.accountName)},</td></tr>
${receiptBlock}
<tr><td style="padding:24px 32px 0">
  <div style="color:${C.ink};font-size:16px;font-weight:700">Votre code d'activation</div>
  <div style="color:${C.slate};font-size:14px;margin-top:4px">${escapeHtml(modules)}, ${escapeHtml(period)}</div>
  <div style="margin-top:12px;background:${C.cream};border:1px dashed ${C.amber};border-radius:10px;padding:14px;font-family:Consolas,'Courier New',monospace;font-size:13px;color:${C.ink};word-break:break-all">${escapeHtml(input.code)}</div>
  <ol style="color:${C.ink};font-size:14px;padding-left:20px;margin:14px 0 0">${STEPS.map((s) => `<li style="margin:4px 0">${escapeHtml(s)}</li>`).join('')}</ol>
  <p style="color:${C.slate};font-size:13px;margin:12px 0 0">Le code ne sert qu’une fois et seulement pour cet établissement.${r ? ' La facture en PDF est jointe à cet e-mail.' : ''}</p>
</td></tr>
<tr><td style="padding:24px 32px 28px;color:${C.ink};font-size:14px">L’équipe Servelly</td></tr>
${reminderRowHtml()}
${
  r
    ? `<tr><td style="padding:16px 32px;background:${C.cream};border-top:1px solid ${C.line};color:${C.slate};font-size:12px;line-height:1.5">${escapeHtml(r.seller.name)}<br>${escapeHtml(r.seller.address)}<br>RCCM ${escapeHtml(r.seller.rccm)} · Id. Nat. ${escapeHtml(r.seller.idNat)} · NIF ${escapeHtml(r.seller.nif)}<br>Montants en dollars américains (USD).</td></tr>`
    : ''
}
</table></td></tr></table></body></html>`;

  return {
    to: input.to,
    subject: r
      ? `Reçu ${usd(r.ttcCents)} et code d'activation — ${input.establishmentName}`
      : `Votre code d'activation Servelly — ${input.establishmentName}`,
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
  /** Sécurité, lot 1 — phrase anti-hameçonnage du client */
  antiPhishingPhrase?: string | null;
}

/** F17.12 — rappel 15 jours avant la fin : comment renouveler */
export function reminderMail(input: ReminderMailInput): Mail {
  const when =
    input.daysLeft === 0
      ? 'se termine aujourd’hui'
      : `se termine dans ${input.daysLeft} jour${input.daysLeft > 1 ? 's' : ''}, le ${frDate(input.expiresOn)}`;
  const text = [
    phraseLine(input.antiPhishingPhrase),
    '',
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
    '',
    SECURITY_REMINDER,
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

/**
 * Sécurité, lot 2 — e-mail court de compte (mot de passe oublié, adresse à
 * confirmer, mot de passe changé, nouvelle connexion). Même en-tête, même
 * phrase anti-hameçonnage et même rappel que les autres e-mails.
 */
interface AccountMailInput {
  to: string;
  subject: string;
  accountName: string;
  antiPhishingPhrase?: string | null;
  paragraphs: string[];
  action?: { label: string; url: string };
  /** Petit texte sous le bouton (durée de validité, que faire si ce n'est pas vous) */
  note?: string;
}

function accountMail(input: AccountMailInput): Mail {
  const text = [
    phraseLine(input.antiPhishingPhrase),
    '',
    `Bonjour ${input.accountName},`,
    '',
    ...input.paragraphs.flatMap((p) => [p, '']),
    ...(input.action ? [`${input.action.label} : ${input.action.url}`, ''] : []),
    ...(input.note ? [input.note, ''] : []),
    'L’équipe Servelly',
    '',
    SECURITY_REMINDER,
  ].join('\n');
  const button = input.action
    ? `<tr><td style="padding:20px 32px 0"><a href="${escapeHtml(input.action.url)}" style="display:inline-block;background:${C.blue};color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border-radius:10px">${escapeHtml(input.action.label)}</a>
  <div style="color:${C.slate};font-size:12px;margin-top:10px;word-break:break-all">${escapeHtml(input.action.url)}</div></td></tr>`
    : '';
  const html = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Servelly</title></head>
<body style="margin:0;padding:0;background:${C.cream};${FONT}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.cream}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid ${C.line};border-radius:14px;overflow:hidden">
<tr><td style="background:${C.blue};padding:20px 32px">
  <span style="color:#ffffff;font-size:22px;font-weight:700;letter-spacing:.01em">Servelly</span>
  <span style="color:${C.amber};font-size:13px;margin-left:8px">Servez mieux, gérez simplement</span>
</td></tr>
${phraseRowHtml(input.antiPhishingPhrase)}
<tr><td style="padding:24px 32px 0;color:${C.ink};font-size:15px">Bonjour ${escapeHtml(input.accountName)},</td></tr>
${input.paragraphs.map((p) => `<tr><td style="padding:12px 32px 0;color:${C.ink};font-size:15px;line-height:1.5">${escapeHtml(p)}</td></tr>`).join('\n')}
${button}
${input.note ? `<tr><td style="padding:14px 32px 0;color:${C.slate};font-size:13px;line-height:1.5">${escapeHtml(input.note)}</td></tr>` : ''}
<tr><td style="padding:24px 32px 28px;color:${C.ink};font-size:14px">L’équipe Servelly</td></tr>
${reminderRowHtml()}
</table></td></tr></table></body></html>`;
  return { to: input.to, subject: input.subject, text, html };
}

interface AccountMailBase {
  to: string;
  accountName: string;
  antiPhishingPhrase?: string | null;
}

/** Sécurité, lot 2 — lien de nouveau mot de passe (30 minutes, une seule fois) */
export function passwordResetMail(input: AccountMailBase & { url: string }): Mail {
  return accountMail({
    ...input,
    subject: 'Choisir un nouveau mot de passe Servelly',
    paragraphs: ['Vous avez demandé à changer le mot de passe de votre compte Servelly.'],
    action: { label: 'Choisir un nouveau mot de passe', url: input.url },
    note: 'Ce lien est valable 30 minutes et ne sert qu’une fois. Si vous n’avez rien demandé, ignorez cet e-mail : votre mot de passe ne change pas.',
  });
}

/** Console — lien de nouveau mot de passe d'un administrateur (30 minutes, une seule fois) */
export function adminPasswordResetMail(input: { to: string; name: string; url: string }): Mail {
  return accountMail({
    to: input.to,
    accountName: input.name,
    subject: 'Console Servelly : choisir un nouveau mot de passe',
    paragraphs: [
      'Vous avez demandé à changer le mot de passe de la console Servelly. Le code à 6 chiffres de votre application (ou un code de secours) vous sera aussi demandé.',
    ],
    action: { label: 'Choisir un nouveau mot de passe', url: input.url },
    note: 'Ce lien est valable 30 minutes et ne sert qu’une fois. Si vous n’avez rien demandé, ignorez cet e-mail : votre mot de passe ne change pas.',
  });
}

/** Sécurité, lot 2 — confirmer l'adresse e-mail du compte (7 jours) */
export function verifyEmailMail(input: AccountMailBase & { url: string }): Mail {
  return accountMail({
    ...input,
    subject: 'Confirmez votre adresse e-mail Servelly',
    paragraphs: [
      'Bienvenue chez Servelly ! Confirmez votre adresse e-mail : c’est elle qui reçoit vos codes d’activation, vos factures et le lien en cas de mot de passe oublié.',
    ],
    action: { label: 'Confirmer mon adresse', url: input.url },
    note: 'Ce lien est valable 7 jours. Si vous n’avez pas créé de compte Servelly, ignorez cet e-mail.',
  });
}

/** Sécurité, lot 2 — prévenir après un changement de mot de passe */
export function passwordChangedMail(input: AccountMailBase & { when: string }): Mail {
  return accountMail({
    ...input,
    subject: 'Votre mot de passe Servelly a été changé',
    paragraphs: [
      `Le mot de passe de votre compte Servelly a été changé le ${input.when}. Tous vos appareils ont été déconnectés.`,
    ],
    note: 'Ce n’est pas vous ? Utilisez tout de suite « Mot de passe oublié » sur la page de connexion, puis signalez-le depuis l’onglet Sécurité de votre portail.',
  });
}

/** Sécurité, lot 2 — connexion depuis un appareil jamais vu sur ce compte */
export function newLoginMail(
  input: AccountMailBase & { when: string; device: string; ip: string | null },
): Mail {
  return accountMail({
    ...input,
    subject: 'Nouvelle connexion à votre compte Servelly',
    paragraphs: [
      `Une connexion à votre compte a eu lieu le ${input.when} depuis un nouvel appareil : ${input.device}${input.ip ? ` (adresse ${input.ip})` : ''}.`,
    ],
    note: 'C’est vous ? Rien à faire. Sinon, changez votre mot de passe (« Mot de passe oublié ») et déconnectez les autres appareils depuis l’onglet Sécurité de votre portail.',
  });
}

/** Sécurité, lot 2 bis — code à 6 chiffres activé ou retiré */
export function secondFactorMail(
  input: AccountMailBase & { enabled: boolean; when: string },
): Mail {
  return accountMail({
    ...input,
    subject: input.enabled
      ? 'Code à 6 chiffres activé sur votre compte Servelly'
      : 'Code à 6 chiffres retiré de votre compte Servelly',
    paragraphs: [
      input.enabled
        ? `Le code à 6 chiffres a été activé le ${input.when}. Chaque connexion au portail le demandera désormais.`
        : `Le code à 6 chiffres a été retiré le ${input.when}. La connexion au portail ne demande plus que le mot de passe.`,
    ],
    note: 'Ce n’est pas vous ? Changez tout de suite votre mot de passe (« Mot de passe oublié ») et signalez-le depuis l’onglet Sécurité de votre portail.',
  });
}

// --- Paiements d'abonnement, lot 1 ---

export interface PaymentMailFacts {
  establishmentName: string;
  reference: string;
  offer: string;
  months: number;
  yearly: boolean;
  expected: string;
  declared: string;
  network: string;
  payerPhone: string;
  operatorRef: string;
}

const periodText = (f: PaymentMailFacts) =>
  f.yearly ? '12 mois (tarif annuel)' : `${f.months} mois`;

/** À l'administrateur : un client déclare avoir payé */
export function paymentDeclaredAdminMail(
  input: AccountMailBase &
    PaymentMailFacts & {
      clientName: string;
      clientEmail: string;
      warnings: string[];
      consoleUrl: string;
    },
): Mail {
  return accountMail({
    to: input.to,
    accountName: input.accountName,
    subject: `Paiement à vérifier : ${input.establishmentName}, ${input.declared} (${input.network})`,
    paragraphs: [
      `${input.clientName} (${input.clientEmail}) déclare avoir payé l'abonnement de ${input.establishmentName} (référence ${input.reference}).`,
      `Offre : ${input.offer}, ${periodText(input)}. Montant attendu : ${input.expected}.`,
      `Déclaré : ${input.declared} par ${input.network}, depuis le ${input.payerPhone}, référence de l'opérateur ${input.operatorRef}.`,
      ...input.warnings.map((w) => `Attention : ${w}`),
      'Vérifiez sur votre téléphone Mobile Money que l’argent est bien arrivé, puis validez ou refusez dans la console.',
    ],
    action: { label: 'Ouvrir la console', url: input.consoleUrl },
  });
}

/** Au client : sa déclaration est bien reçue */
export function paymentReceivedMail(input: AccountMailBase & PaymentMailFacts): Mail {
  return accountMail({
    ...input,
    subject: `Paiement reçu, en cours de vérification : ${input.establishmentName}`,
    paragraphs: [
      `Nous avons bien reçu votre déclaration de paiement pour ${input.establishmentName} : ${input.offer}, ${periodText(input)}, ${input.declared} par ${input.network} (référence ${input.operatorRef}).`,
      'Servelly vérifie le paiement. Dès qu’il est confirmé, vous recevez par e-mail le code d’activation et votre facture.',
    ],
    note: 'Vous pouvez suivre l’état de votre paiement dans votre portail, onglet Abonnements.',
  });
}

/** Au client : paiement refusé, avec le motif */
export function paymentRejectedMail(
  input: AccountMailBase & PaymentMailFacts & { reason: string },
): Mail {
  return accountMail({
    ...input,
    subject: `Paiement non confirmé : ${input.establishmentName}`,
    paragraphs: [
      `Nous n’avons pas pu confirmer votre paiement de ${input.declared} par ${input.network} (référence ${input.operatorRef}) pour ${input.establishmentName}.`,
      `Motif : ${input.reason}`,
      'Vous pouvez déclarer à nouveau votre paiement depuis votre portail, onglet Abonnements, avec les bonnes informations.',
    ],
    note: 'Servelly ne vous demandera jamais de payer sur un autre numéro que ceux affichés dans votre portail.',
  });
}

/** À l'administrateur : des paiements attendent depuis plus de 2 heures */
export function paymentReminderAdminMail(
  input: AccountMailBase & { lines: string[]; consoleUrl: string },
): Mail {
  return accountMail({
    to: input.to,
    accountName: input.accountName,
    subject: `Rappel : ${input.lines.length} paiement(s) attendent votre vérification`,
    paragraphs: ['Ces paiements déclarés attendent depuis plus de 2 heures :', ...input.lines],
    action: { label: 'Ouvrir la console', url: input.consoleUrl },
  });
}

// --- Paiements d'abonnement, lot 2 — portail d'échange ---

const excerpt = (body: string) => (body.length > 600 ? `${body.slice(0, 600)}…` : body);

/** À l'administrateur : un client a écrit */
export function supportClientMessageMail(
  input: AccountMailBase & {
    clientName: string;
    clientEmail: string;
    subject: string;
    body: string;
    hasImage: boolean;
    consoleUrl: string;
  },
): Mail {
  return accountMail({
    to: input.to,
    accountName: input.accountName,
    subject: `Message de ${input.clientName} : ${input.subject}`,
    paragraphs: [
      `${input.clientName} (${input.clientEmail}) vous a écrit :`,
      excerpt(input.body),
      ...(input.hasImage
        ? ['Une capture d’écran est jointe : ouvrez la console pour la voir.']
        : []),
    ],
    action: { label: 'Répondre dans la console', url: input.consoleUrl },
  });
}

/** Au client : Servelly a répondu (le texte complet reste dans le portail) */
export function supportAdminReplyMail(
  input: AccountMailBase & { subject: string; body: string; portalUrl: string },
): Mail {
  return accountMail({
    ...input,
    subject: `Servelly vous a répondu : ${input.subject}`,
    paragraphs: ['Servelly vous a répondu :', excerpt(input.body)],
    action: { label: 'Lire et répondre dans mon portail', url: input.portalUrl },
    note: 'Servelly ne vous demandera jamais votre mot de passe, votre code à 6 chiffres ni le PIN de votre caisse.',
  });
}

/**
 * Lot C — copie de la facture à l'adresse de facturation (comptable) : la
 * facture seule, jamais le code d'activation.
 */
export function invoiceCopyMail(
  input: AccountMailBase & {
    establishmentName: string;
    reference: string;
    invoiceNumber: string;
    amount: string;
    attachments: MailAttachment[];
  },
): Mail {
  const mail = accountMail({
    ...input,
    subject: `Facture Servelly ${input.invoiceNumber} : ${input.establishmentName}`,
    paragraphs: [
      `Vous trouverez ci-jointe la facture Servelly n° ${input.invoiceNumber} (${input.amount}) pour l'abonnement de ${input.establishmentName} (référence ${input.reference}).`,
      'Cette adresse a été indiquée comme adresse de facturation par le titulaire du compte.',
    ],
  });
  return { ...mail, attachments: input.attachments };
}
