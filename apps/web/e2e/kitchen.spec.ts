import { expect, test, type Page } from '@playwright/test';

/**
 * E6 — critère de fin : le serveur envoie depuis son écran, l'écran cuisine
 * appairé par QR code affiche la carte en temps réel, « Prêt » prévient le
 * serveur. Chaque appareil a son propre contexte de navigateur (stockage séparé).
 */
async function loginAs(page: Page, path: string, name: string, pin: string) {
  await page.goto(path);
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E6 — écran cuisine et appareils', () => {
  test('F2.12 / F4.1 / F4.4 : QR code, carte au bar, Prêt, alerte au serveur', async ({
    page,
    browser,
  }) => {
    // Le gérant crée le QR code d'un écran de bar (Paramètres > Appareils)
    await loginAs(page, '/pos', 'Gérant', '1111');
    await page.getByTestId('nav-settings').click();
    const devices = page.getByTestId('settings-devices');
    await devices.getByTestId('device-type').selectOption('kds');
    await devices.getByTestId('device-name').fill('Écran bar');
    await devices.getByTestId('device-station').selectOption({ label: 'Bar' });
    await devices.getByTestId('device-pair').click();
    await expect(devices.getByRole('img')).toBeVisible();
    const code = (await devices.getByTestId('pairing-code').textContent())?.trim() ?? '';
    expect(code).toMatch(/^[A-Z0-9]{8}$/);

    // La tablette du bar ouvre l'adresse du QR code : elle arrive sur son écran, sans PIN
    const kdsContext = await browser.newContext();
    const kds = await kdsContext.newPage();
    await kds.goto(`/pair?code=${code}`);
    await expect(kds).toHaveURL(/\/kds\/bar$/);
    await expect(kds.getByTestId('kitchen-page')).toBeVisible();
    await expect(kds.getByTestId('kitchen-station-bar')).toHaveAttribute('aria-pressed', 'true');
    // Le code ne sert qu'une fois
    const other = await (await browser.newContext()).newPage();
    await other.goto(`/pair?code=${code}`);
    await expect(other.getByRole('alert')).toContainText("n'est plus valable");

    // Le serveur, sur son téléphone, envoie une Primus pour la table VIP 3
    const waiterContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const waiter = await waiterContext.newPage();
    await loginAs(waiter, '/waiter', 'Serveur', '3333');
    await waiter.goto('/waiter/floor');
    await waiter.getByTestId('zone-VIP').click();
    await waiter.getByTestId('table-VIP 3').click();
    await waiter.getByTestId('covers-2').click();
    await waiter.getByTestId('product-tile-Primus 72 cl').click();
    await waiter.getByTestId('ticket-send').click();
    await expect(waiter.getByTestId('ticket-send')).toBeDisabled();

    // La carte arrive au bar en temps réel, avec son minuteur
    const card = kds.getByTestId('kitchen-card').filter({ hasText: 'Table VIP 3' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Primus 72 cl');
    await expect(card).toContainText('Serveur');
    await expect(card.getByTestId('kitchen-timer')).toHaveText(/\d+ min/);

    // Sur la caisse, la cloche signale les commandes du bar (caissier qui tient le bar)
    await page.getByTestId('notif-bell').click();
    await expect(page.getByTestId('notif-panel').getByTestId('notif-kitchen').first()).toContainText(
      /Bar : \d+ commandes? en attente/,
    );
    await page.getByTestId('notif-bell').click();

    // « Prêt » : la carte disparaît, le serveur reçoit l'alerte
    await card.getByTestId('kitchen-ready').click();
    await expect(card).toHaveCount(0);
    const alert = waiter.getByTestId('ready-alert');
    await expect(alert).toContainText('Table VIP 3 : commande prête');
    await expect(alert).toContainText('Bar');

    // Le gérant voit l'écran dans la liste des appareils
    await page.reload();
    await expect(page.getByTestId('device-list')).toContainText('Écran bar');

    await kdsContext.close();
    await waiterContext.close();
  });
});
