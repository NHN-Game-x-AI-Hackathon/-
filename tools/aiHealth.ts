/**
 * AI 파이프라인 실태 점검. `npx tsx tools/aiHealth.ts [base]`
 *
 * "잘 되고 있나"에 감이 아니라 숫자로 답하기 위한 도구다.
 * 실제 조합을 여러 건 걸어 LLM 응답 시간·이름 품질·이미지 도착 여부를 한 번에 본다.
 */

import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.argv[2] ?? 'https://t1514.p.ssafy.io';
const OUT = process.argv[3] ?? './tests/shots/sprites';
mkdirSync(OUT, { recursive: true });

interface ForgeRes {
  outcome: string;
  cacheHit: boolean;
  isFirstDiscovery: boolean;
  reasonKo?: string;
  archetype?: { id: string; name: string; flavorKo: string; firstMaker: string | null };
  instance?: { tier: string; stats: { atk: number } };
  simReport?: { runs: number; passed: boolean };
}

const j = <T>(r: Response): Promise<T> => r.json() as Promise<T>;

const auth = await fetch(`${BASE}/api/auth`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ nick: '점검' }),
}).then(j<{ nick: string; token: string }>);

const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` };

/** 서로 다른 성격의 조합. 성립·불성립·다중재료를 섞는다 */
const CASES: string[][] = [
  // 투구 — 스키마에 방어구 카테고리가 없어 통째로 불성립이던 경로
  ['arm_sooted_helm', 'mat_live_ember'],
  ['arm_greywolf_helm', 'mat_frost_crystal'],
  ['arm_mossplate_cuirass', 'mat_saw_shard'],
  ['arm_ember_greaves', 'mat_leather_cord'],
];

const rows: { name: string; ms: number; tier: string; atk: number; sprite: string }[] = [];
let nonsense = 0;
let failed = 0;

for (const [i, ids] of CASES.entries()) {
  const t = Date.now();
  const res = await fetch(`${BASE}/api/forge`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({
      nick: auth.nick,
      slots: ids.map((id, k) => ({ uid: `u${k}`, archetypeId: id })),
      scrolls: [],
      forgeCount: i,
    }),
  }).then(j<ForgeRes>);
  const ms = Date.now() - t;

  if (res.outcome !== 'success' || !res.archetype || !res.instance) {
    if (res.outcome === 'nonsense') nonsense++;
    else failed++;
    console.log(`\n[${i + 1}] ${ms}ms  ${res.outcome} — ${res.reasonKo ?? ''}`);
    continue;
  }

  console.log(`\n[${i + 1}] ${ms}ms  캐시=${res.cacheHit}`);
  console.log(
    `   이름  ${res.archetype.name}  (${res.instance.tier} · ATK ${res.instance.stats.atk})`,
  );
  console.log(`   문구  ${res.archetype.flavorKo}`);
  console.log(
    `   검증  ${res.simReport ? `${res.simReport.runs}판 통과=${res.simReport.passed}` : '캐시'}`,
  );

  // 그림은 백그라운드 생성이라 잠깐 기다렸다 받는다
  let sprite = '미도착';
  for (let k = 0; k < 8; k++) {
    await new Promise((r) => setTimeout(r, 1000));
    const img = await fetch(`${BASE}/api/sprite/${res.archetype.id}`);
    if (img.ok) {
      const buf = Buffer.from(await img.arrayBuffer());
      const path = `${OUT}/${i + 1}-${res.archetype.name}.png`;
      writeFileSync(path, buf);
      sprite = `${Math.round(buf.length / 1024)}KB (${k + 1}초)`;
      break;
    }
  }
  console.log(`   그림  ${sprite}`);
  rows.push({
    name: res.archetype.name,
    ms,
    tier: res.instance.tier,
    atk: res.instance.stats.atk,
    sprite,
  });
}

const times = rows.map((r) => r.ms).sort((a, b) => a - b);
const gotSprite = rows.filter((r) => r.sprite !== '미도착').length;

console.log('\n═══ 요약 ═══');
console.log(`성공 ${rows.length} · 불성립 ${nonsense} · 실패 ${failed} (총 ${CASES.length})`);
if (times.length) {
  console.log(
    `응답  최소 ${times[0]}ms · 중앙 ${times[Math.floor(times.length / 2)]}ms · 최대 ${times[times.length - 1]}ms`,
  );
}
console.log(`그림  ${gotSprite}/${rows.length} 도착`);

const usage = await fetch(`${BASE}/api/forge/usage`).then(j<Record<string, number>>);
console.log(
  `토큰  입력 ${usage.input} · 출력 ${usage.output} · 캐시읽기 ${usage.cacheRead} (적중률 ${usage.cacheHitRatio})`,
);
console.log(`평균 LLM ${usage.avgMs}ms · 누적 호출 ${usage.calls}회`);
console.log(`\n그림 저장 위치: ${OUT}`);
