# Deployment

A production instance of hop! serves the web app, the API and the account pages from one origin: Django and
FastAPI share the session cookie and the CSRF token, so a different host or port for either breaks login.

## Processes and paths

| Path | Served by |
| --- | --- |
| `/api/` | FastAPI, `uvicorn hop.api.main:app`: the API (`/api/v1/`) and its documentation (`/api/redoc`, `/api/docs`) |
| `/accounts/`, `/admin/` | Django, `uvicorn hop.asgi:application`: social login callbacks and the admin |
| `/static/` | the reverse proxy, from `STATIC_ROOT` (`manage.py collectstatic`) |
| every other path | the reverse proxy, from `dist/` (`npm run build`); a path that is not a file answers `dist/index.html` |

The web app uses HTML5 history routes (`/journeys`, `/settings` …), hence the `index.html` fallback. MOTIS runs as
its own service; only FastAPI talks to it (`MOTIS_URL`).

## Build

```sh
uv sync --locked --no-dev
uv run --no-dev python manage.py compilemessages
uv run --no-dev python manage.py collectstatic --no-input
npm ci
npm run build                      # writes dist/
uv run --no-dev python manage.py migrate    # on every release, before the new processes start
```

## Settings

Settings come from environment variables. `hop/env.py`, when present, is imported before the settings read
them; it is not in git and may set them, for example `os.environ["DEBUG"] = "false"`. The defaults are in
[Local development](./local-development.md#environment-variables).

| Variable | Production value |
| --- | --- |
| `DEBUG` | `false` |
| `DJANGO_SECRET_KEY` | a long random string (required when `DEBUG` is off) |
| `ALLOWED_HOSTS` | the public host name |
| `CSRF_TRUSTED_ORIGINS` | the public origin, `https://<host>` |
| `FRONTEND_URL` | the public origin; links in account emails point at it |
| `BEHIND_TLS_PROXY` | `true` when the reverse proxy terminates TLS and sends `X-Forwarded-Proto` |
| `SECURE_COOKIES` | defaults to `true` when `DEBUG` is off |
| `DATABASE_URL` | `postgres://user:password@host:5432/hop` (PostgreSQL through psycopg) |
| `STATIC_ROOT` | the directory `collectstatic` fills and the reverse proxy serves (default `var/static`) |
| `MOTIS_URL` | the MOTIS server, for example `http://motis:8080` |
| `TIMETABLE_FEEDS` | the GTFS zip files MOTIS imported (comma-separated files or directories); FastAPI reads their `agency.txt` for `/api/v1/operators/lookup`, so they must be readable by it |
| `EMAIL_BACKEND` | `django_ses.SESBackend` for Amazon SES (default: the console backend) |
| `DEFAULT_FROM_EMAIL` | sender address of account emails (password reset); default `webmaster@localhost` |
| `AWS_SES_ACCESS_KEY_ID`, `AWS_SES_SECRET_ACCESS_KEY` | SES credentials; unset, boto3 looks them up itself |
| `AWS_SES_REGION_NAME` | SES region (default `eu-central-1`) |
| `LOG_LEVEL` | root log level (default `INFO`) |

Social login is configured with the variables in
[Local development](./local-development.md#social-login); the redirect URIs to register are
`https://<host>/accounts/google/login/callback/` and `https://<host>/accounts/apple/login/callback/`.

## MOTIS

MOTIS (`ghcr.io/motis-project/motis:2.11.4`) needs a data directory with the timetables, the OpenStreetMap extract
and its configuration, generated from the manifest `motis/feeds.json`:

```sh
python3 scripts/motis_feeds.py fetch --region eu --data-dir /srv/motis   # gtfs/*.zip, OSM, config.yml, scripts/
docker run --rm --user "$(id -u):$(id -g)" -v /srv/motis:/data -w /data ghcr.io/motis-project/motis:2.11.4 \
  /motis import -c /data/config.yml -d /data/import
docker run -d --user "$(id -u):$(id -g)" -p 8080:8080 -v /srv/motis:/data -w /data ghcr.io/motis-project/motis:2.11.4 \
  /motis server -d /data/import
```

- Regions are `si`, `alps` and `eu`. `eu` reads the OSM extract of the whole of Europe (about 36 GB download);
  `alps` merges several OSM extracts with `osmium` (package `osmium-tool`). The fetch needs Python 3 and `curl`.
- Datasets that need credentials (`HOP_MVO_USERNAME`, `HOP_MVO_PASSWORD`, `HOP_NAP_ES_API_KEY`,
  `HOP_OTD_CH_API_KEY`) are left out when their variables are not set during the fetch. `config.yml` holds the
  real-time API keys.
- Both containers run as the user who ran the fetch (`--user`): `config.yml` is readable only by that user, and
  MOTIS writes `import/` into the data directory.
- Health check: `GET /api/v1/health` on port 8080.
- The static timetables cover the service days of the downloaded feeds. They are refreshed by running the fetch and
  the import again and restarting the server; files that have not changed are not downloaded again.
- Real-time data (delays, cancellations, service alerts) comes from the GTFS-RT feeds in `config.yml`, which the
  running server polls every 60 seconds. It needs no fetch or import.

Sizes, the data sources and their licences are in
[motis/README.md](https://github.com/velis74/hop/blob/main/motis/README.md).
