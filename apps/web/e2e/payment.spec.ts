import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

/** E5 — encaisser demande une caisse ouverte ; un autre parcours a pu l'ouvrir en même temps */
async function ensureTill(page: Page) {
  await page.getByTestId('nav-cashClose').click();
  const form = page.getByTestId('cash-open-form');
  const session = page.getByTestId('cash-session');
  await expect(form.or(session)).toBeVisible();
  if (await form.isVisible()) {
    await page.getByTestId('cash-open').click();
    await expect(session).toBeVisible();
  }
}

async function approveAsManager(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Validation responsable' });
  await dialog.getByTestId('approver-tile-Gérant').click();
  for (const d of '1111') await dialog.getByRole('button', { name: d, exact: true }).click();
  await dialog.getByRole('button', { name: 'Valider' }).click();
}

/** Numéro du ticket affiché dans l'addition (« P1-000012 ») */
async function ticketNumber(page: Page): Promise<string> {
  const text = (await page.getByTestId('ticket-panel').textContent()) ?? '';
  return /P1-\d{6}/.exec(text)?.[0] ?? '';
}

test.describe('E4 — encaissement', () => {
  test('F3.2 : le gérant saisit le taux du jour ; l’alerte disparaît', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await expect(page.getByTestId('rate-widget')).toContainText('non mis à jour');
    await page.getByTestId('rate-set').click();
    await page.getByTestId('rate-input').fill('2850');
    await page.getByTestId('rate-save').click();
    await expect(page.getByTestId('rate-widget')).toContainText(/2\s850/);
    await expect(page.getByTestId('rate-widget')).not.toContainText('non mis à jour');
  });

  test('R4 : CDF + USD + Mobile Money sur une même addition, rendu juste', async ({ page }) => {
    await loginAs(page, 'Caissier', '2222');
    await ensureTill(page);
    await page.getByTestId('nav-floor').click();
    await page.getByTestId('table-4').click();
    await page.getByTestId('covers-2').click();
    // 5 Fufu (35 000 FC) + 1 Whisky (5 $)
    for (let i = 0; i < 5; i++) await page.getByTestId('product-tile-Fufu + sombe').click();
    await page.getByTestId('product-tile-Whisky (verre)').click();
    await expect(page.getByTestId('ticket-total')).toHaveText(/35\s000\sFC\s\+\s5,00\s\$/);

    await page.getByTestId('ticket-pay').click();
    // 35 000 + 5 $ × 2 850 = 49 250 FC
    await expect(page.getByTestId('pay-remaining')).toContainText(/49\s250\sFC/);
    // 1) Mobile Money M-Pesa 20 000 FC
    await page.getByTestId('pay-method-mobile_money').click();
    await page.getByTestId('pay-operator-mpesa').click();
    await page.getByTestId('pay-reference').fill('MP-R4-001');
    await page.getByTestId('pay-amount').fill('20000');
    await page.getByTestId('pay-submit').click();
    await expect(page.getByTestId('pay-remaining')).toContainText(/29\s250\sFC/);
    // 2) 10 $ en espèces
    await page.getByTestId('pay-method-cash').click();
    await page.getByTestId('pay-currency-USD').click();
    await page.getByTestId('pay-note-USD-1000').click();
    await page.getByTestId('pay-submit').click();
    await expect(page.getByTestId('pay-remaining')).toContainText(/750\sFC/);
    // 3) 1 000 FC en espèces → rendu 250 FC (multiple du pas de 50)
    await page.getByTestId('pay-currency-CDF').click();
    await page.getByTestId('pay-note-CDF-1000').click();
    await page.getByTestId('pay-submit').click();
    await expect(page.getByTestId('pay-settled')).toBeVisible();
    await expect(page.getByTestId('pay-change')).toContainText(/250\sFC/);
    await page.getByTestId('pay-done').click();
    await expect(page.getByTestId('table-4')).toHaveAttribute('data-state', 'free');
  });

  test('F3.6 : vente à crédit au-delà du plafond par le gérant, puis avoir sur le compte', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await ensureTill(page);
    await page.getByTestId('nav-floor').click();
    await page.getByTestId('counter-sale').click();
    await page.getByTestId('product-tile-Frites').click();
    const number = await ticketNumber(page);
    await page.getByTestId('ticket-pay').click();
    await page.getByTestId('pay-method-credit').click();
    await page.getByTestId('customer-new').click();
    await page.getByTestId('customer-name').fill('Maman Nsimba');
    await page.getByTestId('customer-limit').fill('2000');
    await page.getByTestId('customer-save').click();
    await page.getByTestId('pay-exact').click();
    await page.getByTestId('pay-submit').click();
    // Le gérant a le droit de dépasser le plafond : pas de PIN demandé
    await expect(page.getByTestId('pay-settled')).toBeVisible();
    await page.getByTestId('pay-done').click();

    // Avoir depuis la liste des tickets payés, porté au compte du client
    await page.getByTestId('paid-tickets').click();
    await page.getByTestId(`paid-${number}`).click();
    await expect(page.getByTestId('paid-view')).toBeVisible();
    await page.getByTestId('credit-note-open').click();
    await page.getByRole('button', { name: 'Plat raté' }).click();
    await page.getByTestId('credit-refund-account').click();
    await page.getByTestId('credit-submit').click();
    await expect(page.getByTestId('credit-done')).toBeVisible();
    await page.getByRole('button', { name: 'Terminé' }).click();
    await expect(page.getByTestId('credit-notes')).toContainText('Plat raté');
  });

  test('F1.2 : tableau de bord du jour mis à jour en temps réel', async ({ page, browser }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-dashboard').click();
    await expect(page.getByTestId('dashboard')).toBeVisible();
    const before = Number(await page.getByTestId('dash-tickets').textContent());

    const other = await browser.newPage();
    await loginAs(other, 'Caissier', '2222');
    await ensureTill(other);
    await other.getByTestId('nav-floor').click();
    await other.getByTestId('counter-sale').click();
    await other.getByTestId('product-tile-Coca-Cola 33 cl').click();
    await other.getByTestId('ticket-pay').click();
    // Un autre parcours peut changer le taux en même temps : le montant se recalcule, on réessaie
    await expect(async () => {
      await other.getByTestId('pay-exact').click();
      await expect(other.getByTestId('pay-amount')).not.toHaveValue('');
      await other.getByTestId('pay-submit').click();
      await expect(other.getByTestId('pay-settled')).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 15_000 });

    await expect(page.getByTestId('dash-tickets')).toHaveText(String(before + 1));
    await other.close();
  });

  test('un caissier ne peut pas faire d’avoir sans le PIN du gérant', async ({ page }) => {
    await loginAs(page, 'Caissier', '2222');
    await ensureTill(page);
    await page.getByTestId('nav-floor').click();
    await page.getByTestId('counter-sale').click();
    await page.getByTestId('product-tile-Eau 50 cl').click();
    const number = await ticketNumber(page);
    await page.getByTestId('ticket-pay').click();
    await page.getByTestId('pay-exact').click();
    await page.getByTestId('pay-submit').click();
    await page.getByTestId('pay-done').click();
    await page.getByTestId('paid-tickets').click();
    await page.getByTestId(`paid-${number}`).click();
    await page.getByTestId('credit-note-open').click();
    await page.getByRole('button', { name: 'Erreur de caisse' }).click();
    await page.getByTestId('credit-submit').click();
    await approveAsManager(page);
    await expect(page.getByTestId('credit-refund')).toContainText(/1\s500\sFC/);
  });
});
