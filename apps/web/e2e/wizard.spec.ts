import { expect, test } from '@playwright/test';

// E12 (F14.2, règle 1) — poste principal neuf : l'assistant crée l'établissement
test.describe('E12 — assistant de premier démarrage', () => {
  test.use({ baseURL: 'http://localhost:4321', locale: 'fr-FR' });

  test('le gérant crée son établissement, son personnel et sa salle, puis arrive à la caisse', async ({
    page,
  }) => {
    await page.goto('/pos');
    await expect(page).toHaveURL(/\/setup\/wizard$/);
    // Compte d'essai : e-mail et mot de passe, puis retour au choix
    await page.getByTestId('wizard-test-account').click();
    await expect(page.getByTestId('test-account-submit')).toBeDisabled();
    await page.getByRole('button', { name: 'Retour' }).click();
    await page.getByTestId('wizard-start').click();

    // Établissement : le nom est obligatoire
    await page.getByTestId('wizard-next').click();
    await expect(page.getByRole('alert')).toContainText("Tapez le nom de l'établissement");
    await page.getByTestId('wizard-name').fill('Chez Mama Pauline');
    await page.getByTestId('wizard-next').click();

    // Argent : taux du jour et TVA proposée à 16 %
    await expect(page.getByTestId('wizard-vat')).toHaveValue('16');
    await page.getByTestId('wizard-rate').fill('2800');
    await page.getByTestId('wizard-next').click();

    // Gérant : PIN confirmé
    await page.getByTestId('wizard-owner-name').fill('Pauline');
    await page.getByTestId('wizard-owner-pin').fill('2580');
    await page.getByTestId('wizard-owner-confirm').fill('2581');
    await page.getByTestId('wizard-next').click();
    await expect(page.getByRole('alert')).toContainText('pas les mêmes');
    await page.getByTestId('wizard-owner-confirm').fill('2580');
    await page.getByTestId('wizard-next').click();
    // Sécurité, lot 5 — PIN trop courant refusé
    await expect(page.getByRole('alert')).toContainText('trop facile');
    await page.getByTestId('wizard-owner-pin').fill('4731');
    await page.getByTestId('wizard-owner-confirm').fill('4731');
    await page.getByTestId('wizard-next').click();

    // Personnel : un serveur
    await page.getByTestId('wizard-add-staff').click();
    const row = page.getByTestId('wizard-staff-row');
    await row.getByRole('textbox').first().fill('Didier');
    await row.locator('input').nth(1).fill('1470');
    await page.getByTestId('wizard-next').click();

    // Salle : 10 tables proposées ; familles de produits proposées cochées
    await expect(page.getByTestId('wizard-starter-families')).toBeChecked();
    await page.getByTestId('wizard-next').click();

    // Créé : imprimante (facultative), puis la caisse, connecté comme gérant
    await expect(page.getByTestId('settings-printing')).toBeVisible();
    await page.getByTestId('wizard-printer-next').click();
    await expect(page).toHaveURL(/\/pos/);
    await expect(page.getByTestId('nav-settings')).toBeVisible();

    const users = await (await page.request.get('/api/auth/users')).json();
    expect(users.map((u: { name: string }) => u.name).sort()).toEqual(['Didier', 'Pauline']);
    const health = await (await page.request.get('/api/health')).json();
    expect(health.needsWizard).toBe(false);
    // Lot D — le catalogue a déjà ses familles et sous-familles
    await page.getByTestId('nav-catalog').click();
    await page.getByTestId('catalog-tab-families').click();
    await expect(page.getByText('Boissons › Bières')).toBeVisible();
    await page.getByTestId('catalog-starter-families').click();
    await expect(page.getByTestId('catalog-starter-result')).toContainText('Rien à ajouter');
    if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'], fullPage: false });
  });
});
