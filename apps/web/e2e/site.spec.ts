import { expect, test } from '@playwright/test';
import { CLOUD_PORT } from '../playwright.config';

const CLOUD_URL = `http://localhost:${CLOUD_PORT}`;

/**
 * F17.14 — site vitrine : accueil (salle reliée, coupon, tarifs) puis
 * création du compte et de la boutique, téléchargement proposé, portail ouvert.
 */
test.describe('F17.14 — site vitrine de Servelly', () => {
  test('accueil, création du compte, téléchargement et portail', async ({ page }) => {
    await page.goto(`${CLOUD_URL}/`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Toute votre salle');
    await expect(page.getByTestId('site-hero-devices')).toBeVisible();
    await expect(page.getByTestId('site-coupon')).toBeVisible();
    await expect(page.getByTestId('site-station-kitchen')).toBeVisible();
    // Sans tarifs saisis dans la console : un message, jamais de prix inventé
    await expect(
      page.getByTestId('site-pricing').or(page.getByTestId('site-pricing-empty')),
    ).toBeVisible();

    // Anglais
    await page.getByTestId('language-switch').first().click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Your whole floor');
    await page.getByTestId('language-switch').first().click();

    await page.getByTestId('site-hero-signup').click();
    await expect(page).toHaveURL(/\/creer-mon-compte$/);
    const email = `site-${Date.now()}@exemple.cd`;
    // Étape 1 : vous
    await expect(page.getByTestId('signup-stepper')).toHaveAttribute('data-step', '1');
    await page.getByTestId('signup-name').fill('Maman Jeanne');
    await page.getByTestId('signup-email').fill(email);
    // Sécurité, lot 2 — un mot de passe courant est refusé avant l'étape suivante
    await page.getByTestId('signup-password').fill('motdepasse123');
    await page.getByTestId('signup-next').click();
    await expect(page.getByRole('alert')).toContainText('trop courant');
    await expect(page.getByTestId('signup-stepper')).toHaveAttribute('data-step', '1');
    await page.getByTestId('signup-password').fill('motdepasse-site');
    await page.getByRole('button', { name: 'Afficher le mot de passe' }).click();
    await expect(page.getByTestId('signup-password')).toHaveAttribute('type', 'text');
    await page.getByTestId('signup-next').click();
    // Étape 2 : la boutique (activité en pastilles)
    await expect(page.getByTestId('signup-stepper')).toHaveAttribute('data-step', '2');
    await page.getByTestId('signup-shop').fill('Chez Jeanne');
    await page.getByTestId('signup-city').fill('Kisangani');
    await page.getByTestId('signup-phone').fill('+243 81 000 1111');
    await page.getByTestId('signup-activity').getByText('Bar', { exact: true }).click();
    await page.getByTestId('signup-next').click();
    // Étape 3 : facultatif, avec le récapitulatif
    await expect(page.getByTestId('signup-recap')).toContainText('Chez Jeanne · Bar');
    await page.getByTestId('signup-taxid').fill('A1234567B');
    await page.getByTestId('signup-submit').click();

    await expect(page.getByTestId('site-signup-done')).toContainText('Chez Jeanne');
    await expect(
      page.getByTestId('site-done-download').or(page.getByTestId('site-done-soon')),
    ).toBeVisible();

    // Même e-mail une seconde fois : retour à l'étape 1 avec un message clair
    await page.goto(`${CLOUD_URL}/creer-mon-compte`);
    await page.getByTestId('signup-name').fill('Autre');
    await page.getByTestId('signup-email').fill(email);
    await page.getByTestId('signup-password').fill('motdepasse-site');
    await page.getByTestId('signup-next').click();
    await page.getByTestId('signup-shop').fill('Bis');
    await page.getByTestId('signup-city').fill('Goma');
    await page.getByTestId('signup-phone').fill('+243 81 000 2222');
    await page.getByTestId('signup-next').click();
    await page.getByTestId('signup-submit').click();
    await expect(page.getByTestId('signup-error')).toContainText('déjà un compte');
    await expect(page.getByTestId('signup-stepper')).toHaveAttribute('data-step', '1');

    // Le compte créé sur le site est déjà connecté au portail
    await page.goto(`${CLOUD_URL}/portal`);
    await expect(page.getByText('Chez Jeanne').first()).toBeVisible();
  });
});
