# ventus-ui: plan

Status: approved
Approved on: 2026-12-29, all phases. Phase 1 is done. Phase 1.1 was approved on 2026-12-30

## In short
- A fast web interface in a restrained neon style on black for the running service ventus-meteo. For people who want to see current weather at stations and how well the stations work.
- Done: phase 1, an interactive globe with all stations (about 19,000), a card with status and measurements on hover, and a simple start page.
- Next is phase 1.1 (sprint 02): the movement of the globe, its names and edge, and a fixed station panel, from the feedback of the user.
- Then: filters, live updates and station history (phase 2), the monitoring page with charts (phase 3), the full start page, guides and polish (phase 4).
- The globe uses MapLibre and TypeScript, not Blood: the graphics card does the work, and Blood is an early pre-alpha.
- A small Bun server of our own stands between the browser and ventus-meteo. The backend is not changed.
- Interface in English and Russian. Made for PCs, readable on phones.
- Not included: weather events, accounts, own rules, hosting.

## Problem and goal
ventus-meteo serves measurements of about 19,000 stations in Canada, Europe and some other places, but only over REST and MQTT. To see anything, one has to write requests by hand. Afterwards a person opens a page, sees the weather on a globe, and finds out in a few clicks which stations are late, silent or broken.

## Success criteria
- A person finds the current temperature at a station near a given city without reading instructions.
- A person finds out when a given station was silent in the last 30 days, and compares the delays of several stations.
- On the reference computer (Intel i5-10210U, integrated Intel UHD graphics, 8 GB memory, Firefox) the globe turns smoothly, and it draws nothing while nobody touches it and no data arrives. Numbers are in the requirements.

## Scope
**In:**
- Start page with navigation and a description of the project.
- Weather page: globe, filters, station card, station history.
- Monitoring page: station table, charts of delay, silence and sensor faults, summary of the network.
- Own server that collects, keeps and compresses the data for the browser.
- English and Russian interface. User and developer documentation in English.

**Out:**
- Weather events and rules (a later direction), accounts and API keys of users.
- Hosting and deployment. The project runs locally.
- Forecasts, and areas of colour between stations. The latter needs real computation on the processor and would be a fair experiment for Blood later.
- An exact count of implausible measurements: the backend stores periods of faults, not counts.
- Changes in ventus-meteo. Only its roadmap gets an entry about direct use from browsers.
- A light theme. An interface designed for phones.

## Business notes
Market analysis skipped: an open, non-commercial project under MIT or Apache 2.0, at the user's choice. Running costs: none while it runs locally.
Legal limits:
- Almost all weather services require that they are named where their data is shown. `/v1/sources` returns the texts.
- The map requires credit to OpenFreeMap, OpenMapTiles and OpenStreetMap.

## Technical frame
- Stack: TypeScript, Svelte 5 with SvelteKit, Tailwind CSS 4, Bun as runtime and package manager, Vitest (run by Bun) for tests. Node.js is not installed and must not be needed.
- Globe: MapLibre GL JS with globe projection and a map style of our own. Map data: vector tiles of OpenFreeMap (https://tiles.openfreemap.org/planet).
- Charts: uPlot (22 KB compressed) for lines over time; timelines and bars are our own SVG. No other chart library.
- No database. The server keeps the network in memory.
- The browser talks only to our server and to OpenFreeMap, never to ventus-meteo.
- Backend: https://ventus-meteo.duckdns.org, address changeable by an environment variable. Contract: `GET /openapi.json` there. It may change without notice until its first release, so answers are checked when read.
- Facts about the backend, measured on 2026-12-29:
  - The whole network is 19 pages of `/v1/stations` (18,720 stations) and 17 pages of `/v1/current` (16,633 stations), together 11.3 MB of JSON, about 1.2 MB with gzip.
  - 60 requests a minute for each address, `/v1/history` counts as 5. Above it 429 with `Retry-After`.
  - No CORS headers. MQTT only over TCP with TLS, which browsers cannot use.
  - About 2,100 stations have the status `unknown` and mostly no measurement. About 1,450 stations share their coordinates with another one.
  - The delay history that we looked at begins on 2026-12-20. Longer periods are empty before that.
- Must not change: data keeps the values, units (SI, °C, hPa) and UTC times of the backend. Times are shown in the viewer's time zone, with the zone visible.
- Tests never call the real backend or the tile server: they use saved answers.

## Phases

### Phase 1: Globe with live stations
- Goal: a person opens the site locally, turns the globe and reads the current measurements of any station.
- Now: nothing exists, not even a repository. Measurements can only be read with requests by hand.
- Afterwards: after one command the site opens in the browser. The start page says what this is and leads to the globe. The globe shows countries, cities and all stations as glowing points coloured by temperature. Pointing at a station opens a card with its status and measurements.
- How to check it: start the site as the README says, open the globe, turn it to Slovakia, zoom in, point at a station and compare the card with `/v1/current/{station}` of the backend.
- Depends on: -

#### R1: The project can be started from a fresh clone with the commands in the README.
- [ ] After `git clone`, installing and starting take at most three commands, all with Bun, without Node.js.
- [ ] The repository has the files LICENSE-MIT and LICENSE-APACHE, and the README names both, what the project does and that the weather data belongs to the weather services.
- [ ] Formatter, linter, type check and tests each have a command, and all pass. GitHub runs them for every pull request.

#### R2: Our server keeps the whole network in memory and gives it to the browser in one compressed answer.
- [ ] One request of the browser returns all stations with name, source, coordinates, elevation, status, time of the last measurement and all current measurements.
- [ ] The answer is compressed and at most 1 MB for the network saved on 2026-12-29.
- [ ] The server reads the network again every 2 minutes and uses for this at most 40 requests per pass, however many browsers are open.
- [ ] On 429 it waits as long as `Retry-After` says. On an error or after 20 seconds without an answer it tries again later and keeps the last complete network.
- [ ] A pass that fails half-way never replaces the last complete network.
- [ ] The answer says when the data was read. Before the first successful pass the server answers 503 with a clear message.
- [ ] A station with missing or unexpected fields does not stop the others from being shown.

#### R3: The globe can be turned and zoomed and shows continents, countries and cities.
- [ ] Dragging turns it, the wheel and the buttons zoom. The keyboard works too: arrows turn, plus and minus zoom.
- [ ] Country borders and names are visible from afar, more cities appear with zooming, and labels do not overlap.
- [ ] The style is black with thin glowing lines, according to R6.
- [ ] If the tile server does not answer, stations and country outlines are still visible, and a message says that the detailed map is missing.
- [ ] If the browser has no WebGL2, the page says so instead of staying empty.
- [ ] The credit to OpenFreeMap, OpenMapTiles and OpenStreetMap is visible on the globe.

#### R4: All stations are on the globe at their coordinates, and pointing at one shows its status and measurements.
- [ ] The number of stations on the globe equals the number in the answer of our server.
- [ ] Points are coloured by temperature, with a legend. Stations without a temperature are grey.
- [ ] Stations on the far side of the globe are not visible and do not react.
- [ ] The card appears within 100 ms and shows name, source, status in words, all measurements that exist with units, and the age of the measurement. A missing measurement is left out, never shown as 0.
- [ ] A station without any measurement shows its status and "no data yet".
- [ ] If several stations share a point, the card lists all of them.
- [ ] The card is completely visible also at the edge of the window. On a touch screen a tap opens it.
- [ ] The credit required by the source of the station (`notice` from `/v1/sources`) can be reached from the card.

#### R5: The globe is smooth and does not load the computer when idle.
- [ ] With `?debug` in the address the page shows frames per second, the longest frame and the number of frames drawn.
- [ ] On the reference computer, in a full-screen Firefox window, turning the globe for 10 seconds with all stations visible gives at least 50 frames per second on average and no frame over 100 ms. The user measures this at the sprint review.
- [ ] While nobody touches the globe and no data arrives, it draws no frames for 10 seconds.
- [ ] In a hidden tab nothing is drawn.
- [ ] The code of the globe is loaded only on the page with the globe.

#### R6: All pages share one look and one navigation.
- [ ] Colours, fonts, spacing and glow are defined in one place. The background is black or nearly black, with at most two neon accent colours besides the colours of data.
- [ ] Text has a contrast of at least 4.5:1, focus by keyboard is visible, and no information is given by colour alone.
- [ ] Animation appears only as a reaction to an action or new data, and is off when the system asks for reduced motion.
- [ ] The start page has a short description and links to the sections. Monitoring is marked as coming later.
- [ ] Fonts are part of the project, not loaded from others.

#### R7: The interface is in English and Russian.
- [ ] The first visit uses the language of the browser: Russian if it is Russian, otherwise English. A switch changes it and is remembered.
- [ ] All texts, numbers, dates and the names of countries and cities on the globe follow the language. Where the map has no Russian name, the local or English one appears. Station names stay as the source gives them.
- [ ] A text missing in one of the languages makes a check fail.

### Phase 1.1: The globe feels right
Sprint 02. From the user's feedback of 2026-12-30, open points settled with the user on the same day.
- Goal: the globe turns like a heavy flywheel and stays readable, and reading stations does not flicker.
- Now: the black land runs into the black background at the edge of the globe. The card jumps beside the mouse and covers the map. Labels lag behind quick turns and show through the globe. Country names are larger than their countries. The globe starts and stops abruptly.
- Afterwards: a thin line closes the globe. A frosted panel along the left side holds the scale and the station pointed at or fixed by a click. Names fade out during a turn and come back when the globe comes to rest. A country is named only when its name fits. The globe turns with weight and comes to rest softly.
- How to check it: open the globe, push it hard and let go, watch the names and the edge until it rests. Sweep the mouse across Germany and watch the panel. Zoom from the whole globe into Switzerland, step by step, and watch the names.
- Order: the movement (R12) comes first with both variants, because the user has to try it before the names (R10) are built on it.
- Depends on: phase 1

#### R8: The edge of the globe is visible everywhere.
- [ ] A thin unbroken line in the colour of the coasts, 1 to 2 pixels wide, runs around the whole globe, also where black land meets the black background.
- [ ] It is there at every zoom level at which the edge is in the window, with any place in the middle, including both poles, during a turn, and without map tiles.
- [ ] It adds no frames while the globe rests.

#### R9: The station is shown in a fixed panel on the left, not beside the mouse.
Rewritten on 2026-12-31 after the user's trial: the panel is a fixed part of the page, and a click fixes a station in it (D9).
Replaces in R4: "The card appears within 100 ms" and "The card is completely visible also at the edge of the window". The other criteria of R4 stay.
- [ ] The panel is always there, also without a station and while data loads. Only its content changes, never its place or size.
- [ ] It reaches from the navigation to the bottom of the window, with a gap of about 5 mm (20 px) to the navigation, the left edge and the bottom edge. In a window of 1280 × 800 panel and gap together are at most 30 % of the width. What is too long scrolls inside. It covers no message, button or credit.
- [ ] At its top it holds the temperature scale, the number of stations and the time of the data, below them the station. Without a station that part is empty except for one quiet line that says how to choose and to fix one.
- [ ] Pointing: when the mouse has rested on a station for 50 ms, the station is shown at most 100 ms later. When the mouse leaves it, that part becomes empty after 150 ms, unless the mouse rests on another station by then, so that nothing flashes between neighbours. It also becomes empty when the globe starts to turn.
- [ ] Fixing: a click on a station fixes it. It stays while the mouse points at other stations, and while the globe is turned, glides or is zoomed. Only a click on another station changes it. A click on a free place of the globe, Escape or the button in the panel empty the panel. A drag is not a click: it neither fixes nor empties a fixed station.
- [ ] One can see that a station is fixed: only then the button to close is there, and the ring looks different.
- [ ] The ring stays on the point and moves with it. Behind the globe it is not visible.
- [ ] Sweeping over 50 stations without resting changes nothing in the panel.
- [ ] Several stations at one point are all listed, as before.
- [ ] The panel is frosted glass tinted with #696969, with rounded corners and slightly shining edges. All text, signs and links in it have a contrast of at least 4.5:1 over any part of the map, also over many bright points.
- [ ] R5 still holds with the panel over the whole height. Measured by the user on 2026-12-31 with the smaller panel: 60.0 frames per second, longest frame 37 ms. If the high one fails, it becomes a denser background without blur.
- [ ] In a window narrower than 640 pixels the scale is at the top, and a tapped station opens at the bottom over the full width, on at most half of the height. Without a station nothing is there. A tap on a free place of the globe closes it. Colour and corners are the same.

#### R10: Names are not drawn while the globe turns quickly.
- [ ] When the globe is grabbed and moved, all names on it fade out within 250 to 330 ms. Pressing without moving hides nothing.
- [ ] They stay away while the button or finger is held, and fade in equally long as soon as the globe is so slow that it will rest within one second.
- [ ] Grabbing it again during a fade continues from the current opacity, without a jump.
- [ ] Turning by arrow keys follows the same rule: a single press that ends within a second hides nothing, a held key does.
- [ ] No name is seen through the globe. This counts for: slow and quick turns, gliding, zooming by wheel and buttons, and the fade itself: a name whose place goes behind the edge is gone in the next frame, not faded.
- [ ] Zooming alone does not hide all names.
- [ ] With reduced motion names disappear and appear without fading.

#### R11: The name of a country appears only when it fits into the country.
- [ ] In the middle of the view the whole text of a country's name lies inside the borders or coasts of that country, at every zoom level from the whole globe to the closest, checked in steps of half a level, in English and Russian. Otherwise it is not shown. Zooming in makes it appear.
- [ ] For a country of several parts, such as France or the USA, the part that carries the name counts.
- [ ] A country whose name does not fit even at the closest level, such as Vatican City or the Maldives, is named from level 9 on, although the name is larger than the country.
- [ ] Accepted: towards the edge of the globe, where countries are seen at an angle, a name may reach into a neighbour. It never reaches beyond the edge of the globe.
- [ ] Names of continents are visible while the whole globe is in the window, and not closer. They do not overlap with names of countries.
- [ ] Names of cities stay as they are.

#### R12: The globe has the inertia of a heavy flywheel.
- [ ] After a push the globe keeps turning in the direction of the push. Its speed only falls, without steps, and it comes to rest softly. After a strong push it turns for at least 3 seconds, and it always rests after at most 8 seconds.
- [ ] Letting go after holding still for 100 ms or more leaves it at rest.
- [ ] Grabbing a gliding globe brakes it, without a jump of the map.
- [ ] Turning by arrow keys also starts and ends gradually. Zooming during a glide makes no jump.
- [ ] Two variants of the grabbed globe can be compared through the address of the page: it follows the mouse directly and has weight only after letting go, or it follows with a delay, as if it had to be set in motion. The user tries both early in the sprint and chooses. Afterwards only the chosen one is left, with the times above adjusted to what the user liked.
- [ ] At rest it draws no frames, as in R5. With reduced motion it follows the mouse directly and does not glide.
- [ ] R5 still holds: at least 50 frames per second on average and no frame over 100 ms while it glides. The user measures it.

#### R13: What the review of sprint 01 left over is done.
- [ ] No coast line that does not exist is drawn along 180 degrees, with and without tiles.
- [ ] No straight coast line is drawn in the open sea where the map data is cut into pieces, for example north of Bilbao at 2.8125 degrees west (found by the user on 2026-12-31). It is solved by a rule for all such cuts, not for this place. Real coasts stay.
- [ ] A pass may use up to 50 requests. Replaces "at most 40" in R2.
- [ ] A station without values that has sent data before says when it last did. "No data yet" stays for a station that never has.
- [ ] One command starts the site with the fake backend and saved map tiles, without any request to the live services. It is described in `docs/develop.md`.
- [ ] `docs/use-the-globe.md` describes the panel, the names and the movement as they are after this phase.

Not in this phase: refreshing the data of an open page, choosing a station with the keyboard, colours of silent stations. They stay in phase 2.

### Phase 2: Filters, live updates and station history
Goal: a person narrows the globe down to what interests them and sees how the weather at a station has changed. Rough outline:
- Side menu: filter by source, status, and range of a measurement; choice of the measurement that colours the points, or status; layers of the map on and off; number of matching stations; reset. The choice is kept in the address, so a view can be shared.
- Search by station name and id, which moves the globe there.
- New data appears without reloading. Our server sends only what has changed.
- A click pins a panel: all measurements, charts over 24 hours and 7 days, link to the station in monitoring. History is requested through our server, which remembers answers for a short time because of the limit of the backend.

### Phase 3: Monitoring
Goal: a person sees which stations have problems and since when. Rough outline:
- Summary of the network: number of stations by status and by source, faults now by kind and source, stations that have been silent the longest.
- Table of all stations with status, source, delay, last measurement and faults; filter, search and sorting; smooth with 19,000 rows.
- For up to 5 chosen stations over 24 hours, 7, 30 or 90 days: line chart of delay, timeline of silence with total time and cause, timeline and number of sensor faults by kind (`stuck`, `spikes`, `implausible`, `silent`).
- The choice is kept in the address. Periods without data are shown as such, not as zero.

### Phase 4: Start page, guides and polish
Goal: somebody who has never heard of the project understands it and can use and start it. Rough outline:
- Full start page: what the project is, sections, live numbers of the network, sources and their licences.
- Readable on phones: every page works at a width of 360 px.
- User guides, developer documentation, screenshots in the README.
- Measurements of speed on all pages, and fixes of what they show.

## Risks
- The globe is not smooth on integrated graphics: phase 1 measures it first. If it fails, we lower the resolution while the globe moves, then the glow, then the number of points from afar.
- OpenFreeMap has no guarantee and may stop: R3 requires a globe that is usable without it. The address of the tiles is a setting, and OpenFreeMap can be hosted by ourselves.
- The backend changes its answers without notice: answers are checked when read, and the tests use saved ones.
- History of several stations uses up the limit of the backend: our server remembers answers and waits when told to. If that is not enough, a key raises the limit to 600 requests a minute.
- Software rendering in automated tests says nothing about real speed: speed is measured by the user on the reference computer.

## Assumptions
- The repository is `ventus-ui` in the account `mitakaasaa`, public.
- Points are coloured by temperature by default.
- Data that is up to 2 minutes older than in the backend is fresh enough, as most stations report every 10 to 60 minutes.
- Up to 5 stations can be compared in one chart: more lines cannot be told apart.
- Units are fixed: °C, m/s, hPa, %, mm, m.
- Browsers: current versions of Firefox, Chrome, Edge and Safari.

Decisions and their reasons are in `.scrum/decisions.md`.
