import { useEffect, useRef, useState } from "react";
import type { Ship } from "../api/client";
import { shipHasArrived, updateArrivalAlarm, type ArrivalAlarm } from "./arrivalAlarm";
import { useEscapeWindow } from "./escapeWindows";
import { formatTravelRemaining, getTravelRemainingSeconds } from "./shipMap";
import "./ArrivalAlarmWidget.css";

function isAlarm(value: unknown): value is ArrivalAlarm {
  if (!value || typeof value !== "object") return false;
  const alarm = value as Record<string, unknown>;
  return Number.isInteger(alarm.movementId) && Number.isInteger(alarm.destinationGalaxyId)
    && Number.isInteger(alarm.destinationPlanetNumber) && Number.isInteger(alarm.advanceSeconds)
    && typeof alarm.shipId === "string" && typeof alarm.shipName === "string"
    && typeof alarm.destinationName === "string" && ["armed", "ringing", "cancelled"].includes(String(alarm.state));
}

function loadAlarms(key: string): { alarms: ArrivalAlarm[]; error: string | null } {
  if (typeof window === "undefined") return { alarms: [], error: null };
  try {
    const saved = sessionStorage.getItem(key);
    if (!saved) return { alarms: [], error: null };
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed) || !parsed.every(isAlarm)) throw new Error("Invalid saved alarms");
    return { alarms: parsed, error: null };
  } catch (error) {
    console.error("Failed to load arrival alarms:", error);
    return { alarms: [], error: "Saved alarms could not be loaded." };
  }
}

export function ArrivalAlarmWidget({ playerId, ships, fleetLoaded }: { playerId: string; ships: Ship[]; fleetLoaded: boolean }) {
  const storageKey = `galactic-space-arrival-alarms:${playerId}`;
  const [initial] = useState(() => loadAlarms(storageKey));
  const [alarms, setAlarms] = useState(initial.alarms);
  const [storageError, setStorageError] = useState(initial.error);
  const [notificationError, setNotificationError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [detailsShipId, setDetailsShipId] = useState<string | null>(null);
  const [advanceSeconds, setAdvanceSeconds] = useState(0);
  const [now, setNow] = useState(() => ({ monotonic: performance.now(), wall: Date.now() }));
  const previousMovements = useRef<Map<string, number> | null>(null);
  const notified = useRef(new Set<number>());
  const movingShips = ships.filter((ship) => ship.status === "moving" && ship.movement);
  const detailsShip = movingShips.find((ship) => ship.id === detailsShipId);
  const movement = detailsShip?.movement;
  const clockTime = new Date(now.wall).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const alarmState = alarms.some((alarm) => alarm.state === "ringing")
    ? " · Alarm!" : alarms.some((alarm) => alarm.state === "armed") ? " · Armed" : "";
  useEscapeWindow(expanded, 54, () => setExpanded(false));
  useEscapeWindow(detailsShipId !== null, 55, () => setDetailsShipId(null));

  useEffect(() => {
    const update = () => setNow({ monotonic: performance.now(), wall: Date.now() });
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    if (!fleetLoaded) return;
    const current = new Map<string, number>();
    for (const ship of ships) {
      if (ship.status === "moving" && ship.movement && Number.isInteger(ship.movement.id)) {
        current.set(ship.id, ship.movement.id);
        if (previousMovements.current?.get(ship.id) !== ship.movement.id) setDetailsShipId(ship.id);
      }
    }
    previousMovements.current = current;
  }, [fleetLoaded, ships]);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(alarms));
    } catch (error) {
      console.error("Failed to save arrival alarms:", error);
      setStorageError("Alarms could not be saved for this tab.");
    }
  }, [alarms, storageKey]);

  useEffect(() => {
    if (!fleetLoaded) return;
    const updated = alarms.map((alarm) => updateArrivalAlarm(alarm, ships.find((ship) => ship.id === alarm.shipId), now.monotonic));
    const triggered = updated.filter((alarm, index) => alarm.state === "ringing" && alarms[index].state === "armed");
    if (updated.every((alarm, index) => alarm === alarms[index])) return;
    setAlarms(updated);
    if (triggered.length) setExpanded(true);
    for (const alarm of triggered) {
      if (notified.current.has(alarm.movementId)) continue;
      notified.current.add(alarm.movementId);
      if (typeof Notification === "undefined" || Notification.permission !== "granted") continue;
      try {
        new Notification("Ship arrival alarm", {
          body: shipHasArrived(alarm, ships.find((ship) => ship.id === alarm.shipId))
            ? `${alarm.shipName} arrived at ${alarm.destinationName}.`
            : `${alarm.shipName} is approaching ${alarm.destinationName}.`,
          tag: `arrival-${alarm.movementId}`,
        });
      } catch (error) {
        console.error("Failed to show arrival notification:", error);
        setNotificationError("Browser notification failed; the in-game alarm is still available.");
      }
    }
  }, [alarms, fleetLoaded, now.monotonic, ships]);

  async function armAlarm(ship: Ship) {
    const trip = ship.movement;
    if (!trip || !Number.isInteger(trip.id)) {
      setNotificationError("Trip details are unavailable. Refresh after restarting the server.");
      return;
    }
    setNotificationError(null);
    if (typeof Notification === "undefined") {
      setNotificationError("Browser notifications are unavailable; the in-game alarm will still work.");
    } else {
      try {
        const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
        if (permission !== "granted") setNotificationError("Browser notifications are blocked; the in-game alarm will still work.");
      } catch (error) {
        console.error("Failed to request notification permission:", error);
        setNotificationError("Notification permission could not be requested; the in-game alarm will still work.");
      }
    }
    notified.current.delete(trip.id);
    setAlarms((current) => [...current.filter((alarm) => alarm.movementId !== trip.id), {
      movementId: trip.id,
      shipId: ship.id,
      shipName: ship.name,
      destinationName: trip.destinationName || `Planet ${trip.destinationPlanetNumber}`,
      destinationGalaxyId: trip.destinationGalaxyId,
      destinationPlanetNumber: trip.destinationPlanetNumber,
      advanceSeconds,
      state: "armed",
    }]);
    setExpanded(true);
  }

  return <>
    <aside className="arrival-clock" aria-label="Arrival alarm clock">
      {expanded && <section id="arrival-alarm-panel" className="arrival-clock__panel">
        <header><strong>Arrival alarms</strong><button type="button" aria-label="Close alarm clock" onClick={() => setExpanded(false)}>×</button></header>
        <p>Keep this game tab open for alarms. Times are estimates until the server confirms arrival.</p>
        {ships.some((ship) => ship.status === "moving" && (!ship.movement || !Number.isInteger(ship.movement.id)))
          && <p role="alert">Some trip details are unavailable. Refresh after restarting the server.</p>}
        {movingShips.map((ship) => <div className="arrival-clock__row" key={ship.id}>
          <span>{ship.name} · {ship.movement?.destinationName || "Destination"}<br />
            <small>{ship.movement && formatTravelRemaining(getTravelRemainingSeconds(ship.movement, now.monotonic))} remaining</small></span>
          <button type="button" onClick={() => setDetailsShipId(ship.id)}>Details</button>
        </div>)}
        {alarms.length === 0 && <p>No alarms set.</p>}
        {alarms.map((alarm) => <div className={`arrival-clock__row arrival-clock__row--${alarm.state}`} key={alarm.movementId}>
          <span><strong>{alarm.shipName} · {alarm.destinationName}</strong><br />
            <small>{alarm.state === "ringing" ? (shipHasArrived(alarm, ships.find((ship) => ship.id === alarm.shipId)) ? "Arrival confirmed" : "Arrival warning")
              : alarm.state === "cancelled" ? "Trip cancelled or changed" : alarm.advanceSeconds ? `${alarm.advanceSeconds / 60} min warning armed` : "Arrival alarm armed"}</small></span>
          <button type="button" onClick={() => setAlarms((current) => current.filter((entry) => entry.movementId !== alarm.movementId))}>
            {alarm.state === "armed" ? "Cancel" : "Dismiss"}
          </button>
        </div>)}
        {(storageError || notificationError) && <p role="alert">{storageError ?? notificationError}</p>}
      </section>}
      <button type="button" className="arrival-clock__toggle" aria-label={`Arrival alarms, ${clockTime}${alarmState}`} aria-expanded={expanded} aria-controls="arrival-alarm-panel" onClick={() => setExpanded((open) => !open)}>
        <span aria-hidden="true">◷</span> {clockTime}{alarmState}
      </button>
      <span className="arrival-clock__live" role="status">{alarms.filter((alarm) => alarm.state === "ringing").map((alarm) => `${alarm.shipName}: arrival alarm`).join(". ")}</span>
    </aside>
    {detailsShipId && <section className="arrival-details" role="dialog" aria-modal="false" aria-label="Ship arrival details">
      <header><strong>Ship arrival details</strong><button type="button" aria-label="Close arrival details" onClick={() => setDetailsShipId(null)}>×</button></header>
      {detailsShip && movement ? <>
        <p><strong>{detailsShip.name}</strong> → {movement.destinationName || `Planet ${movement.destinationPlanetNumber}`} · System {movement.destinationGalaxyId}</p>
        {getTravelRemainingSeconds(movement, now.monotonic) > 0 ? <>
          <p>Remaining: <strong>{formatTravelRemaining(getTravelRemainingSeconds(movement, now.monotonic))}</strong></p>
          <p>Estimated arrival: <strong>{new Date(now.wall + getTravelRemainingSeconds(movement, now.monotonic) * 1000).toLocaleString()}</strong></p>
        </> : <p>Awaiting server confirmation of arrival.</p>}
        <label>Alarm
          <select value={advanceSeconds} onChange={(event) => setAdvanceSeconds(Number(event.target.value))}>
            <option value={0}>On confirmed arrival</option>
            <option value={60}>1 minute before ETA</option>
            <option value={300}>5 minutes before ETA</option>
            <option value={900}>15 minutes before ETA</option>
          </select>
        </label>
        <button type="button" onClick={() => void armAlarm(detailsShip)}>Set arrival alarm</button>
        <small>ETA updates with game speed. Keep this tab open to receive alerts.</small>
      </> : <p>This trip is no longer active. Check the alarm clock for its status.</p>}
      {notificationError && <p role="alert">{notificationError}</p>}
    </section>}
  </>;
}
