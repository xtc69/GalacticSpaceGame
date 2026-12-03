import type { ReactNode } from "react";
import { GALAXY_TYPE_DETAILS, type Galaxy } from "./galaxyData";
import type { Planet } from "./GalaxyMap";
import type { SystemSurvey } from "./mapFilters";

interface MapResultsProps {
  galaxy: Galaxy | null;
  galaxies: Galaxy[];
  planets: Planet[];
  discoveredIds: ReadonlySet<number>;
  surveys: ReadonlyMap<number, SystemSurvey>;
  selectedPlanetId: number | null;
  onGalaxy: (galaxy: Galaxy) => void;
  onPlanet: (planet: Planet) => void;
  children: ReactNode;
}

export function MapResults({
  galaxy, galaxies, planets, discoveredIds, surveys, selectedPlanetId, onGalaxy, onPlanet, children,
}: MapResultsProps) {
  const systems = galaxies.filter((system) => system.controlled || discoveredIds.has(system.id))
    .sort((a, b) => a.id - b.id);
  const count = galaxy ? planets.length : systems.length;
  return (
    <details className="map-results" open>
      <summary>Map filters &amp; results <span>{count} {galaxy ? "planets" : "systems"}</span></summary>
      <div className="map-results__body">
        {children}
        <h2>{galaxy ? `Planets in ${galaxy.name}` : "Explored systems"}</h2>
        {count === 0 ? <p>No results match the current filters.</p> : (
          <ul>
            {galaxy ? planets.map((planet) => (
              <li key={planet.id}>
                <button type="button" aria-pressed={selectedPlanetId === planet.id} onClick={() => onPlanet(planet)}>
                  <strong>{planet.name}</strong>
                  <small>{planet.type === "unknown" ? "Type unavailable" : GALAXY_TYPE_DETAILS[planet.type].label} · {planet.resource} · {planet.securityTier === "unknown" ? "Security unavailable" : planet.securityTier}</small>
                </button>
              </li>
            )) : systems.map((system) => {
              const survey = surveys.get(system.id);
              const resources = [...new Set(survey?.planets.map((planet) => planet.resource) ?? [])].sort();
              return (
                <li key={system.id}>
                  <button type="button" onClick={() => onGalaxy(system)}>
                    <strong>{system.name}</strong>
                    <small>{survey?.type ? GALAXY_TYPE_DETAILS[survey.type].label : "Type unavailable"} · {resources.length ? resources.join(", ") : "Minerals unknown"}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}
