import { useEffect, useRef, useState } from "react";
import type { MiningLocation, Ship } from "../api/client";
import type { Planet } from "./GalaxyMap";
import { filterMiningRocks } from "./mapFilters";
import { MiningTimerWindow } from "./MiningTimerWindow";
import { DEFAULT_MAP_VIEWPORT, panMap } from "./mapViewport";
import {
  FIELD_MAX_KM, fieldDistanceKm, fieldPercent, fieldTravelSeconds, formatDuration, formatKm, lerpPoint,
  rockFieldPoint, shipSpeedKmPerSecond, unscannedRockPoints, type FieldPoint,
} from "./fieldTravel";

const OVERVIEW_TABS = ["Minerals", "Players", "Planets", "Star system", "Galaxy"] as const;
type OverviewTab = typeof OVERVIEW_TABS[number];
import "./PlanetMiningView.css";

interface FieldLeg { from: FieldPoint; to: FieldPoint; rockId: number; startedAt: number; durationMs: number }

function readLeg(key: string): FieldLeg | null {
  try {
    const leg = JSON.parse(sessionStorage.getItem(key) ?? "null") as FieldLeg | null;
    return leg && Number.isFinite(leg.startedAt) && leg.durationMs > 0 ? leg : null;
  } catch {
    return null;
  }
}

interface PlanetMiningViewProps {
  planet: Planet;
  galaxyId: number;
  galaxyName: string;
  galaxyType: string;
  systemPlanets: Planet[];
  ship: Ship | undefined;
  shipAtPlanet: boolean;
  departing: boolean;
  location: MiningLocation | null;
  sampledAt?: number;
  error: string | null;
  working: boolean;
  controlsEnabled: boolean;
  onScan: () => void;
  onFocusRock: (rockId: number, atRock: boolean) => void;
  onMine: (rockId: number) => void;
  onStop: () => Promise<boolean>;
  onOperations: (planet: Planet) => void;
}

export function PlanetMiningView({
  planet,
  galaxyId,
  galaxyName,
  galaxyType,
  systemPlanets,
  ship,
  shipAtPlanet,
  departing,
  location,
  sampledAt,
  error,
  working,
  controlsEnabled,
  onScan,
  onFocusRock,
  onMine,
  onStop,
  onOperations,
}: PlanetMiningViewProps) {
  const [focusedRockId, setFocusedRockId] = useState<number | null>(null);
  const [oreFilter, setOreFilter] = useState("all");
  const [overviewTab, setOverviewTab] = useState<OverviewTab>("Minerals");
  const legKey = `galactic-field-leg:${ship?.id}:${galaxyId}:${planet.id}`;
  const [leg, setLeg] = useState<FieldLeg | null>(() => readLeg(legKey));
  const [now, setNow] = useState(() => Date.now());
  const [viewport, setViewport] = useState(DEFAULT_MAP_VIEWPORT);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const mountedRef = useRef(false);
  const flightPendingRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const rocks = shipAtPlanet && location?.scanned
    ? [...location.rocks].sort((a, b) => a.id - b.id)
    : [];
  const visibleRocks = filterMiningRocks(rocks, oreFilter);
  const focusedRock = visibleRocks.find((rock) => rock.id === focusedRockId);
  const miningCycle = shipAtPlanet && !departing && ship?.miningTool === "laser_cutter"
    && location?.location?.kind === "planet"
    && location.location.name === planet.name
    && location.location.galaxyName === galaxyName
    ? location.miningCycle
    : null;
  const activeRock = rocks.find((rock) => rock.id === miningCycle?.rockId && rock.selected);
  const seed = Math.imul(galaxyId, 73856093) ^ Math.imul(planet.id, 19349663);
  const multiplier = location?.timeMultiplier ?? location?.miningCycle?.timeMultiplier ?? 1;
  const pointOf = (rock: { id: number; distanceKm: number }) => rockFieldPoint(rock.id, rock.distanceKm, seed);
  const selectedRock = rocks.find((rock) => rock.selected);
  const unknownPoints = shipAtPlanet && !location?.scanned ? unscannedRockPoints(seed) : [];
  const flying = leg !== null && now < leg.startedAt + leg.durationMs;

  useEffect(() => {
    if (!flying) return;
    let frame = requestAnimationFrame(function tick() {
      setNow(Date.now());
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [flying]);

  // A server-side mining target means the ship is already parked at that rock.
  const shipPoint: FieldPoint = leg
    ? lerpPoint(leg.from, leg.to, (now - leg.startedAt) / leg.durationMs)
    : selectedRock ? pointOf(selectedRock) : { x: 0, y: 0 };
  const atRock = (rockId: number) => leg ? !flying && leg.rockId === rockId : selectedRock?.id === rockId;
  const focusedAtRock = focusedRock ? atRock(focusedRock.id) : false;
  useEffect(() => {
    if (focusedRockId !== null) onFocusRock(focusedRockId, focusedAtRock);
  }, [focusedAtRock, focusedRockId, onFocusRock]);
  const flyTo = async (rock: { id: number; distanceKm: number }) => {
    if (!ship || working || flightPendingRef.current) return;
    flightPendingRef.current = true;
    onFocusRock(rock.id, false);
    const to = pointOf(rock);
    const seconds = fieldTravelSeconds(fieldDistanceKm(shipPoint, to), ship.speedRating, multiplier);
    const stopped = await onStop();
    flightPendingRef.current = false;
    if (!mountedRef.current) return;
    if (!stopped) {
      onFocusRock(rock.id, atRock(rock.id));
      return;
    }
    const next = { from: shipPoint, to, rockId: rock.id, startedAt: Date.now(), durationMs: Math.max(500, seconds * 1000) };
    sessionStorage.setItem(legKey, JSON.stringify(next));
    setLeg(next);
    setNow(next.startedAt);
  };
  const shipDistance = (rock: { id: number; distanceKm: number }) => fieldDistanceKm(shipPoint, pointOf(rock));
  const focusedKm = focusedRock ? fieldDistanceKm(shipPoint, pointOf(focusedRock)) : 0;
  const speed = shipSpeedKmPerSecond(ship?.speedRating, multiplier);
  const target = flying && leg ? leg.to : focusedRock ? pointOf(focusedRock) : null;

  return (
    <section className="planet-site" aria-label={`${planet.name} mining view`}>
      <div className="planet-site__field" aria-label="Planet mining fields"
        onPointerDown={(event) => {
          if (!controlsEnabled || event.button !== 0 || !(event.target instanceof Element)
            || event.target.closest("button")) return;
          dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          const bounds = stageRef.current?.getBoundingClientRect();
          if (!drag || drag.pointerId !== event.pointerId || !bounds?.width || !bounds.height) return;
          setViewport((current) => panMap(current, (event.clientX - drag.x) / bounds.width * 100, (event.clientY - drag.y) / bounds.height * 100));
          dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}>
        <div ref={stageRef} className="planet-site__stage" style={{ transform: `translate(calc(-50% + ${viewport.x}%), ${viewport.y}%)` }}>
          {target && !atRock(focusedRockId ?? -1) && <svg className="planet-site__route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <line x1={parseFloat(fieldPercent(shipPoint).left)} y1={parseFloat(fieldPercent(shipPoint).top)}
              x2={parseFloat(fieldPercent(target).left)} y2={parseFloat(fieldPercent(target).top)} />
          </svg>}
          {(shipAtPlanet || departing) && ship && <div className={`planet-site__ship${departing ? " planet-site__ship--departing" : ""}`}
            style={fieldPercent(shipPoint)}
            aria-label={`${ship.name} ${departing ? "departing" : flying ? "in transit" : `at ${planet.name}`}`}>
            <span aria-hidden="true">▲</span> {ship.name}
          </div>}
          {unknownPoints.map((point, index) => (
            <span key={`unknown-${index}`} className="planet-site__rock planet-site__rock--unknown" style={fieldPercent(point)}
              title="Unidentified rock signature. Scan to identify." aria-hidden="true">
              <span className="planet-site__rock-visual" style={{ animationDelay: `${-(index % 10) * 0.7}s` }} />
            </span>
          ))}
          {visibleRocks.map((rock) => (
            <button
              key={rock.id}
              type="button"
              className={`planet-site__rock planet-site__ore-color${rock.selected ? " planet-site__rock--mining" : ""}${focusedRockId === rock.id ? " planet-site__rock--focused" : ""}`}
              data-resource={rock.resource}
              style={fieldPercent(pointOf(rock))}
              disabled={working}
              onClick={() => setFocusedRockId(rock.id)}
              title={`${rock.resource} · Rock ${rock.id}`}
              aria-label={`${rock.resource} rock ${rock.id}, ${formatKm(rock.distanceKm)} from the planet, ${rock.oreRemaining.toLocaleString()} ore${rock.selected ? ", mining" : ""}`}
              aria-pressed={focusedRockId === rock.id}
            >
              <span className="planet-site__rock-visual" aria-hidden="true" style={{ animationDelay: `${-(rock.id % 10) * 0.7}s` }} />
            </button>
          ))}
        </div>
      </div>
      <div className="planet-site__console">
        <div className="planet-site__console-head">
          <div>
            <strong>Planet mining fields</strong>
            <small>Real distances: the planet is at the center, the field spans {formatKm(FIELD_MAX_KM)}. Ship speed {Math.round(speed).toLocaleString()} km/s (x{multiplier} game speed).</small>
          </div>
          <div className={`planet-site__laser-status${activeRock ? " planet-site__laser-status--active" : ""}`} role="status">
            <span aria-hidden="true" />
            {activeRock ? `Laser active · Rock ${activeRock.id}` : location ? "Laser idle" : "Laser status unavailable"}
          </div>
          <button type="button" onClick={() => onOperations(planet)}>Planet operations / PI</button>
          {location?.scanned && shipAtPlanet && <button type="button" disabled={working} onClick={onScan}>
            {working ? "Scanning…" : "Rescan for additional rocks"}
          </button>}
        </div>
        {error && <p className="planet-site__error" role="alert">{error}</p>}
        {!ship ? <p>Select a ship to scan this planet.</p>
          : !shipAtPlanet ? <p>Fly {ship.name} to this planet to scan its rocks.</p>
            : !location ? !error && <p>Loading mining contacts…</p>
              : !location.scanned ? (
                <button type="button" disabled={working} onClick={onScan}>
                  {working ? "Scanning…" : "Scan planet for ore"}
                </button>
              ) : focusedRock && ship ? (
                <div className="planet-site__target">
                  <span><strong>{focusedRock.resource} · Rock {focusedRock.id}</strong>
                    <small>{formatKm(focusedRock.distanceKm)} from planet · {focusedRock.oreRemaining.toLocaleString()} ore remaining</small>
                    {atRock(focusedRock.id)
                      ? <small>Ship on station at this rock.</small>
                      : <small>{formatKm(focusedKm)} from ship · ETA {formatDuration(fieldTravelSeconds(focusedKm, ship.speedRating, multiplier))}</small>}
                  </span>
                  {focusedRock.selected ? (
                    <button type="button" disabled={working} onClick={() => void onStop()}>Stop mining</button>
                  ) : !atRock(focusedRock.id) ? (
                    <button type="button" disabled={working || (flying && leg?.rockId === focusedRock.id)} onClick={() => void flyTo(focusedRock)}>
                      {flying && leg?.rockId === focusedRock.id ? "In transit…" : "Fly to rock"}
                    </button>
                  ) : (
                    <button type="button" disabled={working || !focusedRock.canMine || ship.miningTool !== "laser_cutter"} onClick={() => onMine(focusedRock.id)}>
                      {!focusedRock.canMine ? "Skill required" : ship.miningTool !== "laser_cutter" ? "Laser cutter required" : "Mine rock"}
                    </button>
                  )}
                </div>
              ) : <p>{rocks.length ? `${visibleRocks.length} of ${rocks.length} rocks shown. Select a rock to inspect and mine it.` : "No rocks are currently available at this planet."}</p>}
        {shipAtPlanet && location && (
          <section className="planet-site__rock-list planet-site__overview" aria-label="Overview">
            <h2>Overview</h2>
            <div className="planet-site__overview-tabs" role="tablist">
              {OVERVIEW_TABS.map((tab) => (
                <button key={tab} type="button" role="tab" aria-selected={overviewTab === tab} onClick={() => setOverviewTab(tab)}>{tab}</button>
              ))}
            </div>
            {overviewTab === "Minerals" && (!location.scanned ? <p>Scan the planet to list minerals to mine.</p> : <>
              <label className="planet-site__ore-filter">Filter rocks by mineral
                <select value={oreFilter} onChange={(event) => setOreFilter(event.target.value)}>
                  <option value="all">All minerals</option>
                  {[...new Set([...rocks.map((rock) => rock.resource), ...(oreFilter === "all" ? [] : [oreFilter])])].sort().map((resource) => (
                    <option key={resource} value={resource}>{resource}</option>
                  ))}
                </select>
              </label>
              <table className="planet-site__overview-table">
                <thead><tr><th>Mineral</th><th>Distance</th><th>Ore</th></tr></thead>
                <tbody>
                  {visibleRocks.map((rock) => (
                    <tr key={rock.id} aria-selected={focusedRockId === rock.id} onClick={() => { if (!working) setFocusedRockId(rock.id); }}>
                      <td><i className="planet-site__ore-color" data-resource={rock.resource} aria-hidden="true" />
                        <button type="button" disabled={working} aria-pressed={focusedRockId === rock.id} onClick={() => setFocusedRockId(rock.id)}>{rock.resource} · Rock {rock.id}{rock.selected ? " · Mining" : ""}</button></td>
                      <td>{formatKm(shipDistance(rock))}</td>
                      <td>{rock.oreRemaining.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {visibleRocks.length === 0 && <p>No scanned rocks match this mineral.</p>}
            </>)}
            {overviewTab === "Players" && (
              <ul className="planet-site__overview-list">
                {(location.players ?? []).length > 0
                  ? location.players.map((player) => <li key={player.username}>{player.username}{player.isSelf ? " (you)" : ""}</li>)
                  : <li>No ships at this planet.</li>}
                <li><small>Other players are hidden until alliances or groups are available.</small></li>
              </ul>
            )}
            {overviewTab === "Planets" && (
              <ul className="planet-site__overview-list">
                {systemPlanets.map((entry) => (
                  <li key={entry.id}>
                    <button type="button" onClick={() => onOperations(entry)}>
                      {entry.name} · {entry.resource}{entry.id === planet.id ? " · you are here" : ""}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {overviewTab === "Star system" && (
              <ul className="planet-site__overview-list">
                <li>{galaxyName}</li>
                <li><small>{galaxyType} system · {systemPlanets.length} known planets</small></li>
              </ul>
            )}
            {overviewTab === "Galaxy" && (
              <ul className="planet-site__overview-list">
                <li>Orion sector</li>
                <li><small>Current system: {galaxyName}</small></li>
              </ul>
            )}
          </section>
        )}
        {activeRock && miningCycle && (
          <MiningTimerWindow
            resource={activeRock.resource}
            rockId={activeRock.id}
            cycleSeconds={miningCycle.cycleSeconds}
            elapsedGameSeconds={miningCycle.elapsedGameSeconds}
            timeMultiplier={miningCycle.timeMultiplier}
            laserLevel={miningCycle.laserLevel}
            sampleKey={sampledAt}
          />
        )}
        <p className="planet-site__pi">Planetary interaction: manage existing structures in Planet operations. Worker gathering is planned.</p>
      </div>
    </section>
  );
}
