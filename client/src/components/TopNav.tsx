import { useEffect, useState, type ReactNode } from "react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { subscribeSocket } from "../api/socket";
import { DEFAULT_NAVIGATION_ICONS, NAVIGATION_TABS } from "./navigationConfig";
import { getGameDay, getGameSeason } from "./gameCalendar";
import "./TopNav.css";

interface SimulationStatus {
  serverStartedAt: string;
  processStartedAt: string;
  processUptimeMs: number;
  uptimeMs: number;
  tickIntervalMs: number;
  timeMultiplier: number;
  gameElapsedMs: number;
  receivedAt: number;
}

function formatUptime(milliseconds: number): string {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return days > 0
    ? `${days}d ${hours}h ${minutes}m`
    : `${hours}h ${minutes}m ${seconds}s`;
}

interface TopNavProps {
  activeTab: string;
  inventoryOpen: boolean;
  onTabChange: (tab: string) => void;
  onInventory: () => void;
  onSettings: () => void;
  commandDeckRef?: (element: HTMLDivElement | null) => void;
  arrivalAlarm?: ReactNode;
  showMapCommands?: boolean;
  onResetWorld?: () => void;
  resettingWorld?: boolean;
  resetWorldError?: string | null;
  tabIcons?: Record<string, string>;
  variant?: "top" | "sidebar";
}

const GAME_SPEED_OPTIONS = [1, 2, 3, 5, 10, 25, 50, 100, 250];

export function TopNav({
  activeTab,
  inventoryOpen,
  onTabChange,
  onInventory,
  onSettings,
  commandDeckRef,
  arrivalAlarm,
  showMapCommands = false,
  onResetWorld,
  resettingWorld = false,
  resetWorldError = null,
  tabIcons = DEFAULT_NAVIGATION_ICONS,
  variant = "top",
}: TopNavProps) {
  const { player, logout, token } = useAuth();
  const [simulation, setSimulation] = useState<SimulationStatus | null>(null);
  const [onlineAccounts, setOnlineAccounts] = useState<number | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [speedUpdating, setSpeedUpdating] = useState(false);
  const [speedError, setSpeedError] = useState<string | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const updateSimulationSpeed = async (timeMultiplier: number) => {
    if (!token) return;
    setSpeedUpdating(true);
    setSpeedError(null);
    try {
      await api.adminSetSimulationSpeed(token, timeMultiplier);
    } catch (error) {
      console.error("Failed to update simulation speed:", error);
      setSpeedError(error instanceof Error ? error.message : "Unable to update game speed");
    } finally {
      setSpeedUpdating(false);
    }
  };

  useEffect(() => {
    let detachSocket = () => {};
    const unsubscribe = subscribeSocket((socket) => {
      detachSocket();
      setSimulation(null);
      setOnlineAccounts(null);
      if (!socket) return;

      const onSimulationStatus = (status: Omit<SimulationStatus, "receivedAt">) => {
        if (
          typeof status?.serverStartedAt === "string" &&
          Number.isFinite(Date.parse(status?.serverStartedAt)) &&
          typeof status.processStartedAt === "string" &&
          Number.isFinite(Date.parse(status.processStartedAt))
        ) {
          const uptimeMs = Number(status.uptimeMs);
          const processUptimeMs = Number(status.processUptimeMs);
          const tickIntervalMs = Number(status.tickIntervalMs);
          const timeMultiplier = Number(status.timeMultiplier);
          const gameElapsedMs = status.gameElapsedMs;
          if (
            !Number.isFinite(uptimeMs) ||
            uptimeMs < 0 ||
            !Number.isFinite(processUptimeMs) ||
            processUptimeMs < 0 ||
            !Number.isFinite(tickIntervalMs) ||
            tickIntervalMs <= 0 ||
            !Number.isFinite(timeMultiplier) ||
            timeMultiplier <= 0 ||
            typeof gameElapsedMs !== "number" ||
            !Number.isFinite(gameElapsedMs) ||
            gameElapsedMs < 0
          ) return;
          setSimulation({ ...status, uptimeMs, processUptimeMs, tickIntervalMs, timeMultiplier, gameElapsedMs, receivedAt: Date.now() });
        }
      };
      const requestStatus = () => socket.emit("simulation:status:request");
      const onPresence = (status: { onlineAccounts: number }) => {
        if (Number.isSafeInteger(status?.onlineAccounts) && status.onlineAccounts >= 0) {
          setOnlineAccounts(status.onlineAccounts);
        }
      };
      const onDisconnect = () => {
        setSimulation(null);
        setOnlineAccounts(null);
      };

      socket.on("simulation:status", onSimulationStatus);
      socket.on("presence:update", onPresence);
      socket.on("connect", requestStatus);
      socket.on("disconnect", onDisconnect);
      if (socket.connected) requestStatus();

      detachSocket = () => {
        socket.off("simulation:status", onSimulationStatus);
        socket.off("presence:update", onPresence);
        socket.off("connect", requestStatus);
        socket.off("disconnect", onDisconnect);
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
  const processElapsedMs = simulation
    ? Math.max(0, simulation.processUptimeMs + clockNow - simulation.receivedAt)
    : 0;
  const serverNow = simulation
    ? new Date(serverStartMs + elapsedMs)
    : null;
  const serverStartLabel = simulation
    ? new Date(simulation.processStartedAt).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "--";
  const gameElapsedMs = simulation
    ? simulation.gameElapsedMs + Math.max(0, clockNow - simulation.receivedAt) * simulation.timeMultiplier
    : null;
  const serverTime = serverNow?.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }) ?? "--:--:--";

  return (
    <header className={`topnav ${variant === "sidebar" ? "topnav--sidebar" : ""}`}>
      <button
        className={`topnav__brand ${activeTab === "Command System" ? "topnav__brand--active" : ""}`}
        type="button"
        aria-label="Open Command System"
        title="Command System"
        aria-pressed={activeTab === "Command System"}
        data-command-system-trigger=""
        onClick={() => onTabChange("Command System")}
      >
        <div className="app-logo topnav__logo" aria-hidden="true">⚔</div>
        <span className="topnav__brand-name">Space Battle&apos;s</span>
      </button>
      <nav className="topnav__tabs" aria-label="Main navigation">
        {[...NAVIGATION_TABS, ...(player?.isAdmin ? ["Admin"] : [])].map((tab) => (
          <button
            key={tab}
            className={`topnav__tab ${activeTab === tab ? "topnav__tab--active" : ""}`}
            aria-current={activeTab === tab ? "page" : undefined}
            title={variant === "sidebar" ? tab : undefined}
            onClick={() => onTabChange(tab)}
          >
            {variant === "sidebar" && (
              <span className="topnav__tab-icon" aria-hidden="true">
                {tabIcons[tab] || DEFAULT_NAVIGATION_ICONS[tab]}
              </span>
            )}
            <span className="topnav__tab-label">{tab}</span>
          </button>
        ))}
      </nav>
      <div ref={commandDeckRef} className="galaxy-command-bar" hidden={!showMapCommands} />
      <div className="topnav__status-bar">
        <div className="topnav__simulation" aria-label="Server status and game season" tabIndex={0}>
          <span className="topnav__simulation-item topnav__simulation-item--server-started">
            <span>SERVER STARTED</span>
            <strong>{serverStartLabel}</strong>
          </span>
          <span className="topnav__simulation-item topnav__simulation-item--online" title="Unique accounts currently connected">
            <span>PLAYERS ONLINE</span>
            <strong>{onlineAccounts === null ? "--" : onlineAccounts.toLocaleString()}</strong>
          </span>
          <span className="topnav__simulation-item topnav__simulation-item--uptime">
            <span>SERVER UPTIME</span>
            <strong>{simulation ? formatUptime(processElapsedMs) : "--"}</strong>
          </span>
          <span className="topnav__simulation-item">
            <span>SERVER TIME</span>
            <strong>{serverTime}</strong>
          </span>
          <span className="topnav__simulation-item">
            <span>SERVER DAY</span>
            <strong>{gameElapsedMs !== null ? `Day ${getGameDay(gameElapsedMs).toLocaleString()}` : "--"}</strong>
          </span>
          <span className="topnav__simulation-item topnav__simulation-item--season">
            <span>SEASON</span>
            <strong>{gameElapsedMs !== null ? getGameSeason(gameElapsedMs) : "--"}</strong>
          </span>
          {player?.isAdmin && (
            <div className="topnav__admin-speed" role="group" aria-label="Admin game speed">
              <span>ADMIN · GAME SPEED</span>
              {GAME_SPEED_OPTIONS.map((speed) => (
                <button
                  key={speed}
                  type="button"
                  className={simulation?.timeMultiplier === speed ? "topnav__admin-speed--active" : ""}
                  aria-pressed={simulation?.timeMultiplier === speed}
                  disabled={speedUpdating}
                  onClick={() => { void updateSimulationSpeed(speed); }}
                >
                  {speed}×
                </button>
              ))}
              {simulation && !GAME_SPEED_OPTIONS.includes(simulation.timeMultiplier) && (
                <em>{simulation.timeMultiplier.toLocaleString(undefined, { maximumFractionDigits: 2 })}× configured</em>
              )}
              {speedError && <small role="alert">{speedError}</small>}
            </div>
          )}
          {!showMapCommands && <button
            type="button"
            className={`topnav__inventory${inventoryOpen ? " topnav__inventory--active" : ""}`}
            aria-expanded={inventoryOpen}
            aria-controls="inventory-side-panel"
            aria-keyshortcuts="I"
            onClick={onInventory}
          >
            Inventory <kbd>I</kbd>
          </button>}
          {player?.isAdmin && onResetWorld && (
            <div className="topnav__reset">
              <button type="button" onClick={onResetWorld} disabled={resettingWorld}>
                {resettingWorld ? "Resetting…" : "Reset world"}
              </button>
              {resetWorldError && <small role="alert">{resetWorldError}</small>}
            </div>
          )}
        </div>
        {arrivalAlarm && <div className="topnav__arrival-alarm">{arrivalAlarm}</div>}
      </div>
      <div className="topnav__status">
        <span className="topnav__credits">⛁ {player?.credits.toLocaleString() ?? "--"}</span>
        <span
          className="topnav__badge"
          title={`${player?.experiencePoints.toLocaleString() ?? "--"} command-center XP`}
        >
          ⌂ CC {player?.level ?? "--"}
        </span>
        <span className="topnav__badge">⚔ Rank</span>
        <button className="topnav__settings" onClick={onSettings} title="Open settings" aria-label="Open settings">⚙</button>
        <button className="topnav__signout" onClick={logout} title="Sign out">
          Sign out
        </button>
      </div>
    </header>
  );
}
