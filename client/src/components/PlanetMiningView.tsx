import { useEffect, useRef, useState } from "react";
import type { MiningLocation, Ship } from "../api/client";
import type { Planet } from "./GalaxyMap";
import { filterMiningRocks } from "./mapFilters";
import { MiningCycleDisplay } from "./MiningCycleDisplay";
import { DEFAULT_MAP_VIEWPORT, panMap } from "./mapViewport";
import {
  FIELD_MAX_KM, fieldDistanceKm, fieldPercent, fieldTravelSeconds, formatDuration, formatKm, lerpPoint,
  rockFieldPoint, shipSpeedKmPerSecond, type FieldPoint,
} from "./fieldTravel";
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
  ship: Ship | undefined;
  shipAtPlanet: boolean;
  departing: boolean;
  location: MiningLocation | null;
  sampledAt?: number;
  error: string | null;
  working: boolean;
  controlsEnabled: boolean;
  onScan: () => void;
  onMine: (rockId: number) => void;
  onStop: () => void;
  onOperations: () => void;
}

export function PlanetMiningView({
  planet, galaxyId, ship, shipAtPlanet, departing, location, sampledAt, error, working, controlsEnabled, onScan, onMine, onStop, onOperations,
}: PlanetMiningViewProps) {
  const [focusedRockId, setFocusedRockId] = useState<number | null>(null);
  const [oreFilter, setOreFilter] = useState("all");
  const legKey = `galactic-field-leg:${ship?.id}:${planet.id}`;
  const [leg, setLeg] = useState<FieldLeg | null>(() => readLeg(legKey));
  const [now, setNow] = useState(() => Date.now());
  const [viewport, setViewport] = useState(DEFAULT_MAP_VIEWPORT);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const rocks = shipAtPlanet && location?.scanned
    ? [...location.rocks].sort((a, b) => a.id - b.id)
    : [];
  const visibleRocks = filterMiningRocks(rocks, oreFilter);
  const focusedRock = visibleRocks.find((rock) => rock.id === focusedRockId);
  const activeRock = rocks.find((rock) => rock.id === location?.miningCycle?.rockId);
  const seed = Math.imul(galaxyId, 73856093) ^ Math.imul(planet.id, 19349663);
  const multiplier = location?.timeMultiplier ?? location?.miningCycle?.timeMultiplier ?? 1;
  const pointOf = (rock: { id: number; distanceKm: number }) => rockFieldPoint(rock.id, rock.distanceKm, seed);
  const selectedRock = rocks.find((rock) => rock.selected);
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
  const flyTo = (rock: { id: number; distanceKm: number }) => {
    if (!ship) return;
    const to = pointOf(rock);
    const seconds = fieldTravelSeconds(fieldDistanceKm(shipPoint, to), ship.speedRating, multiplier);
    const next = { from: shipPoint, to, rockId: rock.id, startedAt: Date.now(), durationMs: Math.max(500, seconds * 1000) };
    sessionStorage.setItem(legKey, JSON.stringify(next));
    setLeg(next);
    setNow(next.startedAt);
  };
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
          {visibleRocks.map((rock) => (
            <button
              key={rock.id}
              type="button"
              className={`planet-site__rock planet-site__ore-color${rock.selected ? " planet-site__rock--mining" : ""}${focusedRockId === rock.id ? " planet-site__rock--focused" : ""}`}
              data-resource={rock.resource}
              style={fieldPercent(pointOf(rock))}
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
          <button type="button" onClick={onOperations}>Planet operations / PI</button>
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
                    <button type="button" disabled={working} onClick={onStop}>Stop mining</button>
                  ) : !atRock(focusedRock.id) ? (
                    <button type="button" disabled={flying && leg?.rockId === focusedRock.id} onClick={() => flyTo(focusedRock)}>
                      {flying && leg?.rockId === focusedRock.id ? "In transit…" : "Fly to rock"}
                    </button>
                  ) : (
                    <button type="button" disabled={working || !focusedRock.canMine || ship.miningTool !== "laser_cutter"} onClick={() => onMine(focusedRock.id)}>
                      {!focusedRock.canMine ? "Skill required" : ship.miningTool !== "laser_cutter" ? "Laser cutter required" : "Mine rock"}
                    </button>
                  )}
                </div>
              ) : <p>{rocks.length ? `${visibleRocks.length} of ${rocks.length} rocks shown. Select a rock to inspect and mine it.` : "No rocks are currently available at this planet."}</p>}
        {shipAtPlanet && location?.scanned && rocks.length > 0 && (
          <section className="planet-site__rock-list" aria-label="Scanned rocks">
            <h2>Scanned rocks</h2>
            <label className="planet-site__ore-filter">Filter rocks by mineral
              <select value={oreFilter} onChange={(event) => setOreFilter(event.target.value)}>
                <option value="all">All minerals</option>
                {[...new Set([...rocks.map((rock) => rock.resource), ...(oreFilter === "all" ? [] : [oreFilter])])].sort().map((resource) => (
                  <option key={resource} value={resource}>{resource}</option>
                ))}
              </select>
            </label>
            <div className="planet-site__ore-legend" aria-label="Rock colors">
              {[...new Set(rocks.map((rock) => rock.resource))].map((resource) => (
                <span key={resource}>
                  <i className="planet-site__ore-color" data-resource={resource} aria-hidden="true" /> {resource}
                </span>
              ))}
            </div>
            <ul>
              {visibleRocks.map((rock) => (
                <li key={rock.id}>
                  <button type="button" aria-pressed={focusedRockId === rock.id} onClick={() => setFocusedRockId(rock.id)}>
                    <strong>Field {rock.fieldId} · {rock.resource} · Rock {rock.id}{rock.selected ? " · Mining" : ""}</strong>
                    <small>{formatKm(rock.distanceKm)} from planet · {rock.oreRemaining.toLocaleString()} ore</small>
                  </button>
                </li>
              ))}
            </ul>
            {visibleRocks.length === 0 && <p>No scanned rocks match this mineral.</p>}
          </section>
        )}
        {activeRock && location?.miningCycle && (
          <div className="planet-site__cycle">
            <strong>Mining {activeRock.resource} · Rock {activeRock.id}</strong>
            <MiningCycleDisplay
              compact
              resource={activeRock.resource}
              active
              elapsedGameSeconds={location.miningCycle.elapsedGameSeconds}
              cycleSeconds={location.miningCycle.cycleSeconds}
              timeMultiplier={location.miningCycle.timeMultiplier}
              sampleKey={sampledAt}
            />
          </div>
        )}
        {shipAtPlanet && location?.location?.kind === "planet" && (
          <section className="planet-site__contacts" aria-label="Players with ships">
            <strong>Players with ships</strong>
            <small>Other players are hidden until alliances or groups are available.</small>
            {location.players.length > 0
              ? location.players.map((player) => <small key={player.username}>{player.username}{player.isSelf ? " (you)" : ""}</small>)
              : <small>No ships at this planet.</small>}
          </section>
        )}
        <p className="planet-site__pi">Planetary interaction: manage existing structures in Planet operations. Worker gathering is planned.</p>
      </div>
    </section>
  );
}
