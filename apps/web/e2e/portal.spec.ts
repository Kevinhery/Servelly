import { expect, test } from '@playwright/test';
import { totpCode, totpStep } from '../../cloud/src/totp';
import { CLOUD_PORT } from '../playwright.config';

const CLOUD = `http://localhost:${CLOUD_PORT}`;

test.describe('E17 — portail en ligne du titulaire', () => {
  test('connexion, établissements, ajout, tableau de bord, renouvellement, déconnexion', async ({
    page,
    request,
  }) => {
    // Lot 2 bis — on attend parfois le code suivant (30 s)
    test.setTimeout(120_000);
    const email = `titulaire-${Date.now()}@exemple.cd`;
    const signup = await request.post(`${CLOUD}/v1/accounts`, {
      data: {
        name: 'Maman Pauline',
        email,
        password: 'Caisse-Kin-2026',
        activity: 'restaurant',
        establishmentName: 'Chez Pauline',
      },
    });
    expect(signup.status()).toBe(201);

    await page.goto(`${CLOUD}/portal`);
    // Mauvais mot de passe : message simple
    await page.getByTestId('portal-email').fill(email);
    await page.getByTestId('portal-password').fill('faux-mot-de-passe');
    await page.getByTestId('portal-login-submit').click();
    await expect(page.getByRole('alert')).toContainText('incorrect');
    // Sécurité, lot 2 — mot de passe oublié : même message, que le compte existe ou non
    await page.getByTestId('portal-forgot-link').click();
    await expect(page.getByTestId('portal-forgot-email')).toHaveValue(email);
    await page.getByTestId('portal-forgot-submit').click();
    await expect(page.getByTestId('portal-forgot-sent')).toContainText('30 minutes');
    await page.getByTestId('portal-forgot-back').click();
    await page.getByTestId('portal-email').fill(email);
    await page.getByTestId('portal-password').fill('Caisse-Kin-2026');
    await page.getByTestId('portal-login-submit').click();

    await expect(page.getByTestId('portal-account')).toContainText('Maman Pauline');
    // F17.14 — aucune caisse reliée : on commence par « Télécharger », la démo d'abord
    const downloads = page.getByTestId('portal-downloads');
    await expect(downloads.locator('ol > li').first()).toHaveAttribute(
      'data-testid',
      'portal-download-demo',
    );
    await expect(page.getByTestId('portal-download-activate')).toContainText(email);
    await expect(page.getByTestId('portal-download-android')).toBeVisible();
    await page.getByTestId('portal-tab-establishments').click();
    await expect(page.getByText('Chez Pauline')).toBeVisible();
    await expect(page.getByText('Aucun envoi reçu')).toBeVisible();
    // F17.12 — sans coupon, l'établissement attend son activation par Servelly
    await expect(page.locator('[data-testid^="portal-pending-"]').first()).toContainText(
      "En attente d'activation",
    );

    // Lot C — coordonnées de facturation de l'établissement
    await page.locator('[data-testid^="portal-billing-edit-"]').first().click();
    await page.getByTestId('portal-billing-legalName').fill('Chez Pauline SARL');
    await page.getByTestId('portal-billing-address').fill('Av. Kasa-Vubu 3');
    await page.getByTestId('portal-billing-taxId').fill('A1112223B');
    await page.getByTestId('portal-billing-billingEmail').fill('compta@pauline.test');
    await page.locator('[data-testid^="portal-billing-save-"]').first().click();
    await expect(page.getByText('Copie des factures à compta@pauline.test')).toBeVisible();
    await expect(page.getByText('NIF A1112223B')).toBeVisible();

    // Règle 2 — un établissement de plus
    await page.getByTestId('portal-add-establishment').click();
    await page.getByTestId('portal-establishment-name').fill('Pauline Lounge');
    await page.getByTestId('portal-establishment-save').click();
    await expect(page.getByText('Pauline Lounge')).toBeVisible();

    // Règle 5 — tableau de bord vide, comparaison des deux établissements
    await page.getByTestId('portal-tab-dashboard').click();
    await expect(page.getByTestId('portal-dashboard-note')).toContainText('Aucun Z reçu');
    await expect(page.getByTestId('portal-comparison')).toContainText('Pauline Lounge');

    // Règle 6 — renouvellement : numéros Mobile Money et référence
    await page.getByTestId('portal-tab-subscriptions').click();
    const card = page.locator('[data-testid^="portal-sub-"]').first();
    // En attente : l'aide au paiement est déjà ouverte
    const help = card.locator('[data-testid^="portal-renew-help-"]');
    await expect(help).toContainText('M-Pesa');
    await expect(help).toContainText(/SRV-[0-9A-F]{4}-[0-9A-F]{4}/);
    await expect(help).toContainText("Numéros d'exemple");
    await expect(help.getByTestId('portal-payment-warning')).toBeVisible();

    // Sécurité, lot 1 — phrase anti-arnaque et signalement d'un message suspect
    await page.getByTestId('portal-tab-security').click();
    await expect(page.getByTestId('portal-phrase-none')).toBeVisible();
    await page.getByTestId('portal-phrase-input').fill('mangue bleue 42');
    await page.getByTestId('portal-phrase-save').click();
    await expect(page.getByTestId('portal-phrase-current')).toContainText('« mangue bleue 42 »');
    await page.getByTestId('portal-report-channel').selectOption('whatsapp');
    await page
      .getByTestId('portal-report-message')
      .fill('Payez 30 $ au +243 99 000 0000 sinon coupure');
    await page.getByTestId('portal-report-send').click();
    await expect(page.getByTestId('portal-report-sent')).toBeVisible();
    // Sécurité, lot 2 — cet appareil listé ; adresse pas encore confirmée
    await expect(page.getByTestId('portal-devices')).toContainText('Cet appareil');
    await expect(page.getByTestId('portal-login-events')).toContainText('Échouée');
    await expect(page.getByTestId('portal-verify-banner')).toBeVisible();
    await page.getByTestId('portal-verify-resend').click();
    await expect(page.getByTestId('portal-verify-resent')).toBeVisible();

    // Sécurité, lot 2 bis — code à 6 chiffres au choix
    await page.getByTestId('portal-totp-start').click();
    const secret = (await page.getByTestId('portal-totp-secret').innerText()).replace(/\s/g, '');
    await page.getByTestId('portal-totp-code').fill(totpCode(secret, totpStep(new Date())));
    await page.getByTestId('portal-totp-enable').click();
    await expect(page.getByTestId('portal-recovery-code')).toHaveCount(8);
    await page.getByTestId('portal-recovery-noted').check();
    await page.getByTestId('portal-totp-done').click();
    await expect(page.getByTestId('portal-totp-on')).toBeVisible();

    // Règle 7 — déconnexion
    await page.getByTestId('portal-logout').click();
    await expect(page.getByTestId('portal-login')).toBeVisible();

    // Reconnexion : le code est demandé après le mot de passe
    await page.getByTestId('portal-email').fill(email);
    await page.getByTestId('portal-password').fill('Caisse-Kin-2026');
    await page.getByTestId('portal-login-submit').click();
    await expect(page.getByTestId('portal-code')).toBeVisible();
    const used = totpStep(new Date());
    await expect.poll(() => totpStep(new Date()), { timeout: 35_000 }).toBeGreaterThan(used);
    await page.getByTestId('portal-code').fill(totpCode(secret, totpStep(new Date())));
    await page.getByTestId('portal-login-submit').click();
    await expect(page.getByTestId('portal-account')).toContainText('Maman Pauline');
  });
});
