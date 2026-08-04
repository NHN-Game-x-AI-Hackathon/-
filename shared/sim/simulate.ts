/**
 * 셀프플레이 검증 시뮬레이터. 소유: 공동 (shared/ — 수정 시 팀 공지)
 *
 * ★ 이 파일이 이 게임의 안전장치다.
 *
 * LLM 은 "서리 물린 강철검"이라는 이름과 효과를 지어낼 수 있지만, 그게 밸런스를
 * 깨는지는 판단하지 못한다. 그래서 만들어진 장비를 여기서 200판 돌려보고,
 * 기준 밴드를 벗어나면 내보내지 않는다.
 *
 * 서버(프리베이크)와 클라이언트(Web Worker)가 **반드시 이 파일 하나만** 쓴다.
 * 각자 구현하면 "서버는 통과, 클라는 실패" 같은 상황이 생기고, 그때는 어느 쪽이
 * 맞는지 판정할 방법이 없다.
 *
 * ⚠️ 실제 전투의 축소 모형이다. 지형·넉백·대시 무적은 모델에 없다.
 *    목적은 "정확한 재현"이 아니라 **"터무니없는 수치를 걸러내는 것"**이다.
 *    데미지 공식만은 computeDamage() 를 그대로 써서 전투와 어긋나지 않게 한다.
 */

import { PLAYER_BASE, SIM_BAND, SIM_RUNS, WEAPON_SPEC } from '../constants';
import { addStats, computeDamage, seededRng } from '../formula';
import type { Option, SimReport, Stats, WeaponClass } from '../types';

// ── 기준 상대 ──────────────────────────────────
// 1-3 구간의 일반 몹을 기준으로 삼는다. 여기서 통과하면 1-1 은 쉽고 보스는 어렵다.
// 값을 바꾸면 이미 통과한 모든 장비의 판정이 뒤집히므로 함부로 건드리지 않는다.

const REF_MOB_HP = 420;
const REF_MOB_DEF = 12;
const REF_MOB_ATK = 26;

/**
 * ★ 나머지 장비. 검사 대상 아이템 **하나만** 들려 보내면 안 된다.
 *
 * 처음에 PLAYER_BASE + 대상 아이템 만으로 돌렸더니, 플레이어가 방어구 없이
 * 맨몸으로 중반 몹과 싸우는 모양이 되어 정상적인 아이템의 68%가 탈락했다.
 * 아이템이 나빠서가 아니라 모델이 틀린 것이다 — 실제로는 슬롯이 넷이고
 * 그 중 하나만 바뀐다.
 *
 * 그래서 "평균적인 나머지 세 칸"을 고정값으로 깔고, 그 위에 대상을 얹는다.
 * 값은 common~rare 방어구 3점의 대략치다. 바꾸면 통과 기준이 통째로 움직이므로
 * 반드시 `npm run sim:calibrate` 로 재보정할 것.
 */
const REF_LOADOUT: Stats = {
  atk: 0,
  hp: 90,
  def: 22,
  crit: 0,
  critDmg: 0,
  atkSpd: 0,
  move: 0,
};
/** 몹이 때리는 간격 */
const REF_MOB_SWING_MS = 1400;
/** 플레이어가 피하는 비율 — 사람이 완벽하지 않다는 가정 */
const REF_DODGE_RATE = 0.45;
/** 한 판 제한 시간. 넘으면 실패로 센다 */
const RUN_CAP_MS = 45_000;
/** 시뮬 한 틱 */
const TICK_MS = 50;

/**
 * 비율 판정의 분모.
 *
 * ⚠️ 짐작으로 정하지 말 것. `npm run sim:calibrate` 로 실제 분포를 재서 넣는다.
 *    처음에 24,000 으로 짐작해 넣었다가 실제(≈6,700)와 3.6배 어긋났고,
 *    그 결과 **모든 등급이 밴드 아래로 떨어져 AI가 만든 장비가 하나도 통과하지 못했다.**
 *    LLM 은 멀쩡히 동작하는데 화면에는 "균형을 잃어 부서졌다" 만 뜨는 상태였다.
 *
 * 2026-08-04 측정: common 6,128 / rare 7,439 / epic 6,967 / unique 6,020 / legendary 6,787
 */
const BASELINE_TTK_MS = 6_700;

export interface SimInput {
  /** 장비가 더해주는 스탯 (기본 스탯 제외) */
  stats: Stats;
  options: Option[];
  weaponClass: WeaponClass;
}

// ── 옵션 해석 ──────────────────────────────────
// 전체 효과를 다 구현하지 않는다. 축소 모형에서 의미가 있는 것만 반영하고
// 나머지는 0 으로 둔다. 모르는 효과를 추측해서 넣으면 검증이 거짓말을 한다.

interface OptionRuntime {
  opt: Option;
  readyAt: number;
}

/** 옵션 하나가 이번 타격에 더하는 추가 피해와 회복 */
function applyOption(
  rt: OptionRuntime,
  now: number,
  ctx: { isCrit: boolean; baseDamage: number; hpRatio: number },
): { bonusDamage: number; heal: number; slow: number } {
  const none = { bonusDamage: 0, heal: 0, slow: 0 };
  if (now < rt.readyAt) return none;

  const o = rt.opt;
  const fires =
    o.trigger === 'on_hit' ||
    (o.trigger === 'on_crit' && ctx.isCrit) ||
    (o.trigger === 'on_hp_below' && ctx.hpRatio < 0.5);
  if (!fires) return none;

  // 조건이 붙어 있으면 절반의 확률로만 성립한다고 본다.
  // 조건을 정밀하게 모델링하면 축소 모형의 오차보다 세밀해져 의미가 없다.
  const gate = o.condition === null ? 1 : 0.5;

  rt.readyAt = now + Math.max(0, o.cooldownMs);

  switch (o.effect) {
    case 'damage':
    case 'dot':
    case 'chain':
    case 'aoe_burst':
      return { bonusDamage: ctx.baseDamage * o.magnitude * gate, heal: 0, slow: 0 };
    case 'lifesteal':
      return { bonusDamage: 0, heal: ctx.baseDamage * o.magnitude * gate, slow: 0 };
    case 'heal':
      return { bonusDamage: 0, heal: o.magnitude * 10 * gate, slow: 0 };
    case 'slow':
      return { bonusDamage: 0, heal: 0, slow: Math.min(0.6, o.magnitude * gate) };
    case 'buff_atk':
      return { bonusDamage: ctx.baseDamage * o.magnitude * 0.5 * gate, heal: 0, slow: 0 };
    default:
      // shield / knockback / buff_speed 는 이 모형에서 생존에만 기여한다.
      // 수치로 환산할 근거가 없으므로 0 으로 두고 과대평가를 피한다.
      return none;
  }
}

// ── 한 판 ──────────────────────────────────────

interface RunResult {
  ttkMs: number;
  cleared: boolean;
}

function runOnce(input: SimInput, rng: () => number): RunResult {
  // 기본 스탯 + 나머지 세 칸 + 검사 대상
  const s = addStats(addStats(PLAYER_BASE, REF_LOADOUT), input.stats);
  const spec = WEAPON_SPEC[input.weaponClass];
  // atkSpd 는 % 단위. 스윙 간격을 줄인다
  const swingMs = Math.max(80, spec.swingMs * (100 / (100 + s.atkSpd)));

  const opts: OptionRuntime[] = input.options.map((opt) => ({ opt, readyAt: 0 }));

  let mobHp = REF_MOB_HP;
  let hp = Math.max(1, s.hp);
  let nextSwing = 0;
  let nextMobSwing = REF_MOB_SWING_MS;
  let mobSlowUntil = 0;

  for (let t = 0; t <= RUN_CAP_MS; t += TICK_MS) {
    if (t >= nextSwing) {
      const roll = rng();
      const dmg = computeDamage(s.atk, s.crit, s.critDmg, REF_MOB_DEF, roll);
      const isCrit = roll < s.crit / 100;

      let total = dmg;
      let heal = 0;
      let slow = 0;
      for (const rt of opts) {
        const r = applyOption(rt, t, { isCrit, baseDamage: dmg, hpRatio: hp / s.hp });
        total += r.bonusDamage;
        heal += r.heal;
        slow = Math.max(slow, r.slow);
      }

      mobHp -= total;
      hp = Math.min(s.hp, hp + heal);
      if (slow > 0) mobSlowUntil = t + 2000;
      if (mobHp <= 0) return { ttkMs: t, cleared: true };

      nextSwing = t + swingMs;
    }

    if (t >= nextMobSwing) {
      // 슬로우가 걸려 있으면 몹의 다음 타가 늦어진다
      const interval = t < mobSlowUntil ? REF_MOB_SWING_MS * 1.5 : REF_MOB_SWING_MS;
      if (rng() > REF_DODGE_RATE) {
        hp -= computeDamage(REF_MOB_ATK, 0, 100, s.def, rng());
        if (hp <= 0) return { ttkMs: t, cleared: false };
      }
      nextMobSwing = t + interval;
    }
  }

  return { ttkMs: RUN_CAP_MS, cleared: false };
}

// ── 200판 ──────────────────────────────────────

/**
 * @param seed 같은 시드 → 같은 결과. 검증이 재현 가능해야 분쟁이 없다.
 */
export function simulate(input: SimInput, runs = SIM_RUNS, seed = 'sinsakkyo'): SimReport {
  const rng = seededRng(seed);
  const curve: number[] = [];

  let ttkSum = 0;
  let clears = 0;

  for (let i = 0; i < runs; i++) {
    const r = runOnce(input, rng);
    ttkSum += r.ttkMs;
    if (r.cleared) clears++;
    // 연출용 수렴 곡선 — 표본이 쌓이며 값이 안정되는 모습이 화면에 그려진다
    if (i % Math.max(1, Math.floor(runs / 40)) === 0) {
      curve.push(Math.round((ttkSum / (i + 1)) * 0.001 * 100) / 100);
    }
  }

  const avgTtkMs = Math.round(ttkSum / runs);
  const clearRate = clears / runs;
  const ttkRatio = avgTtkMs / BASELINE_TTK_MS;

  const passed =
    ttkRatio >= SIM_BAND.ttkMin &&
    ttkRatio <= SIM_BAND.ttkMax &&
    clearRate >= SIM_BAND.clearMin &&
    clearRate <= SIM_BAND.clearMax;

  return { runs, avgTtkMs, clearRate: Math.round(clearRate * 1000) / 1000, passed, curve };
}

/** 밴드를 벗어난 방향 — 보정기가 세게/약하게 어느 쪽으로 갈지 정하는 데 쓴다 */
export function bandVerdict(rep: SimReport): 'too_strong' | 'too_weak' | 'ok' {
  const ratio = rep.avgTtkMs / BASELINE_TTK_MS;
  if (ratio < SIM_BAND.ttkMin || rep.clearRate > SIM_BAND.clearMax) return 'too_strong';
  if (ratio > SIM_BAND.ttkMax || rep.clearRate < SIM_BAND.clearMin) return 'too_weak';
  return 'ok';
}
