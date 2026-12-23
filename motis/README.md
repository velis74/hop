# MOTIS for local development

hop! runs its own [MOTIS](https://github.com/motis-project/motis) instance (v2.11.4, official image
`ghcr.io/motis-project/motis:2.11.4`) for timetables, real-time updates, stop search and street routing. The API
listens on <http://127.0.0.1:8180>; the MOTIS web UI is served on the same address.

| Path | Content |
| --- | --- |
| `feeds.json` | manifest: regions, datasets with URLs, real-time feeds, credentials, licences and attribution |
| `docker-compose.yml` | `motis-import` (profile `import`) and `motis` (server) |
| `data/config.yml` | MOTIS configuration of the fetched region, generated from `feeds.json` (not in git, may hold credentials) |
| `data/` | downloaded inputs and the imported database in `data/import/` (not in git) |
| `samples/` | trimmed real API responses |

## Fetch, import and run

```bash
scripts/fetch-motis-data.sh [region]                               # feeds and OSM into motis/data/, writes data/config.yml
docker compose -f motis/docker-compose.yml run --rm motis-import   # writes motis/data/import/
docker compose -f motis/docker-compose.yml up -d motis             # API on 127.0.0.1:8180
curl http://127.0.0.1:8180/api/v1/health                           # {"rt":true,"gbfs":false}
docker compose -f motis/docker-compose.yml down                    # stop
```

The region is the script's argument, else `HOP_MOTIS_REGION`, else `eu`. The script runs
`scripts/motis_feeds.py fetch`; `uv run python scripts/motis_feeds.py config --region <region>` writes the
configuration again from the files already downloaded. A dataset whose file is missing (failed download, credentials
not set) is left out of the configuration and reported; a download that is not a zip archive keeps the previous file.
The fetch removes zip files in `data/gtfs/` that belong to no current dataset of the manifest and OSM files directly in
`data/`. A dataset of one timetable year has its last day in `valid_until`; from the next day it is not downloaded or
configured and the fetch deletes its file. The server stops using it after the next import and restart. The dataset of
the next year is added to the manifest by hand; the fetch prints a warning from 30 days before the last day.

- `si`: Slovenia only; the e2e fixture needs this region at least (stop ids `ijpp_…`).
- `alps`: Slovenia and its neighbours, with Germany, Switzerland and Europe-wide operators (the rail datasets of a
  through train such as Lesce-Bled – München).
- `eu`: every dataset in the manifest.

`HOP_MOTIS_OSM` (space-separated Geofabrik paths, e.g. `europe/dach europe/slovenia`) replaces the region's OSM
extracts. Several extracts are merged with `osmium merge` (package `osmium-tool`) into
`data/osm/merged-<hash>.osm.pbf`, named after the extract set, so regions with the same extracts share it; the merge
runs only when an extract is newer than the merged file.
Timetables outside the OSM area are routed by stop: footpaths between stops are straight lines, stop search works,
but there is no address search or street routing from a coordinate there. The `eu` region reads the extract of the
whole of Europe. MOTIS imports no map tiles (the app's map uses OpenFreeMap tiles).

Credentials are read from environment variables (table below) and are never committed; `data/config.yml` contains
the real-time API keys and is readable only by its owner. Datasets that need credentials which are not set are skipped.

| Region | Download | Disk after import | Import time | Server memory |
| --- | --- | --- | --- | --- |
| `si` | about 370 MB | under 1.3 GB in total | minutes | about 350 MB |
| `eu` | about 40 GB (OSM of Europe 36 GB) | about 100 GB (`data` 37 GB, `import` 62 GB); a refresh keeps the previous import too | about 25 minutes (after a 20-minute download) | about 19 GB |

The containers run as UID/GID 1000; set `MOTIS_UID` / `MOTIS_GID` when `motis/data/` belongs to another user.

The static feeds are snapshots: the timetable only covers the service days the downloaded feed contains. Refresh by
running the fetch script and the import again, then restart the server (`docker compose -f motis/docker-compose.yml
restart motis`). A file the server reports as not modified is not downloaded again; an interrupted OSM download
continues from where it stopped, unless the file changed on the server. Real-time feeds are polled every 60 seconds.

The configuration merges the same trip found in several datasets (`merge_dupes_intra_src`, `merge_dupes_inter_src`)
and links stops of different datasets within 100 m, so that a through train published by several datasets (such as
Ljubljana – München in IJPP, the Austrian railways and DELFI) is one trip. Agencies a dataset publishes that another
configured dataset also has (FlixBus in DELFI, Entur and Fintraffic; Austrian and German operators in the Swiss
feed …) are left out with a generated import script, `data/scripts/<tag>.lua`.

## API used by the backend

All times are UTC (ISO 8601). Stop ids carry the dataset tag as prefix (`ijpp_1122804`). Coordinates are
`latitude,longitude`.

| Need | Request | Sample |
| --- | --- | --- |
| Stops in a bounding box | `GET /api/v6/map/stops?min={minLat},{minLon}&max={maxLat},{maxLon}` | `samples/map-stops.json` |
| Stops nearest to a coordinate | `GET /api/v1/reverse-geocode?place={lat},{lon}&type=STOP&numResults=10` | `samples/reverse-geocode-stops.json` |
| Stop search by name | `GET /api/v1/geocode?text={text}&type=STOP` (optional `place={lat},{lon}` bias, `language=sl`) | `samples/geocode.json` |
| Places (stops, addresses, OSM places) by name | `GET /api/v1/geocode?text={text}&numResults=100` (optional `place={lat},{lon}&placeBias=5`) | `samples/geocode-places.json` (`Bled`), `samples/geocode-places-lesce-bled.json`, `samples/map-stops-lesce-bled.json` |
| Addresses and OSM places nearest to a coordinate | `GET /api/v1/reverse-geocode?place={lat},{lon}&numResults=20` | `samples/reverse-geocode.json` (46.0584, 14.5127), `samples/reverse-geocode-empty.json` (43.5000, 13.5000) |
| Departures with real time | `GET /api/v6/stoptimes?stopId={id}&n={count}&fetchStops=true` | `samples/stoptimes.json` |
| Later stops of a trip | `GET /api/v6/trip?tripId={tripId}&detailedLegs=false` | `samples/trip.json` |
| Ride details with the path | `GET /api/v6/trip?tripId={tripId}` | `samples/trip-detailed.json` |
| Journey planning | `GET /api/v5/plan?fromPlace={stopId or lat,lon}&toPlace={stopId}&time={ISO}&arriveBy={bool}` (optional `pageCursor`) | `samples/plan.json` |
| One stop and the routes serving it (404 for an unknown stop) | `GET /api/v6/stop?stopId={id}` | `samples/stop.json` |

- `stoptimes`: each `stopTimes[]` entry has `place.departure` (real-time estimate when available) and
  `place.scheduledDeparture`; the delay is their difference. `realTime` is `true` when the trip has real-time data;
  `place.departureTimestampReason` is `SCHEDULED`, `PREDICTED`, `PROPAGATED` or `NO_RT_DATA`. Platforms are
  `place.track` / `place.scheduledTrack`; the current Slovenian feeds publish none. `cancelled`, `tripCancelled` and
  `place.alerts` (GTFS-RT service alerts) are included. `fetchStops=true` adds `nextStops` (later stops with times)
  to each departure; it is marked experimental in the MOTIS API. Other parameters: `time`, `window` (seconds),
  `mode` (e.g. `RAIL,BUS`), `radius`, `pageCursor` (`nextPageCursor` / `previousPageCursor` in the response).
- `trip` returns the trip as an itinerary with one leg per trip segment; `legs[].intermediateStops` hold the stops
  between `from` and `to`, each with real-time and scheduled times. `tripId` comes from a stop time or leg and
  includes the service date (`20261127_08:56_ijpp_465929`), so it is valid only for that day. An unknown trip
  answers 404, a malformed `tripId` 400. `legGeometry` (encoded polyline) is empty with `detailedLegs=false`.
  `bikesAllowed` and `wheelchairAccessible` (`ACCESSIBLE`, `NOT_ACCESSIBLE`, `UNKNOWN`) describe the vehicle.
- `geocode` and `reverse-geocode` answer `Match` objects of `type` `STOP` (`id` the stop id), `ADDRESS` (`id`
  empty; `street` and `houseNumber` for a numbered address) and `PLACE` (`id` the OSM id, such as `node/862116228`;
  `category` such as `town`, `village`, `place_6` for a city, `pub_16` for a point of interest, `none` for indoor
  rooms and other untagged features). The area with `default: true` in `areas[]` is the municipality. `tz` is
  missing outside the zones of the OSM extract. An answer may repeat a match, also under another name form of the
  same id (`Bleda` for `Bled`).
- The full API description is the `openapi.yaml` of the MOTIS release.

## Data sources, licences and attribution

The feed list follows [Transitous](https://github.com/public-transport/transitous) (`feeds/*.json`). Only feeds
whose licence or terms allow reuse in hop! are configured. The tables below, `app/src/data-sources.json` (About
page) and `hop/data_sources.json` (API documentation, delay source) are generated from `feeds.json`:

```bash
uv run python scripts/motis_feeds.py docs           # after every change of feeds.json
uv run python scripts/motis_feeds.py docs --check   # exit code 1 when a generated file is out of date
```

<!-- feeds:start (generated by scripts/motis_feeds.py docs) -->

| Region | Content | OSM extracts (Geofabrik) |
| --- | --- | --- |
| `si` | Slovenia: the IJPP national timetable and Kranjska Gora local buses | `europe/slovenia` |
| `alps` | Slovenia, Austria, Germany, Switzerland, Croatia, northern Italy and Europe-wide operators | `europe/slovenia`, `europe/croatia`, `europe/austria`, `europe/germany/bayern`, `europe/switzerland`, `europe/italy/nord-est` |
| `eu` | Every dataset in the manifest (24 countries and Europe-wide operators) | `europe` |

| Dataset tag | Country | Content | URL | Real time | Licence | Attribution | Regions |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ijpp` | SI | National timetable: intercity and suburban buses, SŽ trains and international trains to and through Slovenia | `https://gitlab.com/api/v4/projects/derp-si%2Fgtfs-generators/packages/generic/IJPP/latest/ijpp_intl_gtfs.zip`, [source](https://nap.si/en/datasets_details?id=6fc3966a-5e3f-cf10-1df3-70d3af14d03d) | `https://rt.gtfs.derp.si/sources/ijpp/trip_updates` under [DERP terms of use](https://o.brezavta.si), [DERP, o.brezavta.si](https://o.brezavta.si)<br>`https://rt.gtfs.derp.si/sources/ijpp/service_alerts` under [DERP terms of use](https://o.brezavta.si), [DERP, o.brezavta.si](https://o.brezavta.si) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | [DUJPP, nap.si](https://nap.si); SŽ – Potniški promet; [DERP, o.brezavta.si](https://o.brezavta.si) | si, alps, eu |
| `kranjskagora` | SI | Kranjska Gora local buses | `https://jbb.ghsq.de/gtfs/si-kranjska-gora.gtfs.zip`, [source](https://nap.si/en/datasets_details?id=b1f8aacc-e144-490c-a1d7-d0b07c2e8ac3) | – | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | [DUJPP, nap.si](https://nap.si) | si, alps, eu |
| `at-rail-2026` | AT | All rail services in Austria (ÖBB, Westbahn, regional railways and international trains), timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/66/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-rail-2027` | AT | All rail services in Austria (ÖBB, Westbahn, regional railways and international trains), timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/66/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-carinthia-2026` | AT | Regional buses and on-demand services of Carinthia (Kärntner Linien), timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/78/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-carinthia-2027` | AT | Regional buses and on-demand services of Carinthia (Kärntner Linien), timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/78/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-salzburg-2026` | AT | Regional and city transport of the Salzburger Verkehrsverbund, timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/73/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-salzburg-2027` | AT | Regional and city transport of the Salzburger Verkehrsverbund, timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/73/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-tyrol-2026` | AT | Regional and city transport of the Verkehrsverbund Tirol, timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/76/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-tyrol-2027` | AT | Regional and city transport of the Verkehrsverbund Tirol, timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/76/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-styria-2026` | AT | Regional and city transport of the Verbund Linie (Styria), timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/79/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-styria-2027` | AT | Regional and city transport of the Verbund Linie (Styria), timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/79/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-upper-austria-2026` | AT | Regional transport of the OÖ Verkehrsverbund, timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/77/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-upper-austria-2027` | AT | Regional transport of the OÖ Verkehrsverbund, timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/77/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-linz-2026` | AT | Linz city transport (Linz AG Linien), timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/74/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-linz-2027` | AT | Linz city transport (Linz AG Linien), timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/74/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-east-2026` | AT | Vienna, Lower Austria and Burgenland (Verkehrsverbund Ost-Region), timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/80/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-east-2027` | AT | Vienna, Lower Austria and Burgenland (Verkehrsverbund Ost-Region), timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/80/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-vorarlberg-2026` | AT | Regional transport of the Verkehrsverbund Vorarlberg, timetable year 2026; valid until 2026-12-12 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/75/2026/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `at-vorarlberg-2027` | AT | Regional transport of the Verkehrsverbund Vorarlberg, timetable year 2027; valid until 2027-12-11 | `https://data.mobilitaetsverbuende.at/api/public/v1/data-sets/75/2027/file` (credentials `mvo`), [source](https://data.mobilitaetsverbuende.at) | – | [Datenlizenz Mobilitätsverbünde Österreich](https://data.mobilitaetsverbuende.at/api/public/v1/licenses/1/versions/2/files/en) | [Data source: Mobilitätsverbünde Österreich OG - data.mobilitaetsverbuende.at](https://data.mobilitaetsverbuende.at) | alps, eu |
| `de-delfi` | DE | National timetable of Germany: DB long-distance and regional trains, all regional and city transport; agencies left out when the dataset in brackets is configured: FlixBus-de (`eu-flixbus`), EUROSTAR (`fr-eurostar`), SNCF (`fr-sncf`) | `https://www.opendata-oepnv.de/ht/de/datensaetze/sharing?tx_vrrkit_view%5Bsharing%5D=eyJkYXRhc2V0IjoiZGV1dHNjaGxhbmR3ZWl0ZS1zb2xsZmFocnBsYW5kYXRlbi1ndGZzIn0`, [source](https://www.opendata-oepnv.de) | `https://germany.motis-project.org/gtfsrt` under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), [DELFI e.V., mobilithek.info](https://mobilithek.info)<br>`https://stc.traines.eu/mirror/german-delfi-gtfs-rt/latest.original.gtfs-sa.pbf` under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), [DELFI e.V., mobilithek.info](https://mobilithek.info) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [DELFI e.V., opendata-oepnv.de](https://www.opendata-oepnv.de) | alps, eu |
| `ch-2026` | CH | National timetable of Switzerland (SBB and all operators), timetable year 2026; valid until 2026-12-12; agencies left out when the dataset in brackets is configured: DB Regio AG Baden-Württemberg (`de-delfi`), FPLAN VHB SBP (`de-delfi`), FPLAN BOD RAB OMP (`de-delfi`), Südbadenbus (`de-delfi`), SWEG Südwestdeutsche Landesverkehrs-GmbH (`de-delfi`), Verkehrsverbund Hegau-Bodensee (`de-delfi`), Verkehrsverbund Vorarlberg (`at-vorarlberg-2026`, `at-vorarlberg-2027`), Verkehrsverbund Tirol (`at-tyrol-2026`, `at-tyrol-2027`), Société Nationale des Chemins de fer Français (`fr-sncf`) | `https://data.opentransportdata.swiss/de/dataset/timetable-2026-gtfs2020/permalink`, [source](https://opentransportdata.swiss) | `https://api.opentransportdata.swiss/la/gtfs-rt` (credentials `otd-ch`)<br>`https://api.opentransportdata.swiss/la/gtfs-sa` (credentials `otd-ch`) | [opentransportdata.swiss terms of use](https://opentransportdata.swiss/en/terms-of-use/) | [opentransportdata.swiss](https://opentransportdata.swiss) | alps, eu |
| `ch-2027` | CH | National timetable of Switzerland (SBB and all operators), timetable year 2027; valid until 2027-12-11; agencies left out when the dataset in brackets is configured: DB Regio AG Baden-Württemberg (`de-delfi`), FPLAN VHB SBP (`de-delfi`), FPLAN BOD RAB OMP (`de-delfi`), Südbadenbus (`de-delfi`), SWEG Südwestdeutsche Landesverkehrs-GmbH (`de-delfi`), Verkehrsverbund Hegau-Bodensee (`de-delfi`), Verkehrsverbund Vorarlberg (`at-vorarlberg-2026`, `at-vorarlberg-2027`), Verkehrsverbund Tirol (`at-tyrol-2026`, `at-tyrol-2027`), Société Nationale des Chemins de fer Français (`fr-sncf`) | `https://data.opentransportdata.swiss/de/dataset/timetable-2027-gtfs2020/permalink`, [source](https://opentransportdata.swiss) | `https://api.opentransportdata.swiss/la/gtfs-rt` (credentials `otd-ch`)<br>`https://api.opentransportdata.swiss/la/gtfs-sa` (credentials `otd-ch`) | [opentransportdata.swiss terms of use](https://opentransportdata.swiss/en/terms-of-use/) | [opentransportdata.swiss](https://opentransportdata.swiss) | alps, eu |
| `hr-hz` | HR | Croatian railways (HŽ Putnički prijevoz) | `https://gitlab.com/api/v4/projects/vekejsn%2Fgtfs-generators/packages/generic/hzpp-gtfs/latest/hzpp_gtfs.zip`, [source](https://www.hzpp.hr) | – | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [HŽ Putnički prijevoz](https://www.hzpp.hr) | alps, eu |
| `hr-zet` | HR | Zagreb trams and buses | `https://zet.hr/gtfs-scheduled/latest`, [source](https://www.zet.hr/odredbe/datoteke-u-gtfs-formatu/669) | `https://zet.hr/gtfs-rt-protobuf` | [Otvorena dozvola](https://data.gov.hr/otvorena-dozvola) | [Public dataset by ZET provided under Open license, dataset source http://www.zet.hr/odredbe/datoteke-u-gtfs-formatu/669](http://www.zet.hr/odredbe/datoteke-u-gtfs-formatu/669) | alps, eu |
| `it-trenord` | IT | Regional trains of Lombardy and the Malpensa Express | `https://www.dati.lombardia.it/download/3z4k-mxz9/application%2Fzip`, [source](https://www.dati.lombardia.it) | – | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Regione Lombardia, dati.lombardia.it](https://www.dati.lombardia.it) | alps, eu |
| `eu-flixbus` | EU | FlixBus coaches and FlixTrain trains across Europe | `http://gtfs.gis.flix.tech/gtfs_generic_eu.zip`, [source](https://transport.data.gouv.fr/datasets/flixbus-horaires-theoriques-du-reseau-europeen-1) | `https://global.api.flixbus.com/gis/v1/gtfs-rt/flavour/generic/region/eu/agency/bus_train/trip-update` | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | [Flix SE](https://www.flixbus.com) | alps, eu |
| `eu-blablacar` | EU | BlaBlaCar Bus coaches across Europe | `https://www.data.gouv.fr/api/1/datasets/r/fd54f81f-4389-4e73-be75-491133d011c3`, [source](https://transport.data.gouv.fr/datasets/blablacar-bus-horaires-theoriques-et-temps-reel-du-reseau-europeen) | `https://open-data.bus.blablacar.com/api/siri-lite/estimated-timetable` | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | [BlaBlaCar Bus](https://www.blablacar.com/bus) | alps, eu |
| `eu-sleeper` | EU | European Sleeper night trains | `https://jbb.ghsq.de/gtfs/eu-es.gtfs.zip`, [source](https://www.europeansleeper.eu) | – | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | [European Sleeper](https://www.europeansleeper.eu) | alps, eu |
| `eu-optima` | EU | Optima Express car-carrying train between Austria and Turkey | `https://github.com/jonaes/gtfs/raw/refs/heads/main/output/optima_gtfs.zip`, [source](https://github.com/jonaes/gtfs) | – | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Optima Express](https://www.optimatours.de) | alps, eu |
| `cz-czptt` | CZ | All trains in Czechia (national timetable of the rail infrastructure manager) | `https://motis.obehy.cz/get-feeds/cz-czptt-gtfs.zip`, [source](https://www.cisjr.cz) | – | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Správa železnic](https://www.spravazeleznic.cz) | eu |
| `cz-jdf` | CZ | National bus timetable of Czechia | `https://motis.obehy.cz/get-feeds/cz-jdf-filtered-gtfs.zip`, [source](https://www.cisjr.cz) | – | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [CIS JŘ, Ministerstvo dopravy ČR](https://www.cisjr.cz) | eu |
| `cz-pid` | CZ | Prague and Central Bohemia integrated transport | `http://data.pid.cz/PID_GTFS.zip`, [source](https://pid.cz/o-systemu/opendata) | `https://api.golemio.cz/v2/vehiclepositions/gtfsrt/alerts.pb` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [ROPID, pid.cz](https://pid.cz) | eu |
| `pl-trains` | PL | All passenger trains in Poland | `https://gtfs.kasznia.net/static/polish-trains.zip`, [source](https://gtfs.kasznia.net) | `https://gtfs.kasznia.net/rt/polish-trains.pb` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Polish Trains, kasznia.net | eu |
| `sk-zsr` | SK | All trains in Slovakia | `https://data.slovensko.sk/datasety/ebeeedf1-aca2-451a-bdc0-35d536714888` (latest file from the portal API), [source](https://data.slovensko.sk/datasety/ebeeedf1-aca2-451a-bdc0-35d536714888) | – | [CC BY 1.0](https://creativecommons.org/licenses/by/1.0/) | [Železnice Slovenskej republiky](https://www.zsr.sk) | eu |
| `hu-bkk` | HU | Budapest city transport | `https://go.bkk.hu/api/static/v1/public-gtfs/budapest_gtfs.zip`, [source](https://bkk.hu/apps/gtfs/) | – | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Budapesti Közlekedési Központ](https://bkk.hu) | eu |
| `ro-railway` | RO | Passenger trains in Romania (CFR Călători and private operators) | `https://jbb.ghsq.de/gtfs/ro-railway.gtfs.zip`, [source](https://data.gov.ro) | – | [OGL-ROU 1.0](https://data.gov.ro/base/images/logoinst/OGL-ROU-1.0.pdf) | Conține informații publice în baza Licenței pentru Guvernare Deschisă v1.0; [data.gov.ro](https://data.gov.ro) | eu |
| `bg-bdz` | BG | Bulgarian railways | `https://gtfs.livetransport.eu/gtfs/bdz.zip`, [source](https://gtfs.livetransport.eu) | `https://gtfs.livetransport.eu/gtfs-rt/bdz.pb` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [livetransport.eu](https://livetransport.eu) | eu |
| `fi-rail` | FI | Passenger trains in Finland | `https://rata.digitraffic.fi/api/v1/trains/gtfs-passenger-stops.zip`, [source](https://www.digitraffic.fi/en/railway-traffic/) | `https://rata.digitraffic.fi/api/v1/trains/gtfs-rt-updates` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Fintraffic / digitraffic.fi](https://www.digitraffic.fi) | eu |
| `fi-fintraffic` | FI | National timetable of Finland (buses, city transport, ferries); agencies left out when the dataset in brackets is configured: FlixBus (`eu-flixbus`), FlixBus-eu (`eu-flixbus`), FlixTrain-eu (`eu-flixbus`), Vr (`fi-rail`), Nysse/VR (`fi-rail`), Pohjois-Suomen Rautatieharrastajat ry (`fi-rail`), Sinisten vaunujen ystävät ry (`fi-rail`) | `https://mobility.mobility-database.fintraffic.fi/static/finland_gtfs.zip`, [source](https://www.fintraffic.fi) | – | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Fintraffic](https://www.fintraffic.fi) | eu |
| `ee-elron` | EE | Passenger trains in Estonia | `https://eu-gtfs.remix.com/elron.zip`, [source](https://www.peatus.ee) | – | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Transpordiamet, peatus.ee](https://www.peatus.ee) | eu |
| `ee-coaches` | EE | Long-distance buses in Estonia | `https://eu-gtfs.remix.com/kaugliinid.zip`, [source](https://www.peatus.ee) | – | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Transpordiamet, peatus.ee](https://www.peatus.ee) | eu |
| `lv-national` | LV | National timetable of Latvia (trains, buses, Riga city transport) | `https://gsvalbe.id.lv/pieturas/dati/latvia.zip`, [source](https://gsvalbe.id.lv/pieturas/) | `https://gsvalbe.id.lv/pieturas/dati/gtfs-rt.pb` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [pieturas.lv](https://gsvalbe.id.lv/pieturas/) | eu |
| `lt-national` | LT | National timetable of Lithuania (trains, buses, city transport) | `https://www.visimarsrutai.lt/gtfs/gtfs_all.zip`, [source](https://www.visimarsrutai.lt) | `https://www.visimarsrutai.lt/gtfs-realtime/trip_updates.pb`<br>`https://www.visimarsrutai.lt/gtfs-realtime/service_alerts.pb` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [visimarsrutai.lt](https://www.visimarsrutai.lt) | eu |
| `lu-national` | LU | National timetable of Luxembourg (CFL trains, buses, Luxtram) | `https://data.public.lu/api/1/datasets/horaires-et-arrets-des-transport-publics-gtfs/` (latest file from the portal API), [source](https://data.public.lu/en/datasets/horaires-et-arrets-des-transport-publics-gtfs/) | – | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Administration des transports publics](https://data.public.lu) | eu |
| `nl-openov` | NL | National timetable of the Netherlands (NS and all operators); agencies left out when the dataset in brackets is configured: Eurobahn (`de-delfi`), VIAS (`de-delfi`) | `https://gtfs.openov.nl/gtfs-rt/gtfs-openov-nl.zip`, [source](https://gtfs.openov.nl) | `https://gtfs.openov.nl/gtfs-rt/trainUpdates.pb`<br>`https://gtfs.openov.nl/gtfs-rt/tripUpdates.pb`<br>`https://gtfs.openov.nl/gtfs-rt/alerts.pb` | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [OpenOV](https://openov.nl) | eu |
| `dk-rejseplanen` | DK | National timetable of Denmark | `https://www.rejseplanen.info/labs/GTFS.zip`, [source](https://labs.rejseplanen.dk) | – | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Rejseplanen](https://www.rejseplanen.dk) | eu |
| `se-national` | SE | National timetable of Sweden; agencies left out when the dataset in brackets is configured: Flixbus (`eu-flixbus`) | `https://api.resrobot.se/gtfs/sweden.zip`, [source](https://www.trafiklab.se/api/trafiklab-apis/gtfs-sverige-2/) | – | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Samtrafiken, trafiklab.se](https://www.trafiklab.se) | eu |
| `no-entur` | NO | National timetable of Norway; agencies left out when the dataset in brackets is configured: FlixBus (`eu-flixbus`) | `https://storage.googleapis.com/marduk-production/outbound/gtfs/rb_norway-aggregated-gtfs.zip`, [source](https://developer.entur.org/stops-and-timetable-data) | `https://api.entur.io/realtime/v1/gtfs-rt/trip-updates`<br>`https://api.entur.io/realtime/v1/gtfs-rt/alerts` | [NLOD 1.0](https://data.norge.no/nlod/en/1.0) | [Contains data under the Norwegian licence for Open Government data (NLOD) distributed by Entur](https://developer.entur.org/stops-and-timetable-data) | eu |
| `ie-national` | IE | National timetable of Ireland (Irish Rail and all operators) | `https://www.transportforireland.ie/transitData/Data/GTFS_All.zip`, [source](https://www.transportforireland.ie/transitData/PT_Data.html) | – | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | [National Transport Authority](https://www.transportforireland.ie) | eu |
| `fr-sncf` | FR | SNCF trains in France: TGV INOUI, OUIGO, Intercités and TER | `https://mirror.traines.eu/french-netex/sncf-netex.fixed.zip`, [source](https://transport.data.gouv.fr/datasets/horaires-sncf) | `https://proxy.transport.data.gouv.fr/resource/sncf-siri-lite-estimated-timetable`<br>`https://proxy.transport.data.gouv.fr/resource/sncf-siri-lite-situation-exchange` | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | [SNCF Voyageurs](https://transport.data.gouv.fr/datasets/horaires-sncf) | eu |
| `fr-eurostar` | FR | Eurostar high-speed trains | `https://www.data.gouv.fr/api/1/datasets/r/bfd97acd-63f3-4ea4-bfe8-70e4c7fd8d13`, [source](https://transport.data.gouv.fr/datasets/eurostar-gtfs-plan-de-transport-et-temps-reel) | `https://www.data.gouv.fr/api/1/datasets/r/9c3a3d5c-a52c-451e-89c8-32822af20bee` | [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/) | [Eurostar](https://transport.data.gouv.fr) | eu |
| `fr-trenitalia` | FR | Trenitalia high-speed trains Paris – Lyon – Milan and Paris – Marseille | `https://www.data.gouv.fr/api/1/datasets/r/bdecea2c-ebc9-4f22-812d-927e4a2e4bad`, [source](https://transport.data.gouv.fr/datasets/horaires-des-trains-trenitalia-france) | `https://proxy.transport.data.gouv.fr/resource/trenitalia-gtfs-rt` | [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/) | [Trenitalia France](https://transport.data.gouv.fr) | eu |
| `es-renfe-ld` | ES | Renfe AVE, long-distance and medium-distance trains | `https://nap.transportes.gob.es/api/Fichero/download/1098` (credentials `nap-es`), [source](https://data.renfe.com/dataset/horarios-de-alta-velocidad-larga-distancia-y-media-distancia) | `https://gtfsrt.renfe.com/trip_updates_LD.pb` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Renfe, data.renfe.com](https://data.renfe.com) | eu |
| `es-cercanias` | ES | Renfe suburban trains (Cercanías, Rodalies) | `https://nap.transportes.gob.es/api/Fichero/download/1130` (credentials `nap-es`), [source](https://data.renfe.com/dataset/horarios-cercanias) | `https://gtfsrt.renfe.com/trip_updates.pb`<br>`https://gtfsrt.renfe.com/alerts.pb` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Renfe, data.renfe.com](https://data.renfe.com) | eu |

| Credentials | Environment variables | Description |
| --- | --- | --- |
| `mvo` | `HOP_MVO_USERNAME`, `HOP_MVO_PASSWORD` | Free account of the Austrian data platform (data.mobilitaetsverbuende.at) |
| `nap-es` | `HOP_NAP_ES_API_KEY` | Free API key of the Spanish NAP (nap.transportes.gob.es), sent as the `ApiKey` header |
| `otd-ch` | `HOP_OTD_CH_API_KEY` | Free API key of opentransportdata.swiss, sent as `Authorization: Bearer <key>` |

Not configured:

- SI, LPP city buses: no licence is stated by LPP or in Transitous.
- SI, City networks of Maribor, Celje, Kranj, Murska Sobota, Sevnica, Novo mesto, Velenje, Brežice, Postojna, Koper,
  Nova Gorica and Ptuj: no licence is recorded in Transitous.
- IT, Trenitalia: available only through a third-party proxy that needs its own key and terms; no open licence.
- IT, SAD / STA Südtirol, Trentino Trasporti: available only through the same third-party proxy.
- BE, SNCB / NMBS: no licence is recorded.
- BE, STIB, De Lijn, TEC: need a personal developer key of the Belgian mobility portal; not configured yet.
- HU, MÁV, GYSEV, Volán: no licence is recorded for the available rehosts; the official MÁV file needs a personal
  account.
- GR, Hellenic Train: no licence is recorded.
- LT, LTG Link: no licence is recorded (its trains are in the national Lithuanian dataset).
- PT, CP, Fertagus: the licence is recorded only as a portal page; to be reviewed.
- AT, Styria real time: no licence is recorded for the real-time feeds.
- HR, HŽPP real time: the feed (rt.gtfs.baguette.pirnet.si) is derived by a third party that states no terms.
- RO, Romanian railways real time: the feed (rt.gtfs.baguette.pirnet.si) is derived by a third party that states no
  terms.
- SK, ŽSR real time: the feeds (jbb.ghsq.de) are derived by a third party that states no terms.
- EU, European Sleeper real time: the feed (jbb.ghsq.de) is derived by a third party that states no terms.
- CZ, CZPTT and CIS JŘ real time: the feeds (motis.obehy.cz) are derived by a third party that states no terms.
- FI, Fintraffic real time: needs an API key; not configured yet.
- IE, Transport for Ireland real time: needs an API key; not configured yet.
- EU, Local and city networks (about 470 in France, 140 in Poland, 40 in Italy and others): not configured yet; national
  and rail datasets first.

<!-- feeds:end -->

A real-time feed without its own licence entry is published for the dataset and used under the dataset's licence.
OSM data (streets, addresses) is © OpenStreetMap contributors under
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

A real-time feed derived by a third party from the operator's data is configured only when its publisher states
terms that allow reuse; the others are listed under "Not configured".

CC BY-SA 4.0 and ODbL require that timetable data hop! redistributes in adapted form is published under the same
licence. The Austrian data licence requires a note that the data was changed, a link to the licence and the same
obligations for recipients: the About page (`about.dataNotice`) and the API description (`DATA_NOTICE`) state them. The
Austrian terms of use ask that apps using the data are reported to `services@mobilitaetsverbuende.at`.
The route classes of Austrian and German long-distance trains are taken from the feeds as published (rail without
a finer class).
