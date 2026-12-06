import { useEffect, useRef, useState } from "react";
import {
  api,
  fleetApi,
  type NearbyPlayer,
  type HomeworldMiningStatus,
  type PlanetBuilding,
  type PlanetBuildingType,
  type PlanetConstructionStatus,
  type PlanetMiningStatus,
  type Ship,
} from "../api/client";
import type { Planet } from "./GalaxyMap";
import { MiningCycleDisplay } from "./MiningCycleDisplay";
import { useWindowFrame, type WindowLayout } from "./windowLayout";
import { useOutsidePointerDown } from "./useOutsidePointerDown";
import { PinButton } from "./PinButton";
import { WindowBarControls } from "./WindowBarControls";

interface PlanetCommandPanelProps {
  planet: Planet;
  miningStatus: HomeworldMiningStatus | null;
  miningStatusError: string | null;
  galaxyId: number;
  token: string | null;
  ships: Ship[];
  selectedShipId: string | null;
  onClose: () => void;
  onOpenMiningView: () => void;
  onScanThreats: () => Promise<NearbyPlayer[]>;
  onFleetUpdated: () => Promise<void>;
  onBuildingsUpdated: (galaxyId: number, planetId: number, count: number) => void;
  windowLayout: WindowLayout;
  onWindowLayoutChange: (layout: WindowLayout) => void;
  isAdmin: boolean;
  adminMode: boolean;
  pinned: boolean;
  onTogglePin: () => void;
}

const BUILDING_OPTIONS: Array<{ type: PlanetBuildingType; name: string }> = [
  { type: "dark_matter_mine", name: "Dark Matter Ore Mine" },
  { type: "sand_mine", name: "Sand Mine" },
  { type: "research_lab", name: "Research Lab" },
  { type: "fuel_factory", name: "Fuel Factory" },
  { type: "ship_parts", name: "Ship Parts Assembly" },
  { type: "liquid_extractor", name: "Liquid Extractor" },
  { type: "colony_center", name: "Colony Center" },
];

const OPERATION_SECTIONS = ["Overview", "Construction", "Mining", "Threats"] as const;
type OperationSection = typeof OPERATION_SECTIONS[number];

function getBuildingName(building: PlanetBuilding) {
  return BUILDING_OPTIONS.find((option) => option.type === building.buildingType)?.name
    ?? "Unknown structure";
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The planet operation failed.";
}

export function PlanetCommandPanel({
  planet,
  miningStatus,
  miningStatusError,
  galaxyId,
  token,
  ships,
  selectedShipId,
  onClose,
  onOpenMiningView,
  onScanThreats,
  onFleetUpdated,
  onBuildingsUpdated,
  windowLayout,
  onWindowLayoutChange,
  isAdmin,
  adminMode,
  pinned,
  onTogglePin,
}: PlanetCommandPanelProps) {
  const windowFrame = useWindowFrame(windowLayout, onWindowLayoutChange, { width: 900, height: 680 });
  const [mining, setMining] = useState<PlanetMiningStatus | null>(null);
  const [construction, setConstruction] = useState<PlanetConstructionStatus | null>(null);
  const [adminOreReserve, setAdminOreReserve] = useState(String(planet.oreReserve));
  const [adminBuildingSlot, setAdminBuildingSlot] = useState(0);
  const [adminBuildingType, setAdminBuildingType] = useState<PlanetBuildingType>("dark_matter_mine");
  const [adminBuildingLevel, setAdminBuildingLevel] = useState(1);
  const [selectedBuildingType, setSelectedBuildingType] = useState<PlanetBuildingType>("dark_matter_mine");
  const [selectedBuildSlot, setSelectedBuildSlot] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [constructionLoading, setConstructionLoading] = useState(false);
  const [constructionWorking, setConstructionWorking] = useState(false);
  const [adminWorking, setAdminWorking] = useState(false);
  const [contacts, setContacts] = useState<NearbyPlayer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [constructionError, setConstructionError] = useState<string | null>(null);
  const [constructionNotice, setConstructionNotice] = useState("");
  const [notice, setNotice] = useState("");
  const [section, setSection] = useState<OperationSection>("Overview");
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const selectedShip = ships.find((ship) => ship.id === selectedShipId);

  useEffect(() => {
    setMining(null);
    setConstruction(null);
    setAdminOreReserve(String(planet.oreReserve));
    setAdminBuildingSlot(0);
    setAdminBuildingType("dark_matter_mine");
    setAdminBuildingLevel(1);
    setSelectedBuildSlot(null);
    setContacts(null);
    setError(null);
    setConstructionError(null);
    setConstructionNotice("");
    setNotice("");
  }, [galaxyId, planet.id, planet.oreReserve]);

  useOutsidePointerDown(windowFrame.ref, !pinned, onClose, ".galaxy-map__navigation");

  useEffect(() => {
    if (!token) {
      setError("Sign in to load planet operations.");
      return;
    }
    let cancelled = false;
    setLoading(true);
    api.planetMining(token, galaxyId, planet.id)
      .then((status) => {
        if (cancelled) return;
        setMining(status);
        setAdminOreReserve(String(status.oreReserve));
        setError(null);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(getErrorMessage(loadError));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [galaxyId, planet.id, token]);

  useEffect(() => {
    if (!token) {
      setConstructionError("Sign in to load planet construction.");
      return;
    }
    let cancelled = false;
    setConstructionLoading(true);
    api.planetConstruction(token, galaxyId, planet.id)
      .then((status) => {
        if (cancelled) return;
        setConstruction(status);
        onBuildingsUpdated(galaxyId, planet.id, status.buildings.length);
        setConstructionError(null);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setConstructionError(getErrorMessage(loadError));
      })
      .finally(() => {
        if (!cancelled) setConstructionLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [galaxyId, onBuildingsUpdated, planet.id, token]);

  async function placeBuilding(slotIndex: number, buildingType: PlanetBuildingType) {
    if (!token || !construction?.owned) return;
    setConstructionWorking(true);
    setConstructionError(null);
    setConstructionNotice("");
    try {
      const updated = await api.placePlanetBuilding(
        token,
        galaxyId,
        planet.id,
        slotIndex,
        buildingType,
      );
      setConstruction(updated);
      setSelectedBuildSlot(null);
      onBuildingsUpdated(galaxyId, planet.id, updated.buildings.length);
      const placed = updated.buildings.find((building) => building.slotIndex === slotIndex);
      setConstructionNotice(placed
        ? `${getBuildingName(placed)} is now level ${placed.level}.`
        : "Construction saved.");
    } catch (buildError) {
      setConstructionError(getErrorMessage(buildError));
    } finally {
      setConstructionWorking(false);
    }
  }

  async function setAdminOre() {
    if (!token || !isAdmin || !adminMode) return;
    const oreReserve = Number(adminOreReserve);
    if (!Number.isSafeInteger(oreReserve) || oreReserve < 0 || oreReserve > 1_000_000_000) {
      setError("Ore reserve must be a whole number from 0 to 1,000,000,000.");
      return;
    }
    setAdminWorking(true);
    setError(null);
    try {
      const result = await api.adminSetPlanetOre(token, galaxyId, planet.id, oreReserve);
      setMining((current) => current ? {
        ...current,
        oreReserve: result.oreReserve,
        mineable: result.oreReserve > 0,
      } : current);
      setAdminOreReserve(String(result.oreReserve));
      setNotice(`Admin set ${planet.name} reserve to ${result.oreReserve.toLocaleString()}.`);
    } catch (adminError) {
      setError(getErrorMessage(adminError));
    } finally {
      setAdminWorking(false);
    }
  }

  async function setAdminBuilding() {
    if (!token || !isAdmin || !adminMode || !construction) return;
    setAdminWorking(true);
    setConstructionError(null);
    setConstructionNotice("");
    try {
      const updated = await api.adminSetPlanetBuilding(
        token,
        galaxyId,
        planet.id,
        adminBuildingSlot,
        adminBuildingType,
        adminBuildingLevel,
      );
      setConstruction(updated);
      onBuildingsUpdated(galaxyId, planet.id, updated.buildings.length);
      setConstructionNotice(`Test structure set in slot ${adminBuildingSlot + 1} at level ${adminBuildingLevel}.`);
    } catch (adminError) {
      setConstructionError(getErrorMessage(adminError));
    } finally {
      setAdminWorking(false);
    }
  }

  async function removeAdminBuilding() {
    if (!token || !isAdmin || !adminMode || !construction) return;
    setAdminWorking(true);
    setConstructionError(null);
    setConstructionNotice("");
    try {
      const updated = await api.adminRemovePlanetBuilding(
        token,
        galaxyId,
        planet.id,
        adminBuildingSlot,
      );
      setConstruction(updated);
      onBuildingsUpdated(galaxyId, planet.id, updated.buildings.length);
      setConstructionNotice(`Test structure removed from slot ${adminBuildingSlot + 1}.`);
    } catch (adminError) {
      setConstructionError(getErrorMessage(adminError));
    } finally {
      setAdminWorking(false);
    }
  }

  async function refreshMiningStatus() {
    if (!token) {
      setError("Sign in to load planet operations.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const status = await api.planetMining(token, galaxyId, planet.id);
      setMining(status);
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  async function dispatchShip() {
    if (!token) {
      setError("Sign in to dispatch a ship.");
      return;
    }
    if (!selectedShip || !["docked", "idle"].includes(selectedShip.status)) {
      setError("Select a docked or idle ship to dispatch.");
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const result = await fleetApi.moveToPlanet(token, selectedShip.id, galaxyId, planet.id);
      await onFleetUpdated();
      setNotice(result.message);
    } catch (moveError) {
      setError(getErrorMessage(moveError));
    } finally {
      setWorking(false);
    }
  }

  async function scanForThreats() {
    setScanning(true);
    setError(null);
    try {
      setContacts(await onScanThreats());
    } catch (scanError) {
      setContacts(null);
      setError(getErrorMessage(scanError));
    } finally {
      setScanning(false);
    }
  }

  return (
    <aside
      className="planet-panel planet-panel--command planet-panel--workspace"
      role="dialog"
      aria-labelledby="planet-workspace-title"
      ref={windowFrame.ref}
      style={windowFrame.style}
      onWheel={(event) => event.stopPropagation()}
    >
      <header
        className="planet-panel__workspace-header"
        onPointerDown={windowFrame.onMoveStart}
      >
        <div className="planet-panel__workspace-identity">
          <div className={`planet-panel__sigil planet-panel__sigil--${planet.type}`} aria-hidden="true">
            {String(planet.id).padStart(2, "0")}
          </div>
          <div>
            <div className="planet-panel__eyebrow">Planet operations / {planet.type}</div>
            <h2 id="planet-workspace-title">{planet.name}</h2>
            <p className="planet-panel__type">{planet.resource} · {planet.resourceRarity} · Planet Level {planet.level}</p>
          </div>
        </div>
        <div className="planet-panel__workspace-tier">
          <span>LOCATION TIER</span>
          <strong className={`planet-panel__zone planet-panel__zone--${planet.zoneLevel}`}>
            {["Low", "Guarded", "Danger", "Extreme", "Black Hole"][planet.zoneLevel - 1] ?? "Unknown"}
          </strong>
          <small>Zone Level {planet.zoneLevel} · {planet.activity}</small>
        </div>
        <WindowBarControls frame={windowFrame} label="planet operations window" />
        <PinButton label="planet operations window" pinned={pinned} onToggle={onTogglePin} />
        <button className="planet-panel__close" onClick={onClose} aria-label="Close planet operations">×</button>
      </header>
      {error && <p className="planet-panel__error planet-panel__operation-error" role="alert">{error}</p>}
      <nav className="planet-panel__sections" aria-label="Planet operation sections">
        {OPERATION_SECTIONS.map((item) => (
          <button key={item} type="button" aria-pressed={section === item} onClick={() => {
            setSection(item);
            if (bodyRef.current) bodyRef.current.scrollTop = 0;
          }}>{item}</button>
        ))}
      </nav>
      <p className="planet-panel__scroll-hint">Scroll or use arrow keys to see more when needed.</p>
      <div ref={bodyRef} className="planet-panel__workspace-body" tabIndex={0} aria-label={`${section} content`}>
        <section className="planet-panel__operation planet-panel__overview" aria-label="Planet overview" hidden={section !== "Overview"}>
          <div className="planet-panel__operation-head"><strong>Planet overview</strong></div>
          <div className={`planet-panel__zone planet-panel__zone--${planet.zoneLevel}`}>
            <span>Zone Level {planet.zoneLevel}</span>
            <strong>{["Low", "Guarded", "Danger", "Extreme", "Black Hole"][planet.zoneLevel - 1]}</strong>
            <small>{planet.activity}</small>
          </div>
          <div className="planet-panel__stats">
            <div><span>Environment</span><strong>{planet.environment}</strong></div>
            <div><span>Weather</span><strong>{planet.weather}</strong></div>
            <div><span>System level</span><strong>Level {planet.systemLevel}</strong></div>
            <div><span>Security tier</span><strong>{planet.securityTier}</strong></div>
            <div><span>Population</span><strong>{planet.population.toLocaleString()}</strong></div>
            <div><span>Mining ship</span><strong>{mining ? mining.cutterAvailable ? "At site" : "Not present" : loading ? "Loading…" : "Unavailable"}</strong></div>
            <div><span>Build slots</span><strong>{construction ? `${construction.buildings.length} / ${construction.capacity}` : constructionLoading ? "Loading…" : `${planet.buildingSlots} total`}</strong></div>
            <div><span>Mineral</span><strong>{planet.resource} · {planet.resourceRarity}</strong></div>
            <div><span>Reserve</span><strong>{(mining?.oreReserve ?? planet.oreReserve).toLocaleString()}</strong></div>
          </div>
          <p className="planet-panel__status"><i className="status-pulse" />{planet.controlled ? "Under your control" : "Unclaimed territory"}</p>
          <button className="planet-panel__operation-button" type="button" onClick={dispatchShip}
            disabled={working || !selectedShip || !["docked", "idle"].includes(selectedShip.status)}>
            {working ? "Dispatching…" : "Fly selected ship to planet"}
          </button>
          <button className="planet-panel__operation-button" type="button" onClick={onOpenMiningView}>
            Open planet mining view
          </button>
          {isAdmin && adminMode && (
            <section className="planet-panel__admin-lab" aria-label="Admin balance testing tools">
              <div className="planet-panel__operation-head">
                <strong>Admin balance lab</strong>
                <span>TEST MODE</span>
              </div>
              <p>Changes affect this planet’s live reserve. Building tests on unclaimed worlds are cleared when a player claims them.</p>
              <label>
                Ore reserve
                <input
                  type="number"
                  min={0}
                  max={1_000_000_000}
                  step={1}
                  value={adminOreReserve}
                  onChange={(event) => setAdminOreReserve(event.target.value)}
                />
              </label>
              <button
                className="planet-panel__operation-button"
                type="button"
                onClick={setAdminOre}
                disabled={adminWorking || loading}
              >
                {adminWorking ? "Applying…" : "Set ore reserve"}
              </button>
              <div className="planet-panel__admin-building">
                <label>
                  Test structure
                  <select
                    value={adminBuildingType}
                    onChange={(event) => {
                      const option = BUILDING_OPTIONS.find((candidate) => candidate.type === event.target.value);
                      if (option) setAdminBuildingType(option.type);
                    }}
                  >
                    {BUILDING_OPTIONS.map((option) => (
                      <option key={option.type} value={option.type}>{option.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Slot
                  <select
                    value={adminBuildingSlot}
                    onChange={(event) => {
                      const slotIndex = Number(event.target.value);
                      setAdminBuildingSlot(slotIndex);
                      const building = construction?.buildings.find((item) => item.slotIndex === slotIndex);
                      if (building) {
                        setAdminBuildingType(building.buildingType);
                        setAdminBuildingLevel(building.level);
                      } else {
                        setAdminBuildingLevel(1);
                      }
                    }}
                  >
                    {Array.from({ length: construction?.capacity ?? planet.buildingSlots }, (_, index) => (
                      <option key={index} value={index}>Slot {index + 1}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Level
                  <input
                    type="number"
                    min={1}
                    max={255}
                    step={1}
                    value={adminBuildingLevel}
                    onChange={(event) => setAdminBuildingLevel(Number(event.target.value))}
                  />
                </label>
              </div>
              <div className="planet-panel__admin-actions">
                <button className="planet-panel__operation-button" type="button" onClick={setAdminBuilding} disabled={adminWorking || constructionLoading || !construction}>
                  Apply test structure
                </button>
                <button
                  className="planet-panel__operation-button planet-panel__operation-button--muted"
                  type="button"
                  onClick={removeAdminBuilding}
                  disabled={adminWorking || constructionLoading || !construction?.buildings.some((building) => building.slotIndex === adminBuildingSlot)}
                >
                  Clear slot
                </button>
              </div>
            </section>
          )}
        </section>

        <section className="planet-panel__operation planet-panel__construction" aria-label="Planet building slots" hidden={section !== "Construction"}>
          <div className="planet-panel__operation-head">
            <strong>Colony construction</strong>
            <span>{construction ? `${construction.buildings.length} / ${construction.capacity} slots used` : `${planet.buildingSlots} slots`}</span>
          </div>
          {constructionLoading && <p>Loading saved colony layout…</p>}
          {constructionError && <p className="planet-panel__error" role="alert">{constructionError}</p>}
          {construction && !construction.owned && (
            <p className="planet-panel__muted">This world is unclaimed. Construction is available only on planets you own.</p>
          )}
          {construction?.owned && (
            <>
              <p>Choose an open slot and place a structure. Planet layouts are saved to your account.</p>
              <div
                className="planet-panel__building-slots"
                role="list"
                aria-label={`${construction.capacity} building slots`}
              >
                {Array.from({ length: construction.capacity }, (_, index) => {
                  const building = construction.buildings.find((item) => item.slotIndex === index);
                  const selected = selectedBuildSlot === index;
                  return (
                    <article
                      key={index}
                      className={`planet-panel__building-slot${building ? " planet-panel__building-slot--reserved" : ""}${selected ? " planet-panel__building-slot--selected" : ""}`}
                      role="listitem"
                      aria-label={`Slot ${index + 1}: ${building ? getBuildingName(building) : "available"}`}
                    >
                      <span>Slot {String(index + 1).padStart(2, "0")}</span>
                      {building ? (
                        <>
                          <strong>{getBuildingName(building)}</strong>
                          <small>Level {building.level} · online</small>
                          {building.buildingType === "colony_center" && building.level === 1 && (
                            <button
                              className="planet-panel__slot-action"
                              type="button"
                              onClick={() => placeBuilding(index, "colony_center")}
                              disabled={constructionWorking}
                            >
                              Upgrade to Level 2
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          className="planet-panel__slot-select"
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSelectedBuildSlot(index)}
                          disabled={constructionWorking}
                        >
                          {selected ? "Selected" : "Open build slot"}
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
              <div className="planet-panel__build-controls">
                <label htmlFor="planet-building-type">Structure</label>
                <select
                  id="planet-building-type"
                  value={selectedBuildingType}
                  onChange={(event) => setSelectedBuildingType(event.target.value as PlanetBuildingType)}
                  disabled={constructionWorking}
                >
                  {BUILDING_OPTIONS.map((option) => (
                    <option
                      key={option.type}
                      value={option.type}
                      disabled={(option.type === "liquid_extractor" && !construction.buildings.some(
                        (building) => building.buildingType === "colony_center" && building.level >= 2,
                      )) || (option.type === "colony_center" && construction.buildings.some(
                        (building) => building.buildingType === "colony_center",
                      ))}
                    >
                      {option.name}{option.type === "liquid_extractor" && !construction.buildings.some(
                        (building) => building.buildingType === "colony_center" && building.level >= 2,
                      ) ? " · Colony Center Lv. 2 required" : ""}
                    </option>
                  ))}
                </select>
                <button
                  className="planet-panel__operation-button"
                  type="button"
                  onClick={() => selectedBuildSlot !== null && placeBuilding(selectedBuildSlot, selectedBuildingType)}
                  disabled={
                    selectedBuildSlot === null
                    || constructionWorking
                    || (selectedBuildingType === "liquid_extractor" && !construction.buildings.some(
                      (building) => building.buildingType === "colony_center" && building.level >= 2,
                    ))
                    || (selectedBuildingType === "colony_center" && construction.buildings.some(
                      (building) => building.buildingType === "colony_center",
                    ))
                  }
                >
                  {constructionWorking ? "Saving…" : "Build in selected slot"}
                </button>
              </div>
              <p className="planet-panel__muted">Buildings are free in this preview of the colony economy. Credit costs will be added when prices are defined.</p>
            </>
          )}
          {constructionNotice && <p className="planet-panel__notice" role="status">{constructionNotice}</p>}
        </section>

        <section className="planet-panel__operation" aria-label="Mining operation" hidden={section !== "Mining"}>
          <div className="planet-panel__operation-head">
            <strong>Ore extraction</strong>
            <button type="button" onClick={refreshMiningStatus} disabled={loading || working}>Refresh</button>
          </div>
          {loading && <p>Synchronizing reserve and fleet status…</p>}
          {mining && (
            <>
              <div className="planet-panel__stats">
                <div><span>Deposit</span><strong>{mining.mineable ? mining.resource : "Depleted"}</strong></div>
                <div><span>Reserve remaining</span><strong>{mining.oreReserve.toLocaleString()}</strong></div>
                <div><span>Extracted</span><strong>{mining.oreMined.toLocaleString()}</strong></div>
                <div><span>Ship extraction</span><strong>{mining.orePerCycle} ore / 10 sec</strong></div>
                <div><span>Cutter at site</span><strong>{mining.cutterAvailable ? "Ready" : "Required"}</strong></div>
              </div>
              <MiningCycleDisplay
                resource={mining.resource}
                active={mining.orePerCycle > 0 && mining.cutterAvailable && mining.mineable}
                elapsedGameSeconds={mining.cycleElapsedSeconds}
                cycleSeconds={mining.cycleSeconds}
                timeMultiplier={mining.timeMultiplier}
              />
              {mining.mineable && <p className="planet-panel__muted">Open the planet mining view to scan for ore and select a rock. A laser cutter is required to mine.</p>}
              {!mining.mineable && <p className="planet-panel__muted">No mineable reserve remains at this planet.</p>}
            </>
          )}
          {notice && <p className="planet-panel__notice" role="status">{notice}</p>}
          <section aria-label="Mining totals across all planets">
            <div className="planet-panel__operation-head"><strong>Mining totals · all planets</strong></div>
            <p className="planet-panel__muted">Cumulative mined and current output per 10 game seconds. Building production is not simulated yet.</p>
            {miningStatusError && <p className="planet-panel__error" role="alert">{miningStatusError}</p>}
            {miningStatus?.resourceSummary?.length ? (
              <div className="planet-panel__stats">
                {miningStatus.resourceSummary.map(({ resource, totalMined, orePerCycle }) => (
                  <div key={resource}>
                    <span>{resource}</span>
                    <strong>{totalMined.toLocaleString()} mined · +{orePerCycle.toLocaleString()}/10s</strong>
                  </div>
                ))}
              </div>
            ) : !miningStatusError && <p className="planet-panel__muted">{miningStatus ? "No mined resources" : "Loading mining totals…"}</p>}
          </section>
        </section>

        <section className="planet-panel__operation" aria-label="Threat scan" hidden={section !== "Threats"}>
          <div className="planet-panel__operation-head">
            <strong>Threat scan</strong>
            {contacts && <span>{contacts.length} contacts</span>}
          </div>
          <p>Player contacts are unavailable until alliances or groups are implemented.</p>
          <button className="planet-panel__operation-button" type="button" onClick={scanForThreats} disabled={scanning}>
            {scanning ? "Scanning…" : "Scan for threats"}
          </button>
          {contacts && (
            <div className="planet-panel__contacts" aria-live="polite">
              {contacts.length === 0
                ? <span>No active ship contacts detected.</span>
                : contacts.map((contact) => (
                  <div key={contact.id}>
                    <strong>{contact.username}</strong>
                    <span>{contact.ship_count} ships · {contact.distance.toFixed(1)}u</span>
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
