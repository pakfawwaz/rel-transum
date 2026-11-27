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
The game loads `data/diy.json` (meta) + `data/diy.bin` (typed arrays): all of DI Yogyakarta plus the Klaten–Solo
part of the box, with ~225k roads and ~1.87M buildings. `?map=yogyakarta` loads the older city-only file.

1. `tools/fetch-osm.ps1` (city) and `tools/fetch-diy.ps1 -Worker 0|1|2` (region, 3 parallel workers, tiles split
   automatically when Overpass times out) download into `raw/`, which is git-ignored.
2. Run `serve.ps1`, open http://localhost:8791/tools/build.html and press *Build*. It merges and de-duplicates
   the raw files, simplifies road geometry (2 m), quantises coordinates to 1.5 m, and saves `data/diy.*`
   through the dev-only PUT endpoint of `serve.ps1`.

Saves remember the map projection and data build. On load, they are moved into the current map's
coordinates, and bus stops are re-attached to the rebuilt road graph.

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
