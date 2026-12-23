"""
Timetable feeds of the MOTIS instance, from the manifest `motis/feeds.json`.

    motis_feeds.py fetch [--region R]    download the region's feeds and OSM extract, then write its config
    motis_feeds.py config [--region R]   write `motis/data/config.yml` from the feeds already downloaded
    motis_feeds.py docs [--check]        write the data source lists derived from the manifest

The region defaults to `HOP_MOTIS_REGION`, else `eu`. Credentials named in the manifest come from
environment variables; a dataset or real-time feed whose credentials are not set is left out.
"""

import argparse
import datetime
import hashlib
import itertools
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
import urllib.parse
import urllib.request
import zipfile
import zlib

from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "motis" / "feeds.json"
DATA_DIR = ROOT / "motis" / "data"
README = ROOT / "motis" / "README.md"
APP_SOURCES = ROOT / "app" / "src" / "data-sources.json"
BACKEND_SOURCES = ROOT / "hop" / "data_sources.json"
DEFAULT_REGION = "eu"
GEOFABRIK = "https://download.geofabrik.de"
MVO_TOKEN_URL = "https://user.mobilitaetsverbuende.at/auth/realms/dbp-public/protocol/openid-connect/token"  # noqa: S105
USER_AGENT = "velis-hop"
# curl exit code when the server does not answer a range request with the range.
CURL_RANGE_ERROR = 33
# Files MOTIS needs in every GTFS feed, besides a calendar.
GTFS_FILES = ("agency.txt", "stops.txt", "routes.txt", "trips.txt", "stop_times.txt")
# How long before the end of the timetable year a missing dataset of the next year is reported.
NEXT_YEAR_WARNING = datetime.timedelta(days=30)

Manifest = dict[str, Any]
Env = Mapping[str, str]


def load_manifest(path: Path = MANIFEST) -> Manifest:
    """The manifest at `path`, checked by `validate`."""
    manifest = json.loads(path.read_text(encoding="utf-8"))
    validate(manifest)
    return manifest


def validate(manifest: Manifest) -> None:
    """
    Raises ValueError when a dataset lacks a required field, names an unknown licence, credential or dataset, names
    its timetable year incorrectly, or a licence is not used.
    """
    tags = [dataset["tag"] for dataset in manifest["datasets"]]
    duplicates = {tag for tag in tags if tags.count(tag) > 1}
    if duplicates:
        raise ValueError(f"duplicate dataset tags: {sorted(duplicates)}")
    for dataset in manifest["datasets"]:
        tag = dataset["tag"]
        if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", tag):
            raise ValueError(f"{tag}: a tag has lowercase letters, digits and single hyphens only")
        for field in ("country", "name", "description", "url", "source", "licence", "attribution"):
            if not dataset.get(field):
                raise ValueError(f"{tag}: missing {field}")
        if re.search(r"-\d{4}$", tag):
            raise ValueError(f"{tag}: the timetable year is added to the tag of a dataset with timetable_year")
        if bool(dataset.get("timetable_year")) != ("{year}" in dataset["url"]):
            raise ValueError(f"{tag}: timetable_year and {{year}} in the URL go together")
        for feed in [dataset, *dataset.get("rt", [])]:
            if feed.get("licence", dataset["licence"]) not in manifest["licences"]:
                raise ValueError(f"{tag}: unknown licence {feed.get('licence')}")
            if feed.get("credentials") and feed["credentials"] not in manifest["credentials"]:
                raise ValueError(f"{tag}: unknown credentials {feed['credentials']}")
            headers = feed.get("headers", {})
            if not isinstance(headers, dict) or not all(isinstance(value, str) for value in headers.values()):
                raise ValueError(f"{tag}: headers are a map of strings")
        for drop in dataset.get("drop_agencies", []):
            if not drop.get("name") or not drop.get("in") or not set(drop["in"]) <= set(tags):
                raise ValueError(f"{tag}: a dropped agency has a name and the known datasets that also have it")
    used = {
        feed.get("licence", dataset["licence"])
        for dataset in manifest["datasets"]
        for feed in [dataset, *dataset.get("rt", [])]
    }
    if unused := set(manifest["licences"]) - used:
        raise ValueError(f"unused licences: {sorted(unused)}")
    for name, region in manifest["regions"].items():
        if not region.get("osm"):
            raise ValueError(f"region {name}: no OSM extract")


def timetable_year_end(year: int) -> datetime.date:
    """The last day of the European timetable year `year`: the second Saturday of December."""
    first = datetime.date(year, 12, 1)
    return first + datetime.timedelta(days=(5 - first.weekday()) % 7 + 7)


def for_date(manifest: Manifest, today: datetime.date) -> Manifest:
    """
    `manifest` with every dataset of `timetable_year` replaced by the dataset of the timetable year of `today` and the
    one of the next year (marked `next_year`, as it may not be published yet): the year is added to the tag and put
    into the URL. Agencies of a yearly dataset are dropped only for a dataset of the same year. Past years are in no
    dataset, so `remove_stale_files` deletes their files.
    """
    year = today.year if today <= timetable_year_end(today.year) else today.year + 1
    years = (year, year + 1)
    yearly = {dataset["tag"] for dataset in manifest["datasets"] if dataset.get("timetable_year")}

    def with_drops(dataset: dict[str, Any], in_years: tuple[int, ...]) -> dict[str, Any]:
        """`dataset` with the yearly tags of `drop_agencies` replaced by the ones of `in_years`."""
        drops = [
            {
                **drop,
                "in": [t for tag in drop["in"] for t in ([f"{tag}-{y}" for y in in_years] if tag in yearly else [tag])],
            }
            for drop in dataset.get("drop_agencies", [])
        ]
        return {**dataset, "drop_agencies": drops} if drops else dataset

    datasets = []
    for dataset in manifest["datasets"]:
        if dataset["tag"] not in yearly:
            datasets.append(with_drops(dataset, years))
            continue
        for item in years:
            url = dataset["url"].replace("{year}", str(item))
            tag = f"{dataset['tag']}-{item}"
            datasets.append({**with_drops(dataset, (item,)), "tag": tag, "url": url, "next_year": item != year})
    return {**manifest, "datasets": datasets}


def region_datasets(manifest: Manifest, region: str) -> list[dict[str, Any]]:
    """The datasets of `region`, in manifest order."""
    if region not in manifest["regions"]:
        raise ValueError(f"unknown region {region!r}; known: {', '.join(manifest['regions'])}")
    countries = manifest["regions"][region]["countries"]
    return [dataset for dataset in manifest["datasets"] if countries == "all" or dataset["country"] in countries]


def dataset_path(dataset: Mapping[str, Any]) -> str:
    """Path of the dataset's static file, relative to the data directory."""
    return f"gtfs/{dataset['tag']}.zip"


def script_path(dataset: Mapping[str, Any]) -> str:
    """Path of the dataset's MOTIS import script, relative to the data directory."""
    return f"scripts/{dataset['tag']}.lua"


def dropped_agencies(dataset: Mapping[str, Any], configured: Iterable[str]) -> list[str]:
    """Agency names of `dataset` to drop because a dataset in `configured` also has them."""
    tags = set(configured)
    return [drop["name"] for drop in dataset.get("drop_agencies", []) if tags & set(drop["in"])]


def drop_script(names: list[str]) -> str:
    """A MOTIS import script that drops the agencies `names` with their routes and trips."""
    entries = "".join(f"  [{json.dumps(name, ensure_ascii=False)}] = true,\n" for name in names)
    return (
        "-- Generated by scripts/motis_feeds.py from motis/feeds.json.\n"
        f"local dropped = {{\n{entries}}}\n\n"
        "function process_agency(agency)\n"
        "  return not dropped[agency:get_name()]\n"
        "end\n"
    )


def osm_extracts(manifest: Manifest, region: str, env: Env) -> list[str]:
    """Geofabrik extract paths of `region` (`europe/slovenia`); `HOP_MOTIS_OSM` (space-separated) overrides."""
    override = env.get("HOP_MOTIS_OSM", "").split()
    return override or list(manifest["regions"][region]["osm"])


def osm_path(extracts: list[str]) -> str:
    """
    Path of the OSM file MOTIS reads, relative to the data directory; several extracts are merged into a file named
    after the extract set.
    """
    if len(extracts) == 1:
        return f"osm/{extract_file(extracts[0])}"
    digest = hashlib.sha256("\n".join(sorted(extracts)).encode()).hexdigest()[:12]
    return f"osm/merged-{digest}.osm.pbf"


def extract_file(extract: str) -> str:
    """File name of a Geofabrik extract (`europe/germany/bayern` → `bayern-latest.osm.pbf`)."""
    return f"{extract.rsplit('/', 1)[-1]}-latest.osm.pbf"


def credentials_set(manifest: Manifest, name: str | None, env: Env) -> bool:
    """Whether every environment variable of the credentials `name` is set; True for no credentials."""
    return not name or all(env.get(variable) for variable in manifest["credentials"][name]["env"])


def credential_headers(name: str | None, env: Env) -> dict[str, str]:
    """Request headers of a feed with the credentials `name`."""
    if name == "otd-ch":
        return {"Authorization": f"Bearer {env['HOP_OTD_CH_API_KEY']}"}
    if name == "nap-es":
        return {"ApiKey": env["HOP_NAP_ES_API_KEY"]}
    return {}


def motis_config(manifest: Manifest, region: str, available: Callable[[str], bool], env: Env) -> dict[str, Any]:
    """
    The MOTIS configuration of `region`, with the datasets whose static file `available(path)` reports present and
    the real-time feeds whose credentials are set. A dataset with agencies to drop gets the script `script_path`,
    whose content is `drop_script(dropped_agencies(...))`.
    """
    present = [dataset for dataset in region_datasets(manifest, region) if available(dataset_path(dataset))]
    configured = [dataset["tag"] for dataset in present]
    datasets: dict[str, Any] = {}
    for dataset in present:
        entry: dict[str, Any] = {"path": dataset_path(dataset)}
        if dropped_agencies(dataset, configured):
            entry["script"] = script_path(dataset)
        if dataset.get("default_timezone"):
            entry["default_timezone"] = dataset["default_timezone"]
        rt = []
        for feed in dataset.get("rt", []):
            if not credentials_set(manifest, feed.get("credentials"), env):
                continue
            rt_entry: dict[str, Any] = {"url": feed["url"], "protocol": feed.get("protocol", "gtfsrt")}
            if headers := {**feed.get("headers", {}), **credential_headers(feed.get("credentials"), env)}:
                rt_entry["headers"] = headers
            rt.append(rt_entry)
        if rt:
            entry["rt"] = rt
        datasets[dataset["tag"]] = entry
    return {
        "server": {"host": "0.0.0.0", "port": 8080, "web_folder": "/ui"},  # noqa: S104 (inside the container)
        "user_agent": USER_AGENT,
        "osm": osm_path(osm_extracts(manifest, region, env)),
        "timetable": {
            "first_day": "TODAY",
            "num_days": 365,
            "railviz": True,
            "with_shapes": True,
            "update_interval": 60,
            "http_timeout": 30,
            "merge_dupes_intra_src": True,
            "merge_dupes_inter_src": True,
            "link_stop_distance": 100,
            "adjust_footpaths": True,
            "extend_missing_footpaths": True,
            "datasets": datasets,
        },
        "street_routing": True,
        "osr_footpath": True,
        "geocoding": True,
        "reverse_geocoding": True,
    }


def to_yaml(value: Any, indent: int = 0) -> str:
    """`value` (dicts, lists, strings, numbers, booleans) as block-style YAML; strings are double-quoted."""
    pad = "  " * indent
    if isinstance(value, dict):
        if not value:
            return "{}"
        lines = []
        for key, item in value.items():
            if isinstance(item, (dict, list)) and item:
                lines.append(f"{pad}{key}:\n{to_yaml(item, indent + 1)}")
            else:
                lines.append(f"{pad}{key}: {to_yaml(item)}")
        return "\n".join(lines)
    if isinstance(value, list):
        if not value:
            return "[]"
        lines = []
        for item in value:
            if isinstance(item, dict) and item:
                body = to_yaml(item, indent + 1)
                lines.append(f"{pad}- {body.lstrip()}")
            else:
                lines.append(f"{pad}- {to_yaml(item)}")
        return "\n".join(lines)
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    return json.dumps(str(value), ensure_ascii=False)


def config_text(config: Mapping[str, Any], region: str) -> str:
    """The configuration file: a header comment and the YAML of `config`."""
    return (
        f"# MOTIS configuration of the region {region!r}, generated by scripts/motis_feeds.py from motis/feeds.json.\n"
        "# Paths are relative to motis/data/ (mounted at /data). Contains credentials: never commit it.\n"
        f"{to_yaml(dict(config))}\n"
    )


def write_config(manifest: Manifest, region: str, data_dir: Path, env: Env) -> Path:
    """
    Writes `config.yml` (readable only by its owner) and the import scripts into `data_dir`, and reports the region's
    datasets that are not downloaded.
    """
    config = motis_config(manifest, region, lambda path: (data_dir / path).is_file(), env)
    included = config["timetable"]["datasets"]
    for dataset in region_datasets(manifest, region):
        if dataset["tag"] not in included:
            print(f"Not configured: {dataset['tag']} ({dataset_path(dataset)} is missing)", file=sys.stderr)
        elif names := dropped_agencies(dataset, included):
            script = data_dir / script_path(dataset)
            script.parent.mkdir(parents=True, exist_ok=True)
            script.write_text(drop_script(names), encoding="utf-8")
    if not (data_dir / config["osm"]).is_file():
        print(f"Warning: {config['osm']} is missing", file=sys.stderr)
    target = data_dir / "config.yml"
    descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(descriptor, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as file:
        file.write(config_text(config, region))
    print(f"Wrote {target} with {len(included)} datasets")
    return target


# Downloads


def http_json(url: str, data: bytes | None = None, headers: Mapping[str, str] | None = None) -> Any:
    """The JSON answer of a GET (or a POST of `data`) to `url`."""
    request = urllib.request.Request(url, data=data, headers=dict(headers or {}))  # noqa: S310 (https URLs)
    with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310
        return json.load(response)


def resolve_url(dataset: Mapping[str, Any]) -> str:
    """The download URL of a dataset; a `resolve` portal is asked for its latest file."""
    match dataset.get("resolve"):
        case None:
            return dataset["url"]
        case "data-public-lu":
            resources = http_json(dataset["url"])["resources"]
            return max(resources, key=lambda resource: resource["last_modified"])["latest"]
        case "data-slovensko-sk":
            dataset_id = dataset["url"].rstrip("/").rsplit("/", 1)[-1]
            query = {"language": "sk", "page": 1, "pageSize": 1, "filters": {"id": [dataset_id]}, "requiredFacets": []}
            answer = http_json(
                "https://data.slovensko.sk/datasets/search",
                json.dumps(query).encode(),
                {"Content-Type": "application/json"},
            )
            return answer["items"][0]["distributions"][0]["downloadUrl"]
    raise ValueError(f"{dataset['tag']}: unknown resolve {dataset['resolve']!r}")


def static_headers(name: str | None, env: Env) -> dict[str, str]:
    """Request headers of a static download with the credentials `name`; an MVO token is fetched for each download."""
    if name == "mvo":
        form = urllib.parse.urlencode(
            {
                "client_id": "dbp-public-ui",
                "grant_type": "password",
                "scope": "openid",
                "username": env["HOP_MVO_USERNAME"],
                "password": env["HOP_MVO_PASSWORD"],
            }
        ).encode()
        return {"Authorization": f"Bearer {http_json(MVO_TOKEN_URL, form)['access_token']}"}
    return credential_headers(name, env)


def feed_problem(path: Path, required: Iterable[str] = GTFS_FILES) -> str | None:
    """
    What makes `path` unusable as a feed with the files `required` (none for NeTEx), or None. One such file makes the
    whole MOTIS import fail.
    """
    if not zipfile.is_zipfile(path):
        return "not a zip archive"
    with zipfile.ZipFile(path) as archive:
        names = set(archive.namelist())
        if missing := [name for name in required if name not in names]:
            return f"without {', '.join(missing)}"
        if required and not names & {"calendar.txt", "calendar_dates.txt"}:
            return "without calendar.txt and calendar_dates.txt"
        try:
            if damaged := archive.testzip():
                return f"with a damaged {damaged}"
            for name in required:
                with archive.open(name) as file:
                    if sum(1 for line in itertools.islice(file, 3) if line.strip()) < 2:
                        return f"with an empty {name}"
        except (zipfile.BadZipFile, zlib.error, EOFError) as error:
            return f"damaged ({error})"
    return None


def download(
    url: str,
    target: Path,
    headers: Mapping[str, str] | None = None,
    *,
    archive: bool = True,
    retry: bool = True,
    required: Iterable[str] = GTFS_FILES,
) -> None:
    """
    Downloads `url` to `target` with curl, sending If-Modified-Since (the server's time of `target`) when `target`
    exists; headers go through a private file, so credentials do not appear on the command line. With `archive`, a
    body that is not a usable feed with the files `required` raises ValueError and keeps `target`. Without `archive`,
    an interrupted download continues from the `.part` file while the server's Last-Modified is the one the part was
    downloaded with (checked with a HEAD request and with If-Range).
    """
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    validator = target.with_name(target.name + ".part.last-modified")
    resumable = (
        not archive
        and part.exists()
        and validator.exists()
        and validator.read_text(encoding="utf-8") == remote_last_modified(url)
    )
    if not resumable:
        part.unlink(missing_ok=True)
        validator.unlink(missing_ok=True)
    command = ["curl", "--fail", "--location", "--silent", "--show-error", "--remote-time"]
    command += ["--user-agent", USER_AGENT, "--output", str(part)]
    if retry:
        command += ["--retry", "3", "--retry-all-errors"]
    if archive:
        command.append("--compressed")
    if target.exists():
        command += ["--time-cond", str(target)]
    with tempfile.TemporaryDirectory() as private:
        header_file = Path(private) / "request.headers"
        response_file = Path(private) / "response.headers"
        request_headers = dict(headers or {})
        if resumable:
            request_headers["If-Range"] = validator.read_text(encoding="utf-8")
        if request_headers:
            header_file.write_text("".join(f"{name}: {value}\n" for name, value in request_headers.items()))
            command += ["--header", f"@{header_file}"]
        if not archive:
            command += ["--continue-at", "-", "--dump-header", str(response_file)]
        print(f"Downloading {url}")
        result = subprocess.run([*command, url], check=False)  # noqa: S603 (fixed command)
        if not archive and (last_modified := response_header(response_file, "last-modified")):
            validator.write_text(last_modified, encoding="utf-8")
    if result.returncode == CURL_RANGE_ERROR and resumable:
        print(f"  {target.name} changed on the server, downloading it again")
        part.unlink(missing_ok=True)
        validator.unlink(missing_ok=True)
        download(url, target, headers, archive=archive, retry=retry, required=required)
        return
    if result.returncode:
        raise subprocess.CalledProcessError(result.returncode, command[0])
    validator.unlink(missing_ok=True)
    if part.exists() and part.stat().st_size > 0:
        if archive and (problem := feed_problem(part, required)):
            part.unlink()
            raise ValueError(f"{url} answered with a file {problem}")
        part.replace(target)
    else:
        part.unlink(missing_ok=True)
        print(f"  unchanged: {target.name}")


def remote_last_modified(url: str) -> str | None:
    """The Last-Modified of `url` from a HEAD request, or None."""
    with tempfile.TemporaryDirectory() as private:
        response_file = Path(private) / "response.headers"
        command = ["curl", "--fail", "--location", "--silent", "--head", "--user-agent", USER_AGENT]
        command += ["--dump-header", str(response_file), "--output", os.devnull, url]
        subprocess.run(command, check=False)  # noqa: S603 (fixed command)
        return response_header(response_file, "last-modified")


def response_header(path: Path, name: str) -> str | None:
    """The value of header `name` in the last response of a curl `--dump-header` file, or None."""
    if not path.exists():
        return None
    responses = path.read_text(encoding="latin-1").replace("\r", "").split("\n\n")
    last = [response for response in responses if response.strip()][-1:] or [""]
    for line in last[0].splitlines()[1:]:
        key, _, value = line.partition(":")
        if key.strip().lower() == name:
            return value.strip()
    return None


def fetch_osm(extracts: list[str], data_dir: Path) -> None:
    """
    Downloads the Geofabrik `extracts`; several are merged with osmium into the file `osm_path` names, unless it is
    newer than every extract.
    """
    inputs = [data_dir / "osm" / extract_file(extract) for extract in extracts]
    for extract, path in zip(extracts, inputs, strict=True):
        download(f"{GEOFABRIK}/{extract}-latest.osm.pbf", path, archive=False)
    if len(extracts) > 1:
        target = data_dir / osm_path(extracts)
        if target.is_file() and all(target.stat().st_mtime > path.stat().st_mtime for path in inputs):
            print(f"  unchanged: {target.name}")
            return
        if not shutil.which("osmium"):
            raise SystemExit("osmium is needed to merge several OSM extracts (Debian/Ubuntu: apt install osmium-tool)")
        print(f"Merging {len(inputs)} OSM extracts into {target.name}")
        command = ["osmium", "merge", "--overwrite", "-o", str(target), *map(str, inputs)]
        subprocess.run(command, check=True)  # noqa: S603, S607


def remove_stale_files(manifest: Manifest, data_dir: Path) -> None:
    """
    Removes timetable files in `gtfs/`, partial downloads included, and import scripts that belong to no dataset of
    `manifest`, and OSM files outside `osm/`.
    """
    known = {f"{dataset['tag']}.zip" for dataset in manifest["datasets"]}
    stale = [path for path in (data_dir / "gtfs").glob("*.zip*") if re.sub(r"\.zip.*$", ".zip", path.name) not in known]
    tags = {dataset["tag"] for dataset in manifest["datasets"]}
    stale += [path for path in (data_dir / "scripts").glob("*.lua") if path.stem not in tags]
    stale += list(data_dir.glob("*.osm.pbf"))
    for path in stale:
        print(f"Removing {path.relative_to(data_dir)} (no current dataset)")
        path.unlink()


def fetch(manifest: Manifest, region: str, data_dir: Path, env: Env, today: datetime.date) -> None:
    """
    Downloads the region's static datasets whose credentials are set and its OSM extracts, removes files of earlier
    layouts and past timetable years, then writes the config. A dataset of the next timetable year that has never been
    downloaded is tried once and is not a failure.
    """
    failed = []
    unpublished = []
    for dataset in region_datasets(manifest, region):
        name = dataset.get("credentials")
        if not credentials_set(manifest, name, env):
            variables = ", ".join(manifest["credentials"][name]["env"])
            print(f"Skipping {dataset['tag']}: set {variables}", file=sys.stderr)
            continue
        target = data_dir / dataset_path(dataset)
        expected = target.exists() or not dataset.get("next_year")
        try:
            required = () if dataset.get("format") == "netex" else GTFS_FILES
            download(resolve_url(dataset), target, static_headers(name, env), retry=expected, required=required)
        except (subprocess.CalledProcessError, OSError, KeyError, IndexError, TypeError, ValueError) as error:
            if not expected:
                print(f"Not available yet: {dataset['tag']}: {error}")
                unpublished.append(dataset["tag"])
                continue
            print(f"Failed {dataset['tag']}: {error}", file=sys.stderr)
            failed.append(dataset["tag"])
    try:
        fetch_osm(osm_extracts(manifest, region, env), data_dir)
    except (subprocess.CalledProcessError, OSError) as error:
        print(f"Failed OSM: {error}", file=sys.stderr)
        failed.append("OSM")
    remove_stale_files(manifest, data_dir)
    write_config(manifest, region, data_dir, env)
    if unpublished:
        last_day = timetable_year_end(today.year)
        if last_day - NEXT_YEAR_WARNING <= today <= last_day:
            start = last_day + datetime.timedelta(days=1)
            print(f"Warning: no timetable from {start}: {', '.join(unpublished)}", file=sys.stderr)
    if failed:
        print(f"Failed downloads (kept the previous file where there is one): {', '.join(failed)}", file=sys.stderr)


# Data source lists


def attribution_entries(manifest: Manifest) -> list[dict[str, Any]]:
    """
    Data sources as shown to users: per country, the datasets with the same attribution and licence in one entry,
    named after them; a real-time feed with its own licence is an entry of its own, its
    name marked `real_time`.
    """
    entries: dict[tuple[str, str, str], dict[str, Any]] = {}

    def add(country: str, name: str, real_time: bool, attribution: list[dict[str, str]], licence: str) -> None:
        key = (country, json.dumps(attribution, sort_keys=True), licence)
        entry = entries.setdefault(key, {"country": country, "names": [], "attribution": attribution})
        entry["licence"] = {"id": licence, **manifest["licences"][licence]}
        label = {"name": name, "real_time": real_time}
        if label not in entry["names"]:
            entry["names"].append(label)

    for dataset in manifest["datasets"]:
        add(dataset["country"], dataset["name"], False, dataset["attribution"], dataset["licence"])
        for feed in dataset.get("rt", []):
            if "licence" in feed or "attribution" in feed:
                attribution = feed.get("attribution", dataset["attribution"])
                licence = feed.get("licence", dataset["licence"])
                add(dataset["country"], dataset["name"], True, attribution, licence)
    return list(entries.values())


def app_sources(manifest: Manifest) -> dict[str, Any]:
    """The data sources of the About page, grouped by country (`EU` = Europe-wide operators first)."""
    countries: dict[str, list[dict[str, Any]]] = {}
    for entry in attribution_entries(manifest):
        countries.setdefault(entry["country"], []).append(
            {key: value for key, value in entry.items() if key != "country"}
        )
    order = sorted(countries, key=lambda code: (code != "EU", code))
    return {"countries": [{"code": code, "sources": countries[code]} for code in order]}


def backend_sources(manifest: Manifest) -> dict[str, Any]:
    """
    The data sources the API documentation names, the dataset tags (without timetable years) in manifest order and the
    datasets whose real-time delays are estimates.
    """
    return {
        "sources": attribution_entries(manifest),
        "datasets": [dataset["tag"] for dataset in manifest["datasets"]],
        "estimated_delays": [dataset["tag"] for dataset in manifest["datasets"] if dataset.get("delays") == "estimate"],
    }


def markdown_link(text: str, url: str | None) -> str:
    return f"[{text}]({url})" if url else text


def regions_of(manifest: Manifest, dataset: Mapping[str, Any]) -> list[str]:
    return [
        name
        for name, region in manifest["regions"].items()
        if region["countries"] == "all" or dataset["country"] in region["countries"]
    ]


def readme_tables(manifest: Manifest) -> str:
    """The README part between the generated-content markers: regions, datasets and skipped sources."""
    licences = manifest["licences"]
    lines = ["| Region | Content | OSM extracts (Geofabrik) |", "| --- | --- | --- |"]
    for name, region in manifest["regions"].items():
        extracts = ", ".join(f"`{extract}`" for extract in region["osm"])
        lines.append(f"| `{name}` | {region['description']} | {extracts} |")
    lines += [
        "",
        "| Dataset tag | Country | Content | URL | Real time | Licence | Attribution | Regions |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for dataset in manifest["datasets"]:
        licence = licences[dataset["licence"]]
        url = f"`{dataset['url']}`"
        if dataset.get("credentials"):
            url += f" (credentials `{dataset['credentials']}`)"
        if dataset.get("resolve"):
            url += " (latest file from the portal API)"
        url += f", [source]({dataset['source']})"
        rt = []
        for feed in dataset.get("rt", []):
            text = f"`{feed['url']}`"
            if feed.get("credentials"):
                text += f" (credentials `{feed['credentials']}`)"
            if "licence" in feed:
                feed_licence = licences[feed["licence"]]
                text += f" under {markdown_link(feed_licence['name'], feed_licence['url'])}"
            if "attribution" in feed:
                text += ", " + "; ".join(markdown_link(item["text"], item.get("url")) for item in feed["attribution"])
            rt.append(text)
        attribution = "; ".join(markdown_link(item["text"], item.get("url")) for item in dataset["attribution"])
        content = dataset["description"]
        if dataset.get("timetable_year"):
            content += "; one dataset per timetable year, tag `" + dataset["tag"] + "-<year>`"
        if dataset.get("drop_agencies"):
            drops = ", ".join(
                f"{drop['name']} ({', '.join(f'`{tag}`' for tag in drop['in'])})" for drop in dataset["drop_agencies"]
            )
            content += f"; agencies left out when the dataset in brackets is configured: {drops}"
        lines.append(
            f"| `{dataset['tag']}` | {dataset['country']} | {content} | {url} | "
            f"{'<br>'.join(rt) or '–'} | {markdown_link(licence['name'], licence['url'])} | {attribution} | "
            f"{', '.join(regions_of(manifest, dataset))} |"
        )
    lines += ["", "| Credentials | Environment variables | Description |", "| --- | --- | --- |"]
    for name, credentials in manifest["credentials"].items():
        variables = ", ".join(f"`{variable}`" for variable in credentials["env"])
        lines.append(f"| `{name}` | {variables} | {credentials['description']} |")
    lines += ["", "Not configured:", ""]
    lines += [
        textwrap.fill(
            f"- {item['country']}, {item['name']}: {item['reason']}.",
            width=120,
            subsequent_indent="  ",
            break_long_words=False,
            break_on_hyphens=False,
        )
        for item in manifest["skipped"]
    ]
    return "\n".join(lines)


START_MARKER = "<!-- feeds:start (generated by scripts/motis_feeds.py docs) -->"
END_MARKER = "<!-- feeds:end -->"


def with_readme_tables(readme: str, tables: str) -> str:
    """`readme` with the text between the markers replaced by `tables`."""
    start = readme.index(START_MARKER) + len(START_MARKER)
    end = readme.index(END_MARKER)
    return f"{readme[:start]}\n\n{tables}\n\n{readme[end:]}"


def json_text(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2) + "\n"


def generated_files(manifest: Manifest, readme: str) -> dict[Path, str]:
    """Every file derived from the manifest with its content."""
    return {
        README: with_readme_tables(readme, readme_tables(manifest)),
        APP_SOURCES: json_text(app_sources(manifest)),
        BACKEND_SOURCES: json_text(backend_sources(manifest)),
    }


def docs(manifest: Manifest, check: bool) -> int:
    """Writes the derived files; with `check`, only reports the ones that differ (exit code 1)."""
    stale = []
    for path, content in generated_files(manifest, README.read_text(encoding="utf-8")).items():
        current = path.read_text(encoding="utf-8") if path.exists() else None
        if current == content:
            continue
        stale.append(path)
        if not check:
            path.write_text(content, encoding="utf-8")
    for path in stale:
        print(f"{'Out of date' if check else 'Wrote'}: {path.relative_to(ROOT)}")
    return 1 if check and stale else 0


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("fetch", "config"):
        command = commands.add_parser(name)
        command.add_argument("--region", default=os.environ.get("HOP_MOTIS_REGION") or DEFAULT_REGION)
        command.add_argument("--data-dir", type=Path, default=DATA_DIR)
    commands.add_parser("docs").add_argument("--check", action="store_true")
    arguments = parser.parse_args(list(argv) if argv is not None else None)

    manifest = load_manifest()
    if arguments.command == "docs":
        return docs(manifest, arguments.check)
    if arguments.region not in manifest["regions"]:
        parser.error(f"unknown region {arguments.region!r}; known: {', '.join(manifest['regions'])}")
    today = datetime.date.today()
    manifest = for_date(manifest, today)
    arguments.data_dir.mkdir(parents=True, exist_ok=True)
    if arguments.command == "fetch":
        fetch(manifest, arguments.region, arguments.data_dir, os.environ, today)
    else:
        write_config(manifest, arguments.region, arguments.data_dir, os.environ)
    return 0


if __name__ == "__main__":
    sys.exit(main())
