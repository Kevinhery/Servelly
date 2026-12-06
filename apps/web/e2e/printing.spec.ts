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
