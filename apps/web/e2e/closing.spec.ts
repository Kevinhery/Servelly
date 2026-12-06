import { expect, test, type Page } from '@playwright/test';

/**
 * E5 — caisse et clôtures. Ce fichier tourne APRÈS tous les autres parcours
 * (projet « closing ») : il clôture la caisse du caissier et regarde le Z.
 * Le Z complet (numéroté, haché, imprimé dans un fichier) est vérifié par les
 * tests du serveur (`packages/server/src/cash.test.ts`).
 */
async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

async function approveAsManager(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Validation responsable' });
  await dialog.getByTestId('approver-tile-Gérant').click();
  for (const d of '1111') await dialog.getByRole('button', { name: d, exact: true }).click();
  await dialog.getByRole('button', { name: 'Valider' }).click();
}

test.describe('E5 — caisse et clôtures', () => {
  test('F11.1 → F11.6 : sortie validée par le gérant, comptage et écarts du caissier', async ({
    page,
  }) => {
    await loginAs(page, 'Caissier', '2222');
    await page.getByTestId('nav-cashClose').click();
    await expect(page.getByTestId('cash-page')).toBeVisible();
    const form = page.getByTestId('cash-open-form');
    const session = page.getByTestId('cash-session');
    await expect(form.or(session)).toBeVisible();
    if (await form.isVisible()) {
      await page.getByTestId('cash-float-cdf').fill('50000');
      await page.getByTestId('cash-float-usd').fill('20');
      await page.getByTestId('cash-open').click();
    }
    await expect(session).toBeVisible();

    // F11.6 — sortie de caisse : le caissier n'a pas le droit, le gérant valide
    await page.getByTestId('cash-outflow').click();
    await page.getByTestId('outflow-amount').fill('500');
    await page.getByTestId('outflow-reason').fill('Sachets');
    await page.getByTestId('outflow-voucher').fill('B-12');
    await page.getByTestId('outflow-submit').click();
    await approveAsManager(page);
    await expect(page.getByTestId('cash-outflow-list')).toContainText('Sachets · B-12');

    // F11.2 / F11.3 — comptage : rien dans le tiroir, l'écart espèces est négatif
    await page.getByTestId('cash-close').click();
    await page.getByTestId('count-CDF-1000').fill('3');
    await expect(page.getByTestId('count-total-CDF')).toHaveText(/3\s000\sFC/);
    await page.getByTestId('cash-close-submit').click();
    await expect(page.getByTestId('cash-closed')).toBeVisible();
    await expect(page.getByTestId('cash-diff-cash')).toContainText('-');
    // La caisse est fermée : on peut en rouvrir une
    await expect(page.getByTestId('cash-open-form')).toBeVisible();
  });

  test('F11.4 : rapport X à tout moment ; Z bloqué tant qu’il reste des additions ouvertes', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-cashClose').click();
    const report = page.getByTestId('day-report');
    await expect(report).toBeVisible();
    await expect(page.getByTestId('x-tickets')).not.toHaveText('0');
    // Les autres parcours ont laissé des additions ouvertes : le Z attend
    await expect(page.getByTestId('z-open-tickets')).toBeVisible();
    await expect(page.getByTestId('z-close')).toBeDisabled();
    // Intégrité des Z (aucun encore)
    await page.getByTestId('z-verify').click();
    await expect(page.getByTestId('z-verify-result')).toContainText('aucune altération');
  });
});
