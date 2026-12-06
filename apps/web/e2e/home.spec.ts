import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E4f — accueil vivant et recherche générale', () => {
  test('le serveur voit catégories et suggestions, pas les chiffres', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await expect(page.getByTestId('home-categories')).toBeVisible();
    await expect(page.getByTestId('home-suggestions')).toBeVisible();
    await expect(page.getByTestId('home-live')).toHaveCount(0);
    await expect(page.getByTestId('home-secure')).toHaveCount(0);
    // Catégorie puis sous-catégorie en petits boutons
    await page.getByTestId('home-family-Boissons').click();
    await page.getByTestId('home-sub-Bières').click();
    const categories = page.getByTestId('home-categories');
    await expect(categories.getByTestId('home-product-Primus 72 cl')).toBeVisible();
    await expect(categories.getByTestId('home-product-Coca-Cola 33 cl')).toHaveCount(0);
  });

  test('le gérant voit rapports, meilleures ventes, expérience et paiement sécurisé', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    for (const id of ['home-live', 'home-best', 'home-experience', 'home-secure']) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    await expect(page.getByTestId('home-live').locator('svg[role="img"]')).toBeVisible();
  });

  test('« + Ajouter » depuis une suggestion : choix Comptoir puis commande ouverte', async ({
    page,
  }) => {
    await loginAs(page, 'Caissier', '2222');
    await page.getByTestId('home-family-Boissons').click();
    await page.getByTestId('home-categories').getByTestId('home-product-Fanta 33 cl').click();
    await page.getByTestId('new-order-counter').click();
    await expect(page).toHaveURL(/\/pos\/ticket\//);
    await expect(page.getByTestId('ticket-total')).toContainText('2 000');
  });

  test('recherche générale : un produit ouvre une commande, une table s’y rend', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    const search = page.getByTestId('global-search-input');
    await expect(search).toBeVisible();
    await search.fill('table 11');
    await page.getByTestId('search-result-table-Table 11').click();
    await page.getByTestId('covers-3').click();
    await expect(page).toHaveURL(/\/pos\/ticket\//);
    // Sur l'écran de commande, la recherche de produits prend la place
    await expect(page.getByTestId('order-search')).toBeVisible();
    await expect(page.getByTestId('global-search')).toBeHidden();

    await page.getByTestId('nav-dashboard').click();
    await search.fill('eau');
    await page.getByTestId('search-result-product-Eau 50 cl').click();
    await page.getByTestId('new-order-tab').click();
    await page.getByTestId('new-order-tab-name').fill('Papa Didier');
    await page.getByTestId('new-order-tab-name').press('Enter');
    await expect(page.getByTestId('ticket-total')).toContainText('1 500');
  });

  test('cloche : le panneau liste ce qui demande une action', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('notif-bell').click();
    const panel = page.getByTestId('notif-panel');
    await expect(panel).toBeVisible();
    // Le taux peut avoir été saisi par un autre parcours : soit l'alerte, soit « rien à signaler »
    await expect(
      panel.getByTestId('notif-rate').or(panel.getByText('Rien à signaler pour le moment.')),
    ).toBeVisible();
  });
});
