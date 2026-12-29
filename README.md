# ventus-ui

A web interface for [ventus-meteo](https://ventus-meteo.duckdns.org), a running service that collects the current measurements of weather stations in Canada and Europe from open sources. ventus-ui is meant to show those stations and their data in the browser. It is at an early stage: so far it contains only the base of the application.

## Start

You need [Bun](https://bun.sh) 1.5 or newer, nothing else.

```sh
git clone https://github.com/mitakaasaa/ventus-ui.git && cd ventus-ui
bun install
bun run start
```

`bun run start` builds the site, serves it on http://127.0.0.1:3000 and opens it in your browser. If it cannot open a browser, visit the printed address yourself. Ctrl+C stops it.

To use another address, set `HOST` and `PORT`: `PORT=8080 bun run start`.

## Development

| Command                | What it does                                          |
| ---------------------- | ----------------------------------------------------- |
| `bun run dev`          | Development server that reloads on every change       |
| `bun run build`        | Builds the site into `build/`                         |
| `bun run serve`        | Serves the built site, without opening it             |
| `bun run format`       | Formats all files                                     |
| `bun run lint`         | Checks the code with ESLint and the formatting        |
| `bun run check`        | Checks the types                                      |
| `bun run test`         | Runs the tests                                        |
| `bun run test:browser` | Builds the site and tests it in the installed Firefox |

`test:browser` looks for Firefox at `/usr/bin/firefox`; set `FIREFOX_PATH` if it is elsewhere. On a computer without a display, start it with `xvfb-run`: Firefox has no WebGL2 there otherwise.

GitHub runs lint, check, test, build and test:browser for every pull request.

## Licence

The code is available under the [MIT licence](LICENSE-MIT) or the [Apache License 2.0](LICENSE-APACHE), at your choice.

The weather data is not covered by these licences. It belongs to the weather services that publish it, and their terms apply.
