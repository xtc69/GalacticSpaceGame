import { useEffect, useRef, useState } from "react";
import type { Ship, ShipMovement } from "../api/client";
import { mapPosition, type MapViewport } from "./mapViewport";
import { formatTravelRemaining, getShipProgress, getTravelRemainingSeconds } from "./shipMap";

interface Point { x: number; y: number }

export function ShipFuelBar({ ship, isActive }: { ship: Ship; isActive: boolean }) {
  const [now, setNow] = useState(() => performance.now());
  const movement = ship.status === "moving" ? ship.movement : null;
  useEffect(() => {
    setNow(performance.now());
    if (!isActive || !movement) return;
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [movement, isActive]);
  const progress = movement
    ? Math.min(1, Math.max(0, (movement.elapsedGameSeconds + Math.max(0, now - movement.sampledAt) / 1000 * movement.timeMultiplier) / movement.durationGameSeconds))
    : 0;
  const pendingFuel = movement ? Math.max(0, Math.floor(movement.fuelTotal * progress) - movement.fuelConsumed) : 0;
  const fuel = Math.max(0, ship.fuel - pendingFuel);
  return <span className="ship-fuel">
    <span>Fuel {fuel} / {ship.fuelCapacity}{movement ? " est." : ""}</span>
    <span className="ship-fuel__track" role="meter" aria-label={`${ship.name} fuel${movement ? " estimate" : ""}`}
      aria-valuemin={0} aria-valuemax={ship.fuelCapacity} aria-valuenow={fuel}>
      <span style={{ width: `${ship.fuelCapacity > 0 ? Math.min(100, fuel / ship.fuelCapacity * 100) : 0}%` }} />
    </span>
  </span>;
}

export function TravelEta({ movement, isActive }: { movement: ShipMovement; isActive: boolean }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    setNow(performance.now());
    if (!isActive) return;
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [movement, isActive]);
  const remaining = getTravelRemainingSeconds(movement, now);
  return <span>{remaining > 0 ? `ETA ${formatTravelRemaining(remaining)} real time` : "Awaiting server arrival"}</span>;
}

export function ShipMapMarker({ ship, route, viewport, isActive, selected, destinationLabel }: {
  ship: Ship;
  route: { from: Point; to: Point; movement: ShipMovement | null };
  viewport: MapViewport;
  isActive: boolean;
  selected: boolean;
  destinationLabel: string;
}) {
  const markerRef = useRef<HTMLDivElement>(null);
  const { from, to, movement } = route;

  useEffect(() => {
    let frame = 0;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const update = (now: number) => {
      const progress = movement ? getShipProgress(movement, now) : 0;
      if (markerRef.current) {
        markerRef.current.style.left = `${mapPosition(from.x + (to.x - from.x) * progress, viewport.zoom, viewport.x)}%`;
        markerRef.current.style.top = `${mapPosition(from.y + (to.y - from.y) * progress, viewport.zoom, viewport.y)}%`;
      }
      if (movement && isActive && !reducedMotion && progress < 0.99) {
        frame = window.requestAnimationFrame(update);
      }
    };
    update(performance.now());
    return () => window.cancelAnimationFrame(frame);
  }, [from.x, from.y, to.x, to.y, movement, viewport, isActive]);

  return <>
    {movement && (from.x !== to.x || from.y !== to.y) && <svg
      className={`ship-route${selected ? " ship-route--selected" : ""}`}
      aria-label={`${ship.name} route from ${ship.location} to ${destinationLabel}`}
    >
      <line
        x1={`${mapPosition(from.x, viewport.zoom, viewport.x)}%`}
        y1={`${mapPosition(from.y, viewport.zoom, viewport.y)}%`}
        x2={`${mapPosition(to.x, viewport.zoom, viewport.x)}%`}
        y2={`${mapPosition(to.y, viewport.zoom, viewport.y)}%`}
      />
      <circle cx={`${mapPosition(from.x, viewport.zoom, viewport.x)}%`} cy={`${mapPosition(from.y, viewport.zoom, viewport.y)}%`} r="4" />
      <circle cx={`${mapPosition(to.x, viewport.zoom, viewport.x)}%`} cy={`${mapPosition(to.y, viewport.zoom, viewport.y)}%`} r="4" />
    </svg>}
    <div ref={markerRef} className="ship-marker" aria-label={`${ship.name}, ${movement ? `in transit to ${destinationLabel}` : "at planet"}`}>
      <span className="ship-marker__icon" aria-hidden="true">▲</span>
      <span>{ship.name}{movement && <small>To {destinationLabel} · <TravelEta movement={movement} isActive={isActive} /></small>}</span>
    </div>
  </>;
}
