/**
 * 셀프플레이 밴드 보정. `npm run sim:calibrate`
 *
 * 밴드를 손대기 전에 **반드시** 이걸 돌린다.
 *
 * 이 검증기의 목적은 "터무니없는 것을 걸러내는 것" 하나다. 등급별 파워 예산이
 * 이미 총량을 잡고 있으므로, 정상적으로 굴린 장비는 거의 다 통과해야 한다.
 * 정상 장비가 떨어지면 그건 검증이 아니라 무작위 차단이고, AI가 만든 것이
 * 플레이어에게 도달하지 못한다.
 *
 * 판정 기준
 *   · 정상 롤 통과율 ≥ 95%
 *   · 수치가 터진 것(atk 9999)은 반드시 탈락
 */

import { POWER_BUDGET, SIM_BAND } from '@shared/constants';
import { simulate } from '@shared/sim/simulate';
import type { Tier } from '@shared/types';
import { rollStats } from '../server/src/ai/verify';

const TIERS: Tier[] = ['common', 'rare', 'epic', 'unique', 'legendary'];
const SAMPLES = 40;
const BASELINE = 6_700; // simulate.ts 의 BASELINE_TTK_MS 와 같아야 한다

interface Row {
  tier: Tier;
  ratio: number;
  clear: number;
  passed: boolean;
}

const rows: Row[] = [];

for (const tier of TIERS) {
  for (let i = 0; i < SAMPLES; i++) {
    const stats = rollStats(tier, `cal-${tier}-${i}`);
    // 옵션 0~2개를 섞는다. 실제 LLM 출력이 그렇고, 옵션이 없으면 보정 루프가
    // 아무 일도 못 하므로 그 경우가 오히려 기본값이다.
    const rep = simulate({ stats, options: [], weaponClass: 'sword' }, 200, `cal-${tier}-${i}`);
    rows.push({
      tier,
      ratio: rep.avgTtkMs / BASELINE,
      clear: rep.clearRate,
      passed: rep.passed,
    });
  }
}

function pct(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))] ?? 0;
}

console.log(`표본 ${rows.length}건 (등급당 ${SAMPLES})\n`);
console.log('등급        예산   통과율   TTK비율 p05 / p50 / p95     클리어 p05 / p50');
console.log('─'.repeat(76));

for (const tier of TIERS) {
  const r = rows.filter((x) => x.tier === tier);
  const ratios = r.map((x) => x.ratio);
  const clears = r.map((x) => x.clear);
  const pass = r.filter((x) => x.passed).length;
  console.log(
    `${tier.padEnd(11)} ${String(POWER_BUDGET[tier]).padStart(4)}   ` +
      `${String(Math.round((pass / r.length) * 100)).padStart(4)}%   ` +
      `${pct(ratios, 0.05).toFixed(2)} / ${pct(ratios, 0.5).toFixed(2)} / ${pct(ratios, 0.95).toFixed(2)}          ` +
      `${pct(clears, 0.05).toFixed(2)} / ${pct(clears, 0.5).toFixed(2)}`,
  );
}

const allRatio = rows.map((x) => x.ratio);
const allClear = rows.map((x) => x.clear);
const passAll = rows.filter((x) => x.passed).length;

console.log('\n─── 전체 ───');
console.log(`통과율 ${Math.round((passAll / rows.length) * 100)}%  (목표 ≥ 95%)`);
console.log(
  `TTK 비율  p01 ${pct(allRatio, 0.01).toFixed(2)} · p50 ${pct(allRatio, 0.5).toFixed(2)} · p99 ${pct(allRatio, 0.99).toFixed(2)}`,
);
console.log(
  `클리어율  p01 ${pct(allClear, 0.01).toFixed(2)} · p50 ${pct(allClear, 0.5).toFixed(2)} · p99 ${pct(allClear, 0.99).toFixed(2)}`,
);
console.log(
  `\n현재 밴드  TTK ${SIM_BAND.ttkMin}~${SIM_BAND.ttkMax} · 클리어 ${SIM_BAND.clearMin}~${SIM_BAND.clearMax}`,
);
console.log(
  `권장 밴드  TTK ${(pct(allRatio, 0.01) * 0.8).toFixed(2)}~${(pct(allRatio, 0.99) * 1.25).toFixed(2)} · ` +
    `클리어 ${(pct(allClear, 0.01) * 0.8).toFixed(2)}~1.0   (양끝 1% 를 벗어난 것만 자르도록)`,
);

// ── 반대 방향: 터진 수치는 반드시 떨어져야 한다 ──
const monster = simulate(
  {
    stats: { atk: 9999, hp: 9999, def: 999, crit: 100, critDmg: 900, atkSpd: 0, move: 0 },
    options: [],
    weaponClass: 'sword',
  },
  200,
  'monster',
);
const useless = simulate(
  {
    stats: { atk: 0, hp: 0, def: 0, crit: 0, critDmg: 0, atkSpd: 0, move: 0 },
    options: [],
    weaponClass: 'sword',
  },
  200,
  'useless',
);
console.log('\n─── 극단값이 걸리는가 ───');
console.log(
  `수치 터진 것  TTK비율 ${(monster.avgTtkMs / BASELINE).toFixed(2)} · 통과=${monster.passed}  ${monster.passed ? '❌ 걸러야 한다' : '✅ 걸림'}`,
);
console.log(
  `쓸모없는 것   TTK비율 ${(useless.avgTtkMs / BASELINE).toFixed(2)} · 클리어 ${useless.clearRate} · 통과=${useless.passed}  ${useless.passed ? '❌ 걸러야 한다' : '✅ 걸림'}`,
);
