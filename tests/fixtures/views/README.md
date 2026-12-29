# Views of the globe that were incomplete

`failing.json` has views in which MapLibre 6.23.1 left out map tiles that can be seen, as long as the globe had no tilt (`TILT` in `src/lib/globe/view.ts`), by the size of the window. They were found on 2026-12-29 among 5,001 views for each size: 5,000 made like those in `tests/browser/globe-views.browser.ts`, and the one from pull request #27. Those in which most was missing come first.

The failure comes from rounding errors, so every digit counts, and the size of the map too. With another height of the header other views fail.
