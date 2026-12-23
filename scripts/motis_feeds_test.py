import copy
import datetime
import http.server
import json
import threading

import motis_feeds
import pytest

from motis_feeds import (
    app_sources,
    backend_sources,
    config_text,
    current,
    drop_script,
    dropped_agencies,
    load_manifest,
    motis_config,
    readme_tables,
    region_datasets,
    remove_stale_files,
    to_yaml,
    validate,
    with_readme_tables,
    years_without_successor,
)

MANIFEST = load_manifest()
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


def test_a_dataset_is_used_through_its_last_valid_day_and_its_file_is_deleted_afterwards(tmp_path):
    (tmp_path / "gtfs").mkdir()
    for tag in ("at-rail-2026", "at-rail-2027", "ijpp"):
        (tmp_path / "gtfs" / f"{tag}.zip").touch()
        (tmp_path / "gtfs" / f"{tag}.zip.part").touch()

    def files_after(day):
        remove_stale_files(current(MANIFEST, day), tmp_path)
        return {path.name.partition(".")[0] for path in (tmp_path / "gtfs").iterdir()}

    assert files_after(datetime.date(2026, 12, 12)) == {"at-rail-2026", "at-rail-2027", "ijpp"}
    assert files_after(datetime.date(2026, 12, 13)) == {"at-rail-2027", "ijpp"}
    config = motis_config(current(MANIFEST, datetime.date(2026, 12, 13)), "eu", ALL_FILES, NO_ENV)
    assert not {"at-rail-2026", "ch-2026"} & set(tags(config))
    assert {"at-rail-2027", "ch-2027", "ijpp"} <= set(tags(config))


def test_a_timetable_year_without_a_successor_is_reported_a_month_before_it_ends():
    assert years_without_successor(MANIFEST, datetime.date(2026, 12, 23)) == []
    ending = years_without_successor(MANIFEST, datetime.date(2027, 11, 20))
    assert {"at-rail-2027", "ch-2027"} <= set(ending)
    assert not any(tag.endswith("2026") for tag in ending)
    assert "at-rail-2027" in years_without_successor(MANIFEST, datetime.date(2028, 1, 1))


def test_swiss_real_time_continues_with_the_next_timetable_year():
    env = {"HOP_OTD_CH_API_KEY": "key"}
    before, after = (
        motis_config(current(MANIFEST, day), "eu", ALL_FILES, env)["timetable"]["datasets"]
        for day in (datetime.date(2026, 12, 12), datetime.date(2026, 12, 13))
    )
    assert after["ch-2027"]["rt"] == before["ch-2026"]["rt"]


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
        (lambda m: m["datasets"][0].update(licence="none"), "unknown licence"),
        (lambda m: m["datasets"][0].pop("attribution"), "missing attribution"),
        (lambda m: m["datasets"][0].update(credentials="nobody"), "unknown credentials"),
        (lambda m: m["datasets"][0].update(valid_until="13.12.2026"), "valid_until is a date"),
        (lambda m: m["datasets"][0].update(valid_until="20261212"), "valid_until is a date"),
        (lambda m: m["datasets"][0].update(tag="ijpp-2028"), "needs valid_until"),
        (lambda m: m["licences"].update(unused={"name": "x", "url": "y"}), "unused licences"),
        (lambda m: m["datasets"][0].update(drop_agencies=[{"name": "x", "in": ["mars"]}]), "dropped agency"),
    ],
)
def test_validation_refuses_incomplete_datasets(change, message):
    manifest = copy.deepcopy(MANIFEST)
    change(manifest)

    with pytest.raises(ValueError, match=message):
        validate(manifest)


def test_about_page_sources_group_the_timetable_years():
    countries = {country["code"]: country["sources"] for country in app_sources(MANIFEST)["countries"]}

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
    assert backend_sources(MANIFEST)["estimated_delays"] == ["ijpp"]


def test_backend_sources_list_the_datasets_in_manifest_order():
    assert backend_sources(MANIFEST)["datasets"] == [dataset["tag"] for dataset in MANIFEST["datasets"]]


def test_readme_tables_list_every_dataset_and_skipped_source():
    tables = readme_tables(MANIFEST)

    for dataset in MANIFEST["datasets"]:
        assert f"| `{dataset['tag']}` |" in tables
    unwrapped = " ".join(tables.split())
    for skipped in MANIFEST["skipped"]:
        assert skipped["name"] in unwrapped


def test_readme_tables_replace_the_marked_part():
    readme = f"intro\n{motis_feeds.START_MARKER}\nold\n{motis_feeds.END_MARKER}\nrest\n"

    expected = f"intro\n{motis_feeds.START_MARKER}\n\nnew\n\n{motis_feeds.END_MARKER}\nrest\n"
    assert with_readme_tables(readme, "new") == expected


def test_generated_files_are_up_to_date():
    files = motis_feeds.generated_files(MANIFEST, motis_feeds.README.read_text(encoding="utf-8"))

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
