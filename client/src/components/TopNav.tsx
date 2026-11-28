import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { subscribeSocket } from "../api/socket";
import "./TopNav.css";

const TABS = ["Command System", "Fleet", "R&D", "Missions", "Comms", "Guild"];

interface SimulationStatus {
  serverStartedAt: string;
  uptimeMs: number;
  receivedAt: number;
}

const TURN_DURATION_MS = 24 * 60 * 60 * 1000;

interface TopNavProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  onSettings: () => void;
}

export function TopNav({ activeTab, onTabChange, onSettings }: TopNavProps) {
  const { player, logout } = useAuth();
  const [simulation, setSimulation] = useState<SimulationStatus | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let detachSocket = () => {};
    const unsubscribe = subscribeSocket((socket) => {
      detachSocket();
      setSimulation(null);
      if (!socket) return;

      const onSimulationStatus = (status: Omit<SimulationStatus, "receivedAt">) => {
        if (
          typeof status?.serverStartedAt === "string" &&
          Number.isFinite(Date.parse(status?.serverStartedAt))
        ) {
          const uptimeMs = Number(status.uptimeMs);
          if (!Number.isFinite(uptimeMs) || uptimeMs < 0) return;
          setSimulation({ ...status, uptimeMs, receivedAt: Date.now() });
        }
      };
      const requestStatus = () => socket.emit("simulation:status:request");

      socket.on("simulation:status", onSimulationStatus);
      socket.on("connect", requestStatus);
      if (socket.connected) requestStatus();

      detachSocket = () => {
        socket.off("simulation:status", onSimulationStatus);
        socket.off("connect", requestStatus);
      };
    });

    return () => {
      detachSocket();
      unsubscribe();
    };
  }, []);

  const serverStartMs = simulation ? Date.parse(simulation.serverStartedAt) : 0;
  const elapsedMs = simulation
    ? Math.max(0, simulation.uptimeMs + clockNow - simulation.receivedAt)
    : 0;
  const serverNow = simulation
    ? new Date(serverStartMs + elapsedMs)
    : null;
  const completedTurns = Math.floor(elapsedMs / TURN_DURATION_MS);
  const serverDay = completedTurns + 1;
  const serverTime = serverNow?.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }) ?? "--:--:--";

  return (
    <header className="topnav">
      <div className="topnav__brand">
        <div className="topnav__logo">⚔</div>
        <span style={{ fontSize: '14px', fontWeight: 600, marginLeft: '8px' }}>Space Battle's</span>
      </div>
      <nav className="topnav__tabs">
        {TABS.map((tab) => (
          <button
            key={tab}
            className={`topnav__tab ${activeTab === tab ? "topnav__tab--active" : ""}`}
            onClick={() => onTabChange(tab)}
          >
            {tab}
          </button>
        ))}
      </nav>
      <div className="topnav__simulation" aria-label="Server time, day, and completed turns">
        <span className="topnav__simulation-item">
          <span>SERVER TIME</span>
          <strong>{serverTime}</strong>
        </span>
        <span className="topnav__simulation-item">
          <span>SERVER DAY</span>
          <strong>{simulation ? `Day ${serverDay.toLocaleString()}` : "--"}</strong>
        </span>
        <span className="topnav__simulation-item">
          <span>24H TURNS</span>
          <strong>{simulation ? completedTurns.toLocaleString() : "--"}</strong>
        </span>
      </div>
      <div className="topnav__status">
        <span className="topnav__credits">⛁ {player?.credits.toLocaleString() ?? "--"}</span>
        <span className="topnav__badge">★ {player?.level ?? "--"}</span>
        <span className="topnav__badge">⚔ Rank</span>
        <button className="topnav__settings" onClick={onSettings} title="Open settings" aria-label="Open settings">⚙</button>
        <button className="topnav__avatar" onClick={logout} title="Log out">
          {player?.username?.[0]?.toUpperCase() ?? "?"}
        </button>
      </div>
    </header>
  );
}
