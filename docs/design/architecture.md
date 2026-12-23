# Architecture

Design of hop! and the reference for its implementation; not every part described here is implemented yet.

## Purpose

hop! shows public transport (trains, buses, later shared mobility) in real time on an OpenStreetMap map. It
fills the gap where operators hold real-time data but do not publish it: rider-shared vehicle positions and
sources read with the operator's permission provide delays that other journey planners do not show.

## Components

| Component | Repository | Licence | Role |
| --- | --- | --- | --- |
| Core (`hop`, Python) | `velis74/hop` | MIT | source adapter interface, open adapters, rider position matching, public API |
| App (Vue, Capacitor) | `velis74/hop` | MIT | app for the web, Android and iOS, native shell and build-time configuration |
| Routing engine | MOTIS (upstream) | MIT | timetables, journey planning, real-time updates |
| Release pipeline (`hop-app`) | `velis-doo/hop-app` (private) | proprietary | signing, store metadata, production configuration |
| Server (`hop-server`) | `velis-doo/hop-server` (private) | proprietary | adapters for sources used with permission, purchase receipts and supporter rights, update server, deployment |

The server package depends on the core and registers its adapters through Python entry points. The core finds
every installed adapter; only Velis d.o.o. servers have the server package installed. The adapter interface is
public API of the core and follows semantic versioning.

MOTIS reads three kinds of input:

- open feeds (GTFS, GTFS-RT, NeTEx, SIRI) of 24 European countries and Europe-wide operators, selected from the
  Transitous list;
- feeds that the server package's adapters produce from sources used with permission;
- the GTFS-RT feed that the core derives from rider-shared positions.

hop! runs its own MOTIS instance and does not use the public Transitous API.

The open feeds are listed in one manifest, `motis/feeds.json`: per dataset the tag (stop and trip ids carry it as
prefix), country, URLs of the static and real-time feeds, credentials, licence and attribution, and the regions that
include it. Everything else is generated from it (`scripts/motis_feeds.py`): the MOTIS configuration of a region, the
data source tables of `motis/README.md`, the About page list (`app/src/data-sources.json`) and the attribution of the
API description with the datasets whose delays are estimates (`hop/data_sources.json`). A feed is listed only when
its licence or terms allow reuse without an individual agreement; credentials of self-service accounts and free API
keys come from environment variables.

- Regions: `si` (Slovenia), `alps` (Slovenia and its neighbours with Germany, Switzerland and Europe-wide operators)
  and `eu` (every dataset). Timetables cover the whole region. The OSM extract (streets, addresses, walking routes)
  of `eu` covers Europe; the one of `alps` covers Slovenia, Croatia, Austria, Bavaria, Switzerland and north-eastern
  Italy. Stops outside the OSM area are routed by stop with straight-line footpaths.
- MOTIS imports no map tiles: the app's map uses OpenFreeMap tiles.
- One trip published by several datasets (a through train in the IJPP, Austrian and German feeds) is merged into
  one trip, and stops of different datasets within 100 m are linked. Agencies that another configured dataset also
  publishes are left out of a dataset (`drop_agencies`, applied by a generated MOTIS import script).
- A stop is one station: stops of different datasets within 100 m are one stop, whose id is the one of the dataset
  listed first in the manifest (datasets not in the manifest last); stops of one dataset stay apart. Stop search
  replaces each match by that stop (from the map stops within 100 m of it) and nearby stops list each station once,
  with the transport modes of all its stops. Saved stop ids therefore stay the same when datasets are added. A
  stop id of a dataset per timetable year (Austria, Switzerland) contains the year and is valid until the year ends. The
  dataset order is in `hop/data_sources.json`.
- Delays are `estimate` for datasets whose real-time feed predicts them from vehicle positions (`delays` in the
  manifest), otherwise `official`; the dataset is the one in the trip id, so a merged trip is labelled by the dataset
  MOTIS names it after.
- Ticket links come from the timetable (the IJPP GTFS ticketing extension, MOTIS `ticketUrls.web`). The link of a
  journey leg (boarding and exit stop known) is checked by the API before it is passed on: one GET without following
  redirects, 3 s timeout, a status below 400 is a working link; results are kept in memory for an hour per URL, and
  the links of one answer are checked concurrently. A failing link (status 400 or more, timeout, network error) is
  replaced by the start page of its ticket service (scheme, host and `/`), and its host is marked failing for
  10 minutes, during which its links get the start page without a check. A ride of `/trips/{trip_id}` (and its
  `/status`) carries the link of the whole trip from its first stop, so it gets the start page without a check. Only
  URLs from timetable answers are requested, never a URL from a request; a malformed link and a link to a host that is
  not public (single-label name, non-global IP address) are dropped.

### Repositories and distribution

- `velis74/hop` holds the whole working app: every screen, the native Capacitor shell (`android/`, `ios/`,
  without signing data) and its build-time configuration (API URL, app id, app name). Anyone can build and run the app
  from this repository against their own server.
- Planned in `velis74/hop`: the "Support this project" purchase screen and the build-time configuration of the
  in-app purchase product ids and the update server URL.
- `velis-doo/hop-app` (private) holds the release pipeline: signing, store metadata and the production
  configuration of the published app.
- `velis-doo/hop-server` (private) is planned to validate in-app purchase receipts, keep the supporter rights
  (with allowances) and run the self-hosted Capgo update server.
- Closed client code, where it is needed, is added at build time through an entry point of the app; the app loads
  no third-party plugins at run time.
- The MIT licence covers the code; the use of the name "hop!" and of the logo follows `TRADEMARKS.md`. The logo
  files (`app/src/assets/logo.svg` and the icons made from it) are excluded from the MIT grant, as `TRADEMARKS.md`
  states.

## Data layers

| Layer | Licence of the data | Available through |
| --- | --- | --- |
| Open sources | the source's licence (ODbL stays ODbL, CC BY keeps attribution) | app, public API |
| Rider-derived vehicle positions and delays | ODbL | app, public API |
| Sources used with permission | the terms of the permission | app; public API only where the permission allows redistribution |

Raw rider traces are never published. Data under a share-alike licence is stored apart from data used with
permission, so that combining them does not extend the share-alike obligation.

Requests for permission ask for redistribution through the public API, not only for display in the app.

## Rider-shared positions

- Sharing is one opt-in for the whole app, revocable in the settings at any time. The app works fully without
  it.
- Positions are sent only while the app is in the foreground. Apart from sharing and the nearest stop, the app reads
  the position only for a "Get moving" reminder (opt-in per reminder, revocable in its dialog and with "Stop using my
  location"), and only inside that reminder's location window; those positions reschedule the reminder, stay on the
  device, are sent only rounded to 3 decimals as the start of the walking request, and are never shared.
- The device matches its position to a vehicle (trip and stop sequence) and sends only the trip, the position
  and the time, without a user identity. The start and the end of a journey are not sent.
- With approximate location (Android coarse, iOS reduced accuracy) the app neither matches nor shares; the
  position only selects nearby stops.
- While sharing, the app shows which vehicle the position is shared for.
- A position off the vehicle's route or implying an impossible speed is rejected; a vehicle position is
  published when it is consistent across devices.
- Delays in the departures list, the rides of the journey list and ride details name their source: official, riders
  or estimate. The two lists name an estimate only to screen readers. Route cards, the departures board and the current
  ride show the delay without its source.
- An estimated delay can be too high: a late vehicle can make up a few minutes. It can also grow suddenly, e.g. on a
  single-track line. The shown expected time has no safety margin. A positive estimated delay at the boarding stop of
  ride details has a note saying so, the two lists add it to the screen reader text of a positive estimated delay, and
  the About page states it once.
- A platform is shown only when the timetable or real-time data names one: as a track for a train and a platform for
  other modes. The departures list heads its platform column by the modes of the departures with a platform (track,
  platform, or both for a mix).

## Accounts

- The app works in three modes:
  - Without login and without device storage (web only: private mode, blocked site data): every function works,
    and the user's data (routes, journeys, settings) lasts for the page load (`app/src/device-storage.ts`).
  - Without login, with device storage: every function works, and the user's data is kept on this device. The
    native apps always have device storage.
  - Logged in (planned): the user's data is available on every device where the user is logged in with the same
    account. The account keeps no user data yet.
- Every operation the apps call is a fastapi-viewsets action under `/api/v1` and is documented in the OpenAPI
  schema. Sign-up, login, logout, social login and the session state are actions of `/api/v1/account`; no other
  URL is called by the apps.
- The account actions run django-allauth's flows (`hop.accounts.flows`) in a Django request built from the
  API request (`hop.accounts.bridge`), prepared as allauth's headless views prepare theirs; the API does not
  reimplement authentication.
- The web app is a `browser` client: the session is Django's session cookie, `GET /api/v1/account/session` sets
  the CSRF cookie, and every `POST` passes Django's CSRF check (origin and `X-CSRFToken`).
- In the browser, `POST /api/v1/account/social/redirect` answers the provider's URL; the provider returns to its
  callback under `/accounts/` (a Django view, the only route the providers call), which redirects to the app.
- Other actions resolve the user from the Django session cookie or the `X-Session-Token` header.
- The native app has no login and shows no account menu items: with CapacitorHttp the CSRF cookie is in the native
  cookie store, out of reach of `document.cookie`.
- Planned for the native app: an `app` client (`X-Client-Type: app`) whose login answers a session token that it sends
  in `X-Session-Token`, without cookies or CSRF; Google and Apple login through the native SDK, which returns an ID
  token that the app posts to `POST /api/v1/account/social/token` for a session token.
- A social provider is enabled only when its credentials are set in the environment; the login page shows only
  the enabled providers.

## Public API

- Standard formats first: GTFS, GTFS-RT and, where needed, SIRI. A hop! API (REST, muxws push) covers what
  the standards do not: rider reports and subscriptions to a trip or a stop.
- Access requires an API key. A free key has a quota above the use of one phone; higher quotas are paid and
  managed with allowances.
- Third-party applications use the public API.

## App

- One Vue bundle (`app/`, built to `dist`) runs in the browser and in the Capacitor 8 shell on Android and iOS
  (`android/`, `ios/`, generated by the Capacitor CLI); the Vue code is compiled into the native app.
- Platform layer `app/src/native/`: `isNative()` and `nativePlatform()` (`android`, `ios` or `web`) read the bridge
  the shell injects (`globalThis.Capacitor`) and import nothing. Every `@capacitor/*` module and plugin is loaded only
  there, by dynamic `import()` behind `isNative()`, so the web entry chunk contains no Capacitor code and the web
  behaves as without the shell.
- Build-time configuration: `HOP_APP_ID` (default `si.velis.hop`) and `HOP_APP_NAME` (default
  `hop!`) are read by `capacitor.config.ts` at `npx cap sync` and by the Gradle build (Android `applicationId` and
  `resValue` app name; the `namespace` is fixed); on iOS the bundle id is the `PRODUCT_BUNDLE_IDENTIFIER` build setting.
  `HOP_API_URL` (default `http://127.0.0.1:8101`) is embedded by `vite build` as `__HOP_API_URL__`; the
  native app calls `<HOP_API_URL>/api/v1`, the web app `/api/v1` on its own origin.
- Icons bundled at build: every icon is an SVG shown by vue-cached-icon; there is no icon font. Vuetify's icons
  (`mdi-…` names and its aliases such as `$close` and `$expand`) render through the icon set of `app/src/icons.ts` as
  `<cached-icon>` at the size of the `.v-icon` box. The `cachedIcons` Vite plugin (`vue-cached-icon/vite`) collects
  the names from `app/src` and the `@dynamicforms/*` packages; the targets of Vuetify's aliases and the names built at
  run time (`mdi-google`, `mdi-apple` of the social login buttons) are listed in `app/vite.config.ts`, which also pins
  the Material Design icons version. The icons are provided at start (`provideIcons` in `app/src/main.ts`), so they
  show without the network. The SVGs are downloaded when the build or the dev server starts and kept in
  `app/node_modules/.cache/vue-cached-icon`, so a later build needs no network. CI keeps that directory in the
  Actions cache and downloads only the icons it lacks; a build that has to download an icon fails while jsDelivr is
  unreachable. A name built at run time that is not listed is not bundled and loads from the network.
- CapacitorHttp is enabled: every `fetch` and XHR of the WebView, MapLibre's style, sprite and glyph requests included,
  goes through the native HTTP stack, so native requests need no CORS, and cookies are kept in the native cookie store.
  Android debug builds allow cleartext HTTP only to `127.0.0.1`, `localhost` and `10.0.2.2`, Android release builds
  allow none; iOS allows cleartext HTTP to local hosts (`NSAllowsLocalNetworking`) in every build.
- Native reminder delivery: each stored reminder that is not notified and whose set-off S is in the future has one
  local notification (`@capacitor/local-notifications`) at S, so it comes while the app is closed, also after a reboot.
  The schedule record (`reminderId` → notification id, time, title, body, loud, exact) and the id counter
  (1 … 2^31 − 1, wrapping, skipping ids in use) are the device value `hop.nativeNotifications`; `extra` carries
  `reminderId`, the reminder's page and `kind` (`getMoving` or `cancelled`). A recompute that changes S or the texts
  replaces the notification; one that changes nothing makes no plugin call. Removing a reminder, turning it off, its
  ride being cancelled or departed cancel it; S passing does not. Calls are serialised and the last computed plan
  wins. While S is provisional (the position is still pending or the ride status has not been loaded since the
  start), an existing notification is kept and a notification is scheduled only for a reminder that has none.
- Reconciliation on start and on every resume, after both channels exist: missing notifications are scheduled, and
  pending ones of no stored reminder or without a record are cancelled (`cancelled` notices and foreign notifications
  are left alone). On Android the first reconciliation after the start schedules every future recorded notification
  again, also a pending one, because a force-stop removes the alarms while the plugin still lists them. A
  notification whose exactness differs from what Android allows now is scheduled again on every reconciliation, which
  restores exact alarms that Android removes when the exact-alarm permission is revoked. A recorded notification
  whose time has passed counts as delivered when it arrived during this run or is on the notifications screen
  (Android), or is no longer pending (iOS, which cannot tell a dismissed notification from an undelivered one); its
  reminder is marked notified and gets no missed notice. On Android a passed notification that did not arrive and is
  not on the screen (force-stopped, an inexact alarm not fired yet, or swiped away) is cancelled and the browser rules
  apply: before the departure the notice comes again, after it the "missed" banner. While the notification permission
  is not granted, no notification counts as delivered and the records are dropped. The engine's first check runs
  after the initial reconciliation, and only while the app is in the foreground.
- Due notice in the foreground: 5 s after S a "Get moving" notification that has not arrived (on iOS: is still
  pending; on Android: did not arrive and is not on the notifications screen) is cancelled and posted at once with the
  same id, so an inexact alarm does not come late while the app is open; a reminder without a record is posted at
  once.
- Channels and interruption levels: Android channel `hop-reminders` (high importance, vibration, private on the
  lock screen, default notification sound) is created from JS; `hop-alarm` is created by the local plugin, because
  the notification plugin's channels always use `USAGE_NOTIFICATION`: high importance, the system alarm sound with
  `USAGE_ALARM`, once, vibration, private. Channel names follow the app language. iOS uses `interruptionLevel`
  `active`, and `timeSensitive` for the loud alarm (entitlement `time-sensitive`, no critical alerts), with the bundled
  sound `hop-alert.wav` on every notification. The chosen alarm sound plays only in the app.
- Permissions: scheduling runs only with the notification permission granted and never shows a system prompt; the
  only request is on "Save" of a reminder with "Remind me" on. Exact alarms use `SCHEDULE_EXACT_ALARM`, not
  `USE_EXACT_ALARM`: Google Play restricts `USE_EXACT_ALARM` to alarm-clock and calendar apps, and hop! is
  neither. `SCHEDULE_EXACT_ALARM` is denied by default on Android 14 and later, so a notification is exact only when
  the check right before scheduling says granted, otherwise inexact (`setAndAllowWhileIdle`, up to about an hour late);
  only "Allow exact alarms" opens the system setting, and returning from it reschedules.
- Local plugin `HopAlarm` (Kotlin, `android/app`, registered in `MainActivity`, no iOS counterpart): sets an
  alarm in the clock app with `AlarmClock.ACTION_SET_ALARM` (hour, minutes, message, the clock app's confirmation
  shown) and creates the `hop-alarm` channel.
- Native location: `@capacitor/geolocation` replaces `navigator.geolocation` for the reminder watch (same location
  windows, 60 s interval) and for the current position (nearby stops, route cards, the active journey), with one
  permission flow (when in use, coarse or fine; never background). While the app is closed or in the background no
  position is read and no ride status polled; the notification comes at the last computed S.
- Share sheet: the native journey report writes the CSV to the cache directory `share/` (`@capacitor/filesystem`) and
  opens the system share sheet (`@capacitor/share`); Android exposes only that directory through the file provider.
- Planned: a newer bundle downloads in the background and becomes active on the next start; a bundle that does not
  confirm a successful start is rolled back. The updater is Capgo (`@capgo/capacitor-updater`) with the self-hosted
  update server of `hop-server`. The bundle declares the minimum native shell version it needs, and the server
  offers each shell the newest compatible bundle. The API supports a window of older bundle versions, because a bundle
  stays in use until the app restarts. The API, the bundle and the native shell each follow semantic versioning.
- Offline: when a journey is planned, the app stores its stops, timetable, route shape, transfers and map tiles
  for the corridor. Without a connection the device's GPS and the stored route give the position, the time to
  the destination and the time to a transfer. The delay of a connecting vehicle is shown as the last known value
  with its age. Rider reports collected offline are sent when the connection returns. A saved journey (Journeys) stores
  its corridor in the same way.

## User interface

- Pages: **Overview** (`/`, the start page) and **Departures** (`/departures`, departures and journey planning), then
  My routes, My journeys, Settings and About.
- The Overview has the visible heading "Overview" and, top to bottom, sections each with a heading level 2 and a
  region named by it: the current ride map while the active journey's current part is a ride
  (`current-ride-map.vue`), the active journey while one is active, "My routes" (route cards, not shown while a
  journey is active), the next saved journey that starts within 24 hours (`next-journey-card.vue`), and "Nearby
  stops" (`nearby-stop-links.vue`: a list of links to the departures of each stop and "All departures"; when the
  location ends without a position, the reason, with "Try my location again" when the device found no position or did
  not answer in time). A rider
  without saved routes and journeys gets "Start here" (`quick-start.vue`) in place of "Nearby stops": nearby stop
  links, "Save a route you ride often" and, without a location, the reason when the location failed,
  a stop search that opens the departures of the chosen stop and "Use my location" (it moves focus to "Start here").
  The stop search stays once shown, also when a position arrives later. The Overview reads the location once on
  opening and hands the position to every section.
- In Lively the departures board links to the earliest upcoming non-cancelled ride in its window, using expected times
  when available. The same link above "Start here" uses the nearest stop. With no upcoming departure, or when
  refreshes fail for more than 2 minutes, the Overview shows the illustration alone. Replay restarts the illustration
  when the device permits motion. Both the board and saved route cards count down to departure.
- Departures has a form, the list and the map. Without "To" the list is the departures board of "From" with the nearby
  stops and "Did I miss it?"; with "From" and "To" it is the journeys between them, and clearing "To" shows the board
  again. `?stop=<id>` fills "From" with that stop (`GET /api/v1/stops/{id}`; an unknown stop says "This stop is not
  known. Find a stop by name."). Without `?stop` "From" is the nearest stop by the device location, else the stop
  chosen last as "From" on the device (`hop.lastFrom`). A stop chosen in "From" is kept in the address as `?stop=`.
- The form: "From", "To" (optional), a swap button and the time
  choice "Leave now", "Depart at" or "Arrive by". A chosen time starts at the current instant and is local time in
  the stop's time zone: "Depart at" in the zone of "From", "Arrive by" in the zone of "To", or of "From" when "To"
  has none, else in the device's zone. Every stop of the API carries its IANA time zone (`time_zone`, UTC when the
  timetable names none or an unknown one); a stop kept on the device without one has none. The form keeps the time as
  an instant (ISO 8601 with the offset), so a change of the mode or of the stops keeps it. When the zone's offset from
  UTC at that instant differs from the device's, a hint under the field names the stop, the difference and both times
  ("Time at Ljubljana: 1 h ahead of yours. 14:30 there is 13:30 for you."), the device's time with the day of the week
  when it falls on another day. The summary of the search shows the time in the same zone.
- The departures board lists the departures in the next 60 minutes, whatever the time choice, of the checked chips:
  "From" first, checked when it is chosen, then the other stops within 300 m (filter chips with mode icons and name;
  screen readers get checkboxes). The last checked chip cannot be unchecked. The settings choose the modes whose
  nearby stops are checked by default. "Add a stop" finds any other stop by name; added stops are kept on the device
  per stop and checked by default. The list takes at most 10 stops. A list of several stops names the stop of each
  departure. Chips of stops that share a name (two sides of a road) show a direction (`→ Bled`). The map shows the
  chips' stops, checked ones filled, and "You are here" when the location permission is already granted (the page
  does not ask for it).
- Departures of a stop are the stop times MOTIS answers for it whose own stop is that stop, one of its child stops
  (platforms) or a stop of another dataset (the same station there): MOTIS also adds the other stops of a similar
  name of the same dataset, which are left out. Each departure names the stop it departs from, and a departure that
  several board stops answer is listed once. When MOTIS refuses a window for more than 1024 stop times, the window is
  requested in halves, down to 15 minutes, and the answers are merged. The direction of a nearby stop whose name
  another stop of the result shares is the next stop (among the first three of its departures in the next 2 hours)
  whose share of its departures leads the stops of the same name the most, when that share is at least 60 % of at
  least 3 departures; on a near tie the one further along the trip. One MOTIS request per name answers all its stops;
  the lookups of a request have 2 seconds, after which the stops have no direction.
- With "From" and "To" Departures lists journeys from MOTIS, one page at a time, with earlier and later pages. The map
  draws the selected journey: one line per leg coloured by mode, walks dashed. Walking-only connections are not
  listed among the journeys: the answer's `walk` holds the walking connection between the places, up to 60 minutes
  (null when there is none), from the direct answer of MOTIS (`directModes=WALK`, `maxDirectTime=3600` on every
  plan). A journey search also takes `from_lat` / `from_lon` in place of `from_stop_id`. With "To" and without "From"
  the page says "Choose where the journey starts."
- Layout of Departures: on wide screens (Vuetify `md` and up) the form is on top and
  below it the list (departures or journeys) is on the left and the map on the right, sticky and as high as the
  viewport between the app bar and the footer. Narrow screens have one column with the map below the list or the
  details.
- Contact of the company that runs hop! (Velis d.o.o., its registered address and `hop@velis.si`, `app/src/company.ts`):
  the About page has it in the section "Contact". In the browser, from `md` up and in a window at least 30em high (media
  query `min-height: 30em`), a fixed footer (`footer` landmark, Vuetify `v-footer app`, at least 2.5rem high, 3rem in
  the Simple experience) shows it on every page on one line. The native app, narrow windows and lower windows have no
  footer. Pages that fill the viewport, and the login and signup pages, subtract its height (`--v-layout-bottom`); the
  root's `scroll-padding-bottom` keeps a focused element scrolled into view above it.
- Navigation: the app bar holds the logo and the title, a link to the Overview. The main navigation (`nav` landmark
  "Main navigation") is a Vuetify navigation drawer with Overview, Departures, My routes, My journeys, Settings and
  About and, at the bottom,
  the logged-in email with "Log out", or "Log in"; the current page is marked with `aria-current="page"`. From `md` up
  it is a rail of icons that widens over the page on hover and while it holds keyboard focus. Below `md` it is a
  temporary drawer opened by the "Menu" button in the app bar (`aria-expanded`, `aria-controls`): opening moves focus
  to its first item and keeps Tab inside; navigation, Escape and the scrim close it, and focus returns to the button
  unless the new page has taken it.
- Narrow screens show the views of Departures in succession: form, list, details. Without "To" the board is under the
  form. With "To" the form's submit button "Find journeys" opens the journeys (`/departures?view=list`) with the form
  collapsed to a one-line summary and a "Change" button; a journey's "Details" opens its details. The browser Back
  returns to the list, then to the form. Details are shown alone. Wide screens show the details in place of the list,
  beside the form and the map, with "Back to the list"; a changed search closes them. A page change moves focus to the
  main region; a view change within a page moves it to the heading of the new view, and a live region announces it.
  A change between the board and the journeys while the form is edited is announced and leaves focus in the form.
- Details are child routes of Departures, which keeps the form and the list while they are open:
  `/departures/ride/:tripId` (query `from` and `to`: the stop ids where the rider boards and
  gets off; `at`: the scheduled departure at the boarding stop, which picks the visit of a stop the ride calls at more
  than once and the boarding stop when `from` is a station the ride calls at by another stop id; without them the
  ride from its first to its last stop) and `/departures/journey` (query `id`: the itinerary chosen in the journeys list,
  kept in a store for the browser tab and replaced by its newer version on every refresh of the list). Details opened
  from the Overview (the next departure, an active ride or a connection) carry `return=overview`, and "Back to
  the list" returns to the Overview. The addresses `/ride/:tripId`, `/plan/ride/:tripId`, `/journey`, `/plan/journey`
  and `/plan` redirect to `/departures/ride/:tripId`, `/departures/journey` and `/departures` with their query and
  hash. A route card's refresh
  replaces the itineraries of its connections in the details store in the same way.
- Ride details (`GET /api/v1/trips/{trip_id}`): mode, line and headsign, the operator with the favourite toggle, the
  boarding stop with time, expected time, delay and platform, the exit stop, the travel time, a timeline of every stop
  between them with its times (passed stops dimmed and marked "Passed"), the amenities that are known (bicycles,
  wheelchairs; icon and text), "Buy ticket" when the ride has a ticket link, and a prominent notice for a cancelled
  ride or stop. The map draws the ride between the two stops with a dot at each stop. Journey details: departure,
  arrival, duration and transfers, then each leg in order: a ride as in the ride details (the leg's own times until
  its ride has loaded), a walk with distance and time, and before each ride that follows another the transfer with
  its waiting time. Details refresh like the lists and announce a changed delay at the boarding stop.
- Departures, journeys and details refresh while the page is visible, when 30 seconds have passed since the last load (checked
  every half second, so a page shown again or resumed after a freeze refreshes at once). Data older than two
  minutes carries a notice with the time of the last update.
- Favourite operators: the user marks operators as favourites in the ride details or in the settings; their ids and
  names are kept on the device. The settings list only the favourites, each with a remove button, and add one found
  by words of its name (`/api/v1/operators/lookup`, from two letters). Journey legs name their operator, tagged
  "Favourite" for a favourite one. The departures list names no operator; a departure of a favourite operator
  carries a "Favourite operator" tag. MOTIS answers name the operator (`agencyId`) of each trip but
  have no operator list, so `/api/v1/operators/lookup` reads the `agency.txt` of the GTFS feeds MOTIS loads
  (`TIMETABLE_FEEDS`, re-read when a file changes) and adds every operator an answer named since the process started.
- The app learns frequent stop, time and destination combinations on the device and offers them as one-tap
  filters. This data does not leave the device.

### Departures from a chosen start

- `GET /api/v1/departures` takes `start` (ISO 8601 with an offset; now when omitted; a time without an offset is a
  422 field error) and lists the departures whose expected departure (the scheduled one without real-time data) lies
  from `start` to `start` plus `window_minutes` (1 to 240). A cancelled departure counts by its scheduled departure.
  `start` may lie in the past. Both bounds are applied to the timetable's answer, which can hold departures before
  `start`.
- MOTIS keeps real-time data only for trips that the real-time feed still covers, which ends when a trip has
  arrived. A departure of a trip still running keeps its expected times, delay and source. A departure of a trip
  that has arrived carries its scheduled times without real-time data.
- `line` keeps only the departures of that line or train. A departure matches when its line equals `line` ignoring
  case and spaces (`lpv2418` matches `LPV 2418`). A `line` of digits only also matches the last word of the line when
  that word is a number (`2418` matches `LPV 2418`, `210` matches `RG 210`, `48` matches `48` but not `148`). No match
  is an empty list.
- `include_cancelled` (false by default) keeps cancelled departures; every departure carries `cancelled` (a
  cancelled ride, or a ride that no longer calls at the stop). The departures board of Departures leaves them
  out; only "Did I miss it?" asks for them.

### Journey results

- Each journey of `GET /api/v1/journeys` shows departure – arrival and the boarding stop of the
  first ride → the alighting stop of the last ride (the start and the end of a journey on foot); then the time per
  mode in the order of first use (from the scheduled times of the legs), the transfers and the arrival delay (expected
  minus scheduled arrival, none without real-time data). Long stop names are cut on narrow screens; the button's
  accessible name holds them whole. Lively cards show named lines in boarding order. The first ride sets the
  illustration for bus and rail journeys. The dragon marks the selected journey or the first result before selection.
- The card is a toggle button (`aria-pressed`): pressing it selects the journey, which the map draws and whose card
  shows its legs, expected times, "Save route" and the journey save buttons; a second press removes the selection. No
  journey is selected before the user selects one, and a selected journey that a refresh no longer lists or the
  filter hides is unselected. The chevron beside the card opens the journey details.
- Above the list are the filter field (`DfFilterInput` of `@dynamicforms/filtering/vuetify`: Enter or its search
  button applies the text, a polite status region announces the applied description or error) and **Order**. The
  filter's fields (`app/src/journeys/journey-filter.ts`) are the minutes per mode (`walk`, `rail`, `bus`, `tram`,
  `other`; 0 for a mode the journey does not use), `transfers`, `departure` and `arrival` (date-times and times of
  day: the expected time, else the scheduled one), `delay` (the arrival delay in minutes, missing without real-time
  data), and the texts `stops` (boarding, intermediate and alighting stops of every leg), `lines` and `operators`.
  Words without a field name search only the three texts. Labels are the interface language's
  (`journeyFilter.fields`); the English names are aliases in every language. No label or alias of a field is
  contained in another field's, because a partial field name searches every field whose name contains it.
- The record zone is the departure zone of the page's first journey: times of day of an arrival in another zone are
  compared in that zone, not in the zone the card shows them in.
- The filter applies to the loaded page in memory (`@dynamicforms/filtering/memory`). Relative times
  (`arrival:<+30min`) count from the moment the filter was applied, which Enter renews also for an unchanged text;
  refreshes of the page keep it. The filter text is not stored.
- A transfer limit of the filter goes to the API as `max_transfers` (0 to 14): the upper bound of the `transfers`
  conditions that every journey the record selects must meet (`<=`, `<`, `=`, a range's end; across `all` the
  smallest, across `any` the largest, none under `not` or with another field in an `any`). A limit above 14 is not
  sent. A new limit starts at the first page.
- When the filter hides every journey of the page, the list says so; Earlier and Later stay. While a filter is
  applied, a polite live region below the list holds "<shown> of <total> journeys shown".
- The default order uses expected arrival (scheduled if unavailable) plus 10 minutes per transfer. An
  arrive-by search ranks by the latest scheduled departure, 10 minutes earlier per transfer, with ties by earlier
  arrival; journeys expected after the requested arrival are last. Other orders are departure, arrival and transfers.
  Earlier departures break their ties and those of the default order. The device saves the choice (`hop.journeySort`).

### Trip status

- `GET /api/v1/trips/{trip_id}/status` answers the state of one ride between two stops without the path: query
  `from_stop_id` (required), `to_stop_id` (the last stop when omitted) and `at` (the scheduled departure at
  `from_stop_id`, ISO 8601 with an offset). The boarding stop is the call at `from_stop_id` scheduled to depart at
  `at`, else the first call there; without a call at `from_stop_id`, the call scheduled to depart at `at` (a station
  whose platforms have their own stop ids), as the query `from` and `at` of the ride details pick it. The exit stop is
  the first call at `to_stop_id` after the boarding stop, matched by id only. The path parameter is `pk` in the
  OpenAPI schema, as in `/trips/{trip_id}`. One ride per request. The app requests the status of the ride a "Did I
  miss it?" answer names, and (Journeys) of journey rides near their departure.
- The answer (`RideStatus`) has `trip_id` (the requested id, also for a through-running train whose leg has another
  id), `state` (`upcoming`, `departed`, `arrived` or `cancelled`), `cancelled` (the whole ride), `real_time` (whether
  real-time data covers the ride), `ticket_url` (as in `/trips/{trip_id}`), and `boarding` and `exit`, each a stop as
  in `/trips/{trip_id}` (times in the stop's zone, `delay_minutes`, `delay_source`, `platform`, `cancelled`,
  `passed`).
- `state` is `cancelled` when the ride or the boarding stop is cancelled, else `arrived` when the expected (else
  scheduled) arrival at the exit stop is not after now, else `departed` when that departure at the boarding stop is
  not after now, else `upcoming`. A cancelled exit stop does not change the state; `exit.cancelled` carries it and
  an active journey shows "Your stop is cancelled" (Journeys).
- A trip that has arrived answers with its scheduled times and `real_time` false; the trip of an earlier service
  day resolves as long as the timetable holds it.
- Errors:
  - 404 `hop.trip_not_found` (`detail_params.trip_id`): an unknown or malformed trip id. This includes the id of
    a service day the ride does not run on and any id of a timetable that has been replaced.
  - 404 `hop.stop_not_on_trip` (`detail_params.trip_id`, `detail_params.stop_id`): the ride neither calls at
    `from_stop_id` nor departs anywhere at `at`, does not call at `to_stop_id`, or calls at `to_stop_id` only before
    the boarding stop.
  - 422 `fastapi-viewsets.validation_failed`: a missing `from_stop_id` or an `at` without an offset.
  - 502 `hop.timetable_unavailable`: the timetable service does not answer.
- The OpenAPI schema describes every parameter, every `RideStatus` field and each error with an example.

### My routes

- A route is a pair of stops kept on the device, for example Lesce-Bled – Salzburg Hbf, and holds for both
  directions. The stops are stored in the direction in which the route was saved ("saved direction").
- "Save route" is in the journey form while "From" and "To" are both chosen and are different stops, on every
  journey of the journey results and in the journey details. On a journey it saves the journey's first and last stop
  (the first leg's `from`, the last leg's `to`) and is hidden when either has no stop id or both are the same stop. A
  status message (`role="status"`) under the button gives the result: "Route saved: Ljubljana – Kranj.", "This route
  is already in My routes." (the same two stops in either direction; nothing changes) or "My routes is full (50
  routes). Remove a route first." A duplicate is reported before a full list. A new route is named "<from> – <to>"
  and comes first in the list.
- "My routes" (`/routes`, in the main navigation after Departures) lists the routes in the stored order. A row shows
  the name, the two stops when the name differs from "<a> – <b>" in either order of the two stops, and the buttons
  "Rename" and "Remove", whose accessible names add the route's name ("Rename Ljubljana – Kranj"). Without routes the
  page says "No saved routes yet. Choose From and To on Departures and press Save route."
- "Rename" opens a modal-form-kit dialog "Rename route" with the field "Name" and the actions "Save" and "Cancel".
  The field is trimmed before validation, so a name of spaces only is empty. It is required ("This field is
  required.") and holds at most 60 characters ("Enter at most 60 characters."), validated with vue-forms. Focus
  returns to the row's "Rename" button.
- "Remove" asks in a dialog "Remove route?" ("Remove Ljubljana – Kranj from My routes?", "Yes" and "No"). After
  removal focus moves to the "Rename" button of the next row, else of the previous row, else to the page heading.
- Storage: one device value `hop.routes`, read and written through `app/src/device-storage.ts`:
  `{"version": 1, "routes": [{"id", "name", "from", "to"}]}`. `from` and `to` are stops with `id`, `name`, `lat`,
  `lon`, `modes` and an optional `time_zone`. A stop taken from a journey has no modes and is stored with `modes: []`.
- On reading:
  - an entry without a non-empty `id` and `name` is dropped;
  - an entry with a stop without a non-empty `id` and `name` or without finite `lat` and `lon` is dropped; a missing
    or malformed `modes` reads as `[]`;
  - a route whose two stops have the same id is dropped;
  - a route whose pair of stop ids (in either order) an earlier entry already has is dropped;
  - entries after the 50th are dropped;
  - unparseable JSON, a value that is not an object, or a `version` that is not a number reads as no routes.
- A `version` above 1 is shown and never written. "Save route", "Rename", "Remove" and "Swap direction" are disabled
  with the notice "These routes were saved by a newer version of hop! and cannot be changed here.", in a polite live
  region (not an alert).
- Every change re-reads the value, applies the change and writes the result. A `storage` event reloads the value,
  so tabs do not overwrite each other's changes. Without device storage the routes last for the page load.

### Route cards on the Overview

- When at least one route is saved and no journey is active, the Overview shows a section "My routes" (heading level
  2). It holds route cards, chosen as below.
- The setting is a radio group "Route cards on the start screen" in Settings: "Within 10 km", "Within 30 km"
  (default), "Within 100 km" and "Nearest route only". It is stored as the device value `hop.routeRadius`
  through `app/src/device-storage.ts`, a raw string `10`, `30`, `100` or `nearest`; any other value reads as 30 km.
- The position is the one the Overview reads once per opening of the page while the app is open. While it is read,
  the section says "Choosing your route cards by your location…". After 10 seconds without an answer (an
  unanswered permission prompt keeps the request open), the cards are chosen as without a position until
  the position arrives. A route's distance is the great-circle distance from the position to the nearer of its
  two stops, from the stored coordinates.
- With a limit in km a route qualifies when its distance is at most the limit. "Nearest route only" has no limit and
  shows only the nearest route. Qualifying routes are shown nearest first, at most 3; equal distances keep the stored
  order. A card's direction is from the nearer stop to the other one: at Kranj the route Lesce-Bled – Salzburg Hbf
  reads Lesce-Bled → Salzburg Hbf, near Wolfgangsee Salzburg Hbf → Lesce-Bled.
- When no route qualifies, the section says "None of your routes has a stop within 30 km of you." (the chosen limit)
  with the button "Show all my routes". It shows a card for every route in the saved direction and moves focus to the
  first card's heading. The section returns to the chosen cards when the position, the setting or the set of saved
  routes changes.
- Without a position (location refused, unsupported, insecure page, no fix, timeout) the section shows a card for every
  route, in the stored order and in the saved direction.
- A card is a region named by its heading (level 3) "<from> to <to>". The route's name follows the heading when it
  differs from "<a> – <b>" in either order of the two stops.
- The card lists the next 3 connections from the journeys API (`from_stop_id`, `to_stop_id`, `time` the device's
  current time) as the list "Next connections". Each connection is a button showing the departure and arrival time in
  the zones of the stops, the transfers, the departure delay ("+3 min", "On time" with real-time data, nothing
  without), the platform of the first ride, and the mode and line of each ride with the "Favourite" tag of a
  favourite operator. Walks are not listed.
- A departure whose calendar date in the "from" stop's zone is not the device's date there carries the date ("Mon 30
  Nov 05:12"). An arrival whose calendar date in the "to" stop's zone differs from the departure's carries its date
  too.
- A connection button's accessible name is the departure and arrival time joined by " – ", then, separated by ", ",
  the transfers ("No transfers", "1 transfer", "<n> transfers"), the delay when there is one, "Platform <p>" when the
  first ride has one, and each ride as "Train <line>" or "Bus <line>", followed by "Favourite" for a favourite
  operator; for example "05:12 – 05:40, No transfers, +3 min, Train LPV 2418". The times carry their dates as above.
- Pressing a connection opens its journey details (`/departures/journey?id=&return=overview`, the itinerary handed to the
  details store). "Back to the list" and the browser Back return to the Overview.
- The card shows "Finding connections…" while its first load runs, "No connections found." for an empty answer, and
  "Connections are not available right now." when a load fails while no connections are shown (not an alert). A
  failed refresh keeps the connections shown; the stale notice appears after two minutes without an update.
- A card loads and refreshes its connections only while it is within the viewport (IntersectionObserver). A card
  outside it keeps its last connections and loads when it scrolls in.
- "Swap direction" reverses the card and loads its connections; focus stays on the button. With a position the swap
  lasts until the Overview is left or reloaded. Without one, and for the cards of "Show all my routes", it is stored
  as the saved direction. A stored swap also renames a route whose name is the default "<from> – <to>" to the new
  default.
- "Did I miss it?" on the card searches the card's "from" stop (below).
- Cards refresh like the lists (every 30 seconds while the page is visible, the stale notice after two minutes). The
  cards' list has no live region of its own. A card tracks the delay of one connection (same trip and scheduled
  departure of its first ride; a leading walk is not part of it): its first connection when tracking starts, kept while
  that connection is in the answer, also when a delay moves it behind the connections the card lists. A changed
  departure delay of the tracked connection is announced once through the polite live region: "<from> to <to>, <time>:
  delay now +N min.", "<from> to <to>, <time>: now N min early." or "<from> to <to>, <time>: now on time.", with the
  scheduled departure of the first ride as `<time>`. The delay is compared with the last known delay of the connection;
  an unknown delay is not announced and does not replace it. When the tracked connection is no longer in the answer (its
  departure, or the start of its leading walk, has passed, or it is not found), the card tracks its first connection
  without an announcement. A swap of direction and a new card start tracking with the first load; a failed refresh keeps
  the tracked connection. A connection that becomes first is not announced. The cards' stale notices are not live
  regions.
- A route card's next connection has a "Get moving" reminder (below).

### Did I miss it?

- "Did I miss it?" is a button on Departures, searching the stops of the departures board, and on every route card,
  searching the card's "from" stop. It opens a dialog "Did I miss it?" with one field, "Train, line or time", and the
  actions "Search" and "Cancel". The field is trimmed before validation and is required ("This field is required.").
- A time is written `14:30`, `14.30` or `9:05`. It means that local time in the zone of the searched stop on the day
  that puts it nearest to now (at 00:30, `23:50` is yesterday). Anything else, digits only included (`LPV 2418`,
  `A6375`, `2418`, `1430`), is a line or train number searched with `line`.
- The search reads the departures of the searched stops from 2 hours before now to 2 hours after it
  (`start` now − 2 h, `window_minutes` 240, `include_cancelled`). A time matches the departures scheduled at that
  minute. Without one, the departures scheduled within 15 minutes of it are offered as the closest; a single one is
  answered at once. A time that occurs twice on the day of a change to standard time offers both occurrences; a time
  that does not exist on the day of a change to summer time offers the closest departures.
- One answer panel is shown at a time; a new search closes the previous panel. The panel is a region "Did I miss it?"
  above the departures list, or inside the card whose button started the search. Its heading is level 3 on Departures
  and level 4 in a card; a view change of Departures focuses the board's heading, never the panel's.
- The panel names the ride and the stop and says "Departs in 5 min", "Departs in 5 min (3 min late)", "Departs in 5
  min (1 min early)", "Departs now", "Departed 7 min ago" or "Cancelled". "Departs now" holds while the expected
  departure is less than one minute before or after now. Minutes are counted from the expected departure on the
  device's clock and rounded down; the trip status `state` decides only "Cancelled" and an arrived ride. Without
  real-time data a departed ride says "Departed 7 min ago according to the timetable".
- No match says "No departure of LPV 2418 from Ljubljana between 12:54 and 16:54" for a line, and "No departure at
  09:00 from Ljubljana between 12:54 and 16:54" for a time with no departure within 15 minutes or outside the search
  window. Several searched stops are named joined with ", ".
- Several matches are offered as a list of buttons (line, headsign, scheduled time), and choosing one answers for it.
- The panel refreshes the chosen ride every 30 seconds with one trip status request (`from_stop_id` the stop, `at`
  the scheduled departure) and offers "Details" (the ride details) and "Close".
- The panel's visible text updates on every refresh. A separate visually hidden polite live region (`role="status"`)
  in the panel holds the announcement: it is set once when the answer appears and replaced only when the state,
  delay, platform or cancellation changes.
- Closing the dialog with an answer moves focus to the panel's heading. Escape or "Cancel" closes it and returns
  focus to the button. "Close" removes the panel and returns focus to the button.
- In journey mode the button sits in the region "Current ride" and opens the answer for the current ride at once,
  without the dialog; the panel's heading is level 4. The panel then offers "Search another train", whose dialog
  searches the boarding stops of the journey's main rides still ahead.
- Under a "Departed …" or "Cancelled" answer for the current ride the panel has "I missed it" (then "Marked as
  missed." with "Undo"; a ride marked missed is never current and starts the delay impact).
- Under a "Departed …" or "Cancelled" answer for a ride of the journey the panel has the list "Still reachable": the
  alternatives whose `from` stay is the missed ride's section's from stay or a later one and whose first ride boards
  at the missed ride's boarding stop after now, or that one planner search from that stop at now reaches 2 minutes
  before their first departure, each with "Switch to <name>", and "Find a connection from <boarding stop> to <next
  stay>".

### Get moving reminders

- A reminder notifies when it is time to set off for a ride: a route card's first connection (its first ride) or a
  ride of a journey. It is for the ride's trip, its boarding stop and its scheduled departure there; a walk before the
  first ride does not change the boarding stop.
- Bells: the route card's first connection has a bell button after its connection button in the same list item, and
  every other listed connection with a reminder has one too; a card without connections has none. Every ride of a
  journey section's ride list (main route and alternatives) has a bell after "Plan and realisation" while its departure
  (actual, else expected, else scheduled) is later than now; unclassified connections, the planner's journey list and
  the active journey screen have none. The bell's name is "Get moving reminder for <ride> from <stop> at <time>" (the
  scheduled departure in the stop's zone, with the date when not today there). Its icon is `mdi-bell-outline` without
  a reminder and `mdi-bell-ring` with one. A status text beside it is its description: "Reminder on" while the time to
  the stop is worked out, "Set off at 08:19", "Set off at 08:27, too far to walk to the stop", or "Time to get moving"
  once notified. The bell opens the dialog; it is not disabled by read-only routes or journeys. It is at least
  48 × 48 px in "Simple and large".
- Dialog "Get moving reminder" (`df-modal`, small; described by the ride line and the status line): "Remind me",
  "Minutes before" (0–60), "Reserve time (% of the time to the stop)" (0–100), "Use my location", "Loud alarm", "Alarm
  sound" ("Chime", "Bell", "Beeps") and "Play sound", prefilled from the reminder, else from the defaults; with "Remind
  me" unchecked the other inputs are disabled. The status line names the set-off time and its parts. Notices: reminders
  work only while hop! is open; notifications blocked, or shown on the page only; the alarm sound needs a tap or key
  press; the location notice with "Stop using my location"; reminders of a newer version. "Save" unlocks the audio and,
  with "Remind me" checked, asks for the notification permission in its click handler before anything else, validates
  (errors shown once touched; focus to the first invalid field), stores or removes the reminder, closes the dialog,
  returns focus to the bell and announces "Reminder on for <ride> from <stop>." or "Reminder off …" 500 ms later.
  "Cancel", Escape and the scrim change nothing. The web version has no "Set the alarm in the clock app". Changes in
  the dialog and of the defaults do not affect each other.
- Storage: the device value `hop.reminders`, `{"version": 1, "reminders": [...]}` through
  `app/src/device-storage.ts`; a reminder holds `id`, `source` (`{kind: "route", routeId}` or `{kind: "journey",
  journeyId, rideId}`), `tripId`, `mode`, `line`, `boarding` (`id`, `name`, `lat`, `lon`, `timeZone`),
  `scheduledDeparture`, `notifiedAt` and its settings `minutesBefore`, `reservePercent`, `useLocation`, `loudAlarm`,
  `sound`. Reading drops malformed entries one by one; a newer version is read and never written (the dialog's "Save"
  and "Stop using my location" are disabled). At most 20 reminders. Defaults for new reminders are
  `hop.reminderDefaults` (`{"version": 1, ...}` with the settings; each malformed field reads as its default: 3
  minutes before, 20 % reserve, location off, loud alarm off, "Chime"), edited in the Settings fieldset "Get moving
  reminders". A `storage` event reloads both. Without device storage they last for the page load. Nothing about
  reminders is stored on the server.
- Removal: saving with "Remind me" unchecked; a departed or arrived ride (after the missed notice); a cancelled ride
  (after its notice); 60 minutes after the last known departure; removing the route, deleting the journey, or the ride
  leaving the journey. A changed scheduled departure or boarding stop of the same ride updates the reminder and resets
  `notifiedAt`. Opening the app removes the reminders past their 60 minutes without a notice.
- Computation: D is the expected departure at the boarding stop (the trip status's expected departure, else the
  scheduled one plus the delay, else the stored scheduled departure); W the walking minutes to the stop; R =
  ceil(W × reserve % / 100); M the minutes before; the set-off S = D − W − R − M. W comes from
  `GET /api/v1/journeys` with `from_lat` / `from_lon` (the position rounded to 3 decimals), `to_stop_id` the boarding
  stop, `time` D and `arrive_by=true`: `walk.duration_minutes`. A `walk` of null (over 60 minutes) leaves W unknown
  ("too far to walk"). A failed request or a stop without an id estimates W as 1.3 × the great-circle distance at
  1.2 m/s, rounded up, up to 1000 m (the walking model of the catch-up walk), farther is too far. Within 30 m of the stop
  W = 0 without a request. One answer serves every reminder with the same rounded position and stop for 60 seconds.
  Without W, W = R = 0. Example: D 08:30, W 6, 20 %, R 2, M 3 → S 08:19.
- Position: opt-in per reminder ("Use my location", off by default). The location window of a reminder runs from
  D − M − 120 minutes until it has notified, is removed or D has passed; before it the status names the window's start.
  `navigator.geolocation.watchPosition` (`enableHighAccuracy: false`, `maximumAge` 60 s) runs while at least one
  window is open and is cleared as soon as none is; the browser's permission prompt appears only then. A refused or
  failing position notifies at D − M. A move of at least 100 m from the position of the last request repeats it, at
  most once per 60 s per rounded position and stop. The position stays in memory on the device. While the watch runs,
  the dialog and the Settings fieldset say "hop! is using your location for <n> reminders." with "Stop using my
  location", which turns location off for every reminder.
- Rescheduling: per stored reminder with a boarding stop id the app requests
  `GET /api/v1/trips/{trip_id}/status?from_stop_id=&at=<scheduled departure>` at start, then every 30 seconds while D is
  within 3 hours and the page is visible or S is within 30 minutes, else every 10 minutes; reminders of the same trip,
  stop and departure share a request, and a failed request keeps the last D. A changed D recomputes S at once; a
  change of at least one minute is announced politely ("Set off now at 08:23 for <ride> from <stop>."). Route card
  refreshes do not change a reminder. A notified reminder is not rescheduled.
- Delivery: the app checks every second (a `setInterval`, not the refresh scheduler, so it runs while the page is
  hidden), and at once when the page becomes visible, is shown, focused or resumed, or a tick comes more than 5 seconds
  late. A reminder notifies once when the clock reaches S, before D. With the notification permission granted it shows
  a system notification "Time to get moving" ("Train LPV 2418 leaves Ljubljana at 08:34 (+4 min), platform 2. 6 min to
  the stop."; tag `hop-reminder-<id>`, `requireInteraction` with loud alarm). Clicking it focuses the window,
  closes it, stops the alarm and opens `/` or `/journeys/<id>`. Without the permission, without `Notification`, or when
  its constructor throws (browsers that need a service worker, as on Android; then for the page load), the reminder is
  an in-page banner in the region "Get moving" at the top of the main content (newest first, with "Stop alarm" while a
  loud alarm sounds and "Dismiss"), announced through a persistent visually hidden alert element; a loud alarm also
  shows the banner beside the system notification. Neither moves focus. A cancelled ride notifies "Ride cancelled"
  once. A reminder whose S and D have both passed without a notification shows "You missed the set-off time for …" as
  a banner only.
- Sound: synthesised with the Web Audio API in one shared `AudioContext` ("Chime", "Bell", "Beeps"), unlocked by
  "Save", "Play sound", a banner button and, while reminders exist, the first press or key anywhere on the page. A
  banner plays its sound once; a loud alarm repeats every 3 seconds (`setTimeout`) until "Stop alarm", "Dismiss",
  Escape with no dialog or menu open, a click on the notification, or 60 seconds. A blocked sound is named in the
  banner and starts when the page allows audio.
- Two tabs: before notifying, the app takes the Web Lock `hop.reminders`, re-reads the value and checks the ids
  received on the `BroadcastChannel` `hop.reminders`; it notifies only when the reminder has not notified, then
  writes `notifiedAt` and posts the id, so one tab notifies. For a value of a newer version, which is never written,
  the claim is the device value `hop.reminderClaims` (`{"<id>": <removal time in ms>}`, expired entries dropped),
  read and written inside the lock.
- The native app schedules each reminder as a local notification at S, which comes also while the app is closed, and
  reads the position through `@capacitor/geolocation` (see [App](#app)). Its dialog names that in place of the web's
  "only while open" notice, shows the exact-alarm, blocked and scheduling-failure notices, and on Android offers "Set
  the alarm in the clock app instead" for a saved reminder whose S is less than 24 hours away.
- The web version notifies only while hop! is open: a hidden tab on a computer may be up to a minute late, a hidden
  or locked page on a phone runs nothing until it is shown again (then the reminder notifies at once, or the missed
  notice appears).

### Limits

- At most 50 routes; at most 3 route cards with a position, a card for every route without one; at most 3
  connections per card.
- Route card distance: 10 km, 30 km (default) or 100 km, or "Nearest route only".
- Route cards wait 10 seconds for the position, then show as without one until it arrives.
- At most 20 "Get moving" reminders; "Minutes before" 0–60, reserve 0–100 %; walks up to 60 minutes count as the time
  to the stop.
- Departures, journeys, details, cards and the "Did I miss it?" panel refresh every 30 seconds while the page is
  visible; data older than two minutes carries the stale notice.
- "Did I miss it?" searches from 2 hours before now to 2 hours after it and offers departures within 15 minutes of an
  entered time.
- At most 20 journeys; per journey at most 30 stays (main and alternative stays together), 10 alternative routes and
  20 unclassified connections; at most 50 geometry points per stored leg. Place search answers at most 20 places, the
  reverse search at most 5.

### My rides

- A ride the rider is taking (`stores/my-rides.ts`, device key `hop.myRides`, at most 20) holds the rides of a
  connection, or one ride from its boarding to its exit stop, with timetable times, a ticket mark and the latest known
  expected arrival. It is separate from journeys: it has no stays, plan or report.
- The same departure is taken once: the same boarding stop and scheduled time with the same trip id, or the same line
  and headsign. Another exit stop replaces the former and keeps the ticket mark. A connection replaces the single rides
  it contains, without their ticket marks.
- The trip of through coaches can lead to another destination than the journey and not call at the exit stop. Such a
  ride keeps its exit stop and is followed by its boarding stop only.
- In the details of a ride that is part of a taken connection, the connection is named in place of the button.
- The Overview shows My rides under its heading (`my-rides.vue`). Statuses are read with the regular refresh from 24
  hours before a departure; a ride whose trip id is unknown is looked up again in the departures of its boarding stop.
- A ride is listed until 30 minutes after its expected arrival (scheduled if unknown) and then removed. Without a
  status that confirms the arrival it stays stored, not shown, for 12 hours, as a delay can list it again.

### Journeys

- A journey is kept on the device (`hop.journeys`) with a name, a currency (EUR by default) and an ordered list
  of stays with a section between each two consecutive stays.
- Storage: one versioned device value `{"version": 1, "activeJourneyId", "journeys": [...]}`. A journey holds `id`,
  `name`, `currency`, `startedAt`, `endedAt`, `reportOpened`, `stays`, `sections`, `alternatives` and `unclassified`;
  times are ISO 8601 with the offset of the stay's or stop's zone, prices strings with two decimals at most. Reading
  drops malformed entries one by one (a journey, stay, section, alternative or connection, never the whole value),
  duplicate ids and entries above the limits. A value of a newer version is shown and never written: every control that
  changes journeys is disabled, and the notice says so in a polite live region (not an alert). Every change re-reads,
  changes and writes the value inside the Web Locks lock `hop.journeys`; a `storage` event reloads it in the other tabs;
  a write whose read-back differs is discarded with "This device has no room for the change."
- A stay's kind is `stop`, `place`, `address` or `point` (a map point or typed coordinates). A stay that is not a stop
  keeps the nearest stop within 1000 m, else within 5000 m, to plan from and to it. A stay's zone is the zone of the
  leg it was created from, else its stop's, else the place's, else the device's; `UTC` from `/stops` counts as
  unknown.
- Place search for stays: `GET /api/v1/places?q=&lat=&lon=` answers stops (one per station, under the id `/stops`
  gives), addresses and settlements (an allow-list of categories: city, town, village, hamlet, suburb …; points of
  interest are left out) whose name starts a word with the query, biased towards the position when given.
  `GET /api/v1/places/reverse?lat=&lon=` answers the stops within 300 m first, then addresses and settlements, nearest
  first, each with `distance_m`. Both answer `Place` (`kind`, `id`, `name`, `area`, `lat`, `lon`, `time_zone`,
  `modes`), 422 for invalid parameters and 502 `hop.timetable_unavailable`. The field "Add a stay" also takes
  typed coordinates (`46.1, 14.2`, `46,1; 14,2`).
- A stay is a place (name and coordinates, a stop id when it is a stop) with an arrival date and time (none for the
  first stay), a departure date and time (none for the last), the number of nights and a list of sights entered by
  the user.
- A section's transport is a connection (rides with transfers, as a journey of the planner: per ride the trip id,
  boarding and exit stop, scheduled times, line and operator), a walk or hike, or other transport entered by hand
  (description, departure and arrival). A section without transport warns "Missing transport from X to Y" with "Find
  a connection" (the planner with "From", "To" and "Depart at" filled from the two stays) and "Mark as walk / hike /
  other transport".
- Every ride has a plan (planned departure and arrival, the scheduled times when added, and an optional planned
  price) and a realisation (used / not used, "Paid", an optional price paid, "I have a ticket", actual departure and
  arrival). "Paid" is a flag; a price is 0 or more with at most two decimals, entered by the user in the journey's
  currency. "Buy ticket" opens the ride's ticket link, else the operator's web page, and is hidden without either. The
  actual times are filled from real-time data once the boarding stop is passed and the ride has arrived, and a value
  the user entered is not overwritten.
- Alternative routes: skipping a stay gives an alternative section from the stay before it to the stay after it;
  adding a stay gives alternative sections to and from it. The journey map draws alternatives in another colour and
  dashed; each has "Apply" (it replaces the sections and stays it bypasses in the main route) and "Remove".
- The journey map is the main editor: a click on the map or a place found by name adds a stay, inserted by its
  position along the route; the list of stays beside the map is the keyboard and screen reader equivalent, with
  "Move up", "Move down" and "Remove" per stay. Searching for points of interest is not part of the design.
- Map markers are buttons ("Stay <n>: <name>", "<alternative>: <name>"). A marker or an alternative's line opens a
  non-modal popup (a dialog named by the stay or alternative, closed by Escape or "Close", focus back on the marker)
  with the actions of the list entry and "Show in the list". A click on the map opens the popup "Add a stay here" with
  the place the reverse search finds (a stop within 50 m, else a point named by the place's area or name, else "Place
  at <lat>, <lon>") and "Add as stay", "Add as alternative" and "Cancel". A legend names every line and marker style;
  lines differ by dash pattern as well as colour and have a casing in the colour of the tiles (white on light, black on
  dark tiles).
- A selected journey of the results and the journey details have "Save as my journey" (a new journey with the two
  stops as stays and the connection as the section between them) and "Add to existing journey". A connection whose
  first boarding stop and last exit stop are the places of two consecutive stays fills that section; otherwise a
  dialog asks how to classify it: fills a section (chosen from the list), alternative, new stays, or unclassified
  (kept in the journey's list "Unclassified connections").
- The app checks that the journey lines up: a gap (a section's transport ends elsewhere than the next stay), an
  overlap of two sections' times, or an arrival after the next stay's departure. Each is a warning on the journey and
  on the section; while one stands, the active journey gives no delay advice.
- Journey pages: the list of journeys (`/journeys`), a journey with its map, stays and sections
  (`/journeys/:journeyId`), the report (`/journeys/:journeyId/report`). Rename, delete and the ride's plan and
  realisation use modal-form-kit dialogs with vue-forms validation, errors shown once a field has been touched.

### Active journey

- At most one journey is active. It starts with "Start journey", or by itself while the app is open when its next
  ride departs within 3 hours or it has a ride under way. It ends with "End journey" or 30 minutes after the arrival
  of its last ride, and then opens its report once. An ended journey does not start by itself again.
- Ride statuses (`GET /api/v1/trips/{trip_id}/status`) are requested when the app starts, when a journey is opened
  or shown, and every 30 seconds while the page is visible. For the journey shown (journey mode or its journey page):
  its rides departing between now − 2 h 30 min and now + 30 min or arriving within the last 2 hours or later, and for
  the active journey also its current, next and paid rides. While the active journey is not shown, the app requests
  its current ride, its previous current ride and its last main ride, each while it is within that window: a passed
  boarding stop marks the previous current ride used, and the end 30 minutes after the last ride follows that ride's
  expected arrival on any page.
- The active journey follows the main route. The Overview shows it in place of the route cards (journey mode): the
  current ride (`current-ride.vue`, heading level 3), then the next transfers and sections; below the current ride it
  lists the alternatives that leave from a stay still ahead, each with its next departure and "Switch", which applies
  it. A current ride is named by its heading; its times, delay, platform and freshness are in the current ride map
  above the active journey, and the current ride adds the countdown to its departure or, on board, to its exit stop
  ("Departs in 13 min (3 min late)", "On board: arrives at Kranj in 20 min"), a cancelled exit stop and "Did I miss
  it?". A transport between stays shows its times and state (starts in, ends in). For 10 minutes after a ride has
  arrived the current ride says "Arrived at <stop>"; with no item left it says that all rides have arrived.
- Delay impact: with a delayed current ride the app shows the margin to every following transfer and marks the ones
  that the delay misses. For the next ride marked "Paid" it searches a connection from the current position or the
  current ride's exit stop to that ride's boarding stop arriving before its departure, and offers the earliest; it also
  offers skipping a stay when an alternative catches the paid ride. When nothing catches it, the app says so.
- Catch-up alternative: the offered connection (or a walk at 1.2 m/s over 1.3 × the straight-line distance when the
  paid ride's boarding stop is within 1000 m) is added as the alternative "Via <exit stop>" by "Add to the journey" or
  "Add and switch": from the current section's from stay, with a 0-night stay at the current ride's exit stop (left
  out when that stop is a main stay), a first section with the current section's legs up to the current ride, and a
  second section with the catch-up and the paid ride's section's legs from the paid ride on, to that section's to
  stay. The offer names the main stays it skips.
- Without a connection the active journey shows the stored status with its age and the stale notice (of the current
  ride map while it is shown).
- Current ride map ("Your ride", Overview): while the current part of the active journey is a ride, the app loads the
  ride (`GET /api/v1/trips/{trip_id}`) and loads it again every 30 seconds on the ticks of the active journey's
  scheduler. Above the map: "Board at <stop>" with time, delay and platform before the boarding stop is passed, then
  "Next stop: <stop>" (the first stop not passed and not cancelled, else the exit stop) in a polite live region, and
  "Get off at <stop>" with its expected time and delay. Until the ride has loaded, these come from the ride's stored
  status (else the journey's ride). "Last updated <time>" while the latest load of the facts shown failed, the stale
  notice when they are older than 2 minutes, and "The stops of this ride are not available right now." when the ride
  fails to load. The map draws the ride from the last stop passed after boarding (else the boarding stop, at most the
  stop before the exit) to the exit stop: the path cut between them, the stops between them (cancelled ones faint),
  both ends as markers and the device position, followed while the map is shown, as a dot. Its text version is the
  ordered list "Stops to <exit stop>" of the stops still ahead with expected times, delays, platforms and
  cancellations.

### Journey report and CSV export

- The report compares the plan, which is the main route when the report is shown (after "Switch" or "Apply", the
  applied route), with the realisation, which is every ride marked used (alternative rides included): rides
  (planned, used, not used, cancelled), the time from the first departure to the last arrival, the time on board,
  the price, and the difference of each (realisation minus plan). Values without data are shown as unknown and left
  out of the sums, which then name how many rides they cover.
- "Export CSV" (disabled for a journey without rides) downloads `hop-<name>-<date>.csv`; the date is the first
  departure's date in its stop's zone (`YYYY-MM-DD`). The native app shares the file instead.
- `<name>` is the journey's name with the characters a file system forbids (`< > : " / \ | ? *` and control
  characters) and whitespace replaced by `-`. Runs of `-` collapse into one. Trailing dots and leading and trailing
  `-` are trimmed. The result is cut to 60 code points (not UTF-16 units) and trimmed again, and an empty result is
  `journey`.
- The file is RFC 4180, UTF-8 with a byte order mark, comma separated, with a header row and one row per ride:
  `journey`, `section` (number along the main route, from 1), `route` (`main` or `alternative`), `alternative` (the
  alternative's name, empty for the main route), `ride` (number within the main section, or across the whole
  alternative, from 1), `line`, `operator`, `from`, `to`, `planned_departure`, `planned_arrival`, `actual_departure`,
  `actual_arrival`, `departure_delay_minutes`, `arrival_delay_minutes`, `planned_price`, `price_paid`, `currency`,
  `used`, `paid`, `has_ticket` and `trip_id`. The main route's rides come first by section, then each alternative's
  by the main section its `from` stay starts; unclassified connections are not exported. Times are ISO 8601 with
  the stop's offset, amounts have a decimal point, booleans are `true` or `false`, unknown values are empty cells.

## Accessibility

Accessibility is a primary feature:

- Every screen works with TalkBack and VoiceOver from the first release. The departures and journey lists are
  the primary view and the text equivalent of the map.
- Delay changes are announced through live regions.
- The stale notice ("Not updated since <time>") is a polite live region (`aria-live`, no `status` role, so a panel
  keeps one status region), never an alert. In route cards, the current ride and the current ride map it is not a live
  region.
- The app follows the system font size, `prefers-reduced-motion` and contrast settings.
- On the first start the app asks for an experience: "Simple and large" or "Lively". The choice is stored on
  the device and changes presentation only (density, font scale, animation, contrast). Both meet WCAG 2.2 AA.
  The user guide describes the differences.
- Settings offer a theme: "As system" (the default; follows the device's colour scheme), "Light" or "Dark",
  stored on the device and independent of the experience. The map uses the OpenFreeMap style `liberty`; in the dark
  theme the app turns its colours dark when the style loads (lightness inverted, hue kept: areas and label halos in a
  narrow, desaturated dark range, lines in a wide one, label text in a light one; pattern fills become plain fills),
  so both themes show the same data. Line and marker colours
  follow the theme's tiles; a theme change replaces the map style in place and keeps the view and the drawn routes.
  Every text colour of both themes reaches 4.5:1 on the theme's backgrounds and surfaces; every map line reaches 3:1
  against its casing and the tiles.
- Automated accessibility checks run in the end-to-end tests.

## Languages

Slovenian, English (en-GB), German, Croatian, Serbian in Cyrillic (`sr-Cyrl`, the source) and Serbian in Latin
script (`sr-Latn`, derived by transliteration). The app uses vue-i18n; server texts use vue-i18n-python with the
same message files.

- The message files are `app/src/locales/<locale>.json`, one per locale except `sr-Latn`: its messages are the
  `sr-Cyrl` messages transliterated at build time (`app/src/serbian-latin.ts`, imported as
  `sr-Cyrl.json?latin` through a plugin in `app/vite.config.ts`), so the browser runs no transliteration. Placeholders
  and linked messages stay as written.
- The app starts in the language chosen on the device, otherwise in the first browser language it offers, otherwise
  in English. A Serbian browser language starts in Cyrillic unless it names Latin script (`sr-Latn`).
- The strings of the DynamicForms libraries are under `inputs`, `modal`, `grid` and `filtering` in every message
  file; `@dynamicforms/filtering` ships only English and Slovenian, the other languages of `filtering` are the app's.
  Vuetify's own strings come from Vuetify's locales. Times and lists are formatted with `Intl` for the locale's
  language tag.
- CI checks the message files and the keys the app asks for with `python -m vue_i18n.check`.
