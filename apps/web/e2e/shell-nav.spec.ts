import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E4c — menu latéral, modules et interrupteurs', () => {
  test('F1.1 : un serveur ne voit aucun lien interdit dans le menu', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    const sidebar = page.getByTestId('sidebar');
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByTestId('nav-floor')).toBeVisible();
    for (const id of ['dashboard', 'catalog', 'settings', 'users', 'cashClose']) {
      await expect(sidebar.getByTestId(`nav-${id}`)).toHaveCount(0);
    }
    await sidebar.getByTestId('nav-floor').click();
    await expect(page).toHaveURL(/\/pos\/floor$/);
  });

  test('F17.4 : le gérant navigue par le menu et bascule en module Bar', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    const sidebar = page.getByTestId('sidebar');
    await sidebar.getByTestId('nav-dashboard').click();
    await expect(page).toHaveURL(/\/pos\/dashboard$/);

    await sidebar.getByTestId('module-bar').click();
    await expect(page).toHaveURL(/\/pos\/bar$/);
    await expect(page.getByTestId('bar-page')).toBeVisible();
    await expect(sidebar.getByTestId('nav-floor')).toHaveCount(0);
    // E18 — module Hôtel : écran de départ = planning
    await sidebar.getByTestId('module-stay').click();
    await expect(page).toHaveURL(/\/pos\/planning$/);
    await expect(page.getByTestId('planning-page')).toBeVisible();
    await sidebar.getByTestId('module-bar').click();
    await expect(page).toHaveURL(/\/pos\/bar$/);

    await sidebar.getByTestId('module-table').click();
    await expect(page).toHaveURL(/\/pos\/floor$/);
  });

  test('F16.4 : thème, langue et module changent sans perdre la commande en cours', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-floor').click();
    await page.getByTestId('counter-sale').click();
    await page.getByTestId('product-tile-Coca-Cola 33 cl').click();
    await expect(page.getByTestId('ticket-total')).toHaveText(/2\s000\sFC/);
    const url = page.url();

    await page.getByRole('switch', { name: 'Mode sombre' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('switch', { name: 'Anglais' }).click();
    await expect(page.getByRole('switch', { name: 'Dark mode' })).toBeVisible();
    await page.getByTestId('module-bar').click();

    expect(page.url()).toBe(url);
    await expect(page.getByTestId('ticket-total')).toHaveText(/2[\s,]000\sFC/);
    await expect(page.getByTestId('ticket-lines')).toContainText('Coca-Cola 33 cl');
  });

  test('téléphone : barre de navigation en bas à la place du menu latéral', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, 'Serveur', '3333');
    await expect(page.getByTestId('sidebar')).toBeHidden();
    await expect(page.getByTestId('bottom-nav')).toBeVisible();
  });
});
