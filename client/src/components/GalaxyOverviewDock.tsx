import { useMemo, useState } from "react";
import type { CombatEvent, HomePlanet } from "../api/client";
import { createGalaxies } from "./galaxyData";

interface GalaxyOverviewDockProps {
  homePlanet: HomePlanet | null;
  isAdmin: boolean;
  combatEvents: CombatEvent[];
  contactCount: number;
  contactError: string | null;
  onOpenGalaxy: () => void;
}

export function GalaxyOverviewDock({
  homePlanet,
  isAdmin,
  combatEvents,
  contactCount,
  contactError,
  onOpenGalaxy,
}: GalaxyOverviewDockProps) {
  const [expanded, setExpanded] = useState(true);
  const latestEvent = combatEvents[0];
  const galaxies = useMemo(
    () => createGalaxies(homePlanet?.galaxyId ?? null, new Date(), isAdmin),
    [homePlanet?.galaxyId, isAdmin],
  );
  const visibleGalaxies = useMemo(
    () => isAdmin ? galaxies : galaxies.filter((galaxy) => galaxy.controlled),
    [galaxies, isAdmin],
  );
  const dangerLevel = visibleGalaxies.reduce(
    (highest, galaxy) => Math.max(highest, galaxy.zoneLevel),
    0,
  );
  const dangerLabel = dangerLevel === 5
    ? "BLACK HOLE TIER DETECTED"
    : "EXTREME TIER DETECTED";

  return (
    <aside className={`galaxy-overview ${expanded ? "" : "galaxy-overview--collapsed"}`} aria-label="Galaxy overview and alerts">
      <div className="galaxy-overview__header">
        <div>
          <span>SECTOR OVERVIEW</span>
          <strong>{homePlanet?.galaxyName ?? "Frontier sector"}</strong>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          aria-expanded={expanded}
          aria-label={expanded ? "Collapse galaxy overview" : "Expand galaxy overview"}
        >
          {expanded ? "−" : contactError ? "+" : `＋${contactCount + (latestEvent ? 1 : 0)}`}
        </button>
      </div>
      {expanded && (
        <>
          <button className="galaxy-overview__map" type="button" onClick={onOpenGalaxy} aria-label="Open full galaxy map">
            <svg viewBox="0 0 100 100" role="img" aria-label={`Mini-map showing ${visibleGalaxies.length} known star systems`}>
              <defs>
                <radialGradient id="overview-nebula">
                  <stop offset="0" stopColor="#31a6b2" stopOpacity=".22" />
                  <stop offset="1" stopColor="#31a6b2" stopOpacity="0" />
                </radialGradient>
              </defs>
              <ellipse cx="50" cy="50" rx="48" ry="44" fill="url(#overview-nebula)" />
              <path d="M4 20 18 15 30 25 43 18 56 31 69 24 83 35 96 29M12 48 28 43 41 53 55 46 67 58 83 51 95 63M6 78 22 70 37 80 51 72 67 84 81 76 95 89" />
              {visibleGalaxies.map((galaxy) => (
                <circle
                  key={galaxy.id}
                  cx={galaxy.x}
                  cy={galaxy.y}
                  r={galaxy.controlled ? 1.8 : 0.8}
                  className={galaxy.controlled ? "galaxy-overview__star galaxy-overview__home" : "galaxy-overview__star"}
                  aria-label={`${galaxy.name}, nearest visible system ${galaxy.distanceLy.toFixed(1)} light-years away`}
                />
              ))}
            </svg>
            <span>OPEN STAR CHART ↗</span>
          </button>
          <section className="galaxy-overview__alerts" aria-label="Game alerts">
            <div className="galaxy-overview__alerts-title">
              <strong>ALERTS</strong>
              <span>{contactError ? "UNAVAILABLE" : `${contactCount} CONTACT${contactCount === 1 ? "" : "S"}`}</span>
            </div>
            {contactError ? (
              <p role="status">{contactError}</p>
            ) : dangerLevel >= 4 ? (
              <p className="galaxy-overview__alert--danger" role="alert"><i />{dangerLabel}: avoid the marked sector without combat readiness.</p>
            ) : latestEvent ? (
              <p role="status"><i />{latestEvent.message}</p>
            ) : contactCount > 0 ? (
              <p role="status"><i />{contactCount} nearby fleet contact{contactCount === 1 ? "" : "s"} detected.</p>
            ) : (
              <p role="status">No active alerts. Systems nominal.</p>
            )}
          </section>
        </>
      )}
    </aside>
  );
}
