import { expect, type Page } from '@playwright/test';

import {
  chooseExperience,
  departureItems,
  departuresList,
  expectNoSeriousViolations,
  inServiceHours,
  navigateTo,
  NEAR_LJUBLJANA,
  test,
} from './support';

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

const TOGGLE = /^Favourite operator: (.+)$/u;
const NONE = 'No favourite operators yet. Add one below or with the star of a departure.';

function favouriteList(page: Page) {
  return page.getByRole('group', { name: 'Favourite operators', exact: true }).getByRole('list');
}

test('an operator marked as favourite from a departure is tagged, listed in the settings and unmarked there', async ({
  page,
}) => {
  await page.goto('/departures');
  await chooseExperience(page);
  test.skip(!inServiceHours(), 'no departures expected at the fixture stop at this hour');

  const list = departuresList(page);
  const mark = list.getByRole('button', { name: TOGGLE, pressed: false }).first();
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute('aria-pressed', 'false');
  const operator = TOGGLE.exec((await mark.getAttribute('aria-label')) ?? '')![1];
  const ofOperator = departureItems(list).filter({ hasText: operator });
  await expect(ofOperator.filter({ hasText: 'Favourite' })).toHaveCount(0);

  await mark.click();

  const remove = list.getByRole('button', { name: `Favourite operator: ${operator}`, exact: true });
  await expect(remove.first()).toHaveAttribute('aria-pressed', 'true');
  const count = await ofOperator.count();
  expect(count).toBeGreaterThan(0);
  await expect(ofOperator.filter({ has: page.getByText('Favourite', { exact: true }) })).toHaveCount(count);
  await expect(remove).toHaveCount(count);
  await expectNoSeriousViolations(page);

  await navigateTo(page, 'Settings');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  const favourites = page.getByRole('group', { name: 'Favourite operators', exact: true });
  await expect(favouriteList(page).getByRole('listitem')).toHaveText([operator]);
  await expectNoSeriousViolations(page);

  await favourites.getByRole('button', { name: `Remove ${operator} from favourites`, exact: true }).click();
  await page.reload();
  await expect(page.getByText(NONE, { exact: true })).toBeVisible();

  await page.goto('/departures');
  await expect(
    departuresList(page)
      .getByRole('button', { name: `Favourite operator: ${operator}`, exact: true })
      .first(),
  ).toHaveAttribute('aria-pressed', 'false');
  await expect(
    departureItems(departuresList(page)).filter({ has: page.getByText('Favourite', { exact: true }) }),
  ).toHaveCount(0);
});

test('the settings list only the favourite operators and add one found by name', async ({ page }) => {
  await page.goto('/');
  await chooseExperience(page);
  await navigateTo(page, 'Settings');
  const favourites = page.getByRole('group', { name: 'Favourite operators', exact: true });
  await expect(favourites.getByText(NONE, { exact: true })).toBeVisible();
  await expect(favourites.getByRole('checkbox')).toHaveCount(0);

  const add = favourites.getByRole('combobox', { name: 'Add an operator', exact: true });
  await add.click();
  await add.pressSequentially('arri');
  const option = page.getByRole('option', { name: /^Arriva/u }).first();
  await expect(option).toBeVisible();
  const name = (await option.textContent())!.trim();
  await option.click();

  await expect(favouriteList(page).getByRole('listitem')).toHaveText([name]);
  await expect(page.getByRole('status').filter({ hasText: `${name} added to favourites.` })).toHaveCount(1);
  await expectNoSeriousViolations(page);

  // An operator that is a favourite is not offered again.
  await add.click();
  await add.fill('');
  await add.pressSequentially('arri');
  await expect(page.getByRole('option', { name, exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.reload();
  await expect(favouriteList(page).getByRole('listitem')).toHaveText([name]);
  await favourites.getByRole('button', { name: `Remove ${name} from favourites`, exact: true }).click();
  await expect(favourites.getByText(NONE, { exact: true })).toBeVisible();
  await expect(add).toBeFocused();
});
