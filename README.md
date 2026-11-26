# FUNAAB Campus Locator

Increment 1 is an installable, offline-capable campus location finder. It searches the supplied campus destinations, filters them by type, and plots their coordinates on a local SVG coordinate map.

## Run locally

```sh
pnpm install
pnpm dev
```

Create the production build with `pnpm build`. Open the printed local URL in a browser. The production build registers a service worker and caches the application and location data for offline use after the first online visit.

## Location data

The 32 building coordinates come from `Building Coordinates updated.xlsx`. The two library entries are:

- Nimbe Adedipe Library: 7.2308047, 3.4365535, from the [FUNAAB campus map link](https://www.google.com/maps/place/%27%27Nimbe%2BAdedipe%2BLibrary%27/@7.2308047,3.4343648,17z/data=!3m1!4b1!4m5!3m4!1s0x103a37c1d806633f:0x46148c27c0da5941!8m2!3d7.2308047!4d3.4365535).
- Prof. Wole Soyinka Library: 7.2348125, 3.4459375, from its [Google Maps place pin](https://www.google.com/maps/place/Wole+Soyinka+Library/@7.2348125,3.4371865,15z/data=!4m6!3m5!1s0x103a37003701c4ab:0x9666baa41ab66f48!8m2!3d7.2348125!4d3.4459375!16s%2Fg%2F11m5r4cwvf).

Refresh the JSON after spreadsheet changes with:

```sh
python scripts/import_locations.py
```

The import script reads the workbook in the parent project folder and writes `public/data/locations.json`.

## Increment 1 boundary

This increment includes location search, category filters, coordinate markers, selection details, install prompt handling, and offline asset caching. The supplied image is retained as a visual reference and is not bundled as map content. Verified pedestrian paths and turn-by-turn directions belong to a later increment. Building photographs are also planned for a later increment.
