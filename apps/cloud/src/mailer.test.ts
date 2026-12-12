import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fileMailer, mailerFromEnv } from './mailer';

const dir = mkdtempSync(join(tmpdir(), 'servelly-mails-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('F17.12 envoi des e-mails', () => {
  it('mode essai : l’e-mail et sa pièce jointe sont écrits dans un fichier .eml', async () => {
    const mailer = fileMailer(dir);
    await mailer.send({
      to: 'client@essai.cd',
      subject: 'Votre code d’activation Servelly',
      text: 'Bonjour, voici votre code : SVL1-ABC',
      attachments: [
        {
          filename: 'facture.pdf',
          content: Buffer.from('%PDF-1.4'),
          contentType: 'application/pdf',
        },
      ],
    });
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const eml = readFileSync(join(dir, files[0] as string), 'utf8');
    expect(eml).toContain('To: client@essai.cd');
    expect(eml).toContain('facture.pdf');
  });

  it('sans SMTP configuré, le mode essai est choisi', () => {
    expect(mailerFromEnv({}, dir).mode).toBe('file');
    expect(mailerFromEnv({ SERVELLY_SMTP_URL: 'smtp://u:p@localhost:2525' }, dir).mode).toBe(
      'smtp',
    );
  });
});
