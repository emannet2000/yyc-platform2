# YYC Brokers — three apps, one shared database

Each role has its own app: its own server process, port, login, API and screens.
The three apps share one SQLite database (`data/yyc.db`), which is how a shipment moves
from the store owner, to the YYC broker, to the driver.

| App | Folder | URL | Who signs in | Sign-up |
|---|---|---|---|---|
| Store owner | `store-app/` | http://localhost:3001 | `store` users | Yes |
| Driver (trucker) | `driver-app/` | http://localhost:3002 | `driver` users | Yes (needs broker approval) |
| YYC broker | `broker-app/` | http://localhost:3003 | `broker` users | No — created by YYC operations |

A token from one app is rejected by the others (each app signs with its own secret and only
accepts its own role), and each app only exposes the endpoints its role needs.

## Run

```bash
npm install
npm run migrate
npm run seed          # demo accounts, password: demopassword
npm start             # starts all three apps

# or one at a time:
npm run start:store   # :3001
npm run start:driver  # :3002
npm run start:broker  # :3003
```

Demo accounts (password `demopassword`): `store@example.com`, `driver@example.com`, `broker@example.com`.

Environment variables: `DB_PATH` (default `data/yyc.db`), `PORT` (overrides an app's port),
`STORE_JWT_SECRET` / `DRIVER_JWT_SECRET` / `BROKER_JWT_SECRET` (set these for anything beyond local dev),
`UPLOAD_DIR` (photos, default `data/uploads`), `GEOCODER_URL` / `ROUTER_URL` (map services, default OpenStreetMap
Nominatim + OSRM), `GEO_OFFLINE=1` (no outside map calls: straight-line routes, ETA at 50 km/h),
`TILE_URL` / `TILE_ATTRIBUTION` / `TILE_MAX_ZOOM` (map tiles; default OpenStreetMap — see the maps note below).

## Maps, GPS, ETA and photos

- **Real GPS**: while a driver has an active job (Assigned / In transit), the driver app sends the phone's
  location (`POST /api/tracking/position`) every ~10 s or 40 m, plus every 30 s when parked. Outside a job it is
  refused, so drivers are never tracked off the clock. Browsers only allow location on **https://** (or localhost),
  and a web page stops sending when the phone is locked; background tracking would need a native app.
- **Storage**: points in `tracking_snapshots` (linked to the shipment), addresses/route on `shipments`,
  lookups cached in `geo_cache` / `route_cache`.
- **Read a location**: `GET /api/tracking/:id` returns pickup + destination pins, the planned road route, the driver
  position, the path driven and the ETA (road route from the truck to the next stop). `GET /api/tracking/fleet`
  (broker) returns every truck.
- **Live updates**: `GET /api/live` is an event stream (`position`, `shipment`). Maps move by themselves and
  screens refresh when someone else changes a delivery (not while you're typing).
- **Maps**: Leaflet + OpenStreetMap tiles, in the shipment drawer (all apps), the store's Track page, the driver's
  On the road page (with Navigate → Google Maps), the broker's Live dispatch (fleet), and the booking form
  (address pins the store can drag). For heavy production use, switch the tile/geocoder/router to a paid provider.
  OpenStreetMap's volunteer tile servers only allow light use and **block apps that send no referer** (the app
  previously did, via `Referrer-Policy: same-origin` — now `strict-origin-when-cross-origin`). If tiles still show
  "Access blocked", set `TILE_URL` to a provider you're allowed to use; the server passes it to the browser at
  `/api/map-config`.
- **Photos**: proof of pickup and proof of delivery are required photos, plus optional problem photos and extra
  photos. They're shrunk in the browser, stamped with the GPS position, stored under `data/uploads/`, and only
  served to signed-in users who can see that delivery (`GET /api/photos/:id`).
- **Demo without a phone**: in the broker app, open an in-transit delivery and click *Demo: move driver along route*.

## Layout

```
store-app/   server.js (which modules + actions this app exposes)   frontend/ (index.html, main.js, views/)
driver-app/  server.js                                               frontend/
broker-app/  server.js                                               frontend/
shared/
  backend/   createApp.js (starts one app), static.js, db/, migrations/, modules/
  frontend/  js/ (app.js start-up + routing, api/, actions.js, case.js, ui/), css/, assets/
  scripts/   migrate.js, seed.js
scripts/     start-all.js
data/        yyc.db
```

Each app serves its API under `/api` and the shared frontend code under `/shared/`.

## Backend modules (`shared/backend/modules/`)

Each module has `routes.js` (HTTP endpoints) and `service.js` (logic + database). Modules call
each other's services, never each other's routes. Each app's `server.js` picks which modules it uses.

| Module | Store app | Driver app | Broker app |
|---|---|---|---|
| `auth` — login, profile | login, register | login, register | login only |
| `shipments` — workflow (`policy.js`: who can do what) | create, `accept`, `cancel` | `accept-job`, `decline`, `pickup`, `deliver` | `quote`, `requote`, `offer` |
| `drivers` — approval | — | — | list, approve |
| `events` — history log | ✓ | ✓ | ✓ |
| `quotes` — quote history | price only | rate only | both |
| `issues` — problems | report | report | report, resolve |
| `tracking` — GPS, route, ETA | read | read + send own GPS | read + fleet + demo |
| `photos` — proof photos | ✓ | ✓ | ✓ |
| `geo` — address search | ✓ | — | ✓ |
| `live` — live updates | ✓ | ✓ | ✓ |

## Deploy on Render with Docker

Create a Render Blueprint from this repository and select the branch containing
`render.yaml`. It provisions one paid Docker web service with a 1 GB persistent
disk. All three apps share `/var/data/yyc.db` and `/var/data/uploads`.

- Supply two HTTPS origins for `DRIVER_PUBLIC_URL` and `BROKER_PUBLIC_URL`, such as
  `https://driver.yourdomain.com` and `https://broker.yourdomain.com`. Add both
  hostnames to the **same** Render service under **Custom Domains**, then follow
  Render's DNS instructions.
- Open the service's `onrender.com` URL for the store app. To use a custom store
  hostname, add it to the same service and set `STORE_PUBLIC_URL` to that origin.
- In the Render Shell, run `npm run create-broker -- you@example.com "Your Name"`
  to create the initial broker. Migrations run automatically at startup.
- Open the driver HTTPS URL on a phone and allow location access while testing an
  assigned or in-transit shipment.

To test the image locally:

```sh
docker build -t yyc-platform2 .
docker run --rm --name yyc-platform2 -p 10000:10000 \
  --env-file .env -v yyc-data:/var/data yyc-platform2
```

For this local Docker test, use development settings or provide three JWT secrets
of at least 32 characters. Set each role's public URL to
`http://<role>.localhost:10000` in the local environment. Keep
`HTTPS_KEY` and `HTTPS_CERT` empty for this container. Render terminates HTTPS
before forwarding traffic to it.
