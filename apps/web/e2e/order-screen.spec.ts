import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E4d — écran de prise de commande', () => {
  test('NF3.2 en mode sombre : table + 3 articles + envoi en moins de 15 secondes', async ({
    page,
  }) => {
    await loginAs(page, 'Serveur', '3333');
    await page.getByRole('switch', { name: 'Mode sombre' }).click();
    await page.getByTestId('nav-floor').click();
    const start = Date.now();
    await page.getByTestId('table-1').click();
    await page.getByTestId('covers-2').click();
    await page.getByTestId('product-tile-Coca-Cola 33 cl').click();
    await page.getByTestId('product-tile-Fanta 33 cl').click();
    await page.getByTestId('product-tile-Primus 72 cl').click();
    await expect(page.getByTestId('ticket-send')).toContainText('3');
    await page.getByTestId('ticket-send').click();
    await expect(page.getByTestId('ticket-send')).toBeDisabled();
    expect(Date.now() - start).toBeLessThan(15_000);
  });

  test('F16.6 : catégories avec icône, quantité sur la carte, note et reste à payer', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-floor').click();
    await page.getByTestId('counter-sale').click();
    await expect(page.getByTestId('ticket-type')).toHaveText('Comptoir');

    // Une catégorie choisie montre ses sous-catégories ; « Tout » les masque
    await page.getByTestId('family-Boissons').click();
    await expect(page.getByTestId('family-Bières')).toBeVisible();
    await expect(page.getByTestId('product-tile-Frites')).toHaveCount(0);
    await page.getByTestId('family-Tout').click();
    await expect(page.getByTestId('family-Bières')).toHaveCount(0);

    const coca = page.getByTestId('product-tile-Coca-Cola 33 cl');
    await coca.click();
    await coca.click();
    await expect(coca).toContainText('2');
    await expect(page.getByTestId('ticket-total')).toHaveText(/4\s000\sFC/);

    await page.getByTestId('ticket-note').fill('Client pressé');
    await page.getByTestId('ticket-note').press('Enter');
    await page.reload();
    await expect(page.getByTestId('ticket-note')).toHaveValue('Client pressé');
  });
});
