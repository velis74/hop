import { expect } from '@playwright/test';

import {
  chooseExperience,
  chooseOption,
  departureItems,
  departuresList,
  escapeRegExp,
  expectNoSeriousViolations,
  inServiceHours,
  NEAR_LJUBLJANA,
  test,
  tripResponse,
} from './support';

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test('a ride taken to a chosen stop shows on the Overview until it is removed', async ({ page }) => {
  test.skip(!inServiceHours(), 'no departures at night');
  await page.goto('/departures');
  await chooseExperience(page);

  const loaded = tripResponse(page);
  await departureItems(departuresList(page)).first().getByRole('link').first().click();
  const trip = await loaded;
  const from = new URL(page.url()).searchParams.get('from');
  const entry = trip.stops.findIndex((stop) => stop.id === from);
  const exit = trip.stops[entry + 1].name;

  await chooseOption(
    page,
    page.getByRole('combobox', { name: 'Get off at' }),
    new RegExp(`^${escapeRegExp(exit)}$`, 'u'),
  );
  const take = page.getByRole('button', { name: "I'm taking this ride" });
  await expect(take).toHaveAttribute('aria-pressed', 'false');
  await take.click();
  await expect(take).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('checkbox', { name: 'I have a ticket' }).check();
  await expectNoSeriousViolations(page);

  await page.goto('/');
  const rides = page.getByRole('region', { name: 'My rides' });
  const link = rides.getByRole('link', { name: `${trip.stops[entry].name} to ${exit}`, exact: true });
  await expect(link).toBeVisible();
  await expect(rides.getByRole('checkbox', { name: 'I have a ticket' })).toBeChecked();
  await expectNoSeriousViolations(page);

  // The details opened from the card show the ride as taken, to the chosen stop.
  await link.click();
  await expect(take).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();

  await rides.getByRole('button', { name: /^Not taking/u }).click();
  await expect(rides).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(rides).toHaveCount(0);
});
