# TODO

## Review the data sources

2026-11-27, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

The MOTIS feeds follow the Transitous list for Slovenia and come from the derp-si community project, not from
DUJPP:

- static IJPP timetable: GitLab package `derp-si/gtfs-generators`, a repackaging of the official NAP GTFS
  `https://b2b.nap.si/data/b2b.gtfs`;
- real time: `https://rt.gtfs.derp.si/sources/ijpp/trip_updates`. derp-si derives the vehicle positions from
  the IJPP SIRI VM interface and predicts the delays with TransitClock, so the delays are estimates, not
  official data. `rt.gtfs.derp.si` states no terms of use (contact `ojpp@derp.si`); the IJPP service alerts
  URL in `motis/feeds.json` is not listed on the portal.

To decide:

- what NAP / DUJPP publishes (GTFS, NeTEx, SIRI VM / ET, GTFS-RT), under which terms, and whether an account
  is needed; take the static timetable from NAP directly;
- an official real-time source: ask DUJPP for access (permission addressed to Velis d.o.o., adapter in
  `hopwatch-server`), with derp-si as a fallback;
- written consent from derp-si before production use of `rt.gtfs.derp.si`;
- `delay_source` of the IJPP delays (`estimate` while they come from derp-si).

## Operators not covered

2026-11-27, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

Not in the MOTIS data, because the feeds state no licence or need an account:

- LPP city buses (`https://data.lpp.si/api/gtfs/feed.zip`; real time needs an LPP API key);
- city feeds of Maribor (Marprom), Celje, Kranj, Murska Sobota, and the derp-si manual feeds (Sevnica, Novo
  mesto, Velenje, Brežice, Postojna, Koper, Nova Gorica, Ptuj);

To decide per operator: licence request, permission for Velis d.o.o. (adapter in `hopwatch-server`), or
rider-derived data only.

## Data quality reports for operators

2026-11-27, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

Compare the actual running (real-time feeds, later rider-shared positions) with the published timetable and offer
operators a data quality report where the deviations are significant:

- punctuality by line, stop and hour; sections where the timetable is systematically wrong;
- wrong stop coordinates (vehicles stop elsewhere), missing or extra stops, wrong platforms, trips that do not run;
- accuracy of the operator's own real-time predictions against the actual arrival.

Conditions:

- needs a history of delays and vehicle positions, which nothing stores today: a new server component with a database
  and processing, in `hopwatch-server` (a Velis d.o.o. service, not part of the open core);
- reports derived from CC BY-SA data: decide how their licence follows from the sources.

## Journeys

2026-11-29, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

Implement the journeys as designed in `docs/design/architecture.md` (User interface: Journeys, Active journey,
Journey report and CSV export), in one PR after "My routes":

- stays and sections, a section's transport (connection, walk or hike, other transport), "Missing transport from X to
  Y" with "Find a connection" and "Mark as walk / hike / other transport";
- alternative routes (skip or add a stay) on the journey map with "Apply" and "Remove"; the map as the main editor
  with stays added by click or place search;
- "Save as my journey" and "Add to existing journey" on journey results, the classification of a connection, the
  line-up warnings (gap, overlap, arrival after the next departure);
- the active journey on the start screen with the alternatives and "Switch", the delay impact on transfers and the
  search for a connection that catches the next paid ride, and the journey parts of "Did I miss it?";
- plan and realisation per ride (planned and paid prices entered by the user, currency per journey, EUR by default),
  the report and the CSV export.

Everything stays on the device; syncing with the account is a later decision. Later, outside this work: sharing the
CSV through the share sheet goes with the Capacitor app; storing the corridor of a saved journey for offline use goes
with the offline mode.

## Points of interest in journeys

2026-11-29, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

The journey map (the main journey editor) adds stops by place search. Searching for sights and other points of
interest near a stop, possibly through a travel-guide service, is a later decision; no service is chosen.

## "Get moving" reminder

2026-11-28, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

- For the next connection of a route card and for a ride of a journey section, the app notifies the rider when it is
  time to set off for the boarding stop: departure (expected, with the delay) minus the time to reach the stop minus a
  margin (setting).
- Optional loud alarm for the same moment (alarm sound, also when the phone is silent where the platform allows it):
  Capacitor local notifications with an alarm channel on Android, a time-sensitive / critical alert on iOS.
- The time to reach the stop follows the current position: MOTIS plans from coordinates (`fromPlace` as
  `lat,lon`) with the first mile on foot (`preTransitModes`), later also with public transport to the boarding stop
  (a plan from the position to the boarding stop, arriving by the departure). The reminder is rescheduled when the
  position or the delay changes.
- UI: a bell button on a route card's next connection and on every ride leg of a journey opens the reminder's
  settings: on / off, minutes before, reserve time as a percentage of the time to the stop, loud alarm, alarm
  ringtone, and "set the alarm in the clock app instead" (Android `AlarmClock.ACTION_SET_ALARM`; iOS has no public
  API for the Clock app). The bell shows whether a reminder is set.
- The web version notifies only while the app is open; Capacitor local notifications and alarms follow.

## Library work this app waits for

2026-11-27, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

- `@dynamicforms/vue-grid` (workarounds in `departures-list.vue`, `journey-list.vue` and their specs): no height that
  follows the content up to a maximum (`--departures-list-content-height`); no visually hidden header row (own CSS);
  added records render after the 100 ms windowing throttle (the specs wait for it).
- `@dynamicforms/vuetify-inputs` `df-select` (workarounds in `stop-search.vue`, `nearby-stops.vue`): no separate chip
  text (CSS hides the modes in the chip); no option accessible name (hidden ", " in the content); `minQueryLength`
  counts untrimmed text (own check).
- `dynamicforms-fastapi-viewsets`: the `ApiErrorBody` and `ApiFieldError` schema descriptions name Django and
  pydantic; let the application replace them or word them neutrally. `hopwatch/api/main_test.py` exempts the two
  schemas from the infrastructure check until then.

## Smaller items

2026-11-27, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

- "Support this project" screen (one-time, monthly, yearly support through in-app purchases; a small supporter perk
  so that subscriptions pass store review) belongs to the Capacitor app PR. The app stays free for everyone.
- The German, Croatian and Serbian texts need a native speaker's review before release.

## Platforms reported by riders

2026-11-27, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

Where the timetable has no platform (IJPP has none), ask the rider after the departure whether they found the vehicle
and at which platform, and show the platform to other riders of the same stop and line. Needs a server-side store
of reports, a consistency rule before a platform is shown (several reports agree, recent), the source named as
"riders" like rider delays, and the reports under the rider-derived data licence (ODbL).

## EU timetables: open points

2026-11-29, session 1164b4e8-b9fc-4415-a3b0-91e0f3dba77a.

The EU datasets are in `motis/feeds.json`; the `alps` and `eu` regions have not been imported yet.

- First import of `alps` and `eu`: measure download size, disk after import, import time, peak import memory and
  server memory, and add them to the table in `motis/README.md`. Estimates from the feed sizes: `alps` about 5 GB
  download (OSM 3.4 GB, DELFI 0.6 GB, Switzerland 2 × 0.2 GB), 30–60 GB disk, 1–3 hours, 15–30 GB server memory;
  `eu` about 9 GB download, 50–100 GB disk, 2–5 hours, 25–40 GB server memory. Check whether the whole Europe OSM
  extract (about 36 GB) with tiles and street routing fits into 46 GB of memory.
- Check that Lesce-Bled – München is found as one through trip (merge across IJPP, Austrian railways and DELFI).
- A merged trip's delay is labelled by the dataset in its trip id, which may not be the dataset whose real-time
  feed gave the delay (IJPP estimate on a trip named after DELFI, or the reverse).
- Route classes: Transitous corrects the class of Austrian and German long-distance trains with Lua scripts
  (`scripts/at.lua`, `scripts/de-DELFI.lua`, AGPL, not reusable here). Without an own equivalent (`script:` per
  dataset) these trains have the GTFS class "rail" only.
- Transitous cleans many of these feeds with gtfsclean (`fix: true`: DELFI, Entur, ZET and others); feeds that
  fail the MOTIS import need the same treatment. Duplicate agencies are dropped only where the other dataset is in
  the manifest (`drop_agencies`); Transitous also drops city operators from DELFI (Berlin, Hannover, Karlsruhe …)
  and French networks from the Swiss feed, for which it has separate feeds that Hopwatch does not configure yet.
- Report Hopwatch to `services@mobilitaetsverbuende.at`, as the Austrian data licence asks of apps that use the
  data.
- Real-time feeds derived by third parties without stated terms (HŽPP and Romanian railways from
  `rt.gtfs.baguette.pirnet.si`, ŽSR and European Sleeper from `jbb.ghsq.de`, CZPTT and CIS JŘ from
  `motis.obehy.cz`): ask the publishers for terms, or use the operators' own interfaces.
- Feeds behind credentials (`mvo`, `nap-es`, `otd-ch`): register the accounts and keys for the Hopwatch server.
- Not yet configured: Belgium (developer key), Finnish and Irish real time (API keys), Portugal (licence to review),
  official MÁV (personal account), local networks (France, Poland, Italy and others).
- `/api/v1/operators` reads every zip in `motis/data/gtfs/`, also feeds of a region fetched earlier and not imported
  now (the fetch removes only files that belong to no dataset of the manifest).
