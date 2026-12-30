# Countries: their areas and the points of their names

`scripts/country-levels.ts` calculates from these files from which zoom level the name of a country fits inside it, and where it does so best, and writes `src/lib/globe/country-levels.json`. Its tests check the result with them. Neither needs a network.

## `points.json`

Where the map has the name of each country, and what it is called there: the 220 countries and territories that the layer `place` names with the `class` `country` in the [saved tiles](../tiles/README.md) and in 16 more tiles. The key is `iso_a2`. `level` is the level of the tile that the point was read from; always the finest one that has it. A tile rounds its points to 1/4096 of its width.

`rank` is the importance of the country, from 1 to 6; the tiles have a country from the level `rank - 1` on. For 183 countries it is read from the saved tiles. The other 37 are only in tiles that are not saved. Their rank is **calculated, not read**, by a rule that gives the right rank for all of the 183: half of `scalerank` + `LABELRANK` of Natural Earth, rounded up, from 1 to 6, of the polygon with the point, or else of the nearest one whose bounding box has it, and 6 without one.

The 16 tiles were read once on 2026-12-30 from the same version as the saved ones, `https://tiles.openfreemap.org/planet/20261227_080001_pt/{z}/{x}/{y}.pbf`. They are not saved. A tile also has the names one tile around it, so these have all small island states:

`5/9/14`, `5/13/14`, `5/20/13`, `5/20/17`, `5/16/16`, `5/26/14`, `5/30/16`, `5/2/16`, `5/10/12`, `5/16/8`, `5/22/16`, `5/12/21`, `5/4/18`, `5/28/15`, `5/30/18`, `5/22/21`

© OpenStreetMap contributors, available under the Open Database License (<https://www.openstreetmap.org/copyright>, <https://opendatacommons.org/licenses/odbl/1-0/>). The schema of the tiles is © OpenMapTiles (<https://www.openmaptiles.org/>). This data is **not** covered by the MIT and Apache licences of this repository.

## `areas.json.gz`

The parts of each country, such as a mainland and islands, the largest first. Parts with less than 1 % of the area of the largest one are left out: with all of them the result is the same. Only Tokelau is missing, which Natural Earth does not have. The points of 26 countries lie in none of their parts but in the sea, such as those of Indonesia, the Philippines and Denmark.

It comes from [Natural Earth](https://www.naturalearthdata.com/) 5.1.2 at 1:10 million, which is in the public domain. The file is `ne_10m_admin_0_countries.geojson` in the folder `geojson` of [natural-earth-vector](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson).

Changed: countries are found by `ISO_A2_EH`, small parts are left out, coordinates are rounded to four decimals, and points that became equal are removed. The file is compressed with gzip. For each part:

- `rings`: the outer edge, then holes, as in GeoJSON.
- `island`: `true` if no corner of the polygon belongs to another country as well, so that all of its edge is coast.

## Do not edit

The files are not edited by hand. If the tiles or Natural Earth are read anew, make both files again as described and run `bun run country-levels`.
