import type { useWindowFrame } from "./windowLayout";
import "./WindowBarControls.css";

export function WindowBarControls({ frame, label }: { frame: ReturnType<typeof useWindowFrame>; label: string }) {
  return (
    <span className="window-bar-controls" onPointerDown={(event) => event.stopPropagation()}>
      <button type="button" aria-label={`Make ${label} smaller`} title="Smaller" onClick={() => frame.scaleBy(0.9)}>−</button>
      <button type="button" aria-label={`Make ${label} larger`} title="Larger" onClick={() => frame.scaleBy(1.1)}>+</button>
      <input
        type="range"
        min={30}
        max={100}
        value={frame.opacity}
        aria-label={`${label} transparency (solid to see-through)`}
        title="Solid ↔ see-through"
        onChange={(event) => frame.setOpacity(Number(event.target.value))}
      />
    </span>
  );
}
