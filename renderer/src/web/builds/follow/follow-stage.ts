// Which stage of a followed build fits the character level. Pure: shared by the My build page, the Alt+B card and the notice.
import type { FollowStage } from '../../../../../ipc/models';

export interface AreaLevel {
  act: number;
  levelMin?: number | null;
}

// Act N starts at the lowest area level of that act (act 1 at level 1); acts without area levels stay unknown.
export function actStarts(areas: readonly AreaLevel[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const a of areas) {
    if (a.levelMin == null || !Number.isFinite(a.levelMin)) continue;
    const lv = Math.max(1, Math.floor(a.levelMin));
    const cur = out.get(a.act);
    if (cur == null || lv < cur) out.set(a.act, lv);
  }
  if (out.has(1)) out.set(1, 1);
  return out;
}

export function stageStart(stage: FollowStage, acts: ReadonlyMap<number, number>): number | null {
  if (stage.userLevel != null) return stage.userLevel;
  if (stage.level != null) return stage.level;
  if (stage.act != null) return acts.get(stage.act) ?? null;
  return null;
}

// Where the character is: its level and the furthest act it entered (from the log areas; null = not known yet).
export interface StageProgress {
  level: number | null;
  act?: number | null;
}

// Interludes come after act 4; maps and the endgame town count as past every act.
const INTERLUDE_ACT = 5;
const ENDGAME_ACT = 9;
const RE_ENDGAME_TITLE = /end\s*game|atlas|\bmaps?\b|mapping/i;
const RE_OPTIONAL = /opcional|optional|\bswap\b|alternativ/i;

export function areaAct(areaId: string | null | undefined): number | null {
  const id = String(areaId || '');
  if (/^map/i.test(id) || /^g_endgame/i.test(id)) return ENDGAME_ACT;
  const g = /^g(\d)_/i.exec(id);
  if (g) return Number(g[1]);
  return /^p\d_/i.test(id) ? INTERLUDE_ACT : null;
}

const progressOf = (p: StageProgress | number | null): StageProgress => (p != null && typeof p === 'object' ? p : { level: p, act: null });

// The first stage named after the endgame with no level or act ("Early Endgame", "Maps", "Start of the Atlas") starts there.
function endgameIndex(stages: readonly FollowStage[]): number {
  return stages.findIndex((s) => !s.skipped && s.userLevel == null && s.level == null && s.act == null && RE_ENDGAME_TITLE.test(s.title));
}

// Order of the stages; acts past the known ones (act 5 = interludes) go after the last known act.
function stageRank(stages: readonly FollowStage[], i: number, acts: ReadonlyMap<number, number>): number | null {
  const s = stages[i];
  const start = stageStart(s, acts);
  if (start != null) return start;
  if (s.act != null && acts.size) {
    const earlier = [...acts.entries()].filter(([a]) => a < s.act!).map(([, lv]) => lv);
    return (earlier.length ? Math.max(...earlier) : Math.max(...acts.values())) + s.act;
  }
  if (i !== endgameIndex(stages)) return null;
  // Right after the stages before it, so a later "Level 90+" still wins once reached.
  const before = stages.slice(0, i).map((_, j) => stageRank(stages, j, acts)).filter((r): r is number => r != null);
  return before.length ? Math.max(...before) + 0.5 : 0.5;
}

// Level stages by level; act stages by the act the character entered (by level while no area was read); the endgame stage in the endgame.
function reached(stages: readonly FollowStage[], i: number, p: StageProgress, acts: ReadonlyMap<number, number>): boolean {
  const s = stages[i];
  if (s.userLevel != null || s.level != null) return p.level != null && (stageStart(s, acts) ?? Infinity) <= p.level;
  const act = p.act ?? null;
  if (s.act != null) {
    if (act != null) return act >= s.act;
    const start = acts.get(s.act);
    return start != null && p.level != null && start <= p.level;
  }
  return i === endgameIndex(stages) && act != null && act >= ENDGAME_ACT;
}

// The previous stage that the player did not skip (what a stage is compared with).
export function previousStage(stages: readonly FollowStage[], idx: number): FollowStage | null {
  for (let i = idx - 1; i >= 0; i--) if (!stages[i].skipped) return stages[i];
  return null;
}

// The furthest stage the character has reached; stages without a start or skipped are never picked on their own.
export function currentStageIndex(stages: readonly FollowStage[], progress: StageProgress | number | null, acts: ReadonlyMap<number, number>): number {
  if (!stages.length) return -1;
  const p = progressOf(progress);
  let best = -1;
  let bestRank = -Infinity;
  for (let i = 0; i < stages.length; i++) {
    if (stages[i].skipped) continue;
    const rank = stageRank(stages, i, acts);
    if (rank == null || !reached(stages, i, p, acts)) continue;
    // Same start: the later one, unless it is an optional swap ("59+" stays before "59+ Swap (Optional)").
    if (rank > bestRank || (rank === bestRank && !RE_OPTIONAL.test(stages[i].title))) {
      best = i;
      bestRank = rank;
    }
  }
  if (best >= 0) return best;
  const first = stages.findIndex((s) => !s.skipped);
  return first >= 0 ? first : 0;
}

// The next stage that starts above the current level (for "next stage at level N").
export function nextStageStart(stages: readonly FollowStage[], level: number | null, acts: ReadonlyMap<number, number>): number | null {
  if (level == null) return null;
  let next: number | null = null;
  for (const s of stages) {
    if (s.skipped) continue;
    const start = stageStart(s, acts);
    if (start != null && start > level && (next == null || start < next)) next = start;
  }
  return next;
}

// A level-up or an area that moves the character forward into another stage (only then the in-game notice shows).
export function enteredStage(
  stages: readonly FollowStage[],
  from: StageProgress | number | null,
  to: StageProgress | number,
  acts: ReadonlyMap<number, number>,
): number | null {
  const a = progressOf(from);
  const b = progressOf(to);
  if (a.level == null || b.level == null || b.level < a.level) return null;
  const before = currentStageIndex(stages, a, acts);
  const after = currentStageIndex(stages, b, acts);
  if (after === before || !reached(stages, after, b, acts)) return null;
  return (stageRank(stages, after, acts) ?? -Infinity) > (stageRank(stages, before, acts) ?? -Infinity) ? after : null;
}

export interface NoticeGroup {
  skill: string;
  // A skill the previous stage did not use: everything in it is new.
  isNew: boolean;
  supports: string[];
}

// Per skill: new skills, and supports that were not linked to that skill before. New skills first, then the ones gaining more.
// Groups turned off in PoB are alternatives: they never count as gems that come in or leave.
const usedGroups = (stage: FollowStage | null) => (stage?.groups ?? []).filter((g) => g.enabled !== false);

// Supports of each skill across all its groups (the same skill may sit in two groups).
function supportsBySkill(stage: FollowStage): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const g of usedGroups(stage)) {
    const sups = g.gems.filter((x) => x.support).map((x) => x.name);
    for (const s of g.gems.filter((x) => !x.support)) out.set(s.name, new Set([...(out.get(s.name) ?? []), ...sups]));
  }
  return out;
}

export function noticeGroups(prev: FollowStage | null, cur: FollowStage): NoticeGroup[] {
  if (!prev) return [];
  const before = supportsBySkill(prev);
  const out: NoticeGroup[] = [];
  for (const [skill, sups] of supportsBySkill(cur)) {
    const had = before.get(skill);
    const supports = had ? [...sups].filter((n) => !had.has(n)) : [...sups];
    if (!had || supports.length) out.push({ skill, isNew: !had, supports });
  }
  return out.sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.supports.length - a.supports.length);
}

export interface StageDiff {
  addedGems: string[];
  removedGems: string[];
  addedNodes: number;
}

// What changed from the previous stage: gems that appear or leave, and passive points added.
export function diffStages(prev: FollowStage | null, cur: FollowStage): StageDiff {
  const names = (s: FollowStage | null) => new Set(usedGroups(s).flatMap((g) => g.gems.map((x) => x.name)));
  const a = names(prev);
  const b = names(cur);
  const prevNodes = new Set(prev?.tree?.nodes ?? []);
  return {
    addedGems: prev ? [...b].filter((n) => !a.has(n)) : [],
    removedGems: prev ? [...a].filter((n) => !b.has(n)) : [],
    addedNodes: prev?.tree && cur.tree ? cur.tree.nodes.filter((n) => !prevNodes.has(n)).length : 0,
  };
}
