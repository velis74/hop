import { describe, expect, it } from 'vitest';

import { mountApp } from '../test-utils';

import AboutPage from './about-page.vue';

async function render() {
  const { wrapper } = await mountApp(AboutPage);
  return wrapper;
}

/** The links of the page as `[accessible name, href]`. */
function links(wrapper: Awaited<ReturnType<typeof render>>): [string, string | undefined][] {
  return wrapper.findAll('a').map((link) => [link.text(), link.attributes('href')]);
}

describe('about page', () => {
  it('says what hop! is under a level-one heading', async () => {
    const wrapper = await render();

    expect(wrapper.get('h1').text()).toBe('About hop!');
    expect(wrapper.get('h1 + p').text()).toContain('hop!');
  });

  it('names the company that runs hop! with its address and e-mail', async () => {
    const wrapper = await render();

    const section = wrapper.get('section');
    const heading = section.get('h2');
    expect(heading.text()).toBe('Contact');
    expect(section.attributes('aria-labelledby')).toBe(heading.attributes('id'));
    expect(section.text()).toContain('hop! is run by Velis d.o.o.');
    expect(
      section
        .get('address')
        .findAll('span')
        .map((line) => line.text()),
    ).toEqual(['Velis d.o.o.', 'Jelovška ulica 20', '4240 Radovljica', 'Slovenia']);
    expect(section.get('address a').attributes('href')).toBe('mailto:hop@velis.si');
    expect(section.get('address a').text()).toBe('hop@velis.si');
  });

  it('groups the attributions in a section named by its heading', async () => {
    const wrapper = await render();

    const section = wrapper.get('section[aria-labelledby="about-sources-heading"]');
    const heading = section.get('h2');
    expect(heading.text()).toBe('Data sources and attributions');
    expect(section.attributes('aria-labelledby')).toBe(heading.attributes('id'));
    expect(section.findAll('h3').map((h3) => h3.text())).toEqual([
      'Timetables and real-time data',
      'Map',
      'Licence of hop!',
    ]);
  });

  it('credits the timetable data, the map data, the tiles and their licences', async () => {
    const wrapper = await render();

    const text = wrapper.text();
    expect(text).toContain('SŽ – Potniški promet');
    expect(text).toContain('© OpenStreetMap contributors');
    expect(text).toContain('MIT');
    const all = links(wrapper);
    expect(all).toContainEqual(['DUJPP, nap.si', 'https://nap.si']);
    expect(all).toContainEqual(['CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/']);
    expect(all).toContainEqual([
      'Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at',
      'https://data.mobilitaetsverbuende.at',
    ]);
    expect(all).toContainEqual(['DELFI e.V., opendata-oepnv.de', 'https://www.opendata-oepnv.de']);
    expect(all.slice(-4)).toEqual([
      ['Open Database Licence (ODbL)', 'https://www.openstreetmap.org/copyright'],
      ['OpenMapTiles', 'https://www.openmaptiles.org/'],
      ['OpenFreeMap', 'https://openfreemap.org'],
      ['hop! source code on GitHub', 'https://github.com/velis74/hop'],
    ]);
  });

  it('says that an estimated delay can be too high', async () => {
    const wrapper = await render();

    const timetables = wrapper.findAll('h3').find((h3) => h3.text() === 'Timetables and real-time data');
    const note = timetables?.element.nextElementSibling?.nextElementSibling;
    expect(note?.textContent).toContain('estimate delays from vehicle positions');
    expect(note?.textContent).toContain('A late vehicle can make up a few minutes');
  });

  it('says that the data is changed and comes without a warranty', async () => {
    const wrapper = await render();

    const text = wrapper.get('section[aria-labelledby="about-sources-heading"]').text();
    expect(text).toContain('the data shown is changed from the original');
    expect(text).toContain('without a warranty of any kind; the data providers accept no liability');
    expect(links(wrapper)).toContainEqual([
      'Datenlizenz Mobilitätsverbünde Österreich',
      'https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en',
    ]);
  });

  it('lists the timetable sources by country, Europe-wide operators first', async () => {
    const wrapper = await render();

    const countries = wrapper.findAll('h4').map((h4) => h4.text());
    expect(countries[0]).toBe('Europe-wide');
    expect(countries).toEqual(expect.arrayContaining(['Slovenia', 'Austria', 'Germany', 'Switzerland', 'Croatia']));
    expect(countries.slice(1)).toEqual([...countries.slice(1)].sort((a, b) => a.localeCompare(b, 'en')));
    const austria = wrapper.findAll('h4').find((h4) => h4.text() === 'Austria');
    expect(austria?.element.nextElementSibling?.textContent).toContain(
      'ÖBB / WESTbahn / Privatbahnen, Kärntner Linien, Salzburger Verkehrsverbund, Verkehrsverbund Tirol, ',
    );
    const germany = wrapper.findAll('h4').find((h4) => h4.text() === 'Germany');
    expect(germany?.element.nextElementSibling?.textContent).toContain('DELFI real time: ');
  });

  it('credits DERP next to DUJPP for the IJPP timetable and alone for the IJPP real-time data', async () => {
    const wrapper = await render();

    const slovenia = wrapper.findAll('h4').find((h4) => h4.text() === 'Slovenia');
    const items = [...(slovenia?.element.nextElementSibling?.querySelectorAll('li') ?? [])].map((li) => li.textContent);
    expect(items).toContain(
      'IJPP: DUJPP, nap.si; SŽ – Potniški promet; DERP, o.brezavta.si, licensed under CC BY-SA 4.0.',
    );
    expect(items).toContain('IJPP real time: DERP, o.brezavta.si, licensed under DERP terms of use.');
  });

  it('names the real-time feeds in the interface language', async () => {
    const { wrapper } = await mountApp(AboutPage, { locale: 'sl' });

    const germany = wrapper.findAll('h4').find((h4) => h4.text() === 'Nemčija');
    expect(germany?.element.nextElementSibling?.textContent).toContain('DELFI v realnem času: ');
  });

  it('opens every link in the same tab', async () => {
    const wrapper = await render();

    expect(wrapper.findAll('a[target]')).toHaveLength(0);
  });

  it('is translated', async () => {
    const { wrapper } = await mountApp(AboutPage, { locale: 'sl' });

    expect(wrapper.get('h1').text()).toBe('O aplikaciji hop!');
    expect(wrapper.findAll('h2').map((h2) => h2.text())).toEqual(['Kontakt', 'Viri podatkov in navedbe avtorstva']);
    expect(wrapper.text()).toContain('hop! upravlja Velis d.o.o.');
    expect(wrapper.get('address').text()).toContain('Slovenija');
    expect(wrapper.findAll('h4').map((h4) => h4.text())).toEqual(
      expect.arrayContaining(['Po vsej Evropi', 'Avstrija']),
    );
  });
});
