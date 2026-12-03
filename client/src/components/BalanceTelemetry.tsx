import { useEffect, useMemo, useState } from "react";
import { api, fleetApi, type HomeworldMiningStatus, type MarketEntry, type Ship, type ShipDesign } from "../api/client";
import { useAuth } from "../context/AuthContext";
import "./BalanceTelemetry.css";

interface BalanceTelemetryProps {
  market: MarketEntry[];
  ships: Ship[];
  active?: boolean;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

export function BalanceTelemetry({ market, ships, active = true }: BalanceTelemetryProps) {
  const { token } = useAuth();
  const [mining, setMining] = useState<HomeworldMiningStatus | null>(null);
  const [designs, setDesigns] = useState<ShipDesign[]>([]);
  const [miningError, setMiningError] = useState<string | null>(null);
  const [designsError, setDesignsError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  useEffect(() => {
    if (!token || !active) return;
    let mounted = true;
    const refresh = async () => {
      const [miningResult, designsResult] = await Promise.allSettled([
        api.mining(token),
        fleetApi.designs(token),
      ]);
      if (!mounted) return;
      let receivedData = false;
      if (miningResult.status === "fulfilled") {
        setMining(miningResult.value);
        setMiningError(null);
        receivedData = true;
      } else {
        console.error("Failed to refresh balance telemetry mining data:", miningResult.reason);
        setMiningError(getErrorMessage(miningResult.reason));
      }
      if (designsResult.status === "fulfilled") {
        setDesigns(designsResult.value.designs);
        setDesignsError(null);
        receivedData = true;
      } else {
        console.error("Failed to refresh balance telemetry ship designs:", designsResult.reason);
        setDesignsError(getErrorMessage(designsResult.reason));
      }
      if (receivedData) setUpdatedAt(Date.now());
    };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 15_000);
    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, [active, token]);

  const marketSummary = useMemo(() => {
    if (market.length === 0) return null;
    return {
      averagePrice: market.reduce((total, entry) => total + entry.price, 0) / market.length,
      rising: market.filter((entry) => entry.change > 0).length,
      falling: market.filter((entry) => entry.change < 0).length,
      supply: market.reduce<Record<string, number>>((counts, entry) => {
        const key = entry.supply || "Unknown";
        counts[key] = (counts[key] ?? 0) + 1;
        return counts;
      }, {}),
    };
  }, [market]);

  const miningPerGameHour = mining?.cutterAvailable && mining.cycleSeconds > 0
    ? mining.orePerCycle * 3600 / mining.cycleSeconds
    : 0;
  const customShips = ships.filter((ship) => ship.designId);
  const movingShips = ships.filter((ship) => ship.status === "moving").length;
  const averageDesignCost = designs.length
    ? designs.reduce((sum, design) => sum + Number(design.build_cost), 0) / designs.length
    : 0;
  const averagePoints = designs.length
    ? designs.reduce((sum, design) => sum + design.points_used, 0) / designs.length
    : 0;

  return (
    <section className="balance-telemetry" aria-label="Game balance telemetry">
      <header className="balance-telemetry__header">
        <div>
          <span>Command System / Balance instruments</span>
          <h2>Game telemetry</h2>
          <p>Current account-level indicators for mining, market conditions, fleet movement, and custom design tradeoffs.</p>
        </div>
        <small>{updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString()}` : "Loading telemetry…"}</small>
      </header>
      <div className="balance-telemetry__sections">
        <section className="balance-telemetry__section">
          <div className="balance-telemetry__section-title"><h3>Mining flow</h3><span>Homeworld</span></div>
          {miningError && <p className="balance-telemetry__error" role="alert">Mining data unavailable: {miningError}</p>}
          {mining ? (
            <>
              <div className="balance-telemetry__metrics">
                <article><span>Cumulative ore mined</span><strong>{mining.oreMined.toLocaleString()}</strong><small>{mining.resource} · {mining.planetName}</small></article>
                <article><span>Mining ship</span><strong>{mining.cutterAvailable ? "Docked" : "Not docked"}</strong><small>{mining.cutterAvailable ? "Laser cutter online · production active" : "No docked cutter · production paused"}</small></article>
                <article><span>Ore per cycle</span><strong>{mining.cutterAvailable ? mining.orePerCycle.toLocaleString() : "0"}</strong><small>Every {mining.cycleSeconds} game seconds</small></article>
                <article><span>Estimated hourly output</span><strong>{miningPerGameHour.toLocaleString()}</strong><small>Ore per game hour at current assignment</small></article>
              </div>
              <p className="balance-telemetry__note">Cumulative ore is persisted. Hourly output is a projection from the mining ship’s cycle rate and assumes the cutter remains docked.</p>
            </>
          ) : !miningError && <p className="balance-telemetry__muted">Loading mining counters…</p>}
        </section>

        <section className="balance-telemetry__section">
          <div className="balance-telemetry__section-title"><h3>Market pulse</h3><span>Latest server quotes</span></div>
          {marketSummary ? (
            <>
              <div className="balance-telemetry__metrics balance-telemetry__metrics--market">
                <article><span>Tracked resources</span><strong>{market.length}</strong><small>Current market feed</small></article>
                <article><span>Mean quote</span><strong>{marketSummary.averagePrice.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong><small>Average listed price</small></article>
                <article><span>Price direction</span><strong>{marketSummary.rising} rising / {marketSummary.falling} falling</strong><small>Change from latest tick</small></article>
                <article><span>Supply mix</span><strong>{Object.entries(marketSummary.supply).map(([supply, count]) => `${supply} ${count}`).join(" · ")}</strong><small>Resources grouped by supply band</small></article>
              </div>
              <div className="balance-telemetry__table-wrap">
                <table>
                  <thead><tr><th>Resource</th><th>Supply</th><th>Price</th><th>Tick change</th></tr></thead>
                  <tbody>
                    {market.map((entry) => (
                      <tr key={entry.resource}>
                        <td>{entry.resource}</td><td>{entry.supply}</td>
                        <td>{entry.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                        <td className={entry.change > 0 ? "balance-telemetry__positive" : entry.change < 0 ? "balance-telemetry__negative" : ""}>
                          {entry.change > 0 ? "+" : ""}{entry.change.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="balance-telemetry__note">Prices and tick changes show the latest market update only. Historical price charts are not available yet.</p>
            </>
          ) : <p className="balance-telemetry__muted">Market quotes are not available yet.</p>}
        </section>

        <section className="balance-telemetry__section">
          <div className="balance-telemetry__section-title"><h3>Ship design &amp; fleet balance</h3><span>{ships.length} ships · {designs.length} blueprints</span></div>
          {designsError && <p className="balance-telemetry__error" role="alert">Blueprint data unavailable: {designsError}</p>}
          <div className="balance-telemetry__metrics">
            <article><span>Custom-built ships</span><strong>{customShips.length} / {ships.length}</strong><small>{movingShips} ships currently moving</small></article>
            <article><span>Avg. blueprint cost</span><strong>{averageDesignCost.toLocaleString(undefined, { maximumFractionDigits: 0 })} cr</strong><small>Across {designs.length} saved blueprints</small></article>
            <article><span>Avg. budget used</span><strong>{designs.length ? `${averagePoints.toFixed(1)} / 30` : "--"}</strong><small>Lower allocation leaves points unused</small></article>
            <article><span>Fleet travel ratings</span><strong>{ships.length ? `${Math.min(...ships.map((ship) => ship.speedRating ?? 10))}–${Math.max(...ships.map((ship) => ship.speedRating ?? 10))}` : "--"}</strong><small>Higher rating reduces server travel time</small></article>
          </div>
          {designs.length > 0 ? (
            <div className="balance-telemetry__table-wrap">
              <table>
                <thead><tr><th>Blueprint</th><th>Hull</th><th>Size</th><th>Used pts</th><th>Attack</th><th>Defense</th><th>Cargo</th><th>Speed</th><th>Cost</th></tr></thead>
                <tbody>
                  {designs.map((design) => (
                    <tr key={design.id}>
                      <td>{design.design_name}</td>
                      <td>{design.class_name}</td>
                      <td>{design.length_m} × {design.beam_m} m</td>
                      <td>{design.points_used}/{design.budget_points}</td>
                      <td>{design.attack.toLocaleString()}</td>
                      <td>{design.defense.toLocaleString()}</td>
                      <td>{design.cargo_capacity.toLocaleString()}</td>
                      <td>{design.speed_rating}</td>
                      <td>{Number(design.build_cost).toLocaleString()} cr</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : !designsError && <p className="balance-telemetry__muted">No saved blueprints to compare. Create one in Ship Designer.</p>}
          <p className="balance-telemetry__note">Blueprints expose tradeoffs for balancing. Fleet totals reflect current ships; telemetry does not imply combat outcomes or mining outside the homeworld.</p>
        </section>
      </div>
    </section>
  );
}
