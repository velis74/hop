import { expect } from '@playwright/test';

import {
  chooseExperience,
  expectHeadingsInOrder,
  expectNoSeriousViolations,
  NEAR_LJUBLJANA,
  navigateTo,
  test,
} from './support';

const LINKS: [string, string][] = [
  ['DUJPP, nap.si', 'https://nap.si'],
  ['DERP, o.brezavta.si', 'https://o.brezavta.si'],
  ['DERP terms of use', 'https://o.brezavta.si'],
  ['CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  [
    'Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at',
    'https://data.mobilitaetsverbuende.at',
  ],
  ['DELFI e.V., opendata-oepnv.de', 'https://www.opendata-oepnv.de'],
  ['Open Database Licence (ODbL)', 'https://www.openstreetmap.org/copyright'],
  ['OpenMapTiles', 'https://www.openmaptiles.org/'],
  ['OpenFreeMap', 'https://openfreemap.org'],
  ['hop! source code on GitHub', 'https://github.com/velis74/hop'],
];

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test('the results link to the data sources and attributions on the About page', async ({ page }) => {
  await page.goto('/');
  await chooseExperience(page);
  await page.getByRole('link', { name: 'Data sources and attributions', exact: true }).click();

  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { level: 1, name: 'About hop!', exact: true })).toBeVisible();
  await expect(page).toHaveTitle('About hop! – hop!');
  await expect(page.locator('#main-content')).toBeFocused();
});

test('the About page names every data source and licence with a link', async ({ page }) => {
  await page.goto('/about');
  await chooseExperience(page);

  const sources = page.getByRole('region', { name: 'Data sources and attributions', exact: true });
  await expect(sources.getByRole('heading', { level: 2, name: 'Data sources and attributions' })).toBeVisible();
  for (const heading of ['Timetables and real-time data', 'Map', 'Licence of hop!'])
    await expect(sources.getByRole('heading', { level: 3, name: heading, exact: true })).toBeVisible();
  await expect(sources).toContainText('SŽ – Potniški promet');
  await expect(sources).toContainText('IJPP real time: DERP, o.brezavta.si, licensed under DERP terms of use.');
  await expect(sources).toContainText('© OpenStreetMap contributors');
  await expect(sources).toContainText('MIT');
  for (const [name, href] of LINKS)
    await expect(sources.getByRole('link', { name, exact: true }).first()).toHaveAttribute('href', href);
  for (const country of ['Europe-wide', 'Slovenia', 'Austria', 'Germany', 'Switzerland', 'Croatia', 'Italy'])
    await expect(sources.getByRole('heading', { level: 4, name: country, exact: true })).toBeVisible();

  await expectHeadingsInOrder(page);
  await expectNoSeriousViolations(page);
});

test('the menu opens the About page', async ({ page }) => {
  await page.goto('/');
  await chooseExperience(page);
  await navigateTo(page, 'About');
  await expect(page.getByRole('heading', { name: 'About hop!', exact: true })).toBeVisible();
});

test('the About page names the company with its address and e-mail', async ({ page }) => {
  await page.goto('/about');
  await chooseExperience(page);

  const contact = page.getByRole('region', { name: 'Contact', exact: true });
  await expect(contact).toContainText('hop! is run by Velis d.o.o.');
  await expect(contact.locator('address')).toContainText('Jelovška ulica 20');
  await expect(contact.locator('address')).toContainText('4240 Radovljica');
  await expect(contact.getByRole('link', { name: 'hop@velis.si', exact: true })).toHaveAttribute(
    'href',
    'mailto:hop@velis.si',
  );
});

test('a wide browser window shows the company contact in a footer on every page', async ({ page }, testInfo) => {
  await page.goto('/');
  await chooseExperience(page);
  const footer = page.getByRole('contentinfo');
  if (testInfo.project.name === 'mobile') {
    await expect(footer).toHaveCount(0);
    return;
  }
  await expect(footer).toContainText('Velis d.o.o., Jelovška ulica 20, 4240 Radovljica, Slovenia');
  await expect(footer.getByRole('link', { name: 'hop@velis.si', exact: true })).toHaveAttribute(
    'href',
    'mailto:hop@velis.si',
  );
  await navigateTo(page, 'Settings');
  await expect(footer).toBeVisible();

  // A link focused at the end of the About page is scrolled into view above the footer.
  await page.goto('/about');
  const link = page.getByRole('link', { name: 'hop! source code on GitHub', exact: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await link.focus();
  const footerBox = (await footer.boundingBox())!;
  const linkBox = (await link.boundingBox())!;
  expect(linkBox.y + linkBox.height, 'the focused link is above the footer').toBeLessThanOrEqual(footerBox.y + 1);

  await page.setViewportSize({ width: 1280, height: 470 });
  await expect(footer).toHaveCount(0);
});
