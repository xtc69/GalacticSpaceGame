import { useState } from "react";
import { createRoot } from "react-dom/client";
import { PlanetMiningView } from "../src/components/PlanetMiningView";
import type { MiningLocation, Ship } from "../src/api/client";
import type { Planet } from "../src/components/GalaxyMap";

const location: MiningLocation = {
  location: { kind: "planet", name: "Test planet", galaxyName: "Test system" },
  players: [], scanned: true, timeMultiplier: 100,
  miningCycle: { rockId: 11, elapsedGameSeconds: 3, cycleSeconds: 45, timeMultiplier: 100 },
  rocks: [
    { id: 11, fieldId: 1, fieldSlot: 0, resource: "Titanium", distanceKm: 20000, oreRemaining: 10, selected: true, canMine: true },
    { id: 12, fieldId: 1, fieldSlot: 1, resource: "Titanium", distanceKm: 30000, oreRemaining: 10, selected: false, canMine: true },
  ],
};

function Fixture() {
  const [data, setData] = useState(location);
  const [working, setWorking] = useState(false);
  const [ready, setReady] = useState("none");
  const [failure, setFailure] = useState(false);
  return <>
    <div style={{ position: "relative", width: "100vw", height: "100vh" }}>
      <PlanetMiningView planet={{ id: 1, name: "Test planet" } as Planet} galaxyId={1} galaxyName="Test system"
        galaxyType="mining" systemPlanets={[]} ship={{ id: "fixture", name: "Miner", miningTool: "laser_cutter", speedRating: 10 } as Ship}
        shipAtPlanet departing={false} location={data} error={failure ? "Stop failed" : null} working={working}
        controlsEnabled onScan={() => {}} onMine={() => {}} onOperations={() => {}}
        onFocusRock={(id, atRock) => setReady(`${id}:${atRock}`)}
        onStop={async () => {
          setWorking(true);
          await new Promise((resolve) => setTimeout(resolve, 600));
          setWorking(false);
          if (failure) return false;
          setData((current) => ({ ...current, miningCycle: null, rocks: current.rocks.map((rock) => ({ ...rock, selected: false })) }));
          return true;
        }} />
    </div>
    <button style={{ position: "fixed", left: 0, top: 0, zIndex: 100 }} onClick={() => setFailure((current) => !current)}>Toggle failure</button>
    <output style={{ position: "fixed", left: 0, top: 30, color: "white" }}>{ready}</output>
  </>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
