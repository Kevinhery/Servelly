import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, name: string, pin: string) {
  await page.goto('/pos');
  await page.getByTestId('login-module-stay').click();
  await page.getByTestId(`user-tile-${name}`).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByTestId('current-user')).toHaveText(name);
}

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Glisse un élément de `dx` pixels et jusqu'à la ligne d'une chambre */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

test.describe('E18 — hôtel : planning et réservations', () => {
  test('la réception réserve, déplace, prolonge et annule sur le planning', async ({ page }) => {
    await loginAs(page, 'Réception', '5555');
    await page.getByTestId('nav-planning').click();
    await expect(page.getByTestId('planning-grid')).toBeVisible();
    await page.getByTestId('planning-range-7').click();

    // Clic sur une case libre : chambre 101, dans 2 jours
    await page.getByTestId(`cell-101-${day(2)}`).click();
    await page.getByTestId('booking-guest-new').click();
    await page.getByTestId('booking-guest-name').fill('Mme Mujinga');
    await expect(page.getByTestId('booking-nights')).toHaveText('1 nuit');
    await page.getByTestId('booking-save').click();
    await expect(page.getByTestId('booking-dialog')).toBeHidden();
    const bar = page.getByTestId('planning-row-101').getByText('Mme Mujinga');
    await expect(bar).toBeVisible();
    const number = (await page.getByTestId('planning-row-101').locator('[data-testid^="booking-RES-"]').getAttribute('data-testid'))?.replace('booking-', '') as string;

    // Glisser vers la chambre 102, un jour plus tard
    const box = (await page.getByTestId(`booking-${number}`).boundingBox())!;
    const target = (await page.getByTestId(`cell-102-${day(3)}`).boundingBox())!;
    await drag(page, { x: box.x + 15, y: box.y + box.height / 2 }, { x: target.x + 15, y: target.y + target.height / 2 });
    await expect(page.getByTestId('planning-row-102').getByTestId(`booking-${number}`)).toBeVisible();

    // Tirer le bord droit : une nuit de plus
    const handle = (await page.getByTestId(`booking-resize-${number}`).boundingBox())!;
    const cell = (await page.getByTestId(`cell-102-${day(4)}`).boundingBox())!;
    await drag(page, { x: handle.x + 4, y: handle.y + handle.height / 2 }, { x: handle.x + 4 + cell.width, y: handle.y + handle.height / 2 });
    await page.getByTestId(`booking-${number}`).click();
    await expect(page.getByTestId('booking-nights')).toHaveText('2 nuits');
    await page.getByRole('button', { name: 'Fermer' }).click();

    // Même chambre, mêmes dates : refusé par le serveur
    await page.getByTestId('booking-new').click();
    await page.getByTestId('booking-guest-search').fill('Mujinga');
    await page.getByTestId('guest-pick-Mme Mujinga').click();
    await page.getByTestId('booking-arrival').fill(day(3));
    await page.getByTestId('booking-departure').fill(day(4));
    await page.getByTestId('booking-room').selectOption({ label: '102 · 1er étage' });
    await page.getByTestId('booking-save').click();
    await expect(page.getByTestId('booking-error')).toContainText('déjà réservée');
    await page.getByRole('button', { name: 'Fermer' }).click();

    // Annulation avec motif : la réservation quitte le planning
    await page.getByTestId(`booking-${number}`).click();
    await page.getByTestId('booking-cancel').click();
    await page.getByTestId('booking-cancel-reason').fill('Vol reporté');
    await page.getByTestId('booking-cancel-confirm').click();
    await expect(page.getByTestId(`booking-${number}`)).toBeHidden();
  });

  test('le ménage marque une chambre sale puis libre', async ({ page }) => {
    await loginAs(page, 'Ménage', '6666');
    await page.getByTestId('nav-rooms').click();
    await page.getByTestId('room-card-103').click();
    await page.getByTestId('room-status-dirty').click();
    await expect(page.getByTestId('room-card-103')).toHaveAttribute('data-status', 'dirty');
    await page.getByTestId('room-card-103').click();
    await page.getByTestId('room-status-free').click();
    await expect(page.getByTestId('room-card-103')).toHaveAttribute('data-status', 'free');
    // Le ménage ne voit ni le planning ni les clients
    await expect(page.getByTestId('nav-planning')).toHaveCount(0);
  });
});
