import type { Ship } from "../api/client";
import { StatBar } from "./StatBar";
import "./FleetDetail.css";

interface FleetDetailProps {
  ship: Ship | null;
  ships: Ship[];
  selectedShipId: string | null;
  onSelectShip: (id: string) => void;
}

export function FleetDetail({ ship, ships, selectedShipId, onSelectShip }: FleetDetailProps) {
  if (!ship) {
    return <div className="fleet-detail fleet-detail--empty">Select a ship to view its stats.</div>;
  }

  return (
    <div className="fleet-detail">
      <div className="fleet-detail__header">
        <h2>{ship.name}</h2>
        <span className={`fleet-detail__status fleet-detail__status--${ship.status}`}>{ship.status}</span>
      </div>
      <div className="fleet-detail__location">Location: {ship.location}</div>

      <StatBar
        variant="hp"
        leftLabel="Hull"
        leftValue={ship.hp.toLocaleString()}
        rightLabel="Max"
        rightValue={ship.hpMax.toLocaleString()}
        percent={(ship.hp / ship.hpMax) * 100}
      />
      <StatBar
        variant="shield"
        leftLabel="Shield"
        leftValue={ship.shield.toLocaleString()}
        rightLabel="Cap"
        rightValue={Math.round(ship.shield * 1.4).toLocaleString()}
        percent={(ship.shield / (ship.shield * 1.4)) * 100}
      />

      <section className="fleet-detail__loadout" aria-label="Ship equipment and combat stats">
        <div className="fleet-detail__loadout-heading">
          <strong>Vessel loadout</strong>
          <span>{ship.className ?? "Unclassified hull"}</span>
        </div>
        <div className="fleet-detail__equipment-slot">
          <span>MINING HARDPOINT</span>
          <strong>{ship.miningTool === "laser_cutter" ? "Laser cutter" : "Empty slot"}</strong>
        </div>
        <div className="fleet-detail__attributes">
          <div><span>Attack</span><strong>{ship.attack?.toLocaleString() ?? "--"}</strong></div>
          <div><span>Defense</span><strong>{ship.defense?.toLocaleString() ?? "--"}</strong></div>
          <div><span>Cargo</span><strong>{ship.cargoCapacity?.toLocaleString() ?? "--"}</strong></div>
          <div><span>Speed</span><strong>{ship.speedRating?.toLocaleString() ?? "--"}</strong></div>
          <div><span>Crew capacity</span><strong>{ship.crewCount?.toLocaleString() ?? "--"}</strong></div>
          <div><span>Fuel</span><strong>{ship.fuel.toLocaleString()} / {ship.fuelCapacity.toLocaleString()}</strong></div>
        </div>
      </section>

      <section className="fleet-detail__roster" aria-label="Fleet roster">
        <div className="fleet-detail__roster-heading">
          <strong>Docked &amp; active ships</strong>
          <span>{ships.length}</span>
        </div>
        <div className="fleet-detail__roster-list">
          {ships.map((fleetShip) => (
            <button
              key={fleetShip.id}
              type="button"
              className={fleetShip.id === selectedShipId ? "fleet-detail__roster-item fleet-detail__roster-item--active" : "fleet-detail__roster-item"}
              onClick={() => onSelectShip(fleetShip.id)}
            >
              <span><strong>{fleetShip.name}</strong><small>{fleetShip.status}</small></span>
              <small>{fleetShip.location}</small>
            </button>
          ))}
        </div>
      </section>

      <div className="fleet-detail__actions">
        <button className="fleet-detail__btn fleet-detail__btn--attack">Engage Target</button>
        <button className="fleet-detail__btn">Recall to Base</button>
      </div>
    </div>
  );
}
