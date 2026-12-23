from hop.api.stops.linking import distance_m, linked_groups

LAT, LON = 46.0585, 14.5129
METRES_PER_DEGREE_LAT = 111_320


def place(stop_id: str, north_m: float = 0) -> dict:
    return {"stopId": stop_id, "lat": LAT + north_m / METRES_PER_DEGREE_LAT, "lon": LON}


def ids(groups: list[list[dict]]) -> list[list[str]]:
    return [[member["stopId"] for member in group] for group in groups]


def test_stops_of_different_datasets_within_100_m_are_one_station():
    groups = linked_groups([place("de-delfi_1"), place("ijpp_1", 60)])

    assert ids(groups) == [["ijpp_1", "de-delfi_1"]]


def test_stops_of_one_dataset_are_never_one_station():
    groups = linked_groups([place("ijpp_1"), place("ijpp_2", 10)])

    assert ids(groups) == [["ijpp_1"], ["ijpp_2"]]


def test_stops_150_m_apart_are_separate_stations():
    assert distance_m(LAT, LON, LAT + 150 / METRES_PER_DEGREE_LAT, LON) > 100
    groups = linked_groups([place("ijpp_1"), place("de-delfi_1", 150)])

    assert ids(groups) == [["ijpp_1"], ["de-delfi_1"]]


def test_the_dataset_first_in_the_manifest_is_kept():
    # Manifest order: ijpp, kranjskagora, ..., de-delfi, ...
    groups = linked_groups([place("de-delfi_1"), place("kranjskagora_1", 20), place("ijpp_1", 40)])

    assert ids(groups) == [["ijpp_1", "kranjskagora_1", "de-delfi_1"]]


def test_the_later_timetable_year_of_a_dataset_is_kept_in_any_order():
    years = [place("at-rail-2027_1"), place("at-rail-2028_1", 5), place("de-delfi_1", 10)]

    for places in (years, years[::-1]):
        assert ids(linked_groups(places)) == [["at-rail-2028_1", "at-rail-2027_1", "de-delfi_1"]]


def test_a_dataset_not_in_the_manifest_comes_last():
    groups = linked_groups([place("unknown_1"), place("de-delfi_1", 20)])

    assert ids(groups) == [["de-delfi_1", "unknown_1"]]


def test_a_stop_joins_the_nearest_station_without_its_dataset():
    groups = linked_groups([place("ijpp_1"), place("ijpp_2", 80), place("de-delfi_1", 70)])

    assert ids(groups) == [["ijpp_1"], ["ijpp_2", "de-delfi_1"]]


def test_each_stop_id_once_and_places_without_id_ignored():
    groups = linked_groups([place("ijpp_1"), place("ijpp_1", 5), {"name": "Somewhere", "lat": LAT, "lon": LON}])

    assert ids(groups) == [["ijpp_1"]]
    assert linked_groups([]) == []
