"""One station published by several datasets: MOTIS map stops grouped into linked stops."""

import math

from hopwatch.motis import dataset_rank, JsonObject, stop_dataset

EARTH_RADIUS_M = 6_371_000
METRES_PER_DEGREE_LAT = 111_320
LINK_DISTANCE_M = 100
"""Stops of different datasets this close to each other are one stop (MOTIS `link_stop_distance`)."""


def distance_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in metres (haversine)."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = phi2 - phi1
    d_lambda = math.radians(lon2 - lon1)
    h = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


class _Group:
    def __init__(self, place: JsonObject):
        self.places = [place]
        self.datasets = {stop_dataset(place["stopId"])}


def linked_groups(places: list[JsonObject]) -> list[list[JsonObject]]:
    """
    MOTIS places (`stopId`, `lat`, `lon`) grouped into stations, each stop id once. The first place of a group is the
    stop of the dataset that comes first in the manifest; every other place of the group is of another dataset and
    within `LINK_DISTANCE_M` of it (the nearest such group). Places of one dataset are never in one group.
    """
    unique: dict[str, JsonObject] = {}
    for place in places:
        if place.get("stopId"):
            unique.setdefault(place["stopId"], place)
    if not unique:
        return []
    cell_lat = LINK_DISTANCE_M / METRES_PER_DEGREE_LAT
    max_lat = min(max(abs(place["lat"]) for place in unique.values()), 89.0)
    cell_lon = cell_lat / math.cos(math.radians(max_lat))

    def cell(place: JsonObject) -> tuple[int, int]:
        return math.floor(place["lat"] / cell_lat), math.floor(place["lon"] / cell_lon)

    groups: list[_Group] = []
    grid: dict[tuple[int, int], list[_Group]] = {}
    for place in sorted(unique.values(), key=lambda place: dataset_rank(place["stopId"])):
        dataset = stop_dataset(place["stopId"])
        row, column = cell(place)
        best: tuple[float, _Group] | None = None
        for d_row in (-1, 0, 1):
            for d_column in (-1, 0, 1):
                for group in grid.get((row + d_row, column + d_column), []):
                    if dataset in group.datasets:
                        continue
                    kept = group.places[0]
                    distance = distance_m(kept["lat"], kept["lon"], place["lat"], place["lon"])
                    if distance <= LINK_DISTANCE_M and (best is None or distance < best[0]):
                        best = distance, group
        if best is None:
            group = _Group(place)
            groups.append(group)
            grid.setdefault((row, column), []).append(group)
        else:
            best[1].places.append(place)
            best[1].datasets.add(dataset)
    return [group.places for group in groups]
