# Sprint 02: The globe feels right

Goal: the globe turns like a heavy flywheel and stays readable, and reading stations does not flicker.
Phase 1.1 of `.scrum/plan.md`, requirements R8 to R13.

Looked up on 2026-12-30 in the code, the saved data and the source of MapLibre 6.23.1:
- Names are seen through the globe because MapLibre decides only at a placement, at most once per `fadeDuration`, that a name is behind the globe, and then fades it out. Its symbol shader does not know the globe.
- The false coast along 180° is the edge of the `water` polygons in the tiles, which end there; `fill-outline-color` draws it. `static/globe/outlines.json` has no such line.
- The saved tiles name 171 countries and territories, all with `iso_a2`, `name:en` and `name:ru`. Small island states such as the Maldives and Fiji are missing in them.
- In the saved network 3 stations have no values but a `last_observed_at`; 2,084 have neither.

## Tickets

### #34: Start the site offline with one command | type: chore | level: middle | points: 3
Effort: size 1, clarity 1, decisions 1, risk 0, verification 1 = 4 → 3 points

## Goal
`bun run offline` starts the site with the fake backend and saved map tiles, without any request to the live services. Everybody who changes what is seen on the globe looks at it this way. Requirements: R13.

## Context
- By default the site reads the live backend and the live tile server. In the last sprint a preview script did so by mistake: a ready command prevents that.
- `tests/browser/fake-backend.ts` has `startFakeBackend(await savedNetwork())`. `tests/browser/tiles.ts` reads the saved tiles (`savedTiles()`, answers for intercepted requests) and has `startTileServer()`, a real server that gives the same content for every tile, for tests of failures.
- The site takes its addresses from `VENTUS_METEO_URL` and `PUBLIC_TILES_URL` (address of a TileJSON).
- Saved tiles are in `tests/fixtures/tiles/` with a README: levels 0 and 1 complete, and 2-2-1. With `sparse: true` in the TileJSON MapLibre enlarges a tile of a lower level where one answers 404.

## Approach
- `scripts/offline.ts`, script `offline` in `package.json`: starts the fake backend and a tile server on free ports of 127.0.0.1, then `vite dev` as a child process with both variables set, whatever the environment says. It prints the address of the site and passes further arguments on to Vite, such as `--port`. Ctrl+C and SIGTERM stop everything. Several copies can run at once in different worktrees.
- The tile server answers with the saved tile of the requested address, 404 for others, a TileJSON whose addresses point to itself, and CORS headers. Share the reading of the files with `savedTiles()` instead of copying it.
- Fetch these 18 tiles and the one for Antarctica below from OpenFreeMap once, one request each, at the address that is in `planet.json.gz`, and save them with `gzip -9 -n` in the new folder `tests/fixtures/tiles/near/`:
  - Switzerland, to look at names step by step: 3-4-2, 4-8-5, 5-16-11, 6-33-22, 7-66-45, 8-133-90, 9-267-180, 10-535-361;
  - the Vatican: 9-273-190, 10-547-380; the Maldives: 6-45-31;
  - where land meets 180°: 5-0-17 (Fiji), 7-0-26, 7-0-27, 7-0-29, 7-0-33, 7-0-69, 7-0-70 (Wrangel Island, Chukotka, Fiji). For Antarctica look into the saved tile 1-0-1 for the latitude of the coast at 180°, and fetch the one tile of level 7 in column 0 with that latitude too.
  If that version of the tiles no longer answers, take the address from a new `https://tiles.openfreemap.org/planet` and note the version in the README. These are the only live requests in this ticket.
- `savedTiles()` keeps answering with the old seven files, so that no existing test changes. With an option, such as `savedTiles({ near: true })`, it also has the new ones, for later tests.
- Describe the command in `docs/develop.md`, in place of the `bun -e` line for the fake backend, and update the README of the tiles.

## Acceptance criteria
- [ ] One command, `bun run offline`, starts the site with the fake backend and saved map tiles, without any request to the live services. It is described in `docs/develop.md`.
- [ ] A test starts the command with `VENTUS_METEO_URL` and `PUBLIC_TILES_URL` set to other addresses, and shows that the page and the server use only 127.0.0.1.
- [ ] The globe shows borders, names and all 18,720 stations. Zoomed into Switzerland (8.23, 46.8) at levels 3 to 10 the borders are as fine as the level and not enlarged from level 2.
- [ ] Two copies run at the same time. After Ctrl+C or SIGTERM no process and no port is left.
- [ ] The existing browser tests pass without being changed.
- [ ] The new fixtures take at most 8 MB. The README names each new file, its address and the date.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
Changing the defaults of `dev`, `serve` and `start`. Changes of what the globe shows.

## Depends on
none

## Expected files
scripts/offline.ts, scripts/offline.test.ts, package.json, tests/browser/tiles.ts, tests/browser/offline.browser.ts, tests/fixtures/tiles/*, docs/develop.md

## Practices
none

## Read first
none

### #35: Give the globe the inertia of a heavy flywheel, in two variants | type: feature | level: senior | points: 5
Effort: size 2, clarity 1, decisions 1, risk 1, verification 2 = 7 → 5 points

## Goal
After a push the globe keeps turning like a heavy flywheel and comes to rest softly. Two variants of the grabbed globe can be compared through the address, so that the user can choose one. Requirements: R12.

User tries it: both variants, `/globe?debug&grab=direct` and `/globe?debug&grab=heavy`, with weak and strong pushes, zoomed out and zoomed in. Which one stays? Is the glide long enough, too long? What are the frames per second and the longest frame in the row "All movements"?

## Context
- `src/lib/globe/Globe.svelte` creates the map. Dragging and gliding are MapLibre's: about 1,400 px/s at most, over in less than two seconds. Read `node_modules/maplibre-gl/src/ui/handler_inertia.ts`, `handler_manager.ts` and `camera/vertical_perspective_camera_motions.ts` (how a globe is panned, also near the poles).
- North always stays at the top; `TILT` in `view.ts` must stay as it is. The canvas captures the pointer from pressing to releasing.
- Others listen to the map: `DebugDisplay.svelte` counts a movement from `movestart` to `moveend`, and `src/lib/stations/CardPopover.svelte` uses `move`, `moveend` and `isMoving()`. MapLibre's `jumpTo` fires `movestart` and `moveend` each time.
- Reduced motion: `prefersReducedMotion` from `svelte/motion`, as in `Globe.svelte`.
- How weight feels cannot be judged by you or in a headless browser. Build the movement so that its few numbers (friction, delay, highest speed) are named constants in one place: they will be changed after the user has tried it.

## Approach
The movement gets a module of its own, `src/lib/globe/flywheel.ts`, with the physics as plain functions of time that are tested without a map. Open to you: MapLibre's settings and handlers, or a loop of your own. The module is given the map, adds and removes all its listeners itself, and is only started and stopped in `Globe.svelte`: a later ticket adds the arrow keys in this module alone.
- `?grab=direct` (also without the parameter): the grabbed globe follows the mouse directly and has weight only after letting go.
- `?grab=heavy`: the grabbed globe follows with a delay, as if it had to be set in motion, and catches up while the mouse is held still.
- The module must be able to say at any time whether the globe is held, and how many milliseconds it will still turn if nobody touches it (0 at rest). A later ticket hides the names by this. Document it in the code.

"At rest" means that the map draws no more frames.

## Acceptance criteria
For both variants, for mouse and finger, unless a line says otherwise. Checked with positions of the middle of the map recorded in every frame of the movement, and with a series of pictures taken during it:
- [ ] After a push the globe keeps turning in the direction of the push. Its speed only falls, without steps: no frame turns faster than the one before (allow for uneven frame times), and the first frame after letting go continues the speed before it.
- [ ] After a strong push (let go at 1,500 px/s or more) it turns for at least 3 seconds. It always rests after at most 8 seconds, also after the hardest push. A weak push glides shorter.
- [ ] Letting go after holding still for 100 ms or more leaves it at rest. This counts for the heavy variant too, also if it has not caught up with the mouse yet; braking softly within 100 ms after letting go counts as rest.
- [ ] Grabbing a gliding globe brakes it, without a jump of the map: the place under the mouse is the one that was there when it was grabbed. A press without a movement stops the glide.
- [ ] Zooming by wheel, buttons and pinch during a glide makes no jump. The glide may go on or end softly.
- [ ] A push over a pole or along 180° ends softly, without the map flipping or turning round. North stays at the top.
- [ ] Letting go outside the window, over the legend, or leaving the window with the button held never leaves the globe caught or turning for ever.
- [ ] From grabbing to rest there is one `movestart` and one `moveend`, so that `?debug` counts it as one movement.
- [ ] At rest no frame is drawn for 10 seconds. With reduced motion the globe follows the mouse directly and does not glide, in both variants.
- [ ] Leaving the page during a glide leaves no running loop or listener.
- [ ] The pull request says which numbers can be tuned and what each does. It makes no statement about frames per second or feel.
- [ ] Tests cover the criteria above, and all tests pass

R5 (at least 50 frames per second on average, no frame over 100 ms while it glides) is measured by the user.

## Out of scope
Arrow keys, choosing a variant, hiding names, the station card. A text about the variants on the page or in the guides.

## Depends on
none

## Expected files
src/lib/globe/flywheel.ts, src/lib/globe/flywheel.test.ts, src/lib/globe/Globe.svelte, src/lib/globe/Globe.test.ts, tests/browser/flywheel.browser.ts, tests/browser/globe.browser.ts

## Practices
frontend

## Read first
none

### #36: Allow 50 requests in a pass and say when a silent station last sent data | type: feature | level: junior | points: 2
Effort: size 1, clarity 0, decisions 0, risk 1, verification 0 = 2 → 2 points

## Goal
The growing network still fits into one pass, and a station without values that has sent data before says when it last did. Requirements: R13.

## Context
- `src/lib/server/network/read-network.ts`: `MAX_REQUESTS = 40`; a pass needs 37 today. The backend allows 60 a minute.
- `src/lib/stations/StationCard.svelte` shows `t.noData` for a station without measurements. The field `last_observed_at` (UTC, may be absent) is already in the type `Station`. Texts are in `card-messages.ts`, `formatAge` and `formatDateTime` in `src/lib/i18n`.

## Approach
1. `read-network.ts`: set `MAX_REQUESTS` to 50.
2. `read-network.test.ts`: the tests with 40 and 41 requests become 50 and 51, also in their names and messages. `store.test.ts` line 102 (`toBeLessThanOrEqual(40)`) becomes 50.
3. `card-messages.ts`: add `lastData: (age: string) => ...` to `cardTexts`. English: `No values now. Last data ${age}`. Russian: `Сейчас значений нет. Последние данные ${age}`.
4. `StationCard.svelte`: in the `{:else}` branch without measurements, if `station.last_observed_at` exists, show `t.lastData(formatAge(...))` and below it a `<time>` with the date, exactly as for `observed_at`. Otherwise keep `t.noData`.
5. `StationCard.test.ts`: tests for both cases in both languages.

## Acceptance criteria
- [ ] A pass may use up to 50 requests: one of exactly 50 succeeds, one that needs 51 fails and keeps the last complete network.
- [ ] A station without values that has sent data before says when it last did: age, and date and time with the time zone.
- [ ] "No data yet" stays for a station that has never sent any. A station with values looks as before.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
`docs/` (the documentation ticket at the end of the sprint does it). The look and place of the card.

## Depends on
none

## Expected files
src/lib/server/network/read-network.ts, src/lib/server/network/read-network.test.ts, src/lib/server/network/store.test.ts, src/lib/stations/StationCard.svelte, src/lib/stations/StationCard.test.ts, src/lib/stations/card-messages.ts

## Practices
none

## Read first
none

### #37: Remove the false coast line along 180 degrees | type: bug | level: middle | points: 2
Effort: size 1, clarity 1, decisions 0, risk 0, verification 1 = 3 → 2 points

## Goal
No coast is drawn in the Pacific where there is none. Requirements: R13.

## Context
- In `src/lib/globe/style.ts` the layer `sea` fills the `water` polygons of the tiles and draws the coasts with `fill-outline-color`. The polygons end at 180° (the first and last column of tiles), so their edge gets a coast from the Arctic to the Antarctic.
- The layer `pole` in the same file hides the same fault at 85° north by covering it with the colour of the sea.
- Without tiles the coasts come from `static/globe/outlines.json`, which has no line along 180° beyond two real ends of coasts. `showOutlines` then gives the whole globe the colour of the sea.
- Look at it with `bun run offline` (docs/develop.md), which has the tiles of levels 0 and 1, and in `tests/fixtures/tiles/near/` 5-0-17 and the tiles 7-0-* at the places where land meets 180°. Never use the live tile server.

## Approach
Cover the false line like `pole` does: a thin line along 180°, in the colour of the sea, above `sea` and below the borders, only between the latitudes where there is sea at 180°. Where land crosses it (Chukotka, Wrangel Island, Fiji, Antarctica) nothing is covered. Take the latitudes from the saved tiles of level 7 and write into the code where they come from. If you find a simpler way that costs no more drawing, use it and explain it in the pull request.

## Acceptance criteria
- [ ] No coast line that does not exist is drawn along 180 degrees, with and without tiles. Checked by the colours in pictures at levels 0, 1, 2, 3.5, 5 and 8, with 180° in the middle and near the edge of the globe, at 60° N, 30° N, the equator, 17° S, 40° S and 70° S.
- [ ] Real coasts that cross or touch 180° remain: Chukotka, Wrangel Island, Fiji, Antarctica. A gap of up to 3 pixels where they meet 180° is accepted, checked with the tiles of level 7 at levels up to 8.
- [ ] No sea-coloured line is seen on land.
- [ ] Stations, names and borders near 180° are not covered.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
Other faults of the map data. The edge of the globe.

## Depends on
#34

## Expected files
src/lib/globe/style.ts, src/lib/globe/style.test.ts, tests/browser/date-line.browser.ts

## Practices
none

## Read first
none

### #38: Draw a thin line around the whole globe | type: feature | level: middle | points: 3
Effort: size 1, clarity 1, decisions 0, risk 1, verification 1 = 4 → 3 points

## Goal
The edge of the globe is visible everywhere, also where black land meets the black background. Requirements: R8.

## Context
- `src/lib/globe/view.ts` has the geometry of the camera (`firstZoom`, field of view, how the level depends on the latitude). The tilt of 0.01° can be ignored, so the edge on the screen is a circle around the middle of the map.
- With `R = 512 * 2^zoom / (2π * cos(latitude))` and `d = height / 2 / tan(fieldOfView / 2)` its radius in pixels is `d * R / sqrt((R + d)² − R²)`. `horizon()` in `src/lib/stations/pointing.ts` uses the same geometry.
- `Globe.svelte` creates the map and has the layers of controls above it. The colour of the coasts is the token `color-line-strong`.
- Look at it with `bun run offline` (docs/develop.md), never with the live services.

## Approach
Export a function for the radius from `view.ts`; another ticket uses it to tell whether the whole globe is in the window. Draw the circle as an element of its own above the map (`GlobeEdge.svelte`), brought up to date in the same frame in which the map is drawn, and only when it changes: turning alone does not change it. It must not react to the pointer and must not ask the map for frames.

## Acceptance criteria
- [ ] A thin unbroken line in the colour of the coasts, 1 to 2 pixels wide, runs around the whole globe, also where black land meets the black background.
- [ ] It is there at every zoom level at which the edge is in the window, with any place in the middle, including both poles, during a turn, and without map tiles. Checked in pictures from the lowest level in steps of half a level, for the middles 5/48, 20/0, 100/65, −60/−15, 0/85 and 0/−85, in windows of 1920 × 1080, 1280 × 800 and 360 × 640: the line lies at most 1 pixel beside the drawn edge and leaves no gap to it.
- [ ] While zooming by wheel and by buttons, and while turning, the line never lags behind the globe: in each of a series of pictures taken during the movement it fits the edge.
- [ ] When the window changes its size, the line fits again with the next drawn frame.
- [ ] It adds no frames while the globe rests: no frame of the map and no change of the page for 10 seconds.
- [ ] Dragging, wheel and pointing work through the line.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
A glow or an atmosphere. Names that reach beyond the edge.

## Depends on
#34, #35

## Expected files
src/lib/globe/GlobeEdge.svelte, src/lib/globe/GlobeEdge.test.ts, src/lib/globe/view.ts, src/lib/globe/view.test.ts, src/lib/globe/Globe.svelte, tests/browser/globe-edge.browser.ts

## Practices
frontend

## Read first
none

### #39: Show the station in a fixed panel at the top left | type: feature | level: senior | points: 5
Effort: size 2, clarity 1, decisions 1, risk 1, verification 1 = 6 → 5 points

## Goal
The station pointed at is shown in one fixed panel together with the scale, and does not flicker when the mouse sweeps over the globe. Requirements: R9.

## Context
- Today `src/lib/stations/CardPopover.svelte` opens a card beside the mouse at once and closes it on every movement; `place-card.ts` finds its place; `pointing.ts` finds the station (`StationFinder`). `Legend.svelte` is a box of its own in `src/routes/globe/+page.svelte`, which also shows the messages while the stations load or fail.
- `StationCard.svelte` shows the content for all stations at one point. The content stays as it is.
- `StationFinder.nearest` returns the same array for the same place. `horizon()` there says what is behind the globe.
- The tests `tests/browser/station-card.browser.ts`, `stations.browser.ts`, `CardPopover.test.ts` and `PARTS` in `tests/browser/globe.ts` describe the old behaviour.
- Look at it with `bun run offline` (docs/develop.md), never with the live services.

## Approach
Replace `CardPopover` by a panel and a mark (the ring around the point), and delete what is no longer used (`CardPopover`, `place-card`). Rules:
- A station counts when the mouse has rested on it for 100 ms. "Rested" means that the nearest station under the mouse has stayed the same that long; it need not stand still to the pixel.
- While the globe moves nothing is chosen. The globe moves from `movestart` to `moveend`, also while it glides (`src/lib/globe/flywheel.ts`); do not rely on `isMoving()` alone. When it comes to rest under a mouse that does not move, the last station stays; the next movement of the mouse counts again.
- With a finger: a tap opens a station, a tap elsewhere on the globe closes it, turning closes nothing.
- The mark follows its place in the same frame in which the map is drawn, and draws no frames of the map itself.
- Messages while the stations load or fail are at the place of the panel.
- The look stays simple here (the background of today): another ticket makes it frosted glass and arranges narrow windows. Below 640 pixels the panel lies at the top and takes at most half of the height.

This ticket may have more than 400 changed lines, because the tests of the old card are rewritten: splitting it would leave two ways of showing a station.

## Acceptance criteria
- [ ] One panel at the top left holds the temperature scale, the number of stations and the time of the data, and below them the station pointed at. Its position and width never change with the mouse, nor with the station. In a window of 1280 × 800 it is at most 30 % of the width; what is too long scrolls inside.
- [ ] The panel changes to another station when the mouse has rested on it for 100 ms, and is drawn at most 100 ms later. Sweeping over 50 stations without resting changes nothing in the panel, checked by watching the panel during the sweep.
- [ ] When the mouse leaves the station, or the globe is turned or zoomed, the last station stays, and the ring stays on its point and moves with it: at most 1 pixel beside it in every frame of a turn, a glide and a zoom. Behind the globe the ring is not visible, and it comes back with its point.
- [ ] Escape and a button in the panel close the station; the scale stays. The button has a name in both languages and can be reached by keyboard. A closed station does not open again until the mouse has rested on another or left it. Before the first station, and after closing, the panel says in one line how to choose one.
- [ ] On the way from the point into the panel the station does not change unless the mouse rests on another one, so that links can be followed and long content scrolled. The wheel over the panel scrolls it and does not zoom the globe.
- [ ] Several stations at one point are all listed, as before.
- [ ] A missing measurement is left out, a station without any says so, and the credit of the source can be reached, as before. On a touch screen a tap opens the station.
- [ ] Pointing and an open station draw no frame of the globe.
- [ ] The panel covers no button, no credit and not the message about the missing map in windows of 1280 × 800 and 360 × 640.
- [ ] All new texts exist in English and Russian, and follow the switch.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
Frosted glass, the station at the bottom of narrow windows, choosing a station with the keyboard, refreshing the data, `docs/use-the-globe.md`.

## Depends on
#34, #35, #36

## Expected files
src/lib/stations/StationPanel.svelte, src/lib/stations/StationPanel.test.ts, src/lib/stations/StationMark.svelte, src/lib/stations/CardPopover.svelte, src/lib/stations/CardPopover.test.ts, src/lib/stations/place-card.ts, src/lib/stations/place-card.test.ts, src/lib/stations/pointing.ts, src/lib/stations/pointing.test.ts, src/lib/stations/StationCard.svelte, src/lib/stations/StationCard.test.ts, src/lib/stations/Legend.svelte, src/lib/stations/card-messages.ts, src/routes/globe/+page.svelte, src/routes/globe/page.test.ts, tests/browser/globe.ts, tests/browser/station-card.browser.ts, tests/browser/stations.browser.ts, tests/browser/idle.browser.ts, tests/browser/globe-fallback.browser.ts

## Practices
frontend

## Read first
none

### #40: Calculate from which zoom level the name of each country fits | type: feature | level: senior | points: 5
Effort: size 2, clarity 1, decisions 1, risk 0, verification 2 = 6 → 5 points

## Goal
A file in the repository says for every country, in English and Russian, from which zoom level its name fits inside its borders. Another ticket draws the names by it. Requirements: R11 (basis).

## Context
- Names of countries come from the layer `place` of the map tiles, features with `class: country`, with `iso_a2`, `name:en`, `name:ru`. `src/lib/globe/style.ts`, layer `places`, has the font (Onest), the size by level, and the line breaks (`text-max-width` 7). The name is centred on its point.
- MapLibre counts levels by the scale in the middle of the view: there 1 degree of longitude is `512 * 2^level / 360` pixels, as on a flat Mercator map. The globe can be zoomed from the whole globe (below level 0 at high latitudes: `lowestZoom` in `view.ts`) to level 12.
- The saved tiles in `tests/fixtures/tiles/` name 171 countries and territories. Mostly small island states are missing, such as Fiji, the Bahamas, Malta and Mauritius.
- The borders and coasts of the countries are not in the tiles as closed areas with a name. Natural Earth 1:10 million, `admin_0_countries`, has them and is in the public domain (https://github.com/nvkelso/natural-earth-vector, release v5.1.2, folder `geojson`); `static/globe/README.md` shows how such a source is credited here. In it some countries have `-99` instead of a code in `ISO_A2`; `ISO_A2_EH` is better.

## Approach
A script for developers, `scripts/country-levels.ts`, writes `src/lib/globe/country-levels.json`. The contract:

```json
{ "DE": { "en": 3, "ru": 4 }, "VA": { "en": null, "ru": null } }
```

The key is `iso_a2` as in the tiles. The value is the lowest whole level from 0 to 12 from which the whole text, at the place of its point, lies inside the area at that level and at every higher one up to 12, in steps of half a level. `null` means that it does not fit even at level 12. The value 0 also covers the levels below 0 that can be reached with the country in the middle (`lowestZoom`): it is given only if the name fits at all of them. A name that fits at 0 but not at one of those gets 1.

- The part of the country that carries the point counts, for example the mainland of France.
- Keep a margin for the difference between Natural Earth and the drawn borders, and for the rounding of the point in the tiles. In doubt the name comes later.
- How the text is measured is open to you, as long as it is the text that MapLibre draws, with its line breaks.
- For the missing countries read the needed tiles once from OpenFreeMap: at most 16 single requests at one request a second, listed in the pull request. Save only the points and names that you take from them, not the tiles. Natural Earth is downloaded once.
- The script runs again without a network: keep a reduced copy of the areas (at most 2 MB compressed) and the points in `tests/fixtures/countries/`, with a README that names source and licence. The points come from OpenStreetMap (ODbL).
- The script is not part of the site and adds no runtime dependency.

## Acceptance criteria
- [ ] Every country and territory that the saved tiles or the additional ones name is in the file, in both languages. So are the states that the saved tiles lack: at least Antigua and Barbuda, the Bahamas, Bahrain, Barbados, Cape Verde, the Comoros, Dominica, Fiji, Grenada, Kiribati, the Maldives, Malta, the Marshall Islands, Mauritius, Micronesia, Nauru, Palau, Saint Kitts and Nevis, Saint Lucia, Saint Vincent and the Grenadines, Samoa, São Tomé and Príncipe, Seychelles, Singapore, the Solomon Islands, Tonga, Trinidad and Tobago, Tuvalu and Vanuatu. If the tiles do not name one of them, or a country of Natural Earth has no entry, the pull request gives the reason for each.
- [ ] For each entry with a level, a test checks with the saved areas that the text lies inside at this level and all higher ones in steps of half a level, and that it does not fit one whole level lower (allowing for the margin). For the value 0 the levels below 0 that can be reached are checked instead, and nothing lower. For the value 1 it is enough that it does not fit at 0 or at a reachable level below.
- [ ] Vatican City and the Maldives are `null` in both languages. Russia, Canada, Brazil and Australia fit at level 2 or lower.
- [ ] The measured size of the text agrees with what MapLibre draws, checked in the browser for at least 10 names in both languages, of one to three lines, with a difference of at most 2 pixels.
- [ ] Running the script again offline gives exactly the same file. The file is at most 15 kB and sorted by key.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
Using the file on the globe. Changing size, font or place of the names. If no useful result is possible with the present size, say so instead of changing it.

## Depends on
#34

## Expected files
scripts/country-levels.ts, scripts/country-levels.test.ts, src/lib/globe/country-levels.json, tests/fixtures/countries/*, tests/browser/country-text.browser.ts, package.json

## Practices
none

## Read first
none

### #41: Show the names of continents only while the whole globe is in the window | type: feature | level: junior | points: 2
Effort: size 1, clarity 0, decisions 0, risk 1, verification 1 = 3 → 2 points

## Goal
Names of continents help from afar and do not compete with countries when one is closer. Requirements: R11.

## Context
- `src/lib/globe/style.ts` has the layer `continents`, which ends at the fixed level 3 (`maxzoom: 3`). At which level the whole globe is in the window depends on the size of the window and the latitude.
- `src/lib/globe/view.ts` exports a function for the radius of the globe on the screen in pixels, used by `GlobeEdge.svelte`.
- `Globe.svelte` has `noteZoomLimits`, called on every `move`.
- MapLibre does not draw names over each other: both layers take part in its check for collisions. Continents are placed first.
- Look at it with `bun run offline` (docs/develop.md), never with the live services.

## Approach
1. `view.ts`: add `isWholeGlobeVisible(width, height, zoom, latitude): boolean`, true if twice the radius is at most the smaller of width and height. Unit tests in `view.test.ts`, also that the first view of `firstZoom` is true in windows of 1920 × 1080, 1280 × 800 and 360 × 640.
2. `style.ts`: remove `maxzoom: 3` from `continents`. Add `showContinents(map, visible)`, which sets the layout property `visibility` of the layer to `visible` or `none`. The size of the text stays; it ends growing at level 3.
3. `Globe.svelte`: after `style.load`, then on `move` and on `resize`, calculate `isWholeGlobeVisible` with the size of the container, and call `showContinents` only when the result has changed, so that no frame is drawn without a reason.
4. Browser test in a new file `tests/browser/continents.browser.ts`.

## Acceptance criteria
- [ ] Names of continents are visible while the whole globe is in the window, and not closer. Checked while zooming in and out in steps of a quarter level, in windows of 1920 × 1080, 1280 × 800 and 360 × 640, with the middle at 5/48 and at 20/0, and after changing the size of the window.
- [ ] They do not overlap with names of countries: MapLibre's check for collisions stays on for both layers. A test of the style shows that neither sets `text-allow-overlap`, `text-overlap` or `text-ignore-placement`, and pictures of the first view in English and Russian are in the pull request.
- [ ] Turning without zooming does not switch them on and off while the globe keeps its size.
- [ ] The switch of the language still changes them. At rest no frame is drawn.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
Names of countries and cities. Fading.

## Depends on
#37, #38

## Expected files
src/lib/globe/view.ts, src/lib/globe/view.test.ts, src/lib/globe/style.ts, src/lib/globe/style.test.ts, src/lib/globe/Globe.svelte, src/lib/globe/Globe.test.ts, tests/browser/continents.browser.ts

## Practices
none

## Read first
none

### #42: Make the panel look like frosted glass and arrange it in narrow windows | type: feature | level: middle | points: 3
Effort: size 1, clarity 1, decisions 1, risk 1, verification 1 = 5 → 3 points

## Goal
The panel can be told apart from the map everywhere, its text is readable over any part of it, and on a phone the station opens at the bottom. Requirements: R9.

User tries it: `/globe?debug` with a station in the panel: turn the globe with all stations in sight for 10 seconds and read frames per second and the longest frame. Does the panel look right over land, sea, background and many bright points? Does choosing by resting feel right?

## Context
- `src/lib/stations/StationPanel.svelte` is the fixed panel at the top left with the scale and the station, placed by `src/routes/globe/+page.svelte`.
- All colours, sizes and glows are defined in `src/lib/theme/tokens.css`; `tokens.test.ts` checks contrasts. Colours of the points are in `src/lib/stations/temperature.ts`.
- `backdrop-filter: blur()` over a moving map costs drawing time on the reference computer (integrated graphics). Only the user can measure it. If it is too slow, the blur goes and the background becomes denser.
- Look at it with `bun run offline` (docs/develop.md), never with the live services.

## Approach
A half-transparent dark background, a small blur, and a thin edge that shines slightly at the top and left. Blur only the area of the panel, once, not nested elements. Blur and density are set in one place, so that the blur can be removed in one line; without blur the text must be as readable. No glow that moves.

## Acceptance criteria
- [ ] The panel looks like frosted glass with slightly shining edges, and can be told apart from land, sea and background. Pictures of all three are in the pull request.
- [ ] Its text has a contrast of at least 4.5:1 over any part of the map, also over many bright points. The test calculates it for every text colour in the panel against the background over the brightest colour that the globe draws (points, names, lines), as if there were no blur.
- [ ] In a window narrower than 640 pixels the scale is at the top, and a tapped station opens at the bottom over the full width, on at most half of the height; longer content scrolls inside. A tap elsewhere closes it. Turning the globe with a finger does not.
- [ ] At 360 × 640 with an open station a part of the globe stays free to tap and turn, and the credit of the map stays visible: the station ends above it. The station may cover the zoom buttons and the message about the missing map; they are back when it is closed.
- [ ] Changing the width of the window across 640 pixels keeps the open station.
- [ ] Nothing in the panel is animated while nobody does anything, and the globe draws no frame for it. With reduced motion nothing moves when a station opens.
- [ ] Tests cover the criteria above, and all tests pass

R5 (at least 50 frames per second with the panel) is measured by the user.

## Out of scope
Which station is chosen and when. The content of the station. A design for phones beyond the criteria.

## Depends on
#39

## Expected files
src/lib/stations/StationPanel.svelte, src/lib/stations/StationPanel.test.ts, src/lib/theme/tokens.css, src/lib/theme/tokens.test.ts, src/routes/globe/+page.svelte, tests/browser/station-card.browser.ts, tests/browser/station-panel-look.browser.ts

## Practices
frontend

## Read first
none

### #43: Show the name of a country only when it fits into the country | type: feature | level: middle | points: 3
Effort: size 1, clarity 1, decisions 0, risk 1, verification 2 = 5 → 3 points

## Goal
No country's name is larger than the country any more; zooming in makes it appear. Requirements: R11.

## Context
- `src/lib/globe/country-levels.json` says for each `iso_a2` and language the lowest whole level from which the name fits, or `null` if it does not fit even at level 12. `scripts/country-levels.ts` explains how it is made; the areas are in `tests/fixtures/countries/`.
- `src/lib/globe/style.ts`, layer `places`: names of countries and cities share a layer. Today countries end at level 7, where only cities are left. `setLabelLanguage` changes the language without a new style.
- MapLibre evaluates a filter with `zoom` for the whole level of the tile, not for the exact level, and on a globe tiles of several levels can be in view. `text-size` is evaluated for the exact level.
- Look at it with `bun run offline` (docs/develop.md), never with the live services. It has fine tiles for Switzerland, the Vatican and the Maldives; elsewhere tiles are enlarged, which does not move the names.

## Approach
Choose the countries by level and language in the style, from the file. A country with `null` is named from level 9 on. A country that is not in the file counts as `null`. Countries are named up to the closest level, no longer only up to level 7. Size, font, place and order of importance stay, so that Rome still comes before Vatican City. Do not add a layer if the present one can do it: each costs drawing time.

## Acceptance criteria
- [ ] In the middle of the view the whole text of a country's name lies inside the borders or coasts of that country, at every zoom level from the whole globe to the closest, checked in steps of half a level, in English and Russian. Otherwise it is not shown. Zooming in makes it appear. The test takes at least 25 countries of all sizes, among them Switzerland, Germany, France, the USA, Russia, Chile, Norway, Croatia, Slovakia, Luxembourg, Indonesia and Japan, puts the name into the middle and compares the text as drawn with the saved areas.
- [ ] With the country in the middle its name is drawn at the latest one level after the level in the file, up to level 12, unless the name of a more important place takes the room.
- [ ] For a country of several parts, such as France or the USA, the part that carries the name counts.
- [ ] A country whose name does not fit even at the closest level, such as Vatican City or the Maldives, is named from level 9 on, although the name is larger than the country, and not before.
- [ ] While zooming from the whole globe into Switzerland in one movement, no name is shown that does not fit in the middle of the view. Checked in a series of pictures during the movement.
- [ ] The switch of the language applies the levels of the new language at once.
- [ ] Names of cities stay as they are: the same cities at the same levels, except where a country's name now is or no longer is.
- [ ] Tests cover the criteria above, and all tests pass

Accepted: towards the edge of the globe, where countries are seen at an angle, a name may reach into a neighbour.

## Out of scope
Names of continents. Names that reach beyond the edge of the globe or are seen through it.

## Depends on
#37, #40, #41

## Expected files
src/lib/globe/style.ts, src/lib/globe/style.test.ts, tests/browser/country-names.browser.ts, tests/browser/globe.browser.ts

## Practices
none

## Read first
none

### #44: Keep only the movement that the user has chosen | type: refactor | level: middle | points: 2
Effort: size 1, clarity 1, decisions 0, risk 1, verification 0 = 3 → 2 points

## Goal
Only one movement of the globe is left, with the times that the user liked. Requirements: R12.

## Context
`src/lib/globe/flywheel.ts` has two variants of the grabbed globe, chosen by `?grab=direct` or `?grab=heavy`, and named constants for friction, delay and highest speed. The user has tried both. **The choice and the wanted changes of the times are in a comment on this ticket. Do not start without it.**

## Approach
Remove the other variant, the parameter and everything that only they needed, also from the tests. Set the constants to what the comment says. What `flywheel.ts` tells others (whether the globe is held, how long it will still turn) stays.

## Acceptance criteria
- [ ] The globe moves as the comment says. The parameter `grab` has no effect any more, and no code for the other variant is left.
- [ ] The tests check the times named in the comment. Where it names none, those of before stay: at least 3 seconds after a strong push (1,500 px/s or more), at most 8 seconds always.
- [ ] All other criteria of the movement hold as before: speed only falls without steps, no jump when grabbing or zooming, rest after holding still for 100 ms, no glide with reduced motion, no frames at rest.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
Arrow keys, hiding names, new behaviour that the comment does not name.

## Depends on
#35, #38, #41

## Expected files
src/lib/globe/flywheel.ts, src/lib/globe/flywheel.test.ts, src/lib/globe/Globe.svelte, src/lib/globe/Globe.test.ts, tests/browser/flywheel.browser.ts

## Practices
none

## Read first
none

### #45: Never show a name through the globe or beyond its edge | type: bug | level: senior | points: 5
Effort: size 1, clarity 1, decisions 1, risk 1, verification 2 = 6 → 5 points

## Goal
A name whose place goes behind the globe is gone at once, and no name reaches beyond the edge of the globe. Requirements: R10, R11.

## Context
- MapLibre 6.23.1 decides only at a placement of the names that one is behind the globe (`occluded` in `src/symbol/placement.ts`), at most once per `fadeDuration` (`stillRecent`, `Style._updatePlacement`), and then fades it out over `fadeDuration`. The symbol shader (`symbol_sdf.vertex.glsl`) does not know the globe. So a name can be seen through it for up to about twice 300 ms.
- With `fadeDuration: 0` MapLibre places all names anew in every drawn frame, and shows and hides them at once. This is what `Globe.svelte` already sets for reduced motion. It costs time on the processor in every frame of a movement.
- The layers with names are `LABEL_LAYERS` in `style.ts`. The next ticket fades all names together while the globe turns quickly, with a duration of its own. So the fading of single names by MapLibre is not needed for that.
- `view.ts` has the radius of the globe on the screen.
- Look at it with `bun run offline` (docs/develop.md), never with the live services.

## Approach
Open to you. Start with `fadeDuration: 0` and check whether the placement is in the same frame as the movement. For names that reach beyond the edge: hiding the whole name is better than cutting it. Cutting it at the edge is accepted if hiding costs time in every frame; say so in the pull request. A patch of MapLibre is the last resort. Compare in the pull request how long the placement takes per frame on the processor in a view with all of Europe, before and after (a comparison on this computer, not a statement about frames per second).

## Acceptance criteria
- [ ] No name is seen through the globe. This counts for: slow and quick turns, gliding, zooming by wheel and buttons. A name whose place goes behind the edge is gone in the next frame, not faded. Checked in every frame of such movements, not only at their end, for countries, cities and continents.
- [ ] The place of a name counts as behind the edge if it is more than 0.1° behind the horizon.
- [ ] No name reaches beyond the edge of the globe: outside of the circle no pixel has the colour of a name, in at least 100 different views at levels −0.5 to 4 and during a turn, in English and Russian.
- [ ] Names in front stay steady: during a slow turn at the same level a name in the middle third of the globe does not flicker on and off from frame to frame.
- [ ] While zooming, names of the same level stay visible. Zooming alone does not hide all names.
- [ ] At rest no frame is drawn. With reduced motion nothing fades.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
Fading all names out during a quick turn. Which names are shown at which level.

## Depends on
#43, #44

## Expected files
src/lib/globe/Globe.svelte, src/lib/globe/Globe.test.ts, src/lib/globe/style.ts, src/lib/globe/style.test.ts, tests/browser/names-behind.browser.ts

## Practices
frontend

## Read first
none

### #46: Turn the globe by arrow keys with the same weight | type: feature | level: middle | points: 3
Effort: size 1, clarity 1, decisions 1, risk 1, verification 1 = 5 → 3 points

## Goal
Turning by arrow keys also starts and ends gradually, like the movement by mouse. Requirements: R12.

## Context
- MapLibre's keyboard handler (`node_modules/maplibre-gl/src/ui/handler/keyboard.ts`) moves the globe by 100 pixels per key press in 300 ms, and again with every repetition of the key.
- `src/lib/globe/flywheel.ts` moves the globe after a push and can say whether it is held and how long it will still turn. Its friction is what the user has chosen.
- `+` and `-` zoom through the same handler of MapLibre and stay. Shift with arrows must neither rotate nor tilt.
- Another ticket works on `Globe.svelte` and `style.ts` at the same time: do not change them here.

## Approach
Let `flywheel.ts` take over the arrow keys while the map has the focus: a pressed key speeds the globe up to a constant speed, a released key lets it run out. Two keys together turn diagonally. The module says of a key held down that the globe is driven, so that a later ticket can tell a single press from a held key.

## Acceptance criteria
- [ ] Turning by arrow keys starts and ends gradually: with a held key the speed rises without steps to a constant one and stays there, also when the system starts to repeat the key; after releasing it only falls.
- [ ] A single short press (up to 150 ms) turns the globe visibly, by 50 to 150 pixels in the middle of the map, and the movement ends within 1 second.
- [ ] After a long hold the globe rests at most 2 seconds after releasing the key.
- [ ] Two arrows together turn diagonally; opposite ones do not turn. A key released while the window or the map does not have the focus does not leave the globe turning.
- [ ] Grabbing with the mouse during the movement takes over without a jump, and so does an arrow key during a glide.
- [ ] Arrow keys do not scroll the page while the map has the focus, and do nothing on the globe while something else has it. `+` and `-` zoom as before, also during a turn, without a jump.
- [ ] With reduced motion a press jumps by the same distance without gliding. At rest no frame is drawn.
- [ ] Tests cover the criteria above, with the middle of the map recorded in every frame, and all tests pass

## Out of scope
Choosing a station with the keyboard. Changing the movement by mouse.

## Depends on
#44

## Expected files
src/lib/globe/flywheel.ts, src/lib/globe/flywheel.test.ts, tests/browser/keyboard.browser.ts, tests/browser/globe.browser.ts

## Practices
frontend

## Read first
none

### #47: Fade the names out while the globe turns quickly | type: feature | level: middle | points: 3
Effort: size 1, clarity 1, decisions 1, risk 1, verification 1 = 5 → 3 points

## Goal
Names are not drawn during a quick turn, so that nothing lags behind, and come back when the globe comes to rest. Requirements: R10.

User tries it: `/globe?debug`: turn the globe slowly and quickly, by mouse and by arrow keys, let it glide, and zoom from the whole globe into Switzerland. Do the names go and come back at the right moment? What are the frames per second and the longest frame in the row "All movements"?

## Context
- `src/lib/globe/flywheel.ts` says whether the globe is held by mouse or finger, whether a key drives it, and how many milliseconds it will still turn.
- The layers with names are `LABEL_LAYERS` in `style.ts`: `places` and `continents`. `Globe.svelte` switches the visibility of `continents` by the size of the globe; that must go on working.
- MapLibre does not fade single names any more (`fadeDuration: 0`), and hides a name behind the globe in the next frame. The style has `transition: { duration: 0 }`.
- Look at it with `bun run offline` (docs/develop.md), never with the live services.

## Approach
A module of its own, `src/lib/globe/name-fade.ts`: an opacity between 0 and 1 that runs towards its goal at a constant rate (300 ms from 0 to 1), set as the paint property `text-opacity` of the layers with names. At 0 switch the names off completely, so that they cost no time while turning; the layers must then be ready again at the start of fading in. Frames are asked for only while the opacity changes.

The goal is 0:
- from the moment a grabbed globe moves by more than 3 pixels until it is let go;
- while the globe turns by itself and will not rest within one second;
- when a globe whose names are away or fading out is grabbed, until it is let go, also without moving it;
- while an arrow key is held, as soon as it is no longer a short press (150 ms).
Otherwise the goal is 1.

## Acceptance criteria
- [ ] When the globe is grabbed and moved, all names on it fade out within 250 to 330 ms. Pressing a resting globe without moving it hides nothing.
- [ ] They stay away while the button or finger is held, also when the hand rests or a gliding globe is grabbed and held still, and fade in equally long as soon as the globe is so slow that it will rest within one second.
- [ ] Letting go without a push fades them in at once.
- [ ] Grabbing it again during a fade continues from the current opacity, without a jump. Checked by the opacity in every frame, for a grab during fading out and during fading in.
- [ ] Turning by arrow keys follows the same rule: a single press that ends within a second hides nothing, a held key does.
- [ ] No name is seen through the globe during the fade either: a name whose place goes behind the edge is gone in the next frame, not faded.
- [ ] Zooming alone does not hide all names, by wheel, buttons, keys or double click. A pinch that also moves the globe counts as grabbed.
- [ ] With reduced motion names disappear and appear without fading, by the same rule.
- [ ] After fading in, the names are the same as without the turn. The switch of the language during a turn is applied when they come back. Leaving the page during a fade leaves nothing running.
- [ ] At rest no frame is drawn for 10 seconds.
- [ ] Tests cover the criteria above, and all tests pass

## Out of scope
The movement itself. Hiding stations or borders.

## Depends on
#45, #46

## Expected files
src/lib/globe/name-fade.ts, src/lib/globe/name-fade.test.ts, src/lib/globe/Globe.svelte, src/lib/globe/Globe.test.ts, tests/browser/name-fade.browser.ts

## Practices
frontend

## Read first
none

### #48: Describe the panel, the names and the movement | type: docs | level: docs | points: 2
Effort: size 1, clarity 0, decisions 0, risk 0, verification 1 = 2 → 2 points

## Goal
The guides describe the globe as it is after this sprint. Requirements: R13.

## Context
`docs/use-the-globe.md` (for users) still describes a card that opens beside the mouse and says that the scale is "under the box". `docs/develop.md` (for developers) names 40 requests in a pass. Read the code for how things are: `src/lib/globe/` (`flywheel.ts`, `name-fade.ts`, `GlobeEdge.svelte`, `country-levels.json`), `src/lib/stations/StationPanel.svelte`, `scripts/country-levels.ts`, `scripts/offline.ts`. Texts of the interface are in the `messages.ts` files.

## Approach
Change the existing guides, keep their structure and length. Look at the site only with `bun run offline`.

## Acceptance criteria
- [ ] `docs/use-the-globe.md` describes the panel, the names and the movement as they are after this phase: pushing and stopping the globe, resting the mouse for a moment to choose a station, that the last one stays and how to close it, the place of the station in a narrow window, when names of continents, countries and cities appear, and that names are away during a quick turn.
- [ ] It says what a station shows that has no values now but has sent data before, and that the scale is in the panel. "Reduced motion" describes what is different now.
- [ ] `docs/develop.md` says that a pass makes at most 50 requests, describes how `country-levels.json` is made and when to make it again, and still fits the command `bun run offline`. The diagram and the table of folders fit the code.
- [ ] No text mentions the card beside the mouse or the parameter `grab`. The README is right as well.
- [ ] All links work, and names of buttons and messages are the same as in the interface.

## Out of scope
Screenshots. Changes of code. Statements about speed that nobody has measured.

## Depends on
#34, #36, #39, #40, #42, #43, #46, #47

## Expected files
docs/use-the-globe.md, docs/develop.md, README.md

## Practices
none

## Read first
none

## Waves
1. #34, #35, #36
2. #37, #38, #39, #40
3. #41, #42
4. #43, #44
5. #45, #46
6. #47
7. #48

At most 3 coders work at the same time. In wave 2 start #38, #39 and #37 first; #40 follows when one is finished.

The user tries #35 as soon as it is merged. #44 waits for the choice, and with it #45, #46, #47 and #48. #37 to #43 do not depend on it and go on in the meantime. The user tries #42 for the speed of the blur; if it is too slow, a small ticket removes the blur. The user tries #47 for the names and for the speed of the finished movement, because #45 and #47 add work to every frame. Only #48 builds on #42 and #47.

## Where each requirement is covered

| Requirement | Tickets |
|---|---|
| R8 | #38 |
| R9 | #39, #42; the frame rate by the user after #42 |
| R10 | #45, #47 |
| R11 | #40, #41, #43, #45 |
| R12 | #35, #44, #46; feel and frame rate by the user after #35, frame rate again after #47 |
| R13 | #34, #36, #37, #48 |
