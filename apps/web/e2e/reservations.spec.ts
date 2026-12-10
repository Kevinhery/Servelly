import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

const hhmm = (d: Date) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

test.describe('E11 — réservations de tables', () => {
  test('le serveur réserve une table, la voit tenue sur le plan et installe les clients', async ({
    page,
  }) => {
    await loginAs(page, 'Serveur', '3333');
    await page.getByTestId('nav-reservations').click();
    await page.getByTestId('reservation-new').click();
    // Heure de maintenant : la table est tenue tout de suite (règle 3)
    await page.getByTestId('reservation-time').fill(hhmm(new Date()));
    await page.getByTestId('reservation-covers').fill('8');
    await page.getByTestId('reservation-name').fill('Famille Mbuyi');
    await page.getByTestId('reservation-table').selectOption({ label: 'VIP 2 (6 places)' });
    await page.getByTestId('reservation-save').click();
    // 8 personnes pour 6 places : à confirmer (règle 2)
    await page.getByTestId('reservation-confirm-over').click();
    const row = page.getByTestId('reservation-Famille Mbuyi');
    await expect(row).toHaveAttribute('data-phase', 'holding');

    await page.getByTestId('nav-floor').click();
    await page.getByTestId('zone-VIP').click();
    const table = page.getByTestId('table-VIP 2');
    await expect(table).toHaveAttribute('data-state', 'reserved');
    await expect(table).toContainText('Famille Mbuyi');
    await table.click();
    await page.getByTestId('seat-reservation').click();
    await expect(page).toHaveURL(/\/ticket\//);

    await page.getByTestId('nav-reservations').click();
    await expect(page.getByTestId('reservation-Famille Mbuyi')).toHaveAttribute(
      'data-phase',
      'seated',
    );
  });
});
