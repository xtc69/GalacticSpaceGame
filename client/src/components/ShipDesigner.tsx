import { useEffect, useMemo, useState } from "react";
import { fleetApi, inventoryApi, type FleetClass, type ShipDesign, type ShipDesignInput, type TlsHandshake } from "../api/client";
import { useAuth } from "../context/AuthContext";
import "./ShipDesigner.css";

type DesignLevels = Pick<ShipDesignInput, "sizeLevel" | "engineLevel" | "armorLevel" | "weaponLevel" | "cargoLevel" | "fuelLevel">;

const DEFAULT_LEVELS: DesignLevels = {
  sizeLevel: 4,
  engineLevel: 6,
  armorLevel: 6,
  weaponLevel: 7,
  cargoLevel: 7,
  fuelLevel: 5,
};
const DESIGN_BUDGET = 35;

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

export function ShipDesigner({ onFleetUpdated }: { onFleetUpdated: () => Promise<void> }) {
  const { token } = useAuth();
  const [classes, setClasses] = useState<FleetClass[]>([]);
  const [designs, setDesigns] = useState<ShipDesign[]>([]);
  const [classId, setClassId] = useState<number | null>(null);
  const [designName, setDesignName] = useState("Custom Frigate");
  const [shipName, setShipName] = useState("");
  const [levels, setLevels] = useState<DesignLevels>(DEFAULT_LEVELS);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const [handshake, setHandshake] = useState<TlsHandshake | null>(null);
  const [handshakeError, setHandshakeError] = useState(false);

  useEffect(() => {
    if (!token) return;
    let mounted = true;
    const runHandshake = () => inventoryApi.handshake(token)
      .then((result) => { if (mounted) { setHandshake(result); setHandshakeError(false); } })
      .catch(() => { if (mounted) setHandshakeError(true); });
    void runHandshake();
    const timer = window.setInterval(runHandshake, 60_000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [token]);
  const channelBlocked = handshakeError || (handshake !== null && !handshake.ok);
  async function loadDesignData() {
    if (!token) return;
    const [classResult, designResult] = await Promise.all([
      fleetApi.classes(token),
      fleetApi.designs(token),
    ]);
    setClasses(classResult.classes);
    setDesigns(designResult.designs);
    setClassId((current) => current ?? classResult.classes[0]?.id ?? null);
  }

  useEffect(() => {
    let mounted = true;
    if (!token) return;
    Promise.all([fleetApi.classes(token), fleetApi.designs(token)])
      .then(([classResult, designResult]) => {
        if (!mounted) return;
        setClasses(classResult.classes);
        setDesigns(designResult.designs);
        setClassId((current) => current ?? classResult.classes[0]?.id ?? null);
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        console.error("Failed to load ship designer data:", error);
        setFeedback({ message: getErrorMessage(error), error: true });
      });
    return () => { mounted = false; };
  }, [token]);

  const selectedClass = classes.find((shipClass) => shipClass.id === classId) ?? null;
  const pointsUsed = Object.values(levels).reduce((total, value) => total + value, 0);
  const preview = useMemo(() => {
    if (!selectedClass) return null;
    const size = levels.sizeLevel;
    const round = (value: number) => Math.max(1, Math.round(value));
    return {
      length: 20 + size * 18,
      beam: 6 + size * 7,
      hull: round(selectedClass.base_hp * (0.65 + size * 0.07) * (0.7 + levels.armorLevel * 0.08)),
      shield: round(selectedClass.base_shield * (0.45 + size * 0.04 + levels.armorLevel * 0.06)),
      attack: round(selectedClass.base_attack * (0.4 + levels.weaponLevel * 0.12)),
      defense: round(selectedClass.base_defense * (0.55 + levels.armorLevel * 0.1)),
      cargo: round(selectedClass.base_cargo * (0.4 + size * 0.1 + levels.cargoLevel * 0.15)),
      speed: round((8 + levels.engineLevel * 2) / Math.sqrt(size)),
      fuelCapacity: levels.fuelLevel * 200,
      cost: Math.round(Number(selectedClass.build_cost) + size * 3000 + levels.engineLevel * 3500
        + levels.armorLevel * 2500 + levels.weaponLevel * 4000 + levels.cargoLevel * 1000),
      buildTime: Math.ceil(Number(selectedClass.build_time_minutes) * (0.5 + size * 0.1 + levels.armorLevel * 0.025)),
    };
  }, [levels, selectedClass]);

  function selectDesign(design: ShipDesign) {
    setEditingId(design.id);
    setClassId(design.class_id);
    setDesignName(design.design_name);
    setLevels({
      sizeLevel: design.size_level,
      engineLevel: design.engine_level,
      armorLevel: design.armor_level,
      weaponLevel: design.weapon_level,
      cargoLevel: design.cargo_level,
      fuelLevel: design.fuel_level,
    });
    setFeedback(null);
  }

  function startNewDesign() {
    setEditingId(null);
    setDesignName("Custom Frigate");
    setLevels(DEFAULT_LEVELS);
    setFeedback(null);
  }

  async function saveDesign() {
    if (!token || classId === null || pointsUsed > DESIGN_BUDGET) return;
    setBusy(true);
    setFeedback(null);
    const payload: ShipDesignInput = { classId, designName, ...levels };
    try {
      const result = editingId
        ? await fleetApi.updateDesign(token, editingId, payload)
        : await fleetApi.saveDesign(token, payload);
      await loadDesignData();
      setEditingId(result.design.id);
      setFeedback({ message: `Saved ${result.design.design_name}.`, error: false });
    } catch (error) {
      console.error("Failed to save ship design:", error);
      setFeedback({ message: getErrorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function deleteDesign() {
    if (!token || !editingId) return;
    setBusy(true);
    setFeedback(null);
    try {
      await fleetApi.deleteDesign(token, editingId);
      startNewDesign();
      await loadDesignData();
      setFeedback({ message: "Design deleted.", error: false });
    } catch (error) {
      console.error("Failed to delete ship design:", error);
      setFeedback({ message: getErrorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function buildShip() {
    if (!token || !editingId || !shipName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await fleetApi.buildDesign(token, editingId, shipName.trim());
      setFeedback({ message: result.message, error: false });
      setShipName("");
      await onFleetUpdated();
    } catch (error) {
      console.error("Failed to build custom ship:", error);
      setFeedback({ message: getErrorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ship-designer" aria-label="Ship design and construction">
      <header className="ship-designer__header">
        <div>
          <span className="ship-designer__eyebrow">Command System / Engineering</span>
          <h1>Ship designer</h1>
          <p>Trade size, speed, protection, weapons, and cargo within a fixed design budget.</p>
        </div>
        <button type="button" onClick={startNewDesign}>New design</button>
      </header>
      <div
        className={`ship-designer__tls${channelBlocked ? " ship-designer__tls--blocked" : handshake?.secure ? " ship-designer__tls--secure" : ""}`}
        role="status"
      >
        <strong>TLS handshake</strong>
        <span>
          {handshakeError
            ? "Handshake failed — design changes are locked."
            : !handshake
              ? "Negotiating secure channel…"
              : handshake.secure
                ? `Secure · ${handshake.protocol ?? "TLS"}${handshake.cipher ? ` · ${handshake.cipher}` : ""}`
                : handshake.required
                  ? "Connection is not encrypted — design changes are locked."
                  : "Development connection (not encrypted)"}
        </span>
        {handshake && <code title="Hashed account identifier">acct {handshake.accountHash.slice(0, 12)}…</code>}
      </div>
      <div className="ship-designer__workspace">
        <aside className="ship-designer__saved">
          <div className="ship-designer__section-title">Saved blueprints <strong>{designs.length}</strong></div>
          {designs.length === 0
            ? <p className="ship-designer__muted">Save a blueprint to build custom ships from it.</p>
            : designs.map((design) => (
              <button
                key={design.id}
                type="button"
                className={editingId === design.id ? "ship-designer__blueprint ship-designer__blueprint--active" : "ship-designer__blueprint"}
                onClick={() => selectDesign(design)}
              >
                <strong>{design.design_name}</strong>
                <small>{design.class_name} · {design.length_m}m · {Number(design.build_cost).toLocaleString()} cr</small>
              </button>
            ))}
        </aside>
        <div className="ship-designer__form">
          <div className="ship-designer__fields">
            <label className="ship-designer__field">
              <span>Blueprint name</span>
              <input maxLength={64} value={designName} onChange={(event) => setDesignName(event.target.value)} />
            </label>
            <label className="ship-designer__field">
              <span>Base hull class</span>
              <select value={classId ?? ""} onChange={(event) => {
                setClassId(Number(event.target.value));
                setEditingId(null);
              }}>
                {classes.map((shipClass) => <option key={shipClass.id} value={shipClass.id}>{shipClass.class_name}</option>)}
              </select>
            </label>
          </div>
          <div className="ship-designer__budget">
            <span>Design points</span>
            <strong className={pointsUsed > DESIGN_BUDGET ? "ship-designer__over-budget" : ""}>{pointsUsed} / {DESIGN_BUDGET}</strong>
          </div>
          <div className="ship-designer__sliders">
            {([
              ["sizeLevel", "Size / length", "Larger hull increases hull and cargo capacity but reduces speed."],
              ["engineLevel", "Engine", "Improves strategic travel speed."],
              ["armorLevel", "Armor & shields", "Improves survivability and defense."],
              ["weaponLevel", "Weapons", "Increases attack rating."],
              ["cargoLevel", "Cargo systems", "Increases cargo capacity."],
              ["fuelLevel", "Fuel tank", "Each level adds 200 fuel capacity."],
            ] as const).map(([field, label, description]) => (
              <label className="ship-designer__slider" key={field}>
                <span className="ship-designer__slider-label"><strong>{label}</strong><output>{levels[field]} / 10</output></span>
                <input
                  type="range"
                  min="1"
                  max="10"
                  step="1"
                  value={levels[field]}
                  onChange={(event) => setLevels((current) => ({ ...current, [field]: Number(event.target.value) }))}
                  aria-label={label}
                />
                <small>{description}</small>
              </label>
            ))}
          </div>
          <div className="ship-designer__actions">
            <button type="button" onClick={saveDesign} disabled={channelBlocked || busy || !designName.trim() || pointsUsed > DESIGN_BUDGET}>
              {busy ? "Working…" : editingId ? "Save changes" : "Save blueprint"}
            </button>
            {editingId && <button type="button" className="ship-designer__danger" onClick={deleteDesign} disabled={channelBlocked || busy}>Delete</button>}
            <label className="ship-designer__build">
              <span>Ship name</span>
              <input maxLength={64} value={shipName} onChange={(event) => setShipName(event.target.value)} placeholder="Name the ship" />
            </label>
            <button type="button" onClick={buildShip} disabled={channelBlocked || busy || !editingId || !shipName.trim()}>
              Build custom ship
            </button>
          </div>
          {feedback && <p className={feedback.error ? "ship-designer__feedback ship-designer__feedback--error" : "ship-designer__feedback"} role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
        </div>
        <aside className="ship-designer__preview">
          <div className="ship-designer__section-title">Live specification</div>
          {preview ? (
            <>
              <div className="ship-designer__dimensions"><strong>{preview.length}m</strong><span>length</span><strong>{preview.beam}m</strong><span>beam</span></div>
              <dl>
                <div><dt>Hull</dt><dd>{preview.hull.toLocaleString()}</dd></div>
                <div><dt>Shields</dt><dd>{preview.shield.toLocaleString()}</dd></div>
                <div><dt>Attack</dt><dd>{preview.attack.toLocaleString()}</dd></div>
                <div><dt>Defense</dt><dd>{preview.defense.toLocaleString()}</dd></div>
                <div><dt>Cargo</dt><dd>{preview.cargo.toLocaleString()}</dd></div>
                <div><dt>Travel rating</dt><dd>{preview.speed}</dd></div>
                <div><dt>Fuel capacity</dt><dd>{preview.fuelCapacity.toLocaleString()}</dd></div>
                <div><dt>Crew</dt><dd>{Math.round(Number(selectedClass?.crew_capacity) * (0.6 + levels.sizeLevel * 0.08)).toLocaleString()}</dd></div>
                <div><dt>Construction</dt><dd>{preview.buildTime} min</dd></div>
                <div><dt>Build cost</dt><dd>{preview.cost.toLocaleString()} cr</dd></div>
              </dl>
              <p className="ship-designer__muted">Higher engine investment reduces travel time. Designs trade mobility against size, armor, weapons, and cargo.</p>
            </>
          ) : <p className="ship-designer__muted">Choose a base hull class to preview its design.</p>}
        </aside>
      </div>
    </section>
  );
}
