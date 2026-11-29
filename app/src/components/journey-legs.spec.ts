import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, defineComponent, h, provide } from 'vue';

import { useActiveJourneyLive } from '../composables/active-journey';
import { journey, ride, status, walk } from '../journeys/test-data';
import type { ConnectionLeg } from '../journeys/types';
import { REMINDERS_KEY } from '../stores/reminders';
import { flushPromises, mountApp } from '../test-utils';

import { JOURNEY_EDITOR, type JourneyEditor } from './journey-editor-context';
import JourneyLegs from './journey-legs.vue';

/** 08:00 on 1 December 2026 in Ljubljana. */
const NOW = '2026-12-01T08:00:00+01:00';

function host(legs: ConnectionLeg[], withActions: boolean) {
  const editor = {
    journey: computed(() => journey([])),
    readOnly: computed(() => false),
    editRidePlan: vi.fn(),
  } as unknown as JourneyEditor;
  return defineComponent({
    setup() {
      provide(JOURNEY_EDITOR, editor);
      return () => h(JourneyLegs, { legs, label: 'Rides', withActions });
    },
  });
}

async function render(legs: ConnectionLeg[], withActions = true) {
  const mounted = await mountApp(host(legs, withActions));
  await flushPromises();
  return mounted;
}

function bells(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('.journey-leg-actions .reminder-bell button')];
}

describe('JourneyLegs', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => vi.useRealTimers());

  it('puts a bell after "Plan and realisation" on every ride that has not departed', async () => {
    await render([
      ride('1', 'ljubljana', 'kranj', '07:30', '07:55'),
      walk('kranj', 'kranj', 2),
      ride('2', 'kranj', 'lesce', '08:30', '08:50'),
      ride('3', 'lesce', 'bled', '09:05', '09:15'),
    ]);
    expect(bells().map((bell) => bell.getAttribute('aria-label'))).toEqual([
      'Get moving reminder for Train LPV 2 from Kranj at 08:30',
      'Get moving reminder for Train LPV 3 from Lesce-Bled at 09:05',
    ]);
    const actions = bells()[0].closest('.journey-leg-actions')!;
    const buttons = [...actions.querySelectorAll('button')];
    const plan = buttons.find((button) => button.getAttribute('aria-label') === 'Plan and realisation of Train LPV 2');
    expect(buttons.indexOf(bells()[0])).toBeGreaterThan(buttons.indexOf(plan!));
  });

  it('has no bell on a ride with an actual departure in the past', async () => {
    await render([
      ride('2', 'kranj', 'lesce', '08:30', '08:50', {
        realisation: {
          ...ride('x', 'kranj', 'lesce', '08:30', '08:50').realisation,
          departure: '2026-12-01T07:59:00+01:00',
        },
      }),
    ]);
    expect(bells()).toHaveLength(0);
  });

  it('keeps the bell of a delayed ride past its scheduled departure until the expected one', async () => {
    const delayed = ride('1', 'ljubljana', 'kranj', '07:55', '08:20');
    await render([delayed]);
    expect(bells()).toHaveLength(0);

    useActiveJourneyLive().setStatuses({ '1': status(delayed, { departure: '08:05' }) }, {}, new Set());
    await flushPromises();

    expect(bells()).toHaveLength(1);
  });

  it('has no bell without actions', async () => {
    await render([ride('2', 'kranj', 'lesce', '08:30', '08:50')], false);
    expect(document.querySelector('.reminder-bell')).toBeNull();
  });

  it('shows the reminder of the ride of this journey', async () => {
    const leg = ride('2', 'kranj', 'lesce', '08:30', '08:50');
    window.localStorage.setItem(
      REMINDERS_KEY,
      JSON.stringify({
        version: 1,
        reminders: [
          {
            id: 'reminder-1',
            source: { kind: 'journey', journeyId: 'j1', rideId: '2' },
            tripId: leg.tripId,
            mode: 'rail',
            line: leg.line,
            boarding: { ...leg.from, platform: undefined },
            scheduledDeparture: leg.scheduledDeparture,
            minutesBefore: 3,
            reservePercent: 20,
            useLocation: false,
            loudAlarm: false,
            sound: 'chime',
            notifiedAt: null,
          },
        ],
      }),
    );
    await render([leg, ride('3', 'lesce', 'bled', '09:05', '09:15')]);
    const [first, second] = bells();
    expect(first.querySelector('.v-icon')?.classList).toContain('mdi-bell-ring');
    expect(document.getElementById(first.getAttribute('aria-describedby')!)?.textContent?.trim()).toBe('Reminder on');
    expect(second.querySelector('.v-icon')?.classList).toContain('mdi-bell-outline');
  });
});
