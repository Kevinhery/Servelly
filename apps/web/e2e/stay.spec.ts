import { expect, test, type Locator, type Page } from '@playwright/test';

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

async function boxOf(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('élément invisible');
  return b;
}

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
    const number = (
      await page
        .getByTestId('planning-row-101')
        .locator('[data-testid^="booking-RES-"]')
        .getAttribute('data-testid')
    )?.replace('booking-', '') as string;

    // Glisser vers la chambre 102, un jour plus tard
    const bar0 = await boxOf(page.getByTestId(`booking-${number}`));
    const target = await boxOf(page.getByTestId(`cell-102-${day(3)}`));
    await drag(
      page,
      { x: bar0.x + 15, y: bar0.y + bar0.height / 2 },
      { x: target.x + 15, y: target.y + target.height / 2 },
    );
    await expect(
      page.getByTestId('planning-row-102').getByTestId(`booking-${number}`),
    ).toBeVisible();

    // Tirer le bord droit : une nuit de plus
    const handle = await boxOf(page.getByTestId(`booking-resize-${number}`));
    const cell = await boxOf(page.getByTestId(`cell-102-${day(4)}`));
    const before = (await boxOf(page.getByTestId(`booking-${number}`))).width;
    await drag(
      page,
      { x: handle.x + 4, y: handle.y + handle.height / 2 },
      { x: handle.x + 4 + cell.width, y: handle.y + handle.height / 2 },
    );
    // Attendre que le serveur ait enregistré la nuit de plus (la barre s'allonge)
    await expect
      .poll(async () => (await boxOf(page.getByTestId(`booking-${number}`))).width)
      .toBeGreaterThan(before + cell.width / 2);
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

  test('le gérant fixe un tarif, la réception voit le prix, acompte puis remboursement', async ({
    page,
  }) => {
    await loginAs(page, 'Gérant', '1111');
    // Caisse ouverte (un autre parcours a pu l'ouvrir)
    await page.getByTestId('nav-cashClose').click();
    const form = page.getByTestId('cash-open-form');
    const session = page.getByTestId('cash-session');
    await expect(form.or(session)).toBeVisible();
    if (await form.isVisible()) {
      await page.getByTestId('cash-open').click();
      await expect(session).toBeVisible();
    }

    await page.getByTestId('nav-rooms').click();
    await page.getByTestId('rooms-tab-rates').click();
    await page.getByTestId('rate-base-Suite').fill('100');
    await page.getByTestId('rate-weekday-Suite-5').fill('');
    await page.getByTestId('rate-weekday-Suite-6').fill('');
    await page.getByTestId('rate-save-Suite').click();
    await expect(page.getByTestId('rate-card-Suite').getByRole('status')).toHaveText(
      'Tarifs enregistrés.',
    );

    await page.getByTestId('nav-planning').click();
    await page.getByTestId('planning-range-14').click();
    await page.getByTestId(`cell-301-${day(10)}`).click();
    await page.getByTestId('booking-guest-new').click();
    await page.getByTestId('booking-guest-name').fill('M. Kasongo');
    await page.getByTestId('booking-departure').fill(day(12));
    await expect(page.getByTestId('booking-quote-total')).toContainText('200,00');
    await page.getByTestId('booking-save').click();
    await expect(page.getByTestId('booking-dialog')).toBeHidden();

    await page.getByTestId('planning-row-301').getByText('M. Kasongo').click();
    await expect(page.getByTestId('booking-total')).toContainText('200,00');
    await page.getByTestId('deposit-open').click();
    await page.getByTestId('deposit-amount').fill('50');
    await page.getByTestId('deposit-submit').click();
    await expect(page.getByTestId('booking-deposited')).toContainText('50,00');

    await page.getByTestId('booking-cancel').click();
    await page.getByTestId('booking-cancel-reason').fill('Voyage annulé');
    await expect(page.getByTestId('booking-cancel-confirm')).toBeDisabled();
    await page.getByTestId('deposit-action-refund').check();
    await page.getByTestId('booking-cancel-confirm').click();
    await expect(page.getByTestId('booking-dialog')).toBeHidden();
    await expect(page.getByTestId('planning-row-301').getByText('M. Kasongo')).toBeHidden();
  });

  test('passage : la réception loue une chambre quelques heures, repère « P » au planning', async ({
    page,
  }) => {
    await loginAs(page, 'Réception', '5555');
    await page.getByTestId('nav-planning').click();
    await page.getByTestId('planning-range-7').click();
    await page.getByTestId(`cell-104-${day(5)}`).click();
    await page.getByTestId('booking-kind-passage').click();
    await page.getByTestId('booking-guest-new').click();
    await page.getByTestId('booking-guest-name').fill('M. Tshibangu');
    await page.getByTestId('booking-start').fill('12:00');
    await page.getByTestId('booking-end').fill('16:30');
    await expect(page.getByTestId('booking-nights')).toContainText('4 h 30');
    // Démo : 15 $ les 3 heures + 5 $ par heure commencée
    await expect(page.getByTestId('booking-quote-total')).toContainText('25,00');
    await page.getByTestId('booking-save').click();
    await expect(page.getByTestId('booking-dialog')).toBeHidden();
    const chip = page.getByTestId('planning-row-104').locator('[data-kind="passage"]');
    await expect(chip).toContainText('P');
    await expect(chip).toContainText('12:00');

    // Un second passage qui empiète : refusé
    await page.getByTestId(`cell-104-${day(5)}`).click();
    await page.getByTestId('booking-kind-passage').click();
    await page.getByTestId('booking-guest-search').fill('Tshibangu');
    await page.getByTestId('guest-pick-M. Tshibangu').click();
    await page.getByTestId('booking-start').fill('16:00');
    await page.getByTestId('booking-end').fill('18:00');
    await page.getByTestId('booking-save').click();
    await expect(page.getByTestId('booking-error')).toContainText('déjà réservée');
  });

  test('connexion et menus propres à chaque module', async ({ page }) => {
    await page.goto('/pos');
    // Table : l'équipe du restaurant d'abord, l'hôtel replié
    await page.getByTestId('login-module-table').click();
    await expect(page.getByTestId('login-team').getByTestId('user-tile-Caissier')).toBeVisible();
    await expect(page.getByTestId('user-tile-Réception')).toHaveCount(0);
    // Stay : l'équipe de l'hôtel, le gérant en tête
    await page.getByTestId('login-module-stay').click();
    await expect(page.getByTestId('login-team-title')).toHaveText(/hôtel/i);
    const team = page.getByTestId('login-team');
    await expect(team.locator('[data-testid^="user-tile-"]').first()).toHaveAttribute(
      'data-testid',
      'user-tile-Gérant',
    );
    await expect(team.getByTestId('user-tile-Réception')).toBeVisible();
    await expect(page.getByTestId('user-tile-Caissier')).toHaveCount(0);
    await page.getByTestId('login-others-toggle').click();
    await expect(page.getByTestId('login-others').getByTestId('user-tile-Caissier')).toBeVisible();

    await page.getByTestId('user-tile-Gérant').click();
    for (const d of '1111') await page.getByRole('button', { name: d, exact: true }).click();
    await page.getByRole('button', { name: 'Valider' }).click();
    await expect(page.getByTestId('current-user')).toHaveText('Gérant');
    // Stay : seulement l'hôtel
    await page.getByTestId('nav-home').click();
    await expect(page.getByTestId('hotel-home')).toBeVisible();
    for (const id of [
      'floor',
      'bar',
      'kitchen',
      'catalog',
      'stock',
      'purchases',
      'customers',
      'reports',
    ]) {
      await expect(page.getByTestId(`nav-${id}`)).toHaveCount(0);
    }
    await expect(page.getByTestId('nav-planning')).toBeVisible();
    // Un écran d'un autre module renvoie au planning
    await page.goto('/pos/catalog');
    await expect(page.getByTestId('planning-page')).toBeVisible();
    // Bar : pas d'hôtel ni de plan de salle
    await page.getByTestId('module-bar').click();
    await expect(page.getByTestId('nav-planning')).toHaveCount(0);
    await expect(page.getByTestId('nav-floor')).toHaveCount(0);
    await expect(page.getByTestId('nav-catalog')).toBeVisible();
    await page.getByTestId('module-stay').click();
  });

  test('E19 : arrivée avec pièce d’identité, chambre occupée, fiche de police', async ({
    page,
  }) => {
    // La boîte d'impression du navigateur est remplacée : on garde le texte imprimé
    await page.addInitScript(() => {
      window.print = () => {
        (window as unknown as { printed?: string }).printed =
          document.querySelector('[data-testid="print-sheet"]')?.textContent ?? '';
      };
    });
    await loginAs(page, 'Réception', '5555');
    await page.getByTestId('nav-planning').click();
    await page.getByTestId('planning-range-7').click();
    await page.getByTestId(`cell-202-${day(0)}`).click();
    await page.getByTestId('booking-guest-new').click();
    await page.getByTestId('booking-guest-name').fill('Mme Lukusa');
    await page.getByTestId('booking-save').click();
    await expect(page.getByTestId('booking-dialog')).toBeHidden();

    await page.getByTestId('planning-row-202').getByText('Mme Lukusa').click();
    await page.getByTestId('booking-check-in').click();
    await expect(page.getByTestId('check-in-confirm')).toBeDisabled();
    await page.getByTestId('check-in-id-type').fill('Carte d’électeur');
    await page.getByTestId('check-in-id-number').fill('CE-778899');
    await page.getByTestId('check-in-confirm').click();
    await expect(page.getByTestId('booking-police')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { printed?: string }).printed ?? ''))
      .toContain('CE-778899');
    await page.getByRole('button', { name: 'Fermer' }).click();
    await page.getByTestId('nav-rooms').click();
    await expect(page.getByTestId('room-card-202')).toHaveAttribute('data-status', 'occupied');
  });

  test('E19 : note de chambre, extra, règlement par carte, départ et facture', async ({ page }) => {
    await page.addInitScript(() => {
      window.print = () => {
        (window as unknown as { printed?: string }).printed =
          document.querySelector('[data-testid="print-sheet"]')?.textContent ?? '';
      };
    });
    await loginAs(page, 'Réception', '5555');
    await page.getByTestId('nav-cashClose').click();
    const form = page.getByTestId('cash-open-form');
    const session = page.getByTestId('cash-session');
    await expect(form.or(session)).toBeVisible();
    if (await form.isVisible()) {
      await page.getByTestId('cash-open').click();
      await expect(session).toBeVisible();
    }
    await page.getByTestId('nav-planning').click();
    await page.getByTestId('planning-range-7').click();
    await page.getByTestId(`cell-201-${day(0)}`).click();
    await page.getByTestId('booking-guest-new').click();
    await page.getByTestId('booking-guest-name').fill('M. Ilunga');
    await page.getByTestId('booking-save').click();
    await expect(page.getByTestId('booking-dialog')).toBeHidden();
    await page.getByTestId('planning-row-201').getByText('M. Ilunga').click();
    await page.getByTestId('booking-check-in').click();
    await page.getByTestId('check-in-id-type').fill('Passeport');
    await page.getByTestId('check-in-id-number').fill('OB-445566');
    await page.getByTestId('check-in-confirm').click();

    // La note : la première nuit est en attente, on ajoute un extra
    const folio = page.getByTestId('folio');
    await expect(folio.getByTestId('folio-line-night')).toContainText('à porter au départ');
    // Le prix de la nuit dépend du jour (tarif du week-end) : on compare avant / après l'extra
    const amount = (text: string) => Number(text.replace(/[^\d,]/g, '').replace(',', '.'));
    const before = amount((await folio.getByTestId('folio-charges').textContent()) ?? '');
    await folio.getByTestId('folio-extra-open').click();
    await folio.getByTestId('folio-extra-label').fill('Minibar');
    await folio.getByTestId('folio-extra-quantity').fill('2');
    await folio.getByTestId('folio-extra-price').fill('5');
    await folio.getByTestId('folio-extra-save').click();
    await expect(folio.getByTestId('folio-line-extra')).toContainText('Minibar');
    await expect
      .poll(async () => amount((await folio.getByTestId('folio-charges').textContent()) ?? ''))
      .toBe(before + 10);

    // Départ : la note se règle par carte, puis le client part
    await folio.getByTestId('folio-departure').click();
    await expect(folio.getByTestId('folio-check-out')).toBeDisabled();
    await folio.getByTestId('folio-method-card').click();
    await folio.getByTestId('folio-pay-all').click();
    await folio.getByTestId('folio-payer').fill('Société Beta');
    await folio.getByTestId('folio-pay').click();
    await expect(folio.getByTestId('folio-settled')).toBeVisible();
    await folio.getByTestId('folio-check-out').click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { printed?: string }).printed ?? ''))
      .toContain('FACTURE DE SÉJOUR');
    expect(
      await page.evaluate(() => (window as unknown as { printed?: string }).printed ?? ''),
    ).toContain('Minibar');
    // E13 — numéro de facture continu et mention de normalisation
    const printed = await page.evaluate(
      () => (window as unknown as { printed?: string }).printed ?? '',
    );
    expect(printed).toMatch(/FP1-\d{6}/);
    expect(printed).toContain('Normalisation en attente');
    await expect(folio.getByTestId('folio-invoice')).toBeVisible();
    await page.getByRole('button', { name: 'Fermer' }).click();
    await page.getByTestId('nav-rooms').click();
    await expect(page.getByTestId('room-card-201')).toHaveAttribute('data-status', 'dirty');
  });

  test('le ménage marque une chambre sale puis libre', async ({ page }) => {
    await loginAs(page, 'Ménage', '6666');
    await page.getByTestId('nav-rooms').click();
    await page.getByTestId('room-card-103').click();
    await page.getByTestId('room-status-dirty').click();
    await expect(page.getByTestId('room-card-103')).toHaveAttribute('data-status', 'dirty');
    // E20 (règle 6) — la chambre sale apparaît dans « À faire » ; un appui la rend libre
    await page.getByTestId('rooms-todo-103').click();
    await expect(page.getByTestId('room-card-103')).toHaveAttribute('data-status', 'free');
    await expect(page.getByTestId('rooms-todo-103')).toHaveCount(0);
    // E20 (règle 7) — hors service : motif demandé
    await page.getByTestId('room-card-103').click();
    await page.getByTestId('room-status-out_of_service').click();
    await expect(page.getByTestId('room-out-confirm')).toBeDisabled();
    await page.getByTestId('room-out-reason').fill('Climatiseur en panne');
    await page.getByTestId('room-out-confirm').click();
    await expect(page.getByTestId('room-card-103')).toHaveAttribute(
      'data-status',
      'out_of_service',
    );
    await expect(page.getByTestId('room-card-103')).toContainText('Climatiseur en panne');
    await page.getByTestId('room-card-103').click();
    await page.getByTestId('room-status-free').click();
    await expect(page.getByTestId('room-card-103')).toHaveAttribute('data-status', 'free');
    // Le ménage ne voit ni le planning ni les clients
    await expect(page.getByTestId('nav-planning')).toHaveCount(0);
  });

  test('E20 : le gérant voit le rapport de l’hôtel', async ({ page }) => {
    await loginAs(page, 'Gérant', '1111');
    await page.getByTestId('nav-rooms').click();
    await page.getByTestId('rooms-tab-report').click();
    await expect(page.getByTestId('stay-report-occupancy')).toContainText('%');
    await expect(page.getByTestId('stay-report-adr')).toBeVisible();
    await expect(page.getByTestId('stay-report-revpar')).toBeVisible();
  });
});
