import type { Condition, Option, Stats } from '@shared/types';

/**
 * 장비 옵션 런타임. 소유: 전투 트랙.
 *
 * ★ 이게 없던 동안 옵션은 **검증 시뮬에만 존재하는 거짓말**이었다.
 *   AI가 "베인 자리가 계속 벌어진다(dot 6)"를 붙여 주고, 검증기가 200판을 돌려
 *   통과시키고, 화면에도 적혀 있는데, 정작 몹은 아무 일도 겪지 않았다.
 *   여기서 그 약속을 지킨다.
 *
 * 설계 원칙
 *  1. **피해는 언제나 최종 피해의 배수로 계산한다.** 절대값을 새로 만들면
 *     검증 시뮬(shared/sim)의 파워 예산과 어긋나 밸런스가 즉시 붕괴한다.
 *  2. 쿨다운은 옵션 인스턴스별로 센다. 같은 효과 2개는 각각 돈다.
 *  3. 이 모듈은 그리지 않고 판정하지 않는다 — "무엇이 일어나야 하는가"만 돌려준다.
 *     실제 적용(몹 피해·힐·버프)은 호출자(StageScene)가 한다.
 */

export type OptionTrigger =
  | 'on_hit'
  | 'on_crit'
  | 'on_kill'
  | 'on_dodge'
  | 'on_damaged'
  | 'on_hp_below';

/** 한 번의 발동이 요청하는 일들. 호출자가 이걸 보고 세계를 바꾼다 */
export interface OptionOutcome {
  /** 때린 대상에게 추가로 넣을 즉발 피해 */
  bonusDamage: number;
  /** 주변으로 퍼질 피해 (aoe_burst / chain). radius=0 이면 없음 */
  splash: { damage: number; radius: number; chain: boolean } | null;
  /** 지속 피해 — 대상에게 durationMs 동안 tick */
  dot: { dps: number; durationMs: number } | null;
  /** 플레이어 회복량 */
  heal: number;
  /** 피해 흡수막 */
  shield: number;
  /** 곱연산 버프 (1.0 = 없음) */
  atkMul: number;
  speedMul: number;
  buffMs: number;
  /** 대상 둔화 (0..0.6) */
  slow: number;
  slowMs: number;
  /** 추가 넉백 px/s */
  knockback: number;
  /** 화면에 띄울 발동 문구 — 옵션이 일했다는 증거 */
  flavors: string[];
}

function empty(): OptionOutcome {
  return {
    bonusDamage: 0,
    splash: null,
    dot: null,
    heal: 0,
    shield: 0,
    atkMul: 1,
    speedMul: 1,
    buffMs: 0,
    slow: 0,
    slowMs: 0,
    knockback: 0,
    flavors: [],
  };
}

export interface TriggerContext {
  trigger: OptionTrigger;
  /** 이번 타격의 최종 피해 (옵션 이전) */
  baseDamage: number;
  isCrit: boolean;
  hpRatio: number;
  enemyCount: number;
  comboCount: number;
  /** 플레이어 최대 체력 — heal/shield 를 비율로 환산한다 */
  maxHp: number;
}

function conditionMet(c: Condition | null, ctx: TriggerContext): boolean {
  if (c === null) return true;
  const v =
    c.type === 'hp_ratio'
      ? ctx.hpRatio * 100
      : c.type === 'enemy_count'
        ? ctx.enemyCount
        : ctx.comboCount;
  return c.op === 'lt' ? v < c.value : v > c.value;
}

export class OptionRuntime {
  /** 옵션 → 다음 사용 가능 시각(ms). 배열 인덱스가 아니라 객체 참조로 센다 */
  private readonly readyAt = new Map<Option, number>();
  private options: readonly Option[] = [];

  /** 착용이 바뀔 때마다 부른다. 쿨다운은 유지된다 — 갈아끼워 쿨을 초기화하는 악용 방지 */
  setOptions(options: readonly Option[]): void {
    this.options = options;
  }

  get count(): number {
    return this.options.length;
  }

  /**
   * 트리거를 흘려보내고 일어나야 할 일을 모은다.
   * @param now combatNow(scene) — 실제로 멈추는 전투 시계
   */
  fire(now: number, ctx: TriggerContext): OptionOutcome {
    const out = empty();
    if (this.options.length === 0) return out;

    for (const o of this.options) {
      if (o.trigger !== ctx.trigger) continue;
      if ((this.readyAt.get(o) ?? 0) > now) continue;
      if (!conditionMet(o.condition, ctx)) continue;

      // magnitude 는 검증기(clampOption)를 통과한 값이다. 여기서 다시 키우지 않는다
      const m = o.magnitude;
      const dur = Math.max(0, o.durationMs);
      let fired = true;

      switch (o.effect) {
        case 'damage':
          out.bonusDamage += ctx.baseDamage * (m / 100);
          break;
        case 'aoe_burst':
          out.splash = {
            damage: ctx.baseDamage * (m / 100),
            radius: 90,
            chain: false,
          };
          break;
        case 'chain':
          out.splash = {
            damage: ctx.baseDamage * (m / 100),
            radius: 150,
            chain: true,
          };
          break;
        case 'dot':
          out.dot = { dps: ctx.baseDamage * (m / 100), durationMs: dur > 0 ? dur : 3000 };
          break;
        case 'lifesteal':
          out.heal += ctx.baseDamage * (m / 100);
          break;
        case 'heal':
          out.heal += ctx.maxHp * (m / 100);
          break;
        case 'shield':
          out.shield += ctx.maxHp * (m / 100);
          break;
        case 'buff_atk':
          out.atkMul *= 1 + m / 100;
          out.buffMs = Math.max(out.buffMs, dur > 0 ? dur : 4000);
          break;
        case 'buff_speed':
          out.speedMul *= 1 + m / 100;
          out.buffMs = Math.max(out.buffMs, dur > 0 ? dur : 3000);
          break;
        case 'slow':
          out.slow = Math.max(out.slow, Math.min(0.6, m / 100));
          out.slowMs = Math.max(out.slowMs, dur > 0 ? dur : 2000);
          break;
        case 'knockback':
          out.knockback += m * 8;
          break;
        default:
          fired = false;
      }

      if (!fired) continue;
      this.readyAt.set(o, now + Math.max(0, o.cooldownMs));
      if (o.flavorKo) out.flavors.push(o.flavorKo);
    }
    return out;
  }
}

/** 착용 중인 모든 장비의 옵션을 한 줄로 모은다 */
export function collectOptions(
  gear: Record<string, { archetype: { options: Option[] } } | null>,
): Option[] {
  const out: Option[] = [];
  for (const item of Object.values(gear)) {
    if (item) out.push(...item.archetype.options);
  }
  return out;
}

/** 버프가 곱해진 실효 스탯 */
export function withBuffs(base: Stats, atkMul: number, speedMul: number): Stats {
  return { ...base, atk: base.atk * atkMul, move: base.move * speedMul };
}
