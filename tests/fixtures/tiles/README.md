# Tiles of the map as they were on 2026-12-29

Real answers of OpenFreeMap (<https://openfreemap.org>), one request for each file. Tests use them instead of calling the tile server. Each file is one answer, compressed with `gzip -9 -n`.

| Files | Address | Contents |
|---|---|---|
| `planet.json.gz` | `https://tiles.openfreemap.org/planet` | the TileJSON: address of the tiles, their layers and fields |
| `0-0-0.pbf.gz` to `1-1-1.pbf.gz` | `https://tiles.openfreemap.org/planet/20261227_080001_pt/{z}/{x}/{y}.pbf` | the whole world at levels 0 and 1: continents and countries, no cities |
| `2-2-1.pbf.gz` | the same | level 2 from 0° to 90° east, from the equator to 66.5° north; the names in it reach far beyond |

The names of the files are `{z}-{x}-{y}`. `tests/browser/tiles.ts` answers with them.

## Rights to the data

© OpenStreetMap contributors, available under the Open Database License (<https://www.openstreetmap.org/copyright>, <https://opendatacommons.org/licenses/odbl/1-0/>). The schema of the tiles is © OpenMapTiles (<https://www.openmaptiles.org/>). This data is **not** covered by the MIT and Apache licences of this repository.

## Do not edit

The files are not edited by hand. A test that needs something else changes a copy in memory.
