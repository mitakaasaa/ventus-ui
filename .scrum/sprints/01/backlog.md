# Sprint 01: Globe with live stations

Goal: a person opens the site locally, turns the globe and reads the current measurements of any station.
Phase 1 of `.scrum/plan.md`, requirements R1 to R7.

Tried on 2026-12-29 in a throwaway project, on this computer and with Bun 1.5.0 only (no Node.js):
- SvelteKit 3.7 with adapter-node 6, Svelte 5.63, Vite 8.4, TypeScript 6.0, Vitest 5.1: scaffolding, type check, build, start and a unit test work.
- `puppeteer-core` 26.3 drives the installed Firefox headless through WebDriver BiDi. No download and no system package is needed. WebGL2 works there. Request interception also catches requests from web workers, including the tiles that MapLibre loads.
- MapLibre 6.23 with 18,000 points draws a globe in that browser and draws no frames while idle. Its worker needs an explicit address (see the globe ticket).
- The saved network as JSON objects with every field of R2 is about 0.72 MB with gzip level 6.

## Tickets

### #1: Create the SvelteKit project on Bun with checks and CI | type: chore | level: middle | points: 3
Effort: size 2, clarity 0, decisions 1, risk 0, verification 1 = 4 → 3 points

## Goal
The repository contains a SvelteKit application that starts from a fresh clone with three Bun commands, and every pull request is checked by GitHub. All other tickets build on it. Requirements: R1.

## Context
The repository has no code yet, only `CLAUDE.md`, `.scrum/`, `.claude/` and `.gitignore`. Node.js and npm are not installed and must not be needed. Read `.scrum/conventions.md`.

These versions were tried together with Bun 1.5.0 and work: `@sveltejs/kit` 3.7, `@sveltejs/adapter-node` 6, `svelte` 5.63, `vite` 8.4, `typescript` 6.0, `svelte-check` 4.8, `vitest` 5.1, `eslint` 10, `prettier` 3.10, `tailwindcss` 4.3 with `@tailwindcss/vite`. `svelte-adapter-bun` does not support SvelteKit 3: use adapter-node, its output runs on Bun. In SvelteKit 3 the adapter and the compiler options are set in `vite.config.ts`; there is no `svelte.config.js`.

## Approach
- Scaffold in a temporary folder with `bunx sv create <dir> --template minimal --types ts --no-add-ons --no-install`, then move the files here. Keep the existing `.gitignore` lines and add the new ones. Remove `.npmrc` if it is not needed.
- `package.json`: name `ventus-ui`, `"private": true`, `"license": "MIT OR Apache-2.0"`, `"packageManager": "bun@1.5.0"`.
- Scripts, each of which must run without Node.js (tools with a `node` shebang need `bun --bun`):
  - `dev`, `build`;
  - `serve`: runs `build/index.js` with Bun. It listens on 127.0.0.1:3000 unless `HOST` and `PORT` say otherwise (the default of adapter-node is every network interface);
  - `start`: one command for users, `scripts/start.ts`: builds, serves like `serve`, waits until the site answers, prints the address and opens it in the default browser (`xdg-open`, `open` or `start`). If there is no such program, the printed address is enough and it is not an error. With `CI` set it opens nothing. Ctrl+C stops everything;
  - `format` (writes), `lint` (ESLint and `prettier --check`), `check` (`svelte-kit sync` and `svelte-check` with `--fail-on-warnings`), `test` (`vitest run`).
- Strict TypeScript. ESLint with `typescript-eslint` and `eslint-plugin-svelte`. Prettier with the Svelte and Tailwind plugins. Prettier and ESLint ignore `build/`, `.svelte-kit/`, `bun.lock`, `.scrum/`, `.claude/`, `CLAUDE.md` and `tests/fixtures/`.
- Vitest: unit tests beside the code as `src/**/*.test.ts`, and component tests with `jsdom` and `@testing-library/svelte` (with its `svelteTesting()` plugin).
- Tailwind 4 is imported in `src/app.css`, which `src/routes/+layout.svelte` imports. No colours or fonts here: another ticket defines them.
- `src/routes/+page.svelte` contains only the heading "ventus-ui". One small component test for it proves that component tests work.
- `.github/workflows/ci.yml`: on `pull_request` and on pushes to `master`, with read-only permissions: `oven-sh/setup-bun` with Bun 1.5.0, `bun install --frozen-lockfile`, then lint, check, test, build. Pin actions to a full commit hash with the version in a comment.
- `LICENSE-MIT` (2026, "ventus-ui contributors") and `LICENSE-APACHE` (full text of Apache 2.0).
- `README.md`: what the project does (a web interface for the running service ventus-meteo, https://ventus-meteo.duckdns.org), what is needed (Bun), the commands to start it, the commands for development, the licence at the user's choice, and that the weather data belongs to the weather services and is not under this licence.

## Acceptance criteria
- [ ] After `git clone`, installing and starting take at most three commands, all with Bun, without Node.js (`bun install`, `bun run start`), and the page answers on http://127.0.0.1:3000.
- [ ] After installing, the one command `bun run start` builds the site and opens it in the browser. Without a program to open it, the address is printed and the site keeps running.
- [ ] The repository has the files LICENSE-MIT and LICENSE-APACHE, and the README names both, what the project does and that the weather data belongs to the weather services.
- [ ] Formatter, linter, type check and tests each have a command, and all pass.
- [ ] GitHub runs lint, type check, tests and build for every pull request, also for those into `sprint/*` branches.
- [ ] `bun.lock` is the only lock file, and `bun install --frozen-lockfile` works.
- [ ] A type error in a `.svelte` file makes `bun run check` fail (try it, do not commit it).

## Out of scope
Design, navigation, languages, the server for data, the globe, browser tests. No dependencies for them.

## Depends on
none

## Expected files
package.json, bun.lock, vite.config.ts, tsconfig.json, eslint.config.js, .prettierrc, .prettierignore, .gitignore, src/app.html, src/app.css, src/app.d.ts, src/routes/+layout.svelte, src/routes/+page.svelte, src/routes/page.test.ts, .github/workflows/ci.yml, README.md, scripts/start.ts, LICENSE-MIT, LICENSE-APACHE

## Practices
frontend

## Read first
none

### #2: Store the saved network of 2026-12-29 as compressed test data | type: test | level: junior | points: 1
Effort: size 0, clarity 0, decisions 0, risk 0, verification 0 = 0 → 1 point

## Goal
Real answers of the backend are in the repository, so that tests can check the size limit and unusual stations without calling the live service. The source folder is temporary, so this is done at the start of the sprint. Requirements: R2 (basis for its tests).

## Context
The answers were read on 2026-12-29 from https://ventus-meteo.duckdns.org and are in `/tmp/claude-1000/s/436239034327/scratchpad/`:
- `net/stations-00.json` to `net/stations-18.json`: 19 pages of `/v1/stations?limit=1000`, 18,720 stations;
- `net/current-00.json` to `net/current-16.json`: 17 pages of `/v1/current?limit=1000`, 16,633 stations;
- `sources.json`: the answer of `/v1/sources`;
- `openapi.json`: the answer of `/openapi.json`, the contract.

The project's code may not exist yet when you start. This ticket adds only data and a note, no code.

## Approach
1. Create `tests/fixtures/network-2026-12-29/`.
2. Compress each of the 38 files above with `gzip -9 -n` into this folder, keeping its name: `stations-00.json.gz`, `current-00.json.gz`, `sources.json.gz`, `openapi.json.gz`. Do not change the contents and do not call the live service.
3. Add `.gitattributes` with the line `*.gz binary`.
4. Write `tests/fixtures/network-2026-12-29/README.md` in English:
   - what the files are, from which addresses and on which date they were read, how many stations they contain;
   - that they are third-party data: the measurements belong to the weather services named in `sources.json.gz`, each under its own terms (fields `attribution.license` and `attribution.notice`), and are NOT covered by the MIT and Apache licences of this repository;
   - that `openapi.json.gz` is the contract of ventus-meteo;
   - that the files are not edited by hand: tests that need broken data change a copy in memory.

## Acceptance criteria
- [ ] The folder contains 38 `.gz` files, and each one unpacks to exactly the same bytes as its source (`gunzip -c` compared with `cmp`).
- [ ] The unpacked pages contain 18,720 stations and 16,633 current measurements (count with `jq`).
- [ ] The note beside the data says that it belongs to the weather services and is not under the licences of the repository.
- [ ] The folder takes at most 2 MB.

## Out of scope
Code that reads the files. Any other file in the scratch folder.

## Depends on
none

## Expected files
tests/fixtures/network-2026-12-29/*, .gitattributes

## Practices
none

## Read first
none

### #3: Read the whole network from ventus-meteo in one checked pass | type: feature | level: middle | points: 3
Effort: size 2, clarity 0, decisions 1, risk 1, verification 1 = 5 → 3 points

## Goal
A function on the server reads sources, stations and current measurements from ventus-meteo, checks them, and returns one complete network or an error. It also settles the types that the server, the globe and the card share. Requirements: R2.

## Context
The contract is in `tests/fixtures/network-2026-12-29/openapi.json.gz`, real answers are beside it. How the data is meant: `/home/mitakaasaa/Projects/ventus-meteo/docs/guide/read-current-values.md`, `check-a-station.md` and `credit-the-sources.md` (read only).
- `GET /v1/sources` → `{data: [{source, attribution: {provider, url, license, license_url, notice, changes} | null, ...}]}`.
- `GET /v1/stations?limit=1000&after=<cursor>` and `GET /v1/current?limit=1000&after=<cursor>` → `{data, next_after, has_more}`. Repeat with `after = next_after` while `has_more` is true.
- One pass on the saved data is 1 + 19 + 17 = 37 requests. 2,087 stations have no entry in `/v1/current`. The limit is 60 requests a minute for the whole address, above it the answer is 429 with `Retry-After`.

## Approach
Shared types in `src/lib/network/types.ts`, used by browser and server, without imports from `$lib/server`:

```ts
export const STATUSES = ['ok', 'partial', 'suspect', 'silent', 'source_down', 'unknown'] as const
export type StationStatus = (typeof STATUSES)[number]

export const METRICS = ['temperature', 'dew_point', 'relative_humidity', 'wind_speed', 'wind_direction',
  'pressure_station', 'pressure_msl', 'visibility', 'precipitation_1h'] as const
export type Metric = (typeof METRICS)[number]

/** A value that the backend does not have is absent: never 0, never null. */
export type Station = {
  station: string; name: string; source: string; lat: number; lon: number
  elevation?: number
  status: StationStatus
  /** Time of the last measurement, from /v1/stations (UTC, ISO 8601). */
  last_observed_at?: string
  /** Time of the measurements below, from /v1/current (UTC, ISO 8601). */
  observed_at?: string
} & Partial<Record<Metric, number>>

export type Attribution = {
  provider: string; notice: string; url?: string; license?: string; license_url?: string; changes?: string
}

export type Network = {
  /** When the pass that read this data was finished (UTC, ISO 8601). */
  read_at: string
  sources: Record<string, Attribution>
  stations: Station[]
}
```

Server part in `src/lib/server/network/`:
- `readNetwork(options)` with `baseUrl`, and with `fetch`, the clock and the waiting function passed in, so that tests need neither network nor real time. It takes an `AbortSignal` that also ends a wait.
- Requests one after another: sources, all pages of stations, all pages of current. Values are joined by `station`. Values, units and UTC times are not changed.
- Each request has a time limit of 20 seconds. On 429 wait as long as `Retry-After` says (seconds or HTTP date; 60 seconds if it is missing or unreadable) and repeat the same request. Any other status than 200, a time-out, a network error or an answer that is not of the expected form ends the pass with an error that names the request.
- At most 40 requests per pass, repeated ones included. If one more would be needed, the pass fails with an error that says so. A cursor that does not move on also ends the pass.
- Checks at the boundary, written by hand (no validation library). A page without a `data` array fails the pass. A station without a usable `station` id, `source`, `lat` (-90 to 90) or `lon` (-180 to 180) is skipped. Any other missing or unexpected field only loses this field; a missing name becomes the id; an unknown status word becomes `unknown`. The result says how many stations were skipped and how many fields dropped, so that the caller can log it.
- An attribution without `provider` or `notice`, or `null`, is left out. Links that are not `http:` or `https:` are dropped.

## Acceptance criteria
- [ ] For the saved network the result has 18,720 stations with name, source, coordinates, elevation, status, time of the last measurement and all current measurements, and the attribution of all 21 sources.
- [ ] A pass on the saved network makes 37 requests. No pass makes more than 40, also with repeated 429 answers.
- [ ] On 429 it waits as long as `Retry-After` says, then repeats the same request.
- [ ] An error status, invalid JSON, a network error or 20 seconds without an answer make the pass fail: it never returns a part of the network.
- [ ] A station with missing or unexpected fields does not stop the others from being returned.
- [ ] A value that is `null` or missing is absent in the result. A measured 0 stays 0.
- [ ] Aborting ends the pass at once, also during a wait.
- [ ] Tests cover the criteria above with the saved data and a passed-in `fetch`, never with the live service, and all tests pass.

## Out of scope
Repeating passes, keeping the network, the endpoint for browsers, compression.

## Depends on
#1, #2

## Expected files
src/lib/network/types.ts, src/lib/server/network/read-network.ts, src/lib/server/network/read-network.test.ts, src/lib/server/network/validate.ts, src/lib/server/network/validate.test.ts, tests/saved-network.ts (unpacks the saved data for tests)

## Practices
security

## Read first
none

### #4: Add texts, numbers and dates in English and Russian | type: feature | level: middle | points: 3
Effort: size 1, clarity 1, decisions 1, risk 0, verification 1 = 4 → 3 points

## Goal
Every part of the interface can show its texts, numbers and dates in the language of the visitor, and a forgotten translation makes a check fail. Requirements: R7.

## Context
SvelteKit application with server rendering, Svelte 5 with runes. Several tickets will add texts at the same time, so there is no central file with all texts: each area keeps its own file, for example `src/lib/globe/messages.ts`.

## Approach
Build it without a library, in `src/lib/i18n/`:
- `type Lang = 'en' | 'ru'`.
- `defineMessages({ en: {...}, ru: {...} })`, typed so that a key missing in either language is a type error at `bun run check`. A message is a string or a function with typed parameters that returns a string; both languages must have the same form. Plural forms use `Intl.PluralRules` (Russian has three forms for whole numbers).
- Language on the server, in `src/hooks.server.ts`: the cookie `lang` if it is `en` or `ru`, else the header `Accept-Language`: Russian if the most preferred language is Russian (`ru`, `ru-RU`), otherwise English. Pass it to the page through `event.locals` and `+layout.server.ts`, and set `<html lang>` in `src/app.html`.
- In components the language comes from Svelte context, not from module state, because module state on the server is shared by all visitors. Changing it updates all texts without reloading and `<html lang>` too.
- `LanguageSwitch.svelte`: shows both languages by name ("English", "Русский"), works with the keyboard, marks the current one for screen readers, and stores the choice in the cookie `lang` for a year (`SameSite=Lax`, `Path=/`). Do not put it into a page: the navigation ticket does.
- Formatters on `Intl`: number with a given number of decimals; date and time in the time zone of the viewer with the zone visible; relative age ("5 minutes ago"). Times are formatted only in the browser, because the server does not know the time zone.

## Acceptance criteria
- [ ] The first visit uses the language of the browser: Russian if it is Russian, otherwise English. An unreadable header or cookie gives English and no error.
- [ ] The switch changes the language and it is remembered at the next visit, already in the HTML that the server sends.
- [ ] A text missing in one of the languages makes a check fail: a test or a `@ts-expect-error` case proves it for both directions.
- [ ] Numbers and dates follow the language, for example `-0.7` and `-0,7`, and a date shows its time zone.
- [ ] Two requests in different languages at the same time do not influence each other.
- [ ] Tests cover the criteria above, and all tests pass.

## Out of scope
Navigation, texts of pages, names on the map, translation of station names (they stay as the source gives them). Addresses do not contain the language.

## Depends on
#1

## Expected files
src/lib/i18n/index.ts, src/lib/i18n/messages.ts, src/lib/i18n/format.ts, src/lib/i18n/language.svelte.ts, src/lib/i18n/LanguageSwitch.svelte, src/lib/i18n/*.test.ts, src/hooks.server.ts, src/app.html, src/app.d.ts, src/routes/+layout.server.ts, src/routes/+layout.svelte

## Practices
frontend

## Read first
none

### #5: Define colours, fonts, spacing and glow in one place | type: feature | level: middle | points: 2
Effort: size 1, clarity 1, decisions 1, risk 0, verification 0 = 3 → 2 points

## Goal
Every page and the globe take their look from one set of design tokens: restrained neon on black. Requirements: R6.

## Context
The user chose a restrained cyberpunk look: black background, thin glowing lines, tables and charts that stay readable. Not wanted: scan lines, glitch effects, moving backgrounds. Load the skills `frontend-design` (look) and `frontend-best-practices` (rules) before you design. Tailwind CSS 4 is set up in `src/app.css`: tokens belong into its `@theme`, so that they are CSS variables and utility classes at once. MapLibre cannot read CSS variables, so code has to be able to read a token. The names of all stations are in `tests/fixtures/network-2026-12-29/stations-*.json.gz`.

## Approach
- `src/lib/theme/tokens.css`, imported by `src/app.css`: background and surfaces (black or nearly black), lines, text and muted text, exactly two neon accent colours, a colour for warnings and errors (counts as a colour of data, used only for states), fonts, type sizes, spacing, radius, glow (as shadows), durations. Each with a short comment that says what it is for.
- One or two font families with an open licence, as `woff2` files in `src/lib/theme/fonts/` with their licence file beside them, loaded with `@font-face` and `font-display: swap`. They need Latin, Latin Extended and Cyrillic: station names contain letters such as `š`, `ő`, `ł`, `ð`. Digits of equal width are available for measurements. Together at most 200 kB. The globe will draw its labels with the same files, so export their addresses from `src/lib/theme/index.ts`.
- `src/lib/theme/index.ts`: `readToken(name)` returns the value of a token in the browser, with typed names.
- Base styles in `src/app.css`: page background, text, links, buttons, a clearly visible `:focus-visible`, and under `prefers-reduced-motion: reduce` no animation or transition.

## Acceptance criteria
- [ ] Colours, fonts, spacing and glow are defined in one place. The background is black or nearly black, with at most two neon accent colours besides the colours of data.
- [ ] A test reads the tokens and proves a contrast of at least 4.5:1 for text, muted text, both accents and the state colour on the background and on every surface.
- [ ] Focus by keyboard is visible on links and buttons.
- [ ] Animation is off when the system asks for reduced motion.
- [ ] Fonts are part of the project, not loaded from others: neither the CSS nor the built page contains the address of another host for them. Their licence is in the repository.
- [ ] The fonts contain the letters of Russian and of the station names in the saved network, or the pull request names the letters that fall back.

## Out of scope
Pages, navigation, the map style, the colour scale for temperature.

## Depends on
#1, #2

## Expected files
src/app.css, src/lib/theme/tokens.css, src/lib/theme/index.ts, src/lib/theme/tokens.test.ts, src/lib/theme/fonts/*

## Practices
frontend

## Read first
none

### #6: Run browser tests in the installed Firefox | type: test | level: middle | points: 3
Effort: size 1, clarity 0, decisions 1, risk 0, verification 2 = 4 → 3 points

## Goal
Tests can open the built site in a real browser, with a fake backend and without any request to the outside. Later tickets use this to prove how the globe, the card and the languages behave. Requirements: none directly, it is needed to verify R3 to R7.

## Context
Only Bun and Firefox (`/usr/bin/firefox`) are installed, no Node.js, no Chromium, no geckodriver, and no system package may be added. This was tried on 2026-12-29 under Bun 1.5.0 and works, including WebGL2, mouse input, screenshots and blocking of requests:

```ts
import puppeteer from 'puppeteer-core'
const browser = await puppeteer.launch({
  browser: 'firefox', executablePath: '/usr/bin/firefox', headless: true,
  extraPrefsFirefox: { 'webgl.force-enabled': true },
})
const page = await browser.newPage()
await page.setRequestInterception(true) // then request.continue(), respond() or abort()
```

The interception also catches requests that a web worker makes, which is how MapLibre loads tiles. `puppeteer-core` downloads no browser. The saved network is in `tests/fixtures/network-2026-12-29/`, one gzip file per page of `/v1/stations` and `/v1/current`, plus `sources.json.gz`.

## Approach
- Add `puppeteer-core` as a development dependency and the script `test:browser`. It builds the site once and runs `tests/browser/*.browser.ts` with Vitest and its own configuration `vitest.browser.config.ts`. `bun run test` stays without a browser.
- `tests/browser/fake-backend.ts`: a small server that answers `/v1/sources`, `/v1/stations` and `/v1/current` from the saved files, following the cursors (`after`), and can be told to fail, to answer 429, or not to answer. It counts requests. It can also serve a small network given by the test.
- `tests/browser/site.ts`: starts the fake backend and the built site on free ports of 127.0.0.1, with `VENTUS_METEO_URL` pointing to the fake backend, waits until the site answers, and always stops both and the browser, also when a test fails. Several worktrees run tests at the same time, so no fixed port and no shared folder.
- A helper opens a page with a chosen language, size and touch or mouse. Requests to other hosts than the site are answered from a table that the test gives; everything else is aborted and makes the test fail with the address. The helper sets `window.__ventusTest = true` before any script of the page runs: later the globe gives its map to tests only then. Errors in the browser console also make the test fail, unless the test expects them.
- The path to Firefox can be changed with `FIREFOX_PATH`.
- CI: a separate job runs `bun run test:browser` with the Firefox of the GitHub runner. If WebGL2 is missing there, install what the runner needs for software rendering in the workflow (allowed there, not on this computer). Tests must not be skipped silently when WebGL2 is missing.

## Acceptance criteria
- [ ] `bun run test:browser` opens the start page in headless Firefox and passes on this computer and in GitHub Actions.
- [ ] A test proves that the helper reports a WebGL2 context, and fails if there is none.
- [ ] A request of the page to another host makes a test fail and names the address. This also holds for a request made by a web worker, with a test. The live backend and the tile server are never called.
- [ ] The fake backend returns all 18,720 stations and 16,633 measurements over its pages.
- [ ] After a passed and after a failed run no Firefox, site or fake backend that the test started is still running, and a Firefox of the user is not touched.
- [ ] Two runs at the same time do not disturb each other.

## Out of scope
Tests of features. Measuring frames per second: a headless browser says nothing about it.

## Depends on
#1, #2

## Expected files
package.json, bun.lock, vitest.browser.config.ts, tests/browser/site.ts, tests/browser/fake-backend.ts, tests/browser/start-page.browser.ts, .github/workflows/ci.yml

## Practices
none

## Read first
none

### #7: Keep the network in memory and serve it compressed at /api/network | type: feature | level: middle | points: 3
Effort: size 1, clarity 0, decisions 1, risk 1, verification 1 = 4 → 3 points

## Goal
Our server reads the network every 2 minutes and gives it to any number of browsers in one compressed answer, without ever showing a half-read network. Requirements: R2.

## Context
`readNetwork` in `src/lib/server/network/read-network.ts` reads one complete network or fails; the types are in `src/lib/network/types.ts`. `src/hooks.server.ts` already sets the language. SvelteKit calls the exported `init` of this file once when the server starts. adapter-node compresses files, but not answers of endpoints, so this endpoint compresses its own.

## Approach
- `src/lib/server/network/store.ts`: starts a pass at once and then every 2 minutes, counted from start to start. Passes never overlap: if one takes longer, the next starts after it. After a failed pass it logs the reason and tries again at the next time. A complete pass replaces the network in one step. Clock and `readNetwork` are passed in for tests.
- After each complete pass the answer is written as JSON and compressed once (gzip), and the same bytes go to every browser. No work per request beyond choosing the form.
- `init` starts it, not the import of a module, so that build and tests do not call the backend. It stops when the server stops, and in development a reload of the module does not leave a second loop running.
- `VENTUS_METEO_URL` changes the address, default `https://ventus-meteo.duckdns.org`. An invalid value stops the start with a clear message.
- `GET /api/network`:
  - 200: the type `Network` as JSON, `Content-Encoding: gzip` if the browser accepts it (else uncompressed), `Vary: Accept-Encoding`, `Cache-Control: no-cache` and an `ETag` for the pass; 304 if `If-None-Match` fits.
  - 503 before the first complete pass, with `Retry-After: 5` and `{"error": {"code": "network_not_ready", "message": "The station data has not been read yet. Try again in a few seconds."}}`.
- Log one line per pass: duration, requests, stations, skipped stations, dropped fields, size.

## Acceptance criteria
- [ ] One request of the browser returns all stations with name, source, coordinates, elevation, status, time of the last measurement and all current measurements.
- [ ] The answer is compressed and at most 1 MB (1,000,000 bytes) for the network saved on 2026-12-29. A test measures it.
- [ ] The server reads the network again every 2 minutes and uses for this at most 40 requests per pass, however many browsers are open: 100 requests to `/api/network` cause none to the backend.
- [ ] On an error it tries again later and keeps the last complete network. A pass that fails half-way never replaces it.
- [ ] The answer says when the data was read (`read_at`). Before the first successful pass the server answers 503 with a clear message.
- [ ] `bun run build` and the unit tests do not contact the backend.
- [ ] Tests cover the criteria above with a passed-in clock, and one browser test reads `/api/network` from the built site with the fake backend. All tests pass.

## Out of scope
Sending only changes, telling browsers about new data, history. Phase 2 does that.

## Depends on
#3, #4, #6

## Expected files
src/lib/server/network/store.ts, src/lib/server/network/store.test.ts, src/lib/server/config.ts, src/routes/api/network/+server.ts, src/routes/api/network/server.test.ts, src/hooks.server.ts, tests/browser/network.browser.ts

## Practices
rest-api

## Read first
none

### #8: Build the common navigation and the start page | type: feature | level: middle | points: 3
Effort: size 1, clarity 1, decisions 1, risk 0, verification 1 = 4 → 3 points

## Goal
A visitor understands from the start page what the project is and gets to the globe. All pages share one header and one look. Requirements: R6, R7.

## Context
Design tokens are in `src/lib/theme/`, texts and `LanguageSwitch.svelte` in `src/lib/i18n/`. Load the skills `frontend-design` and `frontend-best-practices` before you design. The user wants restrained neon on black: thin glowing lines, no moving backgrounds. Made for PCs, readable on phones. The project shows about 19,000 weather stations in Canada, Europe and some other places; its data comes from the open service ventus-meteo, which collects them from the weather services.

Another ticket builds the globe at `/globe` at the same time. Until it is merged the link leads to "not found"; do not create that page.

## Approach
- Header in `src/routes/+layout.svelte`: name of the project as a link to the start page, sections "Globe" (`/globe`) and "Monitoring" (marked as coming later, not a link), and the language switch. The current section is marked, not only by colour. A link to skip to the content.
- The layout gives a page the whole rest of the window height, because the globe will fill it. It has no maximum width of its own.
- Start page: a short description (what it shows, where the data comes from), and one entry for each section with a sentence on what one can do there. Monitoring is marked as coming later.
- An error page in the same look for an unknown address and for a failure, in both languages.
- Texts in `src/lib/navigation/messages.ts` and `src/lib/start/messages.ts` with `defineMessages`. Page titles and description too.

## Acceptance criteria
- [ ] The start page has a short description and links to the sections. Monitoring is marked as coming later.
- [ ] All pages share one look and one navigation, with colours, fonts, spacing and glow only from the tokens.
- [ ] Text has a contrast of at least 4.5:1, focus by keyboard is visible, and no information is given by colour alone.
- [ ] Animation appears only as a reaction to an action, and is off when the system asks for reduced motion.
- [ ] All texts are in English and Russian, and the switch in the header changes them without reloading and is remembered. A browser test proves this and the language of the first visit.
- [ ] Header and start page are usable at 360 px width and at 1920 px, without scrolling sideways, in both languages.
- [ ] The page does not load code of the globe or anything from other hosts.

## Out of scope
The page `/globe`, live numbers, the full start page with sources and licences (phase 4).

## Depends on
#4, #5, #6

## Expected files
src/routes/+layout.svelte, src/routes/+page.svelte, src/routes/+error.svelte, src/routes/page.test.ts, src/lib/navigation/Header.svelte, src/lib/navigation/messages.ts, src/lib/start/messages.ts, tests/browser/start-page.browser.ts

## Practices
frontend

## Read first
none

### #9: Show a globe that can be turned and zoomed at /globe | type: feature | level: senior | points: 5
Effort: size 2, clarity 1, decisions 1, risk 1, verification 2 = 7 → 5 points

## Goal
The page `/globe` shows a black globe with thin glowing borders and names of continents, countries and cities, which turns smoothly and draws nothing while nobody touches it. Requirements: R3, R5, R6, R7.

## Context
Decision D1 in `.scrum/decisions.md`: MapLibre GL JS with globe projection and our own style, on vector tiles of OpenFreeMap (`https://tiles.openfreemap.org/planet`, a TileJSON in the OpenMapTiles schema). Tokens are in `src/lib/theme/`, the language in `src/lib/i18n/`, browser tests in `tests/browser/`. Load the skill `frontend-design` for the look.

Found on 2026-12-29 with `maplibre-gl` 6.23.1 and this toolchain:
- The library is about 260 kB compressed plus a worker of 144 kB, so it is loaded with `import()` and only in the browser.
- After the build the worker is not found at its default address and the globe stays empty. This works: `import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'`, then `setWorkerUrl(workerUrl)` before the first map.
- The style property `font-faces` lets the map draw labels from our own font files. Without a `glyphs` address no fonts are fetched from others, as R6 demands.
- The layers used here: `boundary` (`admin_level`, `disputed`, `maritime`), `place` (`class` such as `continent`, `country`, `city`, `town`, and `rank`, `name`, `name:ru`, `name:en`), `water`. Tile level 0 already contains country names with `name:ru`.
- The keyboard control of MapLibre works only while the map has the focus.

The computer of reference has integrated graphics (Intel UHD) and Firefox: every layer, blur and line costs. Fewer layers are better than a richer map.

## Approach
Constraints:
- `src/lib/globe/Globe.svelte` creates and removes the map and calls `onready(map)` as soon as layers can be added. This must not wait for the tiles (`style.load`, not `load`), because later the stations have to appear also when the tile server does not answer.
- `src/lib/globe/style.ts` is a pure function of colours, fonts, language and tile address that returns the style, tested without a browser. The tile address is a setting: `PUBLIC_TILES_URL`, default `https://tiles.openfreemap.org/planet`.
- Names: Russian → `name:ru`, else `name`, else `name:en`; English → `name:en`, else `name`. Changing the language changes the labels without creating the map again and without replacing the style (`setLayoutProperty`, not `setStyle`): sources and layers that others have added stay. The switch is put into the header by another ticket at the same time, so export the function that changes the labels and test it here by calling it; the click on the switch is tested by the stations ticket.
- Test hook: when `window.__ventusTest` is `true` (the helper in `tests/browser/site.ts` sets it before the page loads), `Globe.svelte` sets `window.__ventusMap = map` at the moment of `onready` and deletes it when the map is removed. Otherwise nothing is set. Browser tests, also those of later tickets, reach the map only this way: to count `render` events, read sources, call `queryRenderedFeatures` or add a layer. Declare both names in `src/app.d.ts`.
- MapLibre's own texts (its option `locale`, for example the accessible name of the map and of the buttons) come from `messages.ts` and follow the switch.
- No fog, sky, terrain, buildings, streets or pictures. No animation without an action: no turning by itself.
- Visible zoom buttons with labels in both languages, arrows turn, plus and minus zoom, the wheel zooms, dragging turns. Tilting is off.
- The credit is always unfolded and readable, not hidden behind a button.
- With `prefers-reduced-motion` the map jumps instead of gliding.
- The page `src/routes/globe/+page.svelte` fills the height that the layout leaves (the layout is changed by another ticket at the same time: do not edit it). `Globe.svelte`, not the page, loads MapLibre with `import()` and shows that it is loading.

Left to you: map style in detail, line widths and zoom levels, first view (Europe visible), pixel ratio and antialiasing on weak graphics, how tests get tiles (save a few real tiles of levels 0 to 2 as fixtures, with a note on their origin and licence: OpenStreetMap contributors, ODbL). Look up at most a handful of tiles; tests never call the tile server.

## Acceptance criteria
- [ ] Dragging turns it, the wheel and the buttons zoom. The keyboard works too: arrows turn, plus and minus zoom.
- [ ] Country borders and names are visible from afar, more cities appear with zooming, and labels do not overlap. Names of continents are shown when zoomed out.
- [ ] The style is black with thin glowing lines, with colours only from the tokens.
- [ ] The names of countries and cities follow the language, and changing it keeps the map, its sources and its layers. Where the map has no Russian name, the local or English one appears.
- [ ] Accessible names of the map and its buttons are in the current language too, and change with it.
- [ ] The credit to OpenFreeMap, OpenMapTiles and OpenStreetMap is visible on the globe.
- [ ] Labels use the fonts of the project. The page contacts no host except our server and the tile address.
- [ ] While nobody touches the globe and no data arrives, it draws no frames for 10 seconds (browser test that counts MapLibre's `render` events).
- [ ] The code of the globe is loaded only on the page with the globe: a browser test proves that the start page does not load it.
- [ ] Leaving the page removes the map; coming back ten times leaves one canvas and no error.
- [ ] Tests cover the criteria above, and all tests pass. The pull request has screenshots from afar and zoomed in, and makes no statement about frames per second.

## Out of scope
Stations, card, legend, the outline for a missing tile server and the message for a missing WebGL2 (own ticket), the `?debug` display.

## Depends on
#4, #5, #6

## Expected files
package.json, bun.lock, src/app.d.ts, src/routes/globe/+page.svelte, src/lib/globe/Globe.svelte, src/lib/globe/style.ts, src/lib/globe/style.test.ts, src/lib/globe/messages.ts, tests/browser/globe.browser.ts, tests/fixtures/tiles/*

## Practices
frontend

## Read first
none

### #10: Keep the globe usable without the tile server and explain a missing WebGL2 | type: feature | level: middle | points: 3
Effort: size 1, clarity 1, decisions 1, risk 1, verification 1 = 5 → 3 points

## Goal
If OpenFreeMap does not answer, a person still sees where the stations are, on a globe with country outlines, and is told what is missing. If the browser cannot draw the globe, the page says so. Requirements: R3.

## Context
`src/lib/globe/Globe.svelte` creates the MapLibre map, `src/lib/globe/style.ts` returns its style, texts are in `src/lib/globe/messages.ts`. OpenFreeMap gives no guarantee and may stop at any time. MapLibre reports failed requests with its event `error`; a server that accepts the connection and never answers causes no event. MapLibre does not try again after a failed TileJSON: it marks the source as loaded and goes on without tiles, so trying again is up to us. In browser tests the map is `window.__ventusMap`, set by `Globe.svelte` at `onready`. MapLibre 6 needs WebGL2 and throws when it cannot get a context.

## Approach
- Country outlines from Natural Earth 1:110m (public domain) as a file of our own, reduced to what is drawn: only lines, coordinates with two decimals, at most 100 kB compressed. Note its origin beside it. It is loaded as a file of our server, only when needed or always, whichever keeps the globe simpler and draws no second border over the detailed one.
- The map counts as missing when the TileJSON or the first tiles fail, or have not come after 10 seconds. Then the outlines and a message appear. The message does not cover the globe, is announced to screen readers (`role="status"`) and disappears when tiles arrive after all. A single failed tile later does not trigger it.
- While the map is missing, ask for the TileJSON again every 60 seconds, only in a visible tab, and give the source its address anew (`setUrl`) when it answers. Stop this when tiles are there or the page is left. The waiting time can be shortened in tests.
- Check WebGL2 before the globe's code is loaded, and also catch the error of MapLibre. The page then shows a text that says what is missing and what one can do (update the browser, switch on hardware acceleration).

## Acceptance criteria
- [ ] If the tile server does not answer, stations and country outlines are still visible, and a message says that the detailed map is missing. Browser tests cover a refused request, an error 500 and a request without an answer. (Stations come with another ticket: here a layer that the test adds through `window.__ventusMap` proves it.)
- [ ] If tiles arrive later, the message and the outlines go away: tested for a late answer and for a server that fails first and works at a later attempt.
- [ ] If the browser has no WebGL2, the page says so instead of staying empty (browser test with WebGL switched off by a Firefox preference).
- [ ] Both messages are in English and Russian and follow the switch.
- [ ] Without the tile server the globe still draws no frames while idle, also when an attempt to load the map fails again.

## Out of scope
Country names in the outlines. A second tile server. Reaction to missing station data.

## Depends on
#8, #9

## Expected files
src/lib/globe/Globe.svelte, src/lib/globe/style.ts, src/lib/globe/style.test.ts, src/lib/globe/messages.ts, src/lib/globe/webgl.ts, static/globe/outlines.geojson, static/globe/README.md, tests/browser/globe-fallback.browser.ts

## Practices
frontend

## Read first
none

### #11: Show all stations on the globe, coloured by temperature | type: feature | level: senior | points: 5
Effort: size 1, clarity 1, decisions 1, risk 1, verification 2 = 6 → 5 points

## Goal
All stations of our server appear as glowing points on the globe, coloured by temperature, with a legend, and without making the globe slow. Requirements: R4, R5.

## Context
`GET /api/network` returns the type `Network` (`src/lib/network/types.ts`), about 18,700 stations; before the first pass it answers 503 with `Retry-After`. `src/lib/globe/Globe.svelte` calls `onready(map)` when layers can be added, before the tiles are there. In browser tests the map is `window.__ventusMap`, set at that moment. In the saved network 13,893 stations have a temperature, from -59.7 to 34.4 °C, half of them above 5.2 °C; 2,772 stations share their exact coordinates with another one.

The requirement for speed is measured by the user at the sprint review, on integrated graphics (Intel UHD) in full-screen Firefox: 10 seconds of turning with all stations visible, at least 50 frames per second on average, no frame over 100 ms. Do not claim a number from a headless browser. Say in the pull request what you did to keep the drawing cheap.

## Approach
- `src/lib/network/load.svelte.ts`: loads the network with the states loading, ready, error. On 503 it tries again after `Retry-After`; on another error it shows a message and a button to try again. Loading is cancelled when the page is left. The large answer is kept with `$state.raw`.
- `src/lib/stations/layer.ts`: adds the points under the labels of the map and puts the data in once. What the point needs for drawing goes into the source; the station itself is found by its id in a `Map`, so that a later ticket can show the card. No clustering: every station is a point.
- `src/lib/stations/temperature.ts`: the colour scale in one place, used by layer and legend. It has to be readable on black, in the right order also for colour-blind people, and tell -5 from +5. Without a temperature: grey, drawn below the coloured points. These are colours of data and belong here, not to the accents.
- Points are drawn from the centre of the globe outwards only on the near side: MapLibre hides those behind the globe. Check that, also for `queryRenderedFeatures`.
- Legend `src/lib/stations/Legend.svelte`: scale with numbers and unit °C, an entry for "no temperature", the number of stations, and when the data was read (time zone visible).

Left to you: form of the glow (a blurred circle, a second layer or an image), size by zoom level, how the data gets to MapLibre fastest.

## Acceptance criteria
- [ ] The number of stations on the globe equals the number in the answer of our server. A browser test compares the ids in the map source with the saved network.
- [ ] Points are coloured by temperature, with a legend. Stations without a temperature are grey. A temperature of 0 °C is coloured, not grey.
- [ ] Stations on the far side of the globe are not visible and do not react (`queryRenderedFeatures` at their place finds nothing).
- [ ] Stations appear also when the tile server does not answer.
- [ ] Loading, "not ready yet" and errors are shown in both languages, and trying again works.
- [ ] With all stations shown, the globe still draws no frames for 10 seconds while nobody touches it and no data arrives.
- [ ] After a click on the language switch in the header all stations are still on the globe with their colours, names on the map and accessible names are in the other language, and the network is not loaded again (browser test).
- [ ] All texts of the legend, its numbers and the time follow the language, and the time zone is visible.
- [ ] At 1920 × 1080 and 360 × 640 the globe fills the window below the header, and the page does not scroll (browser test).
- [ ] Tests cover the criteria above, and all tests pass. The pull request has a screenshot with all stations of the saved network.

## Out of scope
Card and reaction to the pointer, filters, other measurements as colour, loading new data without reloading the page (phase 2), the `?debug` display.

## Depends on
#7, #8, #9

## Expected files
src/routes/globe/+page.svelte, src/lib/network/load.svelte.ts, src/lib/network/load.test.ts, src/lib/stations/layer.ts, src/lib/stations/layer.test.ts, src/lib/stations/temperature.ts, src/lib/stations/temperature.test.ts, src/lib/stations/Legend.svelte, src/lib/stations/messages.ts, tests/browser/stations.browser.ts

## Practices
frontend

## Read first
none

### #12: Build the station card with status, measurements and credit | type: feature | level: middle | points: 2
Effort: size 1, clarity 1, decisions 1, risk 0, verification 0 = 3 → 2 points

## Goal
A component shows one or several stations: how each one works, what it measured, how old that is, and whose data it is. Another ticket opens it at the pointer. Requirements: R4, R7.

## Context
Types `Station` and `Attribution` are in `src/lib/network/types.ts`; a missing value is absent. Texts and formatters are in `src/lib/i18n/`, tokens in `src/lib/theme/`. The meaning of the statuses is in `/home/mitakaasaa/Projects/ventus-meteo/docs/guide/check-a-station.md`, the rules for the credit in `credit-the-sources.md` beside it (read only). Load the skill `frontend-design` for the look.

## Approach
- `src/lib/stations/StationCard.svelte` with the props `stations: Station[]` and `sources: Record<string, Attribution>`. It does not know the map.
- Per station: name as the source gives it, its id (small, can be selected and copied: with it one finds the station in the backend), source (`provider` of the attribution, else the id of the source), status in words with a sign besides the colour, the measurements that exist, the age of the measurement (`observed_at`) with the exact time and zone, and the credit: `notice` with a link to `license_url` if there is one, and `changes`.
- Statuses in words, English and Russian: `ok` working; `partial` one of the measurements has stopped coming; `suspect` values of a sensor cannot be trusted; `silent` has stopped sending data; `source_down` the whole source has stopped; `unknown` not known yet.
- Measurements in the order of `METRICS`, with units: °C, °C, %, m/s, degrees (also as a compass direction), hPa, hPa, m, mm for the last hour. One decimal for temperature, dew point, wind, pressure and precipitation, else none. A value other than 0 never appears as 0: if rounding would do that, show as many decimals as its first digit needs (the saved network has precipitation of 0.01 and 0.014 mm). Never show "-0". Values are not converted.
- Several stations: one below the other, each with its own source and credit; the same credit is not repeated. The card stays compact: up to five stations share a place in the saved network.
- Credit links open in a new tab with `rel="noopener noreferrer"`. Texts from the data are never inserted as HTML.
- The age is calculated when the card opens. No timer.

## Acceptance criteria
- [ ] The card shows name, id, source, status in words, all measurements that exist with units, and the age of the measurement. A missing measurement is left out, never shown as 0. A measured 0 is shown, and 0.014 mm does not appear as 0.
- [ ] A station without any measurement shows its status and "no data yet".
- [ ] If several stations are given, the card lists all of them.
- [ ] The credit required by the source (`notice`) is on the card or can be reached from it with one action.
- [ ] All texts, numbers and times follow the language, station names stay as they are.
- [ ] Status is not told by colour alone. (Layout in a real browser is tested by the ticket that opens the card. Write it so that long names break and it fits into 360 px.)
- [ ] Component tests cover the criteria above, including every status and a station with all nine measurements.

## Out of scope
Opening, closing and placing the card; the map; elevation, faults and history.

## Depends on
#3, #4, #5

## Expected files
src/lib/stations/StationCard.svelte, src/lib/stations/StationCard.test.ts, src/lib/stations/card-messages.ts, src/lib/stations/measurements.ts, src/lib/stations/measurements.test.ts

## Practices
frontend

## Read first
none

### #13: Open the card when pointing at or tapping a station | type: feature | level: senior | points: 5
Effort: size 1, clarity 1, decisions 1, risk 1, verification 2 = 6 → 5 points

## Goal
Pointing at a point on the globe shows at once which station it is and what it measures, on a PC and on a touch screen. Requirements: R4, R5.

## Context
`src/lib/stations/layer.ts` draws the stations and finds a station by its id; `src/lib/stations/StationCard.svelte` shows one or several stations; `src/routes/globe/+page.svelte` puts globe, layer and legend together. In the saved network up to five stations have exactly the same coordinates. Points are small, and dense in Germany and Italy. In browser tests the map is `window.__ventusMap`, set by `Globe.svelte` when `window.__ventusTest` is true.

## Approach
- With a mouse the card opens for the station nearest to the pointer within a few pixels, together with all stations at the same coordinates (from the data, not only those that MapLibre returns). It follows the station, not the pointer.
- The card contains links (credit), so it has to be reachable: it stays open while the pointer moves from the point into the card. It closes when the pointer leaves both, on Escape, and when the globe is turned or zoomed so that the station moves.
- Touch: a tap on a point opens the card, with a larger area to hit; a tap elsewhere closes it. Turning with a finger does not open it.
- Placing: beside the point, on the side with room, always completely inside the window. If the content is higher than the window, it scrolls inside.
- The chosen point is marked, not by colour alone.
- The search under the pointer runs at most once per frame and not while the globe is moving. Pointing must not make the map draw more than the mark needs.

Left to you: how the nearest station is found, how the mark is drawn, how the card is placed (no library for it).

## Acceptance criteria
- [ ] The card appears within 100 ms after the pointer reaches a station: it needs no request and no artificial delay. A browser test measures the time from the event to the card in the page.
- [ ] If several stations share a point, the card lists all of them.
- [ ] Stations on the far side of the globe do not react.
- [ ] The card is completely visible also at the edge of the window: tests at all four edges, at 1920 × 1080 and 360 × 640.
- [ ] A name of 41 letters without spaces, and five stations at one place, do not break the card at 360 × 640: no text is cut off or runs out of it.
- [ ] On a touch screen a tap opens it, a tap elsewhere closes it.
- [ ] The link in the credit can be reached with the mouse from the point without the card closing.
- [ ] Escape closes the card.
- [ ] With the card open and the pointer still, the globe draws no frames for 10 seconds.
- [ ] Tests cover the criteria above, and all tests pass. The pull request has a screenshot with the card.

## Out of scope
The panel with history on click, search, choosing stations with the keyboard. Phase 2 does that.

## Depends on
#11, #12

## Expected files
src/routes/globe/+page.svelte, src/lib/stations/layer.ts, src/lib/stations/pointing.ts, src/lib/stations/pointing.test.ts, src/lib/stations/place-card.ts, src/lib/stations/place-card.test.ts, src/lib/stations/CardPopover.svelte, tests/browser/station-card.browser.ts

## Practices
frontend

## Read first
none

### #14: Show drawing speed with ?debug and prove that the idle globe rests | type: feature | level: middle | points: 3
Effort: size 1, clarity 0, decisions 1, risk 0, verification 2 = 4 → 3 points

## Goal
The user can measure on their own computer how smoothly the globe turns, and tests prove that it does not draw when there is nothing to draw. Requirements: R5.

## Context
`src/lib/globe/Globe.svelte` owns the MapLibre map. MapLibre sends the event `render` for each frame that it draws. In browser tests the map is `window.__ventusMap`.

IMPORTANT: the frame rate cannot be tested automatically. A headless browser draws with software and its numbers say nothing. The user measures it at the sprint review on the reference computer (Intel i5-10210U, Intel UHD graphics, 8 GB, Firefox, full screen): 10 seconds of turning with all stations visible, at least 50 frames per second on average and no frame over 100 ms. Nobody may report such a number from a test, neither in the pull request nor in a review. This criterion stays open until the sprint review.

## Approach
- `src/lib/globe/DebugDisplay.svelte`, loaded only if the address contains `?debug`.
- It counts the `render` events of the map: number of frames drawn since the start, and for the last movement (from `movestart` to `moveend`, also while it goes on) duration, average frames per second and the longest time between two frames. A pause between two movements does not count as a long frame. A button sets all numbers to zero, so that 10 seconds of turning can be measured over several drags: the totals over all movements since the last reset are shown too.
- The calculation is a pure module fed with times, `src/lib/globe/frame-stats.ts`.
- The display must not disturb the measurement: it causes no frames of the map, has no loop of its own (`requestAnimationFrame`, `setInterval`) while nothing is drawn, and changes its text at most four times a second.
- Labels in English and Russian, digits of equal width, does not cover zoom buttons, legend and credit.

## Acceptance criteria
- [ ] With `?debug` in the address the page shows frames per second, the longest frame and the number of frames drawn. Without it, neither the display nor its code is loaded.
- [ ] While nobody touches the globe and no data arrives, it draws no frames for 10 seconds, with all stations of the saved network, with and without `?debug` (browser test).
- [ ] In a hidden tab nothing is drawn: a browser test with a second tab in front proves it, or, if headless Firefox does not hide tabs, the pull request says so and describes how the user checks it by hand with the number of frames.
- [ ] The code of the globe is loaded only on the page with the globe (the existing test still passes).
- [ ] The labels of the display are in English and Russian and follow the switch.
- [ ] Unit tests with given times cover average, longest frame, several movements, a pause between them and the reset.
- [ ] The pull request says that the frame rate on the reference computer is not measured yet, and gives the steps for the user to measure it.

## Out of scope
Making the globe faster. If the user's measurement fails, that becomes its own ticket.

## Depends on
#10, #11

## Expected files
src/lib/globe/DebugDisplay.svelte, src/lib/globe/frame-stats.ts, src/lib/globe/frame-stats.test.ts, src/lib/globe/debug-messages.ts, src/lib/globe/Globe.svelte, tests/browser/idle.browser.ts

## Practices
frontend

## Read first
none

### #15: Describe how to start, use and develop the site | type: docs | level: docs | points: 2
Effort: size 1, clarity 1, decisions 0, risk 0, verification 0 = 2 → 2 points

## Goal
Somebody who clones the repository can start the site, use the globe, change the settings and run the checks without asking. Requirements: R1.

## Context
`README.md` exists from the first ticket. The rest came afterwards: our server (`src/lib/server/`, `src/routes/api/network/`), the globe (`src/lib/globe/`), the stations (`src/lib/stations/`), languages (`src/lib/i18n/`), tokens (`src/lib/theme/`), browser tests (`tests/browser/`). Reasons for the big decisions are in `.scrum/decisions.md`. Documentation is in English.

## Approach
- `README.md`: bring it up to date, short: what one sees, start with `bun install` and `bun run start`, link to the documents, licences, credit to the weather services, OpenFreeMap, OpenMapTiles, OpenStreetMap, Natural Earth and the fonts.
- `docs/use-the-globe.md` for users: turning, zooming, keyboard, colours, the card and what each status means, language, what the messages mean.
- `docs/develop.md` for developers: the parts and how data flows from ventus-meteo to a point on the globe, settings (environment variables with defaults), the answer of `/api/network`, checks, browser tests and their fake backend, how to add a text in both languages, how to measure the speed with `?debug`.
- Take every command and name from the code and run the commands. Do not state a frame rate.

## Acceptance criteria
- [ ] After `git clone`, the commands in the README install and start the site, at most three and all with Bun. They were run in a fresh clone.
- [ ] The README names LICENSE-MIT and LICENSE-APACHE, what the project does and that the weather data belongs to the weather services.
- [ ] Every environment variable that the code reads is described with its default.
- [ ] The guide describes all six statuses and how to read the card.
- [ ] The steps for measuring the speed fit the display, and no result is claimed.
- [ ] All links work.

## Out of scope
Screenshots and guides for the later phases. Changes of code.

## Depends on
#8, #13, #14

## Expected files
README.md, docs/use-the-globe.md, docs/develop.md

## Practices
none

## Read first
none

## Waves
1. #1, #2
2. #3, #4, #5, #6
3. #7, #8, #9
4. #10, #11, #12
5. #13, #14
6. #15

At most 3 coders work at the same time. In wave 2 the fourth ticket starts when the first of the others is finished: #4 and #6 first, because wave 3 waits for them, then #3 and #5.

## Where each requirement is covered

| Requirement | Tickets |
|---|---|
| R1 | #1, #15 |
| R2 | #2, #3, #7 |
| R3 | #9, #10 |
| R4 | #11, #12, #13 |
| R5 | #9, #11, #13, #14; the frame rate by the user at the sprint review |
| R6 | #5, #8, #9 |
| R7 | #4, #8, #9, #10, #11, #12 |
