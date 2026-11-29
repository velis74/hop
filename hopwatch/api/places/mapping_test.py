from hopwatch.api.places.mapping import (
    candidate_places,
    default_area,
    known_zone,
    nearest_places,
    Place,
    place_kind,
    PlaceKind,
    SETTLEMENT_CATEGORIES,
)
from hopwatch.api.stops.matching import words
from hopwatch.conftest import sample

LAT, LON = 46.0584, 14.5127


def test_settlements_stops_and_addresses_are_listed_other_places_not():
    places = candidate_places(sample("geocode-places.json"))

    kinds = {place.kind for place in places}
    assert kinds == {PlaceKind.STOP, PlaceKind.PLACE, PlaceKind.ADDRESS}
    names = {place.name for place in places if place.kind is PlaceKind.PLACE}
    assert {"Bled", "Selo pri Bledu"} <= names
    # Pubs, shops, hotels, peaks and untagged features (category `none`) are points of interest, not stays.
    for dropped in ("Pub Bled", "SPAR Bled", "Bled Rose Hotel", "Bledec", "Lake Bled", "RTP Bled", "Insel Bled"):
        assert dropped not in names


def test_the_category_allow_list_holds_the_settlement_categories_of_the_samples():
    categories = {
        match.get("category")
        for name in ("geocode-places.json", "geocode-places-lesce-bled.json", "reverse-geocode.json")
        for match in sample(name)
        if match["type"] == "PLACE"
    }

    assert categories & SETTLEMENT_CATEGORIES == {"town", "village"}
    assert "none" in categories
    assert "none" not in SETTLEMENT_CATEGORIES


def test_place_kind_of_each_match_type():
    assert place_kind({"type": "STOP", "id": "ijpp_1"}) is PlaceKind.STOP
    assert place_kind({"type": "STOP", "id": ""}) is None
    assert place_kind({"type": "ADDRESS", "id": ""}) is PlaceKind.ADDRESS
    assert place_kind({"type": "PLACE", "id": "node/1", "category": "place_6"}) is PlaceKind.PLACE
    assert place_kind({"type": "PLACE", "id": "node/1", "category": "none"}) is None
    assert place_kind({"type": "PLACE", "id": "node/1"}) is None
    assert place_kind({"type": "UNKNOWN", "id": "x"}) is None


def test_an_address_has_no_id_and_a_place_its_osm_id():
    places = candidate_places(sample("geocode-places.json"))

    address = next(place for place in places if place.kind is PlaceKind.ADDRESS)
    assert address.id is None
    town = next(place for place in places if place.kind is PlaceKind.PLACE and place.name == "Bled")
    assert town.id == "node/862116228"
    assert town.area == "Bled"
    assert town.modes == []
    assert town.time_zone == "Europe/Ljubljana"


def test_each_match_once_also_under_another_name_form():
    places = candidate_places(sample("geocode-places.json"))

    assert [place.name for place in places if place.id == "node/862116228"] == ["Bled"]
    ids = [place.id for place in places if place.kind is not PlaceKind.ADDRESS]
    assert len(ids) == len(set(ids))


def test_query_keeps_names_with_a_word_starting_with_it():
    places = candidate_places(sample("geocode-places.json"), "bled")

    assert places
    assert "Selo pri Bledu" in {place.name for place in places}
    assert "Bleddin" in {place.name for place in places}
    assert "Rečica/Bledu" in {place.name for place in places}
    assert all(any(word.startswith("bled") for word in words(place.name)) for place in places)


def test_area_is_the_default_area():
    assert (
        default_area({"areas": [{"name": "Slovenija", "default": False}, {"name": "Bled", "default": True}]}) == "Bled"
    )
    assert default_area({"areas": [{"name": "Slovenija", "default": False}]}) is None
    assert default_area({}) is None


def test_unknown_or_missing_zone_is_none():
    assert known_zone("Europe/Ljubljana") == "Europe/Ljubljana"
    assert known_zone("Not/A_Zone") is None
    assert known_zone("") is None
    assert known_zone(None) is None


def place(kind: PlaceKind, name: str, lat: float, lon: float) -> Place:
    return Place(kind=kind, id=None, name=name, area=None, lat=lat, lon=lon, time_zone=None, modes=[])


def test_nearest_places_list_near_stops_first_then_the_rest_nearest_first():
    stops = [
        place(PlaceKind.STOP, "far stop", LAT + 0.004, LON),
        place(PlaceKind.STOP, "stop", LAT + 0.002, LON),
        place(PlaceKind.STOP, "near stop", LAT + 0.001, LON),
    ]
    others = [place(PlaceKind.ADDRESS, "far", LAT + 0.01, LON), place(PlaceKind.PLACE, "near", LAT, LON)]

    found = nearest_places(stops, others, LAT, LON, 300, 5)

    assert [(found_place.name, found_place.distance_m) for found_place in found] == [
        ("near stop", 111),
        ("stop", 222),
        ("near", 0),
        ("far", 1112),
    ]
    assert len(nearest_places(stops, others * 3, LAT, LON, 300, 5)) == 5
