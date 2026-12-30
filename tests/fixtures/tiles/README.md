# Tiles of the map as they were at the end of December 2026

Real answers of OpenFreeMap (<https://openfreemap.org>), one request for each file. Tests and `bun run offline` use them instead of calling the tile server. Each file is one answer, compressed with `gzip -9 -n`.

| Files | Address | Contents |
|---|---|---|
| `planet.json.gz` | `https://tiles.openfreemap.org/planet` | the TileJSON: address of the tiles, their layers and fields |
| `0-0-0.pbf.gz` to `1-1-1.pbf.gz` | `https://tiles.openfreemap.org/planet/20261227_080001_pt/{z}/{x}/{y}.pbf` | the whole world at levels 0 and 1: continents and countries, no cities |
| `2-2-1.pbf.gz` | the same | level 2 from 0° to 90° east, from the equator to 66.5° north; the names in it reach far beyond |

These were fetched on 2026-12-29. The names of the files are `{z}-{x}-{y}`. `tests/browser/tiles.ts` answers with them: `savedTiles()` for a test, `serveSavedTiles()` as a server.

## From nearby

The folder `near/` was fetched on 2026-12-30 from the same version of the tiles, `https://tiles.openfreemap.org/planet/20261227_080001_pt/{z}/{x}/{y}.pbf`. A test gets these only with `savedTiles({ near: true })`; `serveSavedTiles()` has them always.

| File | Path in the address | Contents |
|---|---|---|
| `3-4-2.pbf.gz` | `3/4/2.pbf` | Switzerland, one tile for each level |
| `4-8-5.pbf.gz` | `4/8/5.pbf` | Switzerland |
| `5-16-11.pbf.gz` | `5/16/11.pbf` | Switzerland |
| `6-33-22.pbf.gz` | `6/33/22.pbf` | Switzerland |
| `7-66-45.pbf.gz` | `7/66/45.pbf` | Switzerland west of 8.4° east |
| `8-133-90.pbf.gz` | `8/133/90.pbf` | Switzerland from 7.0° to 8.4° east |
| `9-267-180.pbf.gz` | `9/267/180.pbf` | the middle of Switzerland, without a border |
| `10-535-361.pbf.gz` | `10/535/361.pbf` | the middle of Switzerland, without a border |
| `9-273-190.pbf.gz` | `9/273/190.pbf` | Rome and the Vatican |
| `10-547-380.pbf.gz` | `10/547/380.pbf` | Rome and the Vatican |
| `6-45-31.pbf.gz` | `6/45/31.pbf` | the Maldives and the south of India |
| `5-0-17.pbf.gz` | `5/0/17.pbf` | Fiji, east of 180° |
| `7-0-26.pbf.gz` | `7/0/26.pbf` | 180°: Wrangel Island |
| `7-0-27.pbf.gz` | `7/0/27.pbf` | 180°: Wrangel Island and the coast of Chukotka |
| `7-0-29.pbf.gz` | `7/0/29.pbf` | 180°: Chukotka |
| `7-0-33.pbf.gz` | `7/0/33.pbf` | 180°: Chukotka |
| `7-0-69.pbf.gz` | `7/0/69.pbf` | 180°: Fiji |
| `7-0-70.pbf.gz` | `7/0/70.pbf` | 180°: Fiji |
| `7-0-126.pbf.gz` | `7/0/126.pbf` | 180°: Antarctica at 84.7° south, where the coast is in `1-0-1.pbf.gz`. At level 7 there is only land here |

## Rights to the data

© OpenStreetMap contributors, available under the Open Database License (<https://www.openstreetmap.org/copyright>, <https://opendatacommons.org/licenses/odbl/1-0/>). The schema of the tiles is © OpenMapTiles (<https://www.openmaptiles.org/>). This data is **not** covered by the MIT and Apache licences of this repository.

## Do not edit

The files are not edited by hand. A test that needs something else changes a copy in memory.
