# ventus-ui

A web interface for [ventus-meteo](https://github.com/mitakaasaa/ventus-meteo), a service that collects the current measurements of weather stations in Canada, Europe and some other places from open sources. ventus-ui shows those stations in the browser.

What you can do now:

- Turn and zoom a globe with continents, countries, cities and about 19,000 weather stations, coloured by temperature.
- Point at or tap a station to read its status and current measurements.
- Use the site in English or Russian.

The second section, Monitoring (late, silent and faulty stations), is not built yet.

## Start

You need [Bun](https://bun.sh) 1.5 or newer. Node.js is not needed. The browser needs WebGL 2 for the globe.

```sh
git clone https://github.com/mitakaasaa/ventus-ui.git && cd ventus-ui
bun install
bun run start
```

`bun run start` builds the site, serves it on http://127.0.0.1:3000 and opens it in your browser. If no browser opens, visit the printed address yourself. Ctrl+C stops the site.

The station data comes from a running ventus-meteo, by default `https://ventus-meteo.duckdns.org`. Your copy of the site reads it from there every 2 minutes.

## Settings

Set them as environment variables, for example `PORT=8080 bun run start`.

| Variable           | Default                                | Meaning                                                                                |
| ------------------ | -------------------------------------- | -------------------------------------------------------------------------------------- |
| `HOST`             | `127.0.0.1`                            | Address the site listens on. `0.0.0.0` makes it reachable from other computers         |
| `PORT`             | `3000`                                 | Port the site listens on                                                               |
| `VENTUS_METEO_URL` | `https://ventus-meteo.duckdns.org`     | The ventus-meteo to read from: `http` or `https`, without user, query or fragment      |
| `PUBLIC_TILES_URL` | `https://tiles.openfreemap.org/planet` | TileJSON address of an [OpenFreeMap](https://openfreemap.org) server, such as your own |
| `CI`               | not set                                | Any non-empty value keeps `bun run start` from opening a browser                       |

For `PUBLIC_TILES_URL`, use a tile server with HTTP/2, otherwise the page may need a reload after an outage.

The visitor's browser loads the map tiles straight from the tile server. Station data comes only through your copy of the site.

## Documents

- [Use the globe](docs/use-the-globe.md): controls, colours, station cards, messages.
- [Develop ventus-ui](docs/develop.md): how it is built, checks, browser tests, measuring the drawing speed.

## Licence

The code is available under the [MIT licence](LICENSE-MIT) or the [Apache License 2.0](LICENSE-APACHE), at your choice.

The weather data, the map and the fonts are not covered by these licences.

## Credits

- Measurements: the weather services that make them. The data belongs to them and their terms apply; the card of a station shows the credit for its source.
- Map: [OpenFreeMap](https://openfreemap.org), [© OpenMapTiles](https://www.openmaptiles.org/), data [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
- Outlines of the countries, shown while the map cannot be loaded: [Natural Earth](https://www.naturalearthdata.com/), public domain ([details](static/globe/README.md)).
- Fonts: [Onest](https://fonts.google.com/specimen/Onest) ([licence](src/lib/theme/fonts/onest-OFL.txt)) and [Tektur](https://github.com/hyvyys/Tektur) ([licence](src/lib/theme/fonts/tektur-OFL.txt)), SIL Open Font License 1.1.
