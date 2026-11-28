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

## Receipts, statements and receiver messages

- **Receiver messages**: the booking form takes an optional receiver name, mobile and email. The receiver gets the live
  tracking link by text/email when the driver picks up, a message if the ETA moves past the delivery window, and one
  when the truck is about 15 minutes away. Each is sent at most once per delivery; the store and broker see what was
  sent in the delivery drawer. Needs Twilio (texts) and/or SMTP (email) in `.env`.
- **Delivery receipt (PDF)**: `GET /api/shipments/:id/receipt.pdf` once delivered: route, times, driver, GPS of the
  proof photos, the photos, the signature and the history. Download it from the delivery drawer; it is also attached
  to the store's "delivered" email.
- **Driver pay statements (PDF)**: `GET /api/money/statement.pdf?week=YYYY-MM-DD` (driver: own; broker: add
  `&driver=<id>`). From the driver's My pay page and the broker's Money page. Every Monday from 7am (Calgary time)
  the broker app emails each driver who delivered last week their statement (once per week, see `statement_runs`).

## Backups

`npm run backup` (and every `BACKUP_HOURS` while running) saves a consistent copy of the database and new photos to
`BACKUP_DIR`. On Render that is the same disk as the database, so also set `BACKUP_S3_*` (see `.env.example`):
each backup is then gzipped and uploaded to S3, Cloudflare R2 or Backblaze B2, photos and driver documents are
uploaded once each, and the newest `BACKUP_OFFSITE_KEEP` database copies are kept. If an upload fails, brokers get an
alert in the app. To restore from off-site: download a `db/yyc-*.db.gz`, `gunzip` it, and use `npm run restore`.

## Tests

`npm test` runs the workflow rules, the off-site backup (against a fake S3 server), and an end-to-end run that starts
the three apps on a throwaway database and takes one delivery from request to delivered. GitHub Actions runs it on
every push (`.github/workflows/test.yml`). Tests never send real email or texts.

## Driver phone app (background GPS)

A web page stops sending GPS when the phone is locked. `mobile/driver/` wraps the driver app in a native shell
(Capacitor) with a background-location plugin, so tracking continues with the screen off, still only during an
active job. It loads the live driver site, so web changes need no app update. See `mobile/driver/README.md`.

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

## Run locally with Docker Compose

Use Docker Compose 2.24 or newer. Stop any YYC processes currently using your
local database before starting the container. Run these commands from the
project directory:

```sh
mkdir -p data
export YYC_UID="$(id -u)" YYC_GID="$(id -g)"
docker compose up -d --build
docker compose ps
```

| App | Local URL |
|---|---|
| Store | http://store.localhost:10000 |
| Driver | http://driver.localhost:10000 |
| Broker | http://broker.localhost:10000 |

The container uses the existing `data/yyc.db`, `data/uploads/`, and
`data/backups/`. Startup applies pending migrations. For an empty demo database,
run `docker compose exec yyc npm run seed` after the service is healthy.
An existing `.env` is optional. Compose supplies the local ports, URLs and
storage paths. Set `YYC_PORT` if port 10000 is in use.

Use `docker compose logs -f yyc` to view logs and `docker compose down`
to stop the stack. The local URLs work on the computer running Docker.
Use the Render HTTPS Driver URL for GPS tests from a separate phone.
