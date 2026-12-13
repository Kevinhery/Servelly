import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E2 — catalogue et rupture en temps réel', () => {
  test('F7.7 : une rupture déclarée en caisse apparaît aussitôt sur l’écran du gérant', async ({
    browser,
  }) => {
    // Deux écrans ouverts en même temps, comme deux postes
    const manager = await (await browser.newContext()).newPage();
    const cashier = await (await browser.newContext()).newPage();
    await loginAs(manager, 'Gérant', '1111');
    await manager.getByTestId('nav-catalog').click();
    const row = manager.getByTestId('product-row-Tembo 72 cl');
    await expect(row).toHaveAttribute('data-available', 'true');

    await loginAs(cashier, 'Caissier', '2222');
    // Le caissier n'a pas la tuile « Catalogue » mais a « Ruptures »
    await expect(cashier.getByTestId('nav-catalog')).toHaveCount(0);
    await cashier.getByTestId('nav-availability').click();
    await cashier.getByTestId('availability-Tembo 72 cl').click();
    await expect(cashier.getByTestId('availability-Tembo 72 cl')).toHaveAttribute(
      'data-available',
      'false',
    );

    // Sans recharger : l'écran du gérant reçoit l'événement en moins de 2 s
    await expect(row).toHaveAttribute('data-available', 'false', { timeout: 2_000 });
    await expect(row).toContainText('Rupture');

    // Retour en vente
    await cashier.getByTestId('availability-Tembo 72 cl').click();
    await expect(row).toHaveAttribute('data-available', 'true', { timeout: 2_000 });
  });

  test('F7.1 : le gérant crée un produit en USD', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-catalog').click();
    await page.getByTestId('new-product').click();
    await page.getByTestId('product-name').fill('Gin tonic');
    await page.getByTestId('product-price').fill('6,50');
    await page.getByTestId('product-currency').selectOption('USD');
    await page.getByTestId('product-save').click();
    await expect(page.getByTestId('product-row-Gin tonic')).toContainText('6,50 $');
  });

  test('Lot A : image de la galerie proposée d’après le nom, ou choisie', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-catalog').click();
    await page.getByTestId('new-product').click();
    await page.getByTestId('product-name').fill('Brochettes maison');
    await page.getByTestId('product-price').fill('5000');
    await expect(page.getByTestId('product-gallery-suggestion')).toContainText('Brochette');
    await page.getByTestId('product-gallery-open').click();
    if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] });
    await page.getByTestId('product-gallery-viande').click();
    await expect(page.getByTestId('product-photo-preview')).toHaveAttribute('src', /a4161a/);
    await expect(page.getByTestId('product-gallery-suggestion')).toHaveCount(0);
    await page.getByTestId('product-save').click();
    const row = page.getByTestId('product-row-Brochettes maison');
    await expect(row.locator('img')).toHaveAttribute('src', /a4161a/);
  });

  test('F7.1 : famille créée depuis la fiche produit et photo ajoutée', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-catalog').click();
    await page.getByTestId('new-product').click();
    await page.getByTestId('product-name').fill('Tarte maison');
    await page.getByTestId('product-add-family').click();
    await page.getByTestId('product-new-family-name').fill('Desserts');
    await page.getByTestId('product-new-family-save').click();
    await expect(page.getByTestId('product-family').locator('option:checked')).toHaveText(
      'Desserts',
    );
    await page.getByTestId('product-price').fill('5000');
    // Image illisible : message clair, rien n'est cassé
    await page.getByTestId('product-photo').setInputFiles({
      name: 'photo.heic',
      mimeType: 'image/heic',
      buffer: Buffer.from('pas une image'),
    });
    await expect(page.getByTestId('product-form').getByRole('alert')).toContainText(
      'ne peut pas être lue',
    );
    // Une vraie image (PNG 1×1) : aperçu affiché puis enregistré
    await page.getByTestId('product-photo').setInputFiles({
      name: 'tarte.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
    await expect(page.getByTestId('product-photo-preview')).toBeVisible();
    await page.getByTestId('product-save').click();
    await expect(page.getByTestId('product-row-Tarte maison')).toContainText('Desserts');
  });

  test('F7.4 : deux happy hours qui se chevauchent sont refusés avec un message clair', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-catalog').click();
    await page.getByTestId('product-row-Primus 72 cl').click();
    await expect(page.getByTestId('price-rules')).toContainText('Happy hour');
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Prix (CDF)').fill('2000');
    await dialog.getByLabel('De', { exact: true }).fill('18:00');
    await dialog.getByLabel('À', { exact: true }).fill('20:00');
    await dialog.getByRole('button', { name: 'Ajouter le prix spécial' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Un autre prix spécial existe déjà');
  });

  test('F7.2 : variante avec son propre prix et suppléments proposés', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-catalog').click();
    await page.getByTestId('product-row-Bouteille de vin').click();
    await page.getByTestId('variant-name').fill('Verre');
    await page.getByTestId('variant-price').fill('6');
    await page.getByTestId('variant-add').click();
    await expect(page.getByTestId('variants')).toContainText('Verre → 6,00 $');
    await page.getByRole('button', { name: 'Fermer' }).click();
    await page.getByTestId('product-row-Poulet braisé').click();
    await expect(page.getByTestId('modifier-link-Accompagnement')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('F7.6 : export Excel puis réimport avec aperçu', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.goto('/pos/catalog?tab=excel');
    const download = page.waitForEvent('download');
    await page.getByTestId('excel-export').click();
    const file = await (await download).path();
    await page.getByTestId('excel-file').setInputFiles(file);
    await expect(page.getByTestId('import-result')).toContainText('Aperçu');
    await expect(page.getByTestId('import-result')).toContainText('0 produit ajouté');
    await page.getByTestId('excel-confirm').click();
    await expect(page.getByTestId('import-result')).toContainText('Import terminé');
  });

  test('F7.3 : le gérant crée une formule avec une étape et un choix à supplément', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.goto('/pos/catalog?tab=combos');
    await expect(page.getByTestId('combo-Menu midi')).toContainText('Poisson braisé (tilapia) +3');
    await page.getByTestId('combo-name').fill('Menu soir');
    await page.getByTestId('combo-price').fill('20000');
    await page.getByTestId('combo-add').click();
    const card = page.getByTestId('combo-Menu soir');
    await card.getByLabel('Nouvelle étape').fill('Grillade');
    await card.getByRole('button', { name: "+ Ajouter l'étape" }).click();
    await card.getByLabel('Article').selectOption({ label: 'Poulet braisé' });
    await card.getByLabel('Supplément').fill('2000');
    await card.getByRole('button', { name: '+', exact: true }).click();
    await expect(card).toContainText('Poulet braisé +2');
  });
});
