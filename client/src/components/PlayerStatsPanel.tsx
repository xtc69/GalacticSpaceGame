import { useState } from "react";
import type { NearbyPlayer, Player, Ship } from "../api/client";
import { StatBar } from "./StatBar";
import { useWindowFrame, type WindowLayout } from "./windowLayout";
import { useOutsidePointerDown } from "./useOutsidePointerDown";
import { PinButton } from "./PinButton";
import "./PlayerStatsPanel.css";

interface PlayerStatsPanelProps {
  player: Player | null;
  ships: Ship[];
  nearbyPlayers: NearbyPlayer[];
  nearbyPlayersError: string | null;
  selectedShip: Ship | null;
  onSelectShip: (id: string) => void;
  onExpandedChange: (expanded: boolean) => void;
  windowLayout: WindowLayout;
  onWindowLayoutChange: (layout: WindowLayout) => void;
  pinned: boolean;
  onTogglePin: () => void;
}

export function PlayerStatsPanel({
  player,
  ships,
  nearbyPlayers,
  nearbyPlayersError,
  selectedShip,
  onSelectShip,
  onExpandedChange,
  windowLayout,
  onWindowLayoutChange,
  pinned,
  onTogglePin,
}: PlayerStatsPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const windowFrame = useWindowFrame(windowLayout, onWindowLayoutChange);
  useOutsidePointerDown(windowFrame.ref, !collapsed && !pinned, () => {
    setCollapsed(true);
    onExpandedChange(false);
  });
  if (!player) return null;
  const { stats } = player;

  return (
    <aside
      className={`stats-panel ${collapsed ? "stats-panel--collapsed" : ""}`}
      ref={windowFrame.ref}
      style={windowFrame.style}
    >
      <button
        className="stats-panel__move"
        type="button"
        aria-label="Move fleet and status window"
        data-window-drag-handle
        onPointerDown={windowFrame.onMoveStart}
      >
        ⠿
      </button>
      {!collapsed && <PinButton label="fleet and status window" pinned={pinned} onToggle={onTogglePin} className="stats-panel__pin" />}
      <button
        className="stats-panel__toggle"
        type="button"
        aria-expanded={!collapsed}
        aria-label={collapsed ? "Expand fleet and status sidebar" : "Collapse fleet and status sidebar"}
        onClick={() => {
          const expanded = collapsed;
          setCollapsed(!collapsed);
          onExpandedChange(expanded);
        }}
      >
        <span aria-hidden="true">{collapsed ? "‹" : "›"}</span>
        {!collapsed && <span>Fleet &amp; status</span>}
      </button>
      {!collapsed && (
        <div className="stats-panel__body">
          <section className="stats-panel__fleet-section" aria-labelledby="owned-ships-heading">
            <div className="stats-panel__section-title">
              <span id="owned-ships-heading">Your ships</span>
              <strong>{ships.length}</strong>
            </div>
            {ships.length > 0 ? (
              <ul className="stats-panel__ship-list">
                {ships.map((ship) => (
                  <li key={ship.id}>
                    <button
                      type="button"
                      className={`stats-panel__ship-item ${selectedShip?.id === ship.id ? "stats-panel__ship-item--active" : ""}`}
                      onClick={() => onSelectShip(ship.id)}
                    >
                      <span className="stats-panel__ship-item-name">{ship.name}</span>
                      <span className="stats-panel__ship-item-meta">{ship.status} · {ship.location}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="stats-panel__contact-empty">No ships in your fleet.</p>
            )}
          </section>

          <section className="stats-panel__fleet-section" aria-labelledby="uncontrolled-ships-heading">
            <div className="stats-panel__section-title">
              <span id="uncontrolled-ships-heading">Uncontrolled contacts</span>
              <strong>{nearbyPlayersError ? "--" : nearbyPlayers.reduce((count, contact) => count + contact.ship_count, 0)}</strong>
            </div>
            {nearbyPlayersError ? (
              <p className="stats-panel__contact-empty">{nearbyPlayersError}</p>
            ) : nearbyPlayers.length > 0 ? (
              <ul className="stats-panel__contact-list">
                {nearbyPlayers.map((contact) => (
                  <li key={contact.id}>
                    <span className="stats-panel__contact-name">{contact.username}</span>
                    <span>{contact.ship_count} {contact.ship_count === 1 ? "ship" : "ships"} · {contact.distance.toLocaleString()} units</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="stats-panel__contact-empty">No uncontrolled ships detected in scan range.</p>
            )}
          </section>

          <div className="stats-panel__content">
            <section className="stats-panel__stat-section" aria-labelledby="selected-vessel-heading">
              <div id="selected-vessel-heading" className="stats-panel__heading">Selected vessel</div>
              {ships.length > 0 && (
                <label className="stats-panel__ship-picker">
                  <span>Active ship</span>
                  <select
                    value={selectedShip?.id ?? ""}
                    onChange={(event) => onSelectShip(event.target.value)}
                  >
                    {ships.map((ship) => (
                      <option key={ship.id} value={ship.id}>
                        {ship.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {selectedShip ? (
                <>
                  <div className="stats-panel__identity">
                    <div className="stats-panel__name">{selectedShip.name}</div>
                    <div className="stats-panel__meta">
                      {selectedShip.status} · {selectedShip.location}
                    </div>
                    {selectedShip.designName && (
                      <div className="stats-panel__meta">
                        {selectedShip.designName} · {selectedShip.lengthM}m × {selectedShip.beamM}m
                      </div>
                    )}
                  </div>
                  <StatBar
                    variant="hp"
                    leftLabel="Hull"
                    leftValue={selectedShip.hp.toLocaleString()}
                    rightLabel="Max"
                    rightValue={selectedShip.hpMax.toLocaleString()}
                    percent={selectedShip.hpMax > 0 ? (selectedShip.hp / selectedShip.hpMax) * 100 : 0}
                  />
                  <div className="stats-panel__ship-stat">
                    <span>Shield charge</span>
                    <strong>{selectedShip.shield.toLocaleString()}</strong>
                  </div>
                  {selectedShip.speedRating !== undefined && (
                    <div className="stats-panel__ship-stat">
                      <span>Travel rating</span>
                      <strong>{selectedShip.speedRating}</strong>
                    </div>
                  )}
                </>
              ) : (
                <div className="stats-panel__empty">
                  No ship selected. Build or add a ship to your fleet to see its stats here.
                </div>
              )}
            </section>
            <section className="stats-panel__stat-section" aria-labelledby="commander-heading">
              <div id="commander-heading" className="stats-panel__heading">Commander · {player.username}</div>
              <div className="stats-panel__meta">{player.rank} · {player.guild}</div>
              <StatBar variant="attack" leftLabel="Attack" leftValue={stats.attack.toLocaleString()} rightLabel="Rating" rightValue="A+" percent={70} />
              <StatBar variant="defense" leftLabel="Defense" leftValue={stats.defense.toLocaleString()} rightLabel="Rating" rightValue="A" percent={62} />
              <StatBar variant="shield" leftLabel="Shield" leftValue={stats.shield.toLocaleString()} rightLabel="Cap" rightValue="8,000" percent={64} />
              <StatBar variant="cargo" leftLabel="Cargo" leftValue={stats.cargo.toLocaleString()} rightLabel="Cap" rightValue="150,000" percent={(stats.cargo / 150000) * 100} />
              <StatBar variant="credits" leftLabel="Credits" leftValue={player.credits.toLocaleString()} rightLabel="CC Level" rightValue={String(player.level)} percent={80} />
            </section>
          </div>
        </div>
      )}
      <button
        className="window-frame__resize-handle"
        type="button"
        aria-label="Resize fleet and status window"
        onPointerDown={windowFrame.onResizeStart}
      />
    </aside>
  );
}
