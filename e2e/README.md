# End-to-end tests

Scenario tests of the app in a real browser against the real development servers and MOTIS. Answers are replayed
from recorded fixtures or rewritten with `page.route` only where a scenario needs a state the live timetable cannot
give on demand: failures in `refresh.e2e.ts`, delays, platforms and failures in `missed.e2e.ts` and `routes.e2e.ts`,
the trip status that the live region scenario of `missed.e2e.ts` polls (the first live answer, repeated),
the trip status, journeys and departures answers of the active journey in `my-journeys-*.e2e.ts`
(`fixtures/my-journeys-*.json`), the connections, walking time and trip status answers in `get-moving.e2e.ts`
(with stubs of `Notification`, `AudioContext` and the position watch), and the trip status and ride answers of
the ride on the Overview in `overview.e2e.ts` (with a stub of the refused location).
They select elements only by role and accessible name, and every page is checked with axe (no serious or critical
WCAG 2.2 A/AA violations).

| File | Covers |
| --- | --- |
| `experience.e2e.ts` | experience dialog, its persistence, settings (experience, theme, language), reduced motion |
| `overview.e2e.ts` | Overview page: "Start here" (nearby stop links, "All departures", "Save a route you ride often", "Find a stop" and "Use my location" without location), "No stops within", route cards with a saved route, "Next journey" within 24 h, "Your ride" of the active journey (map, next stop, exit, boarding stop, stops list), navigation order with titles of Overview and Departures, old `/ride/…`, `/journey`, `/plan` and `/plan/ride/…` addresses |
| `departures.e2e.ts` | Departures page without "To": departures from the nearest stop, "From" search, an unknown stop in `?stop=`, map and its attribution, live region, refresh |
| `journeys.e2e.ts` | Departures page with "To": "From"/"To" form, journey list, "Earlier"/"Later", "Depart at"/"Arrive by" in the stop's time zone with the time hint (browser in other zones), swap, map, clearing "To" with its clear button (the departures board of "From" again), chosen stop as the field's description |
| `journey-filter.e2e.ts` | filter field above the journey list (time per mode with spaced units, transfers, times, delay, words, relative times, the transfer limit sent to the API, description and errors, "Search" and "Search help" buttons, count of journeys shown), unselecting a hidden journey, "Order" (kept after a reload), English field names in Slovenian |
| `departures-one-page.e2e.ts` | Departures page with "From", "To" and the time: navigation without "Plan", old `/plan`, `/plan/journey` and `/plan/ride/…` addresses, the board and nearby stops of "From" alone (`?stop=` or search), journeys after choosing "To" ("Find journeys" and "Change" on narrow screens) and the board again after clearing it, ride and journey details in place of the list and back (button and browser Back), no operator column, the operator in the ride details, no "Platform not known" |
| `nearby-stops.e2e.ts` | Departures page: "Nearby stops" chips with the board stop first, merged departures, "Add a stop", "Include nearby stops by default" setting |
| `departures-own-stop.e2e.ts` | Departures of a stop only from that stop (the two "Lesce ŽP" stops across the road), no departure twice on a board of both, the board stop's chip unchecked and the last checked chip kept, no distances on chips, the direction of same-name stops, chips toggled by Space and Enter |
| `refresh.e2e.ts` | refresh every 30 s, on visibility and after a frozen page; "Not updated since" (fake clock) |
| `favourites.e2e.ts` | marking an operator as favourite in the ride details, "Favourite operator" tag of its departures, "Favourite operators" setting (list of favourites, adding one found by name, removing) |
| `accounts.e2e.ts` | sign-up, log-out, failed and keyboard log-in, social login buttons |
| `details.e2e.ts` | ride details (stop timeline, entry and exit, travel time, amenities, ticket), journey details (rides, transfers with waiting time, walks, totals), unknown ride |
| `about.e2e.ts` | link from the results to the About page, every data source, map and app licence link |
| `layout.e2e.ts` | Departures page, wide screens: form on top, departures board or journeys and sticky map side by side, details in the list column; narrow screens: form → board → ride details and back, form → journeys → details and back, collapsed form summary |
| `routes.e2e.ts` | "My routes" page (list, rename, remove, focus), "Save route" from the form, the journey list and the journey details, duplicates, the cap of 50 routes, stored value (malformed entries, newer version), two tabs, route cards on the Overview (radius, nearest route, "Show all my routes", connections, dates after midnight, "Swap direction", refresh and "Not updated since", states, favourites, announced delays, viewport), without location, radius setting, Slovenian |
| `my-rides.e2e.ts` | taking a ride to a chosen stop from its details, its ticket, My rides on the Overview, removing it, focus |
| `missed.e2e.ts` | "Did I miss it?" dialog (with the departures board, not with the journeys), line and time searches, no match, the answer panel (countdown, live region, refresh, "Details", "Close"), focus and keyboard, in route cards (one panel at a time) |
| `my-journeys-list.e2e.ts` | "My journeys" page (navigation, empty text, "New journey", list items with dates, stays and state, rename, delete, focus, the cap of 20), stored value (malformed entries, newer version, two tabs, no room on the device), unknown journey, Slovenian |
| `my-journeys-editor.e2e.ts` | journey page (layout, map region, legend, map style by theme, markers and popups, adding a stay by name, coordinates or map click, best fit, alternatives, the cap of 30 stays), stays and sections (edit, move, remove, focus), section transport (connection, walk / hike / other transport, plan and realisation), alternatives (names, skip, apply, remove, the cap of 10), unclassified connections, stored value rules, line-up check, keyboard-only editing |
| `my-journeys-save.e2e.ts` | "Save as my journey" and "Add to existing journey" in the journeys of the Departures page, filling a section, "Where does this connection go?", "Classify", "Find a connection" for a section ("Finding transport", "Use for", "Depart at", a stay without a stop) |
| `my-journeys-active.e2e.ts` | "Start journey", auto start and auto end, "End journey", journey mode on the Overview in place of the route cards (current ride with its countdown while "Your ride" shows the stops, platform and exit, arrived and other transport, coming up, alternatives ahead, "Switch", delay announcements), realisation from the trip status, delay impact and paid rides (recorded fixtures), "Did I miss it?" in journey mode |
| `my-journeys-report.e2e.ts` | report page, "Plan and realisation" and "Rides" tables, "Export CSV" (file name rules, byte-exact file) |
| `get-moving.e2e.ts` | "Get moving" bells on route cards and journey rides (names, status texts, size), the reminder dialog (defaults, validation, "Remind me" off, Cancel and Escape, focus, keyboard), the stored value, set-off time with the walk (planned, estimated, too far, at the stop, no location), reserve and minutes before, delay and position changes, the location window, "Use my location" off and "Stop using my location", system notification (permission granted, asked on Save, refused constructor) and its click, in-page banner, alert and sound, loud alarm with "Stop alarm", Escape and the 60 s limit, cancelled and departed rides, route and journey removal, "Swap direction", reload past the set-off and past the departure, two tabs and a newer stored version, Settings defaults, Slovenian, axe in both experiences and themes |
| `navigation.e2e.ts` | main navigation: the drawer on narrow screens ("Menu", Escape, scrim, a followed link closes it and marks the page), the rail of named icons on wide screens (hover, keyboard focus), item size by experience |
| `support.ts` | `test` (Firefox: pages without ARIA element reflection in their own script world), fixture constants and shared helpers |
| `routes-support.ts` | saved route fixtures (`hop.routes`, `hop.routeRadius` seeded before the page loads), card and list helpers, Ljubljana times |
| `my-journeys-support.ts` | journey fixtures (`hop.journeys` seeded before the page loads, the stays of the fixture stops, the example of the stored value), builders from `/api/v1/journeys` itineraries, replayed trip status, journeys and departures answers, the recorded fixtures in `fixtures/my-journeys-*.json` |

## Running

```bash
docker compose -f motis/docker-compose.yml up -d motis   # MOTIS on 127.0.0.1:8180 (motis/README.md)
scripts/dev.sh                                           # Django 8100, FastAPI 8101, Vite 5180
npx playwright install chromium firefox                  # once
npm run test:e2e                                         # all projects: desktop Chromium, desktop Firefox, Pixel 7
npm run test:e2e -- --project=chromium departures        # one project, one file
```

The map scenarios need WebGL. The Firefox project gets it through EGL (`MOZ_WEBGL_FORCE_EGL`, `webgl.force-enabled`
in `playwright.config.ts`), so headless Firefox renders the maps also without a GPU, with Mesa's software renderer.

`HOP_BASE_URL` points the tests at another address than `http://127.0.0.1:5180`.

CI runs the tests on every pull request and every push to `main` (job `e2e` of `.github/workflows/ci.yml`), one job
per project (`chromium`, `firefox`, `mobile`), each with its own MOTIS and development servers:

- Job `motis` fetches region `si` and imports it, once a day (UTC): the downloaded feeds, the OSM extract and the
  import are kept in the Actions cache under a key of the feed manifest, the fetch script, the MOTIS version and the
  date. The first run of a day starts from the previous cache, downloads only the files that changed on the servers
  and imports again; later runs of the day restore the cache only. A cache saved by a pull request is visible to that
  pull request only, and one saved on `main` to every pull request.
- When the fetch fails, the tests run on the previous cache of the same manifest, fetch script and MOTIS version, and
  the job log and summary of `motis` say so. Job `motis` fails only when there is no such cache.
- The MOTIS configurations (`motis/data/config.yml`, `motis/data/import/config.yml`) stay out of the cache, because a
  feed's credentials go into them; each e2e job writes them from the manifest before it starts MOTIS.
- The development servers run as `scripts/dev.sh` starts them, with the SQLite database in `var/` and no social
  login providers.
- A test runs once, without retries, locally and in CI. The Playwright report, with the trace of every failed test,
  is uploaded only when a job fails or is cancelled, and kept for one day; the job log then ends with the last lines
  of the development servers' and MOTIS's logs.
- A new push to a pull request cancels the checks still running for it; runs on `main` are not cancelled. Job
  `motis` stops after 30 minutes and every e2e job after 60.

The timetable is live in CI too. A run between 21:00 and 05:30 Ljubljana time (20:00 to 04:30 UTC in winter, 19:00 to
03:30 UTC in summer) skips the assertions on the contents of the departure list, and scenarios that need a departure
or connection the timetable does not have at that time skip with the reason, such as "no suitable departure found";
such a run passes with more skipped tests than one in the day. Scenarios about times later in the day skip in the last
hours before midnight ("three hours from now is tomorrow in Ljubljana", "it is later than 23:45 today"). The job's log
lists every skipped test.

## Fixture

The browser is placed at 46.0584, 14.5127, about 20 m from Ljubljana railway station (MOTIS stop
`ijpp_1122804`); the time zone is `Europe/Ljubljana`. Journeys go to "Kranj" (`ijpp_1122811`), the stop search
uses "Ljubljana" and "Lesce-Bled", and the nearby stop is the bus station "Ljubljana AP" (`ijpp_1168813`, about
160 m away). Some scenarios run with geolocation denied.

Route scenarios seed `localStorage['hop.routes']` and `hop.routeRadius` with an init script before the
first page of the tab loads; a reload keeps what the app stored since. The fixture routes use Ljubljana, Kranj,
Lesce-Bled, Jesenice, Celje, Koper, Maribor and Ptuj, and made-up stops about 700 km away. Scenarios that need a
departure or a connection take it from the API first and are skipped with "no suitable departure found" when none
fits; delays, platforms and failures are rewritten with `page.route`.

Journey scenarios seed `localStorage['hop.journeys']` the same way and set the browser time with Playwright's
clock: journeys of 1 and 2 December 2026 seen from 29 November 2026, so nothing is polled or started. Scenarios of the
active journey, delays, cancellations, the paid-ride search and "Did I miss it?" use synthetic trip ids, and every
trip status, journeys and departures request they make is answered from `fixtures/my-journeys-*.json` or a status
built from the stored ride, whatever the real time. Saving a real connection and planning a section use live answers:
the connection departs at least 3 minutes later, so no ride departs during the scenario, and the scenario is skipped
with "no suitable connection found" when none fits.

The fixture needs the Slovenian datasets, which every MOTIS region includes (`si`, `alps`, `eu`; motis/README.md).
Departures come from the imported timetable for the current time:

- Between 21:00 and 05:30 Ljubljana time the fixture stop has too few departures in the next 60 minutes, and the
  assertions on the list contents are skipped.
- Many service calendars in the current IJPP feed end on 2026-12-13. From 14 December 2026 the fixture stop has
  almost no departures until the feed with the new timetable is fetched and imported again (motis/README.md).

The social login buttons are expected exactly for the providers that `/api/v1/account/providers` lists, so the
tests pass with and without configured providers.

Each sign-up scenario creates a new user `e2e-<time>-<random>@example.com` in the development database.
