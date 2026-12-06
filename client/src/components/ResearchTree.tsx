import { useCallback, useEffect, useState } from "react";
import { api, type ResearchTreeData } from "../api/client";
import "./ResearchTree.css";

interface ResearchTreeProps {
  token: string | null;
}

const RESEARCH_CATEGORIES = [
  {
    name: "Economy",
    description: "Develop trading and planetary industry.",
  },
  {
    name: "Fleet",
    description: "Advance ship weapons, shields, and hull strength.",
  },
  {
    name: "Shipbuilding",
    description: "Unlock extra ship slots and speed up construction.",
  },
  {
    name: "NPC & Alliance",
    description: "Improve scanning and unlock alliance and NPC bonuses.",
  },
] as const;

const RESEARCH_REWARDS: Record<string, string> = {
  trade_1: "Trade improvements planned",
  industry_1: "Industry improvements planned",
  ship_weapons: "Ship weapon bonuses planned",
  ship_shields: "Ship shield bonuses planned",
  ship_hull: "Ship hull bonuses planned",
  shipyard_berths: "+1 ship slot per level (4 base, 7 maximum)",
  drydock: "-10% ship build time per level",
  scanning_1: "Range: 8 ly initially, 18 ly at level 1, 40 ly at level 2. Level 3 has no further range increase yet.",
  alliance_member_slots: "Alliance member slots planned",
  alliance_experience: "+10% experience per level from all activities",
  npc_diplomacy: "NPC diplomacy bonuses planned",
  alliance_logistics: "Alliance mission bonuses planned",
  npc_intelligence: "NPC intelligence bonuses planned",
};

type ResearchLevel = ResearchTreeData["skills"][number];
interface ResearchSkill {
  id: string;
  name: string;
  levels: ResearchLevel[];
  parentId: string | null;
}

export function ResearchSkillNode({
  skill,
  groups,
  levelsById,
  working,
  activeResearch,
  completeResearch,
}: {
  skill: ResearchSkill;
  groups: ResearchSkill[];
  levelsById: Map<string, ResearchLevel>;
  working: string | null;
  activeResearch: ResearchTreeData["activeResearch"];
  completeResearch: (id: string) => Promise<void>;
}) {
  const completed = skill.levels.filter((level) => level.completed).length;
  const children = groups.filter((group) => group.parentId === skill.id);
  return (
    <li className="research-tree__node">
      <div className="research-tree__skill">
        <div className="research-tree__skill-header">
          <strong>{skill.name}</strong>
          <span>{completed}/{skill.levels.length} levels</span>
        </div>
        <p>{RESEARCH_REWARDS[skill.id] ?? "Gameplay effects planned"}</p>
        {skill.parentId && <p>Requires {groups.find((group) => group.id === skill.parentId)?.name} level 1</p>}
        <ol className="research-tree__levels" aria-label={`${skill.name} levels`}>
          {skill.levels.map((level) => {
            const locked = level.prerequisites.some((id) => !levelsById.get(id)?.completed);
            const status = level.completed ? "Complete" : !level.available ? "Planned" : activeResearch?.researchId === level.id ? "In progress" : working === level.id ? "Starting..." : locked ? "Locked" : activeResearch ? "Busy" : "Research";
            return (
              <li key={level.id}>
                <button
                  type="button"
                  className={level.completed ? "research-tree__level research-tree__level--complete" : "research-tree__level"}
                  disabled={level.completed || !level.available || locked || working !== null || activeResearch !== null}
                  aria-label={`${skill.name} level ${level.level}: ${status}`}
                  onClick={() => void completeResearch(level.id)}
                >
                  <strong>{level.level}</strong>
                  <span>{status}</span>
                  {level.available && !level.completed && (
                    <small>{level.durationSeconds / 86400}d · {level.credits.toLocaleString()} credits · {level.titanium.toLocaleString()} Titanium</small>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      {children.length > 0 && (
        <ul className="research-tree__children">
          {children.map((child) => (
            <ResearchSkillNode key={child.id} skill={child} groups={groups} levelsById={levelsById} working={working} activeResearch={activeResearch} completeResearch={completeResearch} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function ResearchTree({ token }: ResearchTreeProps) {
  const [tree, setTree] = useState<ResearchTreeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);

  const loadResearch = useCallback(async () => {
    if (!token) {
      setError("Sign in to load research.");
      return;
    }
    try {
      const result = await api.researchTree(token);
      setTree(result);
      setError(null);
    } catch (loadError) {
      console.error("Failed to load research:", loadError);
      setError(loadError instanceof Error ? loadError.message : "Unable to load research.");
    }
  }, [token]);

  useEffect(() => {
    void loadResearch();
  }, [loadResearch]);

  const activeResearchId = tree?.activeResearch?.researchId;
  useEffect(() => {
    if (!activeResearchId) return;
    const timer = window.setInterval(() => void loadResearch(), 30000);
    return () => window.clearInterval(timer);
  }, [loadResearch, activeResearchId]);

  async function completeResearch(id: string) {
    if (!token || working) return;
    setWorking(id);
    setError(null);
    try {
      await api.completeResearch(token, id);
      await loadResearch();
    } catch (completionError) {
      console.error("Failed to complete research:", completionError);
      setError(completionError instanceof Error ? completionError.message : "Unable to complete research.");
    } finally {
      setWorking(null);
    }
  }

  const levelsById = new Map(tree?.skills.map((level) => [level.id, level]) ?? []);

  return (
    <section className="research-tree" aria-label="Research tree">
      <header className="research-tree__header">
        <h2>Research tree</h2>
        <p>Choose a specialization to develop your civilization.</p>
      </header>
      {error && (
        <div className="research-tree__error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void loadResearch()}>Retry</button>
        </div>
      )}
      {!tree && !error && <p>Loading research...</p>}
      {tree && (
        <div className="research-tree__branches">
          <p className="research-tree__homeworld">
            Homeworld: {tree.homeworld.galaxyName} / {tree.homeworld.planetName} · {tree.homeworld.ore}
          </p>
          {tree.activeResearch && (
            <p className="research-tree__active">
              Research in progress: {levelsById.get(tree.activeResearch.researchId)?.name ?? tree.activeResearch.researchId}
              {" · "}Finishes {new Date(tree.activeResearch.finishesAt).toLocaleString()}
            </p>
          )}
          {RESEARCH_CATEGORIES.map(({ name, description }) => {
            const categoryLevels = tree.skills.filter((level) => level.branch === name);
            const groups = new Map<string, ResearchSkill>();
            for (const level of categoryLevels) {
              let group = groups.get(level.skillId);
              if (!group) {
                group = { id: level.skillId, name: level.skillName, levels: [], parentId: null };
                groups.set(level.skillId, group);
              }
              group.levels.push(level);
            }
            for (const group of groups.values()) {
              group.levels.sort((a, b) => a.level - b.level);
              const firstLevel = group.levels[0];
              const parent = firstLevel.prerequisites
                .map((id) => levelsById.get(id))
                .find((level) => level && level.skillId !== group.id && groups.has(level.skillId));
              group.parentId = parent?.skillId ?? null;
            }
            const skillGroups = [...groups.values()];
            const completedCount = categoryLevels.filter((level) => level.completed).length;
            return (
              <details className="research-tree__branch" key={name} open={name === "Economy" ? true : undefined}>
                <summary>
                  {name}
                  <small>{completedCount}/{categoryLevels.length} levels researched</small>
                </summary>
                <p className="research-tree__description">{description}</p>
                <p className="research-tree__notice">
                  One level can be researched at a time. Durations use real-world time; costs are paid when research starts.
                  Only scanner range and Shared Knowledge currently affect gameplay.
                </p>
                <ul className="research-tree__roots">
                  {skillGroups.filter((skill) => !skill.parentId).map((skill) => (
                    <ResearchSkillNode key={skill.id} skill={skill} groups={skillGroups} levelsById={levelsById} working={working} activeResearch={tree.activeResearch} completeResearch={completeResearch} />
                  ))}
                </ul>
                {skillGroups.length === 0 && (
                  <p className="research-tree__empty">No research is available in this category yet.</p>
                )}
              </details>
            );
          })}
        </div>
      )}
    </section>
  );
}
