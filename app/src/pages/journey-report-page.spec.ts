import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { pageTitle } from '../composables/page-title';
import { exampleValue, journey, stay, ZONE } from '../journeys/test-data';
import { JOURNEYS_KEY, type StoredJourneys } from '../journeys/types';
import { flushPromises, mountApp } from '../test-utils';

import JourneyReportPage from './journey-report-page.vue';

const shareTextFile = vi.hoisted(() => vi.fn());
vi.mock('../native/share', () => ({ shareTextFile }));

const browserZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = ZONE;
});
afterAll(() => {
  process.env.TZ = browserZone;
});
afterEach(() => {
  vi.unstubAllGlobals();
  shareTextFile.mockReset();
});

function stubNative(): void {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
}

function seed(value: StoredJourneys): void {
  window.localStorage.setItem(JOURNEYS_KEY, JSON.stringify(value));
}

async function render(journeyId = 'j1') {
  const { wrapper } = await mountApp(JourneyReportPage, { route: `/journeys/${journeyId}/report` });
  await flushPromises();
  return wrapper;
}

function cells(row: Element): string[] {
  return [...row.querySelectorAll('th, td')].map((cell) => cell.textContent?.trim() ?? '');
}

describe('JourneyReportPage', () => {
  it('names the report and links back to the journey (H item 87)', async () => {
    seed(exampleValue());
    const wrapper = await render();
    expect(wrapper.get('h1').text()).toBe('Report: Ljubljana – Bled');
    expect(pageTitle.value).toBe('Report: Ljubljana – Bled');
    const back = wrapper.get('[data-report-back]');
    expect(back.text()).toBe('Back to the journey');
    expect(back.attributes('href')).toBe('/journeys/j1');
  });

  it('compares plan and realisation in a table with row and column headers (H items 88, 89)', async () => {
    seed(exampleValue());
    const wrapper = await render();
    const table = wrapper.get('[data-report-summary]').element;
    expect(table.querySelector('caption')?.textContent?.trim()).toBe('Plan and realisation');
    expect([...table.querySelectorAll('thead th[scope="col"]')].map((cell) => cell.textContent?.trim())).toEqual([
      'Plan',
      'Realisation',
      'Difference',
    ]);
    const rows = [...table.querySelectorAll('tbody tr')];
    expect(rows.map((row) => row.querySelector('th[scope="row"]')?.textContent?.trim())).toEqual([
      'Rides',
      'Rides not used',
      'Rides cancelled',
      'Travel time',
      'Time on board',
      'Price',
    ]);
    expect(cells(rows[0])).toEqual(['Rides', '1', '0', '−1 ride']);
    expect(cells(rows[3])).toEqual(['Travel time', '30 min', 'Unknown', 'Unknown']);
    expect(cells(rows[5])).toEqual(['Price', '€4.20', 'Unknown', 'Unknown']);
  });

  it('lists every ride with its plan and realisation (H item 90)', async () => {
    seed(exampleValue());
    const wrapper = await render();
    const table = wrapper.get('[data-report-rides]').element;
    expect([...table.querySelectorAll('thead th')].map((cell) => cell.textContent?.trim())).toEqual([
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
    ]);
    const rows = [...table.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(1);
    const row = cells(rows[0]);
    expect(row[1]).toBe('Main');
    expect(row[3]).toBe('Ljubljana');
    expect(row[4]).toBe('Kranj');
    expect(row[5]).toContain('08:05');
    expect(row.slice(6)).toEqual(['Unknown', 'Unknown', '€4.20', 'Unknown', 'No', 'Yes']);
  });

  it('downloads the CSV file under its file name (H item 91)', async () => {
    seed(exampleValue());
    const createObjectURL = vi.fn((blob: Blob) => {
      void blob;
      return 'blob:report';
    });
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    let downloaded = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloaded = this.download;
    });
    try {
      const wrapper = await render();
      await wrapper.get('[data-report-export]').trigger('click');
    } finally {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    }
    expect(downloaded).toBe('hopwatch-Ljubljana-–-Bled-2026-12-01.csv');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(createObjectURL.mock.calls[0][0].type).toBe('text/csv;charset=utf-8');
  });

  it('disables the export of a journey without rides and says why', async () => {
    seed({ version: 1, activeJourneyId: null, journeys: [journey([stay('ljubljana'), stay('kranj')])] });
    const wrapper = await render();
    const button = wrapper.get('[data-report-export]');
    expect(button.attributes('disabled')).toBeDefined();
    const description = document.getElementById(button.attributes('aria-describedby') ?? '');
    expect(description?.textContent?.trim()).toBe('This journey has no rides to export.');
    expect(wrapper.find('[data-report-rides]').exists()).toBe(false);
  });

  it('says when the journey is not on this device', async () => {
    const wrapper = await render('nope');
    expect(wrapper.get('h1').text()).toBe('Journey not found');
    expect(wrapper.text()).toContain('This journey is not on this device.');
    expect(wrapper.get('a').attributes('href')).toBe('/journeys');
  });

  it('downloads on the web without the share sheet', async () => {
    seed(exampleValue());
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      const wrapper = await render();
      const button = wrapper.get('[data-report-export]');
      expect(button.text()).toBe('Export CSV');
      expect(button.find('.mdi-download-outline').exists()).toBe(true);
      await button.trigger('click');
    } finally {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    }
    expect(shareTextFile).not.toHaveBeenCalled();
  });

  describe('in the native app', () => {
    it('shares the same CSV text as the web download under its file name', async () => {
      seed(exampleValue());
      const createObjectURL = vi.fn((blob: Blob) => {
        void blob;
        return 'blob:report';
      });
      const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      try {
        const web = await render();
        await web.get('[data-report-export]').trigger('click');
        await flushPromises();
        web.unmount();
      } finally {
        URL.createObjectURL = original.create;
        URL.revokeObjectURL = original.revoke;
      }

      stubNative();
      shareTextFile.mockResolvedValue('shared');
      const wrapper = await render();
      const button = wrapper.get('[data-report-export]');
      expect(button.text()).toBe('Share CSV');
      expect(button.find('.mdi-share-variant').exists()).toBe(true);
      await button.trigger('click');
      await flushPromises();
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(shareTextFile).toHaveBeenCalledTimes(1);
      const [{ fileName, text }] = shareTextFile.mock.calls[0] as [{ fileName: string; text: string }];
      expect(fileName).toBe('hopwatch-Ljubljana-–-Bled-2026-12-01.csv');
      const blob = createObjectURL.mock.calls[0][0] as Blob;
      // `Blob.text()` drops the byte order mark; compare the bytes.
      expect(text).toBe(new TextDecoder('utf-8', { ignoreBOM: true }).decode(await blob.arrayBuffer()));
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    });

    it('shows nothing when the share sheet is dismissed', async () => {
      seed(exampleValue());
      stubNative();
      shareTextFile.mockResolvedValue('dismissed');
      const wrapper = await render();
      await wrapper.get('[data-report-export]').trigger('click');
      await flushPromises();
      expect(wrapper.find('[data-report-share-failed]').exists()).toBe(false);
    });

    it('says when sharing fails and keeps the button usable', async () => {
      seed(exampleValue());
      stubNative();
      shareTextFile.mockRejectedValueOnce(new Error('No app'));
      const wrapper = await render();
      const button = wrapper.get('[data-report-export]');
      await button.trigger('click');
      await flushPromises();
      const alert = wrapper.get('[data-report-share-failed]');
      expect(alert.attributes('role')).toBe('alert');
      expect(alert.text()).toBe('The CSV file could not be shared.');
      expect(button.attributes('disabled')).toBeUndefined();

      shareTextFile.mockResolvedValueOnce('shared');
      await button.trigger('click');
      await flushPromises();
      expect(shareTextFile).toHaveBeenCalledTimes(2);
      expect(wrapper.find('[data-report-share-failed]').exists()).toBe(false);
    });
  });
});
