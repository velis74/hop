import { describe, expect, it } from 'vitest';

import type { SavedRoute } from '../stores/routes';

import { chooseRouteCards, distanceKm } from './route-cards';

const POSITION = { lat: 46.0584, lon: 14.5127 };

function stop(id: string, name: string, lat: number, lon: number) {
  return { id, name, lat, lon, modes: [] };
}

const STOPS = {
  ljubljana: stop('ijpp_1122804', 'Ljubljana', 46.058509, 14.512924),
  kranj: stop('ijpp_1122811', 'Kranj', 46.238955, 14.348073),
  lesce: stop('ijpp_1122816', 'Lesce-Bled', 46.360324, 14.157865),
  jesenice: stop('ijpp_1122836', 'Jesenice', 46.436127, 14.053726),
  celje: stop('ijpp_1122888', 'Celje', 46.228481, 15.268323),
  koper: stop('ijpp_1123012', 'Koper', 45.538971, 13.738534),
  maribor: stop('ijpp_1122913', 'Maribor', 46.562224, 15.658327),
  ptuj: stop('ijpp_1122907', 'Ptuj', 46.422304, 15.878913),
};

function route(id: string, from: SavedRoute['from'], to: SavedRoute['to']): SavedRoute {
  return { id, name: `${from.name} – ${to.name}`, from, to };
}

const R1 = route('r1', STOPS.kranj, STOPS.ljubljana);
const R2 = route('r2', STOPS.kranj, STOPS.lesce);
const R3 = route('r3', STOPS.lesce, STOPS.jesenice);
const R4 = route('r4', STOPS.maribor, STOPS.ptuj);
const R5 = route('r5', STOPS.koper, STOPS.celje);

function shown(
  routes: SavedRoute[],
  radius: '10' | '30' | '100' | 'nearest',
  position: typeof POSITION | null = POSITION,
) {
  const { cards, noneWithin } = chooseRouteCards(routes, position, radius);
  return {
    names: cards.map(({ route: card, reversed }) =>
      reversed ? `${card.to.name} to ${card.from.name}` : `${card.from.name} to ${card.to.name}`,
    ),
    noneWithin,
  };
}

describe('distanceKm', () => {
  it('measures great-circle distances', () => {
    expect(distanceKm(POSITION, STOPS.kranj)).toBeCloseTo(23.7, 1);
    expect(distanceKm(POSITION, STOPS.maribor)).toBeCloseTo(104.3, 1);
    expect(distanceKm(POSITION, POSITION)).toBe(0);
  });
});

describe('chooseRouteCards', () => {
  it('shows the routes within the radius nearest first, each from its nearer stop', () => {
    expect(shown([R1, R2], '30').names).toEqual(['Ljubljana to Kranj', 'Kranj to Lesce-Bled']);
    expect(shown([R2, R1], '30').names).toEqual(['Ljubljana to Kranj', 'Kranj to Lesce-Bled']);
  });

  it('applies the radius', () => {
    expect(shown([R1, R2, R3], '10').names).toEqual(['Ljubljana to Kranj']);
    expect(shown([R1, R2, R3], '100').names).toEqual([
      'Ljubljana to Kranj',
      'Kranj to Lesce-Bled',
      'Lesce-Bled to Jesenice',
    ]);
  });

  it('shows at most three routes', () => {
    expect(shown([R1, R2, R3, R5], '100').names).toEqual([
      'Ljubljana to Kranj',
      'Kranj to Lesce-Bled',
      'Lesce-Bled to Jesenice',
    ]);
  });

  it('reports when no route has a stop within the radius', () => {
    expect(shown([R4], '30')).toEqual({ names: [], noneWithin: true });
    expect(shown([], '30')).toEqual({ names: [], noneWithin: false });
  });

  it('shows only the nearest route without a limit', () => {
    expect(shown([R4, R2], 'nearest').names).toEqual(['Kranj to Lesce-Bled']);
    expect(shown([R4], 'nearest').names).toEqual(['Maribor to Ptuj']);
  });

  it('keeps the stored order for equal distances', () => {
    const twin = { ...R2, id: 'twin', to: STOPS.jesenice };
    expect(chooseRouteCards([twin, R2], POSITION, '100').cards.map((card) => card.route.id)).toEqual(['twin', 'r2']);
  });

  it('shows every route in the stored order and the saved direction without a position', () => {
    expect(shown([R1, R2, R3, R4, R5], '10', null)).toEqual({
      names: [
        'Kranj to Ljubljana',
        'Kranj to Lesce-Bled',
        'Lesce-Bled to Jesenice',
        'Maribor to Ptuj',
        'Koper to Celje',
      ],
      noneWithin: false,
    });
  });
});
