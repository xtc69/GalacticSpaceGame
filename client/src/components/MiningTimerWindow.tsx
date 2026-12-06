import { MiningCycleDisplay } from "./MiningCycleDisplay";
import "./MiningTimerWindow.css";

interface MiningTimerWindowProps {
  resource: string;
  rockId: number;
  cycleSeconds: number;
  elapsedGameSeconds: number;
  timeMultiplier: number;
  laserLevel?: number;
  sampleKey?: number;
}

export function MiningTimerWindow({ resource, rockId, cycleSeconds, elapsedGameSeconds, timeMultiplier, laserLevel = 1, sampleKey }: MiningTimerWindowProps) {
  return (
    <aside className="mining-timer" aria-label="Mining timer">
      <header>
        <strong>Mining {resource} · Rock {rockId}</strong>
        <small>Laser L{laserLevel} · {cycleSeconds.toFixed(1)}s cycle · x{timeMultiplier} speed</small>
      </header>
      <MiningCycleDisplay
        compact
        resource={resource}
        active
        elapsedGameSeconds={elapsedGameSeconds}
        cycleSeconds={cycleSeconds}
        timeMultiplier={timeMultiplier}
        sampleKey={sampleKey}
      />
    </aside>
  );
}
