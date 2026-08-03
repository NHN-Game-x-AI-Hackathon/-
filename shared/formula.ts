/**
 * 결정적 계산. 전투·시뮬레이터·서버 검증이 **모두 이 파일을 쓴다.**
 * 두 곳이 다른 계산을 하면 AI가 만든 아이템의 검증이 무의미해진다.
 */

import {
  DESTROY_BASE,
  DESTROY_PER_EXTRA_ITEM,
  DESTROY_TIER_MOD,
  POINT_VALUE,
  POWER_BUDGET,
  ROLL_VARIANCE,
} from './constants';
import type { Effect, Option, Stats, Tier } from './types';

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * 상한을 거는 자리에서만 쓴다.
 * 반올림은 위로 튈 수 있어서, 예산에 맞춰 축소한 직후 반올림하면 총합이 상한을
 * 도로 넘는다(common 기준 115.00 → 115.05). 상한은 넘지 않는 것이 전부이므로
 * 여기서는 항상 내림한다. 음수(move 페널티)도 내림이 안전한 방향이다.
 */
const floor2 = (n: number): number => Math.floor(n * 100) / 100;

// ── 파워 예산 ──────────────────────────────────

/** 스탯 묶음이 소비한 포인트 총량 */
export function statsToPoints(s: Stats): number {
  return (
    s.atk / POINT_VALUE.atk +
    s.hp / POINT_VALUE.hp +
    s.def / POINT_VALUE.def +
    s.crit / POINT_VALUE.crit +
    s.critDmg / POINT_VALUE.critDmg +
    s.atkSpd / POINT_VALUE.atkSpd +
    s.move / POINT_VALUE.move
  );
}

/**
 * ★ 예산 초과 시 전 스탯을 비례 축소한다.
 * JSON Schema는 minimum/maximum을 지원하지 않으므로,
 * LLM이 어떤 숫자를 보내든 반드시 이 함수를 통과시켜야 한다.
 */
export function clampToBudget(s: Stats, tier: Tier): Stats {
  const budget = POWER_BUDGET[tier] * (1 + ROLL_VARIANCE);
  const used = statsToPoints(s);
  if (used <= budget || used === 0) return s;

  const k = budget / used;
  return {
    atk: floor2(s.atk * k),
    hp: floor2(s.hp * k),
    def: floor2(s.def * k),
    crit: floor2(s.crit * k),
    critDmg: floor2(s.critDmg * k),
    atkSpd: floor2(s.atkSpd * k),
    move: floor2(s.move * k),
  };
}

// ── 옵션 안전 범위 ──────────────────────────────

/** 효과별 magnitude 상한 — 스키마로 막을 수 없으므로 코드로 막는다 */
export const MAGNITUDE_CAP: Record<Effect, number> = {
  damage: 3.0,
  aoe_burst: 2.5,
  heal: 0.3,
  shield: 0.5,
  buff_atk: 0.6,
  buff_speed: 0.5,
  slow: 0.6,
  dot: 1.5,
  chain: 1.0,
  lifesteal: 0.15,
  knockback: 400,
};

export const MAX_DURATION_MS = 10_000;
export const MAX_COOLDOWN_MS = 30_000;

export function clampOption(o: Option): Option {
  const cap = MAGNITUDE_CAP[o.effect] ?? 1;
  return {
    ...o,
    magnitude: round2(Math.min(Math.max(o.magnitude, 0), cap)),
    durationMs: Math.round(Math.min(Math.max(o.durationMs, 0), MAX_DURATION_MS)),
    cooldownMs: Math.round(Math.min(Math.max(o.cooldownMs, 0), MAX_COOLDOWN_MS)),
  };
}

// ── 대장간 확률 ────────────────────────────────

/** 파괴 확률 (GDD §8.3). 보호 주문서 사용 시 0 */
export function destroyChance(itemCount: number, targetTier: Tier, hasProtect: boolean): number {
  if (hasProtect) return 0;
  const extra = Math.max(0, itemCount - 2) * DESTROY_PER_EXTRA_ITEM;
  return round2(DESTROY_BASE + extra + DESTROY_TIER_MOD[targetTier]);
}

// ── 전투 ──────────────────────────────────────

/**
 * 데미지 계산 — 전투와 시뮬레이터 공용.
 * @param rng 0..1 균등난수. 시뮬은 시드 기반 난수를 넣어 결정성을 보장한다.
 */
export function computeDamage(
  atk: number,
  crit: number,
  critDmg: number,
  def: number,
  rng: number,
): number {
  const isCrit = rng < crit / 100;
  const raw = atk * (isCrit ? critDmg / 100 : 1);
  return Math.max(1, Math.round(raw * (100 / (100 + def))));
}

/** 두 스탯 묶음을 합산 (기본 + 장비) */
export function addStats(a: Stats, b: Stats): Stats {
  return {
    atk: a.atk + b.atk,
    hp: a.hp + b.hp,
    def: a.def + b.def,
    crit: a.crit + b.crit,
    critDmg: a.critDmg + b.critDmg,
    atkSpd: a.atkSpd + b.atkSpd,
    move: a.move + b.move,
  };
}

// ── 시드 난수 (결정적) ──────────────────────────

/**
 * mulberry32. 같은 시드 → 같은 수열.
 * 셀프플레이 검증이 재현 가능해야 하므로 Math.random()을 쓰지 않는다.
 */
export function seededRng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
