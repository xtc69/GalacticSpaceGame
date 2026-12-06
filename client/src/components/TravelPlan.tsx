import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import type { Ship } from "../api/client";
import { subscribeSocket } from "../api/socket";
import { formatTravelRemaining } from "./shipMap";
import "./TravelPlan.css";

interface Point { x: number; y: number }

// Mirrors the server's travel rules: one game minute per speed-rating point of distance, slow mode doubles time and halves fuel.
export function estimateTravel(distance: number, speedRating: number | undefined, timeMultiplier: number) {
  const rating = Math.max(1, speedRating ?? 10);
  const multiplier = Math.max(1, timeMultiplier);
  const warpMinutes = Math.max(1, Math.ceil(distance / rating));
  return {
    distance: Math.ceil(distance),
    warpSeconds: Math.ceil(warpMinutes * 60 / multiplier),
    slowSeconds: Math.ceil(warpMinutes * 2 * 60 / multiplier),
    warpFuel: Math.ceil(distance),
    slowFuel: Math.ceil(distance * 0.5),
  };
}

interface TravelPlanProps {
  ship: Ship | undefined;
  from: Point | null;
  to: Point;
  destination: string;
}

export function TravelPlan({ ship, from, to, destination }: TravelPlanProps) {
  const [multiplier, setMultiplier] = useState(3);

  useEffect(() => {
    let current: Socket | null = null;
    const onStatus = (status: { timeMultiplier: number }) => {
      if (Number.isFinite(status?.timeMultiplier) && status.timeMultiplier > 0) setMultiplier(status.timeMultiplier);
    };
    const unsubscribe = subscribeSocket((socket) => {
      current?.off("simulation:status", onStatus);
      current = socket;
      if (socket) {
        socket.on("simulation:status", onStatus);
        socket.emit("simulation:status:request");
      }
    });
    return () => {
      current?.off("simulation:status", onStatus);
      unsubscribe();
    };
  }, []);

  if (!ship) return <aside className="travel-plan" aria-label="Travel plan"><strong>Travel plan</strong><small>Select a ship to plan a route.</small></aside>;
  if (ship.status === "moving") {
    return <aside className="travel-plan" aria-label="Travel plan"><strong>Travel plan</strong><small>{ship.name} is already in transit.</small></aside>;
  }
  const distance = from ? Math.hypot(to.x - from.x, to.y - from.y) : null;
  if (distance === null || distance === 0) {
    return <aside className="travel-plan" aria-label="Travel plan"><strong>To {destination}</strong><small>{distance === 0 ? `${ship.name} is already here.` : "Ship position is unknown on this chart."}</small></aside>;
  }
  const plan = estimateTravel(distance, ship.speedRating, multiplier);
  const fuelOk = (fuel: number) => ship.fuel >= fuel;
  return (
    <aside className="travel-plan" aria-label="Travel plan">
      <strong>To {destination}</strong>
      <small>{ship.name} · Engine {ship.speedRating ?? 10} · x{multiplier} game speed</small>
      <dl>
        <div><dt>Distance</dt><dd>{plan.distance.toLocaleString()} units</dd></div>
        <div><dt>Warp</dt><dd>{formatTravelRemaining(plan.warpSeconds)} · {plan.warpFuel} fuel{fuelOk(plan.warpFuel) ? "" : " (not enough)"}</dd></div>
        <div><dt>Slow</dt><dd>{formatTravelRemaining(plan.slowSeconds)} · {plan.slowFuel} fuel{fuelOk(plan.slowFuel) ? "" : " (not enough)"}</dd></div>
        <div><dt>Fuel</dt><dd>{ship.fuel} / {ship.fuelCapacity}</dd></div>
      </dl>
    </aside>
  );
}
