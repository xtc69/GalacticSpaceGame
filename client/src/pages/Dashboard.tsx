import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import {
  api,
  fleetApi,
  type CombatEvent,
  type ExplorationStatus,
  type FleetUpdate,
  type HomeworldMiningStatus,
  type MarketEntry,
  type NearbyPlayer,
  type Ship,
} from "../api/client";
import { getSocket, subscribeSocket } from "../api/socket";
import { TopNav } from "../components/TopNav";
import { applyFlightLock } from "../components/flightLock";
import { DEFAULT_NAVIGATION_ICONS, NAVIGATION_TABS } from "../components/navigationConfig";
import { PlayerStatsPanel } from "../components/PlayerStatsPanel";
import { FleetDetail } from "../components/FleetDetail";
import { FleetManagement } from "../components/FleetManagement";
import { CombatLogPanel } from "../components/CombatLogPanel";
import { EconomyPanel } from "../components/EconomyPanel";
import { PinButton } from "../components/PinButton";
import { WindowBarControls } from "../components/WindowBarControls";
import { WalletPanel } from "../components/WalletPanel";
import { GalaxyMap } from "../components/GalaxyMap";
import { ShipDesigner } from "../components/ShipDesigner";
import { ResearchTree } from "../components/ResearchTree";
import { AdminBalance } from "../components/AdminBalance";
import { HomeworldBuild } from "../components/HomeworldBuild";
import { GalaxyOverviewDock } from "../components/GalaxyOverviewDock";
import { ArrivalAlarmWidget } from "../components/ArrivalAlarmWidget";
import { getGameSeason, type GameSeason } from "../components/gameCalendar";
import { useOutsidePointerDown } from "../components/useOutsidePointerDown";
import { EscapeWindowsProvider, useEscapeWindow } from "../components/escapeWindows";
import {
  DEFAULT_HOTBAR_ORDER,
  DEFAULT_MAP_HOTKEYS,
  HOTBAR_ITEMS,
  type HotbarAction,
  type MapHotkeyAction,
  type MapHotkeys,
} from "../components/mapHotkeys";
import {
  WINDOW_LABELS,
  getDefaultWindowLayouts,
  loadWindowLayouts,
  normalizeWindowLayout,
  saveWindowLayouts,
  usePinnedWindow,
  useWindowFrame,
  type WindowId,
  type WindowLayout,
  type WindowLayouts,
} from "../components/windowLayout";
import "./Dashboard.css";

const CONTENT_TABS = ["Fleet", "Combat Log", "Economy"];
const HOTKEYS_STORAGE_KEY = "galactic-space-game-map-hotkeys";
const HOTBAR_ORDER_STORAGE_KEY = "galactic-space-game-hotbar-order";
const NAVIGATION_ICONS_STORAGE_KEY = "galactic-space-game-navigation-icons";
const ADMIN_MODE_STORAGE_KEY = "galactic-space-game-admin-mode";
const FOG_STORAGE_KEY = "galactic-space-game-fog";
type CommandView = "homeworld" | "bridge" | "design";
type SettingsPage = "general" | "hotkeys" | "hotbar" | "windows" | "navigation";
type FleetToolWindow = "fleet" | "scanner";

const WINDOW_EDIT_FIELDS: Array<{
  key: keyof WindowLayout;
  label: string;
  min: number;
  max: number;
}> = [
  { key: "left", label: "Horizontal position", min: 0, max: 100 },
  { key: "top", label: "Vertical position", min: 0, max: 100 },
  { key: "width", label: "Width", min: 22, max: 100 },
  { key: "height", label: "Height", min: 25, max: 100 },
  { key: "opacity", label: "Opacity", min: 30, max: 100 },
];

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
      ["selectShip1", "Select ship 1 / Ship hotbar"], ["selectShip2", "Select ship 2"], ["selectShip3", "Select ship 3"], ["selectShip4", "Select ship 4"],
      ["target", "Target next"], ["warp", "Move / warp"], ["fire", "Fire"],
      ["systemFlight", "Ship controls"], ["systemMining", "Mining system / Mine hotbar"], ["miningLaser", "Mining laser"],
      ["systemForge", "Forge system"],
      ["systemArchive", "Archive system"], ["systemTrade", "Trade system"],
    ],
  },
  {
    title: "Command bar",
    actions: [
      ["toggleFleet", "Fleet window"], ["toggleScanner", "Tactical scanner window"],
      ["inventory", "Inventory panel"],
    ],
  },
];

const HOTKEY_KEYBOARD_ROWS = [
  ["F1", "F2", "F3", "F4", "F5"],
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "+"],
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L"],
  ["Z", "X", "C", "V", "B", "N", "M"],
  ["ArrowUp"],
  ["ArrowLeft", "ArrowDown", "ArrowRight", "Space"],
];

function loadMapHotkeys(): MapHotkeys {
  const saved = localStorage.getItem(HOTKEYS_STORAGE_KEY);
  if (!saved) return DEFAULT_MAP_HOTKEYS;
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object") return DEFAULT_MAP_HOTKEYS;
    const result = { ...DEFAULT_MAP_HOTKEYS };
    const claimedKeys = new Set<string>();
    const configuredKeys = new Set(
      HOTKEY_GROUPS.flatMap((group) => group.actions)
        .map(([action]) => (parsed as Record<string, unknown>)[action])
        .filter((key): key is string => typeof key === "string")
        .map((key) => key.toLowerCase()),
    );
    for (const group of HOTKEY_GROUPS) {
      for (const [action] of group.actions) {
        const value = (parsed as Record<string, unknown>)[action];
        let key: unknown = value === undefined ? DEFAULT_MAP_HOTKEYS[action] : value;
        if (value === undefined && typeof key === "string"
          && (claimedKeys.has(key.toLowerCase()) || configuredKeys.has(key.toLowerCase()))) {
          key = HOTKEY_KEYBOARD_ROWS.flat().find((candidate) => (
            !claimedKeys.has(candidate.toLowerCase()) && !configuredKeys.has(candidate.toLowerCase())
          ));
        }
        if (typeof key !== "string" || !key || key.length > 20) return DEFAULT_MAP_HOTKEYS;
        const normalized = key.toLowerCase();
        if (["escape", "tab", "shift", "control", "alt", "meta"].includes(normalized) || claimedKeys.has(normalized)) {
          return DEFAULT_MAP_HOTKEYS;
        }
        result[action] = key;
        claimedKeys.add(normalized);
      }
    }
    return result;
  } catch {
    return DEFAULT_MAP_HOTKEYS;
  }
}

function loadHotbarOrder(): HotbarAction[] {
  const saved = localStorage.getItem(HOTBAR_ORDER_STORAGE_KEY);
  if (!saved) return DEFAULT_HOTBAR_ORDER;
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed)) return DEFAULT_HOTBAR_ORDER;
    const validActions: readonly string[] = HOTBAR_ITEMS.map(({ id }) => id);
    const order = parsed.filter(
      (action): action is HotbarAction => (
        typeof action === "string" && validActions.includes(action)
      ),
    );
    const uniqueOrder = Array.from(new Set(order));
    return [
      ...uniqueOrder,
      ...DEFAULT_HOTBAR_ORDER.filter((action) => !uniqueOrder.includes(action)),
    ];
  } catch {
    return DEFAULT_HOTBAR_ORDER;
  }
}

function loadNavigationIcons(): Record<string, string> {
  const saved = localStorage.getItem(NAVIGATION_ICONS_STORAGE_KEY);
  if (!saved) return DEFAULT_NAVIGATION_ICONS;
  try {
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object") return DEFAULT_NAVIGATION_ICONS;
    const savedIcons = parsed as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(DEFAULT_NAVIGATION_ICONS).map(([tab, fallback]) => {
        const icon = savedIcons[tab];
        return [tab, typeof icon === "string" ? icon.trim().slice(0, 4) : fallback];
      }),
    );
  } catch {
    return DEFAULT_NAVIGATION_ICONS;
  }
}

function formatHotkey(key: string) {
  if (key === " ") return "Space";
  return key.replace(/^arrow/i, "").replace(/^escape$/i, "Esc");
}

function findHotkeyConflict(
  action: MapHotkeyAction,
  value: string,
  hotkeys: MapHotkeys,
): string | null {
  return HOTKEY_GROUPS.flatMap((group) => group.actions)
    .find(([candidate]) => candidate !== action && hotkeys[candidate].toLowerCase() === value.toLowerCase())?.[1]
    ?? null;
}

export function Dashboard() {
  return <EscapeWindowsProvider><DashboardContent /></EscapeWindowsProvider>;
}

function DashboardContent() {
  const { token, player, refreshPlayer } = useAuth();
  const [activeTab, setActiveTab] = useState("Command System");
  const [commandView, setCommandView] = useState<CommandView>("homeworld");
  const [visitedCommandViews, setVisitedCommandViews] = useState<Set<CommandView>>(
    () => new Set(["homeworld"]),
  );
  const [showGalaxyIndexRequest, setShowGalaxyIndexRequest] = useState(0);
  const [fleetPageVisited, setFleetPageVisited] = useState(true);
  const [galaxyMapVisited, setGalaxyMapVisited] = useState(true);
  const [contentTab, setContentTab] = useState("Fleet");
  const [ships, setShips] = useState<Ship[]>([]);
  const [fleetLoaded, setFleetLoaded] = useState(false);
  const shipRefreshSequence = useRef(0);
  const hasMovingShips = useRef(false);
  const [fleetError, setFleetError] = useState<string | null>(null);
  const [homeworldMining, setHomeworldMining] = useState<HomeworldMiningStatus | null>(null);
  const [homeworldMiningError, setHomeworldMiningError] = useState<string | null>(null);
  const [gameSeason, setGameSeason] = useState<GameSeason | null>(null);
  const [nearbyPlayers, setNearbyPlayers] = useState<NearbyPlayer[]>([]);
  const [nearbyPlayersError, setNearbyPlayersError] = useState<string | null>(null);
  const [exploration, setExploration] = useState<ExplorationStatus>({
    galaxyIds: [],
    surveyedGalaxyIds: [],
  });
  const [explorationError, setExplorationError] = useState<string | null>(null);
  const [selectedShipId, setSelectedShipId] = useState<string | null>(null);
  const [fleetPanelOpen, setFleetPanelOpen] = useState(true);
  const [mapWindowOpen, setMapWindowOpen] = useState(false);
  const [zoomRequest, setZoomRequest] = useState<{ sequence: number; direction: 1 | -1 } | null>(null);
  const [statsPanelOpen, setStatsPanelOpen] = useState(true);
  const [combatLog, setCombatLog] = useState<CombatEvent[]>([]);
  const [market, setMarket] = useState<MarketEntry[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [fleetToolWindow, setFleetToolWindow] = useState<FleetToolWindow | null>(null);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>("general");
  const [resettingGame, setResettingGame] = useState(false);
  const [resetGameError, setResetGameError] = useState<string | null>(null);
  const [selectedWindowId, setSelectedWindowId] = useState<WindowId>("planetOperations");
  const [windowLayouts, setWindowLayouts] = useState<WindowLayouts>(loadWindowLayouts);
  const [hotkeys, setHotkeys] = useState<MapHotkeys>(loadMapHotkeys);
  const [hotbarOrder, setHotbarOrder] = useState<HotbarAction[]>(loadHotbarOrder);
  const [mineHotbarRequest, setMineHotbarRequest] = useState(0);
  const [laserHotbarRequest, setLaserHotbarRequest] = useState(0);
  const [navigationIcons, setNavigationIcons] = useState<Record<string, string>>(loadNavigationIcons);
  const [capturingHotkey, setCapturingHotkey] = useState<MapHotkeyAction | null>(null);
  const [selectedHotkeyAction, setSelectedHotkeyAction] = useState<MapHotkeyAction | null>(null);
  const [hotkeyMessage, setHotkeyMessage] = useState("");
  const [commandDeckHost, setCommandDeckHost] = useState<HTMLDivElement | null>(null);
  const [adminMode, setAdminMode] = useState(
    () => localStorage.getItem(ADMIN_MODE_STORAGE_KEY) === "true",
  );
  const [fogEnabled, setFogEnabled] = useState(
    () => localStorage.getItem(FOG_STORAGE_KEY) !== "false",
  );

  function commitWindowLayout(id: WindowId, layout: WindowLayout) {
    setWindowLayouts((current) => ({
      ...current,
      [id]: normalizeWindowLayout(layout),
    }));
  }

  function openFleetCommand() {
    setFleetPageVisited(true);
    setActiveTab("Fleet");
  }

  function openGalaxyIndex() {
    setShowGalaxyIndexRequest((request) => request + 1);
    openFleetCommand();
  }

  function updateWindowSetting(field: keyof WindowLayout, value: number) {
    setWindowLayouts((current) => ({
      ...current,
      [selectedWindowId]: normalizeWindowLayout({
        ...current[selectedWindowId],
        [field]: value,
      }),
    }));
  }

  function updateNavigationIcon(tab: string, icon: string) {
    setNavigationIcons((current) => ({ ...current, [tab]: Array.from(icon).slice(0, 4).join("") }));
  }

  function moveHotbarAction(action: HotbarAction, direction: -1 | 1) {
    setHotbarOrder((current) => {
      const index = current.indexOf(action);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= current.length) return current;
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  }

  const consoleWindowFrame = useWindowFrame(
    windowLayouts.console,
    (layout) => commitWindowLayout("console", layout),
  );
  const settingsWindowFrame = useWindowFrame(
    windowLayouts.settings,
    (layout) => commitWindowLayout("settings", layout),
    { width: 560, height: 500 },
  );
  const commandWindowFrame = useWindowFrame(
    windowLayouts.command,
    (layout) => commitWindowLayout("command", layout),
  );
  const fleetWindowFrame = useWindowFrame(
    windowLayouts.fleetTools,
    (layout) => commitWindowLayout("fleetTools", layout),
  );
  const [fleetToolsPinned, toggleFleetToolsPin] = usePinnedWindow("fleetTools");
  const [consolePinned, toggleConsolePin] = usePinnedWindow("console");
  const [commandPinned, toggleCommandPin] = usePinnedWindow("command");
  const [statsPinned, toggleStatsPin] = usePinnedWindow("stats");
  const [planetPinned, togglePlanetPin] = usePinnedWindow("planetOperations");

  useOutsidePointerDown(commandWindowFrame.ref, activeTab === "Command System" && !commandPinned, openFleetCommand, "[data-command-system-trigger]");
  useOutsidePointerDown(consoleWindowFrame.ref, mapWindowOpen && !consolePinned,   () => setMapWindowOpen(false), ".topnav");
  useOutsidePointerDown(
    fleetWindowFrame.ref,
    fleetToolWindow !== null && !fleetToolsPinned,
    () => setFleetToolWindow(null),
    '[data-window-trigger="fleet-tools"]',
  );
  useOutsidePointerDown(settingsWindowFrame.ref, settingsOpen && !capturingHotkey, closeSettings, "[data-settings-trigger], .topnav");
  useEscapeWindow(Boolean(capturingHotkey), 100, () => {
    setCapturingHotkey(null);
    setHotkeyMessage("Key change cancelled.");
  });
  useEscapeWindow(inventoryOpen, 90, () => setInventoryOpen(false));
  useEscapeWindow(settingsOpen, 80, closeSettings);
  useEscapeWindow(activeTab === "Command System" && !commandPinned, 70, openFleetCommand);
  useEscapeWindow(fleetToolWindow !== null && !fleetToolsPinned, 60, () => setFleetToolWindow(null));
  useEscapeWindow(mapWindowOpen && !consolePinned, 50, () => setMapWindowOpen(false));

  useEffect(() => {
    saveWindowLayouts(windowLayouts);
  }, [windowLayouts]);

  useEffect(() => {
    localStorage.setItem(HOTKEYS_STORAGE_KEY, JSON.stringify(hotkeys));
  }, [hotkeys]);

  useEffect(() => {
    localStorage.setItem(HOTBAR_ORDER_STORAGE_KEY, JSON.stringify(hotbarOrder));
  }, [hotbarOrder]);

  useEffect(() => {
    localStorage.setItem(NAVIGATION_ICONS_STORAGE_KEY, JSON.stringify(navigationIcons));
  }, [navigationIcons]);

  useEffect(() => {
    const enabled = Boolean(player?.isAdmin && adminMode);
    if (!player?.isAdmin && adminMode) setAdminMode(false);
    localStorage.setItem(ADMIN_MODE_STORAGE_KEY, String(enabled));
  }, [adminMode, player?.isAdmin]);

  useEffect(() => {
    localStorage.setItem(FOG_STORAGE_KEY, String(fogEnabled));
  }, [fogEnabled]);

  useEffect(() => {
    if (!capturingHotkey) return;
    function captureKey(event: KeyboardEvent) {
      const action = capturingHotkey;
      if (!action) return;
      if (
        event.key === "Tab" ||
        ["Shift", "Control", "Alt", "Meta"].includes(event.key) ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      ) return;
      event.preventDefault();
      const value = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
      const conflict = findHotkeyConflict(action, value, hotkeys);
      if (conflict) {
        setHotkeyMessage(`${value} is already assigned to ${conflict}. Choose another key.`);
        return;
      }
      setHotkeys((current) => ({ ...current, [action]: value }));
      setCapturingHotkey(null);
      setHotkeyMessage(`${value} assigned.`);
    }
    window.addEventListener("keydown", captureKey);
    return () => window.removeEventListener("keydown", captureKey);
  }, [capturingHotkey, hotkeys]);

  useEffect(() => {
    function handleCommandHotkey(event: KeyboardEvent) {
      if (capturingHotkey) return;
      if (event.key === "Escape") return;
      if (settingsOpen || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest("input, textarea, select, .rock-map"))
      ) return;
      const key = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
      const action = (Object.keys(hotkeys) as MapHotkeyAction[])
        .find((candidate) => hotkeys[candidate].toLowerCase() === key.toLowerCase());
      if (!action) return;
      if ((action === "zoomIn" || action === "zoomOut") &&
        ((mapWindowOpen && !consolePinned) || inventoryOpen
          || (fleetToolWindow && !fleetToolsPinned) || (activeTab === "Command System" && !commandPinned))) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      if (action === "toggleFleet") {
        setFleetToolWindow((current) => current === "fleet" ? null : "fleet");
      } else if (action === "toggleScanner") {
        setFleetToolWindow((current) => current === "scanner" ? null : "scanner");
      } else if (action === "inventory") {
        setInventoryOpen((open) => !open);
      } else if (action === "selectShip1") {
        setSelectedShipId(ships[0]?.id ?? null);
      } else if (action === "systemMining") {
        setMineHotbarRequest((request) => request + 1);
      } else if (action === "miningLaser") {
        setLaserHotbarRequest((request) => request + 1);
      } else if (action === "zoomIn" || action === "zoomOut") {
        setZoomRequest((current) => ({ sequence: (current?.sequence ?? 0) + 1, direction: action === "zoomIn" ? 1 : -1 }));
      }
    }

    window.addEventListener("keydown", handleCommandHotkey, true);
    return () => window.removeEventListener("keydown", handleCommandHotkey, true);
  }, [activeTab, capturingHotkey, commandPinned, consolePinned, fleetToolWindow, fleetToolsPinned, hotkeys, inventoryOpen, mapWindowOpen, settingsOpen, ships]);

  function closeSettings() {
    setSettingsOpen(false);
    setSettingsPage("general");
    setCapturingHotkey(null);
    setSelectedHotkeyAction(null);
  }

  function assignVirtualKey(key: string) {
    if (!selectedHotkeyAction) {
      setHotkeyMessage("Select a control to remap first.");
      return;
    }
    const conflict = findHotkeyConflict(selectedHotkeyAction, key, hotkeys);
    if (conflict) {
      setHotkeyMessage(`${formatHotkey(key)} is already assigned to ${conflict}. Choose another key.`);
      return;
    }
    setHotkeys((current) => ({ ...current, [selectedHotkeyAction]: key }));
    setCapturingHotkey(null);
    setHotkeyMessage(`${formatHotkey(key)} assigned.`);
  }

  const loadData = useCallback(async () => {
    if (!token) return;
    const request = ++shipRefreshSequence.current;
    const [fleet, log, econ] = await Promise.all([
      api.fleet(token),
      api.combatLog(token),
      api.economy(token),
    ]);
    if (request === shipRefreshSequence.current) {
      setShips(fleet);
      setFleetLoaded(true);
    }
    setCombatLog(log);
    setMarket(econ);
    setSelectedShipId((prev) => prev ?? fleet[0]?.id ?? null);
  }, [token]);

  useEffect(() => {
    hasMovingShips.current = ships.some((ship) => ship.status === "moving");
  }, [ships]);

  const refreshExploration = useCallback(async () => {
    if (!token) return;
    try {
      setExploration(await api.exploredSystems(token));
      setExplorationError(null);
    } catch (error) {
      console.error("Failed to load player exploration:", error);
      setExplorationError(error instanceof Error ? error.message : "Unable to load discovered systems.");
    }
  }, [token]);

  const updateExploration = useCallback((status: ExplorationStatus) => {
    setExploration(status);
    setExplorationError(null);
  }, []);

  const updateHomeworldMining = useCallback((status: HomeworldMiningStatus) => {
    setHomeworldMining(status);
    setHomeworldMiningError(null);
  }, []);

  const scanNearbyThreats = useCallback(async () => {
    if (!token) throw new Error("You must be signed in to scan nearby ships.");
    try {
      const { nearbyPlayers: contacts } = await fleetApi.nearby(token);
      setNearbyPlayers(contacts);
      setNearbyPlayersError(null);
      return contacts;
    } catch (error) {
      setNearbyPlayers([]);
      setNearbyPlayersError(error instanceof Error ? error.message : "Unable to load nearby contacts.");
      throw error;
    }
  }, [token]);

  const resetGameProgress = async () => {
    if (!token || resettingGame) return;
    const confirmed = window.confirm(
      "Reset the shared game world for every account? This permanently clears inventory, ships, designs, fleets, buildings, research, exploration, mining and combat history, transaction history, credits and Command Center XP/levels. Planet reserves and market prices are restored. Login accounts and passwords are kept. The server process stays online.",
    );
    if (!confirmed) return;

    setResettingGame(true);
    setResetGameError(null);
    try {
      await api.adminResetProgress(token);
      window.location.reload();
    } catch (error) {
      console.error("Failed to reset shared game progress:", error);
      setResetGameError(error instanceof Error ? error.message : "Unable to reset game progress.");
      setResettingGame(false);
    }
  };
  const onExplorationUpdate = useCallback(() => {
    void refreshExploration();
  }, [refreshExploration]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    void refreshExploration();
  }, [refreshExploration]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let detachSocket = () => {};
    let lastMiningRefreshAt = 0;
    let lastPlayerRefreshAt = 0;
    let lastMultiplier: number | undefined;
    const refreshShips = () => {
      const request = ++shipRefreshSequence.current;
      void api.fleet(token).then((fleet) => {
        if (cancelled || request !== shipRefreshSequence.current) return;
        setShips((prev) => applyFlightLock(prev, fleet));
        setFleetLoaded(true);
        setFleetError(null);
      }).catch((error: unknown) => {
        if (cancelled || request !== shipRefreshSequence.current) return;
        console.error("Failed to refresh fleet overview:", error);
        setFleetError("Fleet status could not be refreshed.");
      });
    };

    const refreshMiningStatus = (force = false) => {
      const now = Date.now();
      if (!force && now - lastMiningRefreshAt < 2000) return;
      lastMiningRefreshAt = now;
      void api.mining(token)
        .then((status) => {
          if (cancelled) return;
          setHomeworldMining(status);
          setHomeworldMiningError(null);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          console.error("Failed to load homeworld mining status:", error);
          setHomeworldMiningError("Mining status is temporarily unavailable.");
        });
    };

    refreshMiningStatus(true);
    const unsubscribe = subscribeSocket((socket) => {
      detachSocket();
      setGameSeason(null);
      if (!socket) return;
      const onFleetUpdate = (update: FleetUpdate) => {
        if (!fleetPageVisited && update.resources.includes("mining")) refreshMiningStatus();
        if (update.resources.includes("ships")) refreshShips();
      };
      const onSimulationStatus = (status: { timeMultiplier: number; gameElapsedMs: number }) => {
        if (!Number.isFinite(status?.timeMultiplier) || status.timeMultiplier <= 0) return;
        if (lastMultiplier !== undefined && lastMultiplier !== status.timeMultiplier && hasMovingShips.current) refreshShips();
        lastMultiplier = status.timeMultiplier;
        if (typeof status.gameElapsedMs === "number" && Number.isFinite(status.gameElapsedMs) && status.gameElapsedMs >= 0) {
          setGameSeason(getGameSeason(status.gameElapsedMs));
        }
      };
      const onDisconnect = () => setGameSeason(null);
      const onConnect = () => {
        socket.emit("simulation:status:request");
        if (hasMovingShips.current) refreshShips();
      };
      const onPlayerUpdate = () => {
        const now = Date.now();
        if (cancelled || now - lastPlayerRefreshAt < 3000) return;
        lastPlayerRefreshAt = now;
        void refreshPlayer().catch((error: unknown) => {
          console.error("Failed to refresh command-center progress:", error);
        });
      };
      const onGameReset = () => {
        if (!resettingGame) window.location.reload();
      };
      socket.on("fleet:update", onFleetUpdate);
      socket.on("simulation:status", onSimulationStatus);
      socket.on("connect", onConnect);
      socket.on("disconnect", onDisconnect);
      socket.on("player:update", onPlayerUpdate);
      socket.on("exploration:update", onExplorationUpdate);
      socket.on("game:reset", onGameReset);
      if (socket.connected) socket.emit("simulation:status:request");
      detachSocket = () => {
        socket.off("fleet:update", onFleetUpdate);
        socket.off("simulation:status", onSimulationStatus);
        socket.off("connect", onConnect);
        socket.off("disconnect", onDisconnect);
        socket.off("player:update", onPlayerUpdate);
        socket.off("exploration:update", onExplorationUpdate);
        socket.off("game:reset", onGameReset);
      };
    });
    const interval = window.setInterval(() => {
      if (!document.hidden && hasMovingShips.current) refreshShips();
    }, 15_000);
    const onVisibilityChange = () => {
      if (!document.hidden && hasMovingShips.current) refreshShips();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      detachSocket();
      unsubscribe();
    };
  }, [fleetPageVisited, onExplorationUpdate, refreshExploration, refreshPlayer, resettingGame, token]);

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
        setNearbyPlayers([]);
        setNearbyPlayersError(error instanceof Error ? error.message : "Unable to load nearby contacts.");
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
  const galaxyMapVisible = true;
  const customHotkeyKeys = Array.from(new Set(Object.values(hotkeys)))
    .filter((key) => !HOTKEY_KEYBOARD_ROWS.flat().some((keyboardKey) => keyboardKey.toLowerCase() === key.toLowerCase()));

  const navigateCommandView = useCallback((view: CommandView) => {
    setCommandView(view);
    setVisitedCommandViews((visited) => (
      visited.has(view) ? visited : new Set(visited).add(view)
    ));
  }, []);

  useEffect(() => {
    if (galaxyMapVisible) setGalaxyMapVisited(true);
  }, [galaxyMapVisible]);

  return (
    <div className={`dashboard ${galaxyMapVisible ? "dashboard--galaxy" : ""}`}>
      <TopNav
        activeTab={activeTab}
        tabIcons={navigationIcons}
        inventoryOpen={inventoryOpen}
        commandDeckRef={setCommandDeckHost}
        arrivalAlarm={player ? <ArrivalAlarmWidget key={player.id} playerId={player.id} ships={ships} fleetLoaded={fleetLoaded} /> : null}
        showMapCommands={galaxyMapVisible}
        onResetWorld={() => { void resetGameProgress(); }}
        resettingWorld={resettingGame}
        resetWorldError={resetGameError}
        variant="sidebar"
        onInventory={() => setInventoryOpen((open) => !open)}
        onTabChange={(tab) => {
          if (tab === "Command System" && activeTab === "Command System") {
            openFleetCommand();
            return;
          }
          setActiveTab(tab);
          if (galaxyMapVisible) {
            setMapWindowOpen(tab !== "Command System" && tab !== "Fleet");
            if (tab === "Fleet") {
              setFleetPageVisited(true);
              setFleetPanelOpen(true);
              setContentTab("Fleet");
            }
            if (tab === "Command System") navigateCommandView("homeworld");
            return;
          }
          if (tab === "Fleet") setFleetPageVisited(true);
          if (tab === "Command System") navigateCommandView("homeworld");
        }}
        onSettings={() => {
          setSettingsPage("general");
          setSettingsOpen(true);
        }}
      />
      <div className={`dashboard__body ${statsPanelOpen ? "dashboard__body--stats-open" : ""} ${fleetPanelOpen ? "dashboard__body--fleet-open" : ""} ${galaxyMapVisible ? "dashboard__body--galaxy" : ""}`}>
        <main
          className="command-system"
          hidden={activeTab !== "Command System"}
          ref={commandWindowFrame.ref}
          style={{ ...commandWindowFrame.style, transform: "none" }}
          role="dialog"
          aria-modal="false"
          aria-labelledby="command-system-title"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            if (
              !commandPinned &&
              event.target instanceof Element &&
              !event.target.closest("button, a, input, select, textarea, label, [role='button'], [tabindex], [contenteditable='true'], .command-system__header") &&
              window.getSelection()?.isCollapsed !== false
            ) {
              openFleetCommand();
            }
          }}
          onWheel={(event) => event.stopPropagation()}
        >
            <header className="command-system__header" onPointerDown={commandWindowFrame.onMoveStart}>
              <div>
                <span className="command-system__eyebrow">Fleet operations / homeworld</span>
                <h1 id="command-system-title">Command System</h1>
                <p>Account, homeworld, and fleet status at a glance. Click outside a control or press Esc to close.</p>
              </div>
              <nav className="command-system__nav" aria-label="Command System views">
                <button className={commandView === "homeworld" ? "command-system__nav-button command-system__nav-button--active" : "command-system__nav-button"} onClick={() => navigateCommandView("homeworld")}>Overview</button>
                <button className={commandView === "bridge" ? "command-system__nav-button command-system__nav-button--active" : "command-system__nav-button"} onClick={() => navigateCommandView("bridge")}>Bridge</button>
                <button className={commandView === "design" ? "command-system__nav-button command-system__nav-button--active" : "command-system__nav-button"} onClick={() => navigateCommandView("design")}>Ship designer</button>
                <button className="command-system__nav-button" type="button" onClick={openFleetCommand} aria-label="Close Command System">Close</button>
                <WindowBarControls frame={commandWindowFrame} label="Command System window" />
                <PinButton label="Command System window" pinned={commandPinned} onToggle={toggleCommandPin} />
              </nav>
            </header>
            {visitedCommandViews.has("homeworld") && (
              <div className="command-system__view" hidden={commandView !== "homeworld"}>
              <HomeworldBuild
                homePlanet={player?.homePlanet ?? null}
                player={player}
                ships={ships}
                fleetError={fleetError}
                market={market}
                mining={homeworldMining}
                miningError={homeworldMiningError}
                onOpenMining={() => {
                  setMineHotbarRequest((request) => request + 1);
                  openFleetCommand();
                }}
              />
              </div>
            )}
            {visitedCommandViews.has("design") && (
              <div className="command-system__view command-system__view--design" hidden={commandView !== "design"}>
              <ShipDesigner onFleetUpdated={loadData} />
              </div>
            )}
            {visitedCommandViews.has("bridge") && (
              <div className="command-system__view" hidden={commandView !== "bridge"}>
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
                      <span>{ships.length} active {ships.length === 1 ? "ship" : "ships"} · {player?.credits.toLocaleString() ?? "--"} credits</span>
                    </div>
                  </div>
                </section>
                <section className="settings-card">
                  <div>
                    <span className="settings-card__eyebrow">Navigation</span>
                    <h3>Sidebar icons</h3>
                    <p>Personalize the symbols used by each navigation button.</p>
                  </div>
                  <button
                    className="settings-card__action"
                    type="button"
                    onClick={() => setSettingsPage("navigation")}
                  >
                    Edit sidebar icons
                  </button>
                </section>
                <section className="command-system__actions">
                  <button type="button" onClick={() => navigateCommandView("design")}>
                    <span>01 / ENGINEERING</span><strong>Ship designer</strong><small>Shape hull size, engines, armor, weapons, and cargo to your strategy.</small>
                  </button>
                  <button type="button" onClick={() => {
                    setFleetPageVisited(true);
                    setActiveTab("Fleet");
                  }}>
                    <span>02 / FLEET</span><strong>Fleet operations</strong><small>Review active vessels, mining assignments, and contacts.</small>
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
                  <span><kbd>{hotkeys.systemFlight}</kbd> Ship controls</span>
                  <span><kbd>{hotkeys.systemMining}</kbd> Mining</span>
                  <span><kbd>{hotkeys.systemForge}</kbd> Forge</span>
                  <span><kbd>{hotkeys.systemArchive}</kbd> Archive</span>
                  <span><kbd>{hotkeys.systemTrade}</kbd> Trade</span>
                  <span><kbd>I</kbd> Inventory</span>
                </section>
              </div>
              </div>
            )}

        </main>
        {galaxyMapVisible && (
          <>
              <main
                className={`dashboard__main dashboard__main--overlay ${mapWindowOpen ? "dashboard__main--map-window" : ""} ${activeTab === "Shipyard" || activeTab === "Research Tree" || activeTab === "Admin" ? "dashboard__main--map-window-wide" : ""} ${fleetPanelOpen ? "" : "dashboard__main--collapsed"}`}
                aria-label={`${activeTab} map panel`}
                hidden={!mapWindowOpen}
                ref={consoleWindowFrame.ref}
                style={consoleWindowFrame.style}
              >
                <div
                  className="dashboard__window-bar"
                  onPointerDown={consoleWindowFrame.onMoveStart}
                >
                  <span><i className="dashboard__window-indicator" /> {activeTab.toUpperCase()}</span>
                  <strong>{activeTab === "Fleet" || activeTab === "Command System" ? contentTab.toUpperCase() : "MAP CONSOLE"}</strong>
                  <span className="dashboard__window-live">LIVE</span>
                  <button
                    className="dashboard__window-toggle"
                    type="button"
                    aria-label={fleetPanelOpen ? "Collapse fleet panel to reveal more of the galaxy" : "Expand fleet panel"}
                    aria-expanded={fleetPanelOpen}
                    onClick={() => setFleetPanelOpen((open) => !open)}
                  >
                    {fleetPanelOpen ? "‹" : "›"}
                  </button>
                  <WindowBarControls frame={consoleWindowFrame} label="map console window" />
                  <PinButton label="map console window" pinned={consolePinned} onToggle={toggleConsolePin} />
                  <button
                    className="dashboard__window-toggle"
                    type="button"
                    aria-label={`Close ${activeTab} map window`}
                    onClick={() => setMapWindowOpen(false)}
                  >
                    ×
                  </button>
                </div>
                {(activeTab === "Fleet" || activeTab === "Command System") && (
                  <>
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

                    {contentTab === "Fleet" && (
                      <FleetDetail
                        ship={selectedShip}
                        ships={ships}
                        selectedShipId={selectedShipId}
                        onSelectShip={setSelectedShipId}
                      />
                    )}
                    {contentTab === "Combat Log" && <CombatLogPanel events={combatLog} />}
                    {contentTab === "Economy" && <EconomyPanel market={market} />}
                  </>
                )}
                {activeTab === "Shipyard" && (
                  <div className="dashboard__map-window-content dashboard__map-window-content--designer">
                    <ShipDesigner onFleetUpdated={loadData} />
                  </div>
                )}
                {activeTab === "Wallet" && (
                  <div className="dashboard__map-window-content dashboard__map-window-content--wallet">
                    <WalletPanel ships={ships} onFleetUpdated={loadData} />
                  </div>
                )}
                {activeTab === "Admin" && player?.isAdmin && <AdminBalance token={token} />}
                {activeTab === "Research Tree" && <ResearchTree token={token} />}
                {["Missions", "Comms", "Guild"].includes(activeTab) && (
                  <section className="dashboard__map-window-placeholder">
                    <span>{activeTab.toUpperCase()} / GALACTIC NETWORK</span>
                    <h2>{activeTab} console</h2>
                    <p>This console is not available yet. The galaxy map remains open while you switch sections.</p>
                  </section>
                )}
              </main>
              {activeTab !== "Fleet" && (
                <PlayerStatsPanel
                  player={player}
                  ships={ships}
                  nearbyPlayers={nearbyPlayers}
                  nearbyPlayersError={nearbyPlayersError}
                  selectedShip={selectedShip}
                  onSelectShip={setSelectedShipId}
                  onExpandedChange={setStatsPanelOpen}
                  windowLayout={windowLayouts.stats}
                  onWindowLayoutChange={(layout) => commitWindowLayout("stats", layout)}
                  pinned={statsPinned}
                  onTogglePin={toggleStatsPin}
                />
              )}
          </>
        )}
        {galaxyMapVisited && (
          <div className="galaxy-map-cache" hidden={!galaxyMapVisible}>
            <GalaxyMap
              ships={ships}
              selectedShipId={selectedShipId}
              onSelectShip={setSelectedShipId}
              onScanThreats={scanNearbyThreats}
              hotkeys={hotkeys}
              hotbarOrder={hotbarOrder}
              mineHotbarRequest={mineHotbarRequest}
              laserHotbarRequest={laserHotbarRequest}
              zoomRequest={zoomRequest}
              commandDeckHost={commandDeckHost}
              miningStatus={homeworldMining}
              miningStatusError={homeworldMiningError}
              homePlanet={player?.homePlanet ?? null}
              gameSeason={gameSeason}
              discoveredGalaxyIds={exploration.galaxyIds}
              surveyedGalaxyIds={exploration.surveyedGalaxyIds}
              explorationError={explorationError}
              token={token}
              planetWindowLayout={windowLayouts.planetOperations}
              onPlanetWindowLayoutChange={(layout) => commitWindowLayout("planetOperations", layout)}
              planetWindowPinned={planetPinned}
              onTogglePlanetWindowPin={togglePlanetPin}
              onFleetUpdated={loadData}
              controlsEnabled={galaxyMapVisible}
              isAdmin={Boolean(player?.isAdmin)}
              adminMode={Boolean(player?.isAdmin && adminMode)}
              fogEnabled={fogEnabled}
              showGalaxyIndexRequest={showGalaxyIndexRequest}
              isActive={galaxyMapVisible}
              inventoryOpen={inventoryOpen}
              onInventory={() => setInventoryOpen((open) => !open)}
              fleetToolWindow={fleetToolWindow}
              onFleetToolWindowChange={(window) => {
                setFleetToolWindow((current) => current === window ? null : window);
              }}
            />
          </div>
        )}
        {galaxyMapVisible && (
          <section
            id="fleet-tool-window"
            className="fleet-tool-window"
            ref={fleetWindowFrame.ref}
            style={fleetWindowFrame.style}
            role="dialog"
            aria-modal="false"
            aria-labelledby="fleet-tool-window-title"
            hidden={!fleetToolWindow}
            onClick={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
          >
            <header className="fleet-tool-window__header" onPointerDown={fleetWindowFrame.onMoveStart}>
              <div className="fleet-tool-window__tabs" aria-label="Fleet tools">
                <button
                  type="button"
                  aria-pressed={fleetToolWindow === "fleet"}
                  className={fleetToolWindow === "fleet" ? "fleet-tool-window__tab fleet-tool-window__tab--active" : "fleet-tool-window__tab"}
                  onClick={() => setFleetToolWindow("fleet")}
                >
                  Fleet
                </button>
                <button
                  type="button"
                  aria-pressed={fleetToolWindow === "scanner"}
                  className={fleetToolWindow === "scanner" ? "fleet-tool-window__tab fleet-tool-window__tab--active" : "fleet-tool-window__tab"}
                  onClick={() => setFleetToolWindow("scanner")}
                >
                  Tactical Scanner
                </button>
              </div>
              <h2 id="fleet-tool-window-title">
                {fleetToolWindow === "scanner" ? "Tactical Scanner" : "Fleet"}
              </h2>
              <WindowBarControls frame={fleetWindowFrame} label="fleet tools window" />
              <PinButton label="fleet tools window" pinned={fleetToolsPinned} onToggle={toggleFleetToolsPin} />
              <button
                className="fleet-tool-window__close"
                type="button"
                aria-label="Close fleet tools"
                onClick={() => setFleetToolWindow(null)}
              >
                ×
              </button>
            </header>
            <FleetManagement
              onMiningStatusChange={updateHomeworldMining}
              onExplorationUpdated={updateExploration}
              windowMode={fleetToolWindow ?? "fleet"}
              onWindowModeChange={setFleetToolWindow}
            />
          </section>
        )}
      </div>
      {galaxyMapVisible && (
        <GalaxyOverviewDock
          homePlanet={player?.homePlanet ?? null}
          isAdmin={Boolean(player?.isAdmin)}
          combatEvents={combatLog}
          contactCount={nearbyPlayers.length}
          contactError={nearbyPlayersError}
          onOpenGalaxy={openGalaxyIndex}
        />
      )}
      {settingsOpen && (
        <div className="settings-backdrop">
          <section
            className={`settings-panel settings-panel--${settingsPage}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
            onClick={(event) => event.stopPropagation()}
            ref={settingsWindowFrame.ref}
            style={settingsWindowFrame.style}
          >
            <header
              className="settings-panel__header"
              onPointerDown={settingsWindowFrame.onMoveStart}
            >
              <div>
                <div className="galaxy-map__eyebrow">Command interface</div>
                <h2 id="settings-title">
                  {settingsPage === "hotkeys"
                    ? "Keyboard mapping"
                    : settingsPage === "hotbar"
                      ? "Command bar layout"
                      : settingsPage === "windows"
                        ? "Window layouts"
                        : settingsPage === "navigation"
                          ? "Sidebar icons"
                          : "Settings"}
                </h2>
                <p>{settingsPage === "hotkeys"
                  ? "Choose an action, then click a key or press it on your keyboard."
                  : settingsPage === "hotbar"
                    ? "Reorder bottom-bar buttons and review their assigned shortcuts."
                    : settingsPage === "windows"
                      ? "Drag a window by its title bar, use its − / + and transparency slider, or set its layout here."
                      : settingsPage === "navigation"
                        ? "Choose the symbols shown on each left-bar navigation button."
                        : "Configure your galaxy interface and account controls."}</p>
              </div>
              <WindowBarControls frame={settingsWindowFrame} label="settings window" />
              <button
                type="button"
                className="settings-panel__close"
                onClick={closeSettings}
                aria-label="Close settings"
              >
                ×
              </button>
            </header>

            {settingsPage === "general" ? (
              <div className="settings-panel__content">
                <section className="settings-card">
                  <div>
                    <span className="settings-card__eyebrow">Visual effects</span>
                    <h3>Sector haze</h3>
                    <p>Show or hide the galaxy map’s decorative nebula fog.</p>
                  </div>
                  <label className="settings-toggle">
                    <span>{fogEnabled ? "Enabled" : "Disabled"}</span>
                    <input
                      type="checkbox"
                      checked={fogEnabled}
                      onChange={(event) => setFogEnabled(event.target.checked)}
                    />
                  </label>
                </section>
                <section className="settings-card">
                  <div>
                    <span className="settings-card__eyebrow">Window manager</span>
                    <h3>Move, resize, and transparency</h3>
                    <p>Customize each overlay independently. Changes are saved in this browser.</p>
                  </div>
                  <button
                    className="settings-card__action"
                    type="button"
                    onClick={() => setSettingsPage("windows")}
                  >
                    Edit windows
                  </button>
                </section>
                {player?.isAdmin && (
                  <section className="settings-card settings-card--admin">
                    <div>
                      <span className="settings-card__eyebrow">Admin controls</span>
                      <h3>Balance test mode</h3>
                      <p>Reveal protected ore and building test tools on planet workspaces.</p>
                    </div>
                    <label className="settings-toggle">
                      <span>{adminMode ? "Active" : "Inactive"}</span>
                      <input
                        type="checkbox"
                        checked={adminMode}
                        onChange={(event) => setAdminMode(event.target.checked)}
                      />
                    </label>
                  </section>
                )}
                {player?.isAdmin && (
                  <section className="settings-card settings-card--admin">
                    <div>
                      <span className="settings-card__eyebrow">Server-wide reset</span>
                      <h3>Restart game server</h3>
                      <p>Reset the shared simulation and every account to zero credits. Login accounts stay active; the web server remains online.</p>
                    </div>
                    <div className="settings-card__admin-actions">
                      <button
                        className="settings-card__action settings-card__action--danger"
                        type="button"
                        disabled={resettingGame}
                        onClick={() => { void resetGameProgress(); }}
                      >
                        {resettingGame ? "Restarting…" : "Restart game"}
                      </button>
                      {resetGameError && <p role="alert">{resetGameError}</p>}
                    </div>
                  </section>
                )}
                <section className="settings-card">
                  <div>
                    <span className="settings-card__eyebrow">Controls</span>
                    <h3>Keyboard and hotbar</h3>
                    <p>Change command-bar shortcuts and arrange the buttons to fit your play style.</p>
                  </div>
                  <div className="settings-card__actions">
                    <button
                      className="settings-card__action"
                      type="button"
                      onClick={() => setSettingsPage("hotkeys")}
                    >
                      Edit keyboard shortcuts
                    </button>
                    <button
                      className="settings-card__action"
                      type="button"
                      onClick={() => setSettingsPage("hotbar")}
                    >
                      Arrange hotbar
                    </button>
                  </div>
                </section>
                <section className="settings-card settings-card--account">
                  <div>
                    <span className="settings-card__eyebrow">Active account</span>
                    <h3>{player?.username ?? "Player"}</h3>
                    <p>Level {player?.level ?? "--"} · Galaxy map command interface</p>
                  </div>
                </section>
              </div>
            ) : settingsPage === "windows" ? (
              <div className="settings-window-page">
                <div className="settings-hotkey-page__toolbar">
                  <button
                    type="button"
                    className="settings-card__action settings-card__action--back"
                    onClick={() => setSettingsPage("general")}
                  >
                    ← Settings
                  </button>
                  <button
                    type="button"
                    className="settings-card__action"
                    onClick={() => commitWindowLayout(selectedWindowId, getDefaultWindowLayouts()[selectedWindowId])}
                  >
                    Reset selected window
                  </button>
                </div>
                <label className="settings-window-page__select">
                  Window to edit
                  <select
                    value={selectedWindowId}
                    onChange={(event) => {
                      const id = (Object.keys(WINDOW_LABELS) as WindowId[])
                        .find((candidate) => candidate === event.target.value);
                      if (id) setSelectedWindowId(id);
                    }}
                  >
                    {(Object.keys(WINDOW_LABELS) as WindowId[]).map((id) => (
                      <option key={id} value={id}>{WINDOW_LABELS[id]}</option>
                    ))}
                  </select>
                </label>
                <section className="settings-window-page__controls" aria-label={`${WINDOW_LABELS[selectedWindowId]} layout settings`}>
                  {WINDOW_EDIT_FIELDS.map(({ key, label, min, max }) => (
                    <label className="settings-window-page__control" key={key}>
                      <span>{label}</span>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={1}
                        value={windowLayouts[selectedWindowId][key]}
                        onChange={(event) => updateWindowSetting(key, Number(event.target.value))}
                      />
                      <output>{windowLayouts[selectedWindowId][key]}%</output>
                    </label>
                  ))}
                </section>
                <p className="settings-window-page__hint">
                  Drag window title bars to move them and use the bottom-right corner to resize.
                  The galaxy map remains visible behind translucent windows.
                </p>
              </div>
            ) : settingsPage === "hotbar" ? (
              <div className="settings-hotbar-page">
                <div className="settings-hotkey-page__toolbar">
                  <button
                    type="button"
                    className="settings-card__action settings-card__action--back"
                    onClick={() => setSettingsPage("general")}
                  >
                    ← Settings
                  </button>
                  <button
                    type="button"
                    className="settings-card__action"
                    onClick={() => setHotbarOrder(DEFAULT_HOTBAR_ORDER)}
                  >
                    Reset order
                  </button>
                </div>
                <ol className="settings-hotbar-page__list" aria-label="Hotbar button order">
                  {hotbarOrder.map((action, index) => {
                    const item = HOTBAR_ITEMS.find(({ id }) => id === action);
                    if (!item) return null;
                    return (
                      <li className="settings-hotbar-page__item" key={action}>
                        <span className="settings-hotbar-page__position">{String(index + 1).padStart(2, "0")}</span>
                        <span className="settings-hotbar-page__name">{item.label}</span>
                        <kbd>{formatHotkey(hotkeys[item.shortcut])}</kbd>
                        <button
                          className="settings-hotbar-page__edit-key"
                          type="button"
                          onClick={() => {
                            setSettingsPage("hotkeys");
                            setSelectedHotkeyAction(item.shortcut);
                            setCapturingHotkey(item.shortcut);
                            setHotkeyMessage(`Press a key for ${item.label}.`);
                          }}
                        >
                          Edit key
                        </button>
                        <div className="settings-hotbar-page__move">
                          <button
                            type="button"
                            aria-label={`Move ${item.label} left`}
                            disabled={index === 0}
                            onClick={() => moveHotbarAction(action, -1)}
                          >
                            ←
                          </button>
                          <button
                            type="button"
                            aria-label={`Move ${item.label} right`}
                            disabled={index === hotbarOrder.length - 1}
                            onClick={() => moveHotbarAction(action, 1)}
                          >
                            →
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <p className="settings-window-page__hint">
                  Move buttons left or right to change their order on the bottom bar. Edit a button’s key in Keyboard shortcuts; Fleet and Scanner shortcuts toggle their windows, Escape closes the active panel, and changes save in this browser.
                </p>
              </div>
            ) : settingsPage === "navigation" ? (
              <div className="settings-navigation-page">
                <div className="settings-hotkey-page__toolbar">
                  <button
                    type="button"
                    className="settings-card__action settings-card__action--back"
                    onClick={() => setSettingsPage("general")}
                  >
                    ← Settings
                  </button>
                  <button
                    type="button"
                    className="settings-card__action"
                    onClick={() => setNavigationIcons(DEFAULT_NAVIGATION_ICONS)}
                  >
                    Reset icons
                  </button>
                </div>
                <div className="settings-navigation-page__list">
                  {NAVIGATION_TABS.map((tab) => (
                    <label className="settings-navigation-page__item" key={tab}>
                      <span className="settings-navigation-page__preview" aria-hidden="true">
                        {navigationIcons[tab] || DEFAULT_NAVIGATION_ICONS[tab]}
                      </span>
                      <span>{tab}</span>
                      <input
                        type="text"
                        aria-label={`Icon for ${tab}`}
                        maxLength={4}
                        value={navigationIcons[tab] ?? DEFAULT_NAVIGATION_ICONS[tab]}
                        onChange={(event) => updateNavigationIcon(tab, event.target.value)}
                      />
                    </label>
                  ))}
                </div>
                <p className="settings-window-page__hint">Enter a symbol or emoji. Icon changes are saved in this browser.</p>
              </div>
            ) : (
              <div className="settings-hotkey-page">
                <div className="settings-hotkey-page__toolbar">
                  <button
                    type="button"
                    className="settings-card__action settings-card__action--back"
                    onClick={() => {
                      setSettingsPage("general");
                      setCapturingHotkey(null);
                      setSelectedHotkeyAction(null);
                    }}
                  >
                    ← Settings
                  </button>
                  <button
                    type="button"
                    className="settings-card__action"
                    onClick={() => {
                      setHotkeys(DEFAULT_MAP_HOTKEYS);
                      setCapturingHotkey(null);
                      setSelectedHotkeyAction(null);
                      setHotkeyMessage("Default hotkeys restored.");
                    }}
                  >
                    Reset defaults
                  </button>
                </div>
                <div className="settings-hotkey-layout">
                  <aside className="settings-hotkey-actions" aria-label="Actions to map">
                    {HOTKEY_GROUPS.map((group) => (
                      <section key={group.title}>
                        <h3>{group.title}</h3>
                        {group.actions.map(([action, label]) => (
                          <button
                            key={action}
                            type="button"
                            className={selectedHotkeyAction === action
                              ? "settings-hotkey-action settings-hotkey-action--selected"
                              : "settings-hotkey-action"}
                            aria-pressed={selectedHotkeyAction === action}
                            onClick={() => {
                              setSelectedHotkeyAction(action);
                              setCapturingHotkey(action);
                              setHotkeyMessage(`Press a key or choose one for ${label}.`);
                            }}
                          >
                            <span>{label}</span>
                            <kbd>{formatHotkey(hotkeys[action])}</kbd>
                          </button>
                        ))}
                      </section>
                    ))}
                  </aside>
                  <section className="settings-keyboard" aria-label="Visual keyboard key picker">
                    {HOTKEY_KEYBOARD_ROWS.map((row, rowIndex) => (
                      <div className="settings-keyboard__row" key={rowIndex}>
                        {row.map((key) => {
                          const assignment = HOTKEY_GROUPS.flatMap((group) => group.actions)
                            .find(([action]) => hotkeys[action].toLowerCase() === key.toLowerCase());
                          const keyClass = key === "Space"
                            ? "settings-keyboard__key settings-keyboard__key--space"
                            : key.startsWith("Arrow")
                              ? "settings-keyboard__key settings-keyboard__key--arrow"
                              : "settings-keyboard__key";
                          return (
                            <button
                              key={key}
                              type="button"
                              className={`${keyClass}${selectedHotkeyAction && assignment?.[0] === selectedHotkeyAction ? " settings-keyboard__key--selected" : ""}`}
                              disabled={!selectedHotkeyAction}
                              title={assignment
                                ? `${formatHotkey(key)}: ${assignment[1]}`
                                : formatHotkey(key)}
                              onClick={() => assignVirtualKey(key)}
                            >
                              <span>{formatHotkey(key)}</span>
                              {assignment && <small>{assignment[1]}</small>}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                    {customHotkeyKeys.length > 0 && (
                      <div className="settings-keyboard__custom">
                        <span>Other assigned keys</span>
                        <div className="settings-keyboard__row">
                          {customHotkeyKeys.map((key) => {
                            const assignment = HOTKEY_GROUPS.flatMap((group) => group.actions)
                              .find(([action]) => hotkeys[action].toLowerCase() === key.toLowerCase());
                            return (
                              <button
                                key={key}
                                type="button"
                                className="settings-keyboard__key"
                                disabled={!selectedHotkeyAction}
                                title={assignment ? `${formatHotkey(key)}: ${assignment[1]}` : formatHotkey(key)}
                                onClick={() => assignVirtualKey(key)}
                              >
                                <span>{formatHotkey(key)}</span>
                                {assignment && <small>{assignment[1]}</small>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <p className="settings-hotkey-page__message" aria-live="polite">
                      {hotkeyMessage || (selectedHotkeyAction ? "Choose a highlighted key or press any key." : "Select an action to begin remapping.")}
                    </p>
                    <p className="settings-hotkey-page__hint">Escape cancels key capture and is reserved for closing views.</p>
                  </section>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
