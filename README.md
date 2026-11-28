# GalacticSpaceGame

## GitHub Pages preview

The client can be deployed to GitHub Pages. The API, MySQL database, and
Socket.IO server must be hosted separately; Pages only serves the built client.

1. Deploy the `server` to a host that supports Node.js, HTTPS, and WebSockets.
   Configure its MySQL connection variables (`MYSQL_HOST`, `MYSQL_PORT`,
   `MYSQL_USER`, `MYSQL_PASSWORD`, and `MYSQL_DATABASE`) and set
   `CLIENT_ORIGIN` to `https://xtc69.github.io`.
2. In this repository, open **Settings → Secrets and variables → Actions →
   Variables** and add `VITE_API_URL` with the public HTTPS base URL of that
   server (for example, `https://your-api.example.com`, with no trailing slash).
   This URL is public client configuration, not a secret.
3. Open **Settings → Pages** and set the build and deployment source to
   **GitHub Actions**.
4. Push to `main`, or run **Deploy client to GitHub Pages** from the Actions tab.
   The site will be published at `https://xtc69.github.io/GalacticSpaceGame/`.

The workflow checks that `VITE_API_URL` is configured before building. The
client defaults to `http://localhost:4000` only for local development; a deployed
site needs the separately hosted backend for login and live game updates.
After deployment, open the HTTPS site in Chrome on Android, then choose
**Install app** or **Add to Home screen** from the browser menu. The installed
app still needs an internet connection and the separately hosted API/database
for accounts and live game state; offline mode only provides the cached app
shell.

## Local development

1. Create a MySQL database and a dedicated application user. Do not use the
   MySQL root account for the game server. The user needs permissions on that
   database to create/update the app's tables and read/write game data.
2. Copy `server/.env.example` to `server/.env` and set the database credentials
   and a unique random `JWT_SECRET` of at least 32 bytes (generate one with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`).
   Keep `.env` private and out of source control. Set `MYSQL_SSL=true` when the
   database provider requires TLS.
3. Install dependencies from the repository root with `npm run install:all`.
4. Start both applications with `npm run dev`. The client runs at
   `http://localhost:5173` and the API at `http://localhost:4000`.

The server initializes its tables and indexes at startup. It keeps player
accounts, fleets, movement/build state, combat reports, and market prices in
MySQL. Passwords are hashed; registration/login requests are rate-limited.
The login screen can save the username in the current browser and optionally
remember a login for 30 days using an HttpOnly, SameSite=Strict cookie signed
with HS256 (HMAC-SHA-256) using `JWT_SECRET` (at least 32 bytes; use a
cryptographically random value). Passwords are never stored in cookies or
browser storage. The remember-login cookie is marked Secure in production, so
public deployments must use HTTPS.
Configure `CLIENT_ORIGIN` to the exact browser origin in deployment. The
server refuses to start without a sufficiently long `JWT_SECRET`.

## Live game updates

The server runs a non-overlapping one-second simulation tick. It completes
ships whose build timers have elapsed and resolves due ship movements, then
notifies the owning players over authenticated Socket.IO connections. Market
prices are persisted and updated every five seconds. The tick does not run in
the browser or on the render-frame loop; updates are sent only after the
database transaction commits. Random demo combat events and local-only hazard
damage are disabled; PvP engagements are not automatically simulated.
The compact server status bar shows the server clock, server day, and completed
24-hour turns. Day 1 begins when the server process starts; the completed-turn
count increases once per 24 real-world hours and resets when the process
restarts. The displayed server clock is shown in the viewer's local time zone.

Configure `GAME_TICK_INTERVAL_MS` (default `1000`) to change how often
the server advances the simulation, and `GAME_TIME_MULTIPLIER` (default `1`)
to change how much game time advances per real second. For example, `2` means
build, travel, and market timers advance twice as fast as real time. Tick-rate
and multiplier settings must match across instances connected to the same
database.

Run one server instance until a shared Socket.IO adapter is configured for
multi-instance deployments. Keep the database and API on a private network
where possible, use TLS for public connections, and never trust client-sent
credits, ship stats, movement completion, or combat outcomes.

## Command System and custom ship designs

The Command System is the main operations workspace; open the galaxy map from
its navigation controls. Ship blueprints are stored per player in
`ship_designs`. Each blueprint allocates up to 30 design points across hull
size, engines, armor, weapons, and cargo. The server derives dimensions,
combat/cargo ratings, speed, construction time, and cost from the selected
base class and component levels. Building a custom ship debits the derived
credit cost and snapshots its design dimensions and ratings on the ship.
Engine rating adjusts server-side fleet travel time; larger hulls improve
capacity and durability at the cost of speed.

Selecting a planet opens its operations panel. Mining uses the planet's
server-tracked finite ore reserve and requires a laser-cutter ship docked at
the site; dispatch an available cutter from the Mining tab, then assign
workers after arrival. Production is one ore per worker every 10 game seconds
and stops automatically when the deposit is exhausted. A collapsible galaxy
overview and alert area stays available across dashboard pages and links back
to the full galaxy map.
