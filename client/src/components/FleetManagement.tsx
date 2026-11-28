import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  fleetApi,
  type FleetClass,
  type FleetEngagement,
  type FleetFormation,
  type FleetShip,
  type FleetUpdate,
  type HomeworldMiningStatus,
  type NearbyPlayer,
} from "../api/client";
import { subscribeSocket } from "../api/socket";
import { useAuth } from "../context/AuthContext";
import type { Socket } from "socket.io-client";
import "./FleetManagement.css";

type FleetResource = FleetUpdate["resources"][number];

const FLEET_RESOURCES: FleetResource[] = [
  "ships",
  "fleets",
  "engagements",
  "mining",
];

function getPercentage(value: number, maximum: number): number {
  if (maximum <= 0) return 0;
  return Math.max(0, Math.min(100, (value / maximum) * 100));
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

export function FleetManagement() {
  const { token } = useAuth();
  const [ships, setShips] = useState<FleetShip[]>([]);
  const [fleets, setFleets] = useState<FleetFormation[]>([]);
  const [shipClasses, setShipClasses] = useState<FleetClass[]>([]);
  const [selectedShip, setSelectedShip] = useState<FleetShip | null>(null);
  const [activeTab, setActiveTab] = useState<
    "overview" | "builder" | "scanner" | "engagements" | "mining"
  >("overview");
  const [buildingShip, setBuildingShip] = useState(false);
  const [movingShip, setMovingShip] = useState(false);
  const [newShipName, setNewShipName] = useState("");
  const [selectedClass, setSelectedClass] = useState<number | null>(null);
  const [moveDestX, setMoveDestX] = useState("");
  const [moveDestY, setMoveDestY] = useState("");
  const [nearbyPlayers, setNearbyPlayers] = useState<NearbyPlayer[]>([]);
  const [engagements, setEngagements] = useState<FleetEngagement[]>([]);
  const [mining, setMining] = useState<HomeworldMiningStatus | null>(null);
  const [workerAssignment, setWorkerAssignment] = useState("0");
  const [updatingWorkers, setUpdatingWorkers] = useState(false);
  const [scanActive, setScanActive] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    isError: boolean;
  } | null>(null);

  const refreshFleetData = useCallback(
    async (resources: readonly FleetResource[] = FLEET_RESOURCES) => {
      if (!token) return;

      const requests: Promise<void>[] = [];
      if (resources.includes("ships")) {
        requests.push(
          fleetApi.ships(token).then(({ ships: nextShips }) => {
            setShips(nextShips);
            setSelectedShip((current) =>
              current
                ? (nextShips.find((ship) => ship.id === current.id) ?? null)
                : null,
            );
          }),
        );
      }
      if (resources.includes("mining")) {
        requests.push(
          api.mining(token).then((status) => {
            setMining(status);
            setWorkerAssignment(String(status.workersAssigned));
          }),
        );
      }
      if (resources.includes("fleets")) {
        requests.push(
          fleetApi.formations(token).then(({ fleets: nextFleets }) => {
            setFleets(nextFleets);
          }),
        );
      }
      if (resources.includes("engagements")) {
        requests.push(
          fleetApi.engagements(token).then(({ engagements: nextEngagements }) => {
            setEngagements(nextEngagements);
          }),
        );
      }

      await Promise.all(requests);
    },
    [token],
  );

  useEffect(() => {
    if (!token) return;

    let mounted = true;
    let subscribedSocket: Socket | null = null;
    const reportError = (error: unknown) => {
      console.error("Error refreshing fleet data:", error);
      if (mounted) {
        setFeedback({ message: getErrorMessage(error), isError: true });
      }
    };
    const refreshAll = () => {
      void refreshFleetData().catch(reportError);
    };
    const onConnect = () => {
      setFeedback(null);
      refreshAll();
    };
    const onFleetUpdate = (update?: FleetUpdate) => {
      const resources = Array.isArray(update?.resources)
        ? update.resources.filter((resource): resource is FleetResource =>
            FLEET_RESOURCES.includes(resource),
          )
        : FLEET_RESOURCES;
      void refreshFleetData(resources).catch(reportError);
    };
    const onConnectError = (error: Error) => {
      console.error("Fleet websocket connection failed:", error);
      if (mounted) {
        setFeedback({
          message: "Live fleet updates are reconnecting.",
          isError: true,
        });
      }
    };
    const onSocketChange = (socket: Socket | null) => {
      if (subscribedSocket) {
        subscribedSocket.off("fleet:update", onFleetUpdate);
        subscribedSocket.off("connect", onConnect);
        subscribedSocket.off("connect_error", onConnectError);
      }
      subscribedSocket = socket;
      if (!socket) return;

      socket.on("fleet:update", onFleetUpdate);
      socket.on("connect", onConnect);
      socket.on("connect_error", onConnectError);
      if (socket.connected) onConnect();
    };
    const unsubscribeSocket = subscribeSocket(onSocketChange);
    void refreshFleetData().catch(reportError);

    void fleetApi
      .classes(token)
      .then(({ classes }) => {
        if (mounted) setShipClasses(classes);
      })
      .catch(reportError);

    return () => {
      mounted = false;
      unsubscribeSocket();
      onSocketChange(null);
    };
  }, [refreshFleetData, token]);

  const handleWorkerAssignment = async () => {
    const workersAssigned = Number(workerAssignment);
    if (
      !token ||
      !Number.isSafeInteger(workersAssigned) ||
      workersAssigned < 0 ||
      workersAssigned > (mining?.workersAvailable ?? 0)
    ) {
      setFeedback({ message: "Choose a whole worker count within the available workforce.", isError: true });
      return;
    }

    setUpdatingWorkers(true);
    setFeedback(null);
    try {
      await api.assignMiningWorkers(token, workersAssigned);
      await refreshFleetData(["mining"]);
      setFeedback({ message: `Assigned ${workersAssigned} workers to homeworld mining.`, isError: false });
    } catch (error) {
      console.error("Error assigning homeworld mining workers:", error);
      setFeedback({ message: getErrorMessage(error), isError: true });
    } finally {
      setUpdatingWorkers(false);
    }
  };

  const handleBuildShip = async () => {
    const shipName = newShipName.trim();
    if (!token || selectedClass === null || !shipName) return;

    setBuildingShip(true);
    setFeedback(null);
    try {
      const result = await fleetApi.build(token, selectedClass, shipName);
      setFeedback({ message: result.message, isError: false });
      setNewShipName("");
      setSelectedClass(null);
      await refreshFleetData(["ships"]);
    } catch (error) {
      console.error("Error building ship:", error);
      setFeedback({ message: getErrorMessage(error), isError: true });
    } finally {
      setBuildingShip(false);
    }
  };

  const handleMoveShip = async () => {
    const destX = Number(moveDestX);
    const destY = Number(moveDestY);
    if (!token || !selectedShip || !Number.isFinite(destX) || !Number.isFinite(destY)) {
      return;
    }

    setMovingShip(true);
    setFeedback(null);
    try {
      const result = await fleetApi.move(token, selectedShip.id, destX, destY);
      setFeedback({ message: result.message, isError: false });
      setMoveDestX("");
      setMoveDestY("");
      await refreshFleetData(["ships"]);
    } catch (error) {
      console.error("Error moving ship:", error);
      setFeedback({ message: getErrorMessage(error), isError: true });
    } finally {
      setMovingShip(false);
    }
  };

  const handleScan = async () => {
    if (!token) return;

    setScanActive(true);
    setFeedback(null);
    try {
      const result = await fleetApi.nearby(token);
      setNearbyPlayers(result.nearbyPlayers);
    } catch (error) {
      console.error("Error scanning nearby players:", error);
      setFeedback({ message: getErrorMessage(error), isError: true });
    } finally {
      setScanActive(false);
    }
  };

  const getThreatLevel = (
    distance: number,
  ): { level: string; color: string } => {
    if (distance < 20) return { level: "EXTREME", color: "#ff6b6b" };
    if (distance < 50) return { level: "HIGH", color: "#ffa94d" };
    if (distance < 100) return { level: "MEDIUM", color: "#51cf66" };
    return { level: "LOW", color: "#20c997" };
  };

  const stats = useMemo(
    () =>
      ships.reduce(
        (total, ship) => ({
          totalAttack: total.totalAttack + ship.attack,
          totalDefense: total.totalDefense + ship.defense,
          totalShield: total.totalShield + ship.shield,
        }),
        { totalAttack: 0, totalDefense: 0, totalShield: 0 },
      ),
    [ships],
  );

  return (
    <div className="fleet-management">
      <div className="fleet-management__header">
        <div className="fleet-management__title">⚔️ Fleet Command Center</div>
        <div className="fleet-management__quick-stats">
          <div className="fleet-management__stat">
            <span className="fleet-management__stat-label">Ships:</span>
            <span className="fleet-management__stat-value">{ships.length}</span>
          </div>
          <div className="fleet-management__stat">
            <span className="fleet-management__stat-label">Atk:</span>
            <span className="fleet-management__stat-value">
              {stats.totalAttack.toLocaleString()}
            </span>
          </div>
          <div className="fleet-management__stat">
            <span className="fleet-management__stat-label">Def:</span>
            <span className="fleet-management__stat-value">
              {stats.totalDefense.toLocaleString()}
            </span>
          </div>
          <div className="fleet-management__stat">
            <span className="fleet-management__stat-label">Shld:</span>
            <span className="fleet-management__stat-value">
              {stats.totalShield.toLocaleString()}
            </span>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`fleet-management__feedback${feedback.isError ? " fleet-management__feedback--error" : ""}`}
          role="status"
          aria-live="polite"
        >
          {feedback.message}
        </div>
      )}

      <div className="fleet-management__grid">
        <div className="fleet-management__left">
          <div className="fleet-management__panel">
            <div className="fleet-management__panel-title">
              Fleet ({ships.length})
            </div>
            <div className="fleet-management__fleet-list">
              {ships.length === 0 ? (
                <div className="fleet-management__empty">No ships</div>
              ) : (
                ships.map((ship) => (
                  <button
                    key={ship.id}
                    type="button"
                    className={`fleet-management__ship-compact ${selectedShip?.id === ship.id ? "active" : ""}`}
                    onClick={() => setSelectedShip(ship)}
                    aria-pressed={selectedShip?.id === ship.id}
                  >
                    <span className="fleet-management__ship-row">
                      <span className="fleet-management__ship-name">
                        {ship.name}
                      </span>
                      <span
                        className={`fleet-management__ship-status-badge status-${ship.status}`}
                      >
                        {ship.status.charAt(0).toUpperCase()}
                      </span>
                    </span>
                    <span className="fleet-management__ship-bars">
                      <span className="fleet-management__bar">
                        <span
                          className="fleet-management__bar-fill"
                          style={{
                            width: `${getPercentage(ship.hp, ship.hp_max)}%`,
                            background: "#51cf66",
                          }}
                        />
                      </span>
                      <span className="fleet-management__bar">
                        <span
                          className="fleet-management__bar-fill"
                          style={{
                            width: `${getPercentage(ship.shield, ship.shield_max)}%`,
                            background: "#20c997",
                          }}
                        />
                      </span>
                    </span>
                    <span className="fleet-management__ship-mini-stats">
                      <span>{ship.attack}⚔️</span>
                      <span>{ship.defense}🛡️</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="fleet-management__panel">
            <div className="fleet-management__panel-title">Actions</div>
            <div className="fleet-management__action-buttons">
              <button
                className="fleet-management__action-btn"
                onClick={() => setActiveTab("builder")}
              >
                🔧 Build
              </button>
              <button
                className="fleet-management__action-btn"
                onClick={() => setActiveTab("scanner")}
              >
                🔍 Scan
              </button>
              <button
                className="fleet-management__action-btn"
                onClick={() => setActiveTab("engagements")}
              >
                💥 Battle
              </button>
              <button
                className="fleet-management__action-btn"
                onClick={() => setActiveTab("mining")}
              >
                ⛏️ Mining
              </button>
            </div>
          </div>
        </div>

        <div className="fleet-management__center">
          <div className="fleet-management__panel fleet-management__scanner-panel">
            <div className="fleet-management__panel-title">
              🔍 Tactical Scanner
              {scanActive && (
                <span className="fleet-management__scanning">● SCANNING</span>
              )}
            </div>
            <button
              className="fleet-management__scan-btn"
              onClick={handleScan}
              disabled={scanActive}
            >
              {scanActive ? "SCANNING..." : "INITIATE SCAN"}
            </button>

            {nearbyPlayers.length > 0 ? (
              <div className="fleet-management__targets-compact">
                {nearbyPlayers.slice(0, 5).map((target) => {
                  const threat = getThreatLevel(target.distance);
                  return (
                    <div
                      key={target.id}
                      className="fleet-management__target-mini"
                      style={{ borderLeftColor: threat.color }}
                    >
                      <div className="fleet-management__target-mini-header">
                        <span className="fleet-management__target-mini-name">
                          {target.username}
                        </span>
                        <span
                          className="fleet-management__threat-badge"
                          style={{ color: threat.color }}
                        >
                          {threat.level}
                        </span>
                      </div>
                      <div className="fleet-management__target-mini-info">
                        <span>{target.distance.toFixed(1)}u</span>
                        <span>{target.ship_count} ships</span>
                      </div>
                      <button className="fleet-management__engage-btn">
                        ENGAGE
                      </button>
                    </div>
                  );
                })}
                {nearbyPlayers.length > 5 && (
                  <div className="fleet-management__targets-more">
                    +{nearbyPlayers.length - 5} more
                  </div>
                )}
              </div>
            ) : (
              <div className="fleet-management__empty">No targets</div>
            )}
          </div>

          {selectedShip && (
            <div className="fleet-management__panel">
              <div className="fleet-management__panel-title">
                📊 {selectedShip.name}
              </div>
              <div className="fleet-management__ship-details-compact">
                <div className="fleet-management__detail-row">
                  <span>Class:</span>
                  <span>{selectedShip.class_name ?? "Unknown"}</span>
                </div>
                {selectedShip.mining_tool && (
                  <div className="fleet-management__detail-row">
                    <span>Mining tool:</span>
                    <span>{selectedShip.mining_tool === "laser_cutter" ? "Laser cutter" : selectedShip.mining_tool}</span>
                  </div>
                )}
                <div className="fleet-management__detail-row">
                  <span>Position:</span>
                  <span>
                    ({selectedShip.location_x.toFixed(0)},{" "}
                    {selectedShip.location_y.toFixed(0)})
                  </span>
                </div>
                <div className="fleet-management__detail-bar-row">
                  <div className="fleet-management__detail-label">Hull</div>
                  <div className="fleet-management__detail-bar">
                    <div
                      className="fleet-management__detail-bar-fill"
                      style={{
                        width: `${getPercentage(selectedShip.hp, selectedShip.hp_max)}%`,
                      }}
                    />
                  </div>
                  <span>
                    {Math.round(
                      getPercentage(selectedShip.hp, selectedShip.hp_max),
                    )}
                    %
                  </span>
                </div>
                <div className="fleet-management__detail-bar-row">
                  <div className="fleet-management__detail-label">Shield</div>
                  <div className="fleet-management__detail-bar">
                    <div
                      className="fleet-management__detail-bar-fill"
                      style={{
                        width: `${getPercentage(selectedShip.shield, selectedShip.shield_max)}%`,
                        background: "#20c997",
                      }}
                    />
                  </div>
                  <span>
                    {Math.round(
                      getPercentage(
                        selectedShip.shield,
                        selectedShip.shield_max,
                      ),
                    )}
                    %
                  </span>
                </div>

                <div className="fleet-management__deploy-section">
                  <div className="fleet-management__panel-subtitle">Deploy</div>
                  <input
                    type="number"
                    placeholder="X"
                    value={moveDestX}
                    onChange={(event) => setMoveDestX(event.target.value)}
                    className="fleet-management__input-compact"
                  />
                  <input
                    type="number"
                    placeholder="Y"
                    value={moveDestY}
                    onChange={(event) => setMoveDestY(event.target.value)}
                    className="fleet-management__input-compact"
                  />
                  <button
                    onClick={handleMoveShip}
                    className="fleet-management__deploy-btn"
                    disabled={
                      movingShip ||
                      moveDestX === "" ||
                      moveDestY === "" ||
                      !Number.isFinite(Number(moveDestX)) ||
                      !Number.isFinite(Number(moveDestY))
                    }
                  >
                    {movingShip ? "Sending..." : "Send"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="fleet-management__right">
          {activeTab === "mining" && (
            <div className="fleet-management__panel fleet-management__mining-panel">
              <div className="fleet-management__panel-title">⛏️ Homeworld Mining</div>
              {mining ? (
                <>
                  <div className="fleet-management__detail-row">
                    <span>Planet:</span>
                    <strong>{mining.planetName}</strong>
                  </div>
                  <div className="fleet-management__detail-row">
                    <span>Ore:</span>
                    <strong>{mining.resource} Ore</strong>
                  </div>
                  <div className="fleet-management__detail-row">
                    <span>Workers:</span>
                    <strong>{mining.workersAssigned} / {mining.workersAvailable} assigned</strong>
                  </div>
                  <div className="fleet-management__detail-row">
                    <span>Mined:</span>
                    <strong>{mining.oreMined.toLocaleString()} {mining.resource} Ore</strong>
                  </div>
                  <div className="fleet-management__detail-row">
                    <span>Production:</span>
                    <strong>{mining.orePerCycle} ore / {mining.cycleSeconds}s</strong>
                  </div>
                  <label className="fleet-management__worker-label" htmlFor="homeworld-mining-workers">
                    Workers to assign (up to {mining.workersAvailable})
                  </label>
                  <input
                    id="homeworld-mining-workers"
                    className="fleet-management__input-compact"
                    type="number"
                    min="0"
                    max={mining.workersAvailable}
                    step="1"
                    value={workerAssignment}
                    onChange={(event) => setWorkerAssignment(event.target.value)}
                  />
                  <button
                    type="button"
                    className="fleet-management__assign-workers-btn"
                    disabled={updatingWorkers || (!mining.cutterAvailable && Number(workerAssignment) > mining.workersAssigned)}
                    onClick={handleWorkerAssignment}
                  >
                    {updatingWorkers ? "ASSIGNING..." : "ASSIGN WORKERS"}
                  </button>
                  {!mining.cutterAvailable && (
                    <p className="fleet-management__mining-warning">
                      Dock the starting Frigate with its laser cutter at this planet to begin production.
                    </p>
                  )}
                  <p className="fleet-management__mining-note">
                    Each assigned worker produces 1 ore every 10 game-seconds. Workers can be unassigned at any time.
                  </p>
                </>
              ) : (
                <div className="fleet-management__empty">Loading homeworld mining status...</div>
              )}
            </div>
          )}

          {activeTab === "builder" && (
            <div className="fleet-management__panel">
              <div className="fleet-management__panel-title">🔧 Build Ship</div>
              <input
                type="text"
                value={newShipName}
                onChange={(event) => setNewShipName(event.target.value)}
                placeholder="Name"
                className="fleet-management__input-compact"
              />
              <div className="fleet-management__classes-compact">
                {shipClasses.slice(0, 4).map((shipClass) => (
                  <button
                    key={shipClass.id}
                    type="button"
                    className={`fleet-management__class-mini ${selectedClass === shipClass.id ? "active" : ""}`}
                    onClick={() => setSelectedClass(shipClass.id)}
                    aria-pressed={selectedClass === shipClass.id}
                  >
                    <div>{shipClass.class_name}</div>
                    <div className="fleet-management__class-mini-cost">
                      {(shipClass.build_cost / 1000).toFixed(0)}k
                    </div>
                  </button>
                ))}
              </div>
              <button
                onClick={handleBuildShip}
                disabled={
                  selectedClass === null || !newShipName.trim() || buildingShip
                }
                className="fleet-management__build-btn"
              >
                {buildingShip ? "BUILDING..." : "BUILD SHIP"}
              </button>
            </div>
          )}

          {activeTab === "engagements" && (
            <div className="fleet-management__panel">
              <div className="fleet-management__panel-title">
                💥 Engagements ({engagements.length})
              </div>
              {engagements.length === 0 ? (
                <div className="fleet-management__empty">No active battles</div>
              ) : (
                <div className="fleet-management__engagements-compact">
                  {engagements.map((engagement) => (
                    <div
                      key={engagement.id}
                      className="fleet-management__engagement-mini"
                    >
                      <div className="fleet-management__engagement-row">
                        <span className="fleet-management__engagement-name">
                          {engagement.attacker_name}
                        </span>
                        <span className="fleet-management__vs">VS</span>
                        <span className="fleet-management__engagement-name">
                          {engagement.defender_name}
                        </span>
                      </div>
                      <div className="fleet-management__engagement-status-mini">
                        {engagement.status}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab !== "builder" && activeTab !== "engagements" && activeTab !== "mining" && (
            <div className="fleet-management__panel">
              <div className="fleet-management__panel-title">
                ⚔️ Formations ({fleets.length})
              </div>
              {fleets.length === 0 ? (
                <div className="fleet-management__empty">No fleets</div>
              ) : (
                <div className="fleet-management__fleets-compact">
                  {fleets.map((fleet) => (
                    <div
                      key={fleet.id}
                      className="fleet-management__fleet-mini"
                    >
                      <div className="fleet-management__fleet-mini-name">
                        {fleet.fleet_name}
                      </div>
                      <div className="fleet-management__fleet-mini-info">
                        <span>{fleet.formation}</span>
                        <span>🚀 {fleet.ship_count}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
