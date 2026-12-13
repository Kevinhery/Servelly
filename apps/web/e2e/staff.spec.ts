import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('F12.1, F12.2 — écran Personnel', () => {
  test('le gérant ajoute une serveuse, elle se connecte, puis il la désactive', async ({
    browser,
  }) => {
    const manager = await (await browser.newContext()).newPage();
    await loginAs(manager, 'Gérant', '1111');
    await manager.getByTestId('nav-users').click();
    await expect(manager.getByTestId('staff-page')).toBeVisible();
    await expect(manager.getByTestId('staff-row-Serveur')).toBeVisible();

    await manager.getByTestId('staff-new').click();
    await manager.getByTestId('staff-name').fill('Aline');
    await manager.getByTestId('staff-role-waiter').check();
    // PIN trop facile : refusé tout de suite, à l'écran
    await manager.getByTestId('staff-pin').fill('1234');
    await expect(manager.getByTestId('staff-form')).toContainText('trop facile');
    await expect(manager.getByTestId('staff-save')).toBeDisabled();
    await manager.getByTestId('staff-pin').fill('4827');
    await manager.getByTestId('staff-pin-again').fill('4827');
    if (process.env['SHOT']) await manager.screenshot({ path: `${process.env['SHOT']}-new.png` });
    await manager.getByTestId('staff-save').click();
    await expect(manager.getByTestId('staff-row-Aline')).toContainText('Serveur');
    if (process.env['SHOT'])
      await manager.screenshot({ path: `${process.env['SHOT']}-list.png`, fullPage: true });

    // Elle apparaît sur l'écran de connexion et entre avec son PIN
    const aline = await (await browser.newContext()).newPage();
    await loginAs(aline, 'Aline', '4827');
    await aline.close();

    // Badge, puis départ : elle disparaît de l'écran de connexion
    await manager.getByTestId('staff-row-Aline').click();
    // Lot 2 — un droit en plus pour elle seule : voir les rapports
    await manager.getByTestId('staff-right-report.view').check();
    await expect(manager.getByTestId('staff-rights')).toContainText('ajouté');
    await manager.getByTestId('staff-rights-save').click();
    await expect(manager.getByTestId('staff-sheet')).toContainText('Droits enregistrés');
    if (process.env['SHOT'])
      await manager
        .getByTestId('staff-rights')
        .screenshot({ path: `${process.env['SHOT']}-rights.png` });
    await manager.getByTestId('staff-commission').fill('5');
    await manager.getByTestId('staff-commission-save').click();
    await expect(manager.getByTestId('staff-commission-save')).toBeDisabled();
    await manager.getByTestId('staff-badge').fill('555000777');
    await manager.getByTestId('staff-badge-save').click();
    await expect(manager.getByTestId('staff-badge-state')).toContainText('badge est enregistré');
    if (process.env['SHOT']) await manager.screenshot({ path: `${process.env['SHOT']}-sheet.png` });
    await manager.getByTestId('staff-deactivate').click();
    await manager.getByTestId('staff-deactivate-confirm').click();
    await expect(manager.getByTestId('staff-reactivate')).toBeVisible();
    await manager.getByRole('button', { name: 'Fermer' }).click();
    await expect(manager.getByTestId('staff-row-Aline')).toContainText('Désactivé');

    const later = await (await browser.newContext()).newPage();
    await later.goto('/pos');
    await expect(later.getByTestId('user-tile-Gérant')).toBeVisible();
    await expect(later.getByTestId('user-tile-Aline')).toHaveCount(0);
  });

  test('un serveur ne voit pas l’entrée Personnel', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await expect(page.getByTestId('nav-users')).toHaveCount(0);
  });
});

test.describe('F12.5 — pointage des heures', () => {
  test("la serveuse pointe son arrivée depuis l'écran de connexion, le gérant la voit au travail", async ({
    browser,
  }) => {
    const till = await (await browser.newContext()).newPage();
    await till.goto('/pos');
    await till.getByTestId('user-tile-Serveuse').click();
    await till.getByTestId('login-mode-punch').click();
    for (const d of '4444') await till.getByRole('button', { name: d, exact: true }).click();
    if (process.env['SHOT']) await till.screenshot({ path: `${process.env['SHOT']}-punch.png` });
    await till.getByRole('button', { name: 'Valider' }).click();
    await expect(till.getByTestId('login-punch-done')).toContainText(
      /Serveuse : (arrivée|départ) pointé/,
    );
    // Aucune session ouverte : on est toujours sur « Qui êtes-vous ? »
    await expect(till.getByTestId('current-user')).toHaveCount(0);
    if (process.env['SHOT']) await till.screenshot({ path: `${process.env['SHOT']}-punched.png` });

    const manager = await (await browser.newContext()).newPage();
    await loginAs(manager, 'Gérant', '1111');
    await manager.getByTestId('nav-users').click();
    await manager.getByTestId('staff-tab-hours').click();
    await expect(manager.getByTestId('staff-hours-row-Serveuse')).toBeVisible();
    if (process.env['SHOT'])
      await manager
        .getByTestId('staff-hours')
        .screenshot({ path: `${process.env['SHOT']}-hours.png` });
    const download = manager.waitForEvent('download');
    await manager.getByTestId('staff-hours-xlsx').click();
    expect((await download).suggestedFilename()).toMatch(/^servelly-heures-.*\.xlsx$/);
  });
});
