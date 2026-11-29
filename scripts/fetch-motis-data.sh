#!/usr/bin/env bash
# Downloads the timetable feeds and the OSM extract of a region into motis/data/ and writes
# motis/data/config.yml. Usage: scripts/fetch-motis-data.sh [region]   (default: $HOPWATCH_MOTIS_REGION, else eu)
# Regions, feeds, credentials and licences: motis/feeds.json and motis/README.md.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
region="${1:-${HOPWATCH_MOTIS_REGION:-eu}}"
uv run --project "$root" python "$root/scripts/motis_feeds.py" fetch --region "$region"

echo "Done. Import with: docker compose -f motis/docker-compose.yml run --rm motis-import"
