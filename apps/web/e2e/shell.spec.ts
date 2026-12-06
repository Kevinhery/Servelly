import { expect, test } from '@playwright/test';

/** Hôte local ou réseau privé (aucune requête vers Internet, NF1.1). */
export function isLocal(url: string): boolean {
  const u = new URL(url);
  if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
  return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
}

test.describe('E0 — coquille de l’application', () => {
  test('la caisse affiche « Servelly » en français et le serveur est connecté', async ({
    page,
  }) => {
    const external: string[] = [];
    page.on('request', (req) => {
      if (!isLocal(req.url())) external.push(req.url());
    });

    await page.goto('/');
    await expect(page).toHaveURL(/\/pos$/);
    await expect(page.getByTestId('app-title')).toHaveText('Servelly');
    await expect(page.getByTestId('server-status')).toHaveAttribute('data-state', 'online');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

    expect(external, 'aucune requête hors réseau local').toEqual([]);
  });

  test('changement de langue et de thème', async ({ page }) => {
    await page.goto('/pos');
    await page.getByRole('switch', { name: 'Anglais' }).click();
    await expect(page.getByText('Who are you?')).toBeVisible();
    await page.getByRole('switch', { name: 'Dark mode' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    // La préférence est retenue après rechargement
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByText('Who are you?')).toBeVisible();
  });

  test('chaque profil a sa route', async ({ page }) => {
    // Le nom du profil n'est plus affiché à l'écran : il reste dans le titre de l'onglet
    for (const [path, label] of [
      ['/waiter', 'Serveur'],
      ['/kds/bar', 'Écran cuisine'],
      ['/kiosk', 'Borne'],
      ['/m/T12', 'Menu'],
      ['/admin', 'Gestion'],
    ] as const) {
      await page.goto(path);
      await expect(page).toHaveTitle(`${label} · Servelly`);
    }
    // E6 — écran cuisine : sans appareil appairé, le personnel se connecte d'abord
    await page.goto('/kds/bar');
    await expect(page.getByTestId('user-tile-Gérant')).toBeVisible();
  });
});
