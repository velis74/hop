import copy
import datetime
import http.server
import json
import threading
import zipfile

import motis_feeds
import pytest

from motis_feeds import (
    app_sources,
    backend_sources,
    config_text,
    drop_script,
    dropped_agencies,
    for_date,
    load_manifest,
    motis_config,
    readme_tables,
    region_datasets,
    remove_stale_files,
    timetable_year_end,
    to_yaml,
    validate,
    with_readme_tables,
)

SOURCES = load_manifest()
MANIFEST = for_date(SOURCES, datetime.date(2026, 12, 12))
ALL_FILES = lambda _path: True
NO_ENV: dict[str, str] = {}


def tags(config):
    return list(config["timetable"]["datasets"])


def test_si_region_is_the_slovenian_feeds_with_their_stable_tags():
    config = motis_config(MANIFEST, "si", ALL_FILES, NO_ENV)

    assert tags(config) == ["ijpp", "kranjskagora"]
    assert config["osm"] == "osm/slovenia-latest.osm.pbf"
    ijpp = config["timetable"]["datasets"]["ijpp"]
    assert ijpp["path"] == "gtfs/ijpp.zip"
    assert [feed["url"] for feed in ijpp["rt"]] == [
        "https://rt.gtfs.derp.si/sources/ijpp/trip_updates",
        "https://rt.gtfs.derp.si/sources/ijpp/service_alerts",
    ]
    assert all(feed["protocol"] == "gtfsrt" for feed in ijpp["rt"])


def test_alps_region_has_the_rail_feeds_of_a_trip_from_slovenia_to_munich():
    config = motis_config(MANIFEST, "alps", ALL_FILES, NO_ENV)

    assert {"ijpp", "at-rail-2026", "at-rail-2027", "de-delfi"} <= set(tags(config))
    assert not {"fr-sncf", "nl-openov", "es-renfe-ld"} & set(tags(config))
    assert config["osm"].startswith("osm/merged-")


def test_regions_with_the_same_extracts_share_the_merged_osm_file():
    manifest = copy.deepcopy(MANIFEST)
    manifest["regions"]["eu"]["osm"] = list(reversed(manifest["regions"]["alps"]["osm"]))
    alps = motis_config(manifest, "alps", ALL_FILES, NO_ENV)
    eu = motis_config(manifest, "eu", ALL_FILES, NO_ENV)

    assert alps["osm"] == eu["osm"]


def test_eu_region_reads_the_osm_extract_of_europe():
    config = motis_config(MANIFEST, "eu", ALL_FILES, NO_ENV)

    assert config["osm"] == "osm/europe-latest.osm.pbf"


def test_no_region_imports_map_tiles():
    assert not any("tiles" in motis_config(MANIFEST, region, ALL_FILES, NO_ENV) for region in MANIFEST["regions"])


def test_eu_region_has_every_dataset():
    config = motis_config(MANIFEST, "eu", ALL_FILES, NO_ENV)

    assert tags(config) == [dataset["tag"] for dataset in MANIFEST["datasets"]]


def test_through_trains_of_several_datasets_are_merged():
    timetable = motis_config(MANIFEST, "si", ALL_FILES, NO_ENV)["timetable"]

    assert timetable["merge_dupes_inter_src"] is True
    assert timetable["merge_dupes_intra_src"] is True
    assert timetable["link_stop_distance"] == 100


def test_datasets_without_a_downloaded_file_are_left_out():
    config = motis_config(MANIFEST, "si", lambda path: path == "gtfs/ijpp.zip", NO_ENV)

    assert tags(config) == ["ijpp"]


@pytest.mark.parametrize(
    ("year", "day"),
    [(2025, 13), (2026, 12), (2027, 11), (2028, 9), (2029, 8), (2030, 14)],
)
def test_a_timetable_year_ends_on_the_second_saturday_of_december(year, day):
    assert timetable_year_end(year) == datetime.date(year, 12, day)


def test_a_timetable_year_is_used_through_its_last_day_and_its_file_is_deleted_afterwards(tmp_path):
    (tmp_path / "gtfs").mkdir()
    for tag in ("at-rail-2026", "at-rail-2027", "at-rail-2028", "ijpp"):
        (tmp_path / "gtfs" / f"{tag}.zip").touch()
        (tmp_path / "gtfs" / f"{tag}.zip.part").touch()

    def files_after(day):
        remove_stale_files(for_date(SOURCES, day), tmp_path)
        return {path.name.partition(".")[0] for path in (tmp_path / "gtfs").iterdir()}

    assert files_after(datetime.date(2027, 1, 5)) == {"at-rail-2027", "at-rail-2028", "ijpp"}
    assert files_after(datetime.date(2027, 12, 11)) == {"at-rail-2027", "at-rail-2028", "ijpp"}
    assert files_after(datetime.date(2027, 12, 12)) == {"at-rail-2028", "ijpp"}


def test_the_dataset_of_the_next_year_has_the_year_in_its_url_and_all_settings_of_its_source():
    env = {"HOP_OTD_CH_API_KEY": "key"}
    manifest = for_date(SOURCES, datetime.date(2027, 12, 12))
    datasets = {dataset["tag"]: dataset for dataset in manifest["datasets"]}

    assert datasets["at-rail-2028"]["url"].endswith("/data-sets/66/2028/file")
    assert "timetable-2029-gtfs2020" in datasets["ch-2029"]["url"]
    assert "at-rail-2027" not in datasets
    config = motis_config(manifest, "eu", ALL_FILES, env)["timetable"]["datasets"]
    assert len(config["ch-2028"]["rt"]) == 2
    assert dropped_agencies(datasets["ch-2028"], ["at-tyrol-2028"]) == ["Verkehrsverbund Tirol"]
    assert dropped_agencies(datasets["ch-2029"], ["at-tyrol-2028", "at-vorarlberg-2028"]) == []


@pytest.mark.parametrize(
    ("change", "problem"),
    [
        (lambda _files: None, None),
        (lambda files: files.pop("stops.txt"), "without stops.txt"),
        (lambda files: files.pop("calendar.txt"), "without calendar.txt"),
        (lambda files: files.update({"trips.txt": "trip_id\n"}), "with an empty trips.txt"),
    ],
)
def test_a_file_that_would_stop_the_import_is_recognised(tmp_path, change, problem):
    files = dict.fromkeys((*motis_feeds.GTFS_FILES, "calendar.txt"), "id\n1\n")
    change(files)
    with zipfile.ZipFile(tmp_path / "feed.zip", "w") as archive:
        for name, content in files.items():
            archive.writestr(name, content)

    assert motis_feeds.feed_problem(tmp_path / "feed.zip", ()) is None  # NeTEx has other files
    found = motis_feeds.feed_problem(tmp_path / "feed.zip")
    assert found is None if problem is None else problem in found


def test_only_the_netex_feed_is_not_checked_for_gtfs_files(tmp_path, monkeypatch):
    checked = {}
    monkeypatch.setattr(
        motis_feeds, "download", lambda _url, target, *_, required, **__: checked.update({target.stem: required})
    )
    monkeypatch.setattr(motis_feeds, "resolve_url", lambda dataset: dataset["url"])
    monkeypatch.setattr(motis_feeds, "fetch_osm", lambda *_args: None)
    today = datetime.date(2027, 5, 1)

    motis_feeds.fetch(for_date(SOURCES, today), "eu", tmp_path, NO_ENV, today)

    assert [tag for tag, required in checked.items() if not required] == ["fr-sncf"]


def test_a_damaged_file_is_recognised(tmp_path):
    path = tmp_path / "feed.zip"
    with zipfile.ZipFile(path, "w") as archive:
        for name in (*motis_feeds.GTFS_FILES, "calendar.txt"):
            archive.writestr(name, "id\nvalue-of-" + name)
    path.write_bytes(path.read_bytes().replace(b"value-of-trips", b"VALUE-of-trips"))

    assert "damaged trips.txt" in motis_feeds.feed_problem(path)


def test_the_next_timetable_year_is_no_failure_until_it_has_been_downloaded(tmp_path, monkeypatch, capsys):
    tries = {}

    def download(url, target, _headers, *, retry, **_options):
        tries[target.stem] = retry
        if "2028" in url:
            raise motis_feeds.subprocess.CalledProcessError(22, "curl")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.touch()

    monkeypatch.setattr(motis_feeds, "download", download)
    monkeypatch.setattr(motis_feeds, "resolve_url", lambda dataset: dataset["url"])
    monkeypatch.setattr(motis_feeds, "fetch_osm", lambda *_args: None)

    def fetch(day):
        motis_feeds.fetch(for_date(SOURCES, day), "alps", tmp_path, NO_ENV, day)
        return capsys.readouterr()

    output = fetch(datetime.date(2027, 5, 1))
    assert "Not available yet: ch-2028: " in output.out
    assert "Failed" not in output.err
    assert "Warning: no timetable" not in output.err
    assert tries["ch-2027"] is True
    assert tries["ch-2028"] is False
    assert "Warning: no timetable from 2027-12-12: ch-2028" in fetch(datetime.date(2027, 11, 20)).err

    (tmp_path / "gtfs" / "ch-2028.zip").touch()
    assert "Failed ch-2028" in fetch(datetime.date(2027, 11, 21)).err
    assert (tmp_path / "gtfs" / "ch-2028.zip").exists()


def test_real_time_feeds_with_credentials_need_them_set():
    without = motis_config(MANIFEST, "alps", ALL_FILES, NO_ENV)["timetable"]["datasets"]["ch-2026"]
    with_key = motis_config(MANIFEST, "alps", ALL_FILES, {"HOP_OTD_CH_API_KEY": "k"})["timetable"]["datasets"]

    assert "rt" not in without
    assert with_key["ch-2026"]["rt"][0]["headers"] == {"Authorization": "Bearer k"}


def test_feeds_send_the_headers_their_providers_ask_for():
    config = motis_config(MANIFEST, "eu", ALL_FILES, NO_ENV)

    assert config["user_agent"] == "velis-hop"
    entur = config["timetable"]["datasets"]["no-entur"]
    assert all(feed["headers"] == {"ET-Client-Name": "velis-hop"} for feed in entur["rt"])


def test_datasets_that_need_a_time_zone_get_one():
    datasets = motis_config(MANIFEST, "alps", ALL_FILES, NO_ENV)["timetable"]["datasets"]

    assert datasets["at-carinthia-2026"]["default_timezone"] == "Europe/Vienna"
    assert datasets["at-styria-2027"]["default_timezone"] == "Europe/Vienna"
    assert "default_timezone" not in datasets["at-rail-2026"]


def test_duplicate_agencies_are_dropped_only_when_their_other_dataset_is_configured():
    delfi = next(dataset for dataset in MANIFEST["datasets"] if dataset["tag"] == "de-delfi")
    alps = motis_config(MANIFEST, "alps", ALL_FILES, NO_ENV)["timetable"]["datasets"]
    without_flix = motis_config(MANIFEST, "alps", lambda path: path != "gtfs/eu-flixbus.zip", NO_ENV)

    assert alps["de-delfi"]["script"] == "scripts/de-delfi.lua"
    assert dropped_agencies(delfi, alps) == ["FlixBus-de"]
    assert dropped_agencies(delfi, without_flix["timetable"]["datasets"]) == []
    assert "script" not in without_flix["timetable"]["datasets"]["de-delfi"]
    assert "script" not in alps["ijpp"]


def test_drop_script_filters_agencies_by_name():
    script = drop_script(["FlixBus-de", 'A "quoted" name'])

    assert '  ["FlixBus-de"] = true,\n' in script
    assert '  ["A \\"quoted\\" name"] = true,\n' in script
    assert "function process_agency(agency)\n  return not dropped[agency:get_name()]\nend\n" in script


def test_write_config_writes_a_private_config_and_the_scripts(tmp_path):
    for name in ("de-delfi", "eu-flixbus"):
        (tmp_path / "gtfs").mkdir(exist_ok=True)
        (tmp_path / "gtfs" / f"{name}.zip").write_bytes(b"")

    target = motis_feeds.write_config(MANIFEST, "alps", tmp_path, NO_ENV)

    assert target.stat().st_mode & 0o777 == 0o600
    assert "FlixBus-de" in (tmp_path / "scripts" / "de-delfi.lua").read_text(encoding="utf-8")


def test_each_austrian_download_gets_a_new_token(monkeypatch):
    answers = iter([{"access_token": "a"}, {"access_token": "b"}])
    monkeypatch.setattr(motis_feeds, "http_json", lambda *_args, **_kwargs: next(answers))
    env = {"HOP_MVO_USERNAME": "u", "HOP_MVO_PASSWORD": "p"}

    assert motis_feeds.static_headers("mvo", env) == {"Authorization": "Bearer a"}
    assert motis_feeds.static_headers("mvo", env) == {"Authorization": "Bearer b"}


def test_siri_feeds_name_their_protocol():
    sncf = motis_config(MANIFEST, "eu", ALL_FILES, NO_ENV)["timetable"]["datasets"]["fr-sncf"]

    assert {feed["protocol"] for feed in sncf["rt"]} == {"siri"}


def test_osm_override_replaces_the_region_extracts():
    config = motis_config(MANIFEST, "eu", ALL_FILES, {"HOP_MOTIS_OSM": "europe/dach"})

    assert config["osm"] == "osm/dach-latest.osm.pbf"


def test_unknown_region_is_refused():
    with pytest.raises(ValueError, match="unknown region"):
        region_datasets(MANIFEST, "mars")


def test_yaml_output():
    text = to_yaml({"a": {"b": [{"url": 'x"y', "n": 1}], "c": True, "d": []}, "e": "č"})

    assert text == 'a:\n  b:\n    - url: "x\\"y"\n      n: 1\n  c: true\n  d: []\ne: "č"'


def test_config_text_is_yaml_with_a_header():
    text = config_text(motis_config(MANIFEST, "si", ALL_FILES, NO_ENV), "si")

    assert text.startswith("# MOTIS configuration of the region 'si'")
    assert '    ijpp:\n      path: "gtfs/ijpp.zip"\n      rt:\n        - url: "https://rt.gtfs.derp.si/' in text


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda m: m["datasets"].append(copy.deepcopy(m["datasets"][0])), "duplicate dataset tags"),
        (lambda m: m["datasets"][0].update(tag="a_b"), "lowercase letters"),
        (lambda m: m["datasets"][0].update(tag="ijpp-2028"), "timetable year is added"),
        (lambda m: m["datasets"][0].update(timetable_year=True), "go together"),
        (lambda m: m["datasets"][0].update(licence="none"), "unknown licence"),
        (lambda m: m["datasets"][0].pop("attribution"), "missing attribution"),
        (lambda m: m["datasets"][0].update(credentials="nobody"), "unknown credentials"),
        (lambda m: m["licences"].update(unused={"name": "x", "url": "y"}), "unused licences"),
        (lambda m: m["datasets"][0].update(drop_agencies=[{"name": "x", "in": ["mars"]}]), "dropped agency"),
    ],
)
def test_validation_refuses_incomplete_datasets(change, message):
    manifest = copy.deepcopy(SOURCES)
    change(manifest)

    with pytest.raises(ValueError, match=message):
        validate(manifest)


def test_about_page_sources_group_the_timetable_years():
    countries = {country["code"]: country["sources"] for country in app_sources(SOURCES)["countries"]}

    assert next(iter(countries)) == "EU"
    assert len(countries["AT"]) == 1
    assert countries["AT"][0]["names"][:2] == [
        {"name": "ÖBB / WESTbahn / Privatbahnen", "real_time": False},
        {"name": "Kärntner Linien", "real_time": False},
    ]
    assert [source["names"] for source in countries["CH"]] == [
        [{"name": "opentransportdata.swiss", "real_time": False}]
    ]
    assert [source["names"] for source in countries["DE"]] == [
        [{"name": "DELFI", "real_time": False}],
        [{"name": "DELFI", "real_time": True}],
    ]
    assert countries["SI"][0]["attribution"][0] == {"text": "DUJPP, nap.si", "url": "https://nap.si"}


def test_backend_sources_name_the_estimated_delays():
    assert backend_sources(SOURCES)["estimated_delays"] == ["ijpp"]


def test_backend_sources_list_the_datasets_in_manifest_order():
    assert backend_sources(SOURCES)["datasets"] == [dataset["tag"] for dataset in SOURCES["datasets"]]


def test_readme_tables_list_every_dataset_and_skipped_source():
    tables = readme_tables(SOURCES)

    for dataset in SOURCES["datasets"]:
        assert f"| `{dataset['tag']}` |" in tables
    unwrapped = " ".join(tables.split())
    for skipped in SOURCES["skipped"]:
        assert skipped["name"] in unwrapped


def test_readme_tables_replace_the_marked_part():
    readme = f"intro\n{motis_feeds.START_MARKER}\nold\n{motis_feeds.END_MARKER}\nrest\n"

    expected = f"intro\n{motis_feeds.START_MARKER}\n\nnew\n\n{motis_feeds.END_MARKER}\nrest\n"
    assert with_readme_tables(readme, "new") == expected


def test_generated_files_are_up_to_date():
    files = motis_feeds.generated_files(SOURCES, motis_feeds.README.read_text(encoding="utf-8"))

    for path, content in files.items():
        assert path.read_text(encoding="utf-8") == content, f"run: uv run python scripts/motis_feeds.py docs ({path})"
    assert json.loads(files[motis_feeds.APP_SOURCES])["countries"]


def test_the_derived_data_source_lists_match_the_manifest():
    assert motis_feeds.docs(motis_feeds.load_manifest(), check=True) == 0


OSM_BODY = bytes(range(256)) * 400
OSM_MODIFIED = "Tue, 08 Dec 2026 23:32:29 GMT"


class RangeHandler(http.server.BaseHTTPRequestHandler):
    """Serves `OSM_BODY` with Last-Modified, honouring Range only while If-Range matches it; records GET headers."""

    requests: list[dict[str, str]] = []

    def do_HEAD(self):
        self.send_response(200)
        self.send_header("Content-Length", str(len(OSM_BODY)))
        self.send_header("Last-Modified", OSM_MODIFIED)
        self.end_headers()

    def do_GET(self):
        RangeHandler.requests.append(dict(self.headers))
        start = 0
        if_range = self.headers.get("If-Range")
        if self.headers.get("Range") and (if_range is None or if_range == OSM_MODIFIED):
            start = int(self.headers["Range"].removeprefix("bytes=").split("-")[0])
        body = OSM_BODY[start:]
        self.send_response(206 if start else 200)
        if start:
            self.send_header("Content-Range", f"bytes {start}-{len(OSM_BODY) - 1}/{len(OSM_BODY)}")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Last-Modified", OSM_MODIFIED)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


@pytest.fixture
def osm_server():
    RangeHandler.requests = []
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RangeHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}/europe-latest.osm.pbf"
    server.shutdown()
    server.server_close()


def interrupted_download(tmp_path, last_modified):
    target = tmp_path / "europe-latest.osm.pbf"
    (tmp_path / "europe-latest.osm.pbf.part").write_bytes(OSM_BODY[:1000])
    (tmp_path / "europe-latest.osm.pbf.part.last-modified").write_text(last_modified, encoding="utf-8")
    return target


def test_interrupted_osm_download_continues_from_the_part(tmp_path, osm_server):
    target = interrupted_download(tmp_path, OSM_MODIFIED)

    motis_feeds.download(osm_server, target, archive=False)

    assert target.read_bytes() == OSM_BODY
    assert [request.get("Range") for request in RangeHandler.requests] == ["bytes=1000-"]
    assert sorted(path.name for path in tmp_path.iterdir()) == ["europe-latest.osm.pbf"]


def test_interrupted_osm_download_of_a_changed_file_starts_again(tmp_path, osm_server):
    target = interrupted_download(tmp_path, "Mon, 07 Dec 2026 23:30:00 GMT")

    motis_feeds.download(osm_server, target, archive=False)

    assert target.read_bytes() == OSM_BODY
    assert [request.get("Range") for request in RangeHandler.requests] == [None]
    assert sorted(path.name for path in tmp_path.iterdir()) == ["europe-latest.osm.pbf"]


def test_osm_part_without_its_last_modified_is_downloaded_again(tmp_path, osm_server):
    target = tmp_path / "europe-latest.osm.pbf"
    (tmp_path / "europe-latest.osm.pbf.part").write_bytes(b"stale")

    motis_feeds.download(osm_server, target, archive=False)

    assert target.read_bytes() == OSM_BODY
    assert [request.get("Range") for request in RangeHandler.requests] == [None]
