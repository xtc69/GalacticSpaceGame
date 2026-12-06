import { useEffect, useRef, useState } from "react";
import { api, fleetApi, type FleetUpdate, type InventoryItem } from "../api/client";
import { subscribeSocket } from "../api/socket";
import { useAuth } from "../context/AuthContext";
import type { Socket } from "socket.io-client";
import "./InventoryPanel.css";

const LIVE_REFRESH_INTERVAL_MS = 5_000;

export function InventoryPanel() {
  const { token } = useAuth();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [ores, setOres] = useState<Array<{ resource: string; held: number; mined: number }>>([]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refreshRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setError("Sign in to view your inventory.");
      return;
    }

    let active = true;
    let inFlight = false;
    let pending = false;
    let lastStartedAt = 0;
    let timer: number | undefined;
    let subscribedSocket: Socket | null = null;

    const queueRefresh = () => {
      pending = true;
      if (inFlight || timer !== undefined) return;
      const delay = Math.max(0, lastStartedAt + LIVE_REFRESH_INTERVAL_MS - Date.now());
      timer = window.setTimeout(() => {
        timer = undefined;
        pending = false;
        void loadInventory(false);
      }, delay);
    };

    const loadInventory = async (manual: boolean) => {
      if (inFlight) {
        pending = true;
        return;
      }
      inFlight = true;
      lastStartedAt = Date.now();
      if (manual) setLoading(true);
      setError(null);
      try {
        const [itemResult, oreResult] = await Promise.all([
          fleetApi.inventory(token),
          api.oreStock(token),
        ]);
        if (active) {
          setItems(itemResult.items);
          setOres(oreResult.ores);
        }
      } catch (loadError) {
        if (active) {
          console.error("Failed to load inventory:", loadError);
          setError(loadError instanceof Error ? loadError.message : "Unable to load inventory.");
        }
      } finally {
        inFlight = false;
        if (active) {
          setLoading(false);
          if (pending) queueRefresh();
        }
      }
    };

    refreshRef.current = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      pending = false;
      void loadInventory(false);
    };
    const onFleetUpdate = (update?: FleetUpdate) => {
      if (!Array.isArray(update?.resources) || update.resources.some((resource) => (
        resource === "mining" || resource === "ships"
      ))) queueRefresh();
    };
    const onSocketChange = (socket: Socket | null) => {
      if (subscribedSocket) {
        subscribedSocket.off("player:update", queueRefresh);
        subscribedSocket.off("fleet:update", onFleetUpdate);
        subscribedSocket.off("connect", queueRefresh);
      }
      subscribedSocket = socket;
      if (!socket) return;
      socket.on("player:update", queueRefresh);
      socket.on("fleet:update", onFleetUpdate);
      socket.on("connect", queueRefresh);
    };

    void loadInventory(true);
    const unsubscribe = subscribeSocket(onSocketChange);
    return () => {
      active = false;
      refreshRef.current = null;
      if (timer !== undefined) window.clearTimeout(timer);
      unsubscribe();
      onSocketChange(null);
    };
  }, [token]);

  const run = async (action: () => Promise<unknown>) => {
    if (!token || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await action();
      refreshRef.current?.();
    } catch (failure) {
      console.error("Inventory action failed:", failure);
      setActionError(failure instanceof Error ? failure.message : "Inventory action failed.");
    } finally {
      setBusy(false);
    }
  };

  const unequip = (shipId: string) => run(() => fleetApi.equipMiningTool(token!, shipId, false));

  return (
    <div className="inventory-panel__content">
      {error && <p className="inventory-panel__message inventory-panel__message--error" role="alert">{error}</p>}
      {actionError && <p className="inventory-panel__message inventory-panel__message--error" role="alert">{actionError}</p>}

      {loading && <p className="inventory-panel__message">Loading…</p>}
      <div className="inventory-panel__grid" aria-label="Item inventory"
        onDragOver={(event) => {
          if (!busy && event.dataTransfer.types.includes("application/x-space-ship-cutter")) event.preventDefault();
        }}
        onDrop={(event) => {
          const shipId = event.dataTransfer.getData("application/x-space-ship-cutter");
          if (shipId && !busy) { event.preventDefault(); void unequip(shipId); }
        }}>
        {items.map((item) => (
          <div className="inventory-panel__item" key={`item-${item.id}`} draggable={!busy}
            onDragStart={(event) => event.dataTransfer.setData("application/x-space-inventory-item", item.id)}>
            <span className="inventory-panel__item-icon" aria-hidden="true">◇</span>
            <strong>{item.name}</strong>
            <small>Level {item.itemLevel}</small>
          </div>
        ))}
        {ores.map((ore) => (
          <div className="inventory-panel__item inventory-panel__item--ore" key={`ore-${ore.resource}`}
            title={`${ore.mined.toLocaleString()} taken from rock reserves; ${ore.held.toLocaleString()} in storage`}>
            <span className="inventory-panel__item-icon" aria-hidden="true">⬢</span>
            <strong>{ore.resource}</strong>
            <small>{ore.held.toLocaleString()} held</small>
            <small>−{ore.mined.toLocaleString()} from rock</small>
          </div>
        ))}
        {Array.from({ length: Math.max(0, 8 - items.length - ores.length) }, (_, index) => (
          <div key={`empty-${index}`} className="inventory-panel__item inventory-panel__item--empty" aria-label="Empty inventory slot" />
        ))}
      </div>
    </div>
  );
}
