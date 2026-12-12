import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E15 — compte Servelly', () => {
  test('poste non activé : bandeau « Non activé », formulaire d’activation, message clair sans Internet', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    const banner = page.getByTestId('licence-banner');
    await expect(banner).toHaveAttribute('data-kind', 'demo');
    await banner.getByRole('link', { name: 'Activer' }).click();
    const card = page.getByTestId('settings-licence');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('licence-table')).toHaveAttribute('data-status', 'demo');

    // F17.14 — le compte se crée sur le site : la caisse ne fait que s'y connecter
    await expect(card.getByTestId('activation-site-hint')).toContainText('site Servelly');
    // Le serveur Servelly n'est pas joignable ici (adresse provisoire) : message simple
    await card.getByLabel('E-mail').fill('mama@exemple.cd');
    await card.getByLabel('Mot de passe').fill('Caisse-Kin-2026');
    await card.getByRole('button', { name: 'Se connecter et activer' }).click();
    await expect(card.getByRole('alert')).toContainText('Internet', { timeout: 20_000 });
  });

  test('un serveur ne voit ni le bandeau d’activation ni le compte Servelly', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await expect(page.getByTestId('licence-banner')).toBeVisible();
    await expect(page.getByTestId('licence-banner').getByRole('link')).toHaveCount(0);
  });
});

test.describe('E16 — envoi des clôtures', () => {
  test('poste non activé : rien à envoyer, aucun bandeau d’envoi, ouverture libre', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-cashClose').click();
    const card = page.getByTestId('upload-card');
    await expect(card).toContainText('Poste non activé');
    await expect(page.getByTestId('upload-banner')).toHaveCount(0);
    await expect(page.getByTestId('upload-reminder')).toHaveCount(0);
  });
});
