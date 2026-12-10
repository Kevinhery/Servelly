import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

/** Jeton du gérant par l'API (appairage de la borne) */
async function managerToken(request: APIRequestContext) {
  const users = (await (await request.get('/api/auth/users')).json()) as {
    id: string;
    name: string;
  }[];
  const res = await request.post('/api/auth/login', {
    data: { userId: users.find((u) => u.name === 'Gérant')?.id, pin: '1111' },
  });
  return ((await res.json()) as { token: string }).token;
}

test.describe('E11 — menu QR, borne et commandes en attente', () => {
  test('le client commande par le QR de sa table ; le serveur accepte et retrouve l’addition', async ({
    page,
    browser,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-floor').click();
    await page.getByTestId('floor-qr').click();
    const url = (await page.getByTestId('qr-url-12').textContent()) ?? '';
    expect(url).toMatch(/\/m\/[A-Za-z0-9_-]+$/);
    const path = new URL(url).pathname;
    await page.getByRole('button', { name: 'Fermer' }).click();

    // Le téléphone du client : page légère, sans connexion
    const phone = await browser.newContext({
      viewport: { width: 375, height: 740 },
      locale: 'fr-FR',
    });
    const p = await phone.newPage();
    await p.goto(path);
    await expect(p.locator('#tbl')).toHaveText('Table 12');
    const row = p.locator('.p', { hasText: 'Primus 72 cl' }).first();
    await row.getByRole('button', { name: 'Ajouter' }).click();
    await row.getByRole('button', { name: 'Ajouter' }).click();
    await p.locator('#note').fill('Bien fraîches');
    await p.locator('#send').click();
    await expect(p.locator('.msg')).toContainText('envoyée');

    // Le serveur voit la commande, corrige à 1 et accepte
    await page.getByTestId('customer-orders-button').click();
    const card = page.locator('[data-testid^="customer-order-"]', { hasText: 'Table 12' });
    await expect(card).toContainText('Bien fraîches');
    await card.getByRole('button', { name: '-' }).click();
    await card.getByTestId('customer-order-accept').click();
    await expect(page).toHaveURL(/\/ticket\//);
    await expect(page.getByText('Primus 72 cl').first()).toBeVisible();
    await expect(p.locator('.msg')).toContainText('confirmée', { timeout: 15_000 });
    await phone.close();
  });

  test('la borne appairée prend la commande au prénom ; la caisse la confirme', async ({
    page,
    browser,
    request,
  }) => {
    const token = await managerToken(request);
    const pairing = (await (
      await request.post('/api/devices/pairing', {
        headers: { authorization: `Bearer ${token}` },
        data: { type: 'kiosk', name: 'Borne test' },
      })
    ).json()) as { code: string };
    const pair = (await (
      await request.post('/api/devices/pair', { data: { code: pairing.code } })
    ).json()) as {
      token: string;
      home: string;
    };
    const kioskCtx = await browser.newContext();
    const k = await kioskCtx.newPage();
    await k.goto('/');
    await k.evaluate((d) => localStorage.setItem('restokasa.device', JSON.stringify(d)), {
      token: pair.token,
      type: 'kiosk',
      name: 'Borne test',
      home: pair.home,
    });
    await k.goto('/kiosk');
    await k.getByTestId('kiosk-product-Fufu + sombe').click();
    await k.getByTestId('kiosk-name').fill('Aline');
    await k.getByTestId('kiosk-order').click();
    await expect(k.getByTestId('kiosk-status')).toHaveAttribute('data-status', 'pending');

    await loginAs(page, 'Caissier', '2222');
    await page.getByTestId('customer-orders-button').click();
    const card = page.locator('[data-testid^="customer-order-"]', { hasText: 'Aline' });
    await card.getByTestId('customer-order-accept').click();
    await expect(page).toHaveURL(/\/ticket\//);
    await expect(k.getByTestId('kiosk-status')).toHaveAttribute('data-status', 'accepted', {
      timeout: 15_000,
    });
    await kioskCtx.close();
  });
});
