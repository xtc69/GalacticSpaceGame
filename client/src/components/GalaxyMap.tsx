import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HomePlanet, NearbyPlayer, Player, Ship } from "../api/client";
import type { MapHotkeyAction, MapHotkeys } from "./mapHotkeys";
import { createGalaxies, GALAXY_COUNT, PLANET_TYPES, type Galaxy, type GalaxyType } from "./galaxyData";
import { PlanetCommandPanel } from "./PlanetCommandPanel";
import "./GalaxyMap.css";

export interface Planet {
  id: number;
  name: string;
  x: number;
  y: number;
  type: GalaxyType;
  resource: string;
  level: number;
  zoneLevel: number;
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
  player: Player | null;
  homePlanet: HomePlanet | null;
  token: string | null;
  onFleetUpdated: () => Promise<void>;
  controlsEnabled?: boolean;
  showControlsTips?: boolean;
}

const PLANETS_PER_GALAXY = 10;
const ZONE_LABELS = ["Safe", "Low Risk", "Risky", "Hostile", "Lose Everything"] as const;
const ENVIRONMENTS = ["Terra", "Ocean", "Volcanic", "Desert", "Ice", "Toxic"] as const;
const WEATHER_TYPES = [
  "Clear skies",
  "Electromagnetic storms",
  "Acid rain",
  "Ashfall",
  "Blizzards",
  "Cyclone bands",
] as const;

function getZoneLabel(level: number) {
  return ZONE_LABELS[level - 1] ?? "Unknown";
}
const RESOURCES = ["Titanium", "Helium-3", "Crystals", "Dark matter"];

function createPlanets(galaxyId: number, homePlanet: HomePlanet | null): Planet[] {
  return Array.from({ length: PLANETS_PER_GALAXY }, (_, index) => {
    const angle = index * 2.39996;
    const radius = 12 + ((index * 11) % 29);
    const seed = (galaxyId - 1) * 10 + index;
    const planetSeed = (Math.imul(galaxyId, 31) + index * 17) >>> 0;
    const controlled = galaxyId === homePlanet?.galaxyId
      && index + 1 === homePlanet.planetNumber;
    const hasOre = planetSeed % 4 !== 0;
    return {
      id: index + 1,
      name: `Planet ${String(index + 1).padStart(2, "0")}`,
      x: 50 + Math.cos(angle) * radius,
      y: 50 + Math.sin(angle) * radius * 0.72,
      type: PLANET_TYPES[seed % PLANET_TYPES.length],
      resource: RESOURCES[seed % RESOURCES.length],
      level: (seed % 5) + 1,
      zoneLevel: controlled ? 1 : (planetSeed % 5) + 1,
      environment: ENVIRONMENTS[planetSeed % ENVIRONMENTS.length],
      weather: WEATHER_TYPES[(planetSeed >>> 4) % WEATHER_TYPES.length],
      population: 12000 + (planetSeed % 988000),
      buildingSlots: 6 + (planetSeed % 7),
      usedSlots: planetSeed % 5,
      oreReserve: hasOre ? 25000 + ((planetSeed >>> 6) % 975000) : 0,
      controlled,
      activity: seed % 7 === 0 ? "PvP" : seed % 3 === 0 ? "PvE / PvP" : "PvE",
    };
  });
}

export function GalaxyMap({
  ships,
  selectedShipId,
  onSelectShip,
  onScanThreats,
  hotkeys,
  commandDeckHost,
  player,
  homePlanet,
  token,
  onFleetUpdated,
  controlsEnabled = true,
  showControlsTips = true,
}: GalaxyMapProps) {
  const homeGalaxyId = homePlanet?.galaxyId ?? null;
  const galaxies = useMemo(() => createGalaxies(homeGalaxyId), [homeGalaxyId]);
  const [selectedGalaxy, setSelectedGalaxy] = useState<Galaxy | null>(null);
  const selectedGalaxyDistrict = selectedGalaxy
    ? selectedGalaxy.zoneLevel
    : null;
  const planets = useMemo(
    () => selectedGalaxy ? createPlanets(selectedGalaxy.id, homePlanet) : [],
    [selectedGalaxy, homePlanet],
  );
  const [selectedPlanet, setSelectedPlanet] = useState<Planet | null>(null);
  const [selectedLaneId, setSelectedLaneId] = useState<string | null>(null);
  const [miningTrapLanes, setMiningTrapLanes] = useState<string[]>([]);
  const [flightControlsOpen, setFlightControlsOpen] = useState(true);
  const [shipTransit, setShipTransit] = useState<{
    shipId: string;
    routeIndices: number[];
    legIndex: number;
    distanceCentimeters: number;
    shipName: string;
  } | null>(null);
  const [shipTravelledCentimeters, setShipTravelledCentimeters] = useState(0);
  const travelledCentimetersRef = useRef(0);
  const [arrivalPlanetId, setArrivalPlanetId] = useState<number | null>(null);
  const [threatScanResults, setThreatScanResults] = useState<NearbyPlayer[] | null>(null);
  const [threatScanError, setThreatScanError] = useState<string | null>(null);
  const [scanningThreats, setScanningThreats] = useState(false);
  const [activeFlightSystem, setActiveFlightSystem] = useState<
    "flight" | "mining" | "cargo" | "inventory" | "design"
  >("flight");
  const [targetedMarkerId, setTargetedMarkerId] = useState<string | null>(null);
  const [shipPositions, setShipPositions] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState("Sector map synchronized");
  const [rotation, setRotation] = useState({ x: 14, y: -18 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState<{
    x: number;
    y: number;
    rotationX: number;
    rotationY: number;
    panX: number;
    panY: number;
    mode: "orbit" | "pan";
  } | null>(null);

  const selectedShip = ships.find((ship) => ship.id === selectedShipId) ?? ships[0];
  const travelLanes = selectedGalaxy
    ? planets.map((planet, index) => {
      const nextPlanet = planets[(index + 1) % planets.length];
      return { id: `${planet.id}-${nextPlanet.id}`, from: planet, to: nextPlanet };
    })
    : [];
  const selectedLane = travelLanes.find((lane) => lane.id === selectedLaneId) ?? null;
  const transitShip = ships.find((ship) => ship.id === shipTransit?.shipId) ?? null;
  const mapShip = shipTransit ? transitShip : selectedShip;
  const shipTransitActive = Boolean(shipTransit && transitShip);
  const shipTransitFrom = shipTransit
    ? planets[shipTransit.routeIndices[shipTransit.legIndex]]
    : null;
  const shipTransitTo = shipTransit
    ? planets[shipTransit.routeIndices[shipTransit.legIndex + 1]]
    : null;
  const travelProgress = shipTransitActive && shipTransit
    ? Math.min(1, shipTravelledCentimeters / shipTransit.distanceCentimeters)
    : 0;
  const shipPosition = selectedGalaxy && mapShip
    ? shipTransitActive && shipTransitFrom && shipTransitTo
      ? {
        ...shipTransitFrom,
        x: shipTransitFrom.x + (shipTransitTo.x - shipTransitFrom.x) * travelProgress,
        y: shipTransitFrom.y + (shipTransitTo.y - shipTransitFrom.y) * travelProgress,
      }
      : planets[shipPositions[mapShip.id] ?? planets.findIndex((planet) => planet.name === mapShip.location)] ?? planets[0]
    : null;

  useEffect(() => {
    if (!shipTransit || arrivalPlanetId !== null) return;
    const centimetersPerSecond = 1609.344 * 100 / 3600;
    const interval = window.setInterval(() => {
      const travelledCentimeters = Math.min(
        shipTransit.distanceCentimeters,
        travelledCentimetersRef.current + 1,
      );
      travelledCentimetersRef.current = travelledCentimeters;
      setShipTravelledCentimeters(travelledCentimeters);
      if (travelledCentimeters < shipTransit.distanceCentimeters) return;

      window.clearInterval(interval);
      const arrivedIndex = shipTransit.routeIndices[shipTransit.legIndex + 1];
      const arrivedPlanet = planets[arrivedIndex];
      if (!arrivedPlanet) return;
      setShipPositions((positions) => ({
        ...positions,
        [shipTransit.shipId]: arrivedIndex,
      }));
      setSelectedPlanet(arrivedPlanet);
      setArrivalPlanetId(arrivedPlanet.id);
      setThreatScanResults(null);
      setThreatScanError(null);
      setNotice(`${shipTransit.shipName} arrived at ${arrivedPlanet.name}.`);
    }, 1_000 / centimetersPerSecond);
    return () => window.clearInterval(interval);
  }, [arrivalPlanetId, planets, shipTransit]);

  function projectMarker(marker: Pick<Galaxy, "id" | "x" | "y">) {
    const radiansX = rotation.x * Math.PI / 180;
    const radiansY = rotation.y * Math.PI / 180;
    const baseX = marker.x - 50;
    const baseY = marker.y - 50;
    const depth = Math.sin(marker.id * 2.39996) * 24;
    const yawX = baseX * Math.cos(radiansY) + depth * Math.sin(radiansY);
    const yawDepth = depth * Math.cos(radiansY) - baseX * Math.sin(radiansY);
    const projectedY = baseY * Math.cos(radiansX) - yawDepth * Math.sin(radiansX);
    const projectedDepth = baseY * Math.sin(radiansX) + yawDepth * Math.cos(radiansX);
    return {
      left: 50 + yawX,
      top: 50 + projectedY,
      scale: 0.72 + (projectedDepth + 38) / 110,
      opacity: 0.55 + (projectedDepth + 38) / 140,
      depth: Math.round(projectedDepth),
    };
  }

  const shipMarkerProjection = shipPosition
    ? shipTransitActive && shipTransitFrom && shipTransitTo
      ? (() => {
        const from = projectMarker(shipTransitFrom);
        const to = projectMarker(shipTransitTo);
        return {
          left: from.left + (to.left - from.left) * travelProgress,
          top: from.top + (to.top - from.top) * travelProgress,
          depth: from.depth + (to.depth - from.depth) * travelProgress,
        };
      })()
      : projectMarker(shipPosition)
    : null;

  function rotateWithWheel(event: React.WheelEvent<HTMLElement>) {
    setZoom((current) => Math.max(0.7, Math.min(1.6, current - event.deltaY * 0.001)));
  }

  function startOrbit(event: React.PointerEvent<HTMLElement>) {
    if (
      event.target instanceof HTMLElement &&
      event.target.closest("button, aside, .command-deck, .ship-dock, .flight-control-toggle, .travel-lane, .arrival-briefing")
    ) {
      return;
    }
    const shouldPan = event.button === 1 && event.shiftKey;
    if (event.button !== 0 && !shouldPan) return;
    if (shouldPan) event.preventDefault();
    setDragStart({
      x: event.clientX,
      y: event.clientY,
      rotationX: rotation.x,
      rotationY: rotation.y,
      panX: pan.x,
      panY: pan.y,
      mode: shouldPan || event.pointerType === "touch" ? "pan" : "orbit",
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function orbit(event: React.PointerEvent<HTMLElement>) {
    if (!dragStart) return;
    if (dragStart.mode === "pan") {
      setPan({
        x: dragStart.panX + event.clientX - dragStart.x,
        y: dragStart.panY + event.clientY - dragStart.y,
      });
      return;
    }
    setRotation({ x: dragStart.rotationX - (event.clientY - dragStart.y) * 0.2, y: dragStart.rotationY + (event.clientX - dragStart.x) * 0.2 });
  }

  function runAction(action: string) {
    setNotice(`${action} queued for ${selectedPlanet?.name ?? "selected world"}`);
  }

  const moveSelectedShip = useCallback(() => {
    if (!selectedShip || !selectedPlanet) {
      setNotice("Select a ship and target a planet before warping.");
      return;
    }
    if (shipTransit) {
      setNotice("A ship is already in transit.");
      return;
    }
    const targetPlanetIndex = planets.findIndex((planet) => planet.id === selectedPlanet.id);
    const currentPlanetIndex = shipPositions[selectedShip.id]
      ?? planets.findIndex((planet) => planet.name === selectedShip.location);
    const sourcePlanet = planets[currentPlanetIndex];
    const targetPlanet = planets[targetPlanetIndex];
    if (!sourcePlanet || !targetPlanet) {
      setNotice("Ship and destination must be in the current system.");
      return;
    }
    if (currentPlanetIndex === targetPlanetIndex) {
      setNotice(`${selectedShip.name} is already at ${targetPlanet.name}.`);
      return;
    }
    const clockwisePath = [currentPlanetIndex];
    while (clockwisePath[clockwisePath.length - 1] !== targetPlanetIndex) {
      clockwisePath.push((clockwisePath[clockwisePath.length - 1] + 1) % planets.length);
    }
    const counterclockwisePath = [currentPlanetIndex];
    while (counterclockwisePath[counterclockwisePath.length - 1] !== targetPlanetIndex) {
      counterclockwisePath.push((counterclockwisePath[counterclockwisePath.length - 1] - 1 + planets.length) % planets.length);
    }
    const routeDistance = (route: number[]) => route.slice(1).reduce((distance, index, routeIndex) => {
      const from = planets[route[routeIndex]];
      const to = planets[index];
      return distance + (from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0);
    }, 0);
    const routeIndices = routeDistance(clockwisePath) <= routeDistance(counterclockwisePath)
      ? clockwisePath
      : counterclockwisePath;
    const nextPlanet = planets[routeIndices[1]];
    if (!nextPlanet) {
      setNotice("No travel lane is available to the selected planet.");
      return;
    }
    const distanceCentimeters = Math.max(1, Math.ceil(
      Math.hypot(nextPlanet.x - sourcePlanet.x, nextPlanet.y - sourcePlanet.y) * 100,
    ));
    travelledCentimetersRef.current = 0;
    setShipTravelledCentimeters(0);
    setArrivalPlanetId(null);
    setShipTransit({
      shipId: selectedShip.id,
      routeIndices,
      legIndex: 0,
      distanceCentimeters,
      shipName: selectedShip.name,
    });
    setNotice(`${selectedShip.name} following the lane to ${nextPlanet.name} at 1 mph.`);
  }, [planets, selectedPlanet, selectedShip, shipPositions, shipTransit]);

  function continueShipRoute() {
    if (!shipTransit) return;
    if (shipTransit.legIndex + 2 >= shipTransit.routeIndices.length) {
      setNotice(`${shipTransit.shipName} reached the destination.`);
      setShipTransit(null);
      setArrivalPlanetId(null);
      travelledCentimetersRef.current = 0;
      setShipTravelledCentimeters(0);
      return;
    }

    const fromPlanet = planets[shipTransit.routeIndices[shipTransit.legIndex + 1]];
    const toPlanet = planets[shipTransit.routeIndices[shipTransit.legIndex + 2]];
    if (!fromPlanet || !toPlanet) return;
    const distanceCentimeters = Math.max(1, Math.ceil(
      Math.hypot(toPlanet.x - fromPlanet.x, toPlanet.y - fromPlanet.y) * 100,
    ));
    travelledCentimetersRef.current = 0;
    setShipTravelledCentimeters(0);
    setArrivalPlanetId(null);
    setShipTransit((current) => current
      ? { ...current, legIndex: current.legIndex + 1, distanceCentimeters }
      : null);
    setNotice(`${shipTransit.shipName} following the lane to ${toPlanet.name} at 1 mph.`);
  }

  async function scanArrivalThreats() {
    setScanningThreats(true);
    setThreatScanResults(null);
    setThreatScanError(null);
    try {
      setThreatScanResults(await onScanThreats());
    } catch (error) {
      console.error("Failed to scan threats after arrival:", error);
      setThreatScanError(error instanceof Error ? error.message : "Threat scan failed.");
    } finally {
      setScanningThreats(false);
    }
  }

  function enterGalaxy(galaxy: Galaxy) {
    setShipTransit(null);
    travelledCentimetersRef.current = 0;
    setShipTravelledCentimeters(0);
    setArrivalPlanetId(null);
    setSelectedGalaxy(galaxy);
    setPan({ x: 0, y: 0 });
    setZoom(1);
    setRotation({ x: 14, y: -18 });
    setSelectedLaneId(null);
    const systemPlanets = createPlanets(galaxy.id, homePlanet);
    setSelectedPlanet(systemPlanets.find((planet) => planet.controlled) ?? null);
    setTargetedMarkerId(null);
    setNotice(
      galaxy.id === homePlanet?.galaxyId
        ? `Homeworld ${homePlanet.name} synchronized`
        : `${galaxy.name} navigation map opened`,
    );
  }

  const targetNextMarker = useCallback(() => {
    if (selectedGalaxy) {
      const currentIndex = planets.findIndex(
        (planet) => `planet:${planet.id}` === targetedMarkerId,
      );
      const planet = planets[(currentIndex + 1) % planets.length];
      if (!planet) return;
      setTargetedMarkerId(`planet:${planet.id}`);
      setSelectedPlanet(planet);
      setNotice(`Target locked: ${planet.name}.`);
    } else {
      const currentIndex = galaxies.findIndex(
        (galaxy) => `galaxy:${galaxy.id}` === targetedMarkerId,
      );
      const galaxy = galaxies[(currentIndex + 1) % galaxies.length];
      if (!galaxy) return;
      const systemPlanets = createPlanets(galaxy.id, homePlanet);
      const firstPlanet = systemPlanets.find((planet) => planet.controlled) ?? systemPlanets[0];
      setSelectedGalaxy(galaxy);
      setPan({ x: 0, y: 0 });
      setZoom(1);
      setRotation({ x: 14, y: -18 });
      setSelectedLaneId(null);
      setSelectedPlanet(firstPlanet);
      setTargetedMarkerId(`planet:${firstPlanet.id}`);
      setNotice(`Target locked: ${firstPlanet.name} in ${galaxy.name}.`);
    }
  }, [galaxies, homePlanet, planets, selectedGalaxy, targetedMarkerId]);

  const fireWeapons = useCallback(() => {
    if (!selectedShip || !selectedPlanet) {
      setNotice("Select a ship and target a planet before firing.");
      return;
    }
    setNotice(
      `Training salvo fired at ${selectedPlanet.name}; combat is preview-only.`,
    );
  }, [selectedShip, selectedPlanet]);

  function selectMarker(markerId: number) {
    if (selectedGalaxy) {
      const planet = planets.find((candidate) => candidate.id === markerId);
      if (planet) setSelectedPlanet(planet);
      return;
    }

    const galaxy = galaxies.find((candidate) => candidate.id === markerId);
    if (galaxy) enterGalaxy(galaxy);
  }

  function leaveGalaxy() {
    setShipTransit(null);
    travelledCentimetersRef.current = 0;
    setShipTravelledCentimeters(0);
    setArrivalPlanetId(null);
    setSelectedGalaxy(null);
    setSelectedPlanet(null);
    setTargetedMarkerId(null);
    setNotice("Galaxy index synchronized");
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest(".settings-panel")) return;
      if (event.key === "Escape") {
        if (
          target instanceof HTMLElement &&
          (target.isContentEditable || target.closest("input, textarea, select"))
        ) {
          return;
        }
        if (arrivalPlanetId !== null) {
          event.preventDefault();
          setShipTransit(null);
          travelledCentimetersRef.current = 0;
          setShipTravelledCentimeters(0);
          setArrivalPlanetId(null);
          setNotice("Route ended at the current planet.");
          return;
        }
        if (selectedGalaxy) {
          event.preventDefault();
          setSelectedGalaxy(null);
          setSelectedPlanet(null);
          setTargetedMarkerId(null);
          setNotice("Galaxy index synchronized");
        } else if (selectedPlanet) {
          event.preventDefault();
          setSelectedPlanet(null);
        }
        return;
      }
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("input, textarea, select, button, [role='button'], .settings-panel"))
      ) {
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const key = event.key === " " ? "space" : event.key.toLowerCase();
      const matches = (action: MapHotkeyAction) => hotkeys[action].toLowerCase() === key;
      if (matches("panUp")) {
        event.preventDefault();
        setPan((current) => ({ ...current, y: current.y + 48 }));
      } else if (matches("panDown")) {
        event.preventDefault();
        setPan((current) => ({ ...current, y: current.y - 48 }));
      } else if (matches("panLeft")) {
        event.preventDefault();
        setPan((current) => ({ ...current, x: current.x + 48 }));
      } else if (matches("panRight")) {
        event.preventDefault();
        setPan((current) => ({ ...current, x: current.x - 48 }));
      } else if (matches("rotateLeft")) {
        setRotation((current) => ({ ...current, y: current.y - 8 }));
      } else if (matches("rotateRight")) {
        setRotation((current) => ({ ...current, y: current.y + 8 }));
      } else if (matches("zoomIn")) {
        setZoom((current) => Math.min(1.6, current + 0.1));
      } else if (matches("zoomOut")) {
        setZoom((current) => Math.max(0.7, current - 0.1));
      } else {
        const shipIndex = (["selectShip1", "selectShip2", "selectShip3", "selectShip4"] as const)
          .findIndex((action) => matches(action));
        if (shipIndex !== -1) {
          const ship = ships[shipIndex];
          if (ship) onSelectShip(ship.id);
        } else if (matches("target")) {
          targetNextMarker();
        } else if (controlsEnabled && matches("warp")) {
          moveSelectedShip();
        } else if (controlsEnabled && matches("fire")) {
          event.preventDefault();
          fireWeapons();
        } else if (controlsEnabled) {
          const systems = [
            ["systemFlight", "flight"],
            ["systemMining", "mining"],
            ["systemCargo", "cargo"],
            ["systemInventory", "inventory"],
            ["systemDesign", "design"],
          ] as const;
          const system = systems.find(([action]) => matches(action));
          if (system) {
            setActiveFlightSystem(system[1]);
            setFlightControlsOpen(true);
          }
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    arrivalPlanetId,
    controlsEnabled,
    fireWeapons,
    hotkeys,
    moveSelectedShip,
    onSelectShip,
    selectedGalaxy,
    selectedPlanet,
    ships,
    targetNextMarker,
  ]);

  return (
    <section className={`galaxy-map ${selectedGalaxy ? "galaxy-map--system" : "galaxy-map--starfield"} ${controlsEnabled && !commandDeckHost ? "galaxy-map--mobile-command" : ""} ${zoom >= 1.2 ? "galaxy-map--zoomed" : ""}`} aria-label="Galaxy map" tabIndex={0} onWheel={rotateWithWheel} onPointerDown={startOrbit} onPointerMove={orbit} onPointerUp={() => setDragStart(null)} onPointerCancel={() => setDragStart(null)}>
      <div className="galaxy-map__grid" />
      <div className="galaxy-map__nebula galaxy-map__nebula--cyan" />
      <div className="galaxy-map__nebula galaxy-map__nebula--amber" />
      <div className="galaxy-map__header">
        <div>
          <div className="galaxy-map__eyebrow">Orion sector / live navigation{selectedGalaxyDistrict ? ` / ZONE ${selectedGalaxyDistrict} · ${getZoneLabel(selectedGalaxyDistrict)}` : ""}</div>
          <h1>{selectedGalaxy?.name ?? "Galactic frontier"}</h1>
          <p>{selectedGalaxy
            ? `Zone ${selectedGalaxy.zoneLevel} · ${getZoneLabel(selectedGalaxy.zoneLevel)} · 10 planets discovered`
            : `${galaxies.length} of ${GALAXY_COUNT.toLocaleString()} star systems · ${PLANETS_PER_GALAXY} planets each · select a star to explore`}</p>
        </div>
        <div className="galaxy-map__telemetry">
          <span><i className="telemetry-dot telemetry-dot--green" /> {selectedGalaxy ? planets.filter((planet) => planet.controlled).length : galaxies.filter((galaxy) => galaxy.controlled).length} controlled</span>
          {homePlanet && <span><i className="telemetry-dot telemetry-dot--amber" /> Homeworld {homePlanet.name} · {homePlanet.galaxyName}</span>}
          <span><i className="telemetry-dot telemetry-dot--cyan" /> {ships.length || 0} ships online</span>
          <span><i className="telemetry-dot telemetry-dot--amber" /> yaw {Math.round(rotation.y)}°</span>
        </div>
      </div>

      {selectedGalaxy && <button className="galaxy-map__back" onClick={leaveGalaxy}>Back to galaxies</button>}

      {showControlsTips && (
        <div className="galaxy-map__tips" aria-label="Galaxy map keyboard and mouse controls">
          <span><kbd>Shift + MMB drag</kbd> Pan</span>
          <span><kbd>{hotkeys.panUp} / {hotkeys.panDown} / {hotkeys.panLeft} / {hotkeys.panRight}</kbd> Pan</span>
          <span><kbd>Drag</kbd> Orbit</span>
          <span><kbd>{hotkeys.rotateLeft} / {hotkeys.rotateRight}</kbd> Rotate</span>
          <span><kbd>Wheel / {hotkeys.zoomIn} / {hotkeys.zoomOut}</kbd> Zoom</span>
          {selectedGalaxy && <span><kbd>Esc</kbd> Galaxy overview</span>}
          {controlsEnabled && (
            <>
              <span><kbd>{hotkeys.target}</kbd> Target</span>
              <span><kbd>{hotkeys.selectShip1}–{hotkeys.selectShip4}</kbd> Select ship</span>
              <span><kbd>{hotkeys.warp}</kbd> Warp</span>
              <span><kbd>{hotkeys.fire}</kbd> Fire</span>
            </>
          )}
        </div>
      )}

      <div className="galaxy-map__routes" aria-hidden="true">
        <span className="route route--one" />
        <span className="route route--two" />
        <span className="route route--three" />
      </div>

      <div
        className="galaxy-map__planets"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
      {selectedGalaxy && (
        <svg className="galaxy-map__travel-network" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Planet travel lanes">
          {travelLanes.map((lane) => {
            const from = projectMarker(lane.from);
            const to = projectMarker(lane.to);
            const laneSelected = selectedLaneId === lane.id;
            const hasTrap = miningTrapLanes.includes(`${selectedGalaxy.id}:${lane.id}`);
            return (
              <g key={lane.id}>
                <line
                  className={`travel-lane ${laneSelected ? "travel-lane--selected" : ""} ${hasTrap ? "travel-lane--trapped" : ""}`}
                  x1={from.left}
                  y1={from.top}
                  x2={to.left}
                  y2={to.top}
                  role="button"
                  tabIndex={0}
                  aria-label={`Select travel lane from ${lane.from.name} to ${lane.to.name}`}
                  onClick={() => setSelectedLaneId(lane.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setSelectedLaneId(lane.id);
                    }
                  }}
                />
                <line
                  className="travel-lane__flow"
                  x1={from.left}
                  y1={from.top}
                  x2={to.left}
                  y2={to.top}
                  aria-hidden="true"
                />
                {hasTrap && (
                  <circle
                    className="travel-lane__trap"
                    cx={(from.left + to.left) / 2}
                    cy={(from.top + to.top) / 2}
                    r="1.25"
                    aria-label="Mining protection trap"
                  />
                )}
              </g>
            );
          })}
        </svg>
      )}
      {(selectedGalaxy ? planets : galaxies).map((marker) => {
          const projected = projectMarker(marker);
          return (
            <button
              key={marker.id}
              className={`planet planet--${marker.type} planet--zone-${marker.zoneLevel} ${selectedGalaxy && selectedPlanet?.id === marker.id ? "planet--selected" : ""} ${targetedMarkerId === `${selectedGalaxy ? "planet" : "galaxy"}:${marker.id}` ? "planet--targeted" : ""} ${marker.controlled ? "planet--controlled" : ""}`}
              style={{
                left: `${projected.left}%`,
                top: `${projected.top}%`,
                zIndex: projected.depth + 50,
                opacity: projected.opacity,
                "--planet-scale": projected.scale,
              } as React.CSSProperties}
              onClick={() => selectMarker(marker.id)}
              title={`${marker.name} - Zone ${marker.zoneLevel}: ${getZoneLabel(marker.zoneLevel)}`}
            >
              <span className="planet__orb" />
              <span className="planet__zone-level" aria-hidden="true">{marker.zoneLevel}</span>
              <span className="planet__label">{marker.name}</span>
            </button>
          );
        })}
        {shipPosition && shipMarkerProjection && mapShip && (
          <div
            key={mapShip.id}
            className={`ship-marker ${shipTransitActive ? "ship-marker--moving" : ""}`}
            style={{ left: `${shipMarkerProjection.left}%`, top: `${shipMarkerProjection.top - 5}%`, zIndex: shipMarkerProjection.depth + 51 }}
            aria-label={shipTransitActive ? `${mapShip.name} moving at 1 mile per hour` : `${mapShip.name} at ${mapShip.location}`}
          >
            <span className="ship-marker__icon">▲</span>
            <span>{mapShip.name}</span>
            {shipTransitActive && <small className="ship-marker__transit">IN TRANSIT · 1 MPH · 1 CM/STEP</small>}
          </div>
        )}
      </div>

      <div className="galaxy-map__legend">
        {PLANET_TYPES.map((type) => <span key={type}><i className={`legend-dot legend-dot--${type}`} /> {type}</span>)}
      </div>
      {!selectedGalaxy && (
        <div className="galaxy-map__zone-legend" aria-label="Zone level legend">
          {ZONE_LABELS.map((label, index) => (
            <span key={label} className={`galaxy-map__zone-key galaxy-map__zone-key--${index + 1}`}>
              <i>{index + 1}</i>{label}
            </span>
          ))}
        </div>
      )}

      {selectedPlanet && (
        selectedGalaxy && (
          <PlanetCommandPanel
            planet={selectedPlanet}
            galaxyId={selectedGalaxy.id}
            token={token}
            ships={ships}
            onClose={() => setSelectedPlanet(null)}
            onScanThreats={onScanThreats}
            onSelectShip={onSelectShip}
            onFleetUpdated={onFleetUpdated}
          />
        )
      )}

      {arrivalPlanetId !== null && shipTransit && (() => {
        const arrivalPlanet = planets.find((planet) => planet.id === arrivalPlanetId);
        if (!arrivalPlanet) return null;
        const hasNextLeg = shipTransit.legIndex + 2 < shipTransit.routeIndices.length;
        return (
          <section className="arrival-briefing" role="dialog" aria-modal="true" aria-labelledby="arrival-briefing-title">
            <div className="arrival-briefing__eyebrow">Navigation / arrival confirmed</div>
            <h2 id="arrival-briefing-title">{arrivalPlanet.name}</h2>
            <p className="arrival-briefing__summary">
              Zone {arrivalPlanet.zoneLevel} · {getZoneLabel(arrivalPlanet.zoneLevel)} · {arrivalPlanet.environment} · {arrivalPlanet.weather}
            </p>
            <div className="arrival-briefing__stats">
              <span><strong>{arrivalPlanet.population.toLocaleString()}</strong> population</span>
              <span><strong>{arrivalPlanet.usedSlots}/{arrivalPlanet.buildingSlots}</strong> build slots used</span>
              <span><strong>{arrivalPlanet.oreReserve > 0 ? arrivalPlanet.resource : "None"}</strong> mineable ore</span>
            </div>
            <div className="arrival-briefing__scan">
              <p>Scan nearby active ship contacts based on server fleet positions. Results are not localized to this planet or the visual map position.</p>
              <button type="button" onClick={scanArrivalThreats} disabled={scanningThreats}>
                {scanningThreats ? "Scanning…" : "Scan for threats"}
              </button>
              {threatScanError && <p className="arrival-briefing__error" role="alert">{threatScanError}</p>}
              {threatScanResults && (
                <div className="arrival-briefing__results" aria-live="polite">
                  {threatScanResults.length === 0
                    ? <p>No nearby active ship contacts reported.</p>
                    : threatScanResults.map((contact) => (
                      <div key={contact.id}>
                        <strong>{contact.username}</strong>
                        <span>{contact.ship_count} ships · distance {contact.distance}</span>
                      </div>
                    ))}
                </div>
              )}
            </div>
            <div className="arrival-briefing__actions">
              <button type="button" className="arrival-briefing__end" onClick={() => {
                setShipTransit(null);
                travelledCentimetersRef.current = 0;
                setShipTravelledCentimeters(0);
                setArrivalPlanetId(null);
                setNotice("Route ended at the current planet.");
              }}>End route</button>
              <button type="button" onClick={continueShipRoute}>
                {hasNextLeg ? `Continue to ${planets[shipTransit.routeIndices[shipTransit.legIndex + 2]]?.name ?? "next planet"}` : "Finish trip"}
              </button>
            </div>
            <small className="arrival-briefing__route">{hasNextLeg ? "Ship is paused at this planet; continue to follow the selected lane route." : "Destination reached. Finish to close the route."}</small>
          </section>
        );
      })()}

      <div className="galaxy-map__controls">
        <span className="galaxy-map__controls-desktop">Drag to orbit · {Math.round(zoom * 100)}%</span>
        <span className="galaxy-map__controls-mobile">Drag to pan · {Math.round(zoom * 100)}%</span>
        <button
          aria-label="Zoom out"
          onClick={() => setZoom((current) => Math.max(0.7, current - 0.1))}
        >
          -
        </button>
        <button
          aria-label="Zoom in"
          onClick={() => setZoom((current) => Math.min(1.6, current + 0.1))}
        >
          +
        </button>
      </div>

      {controlsEnabled && !commandDeckHost && (
        <section className="mobile-command-deck" aria-label="Mobile fleet controls">
          <nav className="mobile-command-deck__systems" aria-label="Ship systems">
            {([
              ["flight", "Flight"],
              ["mining", "Mining"],
              ["cargo", "Cargo"],
              ["inventory", "Ship"],
              ["design", "Design"],
            ] as const).map(([system, label]) => (
              <button
                key={system}
                type="button"
                className={activeFlightSystem === system ? "mobile-command-deck__system mobile-command-deck__system--active" : "mobile-command-deck__system"}
                aria-pressed={activeFlightSystem === system}
                onClick={() => setActiveFlightSystem(system)}
              >
                {label}
              </button>
            ))}
          </nav>
          {activeFlightSystem === "flight" && (
            <div className="mobile-command-deck__actions">
              <button type="button" onClick={targetNextMarker}>Target</button>
              <button type="button" onClick={moveSelectedShip} disabled={!selectedShip || !selectedPlanet || Boolean(shipTransit)}>Move here</button>
              <button type="button" onClick={fireWeapons} disabled={!selectedShip || !selectedPlanet}>Fire</button>
              <button type="button" onClick={() => setRotation((current) => ({ ...current, y: current.y - 8 }))} aria-label="Rotate map left">↶</button>
              <button type="button" onClick={() => setRotation((current) => ({ ...current, y: current.y + 8 }))} aria-label="Rotate map right">↷</button>
            </div>
          )}
          {activeFlightSystem === "mining" && (
            <div className="mobile-command-deck__info">
              <span>{selectedPlanet
                ? `${selectedPlanet.name} · ${selectedPlanet.oreReserve > 0 ? `${selectedPlanet.resource} deposit` : "No ore detected"}`
                : selectedLane
                  ? `Lane ${selectedLane.from.name} ↔ ${selectedLane.to.name}`
                  : "Select a planet or travel lane to inspect resources."}</span>
              <button type="button" onClick={() => runAction("Mining operation")} disabled={!selectedPlanet || selectedPlanet.oreReserve === 0}>Mine</button>
              {selectedGalaxy && selectedLane && (
                <button
                  type="button"
                  onClick={() => {
                    const trapId = `${selectedGalaxy.id}:${selectedLane.id}`;
                    setMiningTrapLanes((current) => current.includes(trapId)
                      ? current.filter((id) => id !== trapId)
                      : [...current, trapId]);
                  }}
                >
                  {miningTrapLanes.includes(`${selectedGalaxy.id}:${selectedLane.id}`) ? "Remove trap" : "Set lane trap"}
                </button>
              )}
            </div>
          )}
          {activeFlightSystem === "cargo" && (
            <div className="mobile-command-deck__info">
              <span>Cargo rating · {player?.stats.cargo.toLocaleString() ?? "Unavailable"}</span>
              <small>Live cargo contents are not included in current ship data.</small>
            </div>
          )}
          {activeFlightSystem === "inventory" && (
            <div className="mobile-command-deck__info">
              <span>{selectedShip ? `${selectedShip.name} · Hull ${selectedShip.hp.toLocaleString()}/${selectedShip.hpMax.toLocaleString()} · Shield ${selectedShip.shield.toLocaleString()}` : "Select a ship to inspect its hull and shields."}</span>
              <small>Item manifest is not available in current ship data.</small>
            </div>
          )}
          {activeFlightSystem === "design" && (
            <div className="mobile-command-deck__info">
              <span>{selectedShip ? `${selectedShip.name} · Hull ${selectedShip.hpMax.toLocaleString()} · Shield ${selectedShip.shield.toLocaleString()}` : "Select a ship to inspect its design."}</span>
              <small>Open Ship Designer from Command System to create or edit blueprints.</small>
            </div>
          )}
          <div className="mobile-command-deck__status" aria-live="polite">
            <span>{selectedShip?.name ?? "No ship selected"}</span>
            <span>{notice}</span>
          </div>
        </section>
      )}

      {controlsEnabled && commandDeckHost && createPortal((
        <section className="command-deck" aria-label="Flight control hotkeys">
          <div className="command-deck__header">
            <div>
              <span className="command-deck__eyebrow">Flight control</span>
              <strong>{selectedShip?.name ?? "No ship selected"}</strong>
            </div>
            <span className="command-deck__mode">{selectedShip?.status ?? "OFFLINE"}</span>
            <button
              type="button"
              className="command-deck__collapse"
              aria-label={flightControlsOpen ? "Collapse system commands" : "Expand system commands"}
              aria-expanded={flightControlsOpen}
              onClick={() => setFlightControlsOpen((open) => !open)}
            >
              {flightControlsOpen ? "−" : "+"}
            </button>
          </div>
          <nav className="command-deck__systems" aria-label="Ship systems">
            {([
              ["flight", "Flight", hotkeys.systemFlight],
              ["mining", "Mining", hotkeys.systemMining],
              ["cargo", "Cargo", hotkeys.systemCargo],
              ["inventory", "Inventory", hotkeys.systemInventory],
              ["design", "Design", hotkeys.systemDesign],
            ] as const).map(([system, label, hotkey]) => (
              <button
                key={system}
                type="button"
                className={activeFlightSystem === system ? "command-deck__system command-deck__system--active" : "command-deck__system"}
                aria-pressed={activeFlightSystem === system}
                onClick={() => {
                  setActiveFlightSystem(system);
                  setFlightControlsOpen(true);
                }}
              >
                <kbd>{hotkey}</kbd>
                <span>{label}</span>
              </button>
            ))}
          </nav>
          {flightControlsOpen && activeFlightSystem === "flight" && <>
          <div className="command-deck__actions">
            <button onClick={targetNextMarker} title={`Target next world (${hotkeys.target})`}>
              <kbd>{hotkeys.target}</kbd> Target
            </button>
            <button
              onClick={moveSelectedShip}
              disabled={!selectedShip || !selectedPlanet}
              title={`Warp to selected world (${hotkeys.warp})`}
            >
              <kbd>{hotkeys.warp}</kbd> Warp
            </button>
            <button
              className="command-deck__fire"
              onClick={fireWeapons}
              disabled={!selectedShip || !selectedPlanet}
              title={`Fire training salvo (${hotkeys.fire})`}
            >
              <kbd>{hotkeys.fire}</kbd> Fire
            </button>
          </div>
          <div className="command-deck__notice" aria-live="polite">
            {notice}
          </div>
          <div className="command-deck__rotation">
            <button
              aria-label="Rotate left"
              onClick={() =>
                setRotation((current) => ({ ...current, y: current.y - 8 }))
              }
            >
              ◀
            </button>
            <span>Rotate</span>
            <button
              aria-label="Rotate right"
              onClick={() =>
                setRotation((current) => ({ ...current, y: current.y + 8 }))
              }
            >
              ▶
            </button>
          </div>
          </>}
          {flightControlsOpen && activeFlightSystem === "mining" && (
            <div className="command-deck__system-content">
              <strong>Mining &amp; route protection</strong>
              {selectedPlanet
                ? <p>{selectedPlanet.name}: {selectedPlanet.oreReserve > 0 ? `${selectedPlanet.resource} · ${selectedPlanet.oreReserve.toLocaleString()} units estimated` : "No ore detected."}</p>
                : <p>Select a planet to inspect its mining deposits.</p>}
              {selectedGalaxy && selectedLane ? (
                <>
                  <p>Lane: {selectedLane.from.name} ↔ {selectedLane.to.name}</p>
                  <button
                    type="button"
                    className="command-deck__system-action"
                    disabled={selectedLane.from.oreReserve === 0 && selectedLane.to.oreReserve === 0}
                    onClick={() => {
                      const trapId = `${selectedGalaxy.id}:${selectedLane.id}`;
                      setMiningTrapLanes((current) => current.includes(trapId)
                        ? current.filter((id) => id !== trapId)
                        : [...current, trapId]);
                    }}
                  >
                    {miningTrapLanes.includes(`${selectedGalaxy.id}:${selectedLane.id}`)
                      ? "Remove lane trap"
                      : "Set mining route trap"}
                  </button>
                  <small>Route traps are a local setup preview and are not saved to the game server.</small>
                </>
              ) : (
                <p>Select a travel lane between planets to configure a mining trap.</p>
              )}
            </div>
          )}
          {flightControlsOpen && activeFlightSystem === "cargo" && (
            <div className="command-deck__system-content">
              <strong>Cargo hold</strong>
              <p>Cargo rating: {player?.stats.cargo.toLocaleString() ?? "Unavailable"}</p>
              <small>Live cargo contents and capacity are not included in current ship data.</small>
            </div>
          )}
          {flightControlsOpen && activeFlightSystem === "inventory" && (
            <div className="command-deck__system-content">
              <strong>{selectedShip ? `${selectedShip.name} inventory` : "Ship inventory"}</strong>
              {selectedShip
                ? <p>Hull {selectedShip.hp.toLocaleString()} / {selectedShip.hpMax.toLocaleString()} · Shield {selectedShip.shield.toLocaleString()}</p>
                : <p>Select a ship to inspect it.</p>}
              <small>Item manifest is not available in current ship data.</small>
            </div>
          )}
          {flightControlsOpen && activeFlightSystem === "design" && (
            <div className="command-deck__system-content">
              <strong>{selectedShip ? `${selectedShip.name} design` : "Ship design"}</strong>
              {selectedShip
                ? <p>Current hull {selectedShip.hpMax.toLocaleString()} · Shield {selectedShip.shield.toLocaleString()}</p>
                : <p>Select a ship to inspect its design.</p>}
              <small>Design editing and module data are not available yet.</small>
            </div>
          )}
        </section>
      ), commandDeckHost)}

      <div className="ship-dock">
        <div className="ship-dock__heading"><span>Your fleet</span><span>{ships.length} vessels</span></div>
        <div className="ship-dock__ships">
          {ships.slice(0, 4).map((ship) => (
            <button key={ship.id} className={selectedShipId === ship.id ? "ship-card ship-card--selected" : "ship-card"} onClick={() => onSelectShip(ship.id)}>
              <span className="ship-card__icon">{ship.status === "combat" ? "!" : "+"}</span>
              <span><strong>{ship.name}</strong><small>{ship.status} / {ship.location}</small></span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
