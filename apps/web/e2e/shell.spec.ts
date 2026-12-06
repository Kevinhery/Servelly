import { expect, test } from '@playwright/test';

/** Hôte local ou réseau privé (aucune requête vers Internet, NF1.1). */
function isLocal(url: string): boolean {
  const u = new URL(url);
  if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
  return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
}

test.describe('E0 — coquille de l’application', () => {
  test('la caisse affiche « Restokasa POS » en français et le serveur est connecté', async ({
    page,
  }) => {
    const external: string[] = [];
    page.on('request', (req) => {
      if (!isLocal(req.url())) external.push(req.url());
    });

    await page.goto('/');
    await expect(page).toHaveURL(/\/pos$/);
    await expect(page.getByTestId('app-title')).toHaveText('Restokasa POS');
    await expect(page.getByText('Caisse et gestion pour restaurant et bar')).toBeVisible();
    await expect(page.getByTestId('server-status')).toHaveAttribute('data-state', 'online');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

    expect(external, 'aucune requête hors réseau local').toEqual([]);
  });

  test('changement de langue et de thème', async ({ page }) => {
    await page.goto('/pos');
    await page.getByRole('button', { name: 'EN' }).click();
    await expect(page.getByText('Till', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    // La préférence est retenue après rechargement
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByText('Till', { exact: true })).toBeVisible();
  });

  test('chaque profil a sa route', async ({ page }) => {
    for (const [path, label] of [
      ['/waiter', 'Serveur'],
      ['/kds/bar', 'Écran cuisine'],
      ['/kiosk', 'Borne'],
      ['/m/T12', 'Menu'],
      ['/admin', 'Gestion'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    await page.goto('/kds/bar');
    await expect(page.getByText('Poste de préparation : bar')).toBeVisible();
  });
});
