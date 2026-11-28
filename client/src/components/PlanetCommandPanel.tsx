import { useEffect, useState } from "react";
import { api, fleetApi, type NearbyPlayer, type PlanetMiningStatus, type Ship } from "../api/client";
import type { Planet } from "./GalaxyMap";

type PlanetPanelTab = "overview" | "mining" | "scouting" | "scanning";

interface PlanetCommandPanelProps {
  planet: Planet;
  galaxyId: number;
  token: string | null;
  ships: Ship[];
  onClose: () => void;
  onScanThreats: () => Promise<NearbyPlayer[]>;
  onSelectShip: (id: string) => void;
  onFleetUpdated: () => Promise<void>;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The planet operation failed.";
}

export function PlanetCommandPanel({
  planet,
  galaxyId,
  token,
  ships,
  onClose,
  onScanThreats,
  onSelectShip,
  onFleetUpdated,
}: PlanetCommandPanelProps) {
  const [tab, setTab] = useState<PlanetPanelTab>("overview");
  const [mining, setMining] = useState<PlanetMiningStatus | null>(null);
  const [workersAssigned, setWorkersAssigned] = useState(0);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [contacts, setContacts] = useState<NearbyPlayer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const movableCutterAvailable = ships.some(
    (ship) => ship.miningTool === "laser_cutter" && ["docked", "idle"].includes(ship.status),
  );

  useEffect(() => {
    setTab("overview");
    setMining(null);
    setWorkersAssigned(0);
    setContacts(null);
    setError(null);
    setNotice("");
  }, [galaxyId, planet.id]);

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
        setWorkersAssigned(status.workersAssigned);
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
      setWorkersAssigned(status.workersAssigned);
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  async function dispatchCutter() {
    if (!token) {
      setError("Sign in to dispatch a ship.");
      return;
    }
    const cutter = ships.find(
      (ship) => ship.miningTool === "laser_cutter" && ["docked", "idle"].includes(ship.status),
    );
    if (!cutter) {
      setError("No docked or idle laser-cutter ship is available to dispatch.");
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const result = await fleetApi.move(token, cutter.id, planet.x, planet.y, planet.name);
      onSelectShip(cutter.id);
      await onFleetUpdated();
      setNotice(result.message || `${cutter.name} dispatched to ${planet.name}.`);
    } catch (moveError) {
      setError(getErrorMessage(moveError));
    } finally {
      setWorking(false);
    }
  }

  async function assignWorkers() {
    if (!token || !mining) return;
    setWorking(true);
    setError(null);
    setNotice("");
    try {
      await api.assignPlanetMiningWorkers(token, galaxyId, planet.id, workersAssigned);
      await refreshMiningStatus();
      setNotice(workersAssigned > 0
        ? `${workersAssigned} workers assigned to ${planet.name}.`
        : `Mining paused at ${planet.name}.`);
    } catch (assignError) {
      setError(getErrorMessage(assignError));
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
      setError(getErrorMessage(scanError));
    } finally {
      setScanning(false);
    }
  }

  return (
    <aside className="planet-panel planet-panel--command" aria-label={`${planet.name} command system`}>
      <button className="planet-panel__close" onClick={onClose} aria-label="Close planet details">×</button>
      <div className={`planet-panel__sigil planet-panel__sigil--${planet.type}`}>{String(planet.id).padStart(2, "0")}</div>
      <div className="planet-panel__eyebrow">Planet command / {planet.type}</div>
      <h2>{planet.name}</h2>
      <p className="planet-panel__type">{planet.resource} · Level {planet.level}</p>
      <nav className="planet-panel__tabs" aria-label="Planet operations">
        {([
          ["overview", "Overview"],
          ["mining", "Mining"],
          ["scouting", "Scouting"],
          ["scanning", "Scanning"],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={tab === value ? "planet-panel__tab planet-panel__tab--active" : "planet-panel__tab"}
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "overview" && (
        <>
          <div className={`planet-panel__zone planet-panel__zone--${planet.zoneLevel}`}>
            <span>Zone Level {planet.zoneLevel}</span>
            <strong>{["Safe", "Low Risk", "Risky", "Hostile", "Lose Everything"][planet.zoneLevel - 1]}</strong>
            <small>{planet.activity}</small>
          </div>
          <div className="planet-panel__stats">
            <div><span>Environment</span><strong>{planet.environment}</strong></div>
            <div><span>Weather</span><strong>{planet.weather}</strong></div>
            <div><span>Population</span><strong>{planet.population.toLocaleString()}</strong></div>
            <div><span>Build slots</span><strong>{planet.usedSlots} / {planet.buildingSlots}</strong></div>
            <div><span>Resource</span><strong>{planet.oreReserve > 0 ? planet.resource : "None detected"}</strong></div>
          </div>
          <p className="planet-panel__status"><i className="status-pulse" />{planet.controlled ? "Under your control" : "Unclaimed territory"}</p>
        </>
      )}

      {tab === "mining" && (
        <section className="planet-panel__operation" aria-label="Mining operation">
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
                <div><span>Mining rate</span><strong>{mining.orePerCycle} ore / 10 sec</strong></div>
                <div><span>Cutter at site</span><strong>{mining.cutterAvailable ? "Ready" : "Required"}</strong></div>
              </div>
              {!mining.cutterAvailable && mining.mineable && (
                <>
                  {movableCutterAvailable ? (
                    <button
                      className="planet-panel__operation-button"
                      type="button"
                      onClick={dispatchCutter}
                      disabled={working}
                    >
                      {working ? "Dispatching…" : "Dispatch laser cutter"}
                    </button>
                  ) : (
                    <p className="planet-panel__muted">A laser-cutter ship must be docked here. No docked or idle cutter is currently available.</p>
                  )}
                </>
              )}
              {mining.cutterAvailable && mining.mineable && (
                <div className="planet-panel__worker-controls">
                  <label htmlFor="planet-mining-workers">Workers (max {mining.workersAvailable})</label>
                  <input
                    id="planet-mining-workers"
                    type="number"
                    min={0}
                    max={mining.workersAvailable}
                    step={1}
                    value={workersAssigned}
                    onChange={(event) => setWorkersAssigned(Math.max(0, Math.min(mining.workersAvailable, Number(event.target.value))))}
                  />
                  <button
                    className="planet-panel__operation-button"
                    type="button"
                    onClick={assignWorkers}
                    disabled={working || loading || workersAssigned > mining.workersAvailable}
                  >
                    {working ? "Saving…" : "Assign workers"}
                  </button>
                </div>
              )}
              {!mining.mineable && <p className="planet-panel__muted">No mineable reserve remains at this planet.</p>}
            </>
          )}
          {error && <p className="planet-panel__error" role="alert">{error}</p>}
          {notice && <p className="planet-panel__notice" role="status">{notice}</p>}
        </section>
      )}

      {tab === "scouting" && (
        <section className="planet-panel__operation">
          <strong>Scouting report</strong>
          <p>Review this world’s environment, activity zone, and available build capacity before committing a fleet.</p>
          <button className="planet-panel__operation-button" type="button" onClick={() => setTab("overview")}>Review planet profile</button>
        </section>
      )}

      {tab === "scanning" && (
        <section className="planet-panel__operation">
          <strong>Threat scan</strong>
          <p>Scan active fleet contacts reported by the game server.</p>
          <button className="planet-panel__operation-button" type="button" onClick={scanForThreats} disabled={scanning}>
            {scanning ? "Scanning…" : "Scan for threats"}
          </button>
          {error && <p className="planet-panel__error" role="alert">{error}</p>}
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
      )}
    </aside>
  );
}
