import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

test.describe('E3 — plan de salle', () => {
  test('F2.1 : le gérant déplace une table par glisser-déposer et la renomme', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('tile-sale').click();
    await page.getByTestId('zone-Terrasse').click();
    await expect(page.getByTestId('table-9')).toBeVisible();
    await page.getByTestId('floor-edit-toggle').click();

    const table = page.getByTestId('edit-table-9');
    const before = await table.boundingBox();
    if (!before) throw new Error('table invisible');
    await page.mouse.move(before.x + 20, before.y + 20);
    await page.mouse.down();
    await page.mouse.move(before.x + 120, before.y + 150, { steps: 8 });
    await page.mouse.up();
    // Le déplacement est enregistré : il reste après rechargement
    await page.waitForResponse(
      (r) => r.url().includes('/api/floor') && r.request().method() === 'GET',
    );
    await page.reload();
    await page.getByTestId('zone-Terrasse').click();
    await page.getByTestId('floor-edit-toggle').click();
    const after = await page.getByTestId('edit-table-9').boundingBox();
    expect(after?.y ?? 0).toBeGreaterThan(before.y + 100);

    await page.getByTestId('edit-table-9').click();
    await page.getByTestId('table-name').fill('Palmier');
    await page.getByTestId('table-capacity').fill('6');
    await page.getByTestId('table-save').click();
    await expect(page.getByTestId('edit-table-Palmier')).toContainText('6 places');
  });

  test('un serveur voit le plan mais ne peut pas le modifier', async ({ page }) => {
    await loginAs(page, 'Serveur', '3333');
    await page.getByTestId('tile-sale').click();
    await expect(page.getByTestId('table-1')).toBeVisible();
    await expect(page.getByTestId('floor-edit-toggle')).toHaveCount(0);
  });
});
