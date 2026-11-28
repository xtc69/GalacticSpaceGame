import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api, fleetApi, type CombatEvent, type MarketEntry, type NearbyPlayer, type Ship } from "../api/client";
import { getSocket } from "../api/socket";
import { TopNav } from "../components/TopNav";
import { PlayerStatsPanel } from "../components/PlayerStatsPanel";
import { FleetDetail } from "../components/FleetDetail";
import { FleetManagement } from "../components/FleetManagement";
import { CombatLogPanel } from "../components/CombatLogPanel";
import { EconomyPanel } from "../components/EconomyPanel";
import { GalaxyMap } from "../components/GalaxyMap";
import { ShipDesigner } from "../components/ShipDesigner";
import { BalanceTelemetry } from "../components/BalanceTelemetry";
import { HomeworldBuild } from "../components/HomeworldBuild";
import { GalaxyOverviewDock } from "../components/GalaxyOverviewDock";
import { DEFAULT_MAP_HOTKEYS, type MapHotkeyAction, type MapHotkeys } from "../components/mapHotkeys";
import "./Dashboard.css";

const CONTENT_TABS = ["Fleet", "Combat Log", "Economy"];
const MAP_TIPS_STORAGE_KEY = "galactic-space-game-map-tips";
const HOTKEYS_STORAGE_KEY = "galactic-space-game-map-hotkeys";

const HOTKEY_GROUPS: Array<{ title: string; actions: Array<[MapHotkeyAction, string]> }> = [
  {
    title: "Map",
    actions: [
      ["panUp", "Pan up"], ["panDown", "Pan down"], ["panLeft", "Pan left"], ["panRight", "Pan right"],
      ["rotateLeft", "Rotate left"], ["rotateRight", "Rotate right"], ["zoomIn", "Zoom in"], ["zoomOut", "Zoom out"],
    ],
  },
  {
    title: "Fleet & flight",
    actions: [
      ["selectShip1", "Select ship 1"], ["selectShip2", "Select ship 2"], ["selectShip3", "Select ship 3"], ["selectShip4", "Select ship 4"],
      ["target", "Target next"], ["warp", "Move / warp"], ["fire", "Fire"],
      ["systemFlight", "Flight system"], ["systemMining", "Mining system"], ["systemCargo", "Cargo system"],
      ["systemInventory", "Inventory system"], ["systemDesign", "Design system"],
    ],
  },
];

function loadMapHotkeys(): MapHotkeys {
  const saved = localStorage.getItem(HOTKEYS_STORAGE_KEY);
  if (!saved) return DEFAULT_MAP_HOTKEYS;
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object") return DEFAULT_MAP_HOTKEYS;
    const result = { ...DEFAULT_MAP_HOTKEYS };
    const claimedKeys = new Set<string>();
    for (const group of HOTKEY_GROUPS) {
      for (const [action] of group.actions) {
        const value = (parsed as Record<string, unknown>)[action];
        if (typeof value !== "string" || !value || value.length > 20) return DEFAULT_MAP_HOTKEYS;
        const normalized = value.toLowerCase();
        if (["escape", "tab", "shift", "control", "alt", "meta"].includes(normalized) || claimedKeys.has(normalized)) {
          return DEFAULT_MAP_HOTKEYS;
        }
        result[action] = value;
        claimedKeys.add(normalized);
      }
    }
    return result;
  } catch {
    return DEFAULT_MAP_HOTKEYS;
  }
}

function formatHotkey(key: string) {
  if (key === " ") return "Space";
  return key.replace(/^arrow/i, "").replace(/^escape$/i, "Esc");
}

export function Dashboard() {
  const { token, player } = useAuth();
  const [activeTab, setActiveTab] = useState("Command System");
  const [commandView, setCommandView] = useState<"homeworld" | "bridge" | "galaxy" | "design" | "telemetry">("homeworld");
  const [contentTab, setContentTab] = useState("Fleet");
  const [ships, setShips] = useState<Ship[]>([]);
  const [nearbyPlayers, setNearbyPlayers] = useState<NearbyPlayer[]>([]);
  const [nearbyPlayersError, setNearbyPlayersError] = useState<string | null>(null);
  const [selectedShipId, setSelectedShipId] = useState<string | null>(null);
  const [statsPanelOpen, setStatsPanelOpen] = useState(true);
  const [combatLog, setCombatLog] = useState<CombatEvent[]>([]);
  const [market, setMarket] = useState<MarketEntry[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hotkeys, setHotkeys] = useState<MapHotkeys>(loadMapHotkeys);
  const [capturingHotkey, setCapturingHotkey] = useState<MapHotkeyAction | null>(null);
  const [hotkeyMessage, setHotkeyMessage] = useState("");
  const [commandDeckHost, setCommandDeckHost] = useState<HTMLDivElement | null>(null);
  const [showMapTips, setShowMapTips] = useState(
    () => localStorage.getItem(MAP_TIPS_STORAGE_KEY) !== "false",
  );

  useEffect(() => {
    localStorage.setItem(MAP_TIPS_STORAGE_KEY, String(showMapTips));
  }, [showMapTips]);

  useEffect(() => {
    localStorage.setItem(HOTKEYS_STORAGE_KEY, JSON.stringify(hotkeys));
  }, [hotkeys]);

  useEffect(() => {
    if (!capturingHotkey) return;
    function captureKey(event: KeyboardEvent) {
      const action = capturingHotkey;
      if (!action) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setCapturingHotkey(null);
        setHotkeyMessage("Key change cancelled.");
        return;
      }
      if (
        event.key === "Tab" ||
        ["Shift", "Control", "Alt", "Meta"].includes(event.key) ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      ) return;
      event.preventDefault();
      const value = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
      const conflict = HOTKEY_GROUPS.flatMap((group) => group.actions)
        .find(([candidate]) => candidate !== action && hotkeys[candidate].toLowerCase() === value.toLowerCase());
      if (conflict) {
        setHotkeyMessage(`${value} is already assigned to ${conflict[1]}. Choose another key.`);
        return;
      }
      setHotkeys((current) => ({ ...current, [action]: value }));
      setCapturingHotkey(null);
      setHotkeyMessage(`${value} assigned.`);
    }
    window.addEventListener("keydown", captureKey);
    return () => window.removeEventListener("keydown", captureKey);
  }, [capturingHotkey, hotkeys]);

  const loadData = useCallback(async () => {
    if (!token) return;
    const [fleet, log, econ] = await Promise.all([
      api.fleet(token),
      api.combatLog(token),
      api.economy(token),
    ]);
    setShips(fleet);
    setCombatLog(log);
    setMarket(econ);
    setSelectedShipId((prev) => prev ?? fleet[0]?.id ?? null);
  }, [token]);

  const scanNearbyThreats = useCallback(async () => {
    if (!token) throw new Error("You must be signed in to scan nearby ships.");
    try {
      const { nearbyPlayers: contacts } = await fleetApi.nearby(token);
      setNearbyPlayers(contacts);
      setNearbyPlayersError(null);
      return contacts;
    } catch (error) {
      setNearbyPlayersError("Unable to load nearby contacts.");
      throw error;
    }
  }, [token]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    fleetApi.nearby(token)
      .then(({ nearbyPlayers: contacts }) => {
        if (cancelled) return;
        setNearbyPlayers(contacts);
        setNearbyPlayersError(null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error("Failed to scan nearby ship contacts:", error);
        setNearbyPlayersError("Unable to load nearby contacts.");
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onEconomy = (data: MarketEntry[]) => setMarket(data);
    const onCombat = (event: CombatEvent) => setCombatLog((prev) => [event, ...prev].slice(0, 20));
    socket.on("economy:update", onEconomy);
    socket.on("combat:update", onCombat);
    return () => {
      socket.off("economy:update", onEconomy);
      socket.off("combat:update", onCombat);
    };
  }, [ships]);

  const selectedShip = ships.find((s) => s.id === selectedShipId) ?? null;

  return (
    <div className="dashboard">
      <TopNav
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          if (tab === "Command System") setCommandView("homeworld");
        }}
        onSettings={() => setSettingsOpen(true)}
      />
      <div className={`dashboard__body ${statsPanelOpen ? "dashboard__body--stats-open" : ""}`}>
        {activeTab === "Fleet" ? (
          <main className="dashboard__main dashboard__main--full">
            <FleetManagement />
          </main>
        ) : activeTab === "Command System" && commandView !== "galaxy" ? (
          <main className="command-system">
            <header className="command-system__header">
              <div>
                <span className="command-system__eyebrow">Fleet operations / homeworld</span>
                <h1>Command System</h1>
                <p>Manage your starting planet, mining operation, and fleet.</p>
              </div>
              <nav className="command-system__nav" aria-label="Command System views">
                <button className={commandView === "homeworld" ? "command-system__nav-button command-system__nav-button--active" : "command-system__nav-button"} onClick={() => setCommandView("homeworld")}>Build</button>
                <button className={commandView === "bridge" ? "command-system__nav-button command-system__nav-button--active" : "command-system__nav-button"} onClick={() => setCommandView("bridge")}>Bridge</button>
                <button className="command-system__nav-button" onClick={() => setCommandView("galaxy")}>Galaxy map</button>
                <button className={commandView === "design" ? "command-system__nav-button command-system__nav-button--active" : "command-system__nav-button"} onClick={() => setCommandView("design")}>Ship designer</button>
                <button className={commandView === "telemetry" ? "command-system__nav-button command-system__nav-button--active" : "command-system__nav-button"} onClick={() => setCommandView("telemetry")}>Telemetry</button>
              </nav>
            </header>
            {commandView === "homeworld" ? (
              <HomeworldBuild
                homePlanet={player?.homePlanet ?? null}
                onOpenGalaxy={() => setCommandView("galaxy")}
                onScanThreats={scanNearbyThreats}
              />
            ) : commandView === "design" ? (
              <ShipDesigner onFleetUpdated={loadData} />
            ) : commandView === "telemetry" ? (
              <BalanceTelemetry market={market} ships={ships} />
            ) : commandView === "bridge" ? (
              <div className="command-system__bridge">
                <section className="command-system__summary">
                  <article><span>Fleet strength</span><strong>{ships.length} ships</strong><small>{selectedShip?.name ?? "No active vessel selected"}</small></article>
                  <article><span>Commander</span><strong>{player?.username ?? "Unavailable"}</strong><small>{player?.rank ?? "Rank unavailable"} · Level {player?.level ?? "--"}</small></article>
                  <article><span>Resources</span><strong>{player?.credits.toLocaleString() ?? "--"} credits</strong><small>Server simulation running</small></article>
                </section>
                <section className="command-system__welcome">
                  <div className="command-system__welcome-copy">
                    <span className="command-system__eyebrow">The frontier is yours to shape</span>
                    <h2>Build a fleet.<br />Find your place in the galaxy.</h2>
                    <p>Explore new systems, shape ships to your strategy, and grow your operation one decision at a time.</p>
                    <div className="command-system__welcome-actions">
                      <button type="button" onClick={() => setCommandView("galaxy")}>Enter the galaxy <span aria-hidden="true">→</span></button>
                      <span>{ships.length} active {ships.length === 1 ? "ship" : "ships"} · {player?.credits.toLocaleString() ?? "--"} credits</span>
                    </div>
                  </div>
                  <button type="button" className="command-system__map-preview" onClick={() => setCommandView("galaxy")} aria-label="Open the full galaxy map">
                    <div className="command-system__map-preview-top"><span>LIVE SECTOR SCAN</span><strong>01 / FRONTIER</strong></div>
                    <svg viewBox="0 0 640 300" role="img" aria-label="Preview of connected star systems">
                      <defs>
                        <radialGradient id="preview-nebula">
                          <stop offset="0" stopColor="#2fb5b4" stopOpacity=".28" />
                          <stop offset="1" stopColor="#2fb5b4" stopOpacity="0" />
                        </radialGradient>
                        <linearGradient id="preview-line">
                          <stop offset="0" stopColor="#76d9d2" stopOpacity=".15" />
                          <stop offset=".5" stopColor="#76d9d2" stopOpacity=".8" />
                          <stop offset="1" stopColor="#76d9d2" stopOpacity=".15" />
                        </linearGradient>
                      </defs>
                      <ellipse cx="330" cy="145" rx="255" ry="125" fill="url(#preview-nebula)" />
                      <g className="command-system__preview-routes">
                        <path d="M68 204 160 132 252 183 333 92 421 143 543 75" />
                        <path d="m160 132 24 99 149-139 67 115 143 18" />
                        <path d="m252 183 88 92 80-68 103 18" />
                      </g>
                      <g className="command-system__preview-stars">
                        <circle cx="68" cy="204" r="4" /><circle cx="160" cy="132" r="5" />
                        <circle cx="184" cy="231" r="3" /><circle cx="252" cy="183" r="4" />
                        <circle cx="340" cy="275" r="3" /><circle cx="333" cy="92" r="6" />
                        <circle cx="421" cy="143" r="4" /><circle cx="488" cy="258" r="3" />
                        <circle cx="543" cy="75" r="4" /><circle cx="564" cy="161" r="3" />
                      </g>
                      <circle className="command-system__preview-home" cx="333" cy="92" r="12" />
                      <text x="350" y="88">HOME SECTOR</text>
                    </svg>
                    <div className="command-system__map-preview-bottom">
                      <span><i /> {player?.homePlanet?.galaxyName ?? "Orion sector"}</span>
                      <strong>Open star chart ↗</strong>
                    </div>
                  </button>
                </section>
                <section className="command-system__actions">
                  <button type="button" onClick={() => setCommandView("design")}>
                    <span>01 / ENGINEERING</span><strong>Ship designer</strong><small>Shape hull size, engines, armor, weapons, and cargo to your strategy.</small>
                  </button>
                  <button type="button" onClick={() => setActiveTab("Fleet")}>
                    <span>02 / FLEET</span><strong>Fleet operations</strong><small>Review active vessels, mining assignments, and contacts.</small>
                  </button>
                  <button type="button" onClick={() => setCommandView("telemetry")}>
                    <span>03 / BALANCE</span><strong>Game telemetry</strong><small>Compare mining output, market quotes, and ship design tradeoffs.</small>
                  </button>
                </section>
                <section className="command-system__hotkeys">
                  <div><strong>Navigation hotkeys</strong><button type="button" onClick={() => setSettingsOpen(true)}>Configure in Settings</button></div>
                  <span><kbd>{hotkeys.panUp}/{hotkeys.panDown}/{hotkeys.panLeft}/{hotkeys.panRight}</kbd> Pan</span>
                  <span><kbd>{hotkeys.rotateLeft}/{hotkeys.rotateRight}</kbd> Rotate</span>
                  <span><kbd>{hotkeys.zoomIn}/{hotkeys.zoomOut}</kbd> Zoom</span>
                  <span><kbd>{hotkeys.target}</kbd> Target</span>
                  <span><kbd>{hotkeys.warp}</kbd> Move ship</span>
                  <span><kbd>{hotkeys.fire}</kbd> Fire</span>
                  <span><kbd>{hotkeys.systemFlight}</kbd> Flight</span>
                  <span><kbd>{hotkeys.systemMining}</kbd> Mining</span>
                  <span><kbd>{hotkeys.systemCargo}</kbd> Cargo</span>
                  <span><kbd>{hotkeys.systemInventory}</kbd> Inventory</span>
                  <span><kbd>{hotkeys.systemDesign}</kbd> Design</span>
                </section>
              </div>
            ) : null}
          </main>
        ) : (
          <>
            {activeTab === "Command System" && (
              <div className="command-system__galaxy-shell">
                <GalaxyMap
                  ships={ships}
                  selectedShipId={selectedShipId}
                  onSelectShip={setSelectedShipId}
                  onScanThreats={scanNearbyThreats}
                  hotkeys={hotkeys}
                  commandDeckHost={null}
                  player={player}
                  homePlanet={player?.homePlanet ?? null}
                  token={token}
                  onFleetUpdated={loadData}
                  controlsEnabled
                  showControlsTips={showMapTips}
                />
                <button type="button" className="command-system__map-back" onClick={() => setCommandView("bridge")}>Command System</button>
              </div>
            )}
            {activeTab !== "Command System" && <>
              <GalaxyMap
                ships={ships}
                selectedShipId={selectedShipId}
                onSelectShip={setSelectedShipId}
                onScanThreats={scanNearbyThreats}
                hotkeys={hotkeys}
                commandDeckHost={commandDeckHost}
                player={player}
                homePlanet={player?.homePlanet ?? null}
                token={token}
                onFleetUpdated={loadData}
                controlsEnabled={false}
                showControlsTips={showMapTips}
              />

              <main className="dashboard__main dashboard__main--overlay">
                <div className="dashboard__window-bar">
                  <span><i className="dashboard__window-indicator" /> COMMAND SYSTEM</span>
                  <strong>{contentTab.toUpperCase()}</strong>
                  <span className="dashboard__window-live">LIVE</span>
                </div>
                <div className="dashboard__content-tabs">
                  {CONTENT_TABS.map((tab) => (
                    <button
                      key={tab}
                      className={`dashboard__content-tab ${contentTab === tab ? "dashboard__content-tab--active" : ""}`}
                      onClick={() => setContentTab(tab)}
                    >
                      {tab}
                    </button>
                  ))}
                </div>

                {contentTab === "Fleet" && <FleetDetail ship={selectedShip} />}
                {contentTab === "Combat Log" && <CombatLogPanel events={combatLog} />}
                {contentTab === "Economy" && <EconomyPanel market={market} />}
                <div className="dashboard__command-slot" ref={setCommandDeckHost} />
              </main>

              <PlayerStatsPanel
                player={player}
                ships={ships}
                nearbyPlayers={nearbyPlayers}
                nearbyPlayersError={nearbyPlayersError}
                selectedShip={selectedShip}
                onSelectShip={setSelectedShipId}
                onExpandedChange={setStatsPanelOpen}
              />
            </>}
            {activeTab === "Command System" && (
              <PlayerStatsPanel
                player={player}
                ships={ships}
                nearbyPlayers={nearbyPlayers}
                nearbyPlayersError={nearbyPlayersError}
                selectedShip={selectedShip}
                onSelectShip={setSelectedShipId}
                onExpandedChange={setStatsPanelOpen}
              />
            )}
          </>
        )}
      </div>
      <GalaxyOverviewDock
        homePlanet={player?.homePlanet ?? null}
        combatEvents={combatLog}
        contactCount={nearbyPlayers.length}
        contactError={nearbyPlayersError}
        onOpenGalaxy={() => {
          setActiveTab("Command System");
          setCommandView("galaxy");
        }}
      />
      {settingsOpen && (
        <div className="settings-backdrop" onClick={() => setSettingsOpen(false)}>
          <section className="settings-panel" onClick={(event) => event.stopPropagation()}>
            <button className="settings-panel__close" onClick={() => setSettingsOpen(false)} aria-label="Close settings">x</button>
            <div className="galaxy-map__eyebrow">Command interface</div>
            <h2>Settings</h2>
            <label>
              <span>Map controls toolbar</span>
              <input
                type="checkbox"
                checked={showMapTips}
                onChange={(event) => setShowMapTips(event.target.checked)}
              />
            </label>
            <section className="settings-hotkeys" aria-label="Custom map hotkeys">
              <div className="settings-hotkeys__heading">
                <strong>Keyboard shortcuts</strong>
                <button type="button" onClick={() => {
                  setHotkeys(DEFAULT_MAP_HOTKEYS);
                  setCapturingHotkey(null);
                  setHotkeyMessage("Default hotkeys restored.");
                }}>Reset</button>
              </div>
              <p>Choose a key to remap it. Escape cancels key capture and remains reserved for closing views.</p>
              {HOTKEY_GROUPS.map((group) => (
                <fieldset key={group.title} className="settings-hotkeys__group">
                  <legend>{group.title}</legend>
                  {group.actions.map(([action, label]) => (
                    <div className="settings-hotkeys__row" key={action}>
                      <span>{label}</span>
                      <button
                        type="button"
                        className={capturingHotkey === action ? "settings-hotkeys__key settings-hotkeys__key--listening" : "settings-hotkeys__key"}
                        onClick={() => {
                          setCapturingHotkey(action);
                          setHotkeyMessage(`Press a key for ${label}.`);
                        }}
                      >
                        {capturingHotkey === action ? "Press a key…" : formatHotkey(hotkeys[action])}
                      </button>
                    </div>
                  ))}
                </fieldset>
              ))}
              <div className="settings-hotkeys__message" aria-live="polite">{hotkeyMessage}</div>
            </section>
            <label><span>Map labels</span><input type="checkbox" defaultChecked /></label>
            <label><span>Fleet notifications</span><input type="checkbox" defaultChecked /></label>
            <label><span>Reduced motion</span><input type="checkbox" /></label>
          </section>
        </div>
      )}
    </div>
  );
}
