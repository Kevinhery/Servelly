import { expect, test, type Page } from '@playwright/test';

/**
 * F16.5, F16.6 — captures de référence des écrans principaux (E4e).
 * Elles détectent un changement d'apparence involontaire. Après un
 * changement voulu : `pnpm test:e2e -- --update-snapshots`.
 * Les zones qui changent d'un jour à l'autre (taux du jour) sont masquées.
 */
const opts = { maxDiffPixelRatio: 0.01, animations: 'disabled' } as const;

async function loginAsManager(page: Page) {
  await page.getByTestId('user-tile-Gérant').click();
  for (const d of '1111') await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText('Gérant');
}

test.describe('E4e / E4f — captures de référence', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('connexion en clair, en sombre et sur téléphone', async ({ page }) => {
    await page.goto('/pos');
    await expect(page.getByTestId('user-tile-Gérant')).toBeVisible();
    await expect(page.getByTestId('server-status')).toHaveAttribute('data-state', 'online');
    await expect(page).toHaveScreenshot('login-light.png', opts);

    await page.getByTestId('user-tile-Gérant').click();
    await page.getByRole('switch', { name: 'Mode sombre' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page).toHaveScreenshot('login-pin-dark.png', opts);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page).toHaveScreenshot('login-pin-phone.png', { ...opts, fullPage: true });
  });

  test('accueil du gérant', async ({ page }) => {
    await page.goto('/pos');
    await loginAsManager(page);
    await expect(page.getByTestId('nav-floor')).toBeVisible();
    await expect(page.getByTestId('home-secure')).toBeVisible();
    // Masqués : la date, le taux et les chiffres du jour (ils changent avec les autres parcours)
    await expect(page).toHaveScreenshot('home.png', {
      ...opts,
      mask: [
        page.getByTestId('home-categories'),
        page.locator('main h2').first().locator('xpath=following-sibling::p'),
        page.getByTestId('rate-widget'),
        page.getByTestId('rate-chip'),
        page.getByTestId('notif-bell'),
        page.getByTestId('home-suggestions'),
        page.getByTestId('home-live'),
        page.getByTestId('home-best'),
        page.getByTestId('home-experience'),
        page.getByTestId('home-secure'),
      ],
    });
  });
});
