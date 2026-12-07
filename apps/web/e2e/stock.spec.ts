import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E8 — stock et fiches techniques', () => {
  test('le gérant voit le stock en casiers, note une casse avec motif et lit les fiches', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-stock').click();
    // La vodka n'est vendue par aucun autre parcours : 1 500 ml = 2 bouteilles
    const vodka = page.getByTestId('stock-total-Vodka');
    await expect(vodka).toHaveText('2 × bouteille');
    await expect(page.getByTestId('stock-value')).toContainText('FC');

    await page.getByTestId('stock-tab-movements').click();
    await page.getByTestId('stock-new-movement').click();
    await page.getByTestId('movement-type-breakage').click();
    await page.getByTestId('movement-item').selectOption({ label: 'Vodka' });
    await page.getByTestId('movement-quantity').fill('50');
    await page.getByTestId('movement-reason').fill('Verre tombé');
    await page.getByTestId('movement-save').click();
    await expect(page.getByTestId('stock-movements')).toContainText('Verre tombé');

    await page.getByTestId('stock-tab-items').click();
    await expect(vodka).toHaveText('1 × bouteille + 14 × verre');

    await page.getByTestId('stock-tab-recipes').click();
    await expect(page.getByTestId('recipe-Whisky (verre)')).toContainText('Whisky 50 ml');
  });

  test('un serveur ne voit pas le stock dans le menu', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await expect(page.getByTestId('nav-stock')).toHaveCount(0);
  });
});
