# Decisions

What was decided for this project, why, and what was not taken. Append-only: add entries with `record.sh`, never change them.

## D1: The globe is MapLibre GL JS with TypeScript, not Blood or an engine of our own
2026-12-29
Decided: MapLibre GL JS with globe projection and our own style, on vector tiles of OpenFreeMap. By the user, on the product owner's recommendation.
Because: labels, borders and levels of detail are ready, and it need not draw while nothing moves. About 19,000 points are work for the graphics card, so WebAssembly would gain almost nothing.
Not taken: Blood - early pre-alpha, repository created on 2026-12-12, releases almost daily, no compatibility before 1.0. Our own WebGL engine - labels and levels of detail would have to be written, and the map would be coarse when zoomed in.
Reconsider: if phase 1 shows that it is not smooth on the reference computer. Blood may be tried for heavy computation, such as areas of colour between stations.

## D2: A small Bun server of ours stands between the browser and ventus-meteo
2026-12-29
Decided: the server is part of ventus-ui, keeps the whole network in memory and gives it to browsers compressed. By the user.
Because: ventus-meteo sends no CORS headers, and the whole network is 36 requests and 11.3 MB of JSON with a limit of 60 requests a minute (measured on 2026-12-29). MQTT is not reachable from a browser.
Not taken: changing ventus-meteo first - a sprint in another repository before any interface; the user wants it in the roadmap of ventus-meteo. Reading MQTT in our server - station status and delay come only over REST, so it would not replace polling.
Reconsider: when ventus-meteo has CORS, compression and a compact answer for the whole network.

## D3: Charts use uPlot for lines and our own SVG for the rest
2026-12-29
Decided: uPlot for lines over time; timelines and bars are our own SVG. By the product owner, the user asked for no heavy libraries.
Because: uPlot is 22 KB compressed and draws thousands of points on a canvas.
Not taken: general chart libraries - heavier than needed. Everything by ourselves - axes, zoom and cursor would have to be written again.
Reconsider: if a needed chart does not fit either way.

## D4: Sensor faults are shown as periods and their number, not as a count of bad values
2026-12-29
Decided: timelines and number of faults by kind for chosen stations, current faults for the network. By the user.
Because: ventus-meteo stores when a sensor was faulty (silent, stuck, spikes, implausible), not how many values were bad.
Not taken: an exact count - needs new storage and an endpoint in ventus-meteo.
Reconsider: if ventus-meteo starts to count them.

## D5: Restrained neon style, made for PCs, in English and Russian
2026-12-29
Decided: black background, thin glowing lines, at most two accent colours, animation only as a reaction. PCs first, readable on phones. By the user.
Because: tables and charts must stay readable, and the computer must not work while idle.
Not taken: scan lines, glitch effects and moving backgrounds - tiring and a constant load. Equal care for phones - much more work in every phase.
Reconsider: if most users turn out to come from phones.

## D6: Tests run in Vitest under Bun, not in bun test
2026-12-29
Decided: Vitest for unit, component and browser tests, started with Bun. By the product owner, on the scrum master's proposal; the plan first named Bun as the test runner.
Because: Svelte components have to go through Vite before a test can use them, and Vitest shares the configuration of the site. It was tried with Bun 1.5.0 without Node.js. It is a development tool only: users do not load it.
Not taken: bun test - needs a compile step of our own for Svelte components.
Reconsider: if bun test supports Svelte components without extra code.

## D7: The grabbed globe follows the hand with a delay, like a heavy flywheel
2026-12-30
Decided: the variant `heavy` of #35 stays, with its speeds and times unchanged, and `direct` is removed. By the user on 2026-12-30, after trying both on the reference computer.
Because: speed and behaviour of the globe feel exactly right to the user, including the stop at the poles, about which they were asked and had no complaint.
Not taken: `direct`, which follows the hand exactly and has weight only after letting go. A growing resistance towards the poles.
Reconsider: if people find it hard to aim at a station with a globe that follows late.

## D8: The shader text of MapLibre is changed when the page runs, so that points are drawn at their exact place
2026-12-31
Decided: `src/lib/globe/exact-places.ts` replaces two calls of sine and cosine in the shader of MapLibre's globe (#39, PR #58). Proposed by the coder, accepted by the product owner on 2026-12-31.
Because: WebGL does not say how exact the sine of a graphics card is. On the Intel card of the reference computer the whole map was up to 7.5 pixels beside its calculated place at zoom levels 9 to 12, so the ring could mark a neighbour. With the change it is at most 0.14 pixels. If an update of MapLibre changes that text, a unit test fails and the map draws as before.
Not taken: the ring as a layer of the map - draws frames while the globe rests. An own WebGL layer or reading pixels back - load on every frame. A patched copy of the library - breaks at every update. The projection vertical-perspective - exact only from level 10, and changes the look.
Reconsider: when MapLibre calculates these places exactly itself, or when the unit test fails after an update.

## D9: The panel is a fixed part of the page, and a click fixes a station in it
2026-12-31
Decided: the panel is always there and only its content changes. Pointing shows a station as long as the mouse is on it, a click fixes it, and a fixed station does not change while others are pointed at. The panel is glass tinted with #696969. By the user on 2026-12-31, after trying the first version.
Because: the user wants the panel as part of the interface, not as something that opens. A fixed station can be read to the end.
Not taken: the last station stays after the mouse has left it - chosen by the user on 2026-12-30, replaced after the trial. Showing another station for a moment while one is fixed - the content would change more often. A solid #696969 - grey labels would have a contrast of 2.2 and orange signs 2.6, where 4.5 is needed.
Reconsider: when several stations are compared (phase 2).

## D10: A method of MapLibre is changed when the page runs, so that only whole names on the globe are drawn
2027-01-01
Decided: `src/lib/globe/whole-names.ts` adds one condition to `placeCollisionBox` of MapLibre (#45, PR #76): a name is drawn only if its whole box lies inside the edge of the globe. `fadeDuration` is 0, so all names are placed anew in every drawn frame. Proposed by the coder, accepted by the product owner on 2027-01-01.
Because: a name was seen through the globe for up to 0.6 seconds and reached beyond its edge, and no public way hides whole names cheaply. Placing in every frame costs about 1 ms of processor time per drawn frame (reference computer, saved tiles). If an update of MapLibre renames the method, the console shows an error, names are drawn as before, and the browser tests fail.
Not taken: cutting names at the edge - half names. Opacity by feature-state - calculates all boxes twice. A filter by distance-from-camera - does not know the width of a name. Keeping shown names while zooming - names would depend on the way to a view.
Reconsider: when the user measures worse frames, when MapLibre can do this itself, or when the tests fail after an update.
