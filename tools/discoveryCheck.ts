/**
 * 발견 체계 실측. `npx tsx tools/discoveryCheck.ts [base]`
 *
 * ⚠ 게이트·온보딩은 **서버의 players.forge_count** 기준이다 (요청 본문 값은 무시).
 *   그래서 확률을 검증하려면 실제로 3회를 벼려 온보딩을 소진해야 한다 —
 *   그 자체가 "클라 값으로는 못 속인다"의 검증이기도 하다.
 */

import type { ForgePreviewResponse } from '../shared/types';

const BASE = process.argv[2] ?? 'https://t1514.p.ssafy.io';
const j = <T>(r: Response): Promise<T> => r.json() as Promise<T>;

interface Auth {
  nick: string;
  token: string;
}
interface Forge {
  outcome: string;
  transient?: boolean;
  isFirstDiscovery: boolean;
  cacheHit: boolean;
  reasonKo?: string;
  archetype?: { id: string; name: string; firstMaker: string | null; baseTier: string };
  instance?: { stats: { atk: number } };
}
type Slot = { uid: string; archetypeId: string };

async function signUp(nick: string): Promise<Auth> {
  return fetch(`${BASE}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nick }),
  }).then(j<Auth>);
}

function H(a: Auth): Record<string, string> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` };
}

function combo(ids: string[]): Slot[] {
  return ids.map((id, i) => ({ uid: `u${i}`, archetypeId: id }));
}

// ★ 실행마다 다른 조합을 만든다 (개수 = 다른 레시피, 결정 5).
//   고정 조합을 쓰면 이전 실행이 최초 발견을 가져가 "discover 로 보이는 정확한 동작"이
//   테스트 실패처럼 보인다 — 실제로 그랬다.
const seed = Date.now();
const n1 = 1 + (seed % 5); // 1..5
const n2 = 1 + (Math.floor(seed / 7) % 5);
const n3 = 1 + (Math.floor(seed / 41) % 4);
const rep = (id: string, n: number): string[] => Array.from({ length: n }, () => id);

const C1 = combo(['wpn_nameless_dagger', ...rep('mat_bog_moss', n1), 'mat_wolf_fang']);
const C2 = combo(['wpn_nameless_dagger', ...rep('mat_star_dust', n2)]);
const C3 = combo(['wpn_nameless_dagger', ...rep('mat_wolf_fang', n3), 'mat_black_drop']);
console.log(`이번 실행 조합 변형: 이끼×${n1} · 별×${n2} · 송곳니×${n3}`);

async function previewOf(
  a: Auth,
  slots: Slot[],
  scrolls: string[] = [],
): Promise<ForgePreviewResponse> {
  return fetch(`${BASE}/api/forge/preview`, {
    method: 'POST',
    headers: H(a),
    body: JSON.stringify({ nick: a.nick, slots, scrolls, forgeCount: 999 }), // 999 를 보내도 서버가 무시해야 한다
  }).then(j<ForgePreviewResponse>);
}

async function forgeIt(a: Auth, slots: Slot[], scrolls: string[] = []): Promise<Forge> {
  return fetch(`${BASE}/api/forge`, {
    method: 'POST',
    headers: H(a),
    body: JSON.stringify({ nick: a.nick, slots, scrolls, forgeCount: 0 }), // 0 을 보내도 서버 카운트가 진실
  }).then(j<Forge>);
}

let pass = 0;
let fail = 0;
const ok = (cond: boolean, label: string): void => {
  console.log(`  ${cond ? '✅' : '❌'} ${label}`);
  if (cond) pass++;
  else fail++;
};

// ── A: 온보딩 → 최초 발견 2건 → 온보딩 소진 확인 ──
const A = await signUp('발견자');
console.log(`\n[A] ${A.nick}`);

const p1 = await previewOf(A, C1);
console.log(`  미리보기(C1): ${JSON.stringify(p1)}`);
ok(p1.state === 'first', '미발견 조합 = first (물음표)');
ok(p1.onboarding === true && p1.probability === 1, '신규 계정 = 온보딩 (body forgeCount:999 무시)');
ok(p1.result === undefined, '물음표 상태에서는 결과를 숨긴다');

const f1 = await forgeIt(A, C1);
console.log(`  벼리기1: ${f1.outcome} · ${f1.archetype?.name ?? f1.reasonKo}`);
ok(f1.outcome === 'success' && f1.isFirstDiscovery, '온보딩 확정으로 최초 발견');
const firstAtk = f1.instance?.stats.atk ?? 0;

const f2 = await forgeIt(A, C1); // 재제작 (카운트 2)
ok(f2.outcome === 'success', '재제작 성공 확정');
if (f2.instance) {
  const ratio = firstAtk / f2.instance.stats.atk;
  ok(
    Math.abs(ratio - 1.15) < 0.02,
    `초판 보정 ×1.15 (초판 ${firstAtk} / 재판 ${f2.instance.stats.atk})`,
  );
}

const f3 = await forgeIt(A, C2); // 세 번째 시도 — 아직 온보딩
console.log(`  벼리기3(C2): ${f3.outcome} · ${f3.archetype?.name ?? f3.reasonKo}`);
ok(
  f3.outcome === 'success' || f3.outcome === 'nonsense',
  '온보딩 3회째 게이트 통과 (LLM 판정은 별개)',
);

// 온보딩 소진 후 — 진짜 25% 가 보이는가
const p2 = await previewOf(A, C3);
console.log(`  미리보기(C3, 소진 후): p=${p2.probability} onboarding=${p2.onboarding}`);
ok(
  p2.onboarding === false && p2.probability === 0.25,
  '온보딩 소진 후 최초 발견 25% — 서버 카운트 기준',
);

// ── B: 남의 발견을 보고 따라 만들기 ──
const B = await signUp('추격자');
console.log(`\n[B] ${B.nick}`);

const p3 = await previewOf(B, C1);
console.log(
  `  미리보기(C1): state=${p3.state} 결과=${p3.result?.name} 각인=${p3.result?.firstMaker}`,
);
ok(p3.state === 'discover', '남이 발견한 조합 = discover');
ok(p3.result?.name === f1.archetype?.name, '결과 아이템이 보인다 (결정 8)');
ok(p3.result?.firstMaker === A.nick, '최초 제작자가 보인다');

// B 온보딩 소진 (C1 로 3회 — 발견→재제작)
await forgeIt(B, C1);
await forgeIt(B, C1);
await forgeIt(B, C1);

const p4 = await previewOf(B, C3); // A 도 안 만든 조합... 아님 A 가 p2에서 preview 만 했으니 미발견
ok(p4.onboarding === false, 'B 온보딩 소진 확인');
const p5 = await previewOf(B, C2); // A 가 최초 발견했을 수 있는 조합
if (f3.outcome === 'success') {
  console.log(`  미리보기(C2): state=${p5.state} p=${p5.probability}`);
  ok(p5.state === 'discover' && p5.probability === 0.6, 'A 발견 조합 → B 는 60%');
  const p6 = await previewOf(B, C2, ['mutate2']);
  ok(p6.probability === 0.9, '변이 II 로 90% (결정 10)');
}

// ── 랭킹 ──
const rank = await fetch(`${BASE}/api/ranking/first_discovery`).then(
  j<{ rows: { nick: string; score: number }[] }>,
);
console.log(`\n랭킹: ${JSON.stringify(rank.rows.slice(0, 5))}`);
ok(
  rank.rows.some((r) => r.nick === A.nick),
  '최초 발견이 랭킹에 올랐다 (결정 2)',
);

// ── 인증·상한 ──
const noAuth = await fetch(`${BASE}/api/forge/preview`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ nick: A.nick, slots: C1, scrolls: [], forgeCount: 0 }),
});
ok(noAuth.status === 401, `토큰 없이 남의 닉으로 preview → 401 (${noAuth.status}) — 스푸핑 차단`);

const capRes = await fetch(`${BASE}/api/forge/preview`, {
  method: 'POST',
  headers: H(A),
  body: JSON.stringify({
    nick: A.nick,
    slots: combo(Array.from({ length: 6 }, () => 'mat_bog_moss')),
    scrolls: [],
    forgeCount: 0,
  }),
});
ok(capRes.status === 400, `같은 아이템 6개 → 400 (${capRes.status})`);

console.log(`\n═══ 결과: 통과 ${pass} · 실패 ${fail} ═══`);
process.exit(fail > 0 ? 1 : 0);
