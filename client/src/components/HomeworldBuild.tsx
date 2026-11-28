import { useCallback, useEffect, useState } from "react";
import { api, type HomePlanet, type HomeworldMiningStatus, type NearbyPlayer } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { getSocket } from "../api/socket";
import "./HomeworldBuild.css";

type BuildCategory = "mining" | "scouting" | "scanning";

interface HomeworldBuildProps {
  homePlanet: HomePlanet | null;
  onOpenGalaxy: () => void;
  onScanThreats: () => Promise<NearbyPlayer[]>;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

export function HomeworldBuild({ homePlanet, onOpenGalaxy, onScanThreats }: HomeworldBuildProps) {
  const { token } = useAuth();
  const [category, setCategory] = useState<BuildCategory>("mining");
  const [mining, setMining] = useState<HomeworldMiningStatus | null>(null);
  const [workerCount, setWorkerCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [contacts, setContacts] = useState<NearbyPlayer[] | null>(null);
  const [scanning, setScanning] = useState(false);

  const loadMining = useCallback(async () => {
    if (!token) {
      setLoading(false);
      setError("Sign in again to access homeworld operations.");
      return;
    }
    try {
      const status = await api.mining(token);
      setMining(status);
      setWorkerCount(status.workersAssigned);
      setError(null);
    } catch (loadError) {
      console.error("Failed to load homeworld mining status:", loadError);
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadMining();
  }, [loadMining]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onFleetUpdate = (update: { resources?: string[] }) => {
      if (update.resources?.includes("mining")) void loadMining();
    };
    socket.on("fleet:update", onFleetUpdate);
    return () => {
      socket.off("fleet:update", onFleetUpdate);
    };
  }, [loadMining]);

  async function saveMiningAssignment() {
    if (!token || !mining) return;
    if (!Number.isSafeInteger(workerCount) || workerCount < 0 || workerCount > mining.workersAvailable) {
      setError(`Choose between 0 and ${mining.workersAvailable} workers.`);
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.assignMiningWorkers(token, workerCount);
      await loadMining();
      setNotice(workerCount > 0
        ? `${workerCount} workers assigned to mine ${mining.resource} on ${mining.planetName}.`
        : "Homeworld mining paused. Your workers are available for reassignment.");
    } catch (saveError) {
      console.error("Failed to assign homeworld mining workers:", saveError);
      setError(getErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function scanNearby() {
    setScanning(true);
    setError(null);
    setNotice(null);
    try {
      setContacts(await onScanThreats());
    } catch (scanError) {
      console.error("Failed to scan nearby contacts:", scanError);
      setError(getErrorMessage(scanError));
    } finally {
      setScanning(false);
    }
  }

  const categories: Array<{ id: BuildCategory; label: string }> = [
    { id: "mining", label: "Mining" },
    { id: "scouting", label: "Scouting" },
    { id: "scanning", label: "Scanning" },
  ];

  return (
    <section className="homeworld-build" aria-label="Homeworld build and operations">
      <header className="homeworld-build__header">
        <div>
          <span className="homeworld-build__eyebrow">Command system / homeworld</span>
          <h2>{homePlanet?.name ?? mining?.planetName ?? "Home planet"}</h2>
          <p>
            {homePlanet
              ? `${homePlanet.galaxyName} · Planet ${String(homePlanet.planetNumber).padStart(2, "0")} · ${homePlanet.resource} deposit`
              : "Your starting world and first resource operation."}
          </p>
        </div>
        <span className="homeworld-build__status"><i /> HOMEWORLD</span>
      </header>

      <div className="homeworld-build__workspace">
        <nav className="homeworld-build__categories" aria-label="Build categories">
          <span>BUILD CATEGORIES</span>
          {categories.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className={category === id ? "homeworld-build__category homeworld-build__category--active" : "homeworld-build__category"}
              aria-pressed={category === id}
              onClick={() => {
                setCategory(id);
                setError(null);
                setNotice(null);
              }}
            >
              <span>{label}</span>
              <small>{id === "mining" ? "01" : id === "scouting" ? "02" : "03"}</small>
            </button>
          ))}
          <div className="homeworld-build__category-note">
            Select an operation to manage your homeworld.
          </div>
        </nav>

        <div className="homeworld-build__content">
          <div className="homeworld-build__section-heading">
            <div>
              <span>HOMEWORLD OPERATIONS</span>
              <h3>{categories.find(({ id }) => id === category)?.label}</h3>
            </div>
            {category === "mining" && mining && (
              <span className="homeworld-build__cycle">1 {mining.resource} / worker / {mining.cycleSeconds}s</span>
            )}
          </div>

          {category === "mining" && (
            <>
              {loading ? (
                <div className="homeworld-build__message">Loading homeworld mine status…</div>
              ) : mining ? (
                <div className="homeworld-build__grid">
                  <article className="homeworld-build__card homeworld-build__card--primary">
                    <div className="homeworld-build__card-top">
                      <span className="homeworld-build__card-icon">ORE</span>
                      <span className={mining.workersAssigned > 0 ? "homeworld-build__badge homeworld-build__badge--active" : "homeworld-build__badge"}>
                        {mining.workersAssigned > 0 ? "MINING ACTIVE" : "READY TO START"}
                      </span>
                    </div>
                    <h4>{mining.resource} Ore Mine</h4>
                    <p>Assign homeworld workers to extract ore. Your starting Frigate must be docked here with its laser cutter.</p>
                    <div className="homeworld-build__stats">
                      <span><small>WORKERS</small><strong>{mining.workersAssigned} / {mining.workersAvailable}</strong></span>
                      <span><small>MINED</small><strong>{mining.oreMined.toLocaleString()}</strong></span>
                      <span><small>OUTPUT</small><strong>{mining.orePerCycle} / {mining.cycleSeconds}s</strong></span>
                    </div>
                    <label className="homeworld-build__worker-control" htmlFor="homeworld-build-workers">
                      <span>Mining workforce</span>
                      <strong>{workerCount} workers</strong>
                      <input
                        id="homeworld-build-workers"
                        type="range"
                        min="0"
                        max={mining.workersAvailable}
                        step="1"
                        value={Math.min(workerCount, mining.workersAvailable)}
                        onChange={(event) => setWorkerCount(Number(event.target.value))}
                      />
                      <small>0–{mining.workersAvailable} available · {workerCount} ore each game tick</small>
                    </label>
                    <button
                      className="homeworld-build__action"
                      type="button"
                      disabled={saving || (!mining.cutterAvailable && workerCount > mining.workersAssigned)}
                      onClick={() => void saveMiningAssignment()}
                    >
                      {saving ? "UPDATING MINE…" : workerCount > 0 ? "START / UPDATE MINING" : "PAUSE MINING"}
                    </button>
                    {!mining.cutterAvailable && workerCount > mining.workersAssigned && (
                      <p className="homeworld-build__warning">Dock your laser-cutter Frigate here before assigning new workers.</p>
                    )}
                  </article>
                  <article className="homeworld-build__card homeworld-build__card--unavailable">
                    <div className="homeworld-build__card-top"><span className="homeworld-build__card-icon">SAND</span><span className="homeworld-build__badge">NOT AVAILABLE</span></div>
                    <h4>Sand Mine</h4>
                    <p>Sand deposits and a construction recipe are not configured for homeworld operations yet.</p>
                    <button type="button" disabled>COMING LATER</button>
                  </article>
                  <article className="homeworld-build__card homeworld-build__card--unavailable">
                    <div className="homeworld-build__card-top"><span className="homeworld-build__card-icon">LIQ</span><span className="homeworld-build__badge">NOT AVAILABLE</span></div>
                    <h4>Liquid Extractor</h4>
                    <p>Liquid resources and extractor construction are not configured for homeworld operations yet.</p>
                    <button type="button" disabled>COMING LATER</button>
                  </article>
                </div>
              ) : (
                <div className="homeworld-build__message">Mining status is unavailable.</div>
              )}
            </>
          )}

          {category === "scouting" && (
            <div className="homeworld-build__grid">
              <article className="homeworld-build__card homeworld-build__card--primary">
                <div className="homeworld-build__card-top"><span className="homeworld-build__card-icon">SCOUT</span><span className="homeworld-build__badge homeworld-build__badge--active">AVAILABLE</span></div>
                <h4>Scout nearby systems</h4>
                <p>Open the galaxy map to explore star systems, inspect planets, and choose a destination for your fleet.</p>
                <button className="homeworld-build__action" type="button" onClick={onOpenGalaxy}>OPEN GALAXY MAP</button>
              </article>
              <article className="homeworld-build__card homeworld-build__card--unavailable">
                <div className="homeworld-build__card-top"><span className="homeworld-build__card-icon">PROBE</span><span className="homeworld-build__badge">NOT AVAILABLE</span></div>
                <h4>Build scout probe</h4>
                <p>Probe construction and automated scouting missions are not available yet.</p>
                <button type="button" disabled>COMING LATER</button>
              </article>
            </div>
          )}

          {category === "scanning" && (
            <div className="homeworld-build__grid">
              <article className="homeworld-build__card homeworld-build__card--primary">
                <div className="homeworld-build__card-top"><span className="homeworld-build__card-icon">SCAN</span><span className="homeworld-build__badge homeworld-build__badge--active">AVAILABLE</span></div>
                <h4>Scan for nearby ships</h4>
                <p>Check current server fleet contacts for nearby player ships.</p>
                <button className="homeworld-build__action" type="button" disabled={scanning} onClick={() => void scanNearby()}>
                  {scanning ? "SCANNING…" : "START SCAN"}
                </button>
                {contacts && (
                  <div className="homeworld-build__scan-results" aria-live="polite">
                    {contacts.length === 0
                      ? "No nearby player ships reported."
                      : contacts.map((contact) => (
                        <span key={contact.id}>{contact.username} · {contact.ship_count} ships · {contact.distance} range</span>
                      ))}
                  </div>
                )}
              </article>
              <article className="homeworld-build__card homeworld-build__card--unavailable">
                <div className="homeworld-build__card-top"><span className="homeworld-build__card-icon">RESOURCE</span><span className="homeworld-build__badge">NOT AVAILABLE</span></div>
                <h4>Scan for deposits</h4>
                <p>Planet-wide deposit scans are not configured yet. The current homeworld ore reserve is not tracked.</p>
                <button type="button" disabled>COMING LATER</button>
              </article>
            </div>
          )}

          {(error || notice) && (
            <p className={error ? "homeworld-build__feedback homeworld-build__feedback--error" : "homeworld-build__feedback"} role={error ? "alert" : "status"}>
              {error ?? notice}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
