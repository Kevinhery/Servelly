/**
 * F17.12 — envoi des e-mails aux clients (coupon d'activation, facture,
 * rappel de fin d'abonnement). Deux façons :
 * - SMTP standard (`SERVELLY_SMTP_URL`, ex. smtp://identifiant:clé@smtp-relay.brevo.com:587)
 *   pour tout service d'envoi (Brevo, hébergeur du domaine…) ;
 * - mode essai : chaque e-mail est écrit en fichier `.eml` dans un dossier
 *   (s'ouvre avec Outlook ou Thunderbird), rien ne part sur Internet.
 * Les identifiants SMTP ne sont jamais écrits dans les journaux.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import nodemailer from 'nodemailer';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
}

export interface Mailer {
  /** `smtp` : envoyé pour de vrai ; `file` : écrit dans le dossier d'essai */
  readonly mode: 'smtp' | 'file';
  send(mail: Mail): Promise<void>;
}

export const DEFAULT_FROM = 'Servelly <no-reply@servelly.cd>';

/** E-mails écrits en fichiers `.eml` (essais et serveur local) */
export function fileMailer(dir: string, from = DEFAULT_FROM): Mailer {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  let n = 0;
  return {
    mode: 'file',
    async send(mail) {
      const info = await transport.sendMail({ from, ...mail });
      mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const safeTo = mail.to.replace(/[^a-z0-9@._-]/gi, '_');
      n += 1;
      writeFileSync(join(dir, `${stamp}-${n}-${safeTo}.eml`), info.message as Buffer);
    },
  };
}

export function smtpMailer(url: string, from = DEFAULT_FROM): Mailer {
  const transport = nodemailer.createTransport(url);
  return {
    mode: 'smtp',
    async send(mail) {
      await transport.sendMail({ from, ...mail });
    },
  };
}

/** Choix d'après l'environnement : SMTP si configuré, sinon fichiers dans `fallbackDir` */
export function mailerFromEnv(env: NodeJS.ProcessEnv, fallbackDir: string): Mailer {
  const from = env['SERVELLY_MAIL_FROM'] ?? DEFAULT_FROM;
  const url = env['SERVELLY_SMTP_URL'];
  return url ? smtpMailer(url, from) : fileMailer(env['SERVELLY_MAIL_DIR'] ?? fallbackDir, from);
}
