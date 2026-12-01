import { type BrowserContext, expect, type Locator, type Page, type Route } from '@playwright/test';

import {
  apiItinerary,
  at,
  button,
  connection,
  dialog,
  FIXTURE_STOPS,
  journey,
  journeysAnswer,
  legStop,
  precedes,
  region,
  ride,
  type RideLeg,
  rideStatus,
  seedJourneys,
  type StatusAnswer,
  stopStay,
  stored as storedJourneysValue,
  type StoredJourneys,
  ZONE,
} from './my-journeys-support';
import {
  card,
  connectionsList,
  type Itinerary,
  type Journeys,
  type Leg,
  openForm,
  openStart,
  R6,
  seedRoutes,
  STOPS,
} from './routes-support';
import {
  chooseExperience,
  chooseOption,
  type Experience,
  expectNoSeriousViolations,
  navigateTo,
  stopFieldText,
  tabTo,
  test,
} from './support';

// Fixture (criteria 12.0).

const REMINDERS_KEY = 'hopwatch.reminders';
const DEFAULTS_KEY = 'hopwatch.reminderDefaults';
/** About 400 m north of the boarding stop Ljubljana (ijpp_1122804). */
const REMINDER_POSITION = { latitude: 46.0621, longitude: 14.5129 };
/** The default clock: 1 December 2026, 07:50 in Ljubljana. */
const NOW = at('07:50');
const DEPARTURE = at('08:30');
const SECOND_DEPARTURE = at('09:30');
const TRIP = 'e2e-lpv-2418';
const SECOND_TRIP = 'e2e-lpv-2420';
const SWAPPED_TRIP = 'e2e-lpv-2419';
const PAST_TRIP = 'e2e-lpv-2401';
const STATUS_PATH = /^\/api\/v1\/trips\/([^/]+)\/status$/u;

const CARD = 'Ljubljana to Kranj';
const RIDE = 'Train LPV 2418';
const BELL = `Get moving reminder for ${RIDE} from Ljubljana at 08:30`;
const SECOND_BELL = 'Get moving reminder for Train LPV 2420 from Ljubljana at 09:30';
const DIALOG = 'Get moving reminder';
const BANNERS = 'Get moving';
const BANNER_LABEL = `Get moving: ${RIDE} from Ljubljana`;
const SECOND_BANNER_LABEL = 'Get moving: Train LPV 2420 from Ljubljana';
const TITLE = 'Time to get moving';
const BODY = `${RIDE} leaves Ljubljana at 08:30, platform 2. 6 min to the stop.`;
const BANNER_TEXT = `Time to get moving: ${BODY}`;
const ON = `Reminder on for ${RIDE} from Ljubljana.`;
const OFF = `Reminder off for ${RIDE} from Ljubljana.`;
const NOTIFIED = 'Time to get moving';
const OPEN_ONLY = 'Reminders work only while Hopwatch is open in this browser.';
const BLOCKED = 'Notifications are blocked for this site. The reminder appears on the page instead.';
const PAGE_ONLY = 'This browser shows reminders on the page, not as notifications.';
const SOUND_BLOCKED = 'The browser blocked the alarm sound. Tap or press a key anywhere on the page to allow it.';
const READ_ONLY = 'These reminders were saved by a newer version of Hopwatch and cannot be changed here.';
const MINUTES_INVALID = 'Enter a whole number from 0 to 60.';
const RESERVE_INVALID = 'Enter a whole number from 0 to 100.';
const MINUTES = 'Minutes before';
const RESERVE = 'Reserve time (% of the time to the stop)';
const CLOCK_APP = /clock app/iu;
const MISSED = `You missed the set-off time for ${RIDE} from Ljubljana at 08:30.`;
const SETTINGS_HINT = 'New reminders start with these settings. Reminders work only while Hopwatch is open.';

// Answers of the API.

function firstConnection(): Itinerary {
  const itinerary = apiItinerary('c-2418', TRIP, 'rail', 'LPV 2418', 'ljubljana', 'kranj', DEPARTURE, at('08:55'));
  itinerary.legs[0].from.platform = '2';
  return itinerary;
}

function secondConnection(): Itinerary {
  return apiItinerary('c-2420', SECOND_TRIP, 'rail', 'LPV 2420', 'ljubljana', 'kranj', SECOND_DEPARTURE, at('09:55'));
}

function swappedConnection(): Itinerary {
  return apiItinerary('c-2419', SWAPPED_TRIP, 'rail', 'LPV 2419', 'kranj', 'ljubljana', at('08:40'), at('09:05'));
}

/** The walking-only connection of a planning answer (`walk`), arriving at the boarding stop at 08:30. */
function walkItinerary(minutes: number): Itinerary {
  const arrival = Date.parse(DEPARTURE);
  const utc = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
  const stop = FIXTURE_STOPS.ljubljana;
  const leg = {
    mode: 'walk',
    line: null,
    headsign: null,
    operator: null,
    trip_id: null,
    from: {
      id: null,
      name: 'Start',
      lat: REMINDER_POSITION.latitude,
      lon: REMINDER_POSITION.longitude,
      scheduled: utc(arrival - minutes * 60_000),
      expected: null,
      time_zone: ZONE,
      platform: null,
    },
    to: {
      id: stop.id,
      name: stop.name,
      lat: stop.lat,
      lon: stop.lon,
      scheduled: utc(arrival),
      expected: null,
      time_zone: ZONE,
      platform: null,
    },
    delay_minutes: null,
    delay_source: null,
    intermediate_stops: [],
    geometry: [],
    distance_m: minutes * 70,
    ticket_url: null,
  };
  return {
    id: 'walk',
    scheduled_departure: leg.from.scheduled,
    expected_departure: null,
    scheduled_arrival: leg.to.scheduled,
    expected_arrival: null,
    duration_minutes: minutes,
    transfers: 0,
    legs: [leg as unknown as Leg],
  };
}

/** The stored ride of the first connection, as the status builder needs it. */
function firstRide(): RideLeg {
  return ride('r2', TRIP, 'LPV 2418', legStop('ljubljana', '2'), 'kranj', DEPARTURE, at('08:55'));
}

function secondRide(): RideLeg {
  return ride('r3', SECOND_TRIP, 'LPV 2420', legStop('ljubljana'), 'kranj', SECOND_DEPARTURE, at('09:55'));
}

function pastRide(): RideLeg {
  return ride('r1', PAST_TRIP, 'LPV 2401', 'kranj', 'ljubljana', at('07:00'), at('07:25'));
}

function onTime(rideLeg: RideLeg = firstRide()): StatusAnswer {
  return rideStatus(rideLeg, 'upcoming', { delay: null });
}

// Stubs of the page (Notification, AudioContext, the position watch) and records of what the app did.

interface NotificationRecord {
  title: string;
  body: string;
  tag: string;
  requireInteraction: boolean;
  closed: number;
}

interface PageRecord {
  notifications: NotificationRecord[];
  permissionRequests: number;
  /** Fake times (ms) of sound source starts while the audio context runs. */
  starts: number[];
  watchCalls: number;
  clearCalls: number;
  activeWatches: number[];
  /** Texts written into polite live regions and alerts, in order. */
  polite: string[];
  alerts: string[];
}

interface StubConfig {
  permission: NotificationPermission;
  answer: NotificationPermission;
  throws: boolean;
}

/** Runs in the page before its scripts (criteria 12.0). Self-contained: it is serialised into the page. */
function installStubs(config: StubConfig): void {
  const record: PageRecord = {
    notifications: [],
    permissionRequests: 0,
    starts: [],
    watchCalls: 0,
    clearCalls: 0,
    activeWatches: [],
    polite: [],
    alerts: [],
  };
  const target = window as unknown as Record<string, unknown>;
  target.__e2e = record;
  const instances: EventTarget[] = [];
  target.__e2eNotifications = instances;

  // Notification: permission and requestPermission() answer the value under test.
  let permission = config.permission;
  class FakeNotification extends EventTarget {
    static get permission(): NotificationPermission {
      return permission;
    }
    static requestPermission(callback?: (value: NotificationPermission) => void): Promise<NotificationPermission> {
      record.permissionRequests += 1;
      permission = config.answer;
      callback?.(config.answer);
      return Promise.resolve(config.answer);
    }
    static readonly maxActions = 0;
    readonly title: string;
    readonly body: string;
    readonly tag: string;
    readonly requireInteraction: boolean;
    onclick: ((event: Event) => void) | null = null;
    onclose: ((event: Event) => void) | null = null;
    onshow: ((event: Event) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    private readonly index: number;
    constructor(title: string, options: NotificationOptions = {}) {
      super();
      if (config.throws) throw new TypeError("Failed to construct 'Notification': Illegal constructor.");
      this.title = title;
      this.body = options.body ?? '';
      this.tag = options.tag ?? '';
      this.requireInteraction = !!options.requireInteraction;
      this.index = record.notifications.length;
      record.notifications.push({
        title,
        body: this.body,
        tag: this.tag,
        requireInteraction: this.requireInteraction,
        closed: 0,
      });
      instances.push(this);
    }
    close(): void {
      record.notifications[this.index].closed += 1;
    }
  }
  target.Notification = FakeNotification;
  const permissions = navigator.permissions;
  if (permissions?.query) {
    const query = permissions.query.bind(permissions);
    permissions.query = ((descriptor: PermissionDescriptor) => {
      if (descriptor?.name !== 'notifications') return query(descriptor);
      const status = Object.assign(new EventTarget(), {
        name: 'notifications',
        state: permission === 'default' ? 'prompt' : permission,
        onchange: null,
      });
      return Promise.resolve(status as unknown as PermissionStatus);
    }) as typeof permissions.query;
  }

  // AudioContext: suspended until resumed after a user activation; counts source starts while running.
  type Param = Record<string, unknown> & { value: number };
  const param = (value: number): Param => {
    const result: Param = { value, defaultValue: value };
    for (const method of [
      'setValueAtTime',
      'linearRampToValueAtTime',
      'exponentialRampToValueAtTime',
      'setTargetAtTime',
      'setValueCurveAtTime',
      'cancelScheduledValues',
      'cancelAndHoldAtTime',
    ])
      result[method] = () => result;
    return result;
  };
  const node = (context: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    context,
    connect: (destination: unknown) => destination,
    disconnect: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    gain: param(1),
    frequency: param(440),
    detune: param(0),
    Q: param(1),
    pan: param(0),
    delayTime: param(0),
    playbackRate: param(1),
    threshold: param(-24),
    knee: param(30),
    ratio: param(12),
    attack: param(0.003),
    release: param(0.25),
    type: 'sine',
    buffer: null,
    loop: false,
    channelCount: 2,
    numberOfInputs: 1,
    numberOfOutputs: 1,
    setPeriodicWave: () => undefined,
    ...extra,
  });
  // A trusted press or key since this document loaded allows the audio to start, as a browser's autoplay rule does.
  let pressed = false;
  for (const type of ['pointerdown', 'keydown', 'mousedown', 'touchstart'])
    window.addEventListener(
      type,
      (event) => {
        if (event.isTrusted) pressed = true;
      },
      { capture: true },
    );
  const activated = () => pressed;
  class FakeAudioContext extends EventTarget {
    private current: AudioContextState;
    private readonly created = performance.now();
    readonly sampleRate = 44100;
    readonly baseLatency = 0;
    readonly destination: Record<string, unknown>;
    onstatechange: ((event: Event) => void) | null = null;
    constructor() {
      super();
      this.current = activated() ? 'running' : 'suspended';
      this.destination = node(this, { maxChannelCount: 2 });
      return new Proxy(this, {
        get(object, property) {
          if (property in object) {
            const value = Reflect.get(object, property, object) as unknown;
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(object) : value;
          }
          if (typeof property === 'string' && property.startsWith('create')) return () => node(object);
          return undefined;
        },
      });
    }
    get state(): AudioContextState {
      return this.current;
    }
    get currentTime(): number {
      return (performance.now() - this.created) / 1000;
    }
    private change(state: AudioContextState): void {
      if (state === this.current) return;
      this.current = state;
      const event = new Event('statechange');
      this.dispatchEvent(event);
      this.onstatechange?.call(this, event);
    }
    resume(): Promise<void> {
      if (activated() && this.current !== 'closed') this.change('running');
      return Promise.resolve();
    }
    suspend(): Promise<void> {
      this.change('suspended');
      return Promise.resolve();
    }
    close(): Promise<void> {
      this.change('closed');
      return Promise.resolve();
    }
    private source(): Record<string, unknown> {
      const sourceNode: Record<string, unknown> = node(this, {
        onended: null,
        start: () => {
          if (this.current === 'running') record.starts.push(Date.now());
          setTimeout(() => {
            const ended = sourceNode.onended as ((event: Event) => void) | null;
            ended?.(new Event('ended'));
          }, 2000);
        },
        stop: () => undefined,
      });
      return sourceNode;
    }
    createOscillator(): Record<string, unknown> {
      return this.source();
    }
    createBufferSource(): Record<string, unknown> {
      return this.source();
    }
    createConstantSource(): Record<string, unknown> {
      return { ...this.source(), offset: param(1) };
    }
    createBuffer(channels: number, length: number, rate: number): Record<string, unknown> {
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        duration: length / rate,
        getChannelData: () => new Float32Array(length),
        copyToChannel: () => undefined,
        copyFromChannel: () => undefined,
      };
    }
    createPeriodicWave(): Record<string, unknown> {
      return {};
    }
  }
  target.AudioContext = FakeAudioContext;
  target.webkitAudioContext = FakeAudioContext;
  const nodeConstructor = (create: string) =>
    function (context: Record<string, () => Record<string, unknown>>, options: Record<string, unknown> = {}) {
      const created = context[create]();
      for (const [key, value] of Object.entries(options)) {
        const existing = created[key];
        if (existing && typeof existing === 'object' && 'value' in existing)
          (existing as Param).value = value as number;
        else created[key] = value;
      }
      return created;
    };
  for (const [name, create] of [
    ['OscillatorNode', 'createOscillator'],
    ['AudioBufferSourceNode', 'createBufferSource'],
    ['ConstantSourceNode', 'createConstantSource'],
    ['GainNode', 'createGain'],
    ['BiquadFilterNode', 'createBiquadFilter'],
    ['DynamicsCompressorNode', 'createDynamicsCompressor'],
    ['StereoPannerNode', 'createStereoPanner'],
    ['DelayNode', 'createDelay'],
  ])
    target[name] = nodeConstructor(create);

  // The position watch: calls are recorded and passed through to the real ones.
  const geolocation = navigator.geolocation;
  if (geolocation) {
    const watch = geolocation.watchPosition.bind(geolocation);
    const clear = geolocation.clearWatch.bind(geolocation);
    geolocation.watchPosition = (success, error, options) => {
      const id = watch(success, error ?? undefined, options);
      record.watchCalls += 1;
      record.activeWatches.push(id);
      return id;
    };
    geolocation.clearWatch = (id) => {
      record.clearCalls += 1;
      record.activeWatches = record.activeWatches.filter((active) => active !== id);
      clear(id);
    };
  }

  // Live regions: every text written into a polite region or an alert.
  const note = (list: string[], selector: string) => {
    for (const element of Array.from(document.querySelectorAll(selector))) {
      const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text && list[list.length - 1] !== text) list.push(text);
    }
  };
  new MutationObserver(() => {
    note(record.polite, '[aria-live="polite"]');
    note(record.alerts, '[role="alert"]');
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

async function pageRecord(page: Page): Promise<PageRecord> {
  return page.evaluate(() => structuredClone((window as unknown as { __e2e: PageRecord }).__e2e));
}

/** Number of sounds played: source starts closer than 1 s to each other are one sound. */
async function plays(page: Page): Promise<number> {
  const { starts } = await pageRecord(page);
  let count = 0;
  let last = -Infinity;
  for (const start of [...starts].sort((a, b) => a - b)) {
    if (start - last >= 1000) count += 1;
    last = start;
  }
  return count;
}

async function notifications(page: Page): Promise<NotificationRecord[]> {
  return (await pageRecord(page)).notifications;
}

/** Clicks the recorded system notification as the user would. */
async function clickNotification(page: Page, index = 0): Promise<void> {
  await page.evaluate((i) => {
    const instance = (
      window as unknown as {
        __e2eNotifications: (EventTarget & { onclick?: unknown })[];
      }
    ).__e2eNotifications[i];
    const event = new Event('click');
    instance.dispatchEvent(event);
    if (typeof instance.onclick === 'function') (instance.onclick as (event: Event) => void).call(instance, event);
  }, index);
}

async function expectPolite(page: Page, text: string): Promise<void> {
  await expect
    .poll(async () => (await pageRecord(page)).polite, {
      message: `polite text "${text}"`,
    })
    .toContain(text);
}

// Set-up.

interface Pinned {
  /** Status answers by trip id; a test may change them while it runs. Unknown trips get a 503. */
  statuses: Record<string, StatusAnswer>;
  /** Walking minutes of the planning answer; `null` = too far to walk; `fail` = 503. */
  walk: number | null | 'fail';
  planning: URL[];
  statusRequests: URL[];
}

interface SetUpOptions {
  time?: string;
  notification?: NotificationPermission;
  /** The answer of `Notification.requestPermission()`; defaults to `notification`. */
  answer?: NotificationPermission;
  /** The Notification constructor throws (as on Android browsers). */
  throws?: boolean;
  location?: 'granted' | 'denied';
  position?: { latitude: number; longitude: number };
}

const UNAVAILABLE = {
  detail: 'The timetable is not available right now.',
  detail_code: 'hopwatch.timetable_unavailable',
  detail_params: {},
  field_errors: {},
};

/** Grants the permissions of the test, installs the stubs and the clock, and pins the API answers for every tab. */
async function setUp(context: BrowserContext, options: SetUpOptions = {}): Promise<Pinned> {
  const notification = options.notification ?? 'granted';
  const permissions: string[] = [];
  if (options.location !== 'denied') permissions.push('geolocation');
  if (notification === 'granted') permissions.push('notifications');
  await context.clearPermissions();
  await context.grantPermissions(permissions);
  await context.setGeolocation(options.position ?? REMINDER_POSITION);
  await context.addInitScript(installStubs, {
    permission: notification,
    answer: options.answer ?? notification,
    throws: !!options.throws,
  } satisfies StubConfig);
  await context.clock.install({ time: new Date(options.time ?? NOW) });

  const pinned: Pinned = {
    statuses: { [TRIP]: onTime(), [SECOND_TRIP]: onTime(secondRide()) },
    walk: 6,
    planning: [],
    statusRequests: [],
  };
  const connections: Record<string, () => Journeys> = {
    [STOPS.ljubljana.id]: () => journeysAnswer(firstConnection(), secondConnection()),
    [STOPS.kranj.id]: () => journeysAnswer(swappedConnection()),
  };
  await context.route(
    (url) => url.pathname === '/api/v1/journeys',
    async (route: Route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.has('from_lat')) {
        pinned.planning.push(url);
        if (pinned.walk === 'fail') return route.fulfill({ status: 503, json: UNAVAILABLE });
        const walk = pinned.walk === null ? null : walkItinerary(pinned.walk);
        return route.fulfill({ json: { ...journeysAnswer(), walk } });
      }
      const answer = connections[url.searchParams.get('from_stop_id') ?? ''];
      return route.fulfill({ json: answer ? answer() : journeysAnswer() });
    },
  );
  await context.route(
    (url) => STATUS_PATH.test(url.pathname),
    async (route: Route) => {
      const url = new URL(route.request().url());
      pinned.statusRequests.push(url);
      const answer = pinned.statuses[decodeURIComponent(STATUS_PATH.exec(url.pathname)![1])];
      if (answer === undefined) return route.fulfill({ status: 503, json: UNAVAILABLE });
      if ('http' in answer) return route.fulfill({ status: answer.http, json: answer.body });
      return route.fulfill({ json: answer });
    },
  );
  await context.route(
    (url) => url.pathname === '/api/v1/departures',
    (route: Route) => route.fulfill({ json: [] }),
  );
  return pinned;
}

/** Moves the fake clock forward to `iso`, firing the timers that are due. */
async function advanceTo(page: Page, iso: string): Promise<void> {
  const now = await page.evaluate(() => Date.now());
  const targetTime = Date.parse(iso);
  if (targetTime > now) await page.clock.fastForward(targetTime - now);
}

/** `hhmm` and seconds on 1 December 2026 in Ljubljana. */
function atSeconds(hhmm: string, seconds: number): string {
  return `2026-12-01T${hhmm}:${String(seconds).padStart(2, '0')}+01:00`;
}

// Stored reminders (criteria 0.1 and 1.1).

interface StoredReminder {
  id: string;
  source: { kind: 'route'; routeId: string } | { kind: 'journey'; journeyId: string; rideId: string };
  tripId: string;
  mode: string;
  line: string | null;
  boarding: {
    id: string | null;
    name: string;
    lat: number;
    lon: number;
    timeZone: string | null;
  };
  scheduledDeparture: string;
  notifiedAt: string | null;
  minutesBefore: number;
  reservePercent: number;
  useLocation: boolean;
  loudAlarm: boolean;
  sound: 'chime' | 'bell' | 'beeps';
}

function reminder(values: Partial<StoredReminder> = {}): StoredReminder {
  return {
    id: 'e2e-reminder-2418',
    source: { kind: 'route', routeId: R6.id },
    tripId: TRIP,
    mode: 'rail',
    line: 'LPV 2418',
    boarding: {
      id: STOPS.ljubljana.id,
      name: 'Ljubljana',
      lat: STOPS.ljubljana.lat,
      lon: STOPS.ljubljana.lon,
      timeZone: ZONE,
    },
    scheduledDeparture: DEPARTURE,
    notifiedAt: null,
    minutesBefore: 3,
    reservePercent: 20,
    useLocation: false,
    loudAlarm: false,
    sound: 'chime',
    ...values,
  };
}

function secondReminder(values: Partial<StoredReminder> = {}): StoredReminder {
  return reminder({
    id: 'e2e-reminder-2420',
    tripId: SECOND_TRIP,
    line: 'LPV 2420',
    scheduledDeparture: SECOND_DEPARTURE,
    ...values,
  });
}

function remindersValue(reminders: StoredReminder[], version = 1): string {
  return JSON.stringify({ version, reminders });
}

async function storedRemindersRaw(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), REMINDERS_KEY);
}

async function storedReminders(page: Page): Promise<StoredReminder[]> {
  const raw = await storedRemindersRaw(page);
  return raw === null ? [] : (JSON.parse(raw) as { reminders: StoredReminder[] }).reminders;
}

/** Writes the stored reminders of the device and reloads the page, without a user activation afterwards. */
async function storeAndReload(page: Page, value: string): Promise<void> {
  await page.evaluate(([key, raw]) => window.localStorage.setItem(key, raw), [REMINDERS_KEY, value] as const);
  await page.reload();
}

// Page helpers.

async function openCards(page: Page, experience: Experience = 'Lively'): Promise<Locator> {
  await seedRoutes(page, [R6]);
  if (experience === 'Lively') await openStart(page);
  else {
    await page.goto('/');
    await chooseExperience(page, experience);
    await openForm(page);
  }
  const region = card(page, CARD);
  await expect(connectionsList(region)).toBeVisible();
  return region;
}

/** Shows the cards again after a navigation inside the app. */
async function backToCards(page: Page): Promise<Locator> {
  await navigateTo(page, 'Departures');
  await openForm(page);
  const region = card(page, CARD);
  await expect(connectionsList(region)).toBeVisible();
  return region;
}

function bell(scope: Page | Locator, name = BELL): Locator {
  return scope.getByRole('button', { name, exact: true });
}

function heading2(scope: Locator, name: string): Locator {
  return scope.getByRole('heading', { level: 2, name, exact: true });
}

function reminderDialog(page: Page): Locator {
  return dialog(page, DIALOG);
}

function checkbox(scope: Locator, name: string): Locator {
  return scope.getByRole('checkbox', { name, exact: true });
}

function spinbutton(scope: Locator, name: string): Locator {
  return scope.getByRole('spinbutton', { name, exact: true });
}

function soundField(scope: Locator): Locator {
  return scope.getByRole('combobox', { name: 'Alarm sound', exact: true });
}

function bannerHost(page: Page): Locator {
  return region(page, BANNERS);
}

function banner(page: Page, label = BANNER_LABEL): Locator {
  return bannerHost(page).getByLabel(label, { exact: true });
}

function settingsGroup(page: Page): Locator {
  return page.getByRole('group', { name: 'Get moving reminders', exact: true });
}

function locationNotice(count: number): string {
  return `Hopwatch is using your location for ${count} ${count === 1 ? 'reminder' : 'reminders'}.`;
}

interface Choice {
  remind?: boolean;
  location?: boolean;
  loud?: boolean;
  minutesBefore?: string;
  reserve?: string;
}

async function openReminder(page: Page, opener: Locator): Promise<Locator> {
  await opener.click();
  const form = reminderDialog(page);
  await expect(form).toBeVisible();
  return form;
}

/** Opens the bell's dialog, applies the choice and saves. */
async function setReminder(page: Page, opener: Locator, choice: Choice = {}): Promise<void> {
  const form = await openReminder(page, opener);
  if (choice.remind !== undefined) await checkbox(form, 'Remind me').setChecked(choice.remind);
  if (choice.minutesBefore !== undefined) await spinbutton(form, MINUTES).fill(choice.minutesBefore);
  if (choice.reserve !== undefined) await spinbutton(form, RESERVE).fill(choice.reserve);
  if (choice.location !== undefined) await checkbox(form, 'Use my location').setChecked(choice.location);
  if (choice.loud !== undefined) await checkbox(form, 'Loud alarm').setChecked(choice.loud);
  await button(form, 'Save').click();
  await expect(form).toBeHidden();
}

/** Opens the start page in another tab of the context; the device already has the experience and the routes. */
async function openOtherTab(context: BrowserContext): Promise<Page> {
  const other = await context.newPage();
  await other.goto('/');
  const choose = other.getByRole('dialog', { name: 'Choose your experience' });
  await expect(other.getByRole('heading', { name: 'Departures', exact: true }).or(choose).first()).toBeVisible();
  if (await choose.isVisible()) await chooseExperience(other);
  await openForm(other);
  return other;
}

/** The planning requests for the time to the boarding stop. */
function planningTo(pinned: Pinned, stopId = STOPS.ljubljana.id): URL[] {
  return pinned.planning.filter(
    (url) => url.searchParams.get('to_stop_id') === stopId && url.searchParams.get('arrive_by') === 'true',
  );
}

// Scenarios.

test.describe('bell and dialog on a route card', () => {
  test('the bell follows the first connection, the dialog has the defaults, Save sets off from the walk', async ({
    page,
    context,
  }) => {
    const pinned = await setUp(context);
    const region = await openCards(page);
    const items = connectionsList(region).getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(bell(items.first())).toBeVisible();
    await expect(bell(region, SECOND_BELL), 'a later connection without a reminder has no bell').toHaveCount(0);
    expect(await precedes(items.first().getByRole('button').first(), bell(items.first()))).toBe(true);
    await expect(bell(region)).toHaveAccessibleDescription('');
    expect((await pageRecord(page)).watchCalls, 'no position watch before a reminder').toBe(0);
    await expectNoSeriousViolations(page);

    const form = await openReminder(page, bell(region));
    await expect(heading2(form, DIALOG)).toBeVisible();
    await expect(form).toHaveAccessibleDescription(new RegExp(`^${RIDE} from Ljubljana at 08:30`, 'u'));
    await expect(checkbox(form, 'Remind me')).toBeFocused();
    await expect(checkbox(form, 'Remind me')).toBeChecked();
    await expect(spinbutton(form, MINUTES)).toHaveValue('3');
    await expect(spinbutton(form, RESERVE)).toHaveValue('20');
    await expect(checkbox(form, 'Use my location')).not.toBeChecked();
    await expect(checkbox(form, 'Loud alarm')).not.toBeChecked();
    await expect.poll(() => stopFieldText(soundField(form))).toContain('Chime');
    await expect(button(form, 'Play sound')).toBeVisible();
    await expect(button(form, 'Cancel')).toBeVisible();
    await expect(form.getByText(OPEN_ONLY, { exact: true })).toBeVisible();
    await expect(form.getByRole('button', { name: CLOCK_APP })).toHaveCount(0);
    await expect(form.getByText(CLOCK_APP)).toHaveCount(0);

    await checkbox(form, 'Use my location').check();
    await button(form, 'Save').click();
    await expect(form).toBeHidden();
    await expect(bell(region)).toBeFocused();
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:19');
    await expectPolite(page, ON);
    await expect.poll(async () => (await pageRecord(page)).watchCalls).toBeGreaterThan(0);
    await expect.poll(() => planningTo(pinned).length).toBe(1);
    const planning = planningTo(pinned)[0];
    expect(planning.searchParams.get('from_lat')).toBe('46.062');
    expect(planning.searchParams.get('from_lon')).toBe('14.513');
    expect(Date.parse(planning.searchParams.get('time')!)).toBe(Date.parse(DEPARTURE));
    expect(planning.searchParams.get('time')).toMatch(/\+01:00$/u);

    const raw = JSON.parse((await storedRemindersRaw(page))!) as {
      version: number;
      reminders: StoredReminder[];
    };
    expect(raw.version).toBe(1);
    expect(raw.reminders).toHaveLength(1);
    expect(raw.reminders[0]).toMatchObject({
      source: { kind: 'route', routeId: R6.id },
      tripId: TRIP,
      mode: 'rail',
      line: 'LPV 2418',
      boarding: { id: STOPS.ljubljana.id, name: 'Ljubljana' },
      notifiedAt: null,
      minutesBefore: 3,
      reservePercent: 20,
      useLocation: true,
      loudAlarm: false,
      sound: 'chime',
    });
    expect(Date.parse(raw.reminders[0].scheduledDeparture)).toBe(Date.parse(DEPARTURE));

    const reopened = await openReminder(page, bell(region));
    await expect(reopened.getByText('Set off at 08:19: 6 min to the stop, 2 min reserve, 3 min before.')).toBeVisible();
    await expect(reopened.getByText(locationNotice(1), { exact: true })).toBeVisible();
    await expect(button(reopened, 'Stop using my location')).toBeVisible();
    await expectNoSeriousViolations(page);
  });

  test('the dialog validates its numbers and disables them while off; Cancel and Escape keep the reminder', async ({
    page,
    context,
  }) => {
    await setUp(context);
    const region = await openCards(page);
    const form = await openReminder(page, bell(region));
    const minutes = spinbutton(form, MINUTES);
    const reserve = spinbutton(form, RESERVE);

    await minutes.fill('');
    await button(form, 'Save').click();
    await expect(form).toBeVisible();
    await expect(form.getByText(MINUTES_INVALID, { exact: true })).toBeVisible();
    await expect(minutes).toBeFocused();
    await expectNoSeriousViolations(page);
    for (const value of ['2.5', '61', '-1']) {
      await minutes.fill(value);
      await minutes.press('Tab');
      await expect(form.getByText(MINUTES_INVALID, { exact: true }), value).toBeVisible();
    }
    await minutes.fill('3');
    await expect(form.getByText(MINUTES_INVALID, { exact: true })).toHaveCount(0);
    await reserve.fill('101');
    await reserve.press('Tab');
    await expect(form.getByText(RESERVE_INVALID, { exact: true })).toBeVisible();
    await button(form, 'Save').click();
    await expect(reserve).toBeFocused();
    await reserve.fill('20');
    await expect(form.getByText(RESERVE_INVALID, { exact: true })).toHaveCount(0);

    await checkbox(form, 'Remind me').uncheck();
    for (const control of [minutes, reserve, checkbox(form, 'Use my location'), checkbox(form, 'Loud alarm')])
      await expect(control).toBeDisabled();
    await expect(soundField(form)).toBeDisabled();
    await expectNoSeriousViolations(page);
    await checkbox(form, 'Remind me').check();
    await expect(minutes).toBeEnabled();
    await button(form, 'Save').click();
    await expect(form).toBeHidden();
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');

    await openReminder(page, bell(region));
    await expect(form.getByText('Set off at 08:27: 3 min before the departure.')).toBeVisible();
    await expect(
      form.getByText('Your location is off for this reminder.', {
        exact: true,
      }),
    ).toBeVisible();
    await minutes.fill('10');
    await button(form, 'Cancel').click();
    await expect(form).toBeHidden();
    await expect(bell(region)).toBeFocused();
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');

    await openReminder(page, bell(region));
    await minutes.fill('10');
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
    await expect(bell(region)).toBeFocused();
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');
    expect((await storedReminders(page))[0].minutesBefore).toBe(3);
  });

  test('Save with "Remind me" unchecked turns the reminder off and announces it', async ({ page, context }) => {
    await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region));
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');

    await setReminder(page, bell(region), { remind: false });
    await expect(bell(region)).toBeFocused();
    await expect(bell(region)).toHaveAccessibleDescription('');
    await expectPolite(page, OFF);
    expect(await storedReminders(page)).toEqual([]);
    await expectNoSeriousViolations(page);
  });

  test('the minutes before and the reserve change the set-off time (walk 25 min, 50 %, 5 min before)', async ({
    page,
    context,
  }) => {
    const pinned = await setUp(context, { time: at('07:30') });
    pinned.walk = 25;
    const region = await openCards(page);
    await setReminder(page, bell(region), {
      location: true,
      minutesBefore: '5',
      reserve: '50',
    });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 07:47');
    const form = await openReminder(page, bell(region));
    await expect(form.getByText('Set off at 07:47: 25 min to the stop, 13 min reserve, 5 min before.')).toBeVisible();
  });

  test('a failed planning request estimates the walk from the distance', async ({ page, context }) => {
    const pinned = await setUp(context);
    pinned.walk = 'fail';
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:17');
    const form = await openReminder(page, bell(region));
    await expect(
      form.getByText('Set off at 08:17: about 8 min to the stop, 2 min reserve, 3 min before.'),
    ).toBeVisible();
  });

  test('a walk over 60 minutes counts only the minutes before and says it is too far', async ({ page, context }) => {
    const pinned = await setUp(context);
    pinned.walk = null;
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27, too far to walk to the stop');
    const form = await openReminder(page, bell(region));
    await expect(form.getByText('Set off at 08:27: 3 min before the departure.')).toBeVisible();
    await expect(form.getByText('Too far to walk to the stop.', { exact: true })).toBeVisible();
  });

  test('at the stop the walk is 0 minutes and nothing is planned', async ({ page, context }) => {
    const pinned = await setUp(context, {
      position: {
        latitude: FIXTURE_STOPS.ljubljana.lat,
        longitude: FIXTURE_STOPS.ljubljana.lon,
      },
    });
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');
    const form = await openReminder(page, bell(region));
    await expect(form.getByText('Set off at 08:27: you are at the stop, 3 min before the departure.')).toBeVisible();
    expect(planningTo(pinned)).toEqual([]);
  });

  test('without the location permission the reminder counts only the minutes before', async ({ page, context }) => {
    const pinned = await setUp(context, { location: 'denied' });
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    const form = await openReminder(page, bell(region));
    await expect(form.getByText('Your location is not available.', { exact: true })).toBeVisible();
    await expect(form.getByText('Set off at 08:27: 3 min before the departure.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');
    expect(planningTo(pinned)).toEqual([]);
  });

  test('"Swap direction" shows the other connections without a reminder; the reminder stays and notifies', async ({
    page,
    context,
  }) => {
    await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region));
    await region.getByRole('button', { name: 'Swap direction', exact: true }).click();
    const swapped = card(page, 'Kranj to Ljubljana');
    const swappedBell = bell(swapped, 'Get moving reminder for Train LPV 2419 from Kranj at 08:40');
    await expect(swappedBell).toBeVisible();
    await expect(swappedBell).toHaveAccessibleDescription('');
    expect(await storedReminders(page)).toHaveLength(1);

    await advanceTo(page, atSeconds('08:27', 2));
    await expect.poll(async () => (await notifications(page)).length).toBe(1);
  });
});

test.describe('set-off notification', () => {
  test('with permission granted a system notification comes at the set-off time, without a banner or sound', async ({
    page,
    context,
  }) => {
    await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:19');

    await advanceTo(page, atSeconds('08:18', 50));
    await page.clock.runFor(1000);
    expect(await notifications(page), 'nothing before the set-off time').toEqual([]);
    await advanceTo(page, atSeconds('08:19', 1));
    await expect.poll(async () => (await notifications(page)).length).toBe(1);
    const [shown] = await notifications(page);
    expect(shown.title).toBe(TITLE);
    expect(shown.body).toBe(BODY);
    expect(shown.tag).toMatch(/^hopwatch-reminder-.+/u);
    expect(shown.requireInteraction).toBe(false);
    await expect(bannerHost(page)).toHaveCount(0);
    expect(await plays(page), 'a notification without loud alarm plays no sound').toBe(0);
    await expect(bell(region)).toHaveAccessibleDescription(NOTIFIED);
    await expectPolite(page, `${TITLE}. ${BODY}`);
    expect((await storedReminders(page))[0].notifiedAt).not.toBeNull();

    await page.clock.runFor(60_000);
    expect(await notifications(page), 'a reminder notifies once').toHaveLength(1);
  });

  test('with notifications denied a banner, the alert and one sound come; "Dismiss" removes it', async ({
    page,
    context,
  }) => {
    await setUp(context, { notification: 'denied' });
    const region = await openCards(page);
    const form = await openReminder(page, bell(region));
    await expect(form.getByText(BLOCKED, { exact: true })).toBeVisible();
    await checkbox(form, 'Use my location').check();
    await button(form, 'Save').click();
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:19');
    await expect(bannerHost(page)).toHaveCount(0);

    await advanceTo(page, atSeconds('08:19', 1));
    const item = banner(page);
    await expect(item).toBeVisible();
    await expect(item.getByText(BANNER_TEXT, { exact: true })).toBeVisible();
    await expect(bannerHost(page).getByRole('list').getByRole('listitem')).toHaveCount(1);
    await expect(page.getByRole('alert').filter({ hasText: BANNER_TEXT })).toHaveCount(1);
    await expect.poll(async () => (await pageRecord(page)).alerts).toContain(BANNER_TEXT);
    expect(await notifications(page)).toEqual([]);
    await expect.poll(() => plays(page)).toBe(1);
    await page.clock.runFor(10_000);
    expect(await plays(page), 'without loud alarm the sound plays once').toBe(1);
    await expect(button(item, 'Stop alarm')).toHaveCount(0);
    await expect(bell(region)).toHaveAccessibleDescription(NOTIFIED);
    await expectNoSeriousViolations(page);

    await button(item, 'Dismiss').click();
    await expect(bannerHost(page)).toHaveCount(0);
    await expect(page.locator('#main-content')).toBeFocused();
  });

  test('with permission not yet asked, Save asks once and the answer decides the channel later', async ({
    page,
    context,
  }) => {
    await setUp(context, { notification: 'default', answer: 'denied' });
    const region = await openCards(page);
    await setReminder(page, bell(region));
    expect((await pageRecord(page)).permissionRequests).toBe(1);
    const form = await openReminder(page, bell(region));
    await expect(form.getByText(BLOCKED, { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    await advanceTo(page, atSeconds('08:27', 1));
    await expect(banner(page)).toBeVisible();
    expect(await notifications(page)).toEqual([]);
  });

  test('when the browser refuses to construct a notification the banner is used and the dialog says so', async ({
    page,
    context,
  }) => {
    await setUp(context, { throws: true });
    const region = await openCards(page);
    await setReminder(page, bell(region));
    await advanceTo(page, atSeconds('08:27', 1));
    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).toContainText(`Time to get moving: ${RIDE} leaves Ljubljana at 08:30, platform 2.`);
    const form = await openReminder(page, bell(region));
    await expect(form.getByText(PAGE_ONLY, { exact: true })).toBeVisible();
  });

  test('a reminder saved after its set-off time notifies at once', async ({ page, context }) => {
    await setUp(context, { time: at('08:28') });
    const region = await openCards(page);
    await setReminder(page, bell(region));
    await page.clock.runFor(1000);
    await expect.poll(async () => (await notifications(page)).length).toBe(1);
    await expect(bell(region)).toHaveAccessibleDescription(NOTIFIED);
  });
});

test.describe('loud alarm', () => {
  test('repeats every 3 s until "Stop alarm", which leaves focus on "Dismiss"', async ({ page, context }) => {
    await setUp(context, { notification: 'denied' });
    const region = await openCards(page);
    await setReminder(page, bell(region), { loud: true });
    await advanceTo(page, atSeconds('08:27', 1));
    const item = banner(page);
    await expect(button(item, 'Stop alarm')).toBeVisible();
    await expect.poll(() => plays(page)).toBe(1);
    await page.clock.runFor(3000);
    await expect.poll(() => plays(page)).toBe(2);
    await page.clock.runFor(3000);
    await expect.poll(() => plays(page)).toBe(3);

    await button(item, 'Stop alarm').click();
    await expect(button(item, 'Dismiss')).toBeFocused();
    await expect(button(item, 'Stop alarm')).toHaveCount(0);
    const stopped = await plays(page);
    await page.clock.runFor(9000);
    expect(await plays(page), 'no sound after "Stop alarm"').toBe(stopped);
    await expect(item).toBeVisible();
  });

  test('Escape on the page stops a sounding alarm and keeps focus', async ({ page, context }) => {
    await setUp(context, { notification: 'denied' });
    const region = await openCards(page);
    await setReminder(page, bell(region), { loud: true });
    await advanceTo(page, atSeconds('08:27', 1));
    await expect(button(banner(page), 'Stop alarm')).toBeVisible();
    await page.clock.runFor(3000);
    await expect.poll(() => plays(page)).toBeGreaterThanOrEqual(2);

    const swap = region.getByRole('button', {
      name: 'Swap direction',
      exact: true,
    });
    await swap.focus();
    await page.keyboard.press('Escape');
    await expect(swap).toBeFocused();
    await expect(button(banner(page), 'Stop alarm')).toHaveCount(0);
    const stopped = await plays(page);
    await page.clock.runFor(9000);
    expect(await plays(page)).toBe(stopped);
  });

  test('with a system notification it also shows a banner and stops on its own after 60 s', async ({
    page,
    context,
  }) => {
    await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region), { loud: true });
    await advanceTo(page, atSeconds('08:27', 1));
    await expect.poll(async () => (await notifications(page)).length).toBe(1);
    expect((await notifications(page))[0].requireInteraction).toBe(true);
    await expect(button(banner(page), 'Stop alarm')).toBeVisible();
    await page.clock.runFor(70_000);
    const total = await plays(page);
    expect(total, 'one play every 3 s for at most 60 s').toBeGreaterThanOrEqual(19);
    expect(total).toBeLessThanOrEqual(21);
    await page.clock.runFor(9000);
    expect(await plays(page), 'the alarm stops after 60 s').toBe(total);
  });

  test('clicking the system notification stops its alarm, closes it and opens the start page', async ({
    page,
    context,
  }) => {
    await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region), { loud: true });
    await navigateTo(page, 'Settings');
    await advanceTo(page, atSeconds('08:27', 1));
    await expect.poll(async () => (await notifications(page)).length).toBe(1);
    await page.clock.runFor(3000);
    await expect.poll(() => plays(page)).toBeGreaterThanOrEqual(2);

    await clickNotification(page);
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    await expect.poll(async () => (await notifications(page))[0].closed).toBeGreaterThan(0);
    const stopped = await plays(page);
    await page.clock.runFor(9000);
    expect(await plays(page)).toBe(stopped);
  });
});

test.describe('rescheduling', () => {
  test('a delay of +4 min moves the set-off to 08:23, announces it and is in the notification', async ({
    page,
    context,
  }) => {
    const pinned = await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:19');
    const planned = planningTo(pinned).length;

    pinned.statuses[TRIP] = rideStatus(firstRide(), 'upcoming', { delay: 4 });
    await page.clock.runFor(31_000);
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:23');
    await expectPolite(page, `Set off now at 08:23 for ${RIDE} from Ljubljana.`);
    expect(planningTo(pinned).length, 'a delay needs no new planning request').toBe(planned);
    const form = await openReminder(page, bell(region));
    await expect(form).toHaveAccessibleDescription(new RegExp(`^${RIDE} from Ljubljana at 08:34 \\(\\+4 min\\)`, 'u'));
    await expect(form.getByText('Set off at 08:23: 6 min to the stop, 2 min reserve, 3 min before.')).toBeVisible();
    await page.keyboard.press('Escape');

    await advanceTo(page, atSeconds('08:22', 50));
    expect(await notifications(page)).toEqual([]);
    await advanceTo(page, atSeconds('08:23', 1));
    await expect.poll(async () => (await notifications(page)).length).toBe(1);
    expect((await notifications(page))[0].body).toBe(
      `${RIDE} leaves Ljubljana at 08:34 (+4 min), platform 2. 6 min to the stop.`,
    );
  });

  test('a move of about 150 m plans the walk again, a move of 50 m does not', async ({ page, context }) => {
    const pinned = await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:19');
    expect(planningTo(pinned)).toHaveLength(1);

    await page.clock.runFor(61_000);
    await context.setGeolocation({
      latitude: REMINDER_POSITION.latitude + 0.00045,
      longitude: 14.5129,
    });
    await page.clock.runFor(2000);
    expect(planningTo(pinned), 'a 50 m move plans nothing').toHaveLength(1);

    pinned.walk = 3;
    await context.setGeolocation({
      latitude: REMINDER_POSITION.latitude - 0.00135,
      longitude: 14.5129,
    });
    await expect.poll(() => planningTo(pinned).length).toBe(2);
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:23');
  });

  test('"Use my location" off stops the watch and counts only the minutes before', async ({ page, context }) => {
    await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:19');
    await expect.poll(async () => (await pageRecord(page)).activeWatches.length).toBeGreaterThan(0);

    await setReminder(page, bell(region), { location: false });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');
    await expect.poll(async () => (await pageRecord(page)).activeWatches).toEqual([]);
    expect((await pageRecord(page)).clearCalls).toBeGreaterThan(0);
  });

  test('"Stop using my location" in Settings turns the location off for every reminder', async ({ page, context }) => {
    await setUp(context);
    await seedRoutes(page, [R6]);
    await page.goto('/');
    await chooseExperience(page);
    await storeAndReload(
      page,
      remindersValue([reminder({ useLocation: true }), secondReminder({ useLocation: true })]),
    );
    await openForm(page);
    const region = card(page, CARD);
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:19');
    await expect(
      bell(region, SECOND_BELL),
      'a later connection with a reminder has a bell',
    ).toHaveAccessibleDescription('Set off at 09:19');

    await navigateTo(page, 'Settings');
    const group = settingsGroup(page);
    await expect(group.getByText(locationNotice(2), { exact: true })).toBeVisible();
    await button(group, 'Stop using my location').click();
    await expect(group.getByText(locationNotice(2), { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await pageRecord(page)).activeWatches).toEqual([]);
    await expect
      .poll(async () => (await storedReminders(page)).map((saved) => saved.useLocation))
      .toEqual([false, false]);

    const cards = await backToCards(page);
    await expect(bell(cards)).toHaveAccessibleDescription('Set off at 08:27');
    await expect(bell(cards, SECOND_BELL)).toHaveAccessibleDescription('Set off at 09:27');
  });

  test('before the location window the position is not read; from D − M − 120 min it is', async ({ page, context }) => {
    const pinned = await setUp(context, { time: at('06:00') });
    const region = await openCards(page);
    await setReminder(page, bell(region), { location: true });
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');
    const form = await openReminder(page, bell(region));
    await expect(form.getByText('Set off at 08:27: 3 min before the departure.')).toBeVisible();
    await expect(
      form.getByText('Your location is used from 06:27 to work out the time to the stop.', { exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await page.clock.runFor(2000);
    expect((await pageRecord(page)).watchCalls, 'no watch before the window').toBe(0);
    expect(planningTo(pinned)).toEqual([]);

    await advanceTo(page, atSeconds('06:27', 1));
    await expect.poll(async () => (await pageRecord(page)).watchCalls).toBeGreaterThan(0);
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:19');
    expect(planningTo(pinned)).toHaveLength(1);
  });

  test('a cancelled ride is notified as cancelled and its reminder ends', async ({ page, context }) => {
    const pinned = await setUp(context);
    pinned.statuses[TRIP] = rideStatus(firstRide(), 'cancelled');
    const region = await openCards(page);
    await setReminder(page, bell(region));
    await expect.poll(async () => (await notifications(page)).length).toBe(1);
    const [shown] = await notifications(page);
    expect(shown.title).toBe('Ride cancelled');
    expect(shown.body).toBe(`${RIDE} from Ljubljana at 08:30 is cancelled.`);
    await expect(bell(region)).toHaveAccessibleDescription('');
    await expect.poll(() => storedReminders(page)).toEqual([]);
  });

  test('a departed ride ends its reminder without a notification', async ({ page, context }) => {
    const pinned = await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region));
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');

    pinned.statuses[TRIP] = rideStatus(firstRide(), 'departed');
    await page.clock.runFor(31_000);
    await expect.poll(() => storedReminders(page)).toEqual([]);
    await expect(bell(region)).toHaveAccessibleDescription('');
    expect(await notifications(page)).toEqual([]);
    await expect(bannerHost(page)).toHaveCount(0);
  });

  test('removing the route from My routes removes its reminder', async ({ page, context }) => {
    await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region));
    expect(await storedReminders(page)).toHaveLength(1);

    await navigateTo(page, 'My routes');
    await page.getByRole('button', { name: 'Remove Commute', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Remove route?', exact: true })
      .getByRole('button', { name: 'Yes', exact: true })
      .click();
    await expect.poll(() => storedReminders(page)).toEqual([]);
    await advanceTo(page, atSeconds('08:27', 2));
    await page.clock.runFor(1000);
    expect(await notifications(page)).toEqual([]);
  });
});

test.describe('after a reload', () => {
  test('past the set-off time the banner comes at once; the sound waits for a press on the page', async ({
    page,
    context,
  }) => {
    await setUp(context, { time: at('08:28'), notification: 'default' });
    await seedRoutes(page, [R6]);
    await page.goto('/');
    await chooseExperience(page);
    await storeAndReload(page, remindersValue([reminder()]));
    const item = banner(page);
    await expect(item).toBeVisible();
    await expect(item.getByText(SOUND_BLOCKED, { exact: true })).toBeVisible();
    expect(await plays(page)).toBe(0);
    expect((await pageRecord(page)).permissionRequests, 'no permission prompt without a press').toBe(0);

    await page.getByRole('heading', { level: 2, name: 'My routes', exact: true }).click();
    await expect.poll(() => plays(page)).toBe(1);
    await expect(item.getByText(SOUND_BLOCKED, { exact: true })).toHaveCount(0);
  });

  test('past the departure a missed banner comes without a notification or sound, and the reminder ends', async ({
    page,
    context,
  }) => {
    const pinned = await setUp(context, { time: at('08:45') });
    pinned.statuses[TRIP] = rideStatus(firstRide(), 'departed');
    await seedRoutes(page, [R6]);
    await page.goto('/');
    await chooseExperience(page);
    await storeAndReload(page, remindersValue([reminder({ loudAlarm: true })]));
    const host = bannerHost(page);
    await expect(host.getByText(MISSED, { exact: true })).toBeVisible();
    await expect(host.getByRole('button', { name: 'Stop alarm', exact: true })).toHaveCount(0);
    await page.getByRole('heading', { level: 2, name: 'My routes', exact: true }).click();
    await page.clock.runFor(5000);
    expect(await plays(page)).toBe(0);
    expect(await notifications(page)).toEqual([]);
    await expect.poll(() => storedReminders(page)).toEqual([]);
    await expect(host.getByText(MISSED, { exact: true }), 'the banner stays until dismissed').toBeVisible();
  });

  test('60 minutes past the departure the reminder is removed silently', async ({ page, context }) => {
    await setUp(context, { time: at('09:31') });
    await seedRoutes(page, [R6]);
    await page.goto('/');
    await chooseExperience(page);
    await storeAndReload(page, remindersValue([reminder()]));
    await expect.poll(() => storedReminders(page)).toEqual([]);
    await page.clock.runFor(2000);
    await expect(bannerHost(page)).toHaveCount(0);
    expect(await notifications(page)).toEqual([]);
  });
});

test.describe('two tabs', () => {
  test('a reminder notifies in one tab only, and both bells say it is time to get moving', async ({
    page,
    context,
  }) => {
    await setUp(context);
    const region = await openCards(page);
    await setReminder(page, bell(region));
    const other = await openOtherTab(context);
    const otherCard = card(other, CARD);
    await expect(bell(otherCard)).toHaveAccessibleDescription('Set off at 08:27');

    await advanceTo(page, atSeconds('08:27', 2));
    await expect.poll(async () => (await notifications(page)).length + (await notifications(other)).length).toBe(1);
    await page.clock.runFor(3000);
    expect((await notifications(page)).length + (await notifications(other)).length).toBe(1);
    await expect(bell(region)).toHaveAccessibleDescription(NOTIFIED);
    await expect(bell(otherCard)).toHaveAccessibleDescription(NOTIFIED);
  });

  test('reminders of a newer version are shown and notified once, but cannot be changed', async ({ page, context }) => {
    await setUp(context, { time: at('08:20'), notification: 'denied' });
    await seedRoutes(page, [R6]);
    await page.goto('/');
    await chooseExperience(page);
    const value = remindersValue([reminder()], 2);
    await storeAndReload(page, value);
    await openForm(page);
    const region = card(page, CARD);
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:27');
    const form = await openReminder(page, bell(region));
    await expect(form.getByText(READ_ONLY, { exact: true })).toBeVisible();
    await expect(button(form, 'Save')).toBeDisabled();
    await page.keyboard.press('Escape');

    const other = await openOtherTab(context);
    await expect(bell(card(other, CARD))).toHaveAccessibleDescription('Set off at 08:27');

    await advanceTo(page, atSeconds('08:27', 2));
    const banners = async () =>
      (await bannerHost(page).getByRole('listitem').count()) + (await bannerHost(other).getByRole('listitem').count());
    await expect.poll(banners).toBe(1);
    await page.clock.runFor(3000);
    expect(await banners()).toBe(1);
    expect(await storedRemindersRaw(page), 'a newer version is never written').toBe(value);
  });
});

test.describe('journey rides', () => {
  /** Kranj 07:00 → Ljubljana 07:25 (Train LPV 2401, past), Ljubljana 08:30 → Kranj 08:55 (Train LPV 2418). */
  function dayTrip(): StoredJourneys {
    return storedJourneysValue([
      journey(
        'jg',
        'Kranj day trip',
        [
          stopStay('s1', 'kranj', { departure: at('07:00') }),
          stopStay('s2', 'ljubljana', {
            arrival: at('07:25'),
            departure: DEPARTURE,
          }),
          stopStay('s3', 'kranj', { arrival: at('08:55') }),
        ],
        [connection(pastRide()), connection(firstRide())],
      ),
    ]);
  }

  async function openDayTrip(page: Page, pinned: Pinned): Promise<void> {
    pinned.statuses[PAST_TRIP] = rideStatus(pastRide(), 'arrived');
    await seedJourneys(page, dayTrip());
    await page.goto('/journeys/jg');
    await chooseExperience(page);
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Kranj day trip',
        exact: true,
      }),
    ).toBeVisible();
  }

  test('future rides have a bell, past rides none; a click on the notification opens the journey', async ({
    page,
    context,
  }) => {
    const pinned = await setUp(context);
    await openDayTrip(page, pinned);
    const rideBell = bell(page);
    await expect(rideBell).toBeVisible();
    expect(await precedes(button(page, `Plan and realisation of ${RIDE}`), rideBell)).toBe(true);
    await expect(
      page.getByRole('button', {
        name: /^Get moving reminder for Train LPV 2401\b/u,
      }),
    ).toHaveCount(0);
    await expectNoSeriousViolations(page);

    await setReminder(page, rideBell);
    await expect(rideBell).toHaveAccessibleDescription('Set off at 08:27');
    expect((await storedReminders(page))[0]).toMatchObject({
      source: { kind: 'journey', journeyId: 'jg', rideId: 'r2' },
      tripId: TRIP,
      boarding: { id: STOPS.ljubljana.id, name: 'Ljubljana' },
    });
    await expectNoSeriousViolations(page);

    await navigateTo(page, 'Settings');
    await advanceTo(page, atSeconds('08:27', 2));
    await expect.poll(async () => (await notifications(page)).length).toBe(1);
    expect((await notifications(page))[0].body).toBe(`${RIDE} leaves Ljubljana at 08:30, platform 2.`);
    await clickNotification(page);
    await expect.poll(() => new URL(page.url()).pathname).toBe('/journeys/jg');
    await expect.poll(async () => (await notifications(page))[0].closed).toBeGreaterThan(0);
  });

  test('deleting the journey removes its reminders', async ({ page, context }) => {
    const pinned = await setUp(context);
    await openDayTrip(page, pinned);
    await setReminder(page, bell(page));
    expect(await storedReminders(page)).toHaveLength(1);
    await page.goto('/journeys');
    await button(page, 'Delete Kranj day trip').click();
    await button(dialog(page, 'Delete journey?'), 'Yes').click();
    await expect.poll(() => storedReminders(page)).toEqual([]);
  });
});

test.describe('Settings defaults', () => {
  test('the fieldset offers the defaults, stores valid changes, and new reminders start with them', async ({
    page,
    context,
  }) => {
    await setUp(context);
    await seedRoutes(page, [R6]);
    await page.goto('/settings');
    await chooseExperience(page);
    const group = settingsGroup(page);
    await expect(group).toBeVisible();
    await expect(group).toHaveAccessibleDescription(SETTINGS_HINT);
    expect(
      await precedes(
        page.getByRole('group', {
          name: 'Route cards on the start screen',
          exact: true,
        }),
        group,
      ),
    ).toBe(true);
    expect(await precedes(group, page.getByRole('group', { name: 'Favourite operators', exact: true }))).toBe(true);
    await expect(spinbutton(group, MINUTES)).toHaveValue('3');
    await expect(spinbutton(group, RESERVE)).toHaveValue('20');
    await expect(checkbox(group, 'Use my location')).not.toBeChecked();
    await expect(checkbox(group, 'Loud alarm')).not.toBeChecked();
    await expect.poll(() => stopFieldText(soundField(group))).toContain('Chime');
    await expect(checkbox(group, 'Remind me')).toHaveCount(0);
    await expect(page.getByRole('button', { name: CLOCK_APP })).toHaveCount(0);
    await expect(page.getByText(CLOCK_APP)).toHaveCount(0);
    await expect(group.getByText(locationNotice(1))).toHaveCount(0);
    await expectNoSeriousViolations(page);

    await button(group, 'Play sound').click();
    await expect.poll(() => plays(page)).toBe(1);
    await page.clock.runFor(10_000);
    expect(await plays(page), '"Play sound" plays once').toBe(1);

    await spinbutton(group, MINUTES).fill('5');
    await spinbutton(group, RESERVE).fill('50');
    await checkbox(group, 'Loud alarm').check();
    await chooseOption(page, soundField(group), /^Beeps$/u);
    await expect
      .poll(async () =>
        JSON.parse((await page.evaluate((key) => window.localStorage.getItem(key), DEFAULTS_KEY)) ?? '{}'),
      )
      .toMatchObject({
        version: 1,
        minutesBefore: 5,
        reservePercent: 50,
        useLocation: false,
        loudAlarm: true,
        sound: 'beeps',
      });

    await spinbutton(group, MINUTES).fill('61');
    await spinbutton(group, MINUTES).press('Tab');
    await expect(group.getByText(MINUTES_INVALID, { exact: true })).toBeVisible();
    await expectNoSeriousViolations(page);
    expect(
      JSON.parse((await page.evaluate((key) => window.localStorage.getItem(key), DEFAULTS_KEY))!).minutesBefore,
    ).toBe(5);

    await page.reload();
    await expect(spinbutton(settingsGroup(page), MINUTES)).toHaveValue('5');
    await expect(spinbutton(settingsGroup(page), RESERVE)).toHaveValue('50');
    await expect(checkbox(settingsGroup(page), 'Loud alarm')).toBeChecked();
    await expect.poll(() => stopFieldText(soundField(settingsGroup(page)))).toContain('Beeps');

    const region = await backToCards(page);
    const form = await openReminder(page, bell(region));
    await expect(spinbutton(form, MINUTES)).toHaveValue('5');
    await expect(spinbutton(form, RESERVE)).toHaveValue('50');
    await expect(checkbox(form, 'Loud alarm')).toBeChecked();
    await expect.poll(() => stopFieldText(soundField(form))).toContain('Beeps');
    await button(form, 'Save').click();
    await expect(bell(region)).toHaveAccessibleDescription('Set off at 08:25');

    // A change of the defaults leaves the existing reminder as it is.
    await navigateTo(page, 'Settings');
    await spinbutton(settingsGroup(page), MINUTES).fill('10');
    await expect
      .poll(async () =>
        JSON.parse((await page.evaluate((key) => window.localStorage.getItem(key), DEFAULTS_KEY)) ?? '{}'),
      )
      .toMatchObject({ minutesBefore: 10 });
    expect((await storedReminders(page))[0].minutesBefore).toBe(5);
  });
});

test.describe('keyboard and accessibility', () => {
  test('Tab reaches the bell after its connection, Enter opens the dialog, Tab stays in it, Escape returns', async ({
    page,
    context,
  }) => {
    await setUp(context);
    const region = await openCards(page);
    const item = connectionsList(region).getByRole('listitem').first();
    await tabTo(page, item.getByRole('button').first());
    await page.keyboard.press('Tab');
    await expect(bell(region)).toBeFocused();
    await page.keyboard.press('Enter');
    const form = reminderDialog(page);
    await expect(form).toBeVisible();
    await expect(checkbox(form, 'Remind me')).toBeFocused();
    for (let i = 0; i < 15; i += 1) {
      await page.keyboard.press('Tab');
      expect(
        await form.evaluate((element) => element.contains(document.activeElement)),
        `focus stays in the dialog after ${i + 1} Tab presses`,
      ).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
    await expect(bell(region)).toBeFocused();
  });

  test('"Stop alarm" and "Dismiss" are the first focusable elements after the main content target', async ({
    page,
    context,
  }) => {
    await setUp(context, { notification: 'denied' });
    const region = await openCards(page);
    await setReminder(page, bell(region), { loud: true });
    await advanceTo(page, atSeconds('08:27', 1));
    const item = banner(page);
    await expect(button(item, 'Stop alarm')).toBeVisible();
    expect(await precedes(bannerHost(page), region), 'the banners are at the top of the main content').toBe(true);
    await page.locator('#main-content').focus();
    await page.keyboard.press('Tab');
    await expect(button(item, 'Stop alarm')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button(item, 'Dismiss')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(button(item, 'Dismiss')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(bannerHost(page)).toHaveCount(0);
    await expect(page.locator('#main-content')).toBeFocused();
  });

  for (const [experience, size] of [
    ['Simple and large', 48],
    ['Lively', 24],
  ] as const) {
    test(`in "${experience}" the bell is at least ${size} × ${size} px and passes axe in both themes`, async ({
      page,
      context,
    }) => {
      await setUp(context, { notification: 'denied' });
      const region = await openCards(page, experience);
      const box = await bell(region).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(size);
      expect(box!.height).toBeGreaterThanOrEqual(size);
      await setReminder(page, bell(region));
      await advanceTo(page, atSeconds('08:27', 1));
      await expect(banner(page)).toBeVisible();
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator('.v-application')).toHaveClass(new RegExp(`\\bv-theme--${colorScheme}\\b`, 'u'));
        await expectNoSeriousViolations(page);
      }
    });
  }

  test('two stacked banners, newest first, pass axe', async ({ page, context }) => {
    await setUp(context, { time: at('08:26'), notification: 'denied' });
    await seedRoutes(page, [R6]);
    await page.goto('/');
    await chooseExperience(page);
    await storeAndReload(page, remindersValue([reminder(), secondReminder({ minutesBefore: 60 })]));
    await advanceTo(page, atSeconds('08:27', 2));
    await expect(banner(page)).toBeVisible();
    await advanceTo(page, atSeconds('08:30', 2));
    const items = bannerHost(page).getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(banner(page, SECOND_BANNER_LABEL)).toBeVisible();
    expect(await precedes(banner(page, SECOND_BANNER_LABEL), banner(page))).toBe(true);
    await expectNoSeriousViolations(page);
  });

  test('in Slovenian the bell, the dialog and its Save button are translated', async ({ page, context }) => {
    await setUp(context);
    await seedRoutes(page, [R6]);
    await page.goto('/settings');
    await chooseExperience(page);
    await chooseOption(
      page,
      page.getByRole('combobox', { name: 'Language', exact: true }),
      /^(Slovenian|Slovenščina)$/u,
    );
    await expect(page.locator('html')).toHaveAttribute('lang', /^sl/u);
    await expect(settingsGroup(page)).toHaveCount(0);
    await page.goto('/');
    await openForm(page);
    const slovenianBell = page.getByRole('button', { name: /^Opomnik za odhod/u }).first();
    await expect(slovenianBell).toBeVisible();
    await slovenianBell.click();
    const form = dialog(page, 'Opomnik za odhod');
    await expect(form).toBeVisible();
    await expect(button(form, 'Shrani')).toBeVisible();
    const rawKey = /\breminders\.[a-zA-Z.]+\b/u;
    expect(await form.innerText()).not.toMatch(rawKey);
    await expectNoSeriousViolations(page);
  });
});
