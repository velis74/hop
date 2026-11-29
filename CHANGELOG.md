# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.0.1] - 2026-11-29

### Added

- Project scaffolding: Python package, linting, CI and documentation site.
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
- Web app: "From" and "To" with "Leave now", "Depart at" and "Arrive by"; journeys drawn on the map; nearby stops
  within 300 m to add to the departures board, with a setting for the modes included by default; refresh every
  30 seconds with a notice when data is older than two minutes; the reason when the location is not available;
  the last "From" stop when there is no location.
- API: the operator of each departure and journey leg; the list of transport operators (`/operators`).
- Web app: favourite operators, marked from a departure or in the settings and kept on the device; their
  departures and journey legs carry a "Favourite" tag.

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
  (`si`, `alps`, `eu`) is generated.
- Web app: the About page lists the timetable sources by country with their attribution and licence.
- API: departures from a chosen `start` (also in the past), of one `line` or train, and with cancelled departures
  on request (`include_cancelled`); every departure says whether it is `cancelled`.
- API: the state of one ride between a boarding and an exit stop (`/trips/{trip_id}/status`): upcoming, departed,
  arrived or cancelled, with delay and platform at both stops.
- Web app: My routes: pairs of stops saved from the planner, a journey or its details (at most 50, kept on the
  device), renamed and removed on the page "My routes"; route cards on the start screen with the next 3
  connections from the stop of a route nearest to you, within 10, 30 or 100 km or the nearest route only (a
  setting), with "Swap direction", and a card for every route without a location.
- Web app: "Did I miss it?" on the start screen and on every route card: a train, line or time searched from
  2 hours before now to 2 hours after it, answered with the ride's countdown, delay and platform, refreshed every
  30 seconds and announced to screen readers only when it changes.

### Changed

- Delays are labelled by the dataset of the trip: estimates for IJPP, whose real-time feed predicts them from vehicle
  positions, official for the other real-time feeds.
- Licence: the logo files are not covered by the MIT licence; the use of the Hopwatch name and the logo, also in
  forks, is set out in `TRADEMARKS.md`.

### Fixed

- API: stop search and nearby stops list a station published by several timetables once, under the id of the dataset
  listed first in the feed manifest (IJPP for Slovenian stations), so stop ids do not depend on the datasets imported.
