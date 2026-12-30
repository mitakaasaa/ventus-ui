# Sprint 01 review: Globe with live stations

**Verdict: COMPLETE**

## Requirements
- R1 Start from a fresh clone: met. Evidence: cloned from GitHub, `bun install`, `bun run start`; data after 8 seconds. Lint, type check, tests and build pass here, CI ran them on every PR since #17.
- R2 The whole network in one compressed answer: met. Evidence: 18,768 stations in 643 KB from the live backend, 503 with a clear message before the first pass and with an unreachable backend, passes every 2 minutes with 37 requests. Failed and half-finished passes: tests, checked in PR #19 and #23.
- R3 Globe that turns and zooms: met. Evidence: tried with the live map in English and Russian; with the tile server blocked, stations, outlines and the message remain. Keyboard, missing WebGL2 and complete views: PR #25, #26, #30.
- R4 Stations and card: met. Evidence: 18,768 on the globe as in the answer; the values that our server gives for shmu-11800 (Slovakia) equal those of the backend; a place with two stations lists both. Far side, edges of the window, tap: PR #27, #29.
- R5 Smooth and idle when idle: met, with one accepted departure (hidden tab, below). Evidence: the user measured on the reference computer on 2026-12-30: a constant 60 frames per second without drops, graphics load at most 60 to 70 % in the wildest movements. The longest frame was not given as a number. Idle: 0 frames in 10 seconds. No code of the globe on the start page.
- R6 One look and one navigation: met. Evidence: seen on all pages; contrast, focus and reduced motion checked in PR #20 and #24.
- R7 English and Russian: met. Evidence: switched, reloaded, language kept; names on the map follow. The credit of a source and its list of changes stay in English, as the source gives them.

## Checks on sprint/01
At 7f1037c lint, unit tests and build pass (check-sprint.sh). The scrum master's run of the 119 browser tests on the same commit passed; I did not repeat it.
Not checked: macOS, Windows, browsers other than Firefox, a real touch screen, a screen reader, test coverage (no tool installed).

## Departures from the plan
- A tab that is hidden during a movement, a fade or the loading of tiles still draws a few frames, then nothing. Accepted by the product owner; reported to the user, who did not object.
- Over HTTP/1.1, hanging tiles and a moved globe need a reload. Accepted by the product owner; OpenFreeMap uses HTTP/2.
- Vitest instead of `bun test` (D6).
- Ticket #28 was added during the sprint: MapLibre left out parts of the globe in some views.

## Tickets
- #1 to #9, #11 to #13, #15 and #28: done, one review round each (PR #16 to #25, #27, #29, #30, #32)
- #10 Globe without tiles or WebGL2: done (PR #26, 4 review rounds)
- #14 Drawing speed with ?debug: done (PR #31, 2 review rounds)

## Try it
`bun install`, `bun run start`, then open **Globe**. Turn it, zoom in, point at a station. http://127.0.0.1:3000/globe?debug shows the drawing speed.

## Cost
| Agent | Runs | Steps | Tokens | API price |
| --- | ---: | ---: | ---: | ---: |
| coder-senior | 5 | 246 | 53.69M | $27.77 |
| coder-middle | 13 | 233 | 20.42M | $19.57 |
| reviewer | 20 | 254 | 16.04M | $16.43 |
| scrum-master | 2 | 227 | 41.57M | $10.05 |
| main session | 1 | 34 | 4.59M | $3.73 |
| documenter | 1 | 21 | 1.8M | $0.7 |
| coder-junior | 2 | 15 | 321k | $0.24 |
| **Total** | 44 | 1030 | 138.43M | **$78.5** |

It does not include the last steps of this review.

## Left over
For phase 1.1 (in the plan):
- The five findings of the user: edge of the globe, station panel on the left, labels while turning, country names larger than the country, inertia.
- A false coast line along 180 degrees in the Pacific.
- One pass may use 40 requests and needs 37: raise the limit to 50.
- A silent station without values says "No data yet": say when it last sent data.
- docs/use-the-globe.md, line 28: the scale is in the box, not under it.

For phase 2: an open page does not refresh its data; silent stations keep the colour of an old temperature; the card cannot be opened with the keyboard.

Known, no ticket: at 360 px with text at 175 % or more the page scrolls sideways; when only some tiles fail, places can stay empty until the globe is moved; two places less than a pixel apart show only the nearest; a very long `Retry-After` holds the server's loop; the browser job in CI takes about 6.5 minutes; one link in onest-OFL.txt answers 404; an interrupted test run can leave copies of the site in node_modules/.cache/browser-tests.

Disputed borders are drawn weaker than others, as the map data marks them. The user is fine with that for now.
