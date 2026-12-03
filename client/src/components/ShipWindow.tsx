import { useState } from "react";
import { fleetApi, type Ship } from "../api/client";
import { PinButton } from "./PinButton";
import { ShipFuelBar, TravelEta } from "./ShipMapMarker";
import { useEscapeWindow } from "./escapeWindows";
import { usePinnedWindow } from "./windowLayout";
import "./ShipWindow.css";

function getSlots(ship: Ship) {
  return [
    { label: "Mining hardpoint", item: ship.miningTool === "laser_cutter" ? "Laser cutter" : null },
    { label: "Scanner / tracking", item: null },
    { label: "Utility", item: null },
    { label: "Weapon hardpoint", item: null },
    { label: "Support systems", item: null },
  ];
}

export function ShipWindow({ ship, token, onFleetUpdated, isActive, onClose, onLocate }: { ship: Ship; token: string | null; onFleetUpdated: () => Promise<void>; isActive: boolean; onClose: () => void; onLocate: () => void }) {
  const [pinned, togglePin] = usePinnedWindow("shipWindow");
  const [refitError, setRefitError] = useState<string | null>(null);
  const [refitting, setRefitting] = useState(false);
  useEscapeWindow(!pinned, 36, onClose);
  const hullPercent = ship.hpMax > 0 ? Math.round((ship.hp / ship.hpMax) * 100) : 0;
  const refit = async (equipped: boolean, itemId?: string) => {
    if (!token || refitting) return;
    setRefitting(true);
    setRefitError(null);
    try {
      await fleetApi.equipMiningTool(token, ship.id, equipped, itemId);
      await onFleetUpdated();
    } catch (error) {
      console.error("Failed to refit ship:", error);
      setRefitError(error instanceof Error ? error.message : "Unable to refit ship.");
    } finally {
      setRefitting(false);
    }
  };
  return (
    <aside className="ship-window" role="dialog" aria-label={`${ship.name} ship window`}>
      <header className="ship-window__header">
        <div>
          <strong>{ship.name}</strong>
          <small>{ship.designName ?? ship.className ?? "Unclassified hull"} · {ship.status}</small>
        </div>
        <div className="ship-window__actions">
          <button type="button" className="ship-window__locate" onClick={onLocate}>Locate</button>
          <PinButton label="ship window" pinned={pinned} onToggle={togglePin} />
          <button type="button" aria-label="Close ship window" onClick={onClose}>×</button>
        </div>
      </header>
      <div className="ship-window__body">
      <section aria-label="Ship loadout" className="ship-window__loadout">
        <div className="ship-window__slots ship-window__slots--left">
          {getSlots(ship).slice(0, 3).map((slot, index) => (
            <div key={slot.label} className={slot.item ? "ship-window__slot ship-window__slot--filled" : "ship-window__slot"}
              draggable={index === 0 && Boolean(slot.item) && !refitting}
              onDragStart={(event) => {
                if (index === 0 && slot.item) event.dataTransfer.setData("application/x-space-ship-cutter", ship.id);
              }}
              onDragOver={(event) => {
                if (index === 0 && event.dataTransfer.types.includes("application/x-space-inventory-item")) event.preventDefault();
              }}
              onDrop={(event) => {
                if (index !== 0) return;
                const itemId = event.dataTransfer.getData("application/x-space-inventory-item");
                if (itemId) { event.preventDefault(); void refit(true, itemId); }
              }}>
              <span>Slot {index + 1}</span>
              <strong>{slot.item ?? "Empty"}</strong>
              <small>{slot.label}</small>
              {index === 0 && slot.item && <button type="button" disabled={refitting} onClick={() => void refit(false)}>Move to inventory</button>}
            </div>
          ))}
        </div>
        <div className="ship-window__ship" aria-label={`${ship.className ?? "Frigate"} ship schematic`}>
          <svg viewBox="0 0 180 260" role="img" aria-label="Top-down frigate schematic">
            <defs>
              <linearGradient id="ship-hull-gradient" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0" stopColor="#c7e9e9" />
                <stop offset="0.5" stopColor="#4a8d98" />
                <stop offset="1" stopColor="#183a4a" />
              </linearGradient>
              <linearGradient id="ship-engine-gradient" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="#f2c477" stopOpacity=".9" />
                <stop offset="1" stopColor="#f2c477" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d="M75 211 L61 248 L81 231 L90 258 L99 231 L119 248 L105 211Z" fill="url(#ship-engine-gradient)" />
            <path d="M90 13 L119 55 L145 111 L131 180 L109 220 L71 220 L49 180 L35 111 L61 55Z" fill="url(#ship-hull-gradient)" stroke="#a8e7e5" strokeWidth="2" />
            <path d="M90 31 L103 80 L112 145 L99 197 L90 208 L81 197 L68 145 L77 80Z" fill="#102b3a" stroke="#73d3d0" strokeWidth="1.5" />
            <path d="M58 90 L24 129 L48 137 M122 90 L156 129 L132 137" fill="#1d5360" stroke="#73d3d0" strokeWidth="2" />
            <path d="M90 47 L95 73 L85 73Z M90 91 L90 177" fill="none" stroke="#f2c477" strokeWidth="2" />
            <circle cx="90" cy="112" r="8" fill="#73d3d0" fillOpacity=".25" stroke="#9be5df" />
            <path d="M72 185h36 M76 195h28" stroke="#73d3d0" strokeOpacity=".65" />
          </svg>
          <span>{ship.className ?? "Frigate"}</span>
          <small>{ship.lengthM != null && ship.beamM != null ? `${ship.lengthM} × ${ship.beamM} m` : "TACTICAL OVERVIEW"}</small>
        </div>
        <div className="ship-window__slots ship-window__slots--right">
          {getSlots(ship).slice(3).map((slot, index) => (
            <div key={slot.label} className={slot.item ? "ship-window__slot ship-window__slot--filled" : "ship-window__slot"}>
              <span>Slot {index + 4}</span>
              <strong>{slot.item ?? "Empty"}</strong>
              <small>{slot.label}</small>
            </div>
          ))}
        </div>
      </section>
      <section className="ship-window__stats" aria-label="Ship details">
        <div><span>Location</span><strong>{ship.location}</strong></div>
        <div><span>Hull</span><strong>{ship.hp.toLocaleString()} / {ship.hpMax.toLocaleString()} ({hullPercent}%)</strong></div>
        <div><span>Shield</span><strong>{ship.shield.toLocaleString()}</strong></div>
        <div><span>Speed</span><strong>{ship.speedRating?.toLocaleString() ?? "--"}</strong></div>
        <div><span>Tracking</span><strong>Lv 1 · base</strong></div>
        <div><span>Scan level</span><strong>Lv 1 · base</strong></div>
        <div><span>Attack / Defense</span><strong>{ship.attack ?? "--"} / {ship.defense ?? "--"}</strong></div>
        <div><span>Cargo</span><strong>{ship.cargoCapacity?.toLocaleString() ?? "--"}</strong></div>
        <div><span>Crew</span><strong>{ship.crewCount?.toLocaleString() ?? "--"}</strong></div>
        {ship.lengthM != null && ship.beamM != null && <div><span>Size</span><strong>{ship.lengthM} × {ship.beamM} m</strong></div>}
        {ship.status === "moving" && ship.movement && <div><span>Arrival</span><strong><TravelEta movement={ship.movement} isActive={isActive} /></strong></div>}
        <div className="ship-window__fuel"><span>Fuel</span><ShipFuelBar ship={ship} isActive={isActive} /></div>
      </section>
      </div>
      {refitError && <p className="ship-window__error" role="alert">{refitError}</p>}
    </aside>
  );
}
