# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.0.1] - 2026-12-23

### Added

- Lively experience with animated city scenes, departure countdowns and colour-coded services. The overview
  shows the next departure at the nearest stop when there are no saved routes or journeys. Journey cards show
  the lines in travel order and highlight the selected connection. My journeys shows the lines of each journey, and
  the departure and arrival instead of the number of stays when the journey is one connection.
- My rides: "I'm taking this connection" and "I'm taking this ride" show the chosen train or connection on the Overview
  with its delay, platform and cancellation until it arrives, with a mark for a bought ticket.
- Project scaffolding: Python package, linting, CI and documentation site.
- CI runs the end-to-end tests in Chromium, Firefox and the Pixel 7 profile against MOTIS with the Slovenian
  timetable, imported once a day.
- Local MOTIS instance with the open IJPP timetable and real-time feeds for Slovenia (`motis/`).
- API: nearby stops, stop search, departures with real-time delay and a destination filter over later stops, and
  the current account.
- Accounts: email sign-up and login, logout, Google and Apple login configured from environment variables, and the
  session token flow for the mobile app, all as API operations under `/api/v1/account`.
- API documentation: ReDoc at `/api/redoc` with a "Try it" button per operation that opens it in Swagger UI
  (`/api/docs`); sessions, errors and data licences documented for every operation.
- Web app: departures from the nearest stop with a map, stop search, destination filter, experience modes,
  settings; in English, Slovenian, German, Croatian and Serbian in Cyrillic and Latin script.
- App icon and logo (`branding/`).
- API: journey planning (`/journeys`) through MOTIS, by departure or arrival time, with earlier and later pages;
  departures of several stops at once; transport modes of stops.
- Web app: "From" and "To" with "Leave now", "Depart at" and "Arrive by"; journeys as cards of two lines (times,
  boarding and alighting stop, time per mode, transfers, arrival delay), the selected one drawn on the map; nearby stops
  within 300 m to add to the departures board, with a setting for the modes included by default; refresh every
  30 seconds with a notice when data is older than two minutes; the reason when the location is not available;
  the last "From" stop when there is no location.
- API: the operator of each departure and journey leg; transport operators as choices by words of the name
  (`/operators/lookup`).
- Web app: favourite operators, marked in the ride details or in the settings and kept on the device; their
  departures carry a "Favourite operator" tag and their journey legs a "Favourite" tag.

- API: ride details (`/trips/{trip_id}`): every stop with times, delay, platform and whether it is passed, operator,
  amenities, ticket link and route line; route lines are simplified and answers compressed.
- Web app: on wide screens the map beside the list; on narrow screens filter, list and details as successive views
  with browser Back; ride and journey details with a stop timeline, transfers and walks.
- Web app: the main navigation in a side drawer: a rail of icons on wide screens, a drawer opened from the "Menu"
  button in the app bar on narrow screens.
- API: the IANA time zone of every stop found by name or nearby.
- Web app: "Depart at" and "Arrive by" in the time zone of the stop, with a hint when its time differs from the
  device's.
- Timetables of 24 countries in Europe (EU countries, Norway and Switzerland), among them the Austrian railways,
  DELFI for Germany and the Swiss national timetable, and Europe-wide coach and night-train operators, with their
  real-time feeds. Not yet included: Italian national rail (only Trenord), Belgium, Portugal, Greece, Cyprus, Malta
  and the Hungarian railways. A trip published by several datasets is merged into one trip. The feed list with
  licences and attribution is one manifest (`motis/feeds.json`), from which the MOTIS configuration of a region
  (`si`, `alps`, `eu`) is generated. Region `eu` has addresses and street routing across Europe; MOTIS imports no
  map tiles.
- Web app: the About page lists the timetable sources by country with their attribution and licence.
- API: departures from a chosen `start` (also in the past), of one `line` or train, and with cancelled departures
  on request (`include_cancelled`); every departure says whether it is `cancelled`.
- API: the state of one ride between a boarding and an exit stop (`/trips/{trip_id}/status`): upcoming, departed,
  arrived or cancelled, with delay and platform at both stops.
- Web app: My routes: pairs of stops saved from the planner, a journey or its details (at most 50, kept on the
  device), renamed and removed on the page "My routes"; route cards on the Overview with the next 3
  connections from the stop of a route nearest to you, within 10, 30 or 100 km or the nearest route only (a
  setting), with "Swap direction", and a card for every route without a location; a change in the delay of the
  connection that was first is announced to screen readers while it is in the answer, also when the delay moves it
  behind the connections the card lists.
- Web app: "Did I miss it?" on Departures and on every route card: a train, line or time searched from
  2 hours before now to 2 hours after it, answered with the ride's countdown, delay and platform, refreshed every
  30 seconds and announced to screen readers only when it changes.
- API: place search (`/places`): stops, towns and other settlements, and addresses by name, optionally biased
  towards a position; places near a position (`/places/reverse`), stops within 300 m first.
- Web app: "My journeys" (`/journeys`) in the main navigation: up to 20 journeys kept on the device, each with its
  dates, number of stays and state, created, renamed and deleted in dialogs. The journey page lists its stays and
  sections, the alternative routes and the unclassified connections, with a map of numbered stay markers and lines
  by transport, a legend, and popups on markers, lines and clicked points. Stays are added by place search, typed
  coordinates or the map, to the main route or an alternative, at the best fit or a chosen position, and are edited,
  moved, removed or skipped; a town, address or map point gets the nearest stop within 1000 m, else within 5000 m. A
  section gets a connection, a walk, hike or other transport, and each ride a plan and realisation. Gaps, overlaps
  and late arrivals of the transport are shown in their sections and counted at the top.
- Web app: journeys are kept as one versioned device value; malformed entries are dropped when it is read, a value
  of a newer version is shown and not changed, changes in other tabs are taken over, and a change the device has no
  room for is not kept.
- Web app: the journey report (`/journeys/:journeyId/report`) compares the plan (the main route) with the
  realisation (every used ride, alternatives included): rides, rides not used and cancelled, travel time, time on
  board and price, each with its difference; a table of every ride; "Export CSV" downloads the rides as
  `hop-<name>-<date>.csv` (UTF-8 with a byte order mark, RFC 4180).
- Web app: every planner connection and its details can be saved as a new journey or added to an existing one, into
  the empty section it fills or, when it fills none, into a chosen section, an alternative route, new stays or
  "Unclassified connections"; "Find a connection" of a journey section opens the planner from that section's stays
  (from a position for a stay without a stop) with a "Use for" button per connection.
- Web app: the active journey: started with "Start journey" or by itself while the app is open when its next ride
  departs within 3 hours or one is under way, ended with "End journey" or 30 minutes after its last ride arrives
  (then its report opens once). While a journey is active, the Overview shows the current ride with its state, delay
  and platform, the alternatives ahead with their next departure and "Switch", the delay impact on every following
  transfer up to the next night, and the transfers and stays coming up. When the delay makes a paid ride
  unreachable, it offers a catch-up connection or walk as a new alternative and names the alternatives that still
  catch it. Actual times, cancellations, platforms and used rides
  are filled from the trip status. Start, end, switch and delay changes are announced to screen readers.
- Web app: "Did I miss it?" in journey mode answers the current ride at once, offers "Search another train", "I
  missed it" and the alternatives still reachable after a missed or cancelled ride.
- API: the walking connection between the places of a journey search (`walk`).
- Web app: "Get moving" reminders for a route card's next connection and for every ride of a journey: a notification
  (or a banner on the page) when it is time to set off, from the expected departure, the walking time from your
  position (opt-in), a reserve and the minutes before; rescheduled when the delay or your position changes; optional
  loud alarm with a choice of sound; defaults in Settings; in the browser, only while the app is open.
- Android and iOS app: the web app in a Capacitor shell (`android/`, `ios/`, no signing data), with the app id, app
  name and API URL set at build time (`HOP_APP_ID`, `HOP_APP_NAME`, `HOP_API_URL`); no login in this
  version.
- Android and iOS app: "Get moving" reminders as local notifications that come also while the app is closed or in the
  background, at the last worked-out set-off time, moved when the app recomputes them; tapping one opens the ride.
- Android and iOS app: the loud alarm on its own Android notification channel at alarm volume, and as a
  time-sensitive notification on iOS.
- Android app: exact alarms with "Alarms & reminders" (`SCHEDULE_EXACT_ALARM`), allowed through "Allow exact alarms";
  without it reminders come as inexact notifications.
- Android app: "Set the alarm in the clock app instead" in the reminder dialog.
- Android and iOS app: the position through the native location service, only while in use.
- Android and iOS app: "Share CSV" in the journey report opens the system share sheet with the CSV file.
- Deployment: PostgreSQL through psycopg, email through Amazon SES (`django-ses`, `AWS_SES_*`), the sender
  `DEFAULT_FROM_EMAIL`, `STATIC_ROOT` and an optional `hop/env.py` that sets environment variables before the
  settings read them; a `locale/` directory for Django translations; the deployment guide.
- Web app: light and dark theme, "As system" by default, chosen in the settings and kept on the device; the map
  follows the theme: in the dark theme the same map with its colours turned dark, and line colours for it.
- Web app: a filter field above the journey list (`walk:<30min transfers:<=1 arrival:<+30min`, words for stops, lines
  and operators; after a name also with spaces, `walk:<30 min`) with field names in the interface language and in
  English, a description of the filter under the field, announced to screen readers when the filter is applied with
  Enter or the search button, and the count of journeys shown for screen readers; the order of the list
  (recommended, departure, arrival, transfers), recommended by default and kept on the device. The journeys guide.
- API: `max_transfers` of `/journeys` limits the transfers of every listed journey; the app sends the transfer limit
  of the filter.
- Web app: the icons of the search field and the other DynamicForms components are part of the app and show without
  the network.
- Web app: every icon, Vuetify's own included, is an SVG bundled with the app; the Material Design icon font is no
  longer loaded (about 440 KiB less to download on the first visit).
- API: one stop by id (`/stops/{id}`), with the transport modes of its station; an unknown id answers 404
  `hop.stop_not_found`.
- Web app: the Overview and Departures pages. The Overview (`/`) shows the current ride map, the active journey,
  the route cards, the next planned journey within 24 hours and links to the nearby stops with "All departures".
  The navigation lists Overview and Departures first.
- Web app: departures and journey planning on one page (`/departures`) with "From", "To" and the time. Without "To" it
  shows the departures board of "From" with nearby stops and "Did I miss it?"; with "To" the journey results, the
  selected journey drawn on the map. `?stop=<id>` opens the board of that stop. Ride and journey details open in place
  of the list (`/departures/ride/:tripId`, `/departures/journey`). The addresses `/plan`, `/plan/journey` and
  `/plan/ride/:tripId` redirect to the Departures page with their query.
- Web app: the departures list names no operator; the operator is in the ride details, and a departure of a favourite
  operator carries a "Favourite operator" tag.
- Web app: a platform is shown only when the timetable knows it ("Platform not known" is not shown), named by the mode
  in the interface language: a track for trains (Slovenian "tir") and a platform for buses (Slovenian "peron"). The
  departures list names its column by the departures listed (track, platform or both).
- Web app: an estimated delay above zero comes with a note that the vehicle can make up a few minutes and the delay
  can also grow suddenly: in the ride details under the boarding stop, for screen readers in the departures and
  journey lists, and on the About page.
- Web app: the current ride map ("Your ride") on the Overview while the active journey is on a ride: "Board at"
  before boarding, then the next stop and "Get off at" the exit stop, the map of the ride from the last stop passed to
  the exit with the stops in between and your position, and the list of the stops still ahead with times, delays,
  platforms and cancellations; reloaded every 30 seconds.
- Web app: a quick start on the Overview for a rider without saved routes and journeys: the nearby stops, or a stop
  search and "Use my location" without a location, and a link to save a route.
- Web app: the About page names the company that runs hop! (Velis d.o.o.) with its address and `hop@velis.si`; in a
  wide browser window at least 30em high a footer shows them on every page.

### Changed

- The About page and the API description say that the data is changed from the original and comes without a warranty; the
  API description also states what the Austrian licence requires of whoever passes the data on. The Austrian licence
  links to its text.
- Timetables published per timetable year (Austria, Switzerland): the next year is downloaded as soon as it is published,
  and the files of a past year are deleted.
- Recommended journeys now rank by expected arrival plus 10 minutes per transfer, including the wait before departure;
  an arrive-by search ranks by the latest departure, 10 minutes earlier per transfer.
- Departures: "From" is the first nearby stop chip, checked, and can be unchecked while another chip is checked;
  chips show no distance; chips of stops that share a name show their direction (`→ Bled`), also in the nearby stops
  API (`direction`); the map shows the nearby stops and "You are here" when the location permission is granted.
- Web app: Vuetify 4 with Material Design 3: button labels are not uppercase, MD3 typography and elevation, and
  Vuetify 4's display breakpoints (the wide layout with the map beside the list from 840 px, sized dialogs and page
  widths by the new thresholds). DynamicForms inputs, grid and dialogs, fastapi-viewsets and vue-cached-icon are
  updated with it. Dialogs opened from code, such as the filter help, are named by their title.
- Delays are labelled by the dataset of the trip: estimates for IJPP, whose real-time feed predicts them from vehicle
  positions, official for the other real-time feeds. The departures and journey lists show the official and riders
  labels; an estimate is named only to screen readers.
- The web app is built to `dist/` in the repository root (also the Capacitor `webDir`).
- Data sources: DERP (o.brezavta.si) is credited next to DUJPP for the IJPP timetable and as the source of the
  Slovenian real-time data, under DERP's terms of use (free use with credit), on the About page and in the API
  documentation. The API documentation names the kind of data under each licence (timetable, real-time or both).
- Licence: the logo files are not covered by the MIT licence; the use of the hop! name and the logo, also in
  forks, is set out in `TRADEMARKS.md`.

### Fixed

- Departures of a stop are only those that depart from it or its platforms: two stops of the same name on both sides
  of a road (Lesce ŽP) no longer both list the departures of both, named after the requested stop, and a board of
  both lists each departure once. Each departure names the stop it departs from. A busy station whose window
  exceeds the stop times MOTIS answers at once is requested in parts instead of failing.
- Web app, light theme: the label of a filled field under the mouse has a contrast of at least 4.5:1.
- API: the ticket link of a journey leg is passed on only when the ticket service answers it, else the start page
  of the ticket service; a ride of `/trips/{trip_id}` gets the start page of its ticket service.
- Web app, stop and place search fields: opening the menu after typing lists the matches for the typed text, in the
  order the search returns them. In Firefox, Shift+Tab from a field's clear button back into the field keeps the
  focus, and Tab or Shift+Tab from an open menu moves the focus in one press. Keys pressed while the menu opens act as
  they do once it has opened. In a narrow field the search text stays beside the chosen stop.
- Web app, date and time fields in Firefox: a typed time replaces the selected part instead of being appended to it.
- API: stop search and nearby stops list a station published by several timetables once, under the id of the dataset
  listed first in the feed manifest (IJPP for Slovenian stations), so stop ids do not depend on the datasets imported.
- Web app, Simple and large experience: the step buttons of a number input keep Vuetify's size, so the field is as
  high as the other fields.
- Web app, journeys: while another page is shown, the active journey's current and last rides are still polled, so
  a journey whose last ride runs late ends 30 minutes after that ride's expected arrival, not its scheduled one.
- Web app: the "Not updated since" notice is not announced as an alert. It is a polite live region, and in route
  cards, the current ride and the current ride map it is not a live region. The notices that routes or journeys were
  saved by a newer version are polite live regions, and the route card's "Connections are not available right now."
  is not announced; neither is an alert.
