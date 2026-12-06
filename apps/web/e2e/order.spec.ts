import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E3 — prise de commande', () => {
  test('critère E3 : table + 3 articles + envoi en moins de 15 secondes', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await page.getByTestId('tile-sale').click();
    await expect(page.getByTestId('table-2')).toHaveAttribute('data-state', 'free');

    const start = Date.now();
    await page.getByTestId('table-2').click();
    await page.getByTestId('covers-3').click();
    await expect(page.getByTestId('ticket-panel')).toContainText('Table 2');
    await page.getByTestId('product-tile-Coca-Cola 33 cl').click();
    await page.getByTestId('product-tile-Whisky (verre)').click();
    // Accompagnement obligatoire + commentaire cuisine (F2.6)
    await page.getByTestId('product-tile-Brochettes de chèvre').click();
    await expect(page.getByTestId('item-add')).toBeDisabled();
    await page.getByTestId('modifier-Riz').click();
    await page.getByTestId('item-comment').fill('bien cuit');
    await page.getByTestId('item-add').click();
    await expect(page.getByTestId('ticket-send')).toContainText('3');
    await page.getByTestId('ticket-send').click();
    await expect(page.getByTestId('ticket-send')).toBeDisabled();
    expect(Date.now() - start).toBeLessThan(15_000);

    // Totaux par devise, sans conversion avant l'encaissement
    await expect(page.getByTestId('ticket-total')).toHaveText(/10\s000\sFC\s\+\s5,00\s\$/);
    await expect(page.getByTestId('ticket-lines')).toContainText('Riz');
    await expect(page.getByTestId('ticket-lines')).toContainText('bien cuit');

    // De retour au plan : la table est occupée, avec couverts et serveur
    await page.getByRole('link', { name: 'Plan' }).click();
    const table = page.getByTestId('table-2');
    await expect(table).toHaveAttribute('data-state', 'open');
    await expect(table).toContainText('3 couverts');
    await expect(table).toContainText('Serveur');
    // Toucher une table occupée rouvre son addition
    await table.click();
    await expect(page.getByTestId('ticket-lines')).toContainText('Coca-Cola');
  });

  test('F2.4 / F2.13 : vente comptoir et onglet bar nommé', async ({ page }) => {
    await loginAs(page, 'Caissier', '2222');
    await page.getByTestId('tile-sale').click();
    await page.getByTestId('counter-sale').click();
    await expect(page.getByTestId('ticket-panel')).toContainText('Comptoir');
    // Code-barres inconnu : rien n'est ajouté ; recherche par nom
    await page.getByTestId('order-search').fill('fanta');
    await page.getByTestId('product-tile-Fanta 33 cl').click();
    await expect(page.getByTestId('ticket-total')).toHaveText(/2\s000\sFC/);

    await page.getByRole('link', { name: 'Plan' }).click();
    await page.getByTestId('new-tab').click();
    await page.getByTestId('tab-name').fill('Papa Jean');
    await page.getByTestId('tab-open').click();
    await expect(page.getByTestId('ticket-panel')).toContainText('Onglet Papa Jean');
    await page.getByTestId('product-tile-Jus maracuja').click();
    await page
      .getByTestId('product-dialog')
      .getByRole('button', { name: /Carafe/ })
      .click();
    await page.getByTestId('item-add').click();
    await expect(page.getByTestId('ticket-total')).toHaveText(/9\s000\sFC/);

    await page.getByRole('link', { name: 'Plan' }).click();
    await expect(page.getByTestId('open-ticket-Papa Jean')).toContainText('9');
  });

  test('F2.7 : envoi par étapes — boisson tout de suite, plat plus tard', async ({ page }) => {
    await loginAs(page, 'Serveuse', '4444');
    await page.getByTestId('tile-sale').click();
    await page.getByTestId('table-3').click();
    await page.getByTestId('covers-2').click();
    await page.getByTestId('product-tile-Eau 50 cl').click();
    await page.getByTestId('product-tile-Brochettes de chèvre').click();
    await page.getByTestId('modifier-Frites').click();
    await page.getByRole('button', { name: 'Plats', exact: true }).click();
    await page.getByTestId('item-add').click();

    await page.getByTestId('ticket-send-course-1').click();
    await expect(page.getByTestId('ticket-send')).toContainText('1 article');
    await expect(page.getByTestId('ticket-send-course-2')).toHaveCount(0);
    await expect(page.getByTestId('ticket-lines')).toContainText('Plats');
    await page.getByTestId('ticket-send').click();
    await expect(page.getByTestId('ticket-send')).toHaveText('Tout est envoyé');
  });
});
