import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E10 — rapports et tableau de bord', () => {
  test('le gérant consulte les rapports, exporte en PDF et Excel, règle une commission', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-reports').click();
    await expect(page.getByTestId('reports-page')).toBeVisible();
    await page.getByTestId('reports-preset-year').click();
    await expect(page.getByTestId('reports-net')).toContainText('FC');
    await page.getByTestId('reports-by-byWaiter').click();
    // Tableau, ou « Rien sur cette période » si aucun autre parcours n'a encore encaissé
    await expect(
      page.getByTestId('reports-table').or(page.getByText('Rien sur cette période.')),
    ).toBeVisible();

    const pdf = page.waitForEvent('download');
    await page.getByTestId('reports-pdf').click();
    expect((await pdf).suggestedFilename()).toMatch(/^servelly-sales-.*\.pdf$/);
    const xlsx = page.waitForEvent('download');
    await page.getByTestId('reports-xlsx').click();
    expect((await xlsx).suggestedFilename()).toMatch(/\.xlsx$/);

    for (const tab of ['discounts', 'products', 'stock']) {
      await page.getByTestId(`reports-tab-${tab}`).click();
      await expect(page.getByTestId(`reports-${tab}`)).toBeVisible();
    }

    await page.getByTestId('reports-tab-commissions').click();
    await expect(page.getByTestId('reports-rates')).toBeVisible();
    await page.getByTestId('rate-Serveur').fill('2,5');
    await page.getByTestId('rate-save-Serveur').click();
    await expect(page.getByTestId('rate-save-Serveur')).toBeDisabled();

    // Tableau du jour : comparaison avec la semaine dernière, 7 et 30 jours
    await page.getByTestId('nav-dashboard').click();
    await expect(page.getByTestId('dash-compare-legend')).toBeVisible();
    await expect(page.getByTestId('dash-days-7')).toBeVisible();
    await expect(page.getByTestId('dash-days-30')).toBeVisible();
  });

  test('un serveur ne voit que ses ventes et sa commission', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await page.getByTestId('nav-reports').click();
    await expect(page.getByTestId('reports-tab-sales')).toBeVisible();
    await expect(page.getByTestId('reports-tab-commissions')).toBeVisible();
    await expect(page.getByTestId('reports-tab-discounts')).toHaveCount(0);
    await expect(page.getByTestId('reports-waiter')).toHaveCount(0);
    await page.getByTestId('reports-tab-commissions').click();
    await expect(page.getByTestId('reports-commissions')).toBeVisible();
  });
});
