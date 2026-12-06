import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  api,
  fleetApi,
  type HomePlanet,
  type HomeworldMiningStatus,
  type NearbyPlayer,
  type FleetUpdate,
  type Ship,
} from "../api/client";
import { subscribeSocket } from "../api/socket";
import type { Socket } from "socket.io-client";
import { HOTBAR_ITEMS, type HotbarAction, type MapHotkeys } from "./mapHotkeys";
import {
  createGalaxies,
  getGalaxyChartPosition,
  getPlanetBuildingSlots,
  getPlanetOreReserve,
  getPlanetSecurityTier,
  getWeatherColor,
  GALAXY_TYPE_DETAILS,
  type Galaxy,
  type GalaxySeason,
  type GalaxyType,
  type PlanetResourceRarity,
  type PlanetSecurityTier,
} from "./galaxyData";
import { currentMiningSnapshot, filterMapGalaxies, filterMapPlanets, unexploredMapGalaxies, type MiningSnapshot, type SystemSurvey } from "./mapFilters";
import { PlanetCommandPanel } from "./PlanetCommandPanel";
import { PlanetMiningView } from "./PlanetMiningView";
import { MapResults } from "./MapResults";
import type { WindowLayout } from "./windowLayout";
import { useOutsidePointerDown } from "./useOutsidePointerDown";
import { useEscapeWindow } from "./escapeWindows";
import { DEFAULT_MAP_VIEWPORT, GALAXY_MAP_HALF_EXTENT, GALAXY_MIN_ZOOM, MAX_ZOOM, centerMapOn, mapPosition, panMap, zoomMap, type MapViewport } from "./mapViewport";
import { getGalaxyIndexViewport, getShipMapRoute, getShipProgress, getShipViewTransition } from "./shipMap";
import { ShipFuelBar, ShipMapMarker, TravelEta } from "./ShipMapMarker";
import { ShipWindow } from "./ShipWindow";
import { TravelPlan } from "./TravelPlan";
import { InventoryPanel } from "./InventoryPanel";
import "./GalaxyMap.css";

export interface Planet {
  id: number;
  name: string;
  x: number;
  y: number;
  type: GalaxyType | "unknown";
  resource: string;
  resourceRarity: PlanetResourceRarity;
  level: number;
  zoneLevel: number;
  systemLevel: number;
  securityTier: PlanetSecurityTier | "unknown";
  environment: string;
  weather: string;
  population: number;
  buildingSlots: number;
  usedSlots: number;
  oreReserve: number;
  controlled: boolean;
  activity: "PvE" | "PvP" | "PvE / PvP";
}

interface GalaxyMapProps {
  ships: Ship[];
  selectedShipId: string | null;
  onSelectShip: (id: string) => void;
  onScanThreats: () => Promise<NearbyPlayer[]>;
  hotkeys: MapHotkeys;
  commandDeckHost: HTMLElement | null;
  miningStatus: HomeworldMiningStatus | null;
  miningStatusError: string | null;
  homePlanet: HomePlanet | null;
  gameSeason: GalaxySeason | null;
  discoveredGalaxyIds: number[];
  surveyedGalaxyIds: number[];
  explorationError: string | null;
  token: string | null;
  planetWindowLayout: WindowLayout;
  onPlanetWindowLayoutChange: (layout: WindowLayout) => void;
  onFleetUpdated: () => Promise<void>;
  planetWindowPinned: boolean;
  onTogglePlanetWindowPin: () => void;
  controlsEnabled: boolean;
  isAdmin: boolean;
  adminMode: boolean;
  fogEnabled: boolean;
  showGalaxyIndexRequest: number;
  isActive: boolean;
  inventoryOpen: boolean;
  onInventory: () => void;
  fleetToolWindow: "fleet" | "scanner" | null;
  onFleetToolWindowChange: (window: "fleet" | "scanner") => void;
  hotbarOrder: HotbarAction[];
  mineHotbarRequest: number;
  laserHotbarRequest: number;
  zoomRequest: { sequence: number; direction: 1 | -1 } | null;
}

const PLANETS_PER_GALAXY = 10;
const ENVIRONMENTS = ["Terra", "Ocean", "Volcanic", "Desert", "Ice", "Toxic"];
const WEATHER_TYPES = [
  "Clear skies",
  "Electromagnetic storms",
  "Acid rain",
  "Ashfall",
  "Blizzards",
  "Cyclone bands",
];
const MINERAL_RARITIES: Record<string, PlanetResourceRarity> = {
  Titanium: "common",
  "Helium-3": "uncommon",
  Crystals: "rare",
  "Dark matter": "very rare",
};
const SURVEY_TYPES = ["mining", "forge", "archive", "frontier"] as const;
type MineralMap = Map<string, {
  galaxyId: number;
  x: number;
  y: number;
  name: string;
  resource: string;
  planetType: HomePlanet["type"];
  tier: HomePlanet["tier"];
  galaxyType: HomePlanet["type"];
}>;
function mineralKey(galaxyId: number, planetNumber: number) {
  return `${galaxyId}:${planetNumber}`;
}

function createPlanets(galaxy: Galaxy, homePlanet: HomePlanet | null, minerals: MineralMap | null): Planet[] {
  return Array.from({ length: PLANETS_PER_GALAXY }, (_, index): Planet | null => {
    const planetNumber = index + 1;
    const seed = (galaxy.id - 1) * PLANETS_PER_GALAXY + index;
    const slots = getPlanetBuildingSlots(galaxy.id, planetNumber);
    const resourceHash = (Math.imul(galaxy.id, 31) + index * 17) >>> 0;
    const controlled = galaxy.id === homePlanet?.galaxyId
      && planetNumber === homePlanet.planetNumber;
    const surveyedPlanet = minerals?.get(mineralKey(galaxy.id, planetNumber));
    const position = surveyedPlanet ?? (controlled ? homePlanet : null);
    if (!position) return null;
    const securityTier = surveyedPlanet?.tier
      ?? (controlled ? homePlanet.tier : "unknown");
    const zoneTier = securityTier === "unknown" ? getPlanetSecurityTier(galaxy.id, planetNumber) : securityTier;
    const resource = surveyedPlanet?.resource
      ?? (controlled ? homePlanet.resource : "Unavailable");
    return {
      id: planetNumber,
      name: surveyedPlanet?.name ?? (controlled ? homePlanet.name : `Planet ${String(planetNumber).padStart(2, "0")}`),
      x: position.x,
      y: position.y,
      type: surveyedPlanet?.planetType ?? (controlled ? homePlanet.type : "unknown"),
      resource,
      resourceRarity: MINERAL_RARITIES[resource] ?? "unknown",
      level: (seed % 5) + 1,
      zoneLevel: zoneTier === "hardcore" ? 5 : zoneTier === "medium" ? 3 : 1,
      systemLevel: galaxy.systemLevel,
      securityTier,
      environment: ENVIRONMENTS[resourceHash % ENVIRONMENTS.length],
      weather: WEATHER_TYPES[(resourceHash >>> 4) % WEATHER_TYPES.length],
      population: 12_000 + (resourceHash % 988_000),
      buildingSlots: slots.capacity,
      usedSlots: resourceHash % 5,
      oreReserve: resourceHash % 6 === 0 ? 0 : getPlanetOreReserve(galaxy.id, planetNumber),
      controlled,
      activity: seed % 7 === 0 ? "PvP" : seed % 3 === 0 ? "PvE / PvP" : "PvE",
    };
  }).filter((planet): planet is Planet => planet !== null);
}

export function GalaxyMap({
  ships,
  selectedShipId,
  onSelectShip,
  onScanThreats,
  hotkeys,
  commandDeckHost,
  miningStatus,
  miningStatusError,
  homePlanet,
  gameSeason,
  discoveredGalaxyIds,
  surveyedGalaxyIds,
  explorationError,
  token,
  planetWindowLayout,
  onPlanetWindowLayoutChange,
  onFleetUpdated,
  planetWindowPinned,
  onTogglePlanetWindowPin,
  controlsEnabled,
  isAdmin,
  adminMode,
  fogEnabled,
  showGalaxyIndexRequest,
  isActive,
  inventoryOpen,
  onInventory,
  fleetToolWindow,
  onFleetToolWindowChange,
  hotbarOrder,
  mineHotbarRequest,
  laserHotbarRequest,
  zoomRequest,
}: GalaxyMapProps) {
  const galaxies = useMemo(
    () => createGalaxies(homePlanet?.galaxyId ?? null, gameSeason, true)
      .map((galaxy) => ({ ...galaxy, ...getGalaxyChartPosition(galaxy.id) })),
    [homePlanet?.galaxyId, gameSeason],
  );
  const discoveredIds = useMemo(() => new Set(discoveredGalaxyIds), [discoveredGalaxyIds]);
  const surveyedIds = useMemo(() => new Set(surveyedGalaxyIds), [surveyedGalaxyIds]);
  const [minerals, setMinerals] = useState<MineralMap | null>(null);
  const [mineralsError, setMineralsError] = useState<string | null>(null);
  const surveyedKey = surveyedGalaxyIds.join(",");
  useEffect(() => {
    if (!token) {
      setMinerals(null);
      setMineralsError(null);
      return;
    }
    let cancelled = false;
    setMinerals(null);
    setMineralsError(null);
    api.surveyedMinerals(token).then((result) => {
      if (!cancelled) {
        setMinerals(new Map(result.map((entry) => [mineralKey(entry.galaxyId, entry.planetNumber), entry])));
      }
    }).catch((error: unknown) => {
      if (!cancelled) {
        console.error("Failed to load surveyed minerals:", error);
        setMineralsError(error instanceof Error ? error.message : "Unable to load surveyed minerals.");
      }
    });
    return () => { cancelled = true; };
  }, [token, surveyedKey, homePlanet?.id]);
  const [showExplored, setShowExplored] = useState(true);
  const [showUnexplored, setShowUnexplored] = useState(true);
  const [oreFilter, setOreFilter] = useState("all");
  const [galaxyTypeFilter, setGalaxyTypeFilter] = useState<GalaxyType | "all">("all");
  const [planetTypeFilter, setPlanetTypeFilter] = useState<GalaxyType | "all">("all");
  const [securityFilter, setSecurityFilter] = useState<PlanetSecurityTier | "all">("all");
  const [mapSearch, setMapSearch] = useState("");
  const [miningData, setMiningData] = useState<MiningSnapshot | null>(null);
  const [miningError, setMiningError] = useState<string | null>(null);
  const [miningWorking, setMiningWorking] = useState(false);
  const miningWorkingRef = useRef(false);
  const [miningRefresh, setMiningRefresh] = useState(0);
  const [lastMiningTarget, setLastMiningTarget] = useState<{
    shipId: string;
    planetKey: string;
    rockId: number;
    ready: boolean;
  } | null>(null);
  const selectedShip = ships.find((ship) => ship.id === selectedShipId) ?? ships[0];
  const [selectedGalaxy, setSelectedGalaxy] = useState<Galaxy | null>(null);
  useEffect(() => {
    setSelectedGalaxy((current) => current ? galaxies.find((galaxy) => galaxy.id === current.id) ?? current : null);
  }, [galaxies]);
  const [sitePlanet, setSitePlanet] = useState<Planet | null>(null);
  const [lastGalaxyId, setLastGalaxyId] = useState<number | null>(null);
  const [lastPlanet, setLastPlanet] = useState<{ galaxyId: number; planetId: number } | null>(null);
  const [viewport, setViewport] = useState(DEFAULT_MAP_VIEWPORT);
  const minZoom = selectedGalaxy ? 1 : GALAXY_MIN_ZOOM;
  const halfExtent = selectedGalaxy ? 50 : GALAXY_MAP_HALF_EXTENT;
  const mapRef = useRef<HTMLElement | null>(null);
  const inventoryPanelRef = useRef<HTMLElement | null>(null);
  useOutsidePointerDown(inventoryPanelRef, inventoryOpen, onInventory, ".galaxy-command-bar, .topnav__inventory");
  const dragRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const handledZoomRequest = useRef(0);
  const handledGalaxyIndexRequest = useRef(0);
  const initialGalaxyFocus = useRef<{ homeId: number; awaitingShip: boolean; viewport: MapViewport } | null>(null);
  useEffect(() => {
    if (!homePlanet) {
      initialGalaxyFocus.current = null;
      return;
    }
    const focus = initialGalaxyFocus.current;
    const home = galaxies.find((galaxy) => galaxy.id === homePlanet.galaxyId);
    if (!focus || focus.homeId !== homePlanet.galaxyId) {
      const initialViewport = getGalaxyIndexViewport(selectedShip, galaxies, home, performance.now());
      initialGalaxyFocus.current = { homeId: homePlanet.galaxyId, awaitingShip: !selectedShip, viewport: initialViewport };
      if (!selectedGalaxy) setViewport(initialViewport);
    } else if (focus.awaitingShip && selectedShip) {
      focus.awaitingShip = false;
      if (!selectedGalaxy) {
        const shipViewport = getGalaxyIndexViewport(selectedShip, galaxies, home, performance.now());
        setViewport((current) => current.zoom === focus.viewport.zoom && current.x === focus.viewport.x && current.y === focus.viewport.y
          ? shipViewport : current);
      }
    }
  }, [galaxies, homePlanet, selectedGalaxy, selectedShip]);
  useEffect(() => {
    if (!zoomRequest || zoomRequest.sequence <= handledZoomRequest.current) return;
    handledZoomRequest.current = zoomRequest.sequence;
    if (!controlsEnabled || sitePlanet) return;
    setViewport((current) => zoomMap(current, zoomRequest.direction === 1 ? 1.25 : 1 / 1.25, 50, 50, minZoom, halfExtent));
  }, [zoomRequest, controlsEnabled, sitePlanet, minZoom, halfExtent]);
  useEffect(() => {
    const element = mapRef.current;
    if (!element || !controlsEnabled || sitePlanet) return;
    function onWheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || !(event.target instanceof Element) || !event.target.closest(".galaxy-map__planets")) return;
      event.preventDefault();
      const bounds = element!.getBoundingClientRect();
      const x = ((event.clientX - bounds.left) / bounds.width) * 100;
      const y = ((event.clientY - bounds.top) / bounds.height) * 100;
      setViewport((current) => zoomMap(current, event.deltaY < 0 ? 1.25 : 1 / 1.25, x, y, minZoom, halfExtent));
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [controlsEnabled, sitePlanet, minZoom, halfExtent]);
  const planets = useMemo(
    () => selectedGalaxy ? createPlanets(selectedGalaxy, homePlanet, minerals) : [],
    [selectedGalaxy, homePlanet, minerals],
  );
  const visiblePlanets = useMemo(
    () => planets.filter((planet) => (
      planet.controlled || (surveyedIds.has(selectedGalaxy?.id ?? -1)
        && minerals?.has(mineralKey(selectedGalaxy?.id ?? -1, planet.id)))
    )),
    [planets, selectedGalaxy?.id, surveyedIds, minerals],
  );
  const surveys = useMemo(() => {
    const result = new Map<number, SystemSurvey>();
    for (const planet of minerals?.values() ?? []) {
      let survey = result.get(planet.galaxyId);
      if (!survey) {
        survey = { type: planet.galaxyType, planets: [] };
        result.set(planet.galaxyId, survey);
      }
      survey.type = planet.galaxyType;
      survey.planets.push({ name: planet.name, resource: planet.resource, type: planet.planetType, securityTier: planet.tier });
    }
    if (homePlanet && !minerals?.has(mineralKey(homePlanet.galaxyId, homePlanet.planetNumber))) {
      let survey = result.get(homePlanet.galaxyId);
      if (!survey) {
        survey = { type: null, planets: [] };
        result.set(homePlanet.galaxyId, survey);
      }
      survey.planets.push({ name: homePlanet.name, resource: homePlanet.resource, type: homePlanet.type, securityTier: homePlanet.tier });
    }
    return result;
  }, [homePlanet, minerals]);
  const filteredGalaxies = useMemo(
    () => filterMapGalaxies(galaxies, discoveredIds, surveys, showExplored, galaxyTypeFilter, oreFilter, planetTypeFilter, securityFilter, mapSearch),
    [galaxies, discoveredIds, surveys, showExplored, galaxyTypeFilter, oreFilter, planetTypeFilter, securityFilter, mapSearch],
  );
  const unexploredSignals = useMemo(
    () => unexploredMapGalaxies(galaxies, discoveredIds),
    [galaxies, discoveredIds],
  );
  const showSignals = showUnexplored && galaxyTypeFilter === "all" && oreFilter === "all"
    && planetTypeFilter === "all" && securityFilter === "all" && !mapSearch.trim();
  const filteredPlanets = filterMapPlanets(visiblePlanets, oreFilter, planetTypeFilter, securityFilter, mapSearch);
  const miningShipId = selectedShip?.id;
  const miningKey = `${miningShipId ?? ""}:${selectedShip?.locationPlanetId ?? ""}:${selectedShip?.status ?? ""}`;
  const siteShipAtPlanet = Boolean(sitePlanet && selectedGalaxy && selectedShip
    && selectedShip.locationGalaxyId === selectedGalaxy.id
    && selectedShip.locationPlanetNumber === sitePlanet.id
    && ["docked", "idle"].includes(selectedShip.status));
  const miningVisible = isActive && siteShipAtPlanet;
  const currentMining = currentMiningSnapshot(miningData, miningKey, token, miningVisible);
  const miningLocation = currentMining?.location ?? null;
  useEffect(() => {
    if (!miningVisible || !miningShipId) {
      setMiningData(null);
      setMiningError(null);
      return;
    }
    if (!token) {
      setMiningData(null);
      setMiningError("Sign in to load local mining contacts.");
      return;
    }
    let cancelled = false;
    let inFlight = false;
    let pending = false;
    let lastStartedAt = 0;
    let refreshTimer: number | undefined;
    let lastMultiplier: number | undefined;
    let subscribedSocket: Socket | null = null;
    setMiningData(null);
    setMiningError(null);
    const queueRefresh = () => {
      if (cancelled || document.hidden) return;
      pending = true;
      if (inFlight || refreshTimer !== undefined) return;
      const delay = Math.max(0, lastStartedAt + 1000 - Date.now());
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        pending = false;
        void refresh();
      }, delay);
    };
    const refresh = async () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      lastStartedAt = Date.now();
      try {
        const status = await api.miningLocation(token, miningShipId);
        if (!cancelled) {
          lastMultiplier = status.miningCycle?.timeMultiplier;
          setMiningData({ key: miningKey, token, location: status, sampledAt: performance.now() });
          setMiningError(null);
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to load local mining contacts:", error);
          setMiningData(null);
          setMiningError(error instanceof Error ? error.message : "Unable to load local mining contacts.");
        }
      } finally {
        inFlight = false;
        if (pending && !cancelled) queueRefresh();
      }
    };
    const onFleetUpdate = (update: FleetUpdate) => {
      if (update.resources.includes("mining")) queueRefresh();
    };
    const onSimulationStatus = (status: { timeMultiplier: number }) => {
      if (lastMultiplier !== undefined && status.timeMultiplier !== lastMultiplier) queueRefresh();
    };
    const onSocketChange = (socket: Socket | null) => {
      if (subscribedSocket) {
        subscribedSocket.off("fleet:update", onFleetUpdate);
        subscribedSocket.off("simulation:status", onSimulationStatus);
        subscribedSocket.off("connect", queueRefresh);
      }
      subscribedSocket = socket;
      if (socket) {
        socket.on("fleet:update", onFleetUpdate);
        socket.on("simulation:status", onSimulationStatus);
        socket.on("connect", queueRefresh);
      }
    };
    void refresh();
    const unsubscribe = subscribeSocket(onSocketChange);
    const interval = window.setInterval(queueRefresh, 15_000);
    const onVisibilityChange = () => { if (!document.hidden) queueRefresh(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unsubscribe();
      onSocketChange(null);
    };
  }, [miningVisible, miningShipId, miningKey, token, miningRefresh]);
  async function updateMining(action: "scan" | "select" | "stop", rockId?: number) {
    if (!token || !miningShipId || miningWorkingRef.current) return false;
    miningWorkingRef.current = true;
    setMiningWorking(true);
    setMiningError(null);
    try {
      if (action === "scan") await api.scanPlanetRocks(token, miningShipId);
      else if (action === "stop") await api.stopMining(token, miningShipId);
      else if (rockId !== undefined) await api.selectMiningRock(token, miningShipId, rockId);
      else throw new Error("Choose a rock to mine.");
      if (action === "stop") setMiningData(null);
      if (action === "select" && rockId !== undefined && selectedShip && sitePlanet && selectedGalaxy) {
        setLastMiningTarget({
          shipId: selectedShip.id,
          planetKey: `${selectedGalaxy.id}:${sitePlanet.id}`,
          rockId,
          ready: true,
        });
      }
      setMiningRefresh((current) => current + 1);
      return true;
    } catch (error) {
      console.error("Mining action failed:", error);
      setMiningError(error instanceof Error ? error.message : "Unable to update mining.");
      return false;
    } finally {
      miningWorkingRef.current = false;
      setMiningWorking(false);
    }
  }
  const [selectedPlanet, setSelectedPlanet] = useState<Planet | null>(null);
  useEffect(() => {
    if (selectedGalaxy) setLastGalaxyId(selectedGalaxy.id);
    const planet = selectedPlanet ?? sitePlanet;
    if (selectedGalaxy && planet) setLastPlanet({ galaxyId: selectedGalaxy.id, planetId: planet.id });
  }, [selectedGalaxy, selectedPlanet, sitePlanet]);
  useEffect(() => {
    setLastGalaxyId(null);
    setLastPlanet(null);
  }, [token]);
  const navigationGalaxyId = selectedGalaxy?.id ?? lastGalaxyId;
  const navigationGalaxy = galaxies.find((galaxy) => galaxy.id === navigationGalaxyId
    && (galaxy.controlled || discoveredIds.has(galaxy.id))) ?? null;
  const navigationPlanetId = (selectedPlanet ?? sitePlanet)?.id
    ?? (lastPlanet && lastPlanet.galaxyId === navigationGalaxy?.id ? lastPlanet.planetId : null);
  const navigationPlanet = navigationGalaxy && navigationPlanetId !== null
    && ((surveyedIds.has(navigationGalaxy.id) && minerals?.has(mineralKey(navigationGalaxy.id, navigationPlanetId)))
      || (homePlanet?.galaxyId === navigationGalaxy.id && homePlanet.planetNumber === navigationPlanetId))
    ? createPlanets(navigationGalaxy, homePlanet, minerals).find((planet) => planet.id === navigationPlanetId) ?? null
    : null;
  const [commandPlanet, setCommandPlanet] = useState<Planet | null>(null);
  const [commandGalaxy, setCommandGalaxy] = useState<Galaxy | null>(null);
  const [shipWindowOpen, setShipWindowOpen] = useState(false);
  const [shipSlotTotal, setShipSlotTotal] = useState(4);
  const SHIP_DOCK_SLOTS = 7;
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const load = () => fleetApi.shipSlots(token).then((slots) => { if (!cancelled) setShipSlotTotal(slots.total); }).catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 30000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [token, ships.length]);
  const [centerRequest, setCenterRequest] = useState<string | null>(null);
  const [commandWorking, setCommandWorking] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const commandRef = useRef<HTMLDivElement | null>(null);
  const commandOpen = commandPlanet !== null || commandGalaxy !== null;
  const commandPlanetHasShip = Boolean(commandPlanet && selectedGalaxy && selectedShip
    && selectedShip.locationGalaxyId === selectedGalaxy.id
    && selectedShip.locationPlanetNumber === commandPlanet.id
    && ["docked", "idle"].includes(selectedShip.status));
  const closeCommand = useCallback(() => { setCommandPlanet(null); setCommandGalaxy(null); }, []);
  useOutsidePointerDown(commandRef, commandOpen, closeCommand);
  useEscapeWindow(commandOpen, 35, closeCommand);
  const [notice, setNotice] = useState("Sector map synchronized");
  const [departing, setDeparting] = useState<{ shipId: string; galaxyId: number; planetId: number; crossGalaxy: boolean; galaxyViewport: MapViewport } | null>(null);
  useEscapeWindow(selectedPlanet !== null && !planetWindowPinned, 40, () => setSelectedPlanet(null));
  const previousShip = useRef<Ship | undefined>(undefined);
  useEffect(() => {
    const previous = previousShip.current;
    previousShip.current = selectedShip;
    if (!isActive) return;
    const transition = getShipViewTransition(previous, selectedShip);
    if (transition === "arrival" && selectedShip?.locationGalaxyId != null && selectedShip.locationPlanetNumber != null) {
      const galaxy = galaxies.find((entry) => entry.id === selectedShip.locationGalaxyId);
      if (!galaxy) return;
      const planet = createPlanets(galaxy, homePlanet, minerals).find((entry) => entry.id === selectedShip.locationPlanetNumber);
      if (!planet) {
        previousShip.current = previous;
        return;
      }
      setDeparting(null);
      setSelectedGalaxy(galaxy);
      setSitePlanet(planet);
      setSelectedPlanet(null);
      setViewport(DEFAULT_MAP_VIEWPORT);
      setNotice(`${selectedShip.name} arrived at ${planet.name}`);
    } else if (transition === "departure" && sitePlanet && selectedGalaxy
      && previous?.locationGalaxyId === selectedGalaxy.id
      && previous.locationPlanetNumber === sitePlanet.id) {
      setDeparting({
        shipId: previous.id,
        galaxyId: selectedGalaxy.id,
        planetId: sitePlanet.id,
        crossGalaxy: Boolean(selectedShip?.movement && selectedShip.movement.destinationGalaxyId !== selectedGalaxy.id),
        galaxyViewport: getGalaxyIndexViewport(selectedShip, galaxies, selectedGalaxy, performance.now()),
      });
      setNotice(`${selectedShip?.name} departed ${sitePlanet.name}`);
    }
  }, [selectedShip, isActive, galaxies, homePlanet, minerals, sitePlanet, selectedGalaxy]);
  useEffect(() => {
    if (!departing) return;
    if (sitePlanet?.id !== departing.planetId || selectedGalaxy?.id !== departing.galaxyId
      || selectedShip?.id !== departing.shipId) {
      setDeparting(null);
      return;
    }
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800;
    const timer = window.setTimeout(() => {
      setSitePlanet(null);
      setSelectedPlanet(null);
      if (departing.crossGalaxy) setSelectedGalaxy(null);
      setViewport(departing.crossGalaxy ? departing.galaxyViewport : DEFAULT_MAP_VIEWPORT);
      setDeparting(null);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [departing, sitePlanet?.id, selectedGalaxy?.id, selectedShip?.id]);
  useEffect(() => {
    setSelectedPlanet((current) => {
      const updated = planets.find((planet) => planet.id === current?.id);
      if (!current || !updated || (current.name === updated.name && current.resource === updated.resource
        && current.resourceRarity === updated.resourceRarity && current.type === updated.type
        && current.securityTier === updated.securityTier && current.x === updated.x && current.y === updated.y)) return current;
      return { ...current, name: updated.name, resource: updated.resource, resourceRarity: updated.resourceRarity, type: updated.type, securityTier: updated.securityTier, x: updated.x, y: updated.y };
    });
  }, [planets]);
  useEffect(() => {
    setSitePlanet((current) => {
      const updated = planets.find((planet) => planet.id === current?.id);
      if (!current || !updated || (current.name === updated.name && current.resource === updated.resource
        && current.resourceRarity === updated.resourceRarity && current.type === updated.type
        && current.securityTier === updated.securityTier && current.x === updated.x && current.y === updated.y)) return current;
      return { ...current, name: updated.name, resource: updated.resource, resourceRarity: updated.resourceRarity, type: updated.type, securityTier: updated.securityTier, x: updated.x, y: updated.y };
    });
  }, [planets]);
  const focusMiningTarget = useCallback(() => {
    if (sitePlanet) {
      setSelectedPlanet(sitePlanet);
    } else if (selectedGalaxy && visiblePlanets[0]) {
      setSelectedPlanet(visiblePlanets[0]);
    } else if (homePlanet) {
      const homeGalaxy = galaxies.find((galaxy) => galaxy.id === homePlanet.galaxyId);
      if (homeGalaxy) {
        setSelectedGalaxy(homeGalaxy);
        setSelectedPlanet(createPlanets(homeGalaxy, homePlanet, minerals).find((planet) => planet.id === homePlanet.planetNumber) ?? null);
      }
    }
  }, [galaxies, homePlanet, minerals, selectedGalaxy, sitePlanet, visiblePlanets]);
  const miningPlanetKey = selectedGalaxy && sitePlanet
    ? `${selectedGalaxy.id}:${sitePlanet.id}`
    : null;
  const onFocusMiningRock = useCallback((rockId: number, atRock: boolean) => {
    if (!selectedShip || !miningPlanetKey) return;
    setLastMiningTarget((current) => (
      current?.shipId === selectedShip.id
        && current.planetKey === miningPlanetKey
        && current.rockId === rockId
        && current.ready === atRock
        ? current
        : { shipId: selectedShip.id, planetKey: miningPlanetKey, rockId, ready: atRock }
    ));
  }, [miningPlanetKey, selectedShip?.id]);
  const handledMineRequest = useRef(0);
  useEffect(() => {
    if (mineHotbarRequest <= handledMineRequest.current) return;
    handledMineRequest.current = mineHotbarRequest;
    focusMiningTarget();
  }, [focusMiningTarget, mineHotbarRequest]);
  function toggleMiningLaser() {
    if (!controlsEnabled) return;
    if (!sitePlanet || !selectedGalaxy) {
      focusMiningTarget();
      setNotice("Open the selected ship's planet mining view to use its laser.");
      return;
    }
    if (!siteShipAtPlanet || !selectedShip) {
      setNotice("The selected ship must be docked at this planet to use its laser.");
      return;
    }
    if (selectedShip.miningTool !== "laser_cutter") {
      setNotice("Equip a laser cutter on the selected ship first.");
      return;
    }
    if (!miningLocation) {
      setNotice("Mining status is still loading for this planet.");
      return;
    }
    if (miningWorkingRef.current) {
      setNotice("A mining command is already in progress.");
      return;
    }
    if (miningLocation.miningCycle) {
      void updateMining("stop");
      return;
    }
    const planetKey = `${selectedGalaxy.id}:${sitePlanet.id}`;
    const selectedRock = lastMiningTarget?.shipId === selectedShip.id
      && lastMiningTarget.planetKey === planetKey && lastMiningTarget.ready
      ? miningLocation.rocks.find((rock) => rock.id === lastMiningTarget.rockId)
      : undefined;
    if (selectedRock?.canMine && selectedRock.oreRemaining > 0 && selectedRock.distanceKm <= 90_000) {
      void updateMining("select", selectedRock.id);
      return;
    }
    if (!miningLocation.scanned) setNotice("Scan this planet before starting its mining laser.");
    else if (lastMiningTarget?.shipId === selectedShip.id
      && lastMiningTarget.planetKey === planetKey && !lastMiningTarget.ready) {
      setNotice("Fly the selected ship to the focused rock before activating its laser.");
    } else setNotice("Focus a mineable rock with ore remaining before activating the laser.");
  }
  const handledLaserRequest = useRef(0);
  useEffect(() => {
    if (laserHotbarRequest <= handledLaserRequest.current) return;
    handledLaserRequest.current = laserHotbarRequest;
    if (controlsEnabled) toggleMiningLaser();
  }, [controlsEnabled, laserHotbarRequest, toggleMiningLaser]);
  useEffect(() => {
    if (showGalaxyIndexRequest <= handledGalaxyIndexRequest.current) return;
    handledGalaxyIndexRequest.current = showGalaxyIndexRequest;
    setSelectedGalaxy(null);
    setSelectedPlanet(null);
    setSitePlanet(null);
    setViewport(getGalaxyIndexViewport(selectedShip, galaxies, galaxies.find((galaxy) => galaxy.id === homePlanet?.galaxyId), performance.now()));
  }, [showGalaxyIndexRequest, galaxies, homePlanet?.galaxyId, selectedShip]);

  useEffect(() => {
    if (!isActive) setSelectedPlanet(null);
  }, [isActive]);
  useEffect(() => {
    setCommandPlanet(null);
    setCommandError(null);
    setMapSearch("");
  }, [selectedGalaxy?.id, isActive, sitePlanet]);

  const updateBuildingCount = useCallback((galaxyId: number, planetId: number, count: number) => {
    setSelectedPlanet((planet) => (
      selectedGalaxy?.id === galaxyId && planet?.id === planetId && planet.usedSlots !== count
        ? { ...planet, usedSlots: count }
        : planet
    ));
  }, [selectedGalaxy?.id]);

  function enterGalaxy(galaxy: Galaxy) {
    setSelectedGalaxy(galaxy);
    setSelectedPlanet(null);
    setSitePlanet(null);
    const target = createPlanets(galaxy, homePlanet, minerals).find((planet) =>
      selectedShip?.locationGalaxyId === galaxy.id
        ? planet.id === selectedShip.locationPlanetNumber
        : planet.controlled);
    setViewport(target ? centerMapOn(DEFAULT_MAP_VIEWPORT, target.x, target.y, 2, 50) : DEFAULT_MAP_VIEWPORT);
    setNotice(`${galaxy.name} navigation map opened`);
  }

  function leaveGalaxy() {
    setSelectedGalaxy(null);
    setSelectedPlanet(null);
    setSitePlanet(null);
    setViewport(getGalaxyIndexViewport(selectedShip, galaxies, selectedGalaxy ?? undefined, performance.now()));
    setNotice("Galaxy index synchronized");
  }

  function navigateToSystem() {
    if (!navigationGalaxy) return;
    enterGalaxy(navigationGalaxy);
    closeCommand();
  }

  function navigateToPlanet(mining: boolean) {
    if (!navigationGalaxy || !navigationPlanet) return;
    setSelectedGalaxy(navigationGalaxy);
    setSitePlanet(mining ? navigationPlanet : null);
    setSelectedPlanet(mining ? null : navigationPlanet);
    setViewport(DEFAULT_MAP_VIEWPORT);
    closeCommand();
  }

  function locateShip(ship: Ship) {
    if (sitePlanet || ship.locationGalaxyId == null) return;
    if (!getShipMapRoute(ship, selectedGalaxy?.id ?? null, galaxies, visiblePlanets)) {
      const movement = ship.status === "moving" ? ship.movement : null;
      const galaxy = galaxies.find((entry) => entry.id === ship.locationGalaxyId);
      if (movement && movement.destinationGalaxyId !== ship.locationGalaxyId) leaveGalaxy();
      else if (galaxy) enterGalaxy(galaxy);
    }
    setCenterRequest(ship.id);
  }

  useEffect(() => {
    if (!centerRequest) return;
    setCenterRequest(null);
    const ship = ships.find(({ id }) => id === centerRequest);
    if (!ship || sitePlanet) return;
    const route = getShipMapRoute(ship, selectedGalaxy?.id ?? null, galaxies, visiblePlanets);
    if (!route) {
      setNotice(`${ship.name} is not visible on this map yet`);
      return;
    }
    const progress = route.movement ? getShipProgress(route.movement, performance.now()) : 0;
    setViewport((current) => centerMapOn(
      current,
      route.from.x + (route.to.x - route.from.x) * progress,
      route.from.y + (route.to.y - route.from.y) * progress,
      selectedGalaxy ? 2 : 3,
      selectedGalaxy ? 50 : GALAXY_MAP_HALF_EXTENT,
    ));
    setNotice(`Centered on ${ship.name}`);
  }, [centerRequest, ships, sitePlanet, selectedGalaxy, galaxies, visiblePlanets]);

  function mineAtCommandPlanet() {
    if (!commandPlanet) return;
    if (commandPlanetHasShip) {
      setSitePlanet(commandPlanet);
      setSelectedPlanet(null);
      setViewport(DEFAULT_MAP_VIEWPORT);
      closeCommand();
    } else void runPlanetCommand("warp");
  }

  async function runPlanetCommand(action: "warp" | "slow" | "stop") {
    if (commandWorking) return;
    const targetGalaxy = commandGalaxy ?? selectedGalaxy;
    const targetPlanetNumber = commandGalaxy ? 1 : commandPlanet?.id;
    if (!token || !selectedShip || !targetGalaxy || targetPlanetNumber == null) {
      setCommandError("Sign in and select a ship and destination to issue commands.");
      return;
    }
    setCommandWorking(true);
    setCommandError(null);
    try {
      const result = action === "stop"
        ? await fleetApi.stopMovement(token, selectedShip.id)
        : await fleetApi.moveToPlanet(token, selectedShip.id, targetGalaxy.id, targetPlanetNumber, action);
      await onFleetUpdated();
      setNotice(result.message);
      closeCommand();
    } catch (error) {
      console.error("Planet command failed:", error);
      setCommandError(error instanceof Error ? error.message : "Unable to update ship travel.");
    } finally {
      setCommandWorking(false);
    }
  }

  function handleHotbarAction(action: HotbarAction) {
    if (action === "fleet") onFleetToolWindowChange("fleet");
    else if (action === "scanner") onFleetToolWindowChange("scanner");
    else if (action === "ship" && ships[0]) onSelectShip(ships[0].id);
    else if (action === "mine") focusMiningTarget();
    else if (action === "laser") toggleMiningLaser();
    else if (action === "inventory") onInventory();
  }

  return (
    <section ref={mapRef} className="galaxy-map" aria-label="Galaxy map">
      <div className="galaxy-map__grid" />
      {fogEnabled && <><div className="galaxy-map__nebula galaxy-map__nebula--cyan" />
      <div className="galaxy-map__nebula galaxy-map__nebula--amber" /></>}
      <div className="galaxy-map__header">
        <div>
          <div className="galaxy-map__eyebrow">Orion sector / live navigation</div>
          <h1>{sitePlanet ? `${sitePlanet.name} / Mining field` : selectedGalaxy?.name ?? "Galactic frontier"}</h1>
          <p>{sitePlanet ? `${selectedGalaxy?.name} · planet view` : selectedGalaxy ? `${visiblePlanets.length} worlds discovered · select one to inspect it` : `${discoveredIds.size} discovered systems · scan to find more`}</p>
          {mineralsError && <p role="alert">Minerals: {mineralsError}</p>}
        </div>
        <div className="galaxy-map__telemetry">
          <span><i className="telemetry-dot telemetry-dot--green" /> {selectedGalaxy ? planets.filter((planet) => planet.controlled).length : galaxies.filter((galaxy) => galaxy.controlled).length} controlled</span>
          <span><i className="telemetry-dot telemetry-dot--cyan" /> {ships.length || 0} ships online</span>
          <span><i className="telemetry-dot telemetry-dot--amber" /> 2D sector chart</span>
        </div>
      </div>

      {inventoryOpen && (
        <aside
          id="inventory-side-panel"
          ref={inventoryPanelRef}
          className="galaxy-map__inventory"
          aria-label="Inventory"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <header className="galaxy-map__inventory-header">
            <h2>Inventory</h2>
            <button type="button" className="inventory-panel__close" aria-label="Close inventory" onClick={onInventory}>×</button>
          </header>
          <InventoryPanel />
        </aside>
      )}

      <nav className="galaxy-map__navigation" aria-label="Map navigation">
        <button type="button" aria-current={!selectedGalaxy ? "page" : undefined} onClick={() => {
          leaveGalaxy();
          closeCommand();
        }}>Galaxy</button>
        <button type="button" title={navigationGalaxy?.name} disabled={!navigationGalaxy}
          aria-current={selectedGalaxy && !sitePlanet && !selectedPlanet ? "page" : undefined}
          onClick={navigateToSystem}>Star system</button>
        <button type="button" title={navigationPlanet?.name} disabled={!navigationPlanet}
          aria-current={selectedPlanet ? "page" : undefined}
          onClick={() => navigateToPlanet(false)}>Planet</button>
        <button type="button" title={navigationPlanet?.name} disabled={!navigationPlanet}
          aria-current={sitePlanet && !selectedPlanet ? "page" : undefined}
          onClick={() => navigateToPlanet(true)}>Mines</button>
      </nav>

      {!sitePlanet && (
        <MapResults
          galaxy={selectedGalaxy}
          galaxies={filteredGalaxies}
          planets={filteredPlanets}
          discoveredIds={discoveredIds}
          surveys={surveys}
          selectedPlanetId={selectedPlanet?.id ?? null}
          onGalaxy={enterGalaxy}
          onPlanet={(planet) => {
            closeCommand();
            setSelectedPlanet(planet);
          }}
        >
          <div className="galaxy-map__filters">
            <label className="galaxy-map__filter-select">Search {selectedGalaxy ? "planets" : "systems"}
              <input type="search" value={mapSearch} onChange={(event) => setMapSearch(event.target.value)} placeholder={selectedGalaxy ? "Planet name" : "System name"} />
            </label>
            <label><input type="checkbox" disabled /> Spying (planned)</label>
            <label><input type="checkbox" disabled /> Planetary interaction (planned)</label>
            {!selectedGalaxy && <label><input type="checkbox" checked={showExplored} onChange={(event) => setShowExplored(event.target.checked)} /> Explored systems</label>}
            {!selectedGalaxy && <label><input type="checkbox" checked={showUnexplored} onChange={(event) => setShowUnexplored(event.target.checked)} /> Unexplored signals</label>}
            {!selectedGalaxy ? (
              <label className="galaxy-map__filter-select">System type
                <select value={galaxyTypeFilter} onChange={(event) => {
                  const value = event.target.value;
                  if (value === "all") setGalaxyTypeFilter("all");
                  else {
                    const type = SURVEY_TYPES.find((entry) => entry === value);
                    if (type) setGalaxyTypeFilter(type);
                  }
                }}>
                  <option value="all">All system types</option>
                  {SURVEY_TYPES.map((type) => <option value={type} key={type}>{GALAXY_TYPE_DETAILS[type].label}</option>)}
                </select>
              </label>
            ) : null}
            <label className="galaxy-map__filter-select">Planet type
              <select value={planetTypeFilter} onChange={(event) => {
                const value = event.target.value;
                if (value === "all") setPlanetTypeFilter("all");
                else {
                  const type = SURVEY_TYPES.find((entry) => entry === value);
                  if (type) setPlanetTypeFilter(type);
                }
              }}>
                <option value="all">All planet types</option>
                {SURVEY_TYPES.map((type) => <option value={type} key={type}>{GALAXY_TYPE_DETAILS[type].label}</option>)}
              </select>
            </label>
            <label className="galaxy-map__filter-select">Security
              <select value={securityFilter} onChange={(event) => {
                const value = event.target.value;
                if (value === "all" || value === "safe" || value === "medium" || value === "hardcore") setSecurityFilter(value);
              }}>
                <option value="all">All security tiers</option>
                <option value="safe">Safe</option>
                <option value="medium">Medium</option>
                <option value="hardcore">Hardcore</option>
              </select>
            </label>
            <label className="galaxy-map__filter-select">Mineral
              <select value={oreFilter} onChange={(event) => setOreFilter(event.target.value)}>
                <option value="all">All minerals</option>
                <option value="Titanium">Titanium</option>
                <option value="Helium-3">Helium-3</option>
                <option value="Crystals">Crystals</option>
                <option value="Dark matter">Dark matter</option>
                <option value="Aetherite">Aetherite</option>
                <option value="Cindrium">Cindrium</option>
                <option value="Luminite">Luminite</option>
                <option value="Vesperite">Vesperite</option>
                <option value="Voidstone">Voidstone</option>
              </select>
            </label>
            <small>Unexplored signals have no known details and are hidden while filtering. Planet filters match the same known planet.</small>
          </div>
        </MapResults>
      )}

      {sitePlanet && selectedGalaxy ? (
        <PlanetMiningView
          key={`${selectedGalaxy.id}:${sitePlanet.id}:${selectedShip?.id ?? ""}`}
          planet={sitePlanet}
          galaxyId={selectedGalaxy.id}
          galaxyName={selectedGalaxy.name}
          galaxyType={selectedGalaxy.type}
          systemPlanets={visiblePlanets}
          ship={selectedShip}
          shipAtPlanet={siteShipAtPlanet}
          departing={departing?.shipId === selectedShip?.id && departing?.planetId === sitePlanet.id}
          location={siteShipAtPlanet ? miningLocation : null}
          sampledAt={currentMining?.sampledAt}
          error={siteShipAtPlanet ? miningError : null}
          working={miningWorking}
          controlsEnabled={controlsEnabled}
          onScan={() => void updateMining("scan")}
          onFocusRock={onFocusMiningRock}
          onMine={(rockId) => void updateMining("select", rockId)}
          onStop={() => updateMining("stop")}
          onOperations={setSelectedPlanet}
        />
      ) : <div
        className={`galaxy-map__planets${selectedGalaxy ? "" : " galaxy-map__planets--systems"}${viewport.zoom >= (selectedGalaxy ? 1.5 : 3) ? " galaxy-map__planets--labels" : ""}`}
        onPointerDown={(event) => {
          if (!controlsEnabled || event.button !== 0 || event.target !== event.currentTarget) return;
          dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          setViewport((current) => panMap(current, (event.clientX - drag.x) / bounds.width * 100, (event.clientY - drag.y) / bounds.height * 100, halfExtent));
          dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}
      >
        {selectedGalaxy && <div className="galaxy-map__ambient-traffic" aria-hidden="true">
          <span /><span /><span />
        </div>}
        {!selectedGalaxy && showSignals && unexploredSignals.map((signal) => (
          <span key={signal.id} className="galaxy-map__signal" aria-hidden="true"
            style={{ left: `${mapPosition(signal.x, viewport.zoom, viewport.x)}%`, top: `${mapPosition(signal.y, viewport.zoom, viewport.y)}%` }} />
        ))}
        {(selectedGalaxy ? filteredPlanets : filteredGalaxies).map((marker) => {
          const planetMarker = "resource" in marker;
          const label = `${marker.name} - ${marker.weather}${planetMarker ? ` · ${marker.resource}` : ""}`;
          return (
            <button
              key={marker.id}
              className={`planet planet--weather-${getWeatherColor(marker.weather)} ${planetMarker && selectedPlanet?.id === marker.id ? "planet--selected" : ""} ${marker.controlled ? "planet--controlled" : ""}`}
              style={{ left: `${mapPosition(marker.x, viewport.zoom, viewport.x)}%`, top: `${mapPosition(marker.y, viewport.zoom, viewport.y)}%` }}
              onClick={() => {
                if (planetMarker) {
                  setSelectedPlanet(null);
                  setCommandError(null);
                  setCommandGalaxy(null);
                  setCommandPlanet(marker);
                } else {
                  setCommandError(null);
                  setCommandPlanet(null);
                  setCommandGalaxy(marker);
                }
              }}
              title={label}
              aria-label={label}
            >
              <span
                className={`planet__orb${planetMarker ? " planet__orb--world" : ""}`}
                style={planetMarker ? { animationDelay: `${-(marker.id % 10) * 0.7}s` } : undefined}
              />
              <span className="planet__label">{marker.name}</span>
            </button>
          );
        })}
        {ships.map((ship) => {
          const route = getShipMapRoute(ship, selectedGalaxy?.id ?? null, galaxies, visiblePlanets);
          const movement = ship.movement;
          const destinationGalaxy = galaxies.find((galaxy) => galaxy.id === movement?.destinationGalaxyId);
          const destinationPlanet = movement && minerals?.get(mineralKey(movement.destinationGalaxyId, movement.destinationPlanetNumber));
          const planetName = destinationPlanet?.name
            ?? (movement && homePlanet?.galaxyId === movement.destinationGalaxyId && homePlanet.planetNumber === movement.destinationPlanetNumber
              ? homePlanet.name : `Planet ${String(movement?.destinationPlanetNumber ?? "").padStart(2, "0")}`);
          const destinationLabel = `${planetName} · ${destinationGalaxy?.name ?? `System ${movement?.destinationGalaxyId}`}`;
          return route && <ShipMapMarker key={ship.id} ship={ship} route={route} viewport={viewport} isActive={isActive}
            selected={ship.id === selectedShip?.id} destinationLabel={destinationLabel} />;
        })}
      </div>}

      {((commandPlanet && selectedGalaxy) || (commandGalaxy && !selectedGalaxy)) && !sitePlanet && (() => {
        const target = commandGalaxy ?? commandPlanet!;
        const canTravel = Boolean(selectedShip) && ["idle", "docked"].includes(selectedShip!.status)
          && (!commandGalaxy || commandGalaxy.controlled || surveyedIds.has(commandGalaxy.id));
        return <div ref={commandRef} className={commandGalaxy ? "planet-command-wheel" : "planet-command-wheel planet-command-wheel--planet"}
          style={{
            left: `clamp(90px, ${mapPosition(target.x, viewport.zoom, viewport.x)}%, calc(100% - 90px))`,
            top: `clamp(90px, ${mapPosition(target.y, viewport.zoom, viewport.y)}%, calc(100% - 90px))`,
          }}
          role="group" aria-label={`${target.name} ship commands`}>
          <div className="planet-command-wheel__center"><strong>{target.name}</strong><small>{selectedShip?.name ?? "Select a ship"}</small></div>
          <button type="button" className="planet-command-wheel__warp" disabled={commandWorking || !canTravel} onClick={() => void runPlanetCommand("warp")}>Warp</button>
          <button type="button" className="planet-command-wheel__slow" disabled={commandWorking || !canTravel} onClick={() => void runPlanetCommand("slow")}>Slow<br /><small>½ fuel</small></button>
          <button type="button" className="planet-command-wheel__stop" disabled={commandWorking || selectedShip?.status !== "moving"} onClick={() => void runPlanetCommand("stop")}>Stop</button>
          {!commandGalaxy && <button type="button" className="planet-command-wheel__mine" disabled={commandWorking || !selectedShip || (!commandPlanetHasShip && selectedShip.status !== "idle" && selectedShip.status !== "docked")} onClick={mineAtCommandPlanet}>Mine{!commandPlanetHasShip && <><br /><small>warp &amp; mine</small></>}</button>}
          <button type="button" className="planet-command-wheel__details" onClick={() => {
            if (commandGalaxy) enterGalaxy(commandGalaxy);
            else setSelectedPlanet(commandPlanet);
            closeCommand();
          }}>{commandGalaxy ? "Enter" : "Details"}</button>
          <button type="button" className="planet-command-wheel__close" aria-label="Close commands" onClick={closeCommand}>×</button>
          {commandError && <p className="planet-command-wheel__error" role="alert">{commandError}</p>}
        </div>;
      })()}

      {((commandPlanet && selectedGalaxy) || (commandGalaxy && !selectedGalaxy)) && !sitePlanet && (() => {
        const target = commandGalaxy ?? commandPlanet!;
        const origin = selectedShip
          ? getShipMapRoute(selectedShip, selectedGalaxy?.id ?? null, galaxies, visiblePlanets)
          : null;
        return <TravelPlan ship={selectedShip} from={origin && !origin.movement ? origin.from : null} to={target} destination={target.name} />;
      })()}

      {!sitePlanet && <div className="galaxy-map__legend">
        {selectedGalaxy && <span>Ambient traffic is decorative, not player locations.</span>}
        {!selectedGalaxy && <span><i className="legend-dot weather-dot--unknown" /> unexplored signal</span>}
        <span>Chart positions match travel and scanning coordinates.</span>
        <span><i className="legend-dot weather-dot--clear" /> clear</span>
        <span><i className="legend-dot weather-dot--rain" /> rain</span>
        <span><i className="legend-dot weather-dot--storm" /> storms</span>
        <span><i className="legend-dot weather-dot--dust" /> dust / debris</span>
        <span><i className="legend-dot weather-dot--cold" /> ice / cold</span>
        <span><i className="legend-dot weather-dot--solar" /> solar / plasma</span>
        <span><i className="legend-dot weather-dot--mist" /> mist / aurora</span>
      </div>}

      {selectedPlanet && selectedGalaxy && (
        <PlanetCommandPanel
          planet={selectedPlanet}
          miningStatus={miningStatus}
          miningStatusError={miningStatusError}
          galaxyId={selectedGalaxy.id}
          token={token}
          ships={ships}
          selectedShipId={selectedShip?.id ?? null}
          onClose={() => setSelectedPlanet(null)}
          onOpenMiningView={() => {
            setSitePlanet(selectedPlanet);
            setSelectedPlanet(null);
          }}
          onScanThreats={onScanThreats}
          onFleetUpdated={onFleetUpdated}
          onBuildingsUpdated={updateBuildingCount}
          windowLayout={planetWindowLayout}
          onWindowLayoutChange={onPlanetWindowLayoutChange}
          pinned={planetWindowPinned}
          onTogglePin={onTogglePlanetWindowPin}
          isAdmin={isAdmin}
          adminMode={adminMode}
        />
      )}

      <div className="galaxy-map__controls">
        {!sitePlanet && <>
          <button type="button" aria-label="Zoom out map" disabled={viewport.zoom <= minZoom} onClick={() => setViewport((current) => zoomMap(current, 1 / 1.25, 50, 50, minZoom, halfExtent))}>−</button>
          <span aria-label="Map zoom">{Math.round(viewport.zoom * 100)}%</span>
          <button type="button" aria-label="Zoom in map" disabled={viewport.zoom >= MAX_ZOOM} onClick={() => setViewport((current) => zoomMap(current, 1.25, 50, 50, minZoom, halfExtent))}>+</button>
        </>}
        <span aria-live="polite">{explorationError ?? notice}</span>
      </div>

      {shipWindowOpen && selectedShip && !sitePlanet && (
        <ShipWindow ship={selectedShip} token={token} onFleetUpdated={onFleetUpdated} isActive={isActive} onClose={() => setShipWindowOpen(false)} onLocate={() => locateShip(selectedShip)} />
      )}

      {commandDeckHost && createPortal(
        <div className="galaxy-hud-dock">
          <div className="ship-dock">
            <div className="ship-dock__heading"><span>Your fleet</span><span>{ships.length}/{shipSlotTotal}</span></div>
            <div className="ship-dock__ships">
              {ships.slice(0, shipSlotTotal).map((ship) => (
                <button key={ship.id} className={selectedShipId === ship.id ? "ship-card ship-card--selected" : "ship-card"} onClick={() => {
                  onSelectShip(ship.id);
                  locateShip(ship);
                  setShipWindowOpen((open) => !(open && selectedShipId === ship.id));
                }}>
                  <span className="ship-card__icon">{ship.status === "combat" ? "!" : "+"}</span>
                  <span><strong>{ship.name}</strong><small>{ship.status} / {ship.location}{ship.status === "moving" && !ship.movement ? " · route display unavailable" : ""}</small>
                    {ship.status === "moving" && ship.movement && <small><TravelEta movement={ship.movement} isActive={isActive} />{ship.speedRating != null ? ` · Engine ${ship.speedRating}` : ""}</small>}
                    <ShipFuelBar ship={ship} isActive={isActive} />
                  </span>
                </button>
              ))}
              {Array.from({ length: Math.max(0, shipSlotTotal - ships.length) }, (_, index) => (
                <div key={`empty-${index}`} className="ship-card ship-card--empty" aria-label="Empty ship slot">
                  <span className="ship-card__icon">+</span><span><strong>Empty slot</strong><small>Build a ship</small></span>
                </div>
              ))}
              {Array.from({ length: Math.max(0, SHIP_DOCK_SLOTS - Math.max(shipSlotTotal, ships.length)) }, (_, index) => (
                <div key={`locked-${index}`} className="ship-card ship-card--locked" aria-label="Locked ship slot">
                  <span className="ship-card__icon">🔒</span><span><strong>Locked</strong><small>Research Shipyard Berths</small></span>
                </div>
              ))}
            </div>
          </div>
          <div className="galaxy-command-bar__actions" aria-label="Command hotkeys">
            {hotbarOrder.map((action) => {
              const item = HOTBAR_ITEMS.find(({ id }) => id === action);
              if (!item) return null;
              const isFleetWindow = action === "fleet" && fleetToolWindow === "fleet";
              const isScannerWindow = action === "scanner" && fleetToolWindow === "scanner";
              const isInventoryOpen = action === "inventory" && inventoryOpen;
              const isLaserActive = action === "laser" && Boolean(
                miningVisible && selectedShip?.miningTool === "laser_cutter" && miningLocation?.miningCycle,
              );
              return (
                <button
                  key={action}
                  type="button"
                  data-window-trigger={action === "fleet" || action === "scanner" ? "fleet-tools" : undefined}
                  className={isFleetWindow || isScannerWindow || isInventoryOpen || isLaserActive ? "galaxy-command-bar__button--active" : ""}
                  aria-expanded={action === "fleet" ? fleetToolWindow === "fleet"
                    : action === "scanner" ? fleetToolWindow === "scanner"
                      : action === "inventory" ? inventoryOpen : undefined}
                  aria-pressed={action === "laser" ? isLaserActive : undefined}
                  aria-controls={action === "inventory" ? "inventory-side-panel"
                    : action === "fleet" || action === "scanner" ? "fleet-tool-window" : undefined}
                  aria-keyshortcuts={hotkeys[item.shortcut]}
                  onClick={() => handleHotbarAction(action)}
                >
                  <kbd>{hotkeys[item.shortcut]}</kbd> {isLaserActive ? "Stop laser" : item.label}
                </button>
              );
            })}
          </div>
        </div>,
        commandDeckHost,
      )}
    </section>
  );
}
