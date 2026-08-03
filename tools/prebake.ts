/**
 * 조합 프리베이크 배치. `npm run prebake [-- --limit 200] [--dry]`
 *
 * ★ 왜 미리 굽는가 —
 *   심사 당일 플레이어가 넣는 조합의 대부분이 캐시에 있어야 한다.
 *   그래야 (1) 응답이 30ms 대로 떨어지고 (2) 토큰 비용이 0에 수렴하고
 *   (3) LLM 이 죽어도 게임이 돈다. 캐시 자체가 가장 강력한 폴백이다.
 *
 * ★ 굽는다고 발견의 영예가 사라지지 않는다 —
 *   프리베이크 레시피는 first_maker 를 **비워서** 넣는다. 그래서 미리 만들어져
 *   있어도 임자는 없고, 실제로 그 조합을 처음 넣은 사람이 최초 제작자가 된다.
 *   (GDD §10.1 · forgeService.fromCache 의 claimFirstMaker)
 *
 * ⚠️ ANTHROPIC_API_KEY 가 필요하다. 없으면 --dry 로 굽을 목록만 확인한다.
 */

import 'dotenv/config';
import { callForge, llmEnabled, usageTotals } from '../server/src/ai/client';
import { recipeKey } from '../server/src/ai/forgeService';
import { buildUserPrompt } from '../server/src/ai/prompt';
import { verify } from '../server/src/ai/verify';
import {
  findArchetype,
  findArchetypeByName,
  findRecipe,
  insertArchetype,
  insertRecipe,
} from '../server/src/db/forgeQueries';
import { getDb } from '../server/src/db/index';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const limitIdx = args.indexOf('--limit');
const limit = limitIdx >= 0 ? Number(args[limitIdx + 1] ?? 100) : 100;

const db = getDb();

interface Row {
  id: string;
  kind: string;
}
const all = db.prepare('SELECT id, kind FROM archetypes').all() as unknown as Row[];
const bases = all.filter((a) => a.kind === 'weapon' || a.kind === 'armor').map((a) => a.id);
const mats = all.filter((a) => a.kind === 'material').map((a) => a.id);

if (bases.length === 0 || mats.length === 0) {
  console.error('원형이 없다. 먼저 `npm run db:init` 을 돌릴 것.');
  process.exit(1);
}

/**
 * 굽는 순서가 곧 우선순위다.
 * 1) 베이스 + 재료 1개  — 플레이어가 가장 먼저, 가장 많이 시도하는 형태
 * 2) 베이스 + 재료 2개  — 그다음
 * 3) 베이스 + 같은 재료 ×3 — "많이 넣으면 뭔가 되나?" 를 반드시 시도한다
 */
function* combos(): Generator<string[]> {
  for (const b of bases) for (const m of mats) yield [b, m];
  for (const b of bases) {
    for (let i = 0; i < mats.length; i++) {
      for (let j = i + 1; j < mats.length; j++) yield [b, mats[i] as string, mats[j] as string];
    }
  }
  for (const b of bases) for (const m of mats) yield [b, m, m, m];
}

const planned: string[][] = [];
const seen = new Set<string>();
for (const c of combos()) {
  if (planned.length >= limit) break;
  const key = recipeKey(c);
  if (seen.has(key) || findRecipe(key) !== null) continue;
  seen.add(key);
  planned.push(c);
}

console.log(`베이스 ${bases.length} · 재료 ${mats.length} → 구울 조합 ${planned.length}건`);

if (dry || !llmEnabled()) {
  if (!dry) console.error('\n⚠️ ANTHROPIC_API_KEY 가 없다. 목록만 출력한다.');
  for (const c of planned.slice(0, 20)) {
    console.log(`  ${c.map((id) => findArchetype(id)?.name ?? id).join(' + ')}`);
  }
  if (planned.length > 20) console.log(`  ... 외 ${planned.length - 20}건`);
  process.exit(0);
}

let ok = 0;
let nonsense = 0;
let failed = 0;

for (const [i, c] of planned.entries()) {
  const key = recipeKey(c);
  const names = c.map((id) => findArchetype(id)?.name).filter((n): n is string => !!n);

  try {
    const raw = await callForge(buildUserPrompt(names, 'create'));
    const res = verify(raw, key);

    if (!res.ok) {
      // 말이 안 되는 조합도 캐시한다. 다음에 누가 넣어도 0콜로 같은 답이 나온다
      insertRecipe({
        key,
        verdict: 'nonsense',
        resultArchetype: null,
        reasonKo: res.reasonKo,
        source: 'prebake',
        firstMaker: null,
      });
      nonsense++;
    } else {
      const arc =
        findArchetypeByName(res.name) ??
        insertArchetype({
          name: res.name,
          kind: 'weapon',
          weaponClass: res.weaponClass,
          baseTier: res.tier,
          options: res.options,
          visual: res.visual,
          flavorKo: res.flavorKo,
          // ★ 임자 없음. 처음 찾는 사람이 각인을 가져간다
          firstMaker: null,
          source: 'prebake',
        });
      insertRecipe({
        key,
        verdict: 'valid',
        resultArchetype: arc.id,
        reasonKo: null,
        source: 'prebake',
        firstMaker: null,
      });
      ok++;
    }
  } catch (e) {
    failed++;
    console.error(`  실패 ${names.join(' + ')} — ${e instanceof Error ? e.message : String(e)}`);
  }

  if ((i + 1) % 10 === 0) {
    const u = usageTotals();
    console.log(
      `[${i + 1}/${planned.length}] 성공 ${ok} · 무의미 ${nonsense} · 실패 ${failed}` +
        ` · 캐시읽기 ${u.cacheRead} 토큰`,
    );
  }
}

const u = usageTotals();
const totalIn = u.input + u.cacheRead;
console.log('\n── 완료 ──');
console.log(`레시피  성공 ${ok} · 무의미 ${nonsense} · 실패 ${failed}`);
console.log(`토큰    입력 ${u.input} · 출력 ${u.output}`);
console.log(`캐시    읽기 ${u.cacheRead} · 쓰기 ${u.cacheWrite}`);
const hitPct = totalIn === 0 ? 0 : Math.round((u.cacheRead / totalIn) * 100);
console.log(`캐시 적중률 ${hitPct}% — 0% 가 계속되면 프롬프트에 동적 값이 섞인 것이다`);
