/**
 * 조합 관련 DB 접근. 소유: P2
 *
 * ★ 여기의 핵심은 "최초 제작자 각인"이다 (GDD §10).
 *   프리베이크로 이미 캐시에 있는 조합이라도 first_maker 가 NULL 이면
 *   **처음 찾아낸 사람이 최초 제작자가 된다.** 그래야 "미리 만들어둔 것"과
 *   "발견의 영예"가 양립한다. 각인은 한 번만 일어나므로 UPDATE 는 반드시
 *   `WHERE first_maker IS NULL` 로 조건을 걸어 경합에서도 한 명만 이기게 한다.
 */

import { randomUUID } from 'node:crypto';
import type { Archetype, Option, Tier, Visual } from '@shared/types';
import { getDb } from './index';

// ── 행 ─────────────────────────────────────────

interface ArchetypeRow {
  id: string;
  name: string;
  kind: string;
  weapon_class: string | null;
  armor_slot: string | null;
  base_tier: string;
  options: string;
  visual: string;
  flavor_ko: string;
  first_maker: string | null;
  first_made_at: string | null;
  used_as_material_count: number;
  source: string;
}

export interface RecipeRow {
  recipe_key: string;
  verdict: string;
  result_archetype: string | null;
  reason_ko: string | null;
  source: string;
  first_maker: string | null;
  first_made_at: string | null;
  hit_count: number;
}

function rowToArchetype(r: ArchetypeRow): Archetype {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind as Archetype['kind'],
    weaponClass: (r.weapon_class ?? undefined) as Archetype['weaponClass'],
    armorSlot: (r.armor_slot ?? undefined) as Archetype['armorSlot'],
    baseTier: r.base_tier as Tier,
    options: safeParse<Option[]>(r.options, []),
    visual: safeParse<Visual>(r.visual, { bladeId: 0, hiltId: 0, paletteId: 0, motifId: 0 }),
    flavorKo: r.flavor_ko,
    firstMaker: r.first_maker,
    firstMadeAt: r.first_made_at,
    usedAsMaterialCount: r.used_as_material_count,
    source: r.source as Archetype['source'],
  };
}

/** DB 안의 JSON 이 깨져 있어도 서버가 죽지 않아야 한다 */
function safeParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// ── 원형 ───────────────────────────────────────

export function findArchetype(id: string): Archetype | null {
  const row = getDb().prepare('SELECT * FROM archetypes WHERE id = ?').get(id);
  return row ? rowToArchetype(row as unknown as ArchetypeRow) : null;
}

export function findArchetypeByName(name: string): Archetype | null {
  const row = getDb().prepare('SELECT * FROM archetypes WHERE name = ?').get(name);
  return row ? rowToArchetype(row as unknown as ArchetypeRow) : null;
}

/** 존재하는 id 만 걸러낸다 — 클라가 보낸 슬롯을 신뢰하지 않기 위해 */
export function existingArchetypeIds(ids: readonly string[]): Set<string> {
  if (ids.length === 0) return new Set();
  const marks = ids.map(() => '?').join(',');
  const rows = getDb()
    .prepare(`SELECT id FROM archetypes WHERE id IN (${marks})`)
    .all(...ids) as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}

/** map 모드에서 LLM 에게 보여줄 후보. 너무 많으면 토큰이 터지므로 상한을 둔다 */
/**
 * map 모드에서 LLM 에게 보여줄 후보.
 *
 * ⚠ 투입한 것들은 반드시 뺀다. 안 그러면 "아홉 매듭 도 + 별 부스러기" 를 넣었을 때
 *   후보에 아홉 매듭 도가 그대로 있어서 그걸 고르고, 플레이어는 재료를 태우고
 *   **넣은 것과 똑같은 것**을 돌려받는다. 실제로 그렇게 나왔다.
 */
export function archetypeNames(excludeIds: readonly string[] = [], limit = 60): string[] {
  const marks = excludeIds.map(() => '?').join(',');
  const sql =
    excludeIds.length > 0
      ? `SELECT name FROM archetypes WHERE kind != ? AND id NOT IN (${marks}) ORDER BY created_at LIMIT ?`
      : 'SELECT name FROM archetypes WHERE kind != ? ORDER BY created_at LIMIT ?';
  const rows = getDb()
    .prepare(sql)
    .all('material', ...excludeIds, limit) as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

export interface NewArchetype {
  name: string;
  kind: Archetype['kind'];
  weaponClass?: Archetype['weaponClass'];
  armorSlot?: Archetype['armorSlot'];
  baseTier: Tier;
  options: Option[];
  visual: Visual;
  flavorKo: string;
  firstMaker: string | null;
  source: Archetype['source'];
}

/**
 * 이름은 UNIQUE 다. 충돌하면 이미 있는 것을 그대로 쓴다 —
 * 접미어를 붙여 "서리검 2" 같은 이름을 만들면 §8.2 규칙4(제작자도 개명 불가)의
 * 취지가 무너지고 도감이 지저분해진다.
 */
export function insertArchetype(a: NewArchetype): Archetype {
  const existing = findArchetypeByName(a.name);
  if (existing) return existing;

  const id = `arc_${randomUUID().slice(0, 12)}`;
  getDb()
    .prepare(`
      INSERT INTO archetypes
        (id, name, kind, weapon_class, armor_slot, base_tier, options, visual,
         flavor_ko, first_maker, first_made_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      a.name,
      a.kind,
      a.weaponClass ?? null,
      a.armorSlot ?? null,
      a.baseTier,
      JSON.stringify(a.options),
      JSON.stringify(a.visual),
      a.flavorKo,
      a.firstMaker,
      a.firstMaker === null ? null : new Date().toISOString(),
      a.source,
    );

  const made = findArchetype(id);
  if (made === null) throw new Error('INSERT_ARCHETYPE_FAILED');
  return made;
}

/** 재료로 쓰인 횟수 — 로열티 마일스톤(§10.3)의 근거 */
export function bumpMaterialUse(ids: readonly string[]): void {
  if (ids.length === 0) return;
  const stmt = getDb().prepare(
    'UPDATE archetypes SET used_as_material_count = used_as_material_count + 1 WHERE id = ?',
  );
  for (const id of ids) stmt.run(id);
}

// ── 레시피 캐시 ────────────────────────────────

export function findRecipe(key: string): RecipeRow | null {
  const row = getDb().prepare('SELECT * FROM recipes WHERE recipe_key = ?').get(key);
  return (row as RecipeRow | undefined) ?? null;
}

export function bumpRecipeHit(key: string): void {
  getDb().prepare('UPDATE recipes SET hit_count = hit_count + 1 WHERE recipe_key = ?').run(key);
}

/**
 * @returns 실제로 등재됐는가. false = 찰나에 다른 요청이 먼저 등재한 것(IGNORE 됨) —
 *   호출자는 이 값을 **반드시 확인**하고, 졌으면 최초 발견 보상을 주면 안 된다.
 *   LLM 대기 2~7초 동안 같은 미지 조합을 두 명이 벼리는 경합은 실제로 일어난다.
 */
export function insertRecipe(r: {
  key: string;
  verdict: 'valid' | 'nonsense';
  resultArchetype: string | null;
  reasonKo: string | null;
  source: 'seed' | 'prebake' | 'runtime';
  firstMaker: string | null;
}): boolean {
  const res = getDb()
    .prepare(`
      INSERT OR IGNORE INTO recipes
        (recipe_key, verdict, result_archetype, reason_ko, source, first_maker, first_made_at, hit_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `)
    .run(
      r.key,
      r.verdict,
      r.resultArchetype,
      r.reasonKo,
      r.source,
      r.firstMaker,
      r.firstMaker === null ? null : new Date().toISOString(),
    );
  return Number(res.changes) > 0;
}

/**
 * ★ 최초 제작자 각인. 이미 주인이 있으면 아무 일도 하지 않는다.
 * @returns 이번 호출로 각인에 성공했는가
 */
export function claimFirstMaker(key: string, archetypeId: string | null, nick: string): boolean {
  const db = getDb();
  const res = db
    .prepare(
      "UPDATE recipes SET first_maker = ?, first_made_at = datetime('now') WHERE recipe_key = ? AND first_maker IS NULL",
    )
    .run(nick, key);
  const claimed = Number(res.changes) > 0;

  // 레시피를 처음 찾았다면 그 결과 원형의 주인도 같이 정해진다.
  // 원형 쪽이 이미 임자가 있으면(다른 레시피로 먼저 발견) 조건절이 걸러낸다.
  if (claimed && archetypeId !== null) {
    db.prepare(
      "UPDATE archetypes SET first_maker = ?, first_made_at = datetime('now') WHERE id = ? AND first_maker IS NULL",
    ).run(nick, archetypeId);
  }
  return claimed;
}

// ── 개인 발견 (260805 결정 1·3·15) ──────────────

export function hasDiscovered(nick: string, recipeKey: string): boolean {
  const row = getDb()
    .prepare('SELECT 1 FROM recipe_discoveries WHERE nick = ? AND recipe_key = ?')
    .get(nick, recipeKey);
  return row !== undefined;
}

export function insertDiscovery(nick: string, recipeKey: string): void {
  getDb()
    .prepare('INSERT OR IGNORE INTO recipe_discoveries (nick, recipe_key) VALUES (?, ?)')
    .run(nick, recipeKey);
}

// ── 랭킹 (260805 결정 2) ────────────────────────
// 최초 발견의 주 보상은 랭킹이다. 마일스톤은 발견(개인) 쪽에서 나온다.

export function bumpRanking(kind: string, nick: string, delta = 1): void {
  getDb()
    .prepare(`
      INSERT INTO rankings (kind, nick, score) VALUES (?, ?, ?)
      ON CONFLICT(kind, nick) DO UPDATE SET score = score + excluded.score,
        updated_at = datetime('now')
    `)
    .run(kind, nick, delta);
}

export interface RankingRow {
  nick: string;
  score: number;
}

export function rankingTop(kind: string, limit = 10): RankingRow[] {
  return getDb()
    .prepare('SELECT nick, score FROM rankings WHERE kind = ? ORDER BY score DESC, nick LIMIT ?')
    .all(kind, limit) as unknown as RankingRow[];
}

/** 클리어타임은 같은 조건에서 가장 빠른 한 번만 남긴다. */
export function recordClearTime(kind: string, nick: string, elapsedMs: number): void {
  getDb()
    .prepare(`
      INSERT INTO rankings (kind, nick, score) VALUES (?, ?, ?)
      ON CONFLICT(kind, nick) DO UPDATE SET score = MIN(rankings.score, excluded.score),
        updated_at = datetime('now')
    `)
    .run(kind, nick, elapsedMs);
}

/** 클리어타임은 짧을수록 상위다. */
export function clearTimeTop(kind: string, limit = 10): RankingRow[] {
  return getDb()
    .prepare('SELECT nick, score FROM rankings WHERE kind = ? ORDER BY score ASC, nick LIMIT ?')
    .all(kind, limit) as unknown as RankingRow[];
}

// ── 도감 ───────────────────────────────────────

export function addToCodex(nick: string, archetypeId: string): void {
  getDb()
    .prepare('INSERT OR IGNORE INTO codex (nick, archetype_id) VALUES (?, ?)')
    .run(nick, archetypeId);
}

export function bumpForgeCount(nick: string): void {
  getDb().prepare('UPDATE players SET forge_count = forge_count + 1 WHERE nick = ?').run(nick);
}

/** 각인 1건 = 마일스톤 포인트. 상한은 milestoneBonus() 가 건다 */
export function addMilestonePoints(nick: string, points: number): void {
  getDb()
    .prepare('UPDATE players SET milestone_points = milestone_points + ? WHERE nick = ?')
    .run(points, nick);
}
