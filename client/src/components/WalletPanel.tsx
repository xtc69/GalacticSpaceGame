import { useCallback, useEffect, useState } from "react";
import { api, type WalletStatus } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { Ship } from "../api/client";
import "./WalletPanel.css";

interface WalletPanelProps {
  ships: Ship[];
  onFleetUpdated: () => Promise<void>;
}

export function WalletPanel({ ships, onFleetUpdated }: WalletPanelProps) {
  const { token } = useAuth();
  const [wallet, setWallet] = useState<WalletStatus | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [selectedShipId, setSelectedShipId] = useState("");
  const [selectedHubId, setSelectedHubId] = useState("");
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const firstShipId = ships[0]?.id ?? "";

  const refreshWallet = useCallback(async () => {
    if (!token) return;
    const result = await api.wallet(token);
    setWallet(result);
    setSelectedShipId((current) => current || firstShipId);
    setSelectedHubId((current) => current || String(result.fuelHubs[0]?.planetId ?? ""));
  }, [firstShipId, token]);

  useEffect(() => {
    let active = true;
    if (!token) return;
    setLoading(true);
    api.wallet(token)
      .then((result) => {
        if (!active) return;
        setWallet(result);
        setSelectedShipId((current) => current || firstShipId);
        setSelectedHubId((current) => current || String(result.fuelHubs[0]?.planetId ?? ""));
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        console.error("Failed to load wallet:", loadError);
        setError(loadError instanceof Error ? loadError.message : "Unable to load wallet.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [firstShipId, token]);

  async function trade(type: "buy" | "sell", resource: string) {
    if (!token || working) return;
    setWorking(true);
    setError(null);
    setNotice(null);
    try {
      await api.trade(token, type, resource, quantity);
      setNotice(`${type === "buy" ? "Purchased" : "Sold"} ${quantity.toLocaleString()} ${resource}.`);
    } catch (tradeError) {
      console.error("Market transaction failed:", tradeError);
      setError(tradeError instanceof Error ? tradeError.message : "Market transaction failed.");
      setWorking(false);
      return;
    }
    try {
      await refreshWallet();
    } catch (refreshError) {
      console.error("Trade completed but wallet refresh failed:", refreshError);
      setError("Trade completed, but the wallet could not refresh. Reopen this panel to check the latest balance.");
    }
    setWorking(false);
  }

  async function refuel() {
    if (!token || !selectedShipId || !selectedHubId || working) return;
    setWorking(true);
    setError(null);
    setNotice(null);
    try {
      await api.refuel(token, selectedShipId, Number(selectedHubId));
      setNotice("Ship refueled successfully.");
    } catch (refuelError) {
      console.error("Ship refueling failed:", refuelError);
      setError(refuelError instanceof Error ? refuelError.message : "Unable to refuel ship.");
      setWorking(false);
      return;
    }
    const refreshResults = await Promise.allSettled([refreshWallet(), onFleetUpdated()]);
    const failedRefresh = refreshResults.find((result) => result.status === "rejected");
    if (failedRefresh?.status === "rejected") {
      console.error("Refuel completed but wallet or fleet refresh failed:", failedRefresh.reason);
      setError("Refuel completed, but the wallet or fleet could not refresh. Reopen this panel to check the latest status.");
    }
    setWorking(false);
  }

  const selectedShip = ships.find((ship) => ship.id === selectedShipId);
  const selectedHub = wallet?.fuelHubs.find((hub) => String(hub.planetId) === selectedHubId);
  const canRefuel = Boolean(
    selectedShip
    && selectedHub
    && ["docked", "idle"].includes(selectedShip.status)
    && selectedShip.location === selectedHub.planetName
    && selectedShip.fuel < selectedShip.fuelCapacity,
  );
  const resourceAmounts = new Map((wallet?.resources ?? []).map(({ resource, amount }) => [resource, amount] as const));

  return (
    <section className="wallet-panel" aria-label="Wallet and market">
      <header className="wallet-panel__header">
        <div>
          <span>COMMAND FINANCE / WALLET</span>
          <h2>Wallet</h2>
          <p>Trade mined resources, monitor credits, and refuel docked ships at active fuel hubs.</p>
        </div>
        <div className="wallet-panel__balance">
          <span>AVAILABLE CREDITS</span>
          <strong>{wallet?.credits.toLocaleString() ?? "--"} cr</strong>
        </div>
      </header>

      {error && <p className="wallet-panel__message wallet-panel__message--error" role="alert">{error}</p>}
      {notice && <p className="wallet-panel__message" role="status">{notice}</p>}

      <section className="wallet-panel__section" aria-labelledby="wallet-market-title">
        <div className="wallet-panel__section-heading">
          <div><span>EXCHANGE</span><h3 id="wallet-market-title">Market</h3></div>
          <label className="wallet-panel__quantity">
            <span>Units per trade</span>
            <input
              aria-label="Market trade quantity"
              type="number"
              min={1}
              max={1_000_000}
              step={1}
              value={quantity}
              onChange={(event) => setQuantity(Math.max(1, Math.min(1_000_000, Number(event.target.value) || 1)))}
            />
          </label>
        </div>
        {loading ? <p className="wallet-panel__empty">Loading market and wallet…</p> : (
          <div className="wallet-panel__table-wrap">
            <table>
              <thead><tr><th>Resource</th><th>In inventory</th><th>Price / unit</th><th>Supply</th><th>Actions</th></tr></thead>
              <tbody>
                {(wallet?.market ?? []).map((entry) => (
                  <tr key={entry.resource}>
                    <td>{entry.resource}</td>
                    <td>{(resourceAmounts.get(entry.resource) ?? 0).toLocaleString()}</td>
                    <td>{entry.price.toLocaleString(undefined, { maximumFractionDigits: 2 })} cr</td>
                    <td>{entry.supply}</td>
                    <td className="wallet-panel__actions">
                      <button type="button" disabled={working} onClick={() => { void trade("buy", entry.resource); }}>Buy</button>
                      <button
                        type="button"
                        disabled={working || (resourceAmounts.get(entry.resource) ?? 0) < quantity}
                        onClick={() => { void trade("sell", entry.resource); }}
                      >
                        Sell
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {wallet?.market.length === 0 && <p className="wallet-panel__empty">Market prices are unavailable.</p>}
          </div>
        )}
      </section>

      <section className="wallet-panel__section" aria-labelledby="wallet-fuel-title">
        <div className="wallet-panel__section-heading">
          <div><span>FLEET SERVICES</span><h3 id="wallet-fuel-title">Fuel hubs</h3></div>
          <span className="wallet-panel__fuel-rate">1 cr / fuel unit</span>
        </div>
        {wallet?.fuelHubs.length ? (
          <>
            <div className="wallet-panel__refuel">
              <label>
                <span>Docked ship</span>
                <select value={selectedShipId} onChange={(event) => setSelectedShipId(event.target.value)}>
                  <option value="">Select a ship</option>
                  {ships.map((ship) => (
                    <option key={ship.id} value={ship.id}>
                      {ship.name} · {ship.fuel.toLocaleString()} / {ship.fuelCapacity.toLocaleString()} fuel
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Fuel hub</span>
                <select value={selectedHubId} onChange={(event) => setSelectedHubId(event.target.value)}>
                  <option value="">Select a hub</option>
                  {wallet.fuelHubs.map((hub) => (
                    <option key={hub.planetId} value={hub.planetId}>
                      {hub.planetName} · {hub.galaxyName} · {hub.fuelStock.toLocaleString()} fuel
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" disabled={working || !canRefuel} onClick={() => { void refuel(); }}>
                {working ? "Working…" : "Refuel ship"}
              </button>
            </div>
            <ul className="wallet-panel__hub-list">
              {wallet.fuelHubs.map((hub) => (
                <li key={hub.planetId}>
                  <span>{hub.planetName} · {hub.galaxyName}</span>
                  <strong>{hub.fuelStock.toLocaleString()} fuel available</strong>
                </li>
              ))}
            </ul>
            {selectedShip && selectedHub && !canRefuel && (
              <p className="wallet-panel__empty">Select a docked or idle ship at the chosen hub with room for fuel.</p>
            )}
          </>
        ) : (
          <p className="wallet-panel__empty">No active fuel hubs. Build a Fuel Factory on an owned planet to open a hub stocked with 5,000 fuel.</p>
        )}
      </section>

      <section className="wallet-panel__section" aria-labelledby="wallet-history-title">
        <div className="wallet-panel__section-heading">
          <div><span>ACCOUNT ACTIVITY</span><h3 id="wallet-history-title">Transaction history</h3></div>
          <span className="wallet-panel__fuel-rate">Latest 50 entries</span>
        </div>
        {wallet?.transactions.length ? (
          <div className="wallet-panel__table-wrap">
            <table>
              <thead><tr><th>When</th><th>Type</th><th>Details</th><th>Units</th><th>Credits</th></tr></thead>
              <tbody>
                {wallet.transactions.map((transaction) => (
                  <tr key={transaction.id}>
                    <td>{new Date(transaction.createdAt).toLocaleString()}</td>
                    <td>{transaction.type === "buy"
                      ? "Market buy"
                      : transaction.type === "sell"
                        ? "Market sale"
                        : transaction.type === "refuel"
                          ? "Refuel"
                          : "Ship build"}</td>
                    <td>{transaction.details}</td>
                    <td>{transaction.quantity.toLocaleString()}</td>
                    <td>{transaction.type === "sell" ? "+" : "−"}{transaction.totalCredits.toLocaleString()} cr</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="wallet-panel__empty">{loading ? "Loading transactions…" : "No wallet transactions yet."}</p>
        )}
      </section>
    </section>
  );
}
