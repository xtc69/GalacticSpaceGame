import { useEffect, useState } from "react";
import { api, type AdminMetricSample } from "../api/client";
import "./AdminBalance.css";

interface Series {
  label: string;
  color: string;
  values: number[];
}

const WIDTH = 320;
const HEIGHT = 110;

function format(value: number): string {
  if (!Number.isFinite(value)) return "--";
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function deltas(values: number[]): number[] {
  return values.map((value, index) => (index === 0 ? 0 : Math.max(0, value - values[index - 1])));
}

function LineChart({ title, note, series }: { title: string; note: string; series: Series[] }) {
  const length = Math.max(...series.map((entry) => entry.values.length), 0);
  const all = series.flatMap((entry) => entry.values).filter(Number.isFinite);
  const min = Math.min(0, ...all);
  const max = Math.max(1, ...all);
  const x = (index: number) => (length <= 1 ? WIDTH : (index / (length - 1)) * WIDTH);
  const y = (value: number) => HEIGHT - ((value - min) / (max - min || 1)) * (HEIGHT - 8) - 4;

  return (
    <figure className="admin-balance__chart">
      <figcaption><strong>{title}</strong><span>{note}</span></figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={title} preserveAspectRatio="none">
        <line x1="0" x2={WIDTH} y1={y(0)} y2={y(0)} className="admin-balance__axis" />
        {series.map((entry) => (
          <polyline
            key={entry.label}
            fill="none"
            stroke={entry.color}
            strokeWidth="1.6"
            vectorEffect="non-scaling-stroke"
            points={entry.values.map((value, index) => `${x(index)},${y(value)}`).join(" ")}
          />
        ))}
      </svg>
      <ul className="admin-balance__legend">
        {series.map((entry) => (
          <li key={entry.label} style={{ color: entry.color }}>
            {entry.label}: <b>{format(entry.values[entry.values.length - 1] ?? 0)}</b>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export function AdminBalance({ token }: { token: string | null }) {
  const [samples, setSamples] = useState<AdminMetricSample[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const load = async () => {
      try {
        const result = await api.adminMetrics(token);
        if (cancelled) return;
        setSamples(result.samples);
        setError(null);
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Unable to load metrics");
      }
    };
    void load();
    const interval = window.setInterval(() => { void load(); }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [token]);

  const latest = samples[samples.length - 1];
  const column = (pick: (sample: AdminMetricSample) => number) => samples.map(pick);
  const playersSafe = Math.max(1, latest?.players ?? 1);
  const decided = (latest?.attackerWins ?? 0) + (latest?.defenderWins ?? 0);
  const resources = Array.from(new Set(samples.flatMap((sample) => Object.keys(sample.prices)))).sort();
  const palette = ["#73d3d0", "#f2c477", "#85d7a5", "#f0a39c", "#b5a1f0", "#7fb5ff", "#e6e08a", "#ff9ed8", "#c0c0c0"];

  return (
    <section className="admin-balance" aria-label="Admin game loop balance graphs">
      <header>
        <div>
          <span>ADMIN / BALANCE LAB</span>
          <h2>Game loop &amp; PvP balance</h2>
        </div>
        <small>{samples.length} samples · every 5s real time · speed {latest?.speed ?? "--"}×</small>
      </header>
      {error && <p className="admin-balance__error" role="alert">{error}</p>}
      {!latest && !error && <p className="admin-balance__muted">Collecting data…</p>}
      {latest && (
        <>
          <div className="admin-balance__summary">
            <article><span>Players</span><strong>{latest.players}</strong></article>
            <article><span>Credits / player</span><strong>{format(latest.credits / playersSafe)}</strong></article>
            <article><span>Ore held / player</span><strong>{format(latest.oreHeld / playersSafe)}</strong></article>
            <article><span>Sales − spend</span><strong>{format(latest.creditsFromSales - latest.creditsSpent)}</strong></article>
            <article><span>Attacker win rate</span><strong>{decided ? `${Math.round((latest.attackerWins / decided) * 100)}%` : "--"}</strong></article>
            <article><span>Casualties / battle</span><strong>{latest.battles ? (latest.casualties / latest.battles).toFixed(1) : "--"}</strong></article>
            <article><span>Loot claimed</span><strong>{latest.drops ? `${Math.round((latest.dropsLooted / latest.drops) * 100)}%` : "--"}</strong></article>
            <article><span>Game time</span><strong>{latest.gameTime ? new Date(latest.gameTime).toLocaleString() : "--"}</strong></article>
          </div>
          <div className="admin-balance__grid">
            <LineChart title="Money supply" note="total credits vs ore stockpiled" series={[
              { label: "Credits", color: "#f2c477", values: column((s) => s.credits) },
              { label: "Ore held", color: "#73d3d0", values: column((s) => s.oreHeld) },
              { label: "Ore mined (lifetime)", color: "#85d7a5", values: column((s) => s.oreMined) },
            ]} />
            <LineChart title="Credit flow per sample" note="faucet (sales) vs sink (spend)" series={[
              { label: "Sales (faucet)", color: "#85d7a5", values: deltas(column((s) => s.creditsFromSales)) },
              { label: "Spend (sink)", color: "#f0a39c", values: deltas(column((s) => s.creditsSpent)) },
            ]} />
            <LineChart title="Market price index" note="average of all resource prices" series={[
              { label: "Index", color: "#b5a1f0", values: column((s) => s.priceIndex) },
            ]} />
            <LineChart title="Resource prices" note="per resource" series={resources.map((resource, index) => ({
              label: resource,
              color: palette[index % palette.length],
              values: column((s) => s.prices[resource] ?? 0),
            }))} />
            <LineChart title="Fleet activity" note="ships by state" series={[
              { label: "Ships", color: "#c8dce2", values: column((s) => s.ships) },
              { label: "Moving", color: "#73d3d0", values: column((s) => s.shipsMoving) },
              { label: "Building", color: "#f2c477", values: column((s) => s.shipsBuilding) },
            ]} />
            <LineChart title="PvP battles" note="cumulative outcomes" series={[
              { label: "Battles", color: "#c8dce2", values: column((s) => s.battles) },
              { label: "Attacker wins", color: "#f0a39c", values: column((s) => s.attackerWins) },
              { label: "Defender wins", color: "#7fb5ff", values: column((s) => s.defenderWins) },
            ]} />
            <LineChart title="PvP cost & reward" note="casualties and credit rewards per sample" series={[
              { label: "Casualties", color: "#f0a39c", values: deltas(column((s) => s.casualties)) },
              { label: "Rewards", color: "#85d7a5", values: deltas(column((s) => s.pvpRewards)) },
            ]} />
            <LineChart title="Loot economy" note="PvP drops created vs claimed" series={[
              { label: "Drops", color: "#f2c477", values: column((s) => s.drops) },
              { label: "Claimed", color: "#85d7a5", values: column((s) => s.dropsLooted) },
            ]} />
          </div>
          <p className="admin-balance__muted">
            Samples are kept in server memory (last {samples.length} of 1440) and reset with the world. Use the speed bar at the top of the screen to fast-forward the loop.
          </p>
        </>
      )}
    </section>
  );
}
