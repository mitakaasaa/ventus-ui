# Outlines of the countries

`outlines.json` is what the globe draws while the tile server does not answer. It is GeoJSON, but is called `.json` because the build compresses only file endings that it knows: 119 kB become about 30 kB.

It comes from [Natural Earth](https://www.naturalearthdata.com/) 5.1.2 at 1:110 million, which is in the public domain. The files are `ne_110m_coastline.geojson` and `ne_110m_admin_0_boundary_lines_land.geojson` in the folder `geojson` of [natural-earth-vector](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson).

Changed: coordinates are rounded to two decimals, points that became equal are removed, and all lines are gathered in three features. Their only property is `kind`:

- `coast`: all coasts.
- `border`: borders whose `FEATURECLA` is `International boundary (verify)`.
- `disputed`: all other borders. The globe draws them weaker, like those of the detailed map.
