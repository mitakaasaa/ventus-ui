# The network as it was on 2026-12-29

Real answers of the live backend, ventus-meteo, read on 2026-12-29 from `https://ventus-meteo.duckdns.org`. Tests use them instead of calling the service.

Each file is one answer, compressed with `gzip -9 -n`.

| Files | Address | Contents |
|---|---|---|
| `stations-00.json.gz` to `stations-18.json.gz` | `/v1/stations?limit=1000` | 19 pages with 18,720 stations |
| `current-00.json.gz` to `current-16.json.gz` | `/v1/current?limit=1000` | 17 pages with the current measurements of 16,633 stations |
| `sources.json.gz` | `/v1/sources` | the weather services and their terms |
| `openapi.json.gz` | `/openapi.json` | the contract of ventus-meteo |

The pages are numbered in the order of the paging: `next_after` of one page is the `after` parameter of the request for the next one.

## Rights to the data

The stations, the measurements and the descriptions of the sources are third-party data. The measurements belong to the weather services named in `sources.json.gz`, each under its own terms: see the fields `attribution.license` and `attribution.notice`. This data is **not** covered by the MIT and Apache licences of this repository.

`openapi.json.gz` is the contract of ventus-meteo: it describes what the answers mean.

## Do not edit

The files are not edited by hand. A test that needs broken data changes a copy in memory.
