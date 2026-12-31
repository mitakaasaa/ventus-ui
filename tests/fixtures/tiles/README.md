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
| `7-66-45.pbf.gz` | `7/66/45.pbf` | the south-west of Switzerland |
| `8-133-90.pbf.gz` | `8/133/90.pbf` | a part of the Swiss Alps, with the border to Italy |
| `9-267-180.pbf.gz` | `9/267/180.pbf` | the middle of Switzerland, without a border |
| `10-535-361.pbf.gz` | `10/535/361.pbf` | the middle of Switzerland, without a border |
| `9-273-190.pbf.gz` | `9/273/190.pbf` | Rome and the Vatican |
| `10-547-380.pbf.gz` | `10/547/380.pbf` | Rome and the Vatican |
| `6-45-31.pbf.gz` | `6/45/31.pbf` | the Maldives and the south of India |
| `5-0-17.pbf.gz` | `5/0/17.pbf` | Fiji, east of 180° |
| `2-0-3.pbf.gz` | `2/0/3.pbf` | 180°, east side: Antarctica, whose coast is at 84.35° south here |
| `2-3-3.pbf.gz` | `2/3/3.pbf` | 180°, west side: Antarctica |
| `3-0-4.pbf.gz` | `3/0/4.pbf` | 180°, east side: Fiji and the sea to 41° south |
| `3-7-4.pbf.gz` | `3/7/4.pbf` | 180°, west side: Fiji and the sea to 41° south |
| `4-0-3.pbf.gz` | `4/0/3.pbf` | 180°, east side: Wrangel Island and the north of Chukotka |
| `4-15-3.pbf.gz` | `4/15/3.pbf` | 180°, west side: Wrangel Island and the north of Chukotka |
| `4-0-15.pbf.gz` | `4/0/15.pbf` | 180°, east side: Antarctica |
| `5-31-17.pbf.gz` | `5/31/17.pbf` | 180°, west side: Fiji |
| `5-0-31.pbf.gz` | `5/0/31.pbf` | 180°, east side: Antarctica |
| `5-31-31.pbf.gz` | `5/31/31.pbf` | 180°, west side: Antarctica |
| `6-0-54.pbf.gz` | `6/0/54.pbf` | 180°, east side: the edge of the Ross Ice Shelf at 77.7° south |
| `6-63-54.pbf.gz` | `6/63/54.pbf` | 180°, west side: the edge of the Ross Ice Shelf |
| `7-0-26.pbf.gz` | `7/0/26.pbf` | 180°: Wrangel Island |
| `7-0-27.pbf.gz` | `7/0/27.pbf` | 180°: Wrangel Island and the coast of Chukotka |
| `7-0-29.pbf.gz` | `7/0/29.pbf` | 180°: Chukotka |
| `7-0-33.pbf.gz` | `7/0/33.pbf` | 180°: Chukotka |
| `7-0-69.pbf.gz` | `7/0/69.pbf` | 180°: Fiji |
| `7-0-70.pbf.gz` | `7/0/70.pbf` | 180°: Fiji |
| `7-0-126.pbf.gz` | `7/0/126.pbf` | 180°: Antarctica at 84.7° south, where the coast is in `1-0-1.pbf.gz`. At level 7 there is only land here |

These were fetched on 2026-12-31 from the same version, to find out why there was a straight coast in the sea north of Bilbao, at 2.8125° west. In `6-31-23.pbf.gz` the polygon of the sea has a slit there. In the others it has none.

| File | Path in the address | Contents |
|---|---|---|
| `6-31-23.pbf.gz` | `6/31/23.pbf` | the Bay of Biscay and the north of Spain, with the slit in the middle |
| `7-62-46.pbf.gz` | `7/62/46.pbf` | the sea and the coast west of 2.8125° west |
| `7-63-46.pbf.gz` | `7/63/46.pbf` | the sea and the coast east of it |
| `8-125-93.pbf.gz` | `8/125/93.pbf` | the coast near Bilbao, west of it |
| `8-126-93.pbf.gz` | `8/126/93.pbf` | the coast near Bilbao, east of it |
| `9-252-187.pbf.gz` | `9/252/187.pbf` | the coast near Bilbao, east of it |
| `10-503-374.pbf.gz` | `10/503/374.pbf` | the coast near Bilbao, west of it |
| `10-504-374.pbf.gz` | `10/504/374.pbf` | the coast near Bilbao, east of it |

### Where the borders are exact

This is what the saved tiles allow, not a bug of the globe. Around Switzerland there is one tile for each level. Inside of it the borders are as fine as the level. Outside, MapLibre enlarges the nearest lower level that is saved, so the borders are coarser and may not meet exactly at the edge of the tile.

| Level | Exact inside | Rest of Switzerland |
|---|---|---|
| 3 | 0° to 45° east, 41.0° to 66.5° north | all of it is exact |
| 4 | 0° to 22.5° east, 41.0° to 55.8° north | all of it is exact |
| 5 | 0° to 11.25° east, 41.0° to 48.9° north | all of it is exact |
| 6 | 5.63° to 11.25° east, 45.1° to 48.9° north | all of it is exact |
| 7 | 5.63° to 8.44° east, 45.1° to 47.0° north | from level 6 |
| 8 | 7.03° to 8.44° east, 46.1° to 47.0° north | from level 7 inside the area of level 7, otherwise from 6 |
| 9 | 7.73° to 8.44° east, 46.6° to 47.0° north: no border there | from level 8, 7 or 6, whichever area is the first to contain it |
| 10 | 8.09° to 8.44° east, 46.6° to 46.8° north: no border there | from level 9, 8, 7 or 6, in the same way |

So at levels 9 and 10 every Swiss border that is seen is enlarged, from level 8 at best. No Swiss border is enlarged from level 2 at levels 3 to 10. Other countries, except those near 180°, come from the same areas: outside the area of level 3 from level 2 (`2-2-1.pbf.gz`), and outside of that from level 1. The other places in `near/` are exact in the same way, only inside their own tile.

## Rights to the data

© OpenStreetMap contributors, available under the Open Database License (<https://www.openstreetmap.org/copyright>, <https://opendatacommons.org/licenses/odbl/1-0/>). The schema of the tiles is © OpenMapTiles (<https://www.openmaptiles.org/>). This data is **not** covered by the MIT and Apache licences of this repository.

## Do not edit

The files are not edited by hand. A test that needs something else changes a copy in memory.
