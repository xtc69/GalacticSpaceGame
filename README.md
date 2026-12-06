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
deployed client uses the same-origin API by default; a Pages deployment needs
the separately hosted backend URL for login and live game updates.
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
4. To run the web app and API together on port 4000, run `npm run build` and
   then `npm start` from the repository root. Open `http://localhost:4000`.
   Rebuild after changing client code. If the server is already running on
   port 4000, just build and refresh the page instead of starting another server.
5. For development with live client updates, run `npm run dev`. The Vite client
   normally runs at `http://localhost:5173` and proxies API and Socket.IO
   traffic to the server at `http://localhost:4000`. Leave `VITE_API_URL` unset
   in `client/.env` to use the proxy; setting it to an absolute URL bypasses the
   proxy and requires the server to allow the Vite origin.

### Playing from another PC on your local network

Build the client with `VITE_API_URL` unset or empty, and start the server as
described above. Find the host's IPv4 address with `ipconfig`, then open
`http://<host-ip>:4000/` on the other PC. Both PCs must be on the same trusted
network; allow TCP port 4000 through the host's firewall if needed. The
same-origin client uses that address for the API and live updates. Do not
expose this HTTP setup to the public internet: login credentials are not
encrypted. For public access, use a reachable HTTPS address instead.

## Account registration

New accounts require an email address but can play immediately without
confirming it. SMTP is not required for registration, and no account email is
sent. Existing accounts, including those previously awaiting confirmation, can
log in. Email addresses are not verified; SMTP settings are still needed for
emailed reports.

## Windows desktop app

The desktop app is an Electron shell around the same web app served by the Node
server. It does not bundle a second API or database: the browser and desktop app
share the server, accounts, and MySQL data.

1. Configure and start MySQL and the Node server as described above. Build the
   client once with `npm run build`, then start the server with `npm start`.
2. On Windows, run `npm run dist:win` to create the installer under `release/`.
3. Install and launch **Void Fleet Command**. By default, it connects to
   `http://localhost:4000`, the same origin used by the local web app.

To connect the desktop app to a server on another machine, set
`VOID_FLEET_SERVER_URL` to that server's web origin before launching the app.
The server must be reachable by both clients. Use HTTPS for connections beyond
a trusted local network.

The server initializes its tables and indexes at startup. It keeps player
accounts, fleets, movement/build state, combat reports, and market prices in
MySQL. Passwords are hashed; registration/login requests are rate-limited.
The login screen can save the username in the current browser and optionally
remember a login for 30 days using an HttpOnly, SameSite=Strict cookie signed
with HS256 (HMAC-SHA-256) using `JWT_SECRET` (at least 32 bytes; use a
cryptographically random value). Passwords are never stored in cookies or
browser storage. The remember-login cookie is marked Secure in production, so
public deployments must use HTTPS.
The login screen also links to the game's Discord community; it does not use
Discord for authentication.
`CLIENT_ORIGIN` accepts a comma-separated list of browser origins; same-origin
connections are also supported. Configure it for cross-origin deployments. The
server refuses to start without a sufficiently long `JWT_SECRET`.

## Live game updates

The server runs a non-overlapping one-second simulation tick. It completes
ships whose build timers have elapsed and resolves due ship movements, then
notifies the owning players over authenticated Socket.IO connections. Each
connection joins only its player's update room and disconnects when its token
expires. Market
prices are persisted and updated every five seconds. The tick does not run in
the browser or on the render-frame loop; updates are sent only after the
database transaction commits. Random demo combat events and local-only hazard
damage are disabled; PvP engagements are not automatically simulated.
The status bar shows the server process start date, unique authenticated accounts
currently connected (multiple tabs count once), the server clock, server day,
and game season. A server day lasts 15 game minutes; seasons last 30 server days
and cycle through Spring, Summer, Fall, and Winter. The shared calendar starts at
Day 1 in Spring when the server process starts or the world is reset, and is not
preserved across restarts. At the default 3× speed, a day takes 5 real minutes
and a season takes 2.5 real hours; changing game speed changes both rates.
System weather follows the shared season but has no farming mechanics yet.
The displayed server clock is shown in the viewer's local time zone.

The default configuration advances three game seconds per real second:
`GAME_TICK_INTERVAL_MS=1000` and `GAME_TIME_MULTIPLIER=3`. Admins can change
the shared game-time multiplier from the bottom status bar (1×, 2×, 3×, 5×,
or 10×); this changes game-time progression without increasing server tick
frequency. An existing `GAME_TIME_MULTIPLIER` setting overrides the default.
Tick-rate and multiplier settings must match across instances
connected to the same database.

Run one server instance until a shared Socket.IO adapter is configured for
multi-instance deployments. Keep the database and API on a private network
where possible, use TLS for public connections, and never trust client-sent
credits, ship stats, movement completion, or combat outcomes.

## Fleet Command and custom ship designs

The Inventory window includes account-owned equipment in an expandable grid.
Drag a laser cutter between a docked or idle ship's mining hardpoint and the
inventory, or use the provided buttons. Refits are saved on the server and
stop the cutter from mining while it is unequipped. Inventory equipment is
account storage, not ship cargo; cargo limits are not yet applied to items.
Player-to-player item transfers and PvP loot are not implemented: engagements
do not yet resolve ship destruction, and the starter cutter is protected.

After sign-in, the Command System opens over the persistent Fleet Command star
chart. Its **Overview** combines commander, homeworld mining, fleet, and market
status in compact tables. Click outside the window or on non-interactive content
below its title bar, press Escape, or use **Close** to return to the map. The
Command System sidebar button reopens or closes the window. Popup windows have
the same compact default size and can be moved and resized; existing saved
layouts are preserved. Escape closes the topmost open window or drawer, one at
a time. In the Research Tree, expand categories to inspect research branches,
their levels, prerequisites, and costs. The 2D star chart uses stable, randomized
server coordinates for systems and planets. The layout retains connected starting
scanner coverage and bounded planet spacing; new travel times and fuel costs use
those coordinates. On server startup, existing locations are migrated once;
active trips retain their original timing and fuel reservation. Unexplored systems appear as anonymous
gray signals, while results show only explored systems and surveyed planets
(plus your homeworld). The chart contains 4,800 systems: 3,600 outer systems
are seeded on startup around the original 1,200 without moving existing systems.
Zoom out to see the expanded chart, or pan to explore its edges.
Fleet scanning surveys the home system first and then the
nearest eligible system within scanning range, with discoveries saved per
account. Explored markers use weather colors (blue for clear skies); the map
legend explains the remaining colors. The right-hand **Map filters & results**
window combines map layers, name search, system type, planet type, mineral and
security filters with the matching systems or planets. In the galaxy index,
unexplored signals are hidden while filtering because their details are unknown;
planet filters must match the same known planet in a system. Select a system
to enter it or a planet to open its operations.
The mining field's scanned-rock list also filters rocks by mineral without
stopping active mining. The collapsible
**Mining** tab on the left shows your own presence and scanned rocks at the
selected ship's planet. Other players are hidden in Mining and on the map,
including in level 3+ systems. Alliances and groups are not implemented yet,
so no other player can currently be verified as an ally; player-contact scans
are unavailable rather than reporting a misleading empty result. System
exploration scans still work. Other field locations are not yet tracked. Planet mining statistics
remain in the planet operations window. Selecting a revealed planet opens a
command wheel with **Warp**, **Slow**, **Stop**, and **Details**. Details opens
the resizable operations popup with system and planet levels, security tier,
weather, mineral rarity, reserve, and build capacity. Its sections can be
selected separately; scroll or use the arrow keys to reach content that does
not fit in the window. Warp uses one fuel per
map-distance unit, rounded up; Slow takes twice as long and uses half the fuel,
rounded up. Ships must have enough fuel for the whole trip. Fuel is consumed
as travel progresses; Stop cancels the trip and immediately returns the ship to
its departure planet without restoring fuel already consumed. The fleet cards
show fuel levels (estimated while traveling). Existing ship fuel is unchanged;
new ships start with full tanks. Refuel docked ships at fuel factories through
the wallet. From the operations popup, **Open
planet mining view** opens a 2D view for that planet. The map navigation buttons
switch between the galaxy chart, last visited star system, planet operations, and
mines. Planet and mine shortcuts become available after selecting a known planet;
switching views does not move a ship. When the selected ship's arrival is confirmed
while viewing the map, the planet view opens automatically. Departing the
planet returns to the appropriate chart to follow the ship. At the ship's
planet, scan for ore and select a colored circle or a rock in the list to
inspect it. Fly to the rock before starting the laser cutter. Circle colors
identify the mineral type and the scanned-rock list shows a color key. The mining
overview's **Planets** tab opens the selected planet's operations window without
moving the ship. Rock positions are illustrative; distances and remaining ore come from
the server. Planet and rock markers gently pulse as a client-only visual effect;
their positions and travel calculations do not change. The effect is disabled
when reduced motion is requested. If a planet was scanned before the field expansion, use **Rescan for
additional rocks** to fill its new slots without replacing existing deposits.
Use the map's + and − buttons, configured zoom hotkeys, or mouse wheel to zoom;
the galaxy chart opens at 300%, centered on your selected ship (or homeworld),
and can zoom out to 50%. Individual system charts start at 100%.
Drag an empty area of the galaxy chart, system chart, or mining field to pan in
any direction, including at 100% zoom. Planet names appear when zoomed in
(or when a marker is hovered or focused). Discovered system names appear at a
closer zoom; unexplored signals remain unnamed. Planet names are generated
deterministically and stored on the server. Existing generic planet names are
updated on server startup along with tracked ship locations and active
destinations; custom names are preserved.
When a ship starts traveling, arrival details show its live ETA and estimated
local arrival time. The clock in the top status bar can set an alarm for confirmed arrival
or an advance warning; alarms follow game-speed changes and are saved in the
current tab across reloads. Keep that tab open for in-game alerts and, if browser
permission is granted, notifications. Advance warnings use an estimated ETA.
Your tracked ships and their route lines are displayed on the galaxy chart for
cross-system journeys and on the planet chart for journeys within a system.
The ship marker and fleet card show an estimated real-time countdown; the card
also shows the ship's engine rating. Estimates use the server's game-clock speed
and wait for server confirmation when the countdown reaches zero. Travel speeds
are unchanged and have not yet been tuned to a 30-minute target. Flights already
underway before movement timing was added and untracked destinations cannot be
animated.
The small ambient ships in a system are decorative and never represent real
players, locations, routes, or counts.
The field refreshes mining information and stops polling while the browser tab
is hidden. **Planet operations / PI** opens the existing construction controls;
PI worker gathering remains planned. New planet mineral
distribution is deterministic: higher-level planets in medium and hardcore
tiers have increased odds of rare deposits. The map reads surveyed minerals
from MySQL, so existing planet ores remain authoritative. Fleet and Scanner open
compact command-bar windows; Inventory is available from the bottom bar and
defaults to the `I` shortcut. Settings lets players remap command shortcuts and
reorder the hotbar. The Inventory window shows only the account item storage
grid; resource balances are available in the Wallet. While open, inventory
refreshes after account and fleet updates, with frequent events coalesced to
reduce requests.
Click outside most open game windows or drawers to dismiss them; inventory
remains open so equipment can be moved between windows.
The **Research Tree** has Economy, Fleet, and NPC & Alliance branches, with
five sequential levels per skill. One level can be researched at a time; it
finishes in real time even when the player is offline, independent of simulation
speed. Costs are paid upfront from wallet credits and Titanium, which can be
mined or bought through the market. Existing completed levels are preserved.

The initial balance profile uses 1, 3, 9, 30 and 60 real days per level, costing
2,500/10,000/30,000/100,000/250,000 credits and
100/400/1,500/6,000/15,000 Titanium respectively. For the current catalog,
the fastest 80% of available levels takes 658 days of uninterrupted research;
resource gathering, trading, travel and queue downtime add to that. This is a
starting target, not a validated two-year economy: market prices fluctuate and
the future systems and playtesting needed to calibrate income and travel are
not yet available. Adding skills also increases the total time.

Scanner range levels 1–3 remain available (levels 4–5 are planned); range is
8 ly initially, 18 ly after level 1, and 40 ly after level 2, with no further
increase at level 3 yet. Shared Knowledge increases activity XP by 10% per
completed level, rounded to the nearest whole point. Other research levels save
progress but their gameplay bonuses, including ship, alliance and NPC effects,
are not implemented yet. Ore types and research prerequisites are stored in
MySQL; mining skills and ore unlocks are not yet implemented.
To enable admin balance testing, set `ADMIN_USERNAMES` in the server
environment to a comma-separated list of account usernames. Admins can toggle
test mode in Settings, adjust a planet's ore reserve, and place or clear test
buildings on unclaimed worlds or their own planets. Test buildings on unclaimed
worlds are removed automatically when a player claims that planet. These
endpoints enforce the server-side allowlist regardless of client settings.
Fleet Command includes ship building, system scanning, engagements, and
mining-tool refits; the ship-design workspace is named Shipyard.
Ship blueprints are stored per player in `ship_designs`. Each blueprint
allocates up to 30 design points across hull size, engines, armor, weapons,
and cargo. The server derives dimensions,
combat/cargo ratings, speed, construction time, and cost from the selected
base class and component levels. Building a custom ship debits the derived
credit cost and snapshots its design dimensions and ratings on the ship.
Ship designs include a fuel-tank level, costing design points and providing
200 fuel capacity per level. Existing blueprints gain a level-5 tank and their
budget increases by five points. Engine rating adjusts server-side fleet travel time; larger hulls improve
capacity and durability at the cost of speed.

Owned planets have server-persisted building slots; a Colony Center can be
upgraded to level 2 to unlock the Liquid Extractor. Planet building is
currently free while credit prices are being defined. To mine, select a ship,
open a surveyed planet's operations window, and fly there. Open the planet
mining view, scan for ore, then select a rock on the field or in the rock list.
Fly a laser-cutter ship to the selected rock before mining. Accounts start with
a mining frigate. A selected rock produces one ore
every 10 game seconds without assigning workers; mining stops when the rock is
depleted and pauses while the ship is away or its cutter is unequipped. A
player can target one rock at a time. The mining field shows an
estimated countdown to the next inventory transfer and wait for server
confirmation before restarting the bar. Refining is not implemented yet.

Scans are saved per player. Rocks are shared and draw from the planet's finite
server-tracked reserve, so players deplete the same deposit. Each scanned planet
has up to 3, 5, or 7 randomly generated rocks per field, with distances up to
90 light-years from the planet. Existing rocks keep their reserves and are
assigned to fields by their persistent slots; rescanning adds missing slots
from the unallocated reserve. Fields can have fewer rocks when deposits are
depleted or the planet has insufficient ore. Depleted
rocks are replaced in the same field from unallocated reserve after 30 seconds
for Titanium, 2 minutes for Helium-3, 5 minutes for Crystals, or 15 minutes
for Dark matter, in game time. Replacement rocks appear in saved scans. Only
Titanium and Helium-3 can currently be mined; the other two require future
mining skills. The ship mines from the planet; separate travel to individual
rocks is not implemented. Rocks use their planet's existing primary ore. The
Mining map layer can be toggled; Spying and Planetary interaction are planned
layers.
The market also lists Aetherite, Cindrium, Luminite, Vesperite, and Voidstone
at provisional prices. These five ores can be traded but are not yet generated
by mining.
A laser cutter can be equipped from account storage or removed from the selected
ship's equipment slots while docked or idle. Weapon and utility slots are
reserved for future items.
A collapsible galaxy overview and alert area stays available across dashboard
pages; the discovered star chart is integrated into Fleet Command rather than
being a separate navigation tab.

Command Center level is driven by account XP. Mining output, first-time system
exploration, construction, research, ship/fleet actions, and completed travel
award XP; the account level increases at cumulative XP thresholds. New
accounts start with zero credits. Admins can restart the shared game world
from the bottom status bar or Settings after confirmation; this resets all
accounts to zero credits and restores homeworlds
and starting ships while retaining login accounts. The operation resets the
simulation day and turn counter without changing the server process start time
or uptime.

GitHub Actions runs the client build and lint plus server checks for pull requests,
including pull requests from forks. The validation workflow requires no
repository secrets, so forks can verify patches before they are merged.
