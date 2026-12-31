# Develop ventus-ui

SvelteKit 3 with Svelte 5, TypeScript and Tailwind, run by Bun, built with `adapter-node`. The globe is drawn by MapLibre GL JS.

## How data reaches the globe

```mermaid
flowchart LR
    meteo[ventus-meteo] -->|every 2 minutes| loop[server loop]
    loop -->|memory| api["GET /api/network"]
    api -->|once per page| layer[stations layer]
    tiles[tile server] --> globe[globe]
    layer --> globe
    globe --> card[station card]
```

1. When the server starts, [`src/hooks.server.ts`](../src/hooks.server.ts) starts a loop ([`store.ts`](../src/lib/server/network/store.ts)). The start of one pass is 2 minutes after the start of the one before.
2. A pass ([`read-network.ts`](../src/lib/server/network/read-network.ts)) reads `/v1/sources`, `/v1/stations` and `/v1/current`, in pages of 1000. It makes at most 40 requests; ventus-meteo allows 60 a minute for one address. A 429 is repeated after `Retry-After`, a request times out after 20 seconds, and any other status fails the pass.
3. A pass is complete or counts for nothing. After a failed one, the server keeps the previous data and writes `network: pass failed` with the reason. A good one writes a line with counts.
4. Entries without an identifier, source or valid coordinates are skipped, and fields of an unexpected form are dropped ([`validate.ts`](../src/lib/server/network/validate.ts)). Both are counted in the log line.
5. The browser asks our server once ([`load.svelte.ts`](../src/lib/network/load.svelte.ts)) and draws each station as a point ([`layer.ts`](../src/lib/stations/layer.ts)). The browser never talks to ventus-meteo.

| Folder in `src/lib/`    | Contents                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `server/`               | Settings and the reading of ventus-meteo                                                         |
| `network/`              | Types of the data and its loading in the browser                                                 |
| `globe/`                | The map, its style, the fallback without tiles and the speed display                             |
| `stations/`             | Points, temperature scale, choosing a station, its ring and the panel                            |
| `i18n/`                 | Languages and formatting of numbers, dates and ages                                              |
| `navigation/`, `start/` | Header, page titles and the start page                                                           |
| `theme/`                | Colours, fonts and sizes; [`tokens.css`](../src/lib/theme/tokens.css) is the only place for them |

## `GET /api/network`

The one address for data. Types are in [`types.ts`](../src/lib/network/types.ts).

```json
{
	"read_at": "<UTC time, ISO 8601>",
	"sources": { "<source>": { "provider": "…", "notice": "…" } },
	"stations": [{ "station": "…", "name": "…", "source": "…", "lat": 0, "lon": 0, "status": "ok" }]
}
```

- A source may also have `url`, `license`, `license_url` and `changes`. A source without terms to show is not in `sources`.
- A station may also have `elevation`, `last_observed_at`, `observed_at` and `temperature`, `dew_point`, `relative_humidity`, `wind_speed`, `wind_direction`, `pressure_station`, `pressure_msl`, `visibility`, `precipitation_1h`. A missing value is absent, never `null` or 0.
- `status` is one of `ok`, `partial`, `suspect`, `silent`, `source_down`, `unknown`.
- Before the first complete pass the answer is `503` with `Retry-After: 5` and the error code `network_not_ready`.
- The answer has a weak `ETag` and `Cache-Control: no-cache`; a matching `If-None-Match` gives `304`. It is sent compressed with gzip if the request accepts that.

## Settings

The settings of the site are listed in the [README](../README.md#settings). An invalid address stops the server with `VENTUS_METEO_URL must be …` or `PUBLIC_TILES_URL must be …`. The built server is that of `adapter-node`, which also reads [variables of its own](https://svelte.dev/docs/kit/adapter-node#Environment-variables), for example `ORIGIN`.

The browser tests also read:

| Variable       | Default                       | Meaning                                                   |
| -------------- | ----------------------------- | --------------------------------------------------------- |
| `FIREFOX_PATH` | `/usr/bin/firefox`            | The Firefox that the tests drive                          |
| `TMPDIR`       | the system's temporary folder | Where a test run makes its own folder for temporary files |

## Work on the code

| Command                | What it does                                          |
| ---------------------- | ----------------------------------------------------- |
| `bun run dev`          | Development server that reloads on changes            |
| `bun run offline`      | The same with saved data and map tiles, see below     |
| `bun run build`        | Builds the site into `build/`                         |
| `bun run serve`        | Serves the built site without opening a browser       |
| `bun run format`       | Formats all files                                     |
| `bun run lint`         | ESLint and a check of the formatting                  |
| `bun run check`        | Checks the types                                      |
| `bun run test`         | Unit and component tests                              |
| `bun run test:browser` | Builds the site and tests it in the installed Firefox |

`bun run dev`, `serve` and `start` read the live ventus-meteo and the live tile server. To look at the site without them, for example at a change of the globe, use:

```sh
bun run offline
```

It starts the [fake backend](../tests/browser/fake-backend.ts) with the network saved on 2026-12-29, a server with the [saved map tiles](../tests/fixtures/tiles/README.md) and the development server, prints the address of the site and runs until Ctrl+C. `VENTUS_METEO_URL` and `PUBLIC_TILES_URL` are ignored. Further arguments go on to Vite, for example `bun run offline --port 3000`. Several copies can run at once: Vite takes the next free port.

- The whole world is saved at levels 0 and 1, and a few places from nearby, above all Switzerland (8.23, 46.8) up to level 10. Everywhere else the map is enlarged from a lower level, so it is coarse and lacks small countries and towns.
- The tile server can be reached only from this computer: with `--host` the site opens on other devices, but without its detailed map.

A change to the server loop needs a restart of the development server.

GitHub runs lint, check, test, build and test:browser for every pull request. The browser tests run there in two parts side by side, each with a limit of 15 minutes.

## Browser tests

The tests in [`tests/browser/`](../tests/browser) need Firefox. On a computer without a display run them with `xvfb-run`, because Firefox has no WebGL2 there otherwise:

```sh
xvfb-run --auto-servernum bun run test:browser
```

To run one file, add it: `bun run test:browser tests/browser/idle.browser.ts`.

To run one of the two parts of GitHub, add `--shard=1/2` or `--shard=2/2`. [`browser-parts.ts`](../scripts/browser-parts.ts) divides the files so that both parts take about the same time. A new file runs without being named there. If the parts drift apart, correct the seconds in it with those that the runs on GitHub print for each file.

`startSite` in [`site.ts`](../tests/browser/site.ts) starts, for each test, the [fake backend](../tests/browser/fake-backend.ts), the built site and Firefox. The fake backend answers from the saved network or from a small one given by the test, and can be told to fail, to answer 429 or to stay silent. Requests of the page to other hosts are not let out: a test answers them itself, the map tiles from [saved ones](../tests/fixtures/tiles/README.md). Never make a test call the real backend or tile server.

## Add a text

Every text a visitor sees exists in English and Russian.

1. Add the key to both `en` and `ru` in the `messages.ts` (or `*-messages.ts`) of its area. A key missing in one language is a type error.
2. In the component:

   ```ts
   const language = getLanguage();
   const t = $derived(globeTexts[language.current]);
   ```

3. Use `{t.key}`. A text with a number or name is a function; use `plural` and `formatNumber` from `src/lib/i18n`.
4. Run `bun run check` and `bun run test`.

A new page also needs its title in [`title.ts`](../src/lib/navigation/title.ts).

## Measure the drawing speed

Only a real browser on a real computer gives meaningful numbers. A headless browser draws in software, so its numbers say nothing.

1. Start the site and open http://127.0.0.1:3000/globe?debug. A table appears at the bottom right.
2. Wait until the stations are on the globe and their count is shown at the top left.
3. Press **Reset**.
4. Hold the mouse button and turn the globe. **Keep the mouse moving as long as you hold the button**, or the pause counts as one long frame. For a longer measurement, release and drag again; the pauses between movements do not count.
5. Read the column **All movements**: **Frames per second**, **Longest frame, ms** and **Duration, s**.

**Last movement** shows the same for the latest movement only; a movement includes the glide after you release. **Frames drawn:** counts every frame since the page was opened or reset, also those drawn while nothing moved. The display draws no frames of the map and updates its text at most four times a second.

While nobody touches the globe and no data arrives, no frames are drawn. In a hidden tab drawing stops, though a movement, a fade or arriving tiles may still cause a few frames first.
