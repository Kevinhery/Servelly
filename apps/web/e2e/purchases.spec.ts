import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E9 — achats, fournisseurs et clients', () => {
  test('le gérant crée un fournisseur, commande, réceptionne et voit le stock monter', async ({
    page,
  }) => {
    const supplier = `Brasserie ${Date.now() % 100000}`;
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-purchases').click();

    // Fournisseur et article fourni (l'article « Sucre E2E » n'est utilisé par aucun autre parcours)
    await page.getByTestId('nav-stock').click();
    await page.getByTestId('stock-new-item').click();
    await page.getByTestId('stock-item-name').fill('Sucre E2E');
    await page.getByTestId('stock-item-unit').selectOption('g');
    await page.getByTestId('stock-conv-add').click();
    await page.getByTestId('stock-conv-name-0').fill('sac');
    await page.getByTestId('stock-conv-factor-0').fill('25000');
    await page.getByTestId('stock-item-save').click();
    await expect(page.getByTestId('stock-item-Sucre E2E')).toBeVisible();

    await page.getByTestId('nav-purchases').click();
    await page.getByTestId('purchases-tab-suppliers').click();
    await page.getByTestId('supplier-new').click();
    await page.getByTestId('supplier-name').fill(supplier);
    await page.getByTestId('supplier-phone').fill('0810000000');
    await page.getByTestId('supplier-save').click();
    await page.getByTestId(`supplier-${supplier}`).click();
    await page.getByTestId('supplier-section-products').click();
    await page.getByTestId('supplier-product-item').selectOption({ label: 'Sucre E2E' });
    await page.getByTestId('supplier-product-unit').selectOption('sac');
    await page.getByTestId('supplier-product-currency').selectOption('CDF');
    await page.getByTestId('supplier-product-price').fill('75000');
    await page.getByTestId('supplier-product-save').click();
    await expect(page.locator('[data-testid^="supplier-price-"]')).toContainText('le sac');
    await page.getByRole('button', { name: 'Fermer' }).click();

    // Bon de commande : prix du fournisseur repris, puis envoyé et réceptionné
    await page.getByTestId('purchases-tab-orders').click();
    await page.getByTestId('order-new').click();
    await page.getByTestId('order-supplier').selectOption({ label: supplier });
    await page.getByTestId('purchase-add-item').selectOption({ label: 'Sucre E2E ★' });
    await page.getByTestId('purchase-add-line').click();
    await page.getByTestId('purchase-line-qty-0').fill('2');
    await expect(page.getByTestId('purchase-line-price-0')).toHaveValue('75000');
    await page.getByTestId('order-save').click();
    const order = page.locator('[data-testid^="order-BC-"]', { hasText: supplier });
    await expect(order).toContainText('150 000');
    await order.click();
    await page.getByTestId('order-send').click();
    await expect(page.getByTestId('order-form').getByTestId('order-status')).toHaveText('Envoyé');
    await page.getByTestId('order-receive').click();
    await page.getByTestId('purchase-line-qty-0').fill('1');
    await page.getByTestId('receipt-save').click();
    await expect(page.getByTestId('receipt-done')).toContainText('le stock est à jour');
    await page.getByRole('button', { name: 'Fermer' }).first().click();
    await expect(order).toContainText('Reçu en partie');

    await page.getByTestId('nav-stock').click();
    await expect(page.getByTestId('stock-total-Sucre E2E')).toHaveText('1 × sac');
  });

  test('fiche client avec société et NIF ; relevé vide', async ({ page }) => {
    const name = `Client ${Date.now() % 100000}`;
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-customers').click();
    await page.getByTestId('customer-new').click();
    await page.getByTestId('customer-name').fill(name);
    await page.getByTestId('customer-company').fill('Kanku SARL');
    await page.getByTestId('customer-nif').fill('B7654321C');
    await page.getByTestId('customer-save').click();
    const row = page.getByTestId(`customer-${name}`);
    await expect(row).toContainText('Kanku SARL');
    await expect(page.getByTestId(`customer-debt-${name}`)).toHaveText('Ne doit rien');
    await row.click();
    await expect(page.getByTestId('customer-statement')).toContainText('Aucun mouvement');
    await expect(page.getByTestId('customer-settle')).toHaveCount(0);
  });

  test('un serveur ne voit ni les achats ni les clients', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await expect(page.getByTestId('nav-purchases')).toHaveCount(0);
    await expect(page.getByTestId('nav-customers')).toHaveCount(0);
  });
});
