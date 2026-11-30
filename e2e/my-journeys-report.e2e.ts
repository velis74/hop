import { readFileSync } from 'node:fs';

import { expect, type Locator, type Page } from '@playwright/test';

import {
  at,
  BEFORE_TRIP,
  button,
  connection,
  heading,
  journey,
  openAt,
  reportFixture,
  ride,
  seedJourneys,
  stopStay,
  stored,
  type StoredJourney,
} from './my-journeys-support';
import { expectNoSeriousViolations, NEAR_LJUBLJANA, test } from './support';

const REPORT = reportFixture();
const NAME = 'Bled, "Lake" trip';

async function openReport(page: Page, id: string, name: string): Promise<void> {
  await openAt(page, `/journeys/${id}/report`, BEFORE_TRIP);
  await expect(heading(page, 1, `Report: ${name}`)).toBeVisible();
}

function planTable(page: Page): Locator {
  return page.getByRole('table', { name: 'Plan and realisation', exact: true });
}

/** The Plan, Realisation and Difference cells of a row of "Plan and realisation". */
async function planRow(page: Page, header: string): Promise<string[]> {
  const row = planTable(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: header, exact: true }) });
  await expect(row).toHaveCount(1);
  return (await row.getByRole('cell').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim());
}

/** A journey of one ride Ljubljana → Kranj planned to depart on 1 December 2026. */
function oneRide(id: string, name: string): StoredJourney {
  return journey(
    id,
    name,
    [stopStay(`${id}-a`, 'ljubljana'), stopStay(`${id}-b`, 'kranj')],
    [connection(ride(`${id}-r`, 'e2e-trip-1', 'LPV 2418', 'ljubljana', 'kranj', at('08:05'), at('08:35')))],
  );
}

async function download(page: Page): Promise<{ name: string; bytes: Buffer }> {
  const pending = page.waitForEvent('download');
  await button(page, 'Export CSV').click();
  const file = await pending;
  return { name: file.suggestedFilename(), bytes: readFileSync((await file.path())!) };
}

test.use({ geolocation: NEAR_LJUBLJANA, permissions: ['geolocation'] });

test.describe('the report page', () => {
  test('has its title, heading and the link back to the journey', async ({ page }) => {
    await seedJourneys(page, REPORT.storage);
    await openReport(page, 'jr', NAME);
    await expect(page).toHaveTitle(`Report: ${NAME} – Hopwatch`);
    await expectNoSeriousViolations(page);
    await page.getByRole('link', { name: 'Back to the journey', exact: true }).click();
    await expect(page).toHaveURL(/\/journeys\/jr$/u);
    await expect(heading(page, 1, NAME)).toBeVisible();
    await page.getByRole('link', { name: 'Report', exact: true }).click();
    await expect(page).toHaveURL(/\/journeys\/jr\/report$/u);
  });

  test('"Plan and realisation" compares the plan of the main route with what was used', async ({ page }) => {
    await seedJourneys(page, REPORT.storage);
    await openReport(page, 'jr', NAME);
    const table = planTable(page);
    for (const name of ['Plan', 'Realisation', 'Difference']) {
      await expect(table.getByRole('columnheader', { name, exact: true })).toBeVisible();
    }
    for (const name of ['Rides', 'Rides not used', 'Rides cancelled', 'Travel time', 'Time on board', 'Price']) {
      await expect(table.getByRole('rowheader', { name, exact: true })).toBeVisible();
    }
    // Two main rides planned; three used, the alternative's ride included.
    expect(await planRow(page, 'Rides')).toEqual(['2', '3', '+1 ride']);
    // 08:05 – 09:30 planned, 08:05 – 09:40 travelled.
    expect((await planRow(page, 'Travel time'))[2]).toBe('+10 min');
    // €4.20 + €3.10 planned; €4.20 + €3.10 + €2.50 paid.
    expect(await planRow(page, 'Price')).toEqual(['€7.30', '€9.80', '+€2.50']);
  });

  test('values without data read "Unknown", and partial sums name the rides they cover', async ({ page }) => {
    const value = stored([
      journey(
        'ju',
        'Partly known',
        [stopStay('s1', 'ljubljana'), stopStay('s2', 'kranj'), stopStay('s3', 'lesce')],
        [
          connection(
            ride('r1', 'e2e-trip-1', 'LPV 2418', 'ljubljana', 'kranj', at('08:05'), at('08:35'), {
              price: '4.20',
              realisation: { used: true, paid: true, pricePaid: '4.20' },
            }),
          ),
          connection(
            ride('r2', 'e2e-trip-2', 'LPV 2420', 'kranj', 'lesce', at('09:05'), at('09:30'), {
              realisation: { used: true },
            }),
          ),
        ],
      ),
    ]);
    await seedJourneys(page, value);
    await openReport(page, 'ju', 'Partly known');
    const travel = await planRow(page, 'Travel time');
    expect(travel[1]).toBe('Unknown');
    expect(travel[2]).toBe('Unknown');
    const price = await planRow(page, 'Price');
    expect(price[0]).toContain('(1 of 2 rides)');
    expect(price[1]).toContain('(1 of 2 rides)');
  });

  test('the table "Rides" lists every ride of the main route and the alternatives in CSV order', async ({ page }) => {
    await seedJourneys(page, REPORT.storage);
    await openReport(page, 'jr', NAME);
    const table = page.getByRole('table', { name: 'Rides', exact: true });
    const columns = [
      'Section',
      'Route',
      'Ride',
      'From',
      'To',
      'Planned departure',
      'Actual departure',
      'Delay',
      'Planned price',
      'Price paid',
      'Used',
      'Paid',
    ];
    const headers = (await table.getByRole('columnheader').allInnerTexts()).map((text) => text.trim());
    expect(headers).toEqual(columns);
    const rows = table.getByRole('row').filter({ hasNot: page.getByRole('columnheader') });
    await expect(rows).toHaveCount(4);
    const routeColumn = columns.indexOf('Route');
    const routes: string[] = [];
    for (const row of await rows.all()) {
      const cells = row.getByRole('cell').or(row.getByRole('rowheader'));
      routes.push((await cells.nth(routeColumn).innerText()).trim());
    }
    expect(routes).toEqual(['Main', 'Main', 'Skip Kranj', 'Other way from Kranj to Lesce-Bled']);
    await expect(rows.nth(0)).toContainText('Train LPV 2418');
    await expect(rows.nth(2)).toContainText('Bus 400');
    await expectNoSeriousViolations(page);
  });

  test('after "Apply" the report plans the applied main route', async ({ page }) => {
    await seedJourneys(page, REPORT.storage);
    await openAt(page, '/journeys/jr', BEFORE_TRIP);
    await button(page, 'Apply Other way from Kranj to Lesce-Bled').click();
    await page.getByRole('link', { name: 'Report', exact: true }).click();
    await expect(heading(page, 1, `Report: ${NAME}`)).toBeVisible();
    // €4.20 (Ljubljana – Kranj) + €2.40 (the applied bus) planned.
    expect((await planRow(page, 'Price'))[0]).toBe('€6.60');
  });
});

test.describe('CSV export', () => {
  test('"Export CSV" downloads the expected file byte for byte', async ({ page }) => {
    await seedJourneys(page, REPORT.storage);
    await openReport(page, 'jr', NAME);
    const file = await download(page);
    expect(file.name).toBe(REPORT.fileName);
    expect(file.bytes.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(file.bytes.toString('utf8')).toBe(REPORT.csv);
    expect(file.bytes.equals(Buffer.from(REPORT.csv, 'utf8'))).toBe(true);
  });

  test('a journey without rides cannot be exported', async ({ page }) => {
    await seedJourneys(
      page,
      stored([journey('jn', 'No rides', [stopStay('s1', 'ljubljana'), stopStay('s2', 'kranj')])]),
    );
    await openReport(page, 'jn', 'No rides');
    const exportButton = button(page, 'Export CSV');
    await expect(exportButton).toBeDisabled();
    await expect(exportButton).toHaveAccessibleDescription('This journey has no rides to export.');
    await expectNoSeriousViolations(page);
  });

  const names: [string, string][] = [
    ['Ljubljana – Kranj', 'hopwatch-Ljubljana-–-Kranj-2026-12-01.csv'],
    ['Bled & Salzburg: 2026/12', 'hopwatch-Bled-&-Salzburg-2026-12-2026-12-01.csv'],
    ['  ..trip.. ', 'hopwatch-..trip-2026-12-01.csv'],
    ['***', 'hopwatch-journey-2026-12-01.csv'],
    [`${'a'.repeat(59)} b${'c'.repeat(20)}`, `hopwatch-${'a'.repeat(59)}-2026-12-01.csv`],
    ['a'.repeat(70), `hopwatch-${'a'.repeat(60)}-2026-12-01.csv`],
    [`${'a'.repeat(59)}😀b`, `hopwatch-${'a'.repeat(59)}😀-2026-12-01.csv`],
  ];

  test('the file name is made safe from the journey name', async ({ page }) => {
    await seedJourneys(page, stored(names.map(([name], i) => oneRide(`n${i}`, name))));
    await openAt(page, '/journeys/n0/report', BEFORE_TRIP);
    for (const [i, [name, fileName]] of names.entries()) {
      if (i > 0) await page.goto(`/journeys/n${i}/report`);
      await expect(page.getByRole('heading', { level: 1, name: /^Report: / })).toBeVisible();
      expect((await download(page)).name, JSON.stringify(name)).toBe(fileName);
    }
  });

  test('the file is dated by the first ride of any route when the main route has none', async ({ page }) => {
    const value = stored([
      journey(
        'ja',
        'Only an alternative',
        [stopStay('s1', 'ljubljana'), stopStay('s2', 'kranj'), stopStay('s3', 'lesce')],
        [],
        {
          alternatives: [
            {
              id: 'a1',
              fromStayId: 's1',
              toStayId: 's3',
              stays: [],
              sections: [
                {
                  id: 'x9',
                  fromStayId: 's1',
                  toStayId: 's3',
                  transport: connection(
                    ride(
                      'r9',
                      'e2e-trip-9',
                      '400',
                      'ljubljana',
                      'lesce',
                      at('07:10', '2026-12-04'),
                      at('08:20', '2026-12-04'),
                      {
                        mode: 'bus',
                      },
                    ),
                  ),
                },
              ],
            },
          ],
        },
      ),
    ]);
    await seedJourneys(page, value);
    await openReport(page, 'ja', 'Only an alternative');
    const file = await download(page);
    expect(file.name).toBe('hopwatch-Only-an-alternative-2026-12-04.csv');
    const lines = file.bytes.toString('utf8').split('\r\n');
    expect(lines[1]).toMatch(/^Only an alternative,1,alternative,Skip Kranj,1,400,/u);
  });

  test('"Export CSV" works with the keyboard', async ({ page }) => {
    await seedJourneys(page, REPORT.storage);
    await openReport(page, 'jr', NAME);
    await button(page, 'Export CSV').focus();
    const pending = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    expect((await pending).suggestedFilename()).toBe(REPORT.fileName);
  });
});
