import { useEffect, useRef, useState } from "react";
import "./MiningCycleDisplay.css";

interface MiningCycleDisplayProps {
  resource: string;
  active: boolean;
  elapsedGameSeconds: number;
  cycleSeconds: number;
  timeMultiplier: number;
  sampleKey?: number;
  compact?: boolean;
}

export function MiningCycleDisplay({
  resource,
  active,
  elapsedGameSeconds,
  cycleSeconds,
  timeMultiplier,
  sampleKey,
  compact = false,
}: MiningCycleDisplayProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(elapsedGameSeconds);
  const fillRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const startedAt = performance.now();
    setElapsedSeconds(elapsedGameSeconds);
    let lastDisplayUpdate = startedAt;
    let frameId = 0;

    const animateProgress = (now: number) => {
      const elapsed = active && cycleSeconds > 0
        ? Math.min(
          elapsedGameSeconds + ((now - startedAt) / 1000) * timeMultiplier,
          cycleSeconds,
        )
        : 0;
      const progress = cycleSeconds > 0 ? Math.min(1, elapsed / cycleSeconds) : 0;
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${progress})`;
      }

      if (active && elapsed < cycleSeconds) {
        if (now - lastDisplayUpdate >= 250) {
          lastDisplayUpdate = now;
          setElapsedSeconds(elapsed);
        }
        frameId = window.requestAnimationFrame(animateProgress);
      } else {
        setElapsedSeconds(elapsed);
      }
    };

    frameId = window.requestAnimationFrame(animateProgress);
    return () => window.cancelAnimationFrame(frameId);
  }, [active, cycleSeconds, elapsedGameSeconds, timeMultiplier, sampleKey]);

  const progress = active && cycleSeconds > 0
    ? Math.min(100, (elapsedSeconds / cycleSeconds) * 100)
    : 0;
  const remainingSeconds = Math.ceil(Math.max(0, cycleSeconds - elapsedSeconds) / (compact ? timeMultiplier : 1));
  const remainingText = `${Math.floor(remainingSeconds / 60)
    .toString()
    .padStart(2, "0")}:${(remainingSeconds % 60)
    .toString()
    .padStart(2, "0")}`;

  return (
    <div className={`mining-cycle${active ? " mining-cycle--active" : ""}`}>
      {!compact && <div className="mining-cycle__scene" aria-hidden="true">
        <svg viewBox="0 0 480 150" role="presentation">
          <defs>
            <linearGradient id="mine-sky" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#153541" />
              <stop offset="1" stopColor="#08131d" />
            </linearGradient>
            <linearGradient id="mine-rock" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#9b7650" />
              <stop offset="1" stopColor="#342b2b" />
            </linearGradient>
            <linearGradient id="mine-laser" x1="0" x2="1">
              <stop offset="0" stopColor="#73d3d0" stopOpacity=".8" />
              <stop offset="1" stopColor="#ffe7a3" stopOpacity=".15" />
            </linearGradient>
          </defs>
          <rect width="480" height="150" fill="url(#mine-sky)" />
          <circle cx="402" cy="28" r="15" fill="#c7e9df" opacity=".16" />
          <circle cx="52" cy="30" r="1.5" fill="#d7f4ec" />
          <circle cx="144" cy="21" r="1" fill="#d7f4ec" opacity=".7" />
          <circle cx="305" cy="42" r="1.2" fill="#d7f4ec" opacity=".8" />
          <path d="M0 112 74 82l48 18 56-37 64 44 69-35 57 31 57-39 55 35v51H0Z" fill="#142a31" />
          <path d="M0 126 91 103l75 19 78-35 78 31 70-25 88 27v30H0Z" fill="#0b1b22" />
          <path d="m252 125 22-34 27 6 18-17 31 14 8 32-26 20h-58Z" fill="url(#mine-rock)" stroke="#c3975f" strokeOpacity=".55" />
          <path d="m296 105 13-9 10 8-7 11-13 1Z" fill="#6dd6ce" />
          <path d="m330 116 10-8 8 6-5 9-12 1Z" fill="#a8f1dc" />
          <g transform="translate(70 58)">
            <path d="M22 34 43 12h54l22 22-8 20H31Z" fill="#b9c9c6" stroke="#e0f1e8" strokeWidth="2" />
            <path d="m48 14 10-10h22l10 10" fill="#607d7b" stroke="#d6e6de" strokeWidth="2" />
            <path d="M56 20h31l8 15H49Z" fill="#1b4248" />
            <path d="m31 54-7 12m77-12 8 12" stroke="#697f7d" strokeWidth="5" strokeLinecap="round" />
            <circle cx="42" cy="55" r="6" fill="#1b292b" stroke="#9bb4ac" strokeWidth="2" />
            <circle cx="99" cy="55" r="6" fill="#1b292b" stroke="#9bb4ac" strokeWidth="2" />
            <path className="mining-cycle__beam-glow" d="M101 39 185 55" stroke="url(#mine-laser)" strokeWidth="8" />
            <path className="mining-cycle__beam" d="M101 39 185 55" stroke="url(#mine-laser)" strokeWidth="2" />
            <circle cx="187" cy="55" r="5" fill="#fff0b8" />
          </g>
          <text x="18" y="137" fill="#9bb9b9" fontSize="9" fontFamily="monospace" letterSpacing="1.5">
            EXTRACTION SITE · {resource.toUpperCase()}
          </text>
        </svg>
      </div>}
      <div className="mining-cycle__meter">
        <div className="mining-cycle__meter-label">
          <span>{active ? "ORE CYCLE IN PROGRESS" : "EXTRACTION CYCLE"}</span>
          <strong>{active ? compact && remainingSeconds === 0 ? "Awaiting server" : `${remainingText} remaining` : "Mining paused"}</strong>
        </div>
        <div
          className="mining-cycle__track"
          role="progressbar"
          aria-label={`${resource} extraction cycle`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
          aria-valuetext={active ? compact && remainingSeconds === 0 ? "Awaiting server confirmation" : `${remainingText} remaining` : "Mining inactive"}
        >
          <span ref={fillRef} />
        </div>
        <small>
          {active
            ? compact ? `1 ${resource} ore per cycle to inventory · estimated real time` : `${Math.min(elapsedSeconds, cycleSeconds).toFixed(1)}s of ${cycleSeconds}s game time`
            : "Dock a laser-cutter ship, scan the planet, and select a rock to mine."}
        </small>
      </div>
    </div>
  );
}
