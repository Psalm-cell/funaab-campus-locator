"""Convert the supplied campus coordinate workbook into offline app data."""

import json
import re
from pathlib import Path

from openpyxl import load_workbook


PROJECT_DIR = Path(__file__).resolve().parents[1]
WORKBOOK = PROJECT_DIR.parent / "Building Coordinates updated.xlsx"
OUTPUT = PROJECT_DIR / "public" / "data" / "locations.json"


def category_for(name: str, common_name: str) -> str:
    lowered = f"{name} {common_name}".casefold()
    if "lab" in lowered:
        return "laboratory"
    if any(word in lowered for word in ("lecture", "auditorium", " hall", " aud")):
        return "lecture"
    return "building"


def slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.casefold()).strip("-")


workbook = load_workbook(WORKBOOK, data_only=True, read_only=True)
sheet = workbook.active
locations = []

for row in sheet.iter_rows(min_row=2, values_only=True):
    building_name, common_name, coordinates = row
    latitude, longitude = (float(part.strip()) for part in str(coordinates).split(","))
    common_name = str(common_name).strip()
    building_name = str(building_name).strip()
    locations.append(
        {
            "id": slug(common_name),
            "name": common_name,
            "buildingName": building_name,
            "category": category_for(building_name, common_name),
            "latitude": latitude,
            "longitude": longitude,
            "aliases": [],
            "coordinateSource": "Building Coordinates updated.xlsx",
        }
    )

# The university's Google Maps link identifies Nimbe Adedipe Library at this pin.
locations.extend(
    [
        {
            "id": "nimbe-adedipe-library",
            "name": "Nimbe Adedipe Library",
            "buildingName": "Nimbe Adedipe Library",
            "category": "library",
            "latitude": 7.2308047,
            "longitude": 3.4365535,
            "aliases": ["main library", "university library", "library"],
            "coordinateSource": "FUNAAB official map link",
        },
        {
            "id": "wole-soyinka-library",
            "name": "Prof. Wole Soyinka Library",
            "buildingName": "Prof. Wole Soyinka Library",
            "category": "library",
            "latitude": 7.2348125,
            "longitude": 3.4459375,
            "aliases": ["wole soyinka", "library"],
            "coordinateSource": "Google Maps place pin",
        },
    ]
)

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text(json.dumps(locations, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"Wrote {len(locations)} locations to {OUTPUT}")
