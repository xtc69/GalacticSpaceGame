import type { HomePlanet, HomeworldMiningStatus, MarketEntry, Player, Ship } from "../api/client";
import "./HomeworldBuild.css";

interface HomeworldBuildProps {
  homePlanet: HomePlanet | null;
  player: Player | null;
  ships: Ship[];
  fleetError: string | null;
  market: MarketEntry[];
  mining: HomeworldMiningStatus | null;
  miningError: string | null;
  onOpenMining: () => void;
}

export const HomeworldBuild = ({
  homePlanet,
  player,
  ships,
  fleetError,
  market,
  mining,
  miningError,
  onOpenMining,
}: HomeworldBuildProps) => {
  const commandCenterLevel = Math.max(1, player?.level ?? 1);
  const experiencePoints = player?.experiencePoints ?? 0;
  const currentLevelXp = 100 * (commandCenterLevel - 1) ** 2;
  const nextLevelXp = 100 * commandCenterLevel ** 2;
  const experiencePercent = Math.min(100, Math.max(0,
    (experiencePoints - currentLevelXp) / (nextLevelXp - currentLevelXp) * 100,
  ));
  const hourlyOre = mining && mining.cutterAvailable && mining.cycleSeconds > 0
    ? mining.orePerCycle * 3600 / mining.cycleSeconds
    : 0;

  return (
    <div className="operations-container">
      <header className="operations-header">
        <div>
          <span className="operations-header__eyebrow">COMMAND SYSTEM / ACCOUNT OVERVIEW</span>
          <h2>{player?.username ?? "Commander"} · Operations</h2>
          <p>Account, fleet, mining, and market status</p>
        </div>
        <div className="operations-header__actions">
          <button type="button" onClick={onOpenMining}>Open planet operations</button>
        </div>
      </header>

      <div className="operations-grid">
        <section className="operations-sheet" aria-labelledby="account-sheet-title">
          <div className="operations-sheet__heading">
            <h3 id="account-sheet-title">01 / Commander</h3>
            <span>{player?.rank ?? "Rank unavailable"}</span>
          </div>
          <table className="operations-sheet__summary">
            <tbody>
              <tr><th scope="row">Homeworld</th><td>{homePlanet?.name ?? "Assigning"}</td><th scope="row">System</th><td>{homePlanet?.galaxyName ?? "--"}</td></tr>
              <tr><th scope="row">Mineral</th><td>{homePlanet?.resource ?? "--"}</td><th scope="row">Security</th><td>{homePlanet ? `${homePlanet.tier} · ${homePlanet.activity}` : "--"}</td></tr>
              <tr><th scope="row">Credits</th><td>{player?.credits.toLocaleString() ?? "--"}</td><th scope="row">Guild</th><td>{player?.guild ?? "--"}</td></tr>
              <tr><th scope="row">Attack</th><td>{player?.stats.attack.toLocaleString() ?? "--"}</td><th scope="row">Defense</th><td>{player?.stats.defense.toLocaleString() ?? "--"}</td></tr>
              <tr><th scope="row">Shield</th><td>{player?.stats.shield.toLocaleString() ?? "--"}</td><th scope="row">Cargo</th><td>{player?.stats.cargo.toLocaleString() ?? "--"}</td></tr>
              <tr><th scope="row">Command center</th><td>Level {player ? commandCenterLevel : "--"}</td><th scope="row">Experience</th><td>{player ? `${experiencePoints.toLocaleString()} XP` : "--"}</td></tr>
            </tbody>
          </table>
          {player && (
            <div className="operations-sheet__progress">
              <span>{Math.max(0, nextLevelXp - experiencePoints).toLocaleString()} XP to level {commandCenterLevel + 1}</span>
              <div role="progressbar" aria-label="Command Center progress to next level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(experiencePercent)}>
                <span style={{ width: `${experiencePercent}%` }} />
              </div>
            </div>
          )}
        </section>

        <section className="operations-sheet" aria-labelledby="mining-sheet-title">
          <div className="operations-sheet__heading">
            <h3 id="mining-sheet-title">02 / Mining</h3>
            <span>Homeworld</span>
          </div>
          {miningError && <p className="operations-sheet__error" role="alert">Mining data unavailable: {miningError}</p>}
          {mining ? (
            <table className="operations-sheet__summary">
              <tbody>
                <tr><th scope="row">Planet</th><td>{mining.planetName}</td><th scope="row">Resource</th><td>{mining.resource}</td></tr>
                <tr><th scope="row">Ore mined</th><td>{mining.oreMined.toLocaleString()}</td><th scope="row">Mining ship</th><td>{mining.cutterAvailable ? "Docked" : "Not docked"}</td></tr>
                <tr><th scope="row">Per cycle</th><td>{mining.cutterAvailable ? mining.orePerCycle.toLocaleString() : "0"} / {mining.cycleSeconds} game sec</td><th scope="row">Est. output</th><td>{hourlyOre.toLocaleString()} / game hour</td></tr>
                <tr><th scope="row">Workers</th><td>{mining.workersAssigned} / {mining.workersAvailable}</td><th scope="row">Production</th><td>{mining.cutterAvailable && mining.orePerCycle > 0 ? "Active" : "Paused"}</td></tr>
              </tbody>
            </table>
          ) : !miningError && <p className="operations-sheet__empty">Loading mining status…</p>}
          <p className="operations-sheet__note">Hourly output is an estimate based on the current cycle rate.</p>
        </section>

        <section className="operations-sheet operations-sheet--wide" aria-labelledby="fleet-sheet-title">
          <div className="operations-sheet__heading">
            <h3 id="fleet-sheet-title">03 / Fleet manifest</h3>
            <span>{ships.length} {ships.length === 1 ? "vessel" : "vessels"}</span>
          </div>
          {fleetError && <p className="operations-sheet__error" role="alert">{fleetError} Displayed data may be out of date.</p>}
          {ships.length > 0 ? (
            <div className="operations-sheet__table-wrap">
              <table className="operations-sheet__data">
                <thead><tr><th scope="col">Vessel</th><th scope="col">Status</th><th scope="col">Location</th><th scope="col">Hull</th><th scope="col">Shield</th><th scope="col">Attack</th><th scope="col">Defense</th><th scope="col">Cargo</th><th scope="col">Mining tool</th></tr></thead>
                <tbody>
                  {ships.map((ship) => (
                    <tr key={ship.id}>
                      <th scope="row">{ship.name}</th>
                      <td>{ship.status}</td>
                      <td>{ship.location}</td>
                      <td>{ship.hp.toLocaleString()} / {ship.hpMax.toLocaleString()}</td>
                      <td>{ship.shield.toLocaleString()}</td>
                      <td>{ship.attack?.toLocaleString() ?? "--"}</td>
                      <td>{ship.defense?.toLocaleString() ?? "--"}</td>
                      <td>{ship.cargoCapacity?.toLocaleString() ?? "--"}</td>
                      <td>{ship.miningTool === "laser_cutter" ? "Laser cutter" : ship.miningTool ?? "None"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="operations-sheet__empty">No ships in your fleet.</p>}
        </section>

        <section className="operations-sheet operations-sheet--wide" aria-labelledby="market-sheet-title">
          <div className="operations-sheet__heading">
            <h3 id="market-sheet-title">04 / Market quotes</h3>
            <span>Latest server tick</span>
          </div>
          {market.length > 0 ? (
            <div className="operations-sheet__table-wrap">
              <table className="operations-sheet__data">
                <thead><tr><th scope="col">Resource</th><th scope="col">Supply</th><th scope="col">Price</th><th scope="col">Tick change</th></tr></thead>
                <tbody>
                  {market.map((entry) => (
                    <tr key={entry.resource}>
                      <th scope="row">{entry.resource}</th><td>{entry.supply}</td>
                      <td>{entry.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                      <td className={entry.change > 0 ? "operations-sheet__positive" : entry.change < 0 ? "operations-sheet__negative" : ""}>{entry.change > 0 ? "+" : ""}{entry.change.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="operations-sheet__empty">Market quotes are not available yet.</p>}
        </section>
      </div>
    </div>
  );
};
