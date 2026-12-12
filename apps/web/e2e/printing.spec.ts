import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E5 — impression', () => {
  test('le gérant règle l’imprimante du poste, imprime une page d’essai puis la note', async ({
    page,
  }) => {
    // Imprimante « fichier » : le flux ESC/POS est écrit sur le disque
    const out = join(tmpdir(), `servelly-e2e-print-${Date.now()}.bin`);
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings-page')).toBeVisible();
    await page.getByTestId('settings-printer').fill(`file:${out}`);
    await page.getByTestId('settings-footer').fill('Merci et à bientôt !');
    await page.getByTestId('settings-save').click();
    await expect(page.getByText('Enregistré.')).toBeVisible();
    await page.getByTestId('settings-printer-test').click();
    await expect.poll(() => existsSync(out) && readFileSync(out, 'latin1')).toContain('Essai');

    // Note avant paiement depuis une vente au comptoir
    await page.getByTestId('nav-floor').click();
    await page.getByTestId('counter-sale').click();
    await page.getByTestId('product-tile-Coca-Cola 33 cl').click();
    await page.getByTestId('print-bill').click();
    await expect(page.getByTestId('print-status')).toHaveText("Envoyé à l'imprimante.");
    await expect.poll(() => readFileSync(out, 'latin1')).toContain('NOTE');
    expect(readFileSync(out, 'latin1')).toContain('Coca-Cola 33 cl');

    // Remet le poste sans imprimante pour les autres parcours
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('settings-printer').fill('');
    await page.getByTestId('settings-save').click();
    await expect(page.getByText('Enregistré.')).toBeVisible();
  });
});

test.describe('Lot B — Mon établissement', () => {
  test('le gérant ajoute son logo et ses coordonnées ; le ticket les imprime', async ({ page }) => {
    const out = join(tmpdir(), `servelly-e2e-logo-${Date.now()}.bin`);
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-settings').click();
    const form = page.getByTestId('settings-establishment');
    await expect(form).toBeVisible();
    const originalName = await page.getByTestId('est-name').inputValue();
    // Un petit logo PNG dessiné dans la page : rond foncé sur fond blanc
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 120;
      c.height = 80;
      const ctx = c.getContext('2d') as CanvasRenderingContext2D;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 120, 80);
      ctx.fillStyle = '#0f3d4c';
      ctx.beginPath();
      ctx.arc(60, 40, 30, 0, Math.PI * 2);
      ctx.fill();
      return c.toDataURL('image/png').split(',')[1] as string;
    });
    await page.getByTestId('est-logo-file').setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
    await expect(form.getByRole('img', { name: 'Logo' })).toBeVisible();
    await expect(form.getByText('Sur le ticket', { exact: true })).toBeVisible();
    await page.getByTestId('est-idNat').fill('01-83-N12345');
    await page.getByTestId('est-email').fill('pas-un-mail');
    await expect(page.getByTestId('est-save')).toBeDisabled();
    await page.getByTestId('est-email').fill('contact@exemple.cd');
    await expect(page.getByTestId('est-preview')).toContainText('Id. Nat. 01-83-N12345');
    await page.getByTestId('est-save').click();
    await expect(form.getByRole('status')).toContainText('Enregistré');

    // Le ticket porte le logo (commande GS v 0) et l'Id. Nat.
    await page.getByTestId('settings-printer').fill(`file:${out}`);
    await page.getByTestId('settings-save').click();
    await page.getByTestId('nav-floor').click();
    await page.getByTestId('counter-sale').click();
    await page.getByTestId('product-tile-Coca-Cola 33 cl').click();
    await page.getByTestId('print-bill').click();
    await expect.poll(() => existsSync(out) && readFileSync(out, 'latin1')).toContain('NOTE');
    const bytes = readFileSync(out);
    expect(bytes.includes(Buffer.from([0x1d, 0x76, 0x30, 0]))).toBe(true);
    expect(bytes.toString('latin1')).toContain('Id. Nat. 01-83-N12345');

    // Remet l'établissement et le poste comme avant pour les autres parcours
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('est-logo-remove').click();
    await page.getByTestId('est-idNat').fill('');
    await page.getByTestId('est-email').fill('');
    await page.getByTestId('est-name').fill(originalName);
    await page.getByTestId('est-save').click();
    await expect(form.getByRole('status')).toContainText('Enregistré');
    await page.getByTestId('settings-printer').fill('');
    await page.getByTestId('settings-save').click();
  });
});
