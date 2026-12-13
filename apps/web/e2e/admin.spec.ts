import { generateKeyPairSync } from 'node:crypto';
import { buildUpdatePackage } from '../../../packages/cloud-link/src/update-package';
import { expect, test } from '@playwright/test';
import { totpCode, totpStep } from '../../cloud/src/totp';
import { CLOUD_PORT, E2E_ADMIN } from '../playwright.config';

const CLOUD = `http://localhost:${CLOUD_PORT}`;

test.describe('F17.12 — console Servelly du propriétaire', () => {
  test('connexion, recherche, boutique, coupon, blocage, journal', async ({ page, request }) => {
    // Lot 2 bis — on attend parfois le code suivant (30 s)
    test.setTimeout(240_000);
    const email = `client-${Date.now()}@exemple.cd`;
    const signup = await request.post(`${CLOUD}/v1/accounts`, {
      data: {
        name: 'Papa Didier',
        email,
        password: 'Caisse-Kin-2026',
        activity: 'bar',
        establishmentName: 'Didier Lounge',
      },
    });
    expect(signup.status()).toBe(201);

    // Règle 1 — un compte client n'ouvre pas la console
    await page.goto(`${CLOUD}/admin`);
    await page.getByTestId('admin-email').fill(email);
    await page.getByTestId('admin-password').fill('Caisse-Kin-2026');
    await page.getByTestId('admin-login-submit').click();
    await expect(page.getByRole('alert')).toContainText('incorrect');
    await page.getByTestId('admin-email').fill(E2E_ADMIN.email);
    await page.getByTestId('admin-password').fill(E2E_ADMIN.password);
    await page.getByTestId('admin-login-submit').click();
    // Sécurité, lot 2 bis — première connexion : code à 6 chiffres obligatoire
    await expect(page.getByTestId('admin-totp-setup')).toBeVisible();
    const secret = (await page.getByTestId('admin-totp-secret').innerText()).replace(/\s/g, '');
    await page.getByTestId('admin-totp-code').fill(totpCode(secret, totpStep(new Date())));
    await page.getByTestId('admin-totp-enable').click();
    await expect(page.getByTestId('admin-recovery-code')).toHaveCount(8);
    await expect(page.getByTestId('admin-totp-done')).toBeDisabled();
    await page.getByTestId('admin-recovery-noted').check();
    await page.getByTestId('admin-totp-done').click();
    await expect(page.getByTestId('admin-overview')).toBeVisible();
    // Déconnexion puis reconnexion : le code est demandé après le mot de passe
    await page.getByTestId('admin-logout').click();
    await page.getByTestId('admin-email').fill(E2E_ADMIN.email);
    await page.getByTestId('admin-password').fill(E2E_ADMIN.password);
    await page.getByTestId('admin-login-submit').click();
    await expect(page.getByTestId('admin-code')).toBeVisible();
    // Le code de l'activation a déjà servi : on attend le pas suivant
    const used = totpStep(new Date());
    await expect.poll(() => totpStep(new Date()), { timeout: 35_000 }).toBeGreaterThan(used);
    await page.getByTestId('admin-code').fill(totpCode(secret, totpStep(new Date())));
    await page.getByTestId('admin-login-submit').click();
    await expect(page.getByTestId('admin-overview')).toBeVisible();

    // Sécurité, lot 4 — la tentative du client sur la console apparaît dans la surveillance
    await page.getByTestId('admin-tab-security').click();
    await expect(page.getByTestId('admin-activity-recent')).toContainText(email);
    await page.getByTestId('admin-tab-overview').click();

    // F17.12 — tarifs : Bar à 20 $ HT par mois
    await page.getByTestId('admin-tab-prices').click();
    await page.getByTestId('admin-price-module-bar').check();
    await page.getByTestId('admin-price-amount').fill('20');
    await page.getByTestId('admin-price-save').click();
    await expect(page.getByTestId('admin-price-bar')).toContainText('23,20');
    // Tarif annuel propre : 200 $ HT pour 12 mois (au lieu de 240 $)
    await page.getByTestId('admin-price-module-bar').check();
    await page.getByTestId('admin-price-amount').fill('20');
    await page.getByTestId('admin-price-yearly').fill('200');
    await page.getByTestId('admin-price-save').click();
    await expect(page.getByTestId('admin-price-yearly-bar')).toContainText('232,00');
    // « Modifier » remplit le formulaire et l'annonce
    await page.getByTestId('admin-price-edit-bar').click();
    await expect(page.getByTestId('admin-price-form-title')).toContainText('Servelly Bar');
    await expect(page.getByTestId('admin-price-yearly')).toHaveValue('200');
    await expect(page.getByTestId('admin-price-amount')).toBeFocused();

    // Paiements d'abonnement, lot 1 — un client paie 1 an et le déclare dans son portail
    const payer = `payeur-${Date.now()}@exemple.cd`;
    expect(
      (
        await request.post(`${CLOUD}/v1/accounts`, {
          data: {
            name: 'Mama Rose',
            email: payer,
            password: 'Caisse-Kin-2026',
            activity: 'bar',
            establishmentName: 'Rose Bar',
          },
        })
      ).status(),
    ).toBe(201);
    const client = await page.context().newPage();
    await client.goto(`${CLOUD}/portal`);
    await client.getByTestId('portal-email').fill(payer);
    await client.getByTestId('portal-password').fill('Caisse-Kin-2026');
    await client.getByTestId('portal-login-submit').click();
    await client.getByTestId('portal-tab-subscriptions').click();
    await client.getByTestId('portal-pay-module-table').uncheck();
    await client.getByTestId('portal-pay-module-bar').check();
    await client.getByTestId('portal-pay-months-12').click();
    // 200 $ HT + TVA 32 $ = 232 $ ; 12 × 23,20 $ = 278,40 $ : 46,40 $ d'économie
    await expect(client.getByTestId('portal-pay-amount')).toContainText('232,00');
    await expect(client.getByTestId('portal-pay-saving')).toContainText('46,40');
    await client.locator('[data-testid^="portal-pay-declare-"]').click();
    await client.getByTestId('portal-pay-phone').fill('+243 81 555 1234');
    await client.getByTestId('portal-pay-ref').fill('MP-E2E-ANNUEL');
    await client.getByTestId('portal-pay-submit').click();
    await expect(client.locator('[data-testid^="portal-pay-waiting-"]')).toContainText(
      'MP-E2E-ANNUEL',
    );

    // Servelly voit le badge, vérifie et valide : coupon et facture partent au client
    await page.reload();
    await expect(page.getByTestId('admin-payments-badge')).toHaveText('1');
    await page.getByTestId('admin-tab-payments').click();
    const declared = page.locator('[data-testid^="admin-payment-"]', { hasText: 'Rose Bar' });
    await expect(declared).toContainText('MP-E2E-ANNUEL');
    await expect(declared).toContainText('232,00');
    await declared.locator('[data-testid^="admin-payment-approve-"]').click();
    await page.getByTestId('admin-payment-approve-confirm').click();
    await expect(page.getByTestId('admin-issued-invoice')).toContainText('232,00');
    await expect(page.getByTestId('admin-issued-email')).toContainText(payer);
    await page.getByRole('button', { name: 'Terminé' }).click();
    await expect(page.getByTestId('admin-payments')).not.toContainText('Rose Bar');
    await client.reload();
    await client.getByTestId('portal-tab-subscriptions').click();
    await expect(client.locator('[data-testid^="portal-pay-waiting-"]')).toHaveCount(0);

    // La facture se télécharge depuis l'espace client (PDF)
    await client.getByTestId('portal-tab-invoices').click();
    const pdf = client.waitForEvent('download');
    await client.locator('[data-testid^="portal-invoice-pdf-"]').first().click();
    const file = await pdf;
    expect(file.suggestedFilename()).toMatch(/^SV-\d{4}-\d{4}\.pdf$/);
    expect((await file.failure()) ?? null).toBeNull();

    // Lot 2 — portail d'échange : le client écrit avec une capture, Servelly répond
    await client.getByTestId('portal-tab-messages').click();
    // Façon WhatsApp : l'onglet ouvre directement la conversation avec Servelly
    await expect(client.getByTestId('portal-messages')).toContainText('Servelly');
    await expect(client.getByTestId('avatar-servelly')).toBeVisible();
    await client.getByTestId('support-body').fill('Merci pour le code, voici la capture.');
    await client.getByTestId('support-file').setInputFiles({
      name: 'caisse.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
    await expect(client.getByTestId('support-file-name')).toContainText('caisse.png');
    await client.getByTestId('support-send').click();
    await expect(client.getByTestId('portal-thread')).toContainText('Merci pour le code');
    await expect(client.getByTestId('support-messages').locator('img')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('admin-messages-badge')).toHaveText('1');
    await page.getByTestId('admin-tab-messages').click();
    // Une ligne par client, à son nom, avec le début du dernier message
    const row = page.locator('[data-testid^="admin-thread-"]', { hasText: 'Merci pour le code' });
    await expect(row).toHaveCount(1);
    await row.click();
    await expect(page.getByTestId('support-messages').locator('img')).toBeVisible();
    await page.getByTestId('support-body').fill('Avec plaisir, bonne vente !');
    await page.getByTestId('support-send').click();
    await expect(page.getByTestId('admin-thread')).toContainText('Avec plaisir');
    await expect(page.getByTestId('admin-messages-badge')).toHaveCount(0);
    await client.reload();
    await expect(client.getByTestId('portal-messages-badge')).toHaveText('1');
    await client.getByTestId('portal-tab-messages').click();
    await expect(client.getByTestId('portal-thread')).toContainText('Avec plaisir');
    if (process.env['SHOT']) {
      await client
        .getByTestId('portal-messages')
        .screenshot({ path: `${process.env['SHOT']}-client.png` });
      await page
        .getByTestId('admin-messages')
        .screenshot({ path: `${process.env['SHOT']}-admin.png` });
    }
    await expect(client.getByTestId('portal-messages')).toContainText('Servelly');
    await client.close();
    await page.getByTestId('admin-tab-overview').click();

    // F17.12 — la boutique créée par le client attend son coupon
    const pending = page.getByTestId('admin-pending');
    await expect(pending).toContainText('Didier Lounge');
    await pending.locator('li', { hasText: 'Didier Lounge' }).getByRole('button').click();
    await expect(page.getByTestId('admin-account-detail')).toContainText('Papa Didier');

    // Règle 2 — recherche du client
    await page.getByTestId('admin-tab-accounts').click();
    await page.getByTestId('admin-search').fill('Didier');
    await page.getByTestId('admin-search-submit').click();
    await expect(page.getByTestId(`admin-account-${email}`)).toContainText('Pas encore payé');
    await page.getByTestId(`admin-account-${email}`).click();
    await expect(page.getByTestId('admin-account-detail')).toContainText('Papa Didier');

    // Règle 3 — une boutique de plus
    await page.getByTestId('admin-add-establishment').click();
    await page.getByTestId('admin-establishment-name').fill('Didier Grill');
    await page.getByTestId('admin-establishment-save').click();
    await expect(page.getByText('Didier Grill')).toBeVisible();

    // Règle 4 — coupon Bar, 3 mois
    const lounge = page.locator('[data-testid^="admin-est-"]', { hasText: 'Didier Lounge' });
    await lounge.locator('[data-testid^="admin-issue-"]').click();
    await page.getByTestId('admin-module-bar').check();
    await page.getByTestId('admin-months').fill('3');
    await page.getByTestId('admin-payment-ref').fill('MP-E2E-1');
    // 3 × 20 $ = 60 $ HT ; TVA 9,60 $ ; TTC 69,60 $
    await expect(page.getByTestId('admin-quote-ttc')).toContainText('69,60');
    await page.getByTestId('admin-issue-submit').click();
    await expect(page.getByTestId('admin-coupon-issued')).toBeVisible();
    await expect(page.getByTestId('admin-issued-invoice')).toContainText(/SV-\d{4}-\d{4}/);
    await expect(page.getByTestId('admin-issued-email')).toContainText(email);
    await expect(
      page.getByTestId('admin-coupon-issued').getByTestId('admin-coupon-code'),
    ).toContainText('SVL1-');
    await page.getByRole('button', { name: 'Terminé' }).click();
    await expect(lounge).toContainText('Pas encore utilisé');
    await expect(page.getByTestId('admin-invoices')).toContainText('69,60');

    // Règle 5 — blocage avec motif ; le client ne peut plus se connecter au portail
    await page.getByTestId('admin-block').click();
    await page.getByTestId('admin-reason').fill('Impayé de novembre');
    await page.getByTestId('admin-reason-submit').click();
    await expect(page.getByTestId('admin-blocked')).toContainText('Impayé de novembre');
    const login = await request.post(`${CLOUD}/v1/sessions`, {
      data: { email, password: 'Caisse-Kin-2026' },
    });
    expect(login.status()).toBe(403);

    // Mises à jour par Internet : un fichier qui n'est pas signé par Servelly est refusé
    await page.getByTestId('admin-tab-updates').click();
    await expect(page.getByTestId('admin-updates')).toContainText('Aucune version déposée');
    await page.getByTestId('admin-update-file').setInputFiles({
      name: 'servelly-9.9.9.svupd',
      mimeType: 'application/octet-stream',
      buffer: buildUpdatePackage(
        '9.9.9',
        [{ path: 'main.cjs', data: Buffer.from('// essai') }],
        generateKeyPairSync('ed25519').privateKey,
      ),
    });
    await page.getByTestId('admin-update-submit').click();
    await expect(page.getByTestId('admin-updates')).toContainText('pas signé avec la clé Servelly');
    await expect(page.getByTestId('admin-update-9.9.9')).toHaveCount(0);
    if (process.env['SHOT'])
      await page
        .getByTestId('admin-updates')
        .screenshot({ path: `${process.env['SHOT']}-updates.png` });

    // Règle 7 — journal chaîné
    await page.getByTestId('admin-tab-audit').click();
    const audit = page.getByTestId('admin-audit');
    await expect(audit).toContainText('Journal intact');
    await expect(audit).toContainText('Compte bloqué');
    await expect(audit).toContainText('Coupon émis');
    await expect(audit).toContainText('Boutique ajoutée');

    // Lot F — graphiques de la vue d'ensemble : le mois en cours a des encaissements
    await page.getByTestId('admin-tab-overview').click();
    await expect(page.getByTestId('admin-chart-revenue')).toBeVisible();
    await expect(page.getByTestId('admin-chart-revenue-value')).toContainText('$');
    await expect(page.getByTestId('admin-chart-revenue-value')).not.toHaveText(/^0,00/);
    if (process.env['SHOT']) {
      await page
        .getByTestId('admin-trends')
        .screenshot({ path: `${process.env['SHOT']}-trends.png` });
    }

    await page.getByTestId('admin-logout').click();
    await expect(page.getByTestId('admin-login')).toBeVisible();
  });

  test('mot de passe oublié : lien demandé ; lien périmé refusé', async ({ page }) => {
    await page.goto(`${CLOUD}/admin`);
    await page.getByTestId('admin-forgot-link').click();
    await page.getByTestId('admin-forgot-email').fill('personne@servelly.test');
    await page.getByTestId('admin-forgot-submit').click();
    await expect(page.getByTestId('admin-forgot-sent')).toContainText('30 minutes');
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-forgot.png` });
    await page.getByTestId('admin-forgot-back').click();
    await expect(page.getByTestId('admin-login')).toBeVisible();
    await page.goto(`${CLOUD}/admin#reset=${'x'.repeat(43)}`);
    await page.getByTestId('admin-reset-password').fill('un-nouveau-mot-de-passe-solide');
    await page.getByTestId('admin-reset-code').fill('123456');
    await page.getByTestId('admin-reset-submit').click();
    await expect(page.getByTestId('admin-reset-page')).toContainText('plus valable');
  });
});
