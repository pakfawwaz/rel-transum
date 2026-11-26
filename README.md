# Rel Transum — Yogyakarta

A rail and public transport builder that runs on Yogyakarta's real street and rail network
(OpenStreetMap). You set bus and angkot routes along real roads, which respect one-way streets.
You run trains on the existing tracks, and you build new rail and stations. At-grade construction
means demolishing (*gusur*) the buildings in the way.

## Play locally
```
powershell -ExecutionPolicy Bypass -File serve.ps1
```
Then open http://localhost:8791. On Heroku, `server.js` serves the same files gzipped.

## Map data
- `tools/fetch-osm.ps1` downloads roads, rail, rivers, buildings, POIs and place names from Overpass into `raw/`. The `raw/` folder is git-ignored.
- `tools/build-data.ps1` packs them into `data/yogyakarta.json`. Coordinates are converted to local metres.

To add another city, change the bbox in both scripts and the data file name in `js/main.js`.

## Code
| file | role |
|---|---|
| `js/world.js` | road graph (A*), rail graph (mutable), buildings and the demolition index, demand cells |
| `js/sim.js` | vehicles, lines, transit assignment (gravity + logit vs motorcycle), daily economy |
| `js/build.js` | new rail (at-grade, elevated, tunnel), stations, reactivation, replaying the save |
| `js/render.js` | canvas map: cached base layer plus lines, vehicles and tool previews |
| `js/tools.js` | mouse and keyboard tools |
| `js/ui.js` | top bar and side panels |

Map © OpenStreetMap contributors, ODbL.
