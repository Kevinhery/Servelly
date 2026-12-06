import { expect, test, type Page } from '@playwright/test';

/** Tape un PIN sur le pavé numérique tactile. */
async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
}

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  await typePin(page, pin);
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E1 — connexion par PIN et droits', () => {
  test('un serveur ne voit ni les rapports ni les paramètres', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await expect(page.getByTestId('nav-floor')).toBeVisible();
    await expect(page.getByTestId('nav-dashboard')).toHaveCount(0);
    await expect(page.getByTestId('nav-settings')).toHaveCount(0);
  });

  test('le gérant voit tout le menu, rangé par catégorie', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    for (const id of ['floor', 'dashboard', 'catalog', 'settings', 'users', 'stock']) {
      await expect(page.getByTestId(`nav-${id}`)).toBeVisible();
    }
    for (const group of ['service', 'cash', 'manage', 'admin']) {
      await expect(page.getByTestId(`nav-group-${group}`)).toBeVisible();
    }
    // Accueil sans doublon du menu
    await expect(page.getByTestId('tile-catalog')).toHaveCount(0);
  });

  test('PIN faux : message clair avec les essais restants', async ({ page }) => {
    await page.goto('/pos');
    await page.getByTestId('user-tile-Serveuse').click();
    await typePin(page, '9999');
    await expect(page.getByTestId('login-error')).toHaveText(
      'Code PIN incorrect. Encore 4 essais.',
    );
  });

  test('une action protégée déclenche la validation responsable', async ({ page }) => {
    await loginAs(page, 'Caissier', '2222');
    await page.getByTestId('verify-audit').click();

    const dialog = page.getByRole('dialog', { name: 'Validation responsable' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Vérifier le journal');
    await dialog.getByTestId('approver-tile-Gérant').click();
    for (const d of '1111') await dialog.getByRole('button', { name: d, exact: true }).click();
    await dialog.getByRole('button', { name: 'Valider' }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('home-notice')).toContainText('Journal intact');
  });

  test('connexion par badge et verrouillage manuel', async ({ page }) => {
    await page.goto('/pos');
    await expect(page.getByTestId('user-tile-Caissier')).toBeVisible();
    await page.keyboard.type('900000000002');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('current-user')).toHaveText('Caissier');

    await page.getByRole('button', { name: 'Verrouiller' }).click();
    await expect(page.getByText('Écran verrouillé.')).toBeVisible();
    await expect(page.getByText('Qui êtes-vous ?')).toBeVisible();
  });

  test('F12.1 verrouillage automatique après inactivité', async ({ page }) => {
    await page.clock.install();
    await loginAs(page, 'Serveur', '3333');
    await page.clock.fastForward(121_000);
    await expect(page.getByText('Écran verrouillé après une période sans activité.')).toBeVisible();
    await expect(page.getByTestId('current-user')).toHaveCount(0);
  });
});
