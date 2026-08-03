/**
 * 조합 로직 검증. API 키 없이 도는 부분만 다룬다.
 *
 * 여기서 지키려는 것은 하나다 — **LLM 출력을 그대로 믿지 않는다.**
 * 스키마는 열거값까지만 막고, 범위·총량은 코드가 막는다. 그 코드가 실제로
 * 막는지 확인하지 않으면 "AI가 만들고 엔진이 검증한다"는 말이 거짓이 된다.
 */

import { POWER_BUDGET, ROLL_VARIANCE, SIM_RUNS } from '@shared/constants';
import { MAGNITUDE_CAP, statsToPoints } from '@shared/formula';
import { simulate } from '@shared/sim/simulate';
import type { Tier } from '@shared/types';
import { describe, expect, it } from 'vitest';
import { recipeKey } from '../../server/src/ai/forgeService';
import type { LlmForgeOutput } from '../../server/src/ai/schema';
import { rollStats, sanitizeName, verify } from '../../server/src/ai/verify';

// ── 레시피 키 ──────────────────────────────────

describe('recipeKey', () => {
  it('넣은 순서가 달라도 같은 키가 된다', () => {
    // 3×3 어느 칸에 놓았는지로 캐시가 갈리면 히트율이 바닥난다
    expect(recipeKey(['b', 'a', 'c'])).toBe(recipeKey(['c', 'b', 'a']));
  });

  it('개수는 구분한다', () => {
    // 점액 ×2 와 ×8 은 다른 조합이다
    expect(recipeKey(['a', 'a'])).not.toBe(recipeKey(['a', 'a', 'a']));
  });

  it('같은 재료 묶음은 항상 같은 문자열', () => {
    expect(recipeKey(['x', 'y', 'x'])).toBe('x*2+y');
  });
});

// ── 이름 ───────────────────────────────────────

describe('sanitizeName', () => {
  it('등급·레벨이 든 이름을 거부한다', () => {
    // "레벨 2 검" 같은 이름이 통과하면 이 게임의 매력이 죽는다
    expect(sanitizeName('레벨 2 검')).toBeNull();
    expect(sanitizeName('강화된 검')).toBeNull();
  });

  it('제어문자·제로폭을 제거한다', () => {
    expect(sanitizeName('서리​물린검')).toBe('서리물린검');
  });

  it('너무 짧거나 긴 이름을 거부한다', () => {
    expect(sanitizeName('검')).toBeNull();
    expect(sanitizeName('아'.repeat(20))).toBeNull();
  });

  it('정상 이름은 통과시킨다', () => {
    expect(sanitizeName('  서리 물린  강철검 ')).toBe('서리 물린 강철검');
  });
});

// ── 스탯 예산 ──────────────────────────────────

describe('rollStats', () => {
  const tiers: Tier[] = ['common', 'rare', 'epic', 'unique', 'legendary'];

  it('어떤 등급이든 파워 예산을 넘지 않는다', () => {
    for (const tier of tiers) {
      for (let i = 0; i < 50; i++) {
        const s = rollStats(tier, `seed-${tier}-${i}`);
        const cap = POWER_BUDGET[tier] * (1 + ROLL_VARIANCE);
        expect(statsToPoints(s), `${tier} #${i} 예산 초과`).toBeLessThanOrEqual(cap + 0.01);
      }
    }
  });

  it('같은 시드는 같은 결과 — 캐시가 "결과의 캐시"로 성립하려면 필수', () => {
    expect(rollStats('epic', 'same')).toEqual(rollStats('epic', 'same'));
  });

  it('공격력은 반드시 붙는다', () => {
    // atk 0 인 무기는 옵션이 아무리 좋아도 못 쓴다
    for (let i = 0; i < 20; i++) {
      expect(rollStats('rare', `atk-${i}`).atk).toBeGreaterThan(0);
    }
  });
});

// ── ★ 적대적 LLM 출력 ───────────────────────────

function llmOut(over: Partial<LlmForgeOutput> = {}): LlmForgeOutput {
  return {
    verdict: 'valid',
    reason_ko: '',
    result_name: '서리 물린 강철검',
    category: 'sword',
    tier_hint: 'rare',
    flavor_ko: '벼려낸 자리에 서리가 앉는다.',
    options: [],
    visual: { blade_id: 1, hilt_id: 1, palette_id: 1, motif_id: 0 },
    ...over,
  };
}

describe('verify — LLM 출력을 적대적 입력으로 취급한다', () => {
  it('magnitude 999 를 상한으로 깎는다', () => {
    const res = verify(
      llmOut({
        options: [
          {
            trigger: 'on_hit',
            condition: null,
            effect: 'damage',
            magnitude: 999,
            duration_ms: 0,
            cooldown_ms: 1000,
            flavor_ko: '',
          },
        ],
      }),
      'seed-magnitude',
    );
    if (!res.ok) {
      // 밸런스 검증에서 떨어지는 것도 "막았다"는 뜻이므로 통과로 본다
      expect(res.reasonKo).toBeTruthy();
      return;
    }
    const m = res.options[0]?.magnitude ?? 0;
    expect(m, 'magnitude 상한이 안 먹었다').toBeLessThanOrEqual(MAGNITUDE_CAP.damage);
  });

  it('열거값 밖의 effect 를 통째로 버린다', () => {
    const res = verify(
      llmOut({
        options: [
          {
            trigger: 'on_hit',
            condition: null,
            effect: 'instant_win',
            magnitude: 1,
            duration_ms: 0,
            cooldown_ms: 0,
            flavor_ko: '',
          },
        ],
      }),
      'seed-effect',
    );
    if (res.ok) expect(res.options).toHaveLength(0);
  });

  it('범위 밖 visual id 를 부품 개수로 접는다', () => {
    const res = verify(
      llmOut({ visual: { blade_id: -7, hilt_id: 9999, palette_id: 3.9, motif_id: 0 } }),
      'seed-visual',
    );
    if (res.ok) {
      expect(res.visual.bladeId).toBeGreaterThanOrEqual(0);
      expect(res.visual.bladeId).toBeLessThan(8);
      expect(res.visual.hiltId).toBeLessThan(6);
      expect(Number.isInteger(res.visual.paletteId)).toBe(true);
    }
  });

  it('카테고리를 지어내면 거부한다', () => {
    const res = verify(llmOut({ category: 'railgun' as never }), 'seed-cat');
    expect(res.ok).toBe(false);
  });

  it('nonsense 는 사유를 그대로 돌려준다', () => {
    const res = verify(
      llmOut({ verdict: 'nonsense', reason_ko: '바위는 단검을 벼릴 재료가 아니다.' }),
      'seed-nonsense',
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reasonKo).toContain('바위');
  });

  it('사유가 비어 있어도 사람이 읽을 문장을 낸다', () => {
    const res = verify(llmOut({ verdict: 'nonsense', reason_ko: '' }), 'seed-empty');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reasonKo.length).toBeGreaterThan(0);
  });
});

// ── 시뮬레이터 ─────────────────────────────────

describe('simulate', () => {
  const input = {
    stats: rollStats('rare', 'sim-seed'),
    options: [],
    weaponClass: 'sword' as const,
  };

  it('같은 시드는 같은 리포트 — 검증이 재현 가능해야 분쟁이 없다', () => {
    expect(simulate(input, 50, 'fixed')).toEqual(simulate(input, 50, 'fixed'));
  });

  it('요청한 판수를 돌고 연출용 곡선을 만든다', () => {
    const rep = simulate(input, SIM_RUNS, 'curve');
    expect(rep.runs).toBe(SIM_RUNS);
    expect(rep.curve.length).toBeGreaterThan(5);
    expect(rep.clearRate).toBeGreaterThanOrEqual(0);
    expect(rep.clearRate).toBeLessThanOrEqual(1);
  });

  it('터무니없이 센 장비는 밴드를 벗어난다', () => {
    const monster = simulate(
      {
        stats: { atk: 9999, hp: 9999, def: 999, crit: 100, critDmg: 900, atkSpd: 0, move: 0 },
        options: [],
        weaponClass: 'sword',
      },
      50,
      'monster',
    );
    expect(monster.passed, '말도 안 되는 수치가 검증을 통과했다').toBe(false);
  });
});
