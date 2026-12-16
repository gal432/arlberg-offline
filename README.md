# Arlberg Offline

Unofficial 3D map of the Ski Arlberg area with lift and run navigation. Installs as a web app and works without a connection.

| Command | What it does |
|---|---|
| `npm run fetch` | Download OpenStreetMap data and elevation tiles into `raw/` |
| `npm run data` | Build the network, terrain and ground image in `public/data/` |
| `npm test` | Check routing on real trips |
| `npm run build` | Build the app into `dist/` (any static HTTPS host works) |
| `npm run serve` | Serve `dist/` at http://localhost:8123 |
| `sh tools/publish.sh` | Build and publish to GitHub Pages |

Delete files in `raw/` to refresh them. The app does not know live lift, run or avalanche status.

Map data © OpenStreetMap contributors (ODbL). Terrain: Terrain Tiles on AWS.
