/**
 * DB 초기 시드. `npm run db:init`
 *
 * 왜 클라이언트의 mockData 를 가져다 쓰는가 —
 * `/api/forge` 는 클라가 보낸 archetypeId 가 **DB에 실존하는지** 확인한다(보안 규칙).
 * 그러니 클라가 화면에 그리는 원형과 서버가 아는 원형이 같은 id 여야 한다.
 * 목록을 두 벌 관리하면 "화면엔 보이는데 조합하면 400" 이 나고, 그 원인을
 * 찾는 데 반나절이 걸린다. 출처를 하나로 둔다.
 *
 * ⚠️ 이 스크립트는 몇 번을 돌려도 안전해야 한다 (INSERT OR IGNORE).
 *    배포 스크립트가 매번 부르기 때문이다.
 */

import { MOCK_ARCHETYPES } from '../client/src/ui/mockData';
import { getDb } from '../server/src/db/index';

const db = getDb();

const stmt = db.prepare(`
  INSERT OR IGNORE INTO archetypes
    (id, name, kind, weapon_class, armor_slot, base_tier, options, visual,
     flavor_ko, first_maker, first_made_at, used_as_material_count, source)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'seed')
`);

let inserted = 0;
for (const a of MOCK_ARCHETYPES) {
  const res = stmt.run(
    a.id,
    a.name,
    a.kind,
    a.weaponClass ?? null,
    a.armorSlot ?? null,
    a.baseTier,
    JSON.stringify(a.options ?? []),
    JSON.stringify(a.visual),
    a.flavorKo ?? '',
    // 목 데이터의 firstMaker 는 시연용 가짜 닉이다. 실제 players 행이 없으므로
    // NULL 로 넣는다 — 그래야 진짜 플레이어가 처음 찾았을 때 각인을 가져간다
    null,
    null,
    a.usedAsMaterialCount ?? 0,
  );
  if (Number(res.changes) > 0) inserted++;
}

// ── 발견 이력 백필 (260805 발견 체계 도입) ──────
// 이 체계 이전에 최초 제작한 사람들은 recipe_discoveries 가 비어 있다.
// 그대로 두면 자기가 만든 레시피를 다시 벼릴 때 "미발견" 확률을 굴리게 된다.
// 최초 제작자는 곧 발견자이므로 그 기록만큼은 복원한다. 몇 번 돌려도 안전(IGNORE).
const backfill = db
  .prepare(`
    INSERT OR IGNORE INTO recipe_discoveries (nick, recipe_key)
    SELECT first_maker, recipe_key FROM recipes
    WHERE first_maker IS NOT NULL
      AND first_maker IN (SELECT nick FROM players)
  `)
  .run();

const total = db.prepare('SELECT COUNT(*) AS n FROM archetypes').get() as { n: number };
const recipes = db.prepare('SELECT COUNT(*) AS n FROM recipes').get() as { n: number };
const discoveries = db.prepare('SELECT COUNT(*) AS n FROM recipe_discoveries').get() as {
  n: number;
};

console.log(
  `시드 완료 — 신규 ${inserted}건 · 원형 총 ${total.n}건 · 레시피 ${recipes.n}건 · ` +
    `발견 이력 ${discoveries.n}건 (백필 ${Number(backfill.changes)}건)`,
);
