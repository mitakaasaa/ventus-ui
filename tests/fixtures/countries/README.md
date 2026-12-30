# Countries: their areas and the points of their names

`scripts/country-levels.ts` calculates from these files from which zoom level the name of a country fits inside it, and writes `src/lib/globe/country-levels.json`. Its tests check the result with them. Neither needs a network.

## `points.json`

Where the map has the name of each country, and what it is called there: the 220 countries and territories that the layer `place` names with the `class` `country` in the [saved tiles](../tiles/README.md) and in 16 more tiles. The key is `iso_a2`. `level` is the level of the tile that the point was read from; always the finest one that has it. A tile rounds its points to 1/4096 of its width.

The 16 tiles were read once on 2026-12-30 from the same version as the saved ones, `https://tiles.openfreemap.org/planet/20261227_080001_pt/{z}/{x}/{y}.pbf`. They are not saved. A tile also has the names one tile around it, so these have all small island states:

`5/9/14`, `5/13/14`, `5/20/13`, `5/20/17`, `5/16/16`, `5/26/14`, `5/30/16`, `5/2/16`, `5/10/12`, `5/16/8`, `5/22/16`, `5/12/21`, `5/4/18`, `5/28/15`, `5/30/18`, `5/22/21`

© OpenStreetMap contributors, available under the Open Database License (<https://www.openstreetmap.org/copyright>, <https://opendatacommons.org/licenses/odbl/1-0/>). The schema of the tiles is © OpenMapTiles (<https://www.openmaptiles.org/>). This data is **not** covered by the MIT and Apache licences of this repository.

## `areas.json.gz`

The part of each country that carries its point, for example the mainland of France. 27 are missing. The points of 26 lie in none of their parts but in the sea, such as those of Indonesia, the Philippines and Denmark, and Natural Earth has no Tokelau.

It comes from [Natural Earth](https://www.naturalearthdata.com/) 5.1.2 at 1:10 million, which is in the public domain. The file is `ne_10m_admin_0_countries.geojson` in the folder `geojson` of [natural-earth-vector](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson).

Changed: countries are found by `ISO_A2_EH`, only the polygon with the point is kept, coordinates are rounded to four decimals, and points that became equal are removed. The file is compressed with gzip. For each country:

- `rings`: the outer edge, then holes, as in GeoJSON.
- `island`: `true` if no corner of the polygon belongs to another country as well, so that all of its edge is coast.

## Do not edit

The files are not edited by hand. If the tiles or Natural Earth are read anew, make both files again as described and run `bun run country-levels`.
