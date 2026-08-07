/**
 * 게임 수치 상수. 밸런싱은 이 파일 하나만 고치면 되도록 유지한다.
 * 출처: 기획/GDD_v0.2.md · 개발문서/03_데이터모델.md
 */

import type { Difficulty, Stats, Tier, WeaponClass } from './types';

// ── 인벤토리 / 세션 ────────────────────────────

export const INVENTORY_SIZE = 40;
export const FORGE_SLOTS = 9; // 3×3
export const FORGE_SCROLL_SLOTS = 2;
/**
 * 같은 아이템(원형)을 한 조합에 넣을 수 있는 최대 개수 (260805 결정 6).
 * "일반검 5개" 도 유효한 조합이다 — recipeKey 가 개수를 구분하므로
 * 일반검 ×2 와 ×5 는 서로 다른 레시피가 된다 (결정 5).
 */
export const FORGE_PER_ITEM_CAP = 5;
export const SESSION_CAP_MS = 60 * 60 * 1000; // 60분 하드캡

export const ENERGY_MAX = 5;
export const ENERGY_REGEN_MS = 12 * 60 * 1000;
/** P0/데모에서는 무제한 — 심사자가 막히면 안 된다 (GDD §11) */
export const ENERGY_UNLIMITED = true;

// ── 플레이어 기본값 ────────────────────────────

export const PLAYER_BASE: Stats = {
  atk: 10,
  hp: 100,
  def: 0,
  crit: 0,
  critDmg: 150,
  atkSpd: 0,
  move: 0,
};

export const STARTER_WEAPON_ATK = 5;
/**
 * GDD 시작 상태의 "기본검". 실제 원형 id 다 —
 * 서버 DB(tools/seedDb.ts)에도 같은 id 로 들어 있어야 이 검을 대장간에 넣을 수 있다.
 */
export const STARTER_WEAPON_ID = 'wpn_rusty_trainer';
export const MOVE_SPEED_PX = 220;
export const DASH_DISTANCE_PX = 160;
export const DASH_IFRAMES = 8;
export const DASH_COOLDOWN_MS = 1200;
export const HIT_IFRAME_MS = 600;

// ── 등급 ──────────────────────────────────────

export const TIERS: readonly Tier[] = ['common', 'rare', 'epic', 'unique', 'legendary'] as const;

export const POWER_BUDGET: Record<Tier, number> = {
  common: 100,
  rare: 145,
  epic: 210,
  unique: 300,
  legendary: 420,
};

export const OPTION_COUNT: Record<Tier, [number, number]> = {
  common: [0, 1],
  rare: [1, 2],
  epic: [2, 3],
  unique: [3, 3],
  legendary: [3, 4],
};

export const TIER_COLOR: Record<Tier, string> = {
  common: '#9aa0a6',
  rare: '#4a90d9',
  epic: '#9b59d0',
  unique: '#e08a2e',
  legendary: '#d94c3d',
};

export const TIER_LABEL_KO: Record<Tier, string> = {
  common: '일반',
  rare: '레어',
  epic: '에픽',
  unique: '유니크',
  legendary: '레전드리',
};

// ── 스탯 환산 (1 포인트가 사는 수치) ─────────────

export const POINT_VALUE: Record<keyof Stats, number> = {
  atk: 1.0,
  hp: 2.0,
  def: 0.67,
  crit: 0.125,
  critDmg: 1.67,
  atkSpd: 0.1,
  move: 0.25,
};

/** 예산 × (1 ± ROLL_VARIANCE) */
export const ROLL_VARIANCE = 0.15;
/** 배분받은 스탯은 최소 이만큼 보장 */
export const ROLL_MIN_SHARE = 0.15;
export const ROLL_STAT_COUNT: [number, number] = [2, 4];

// ── 무기 클래스 ────────────────────────────────

export interface WeaponSpec {
  /** 스프라이트 파일 접두어 */
  prefix: string;
  combo: number;
  swingMs: number;
  /** px, grip_main 기준. 원거리는 투사체 사거리 표기용 */
  reach: number;
  /** deg */
  arc: number;
  hands: 1 | 2;
  /** P0 구현 대상인가 */
  p0: boolean;
  /** 있으면 원거리 무기 — 부채꼴 대신 투사체를 쏜다. pierce = 관통 대상 수(기본 1) */
  projectile?: { speed: number; range: number; pierce?: number };
}

export const WEAPON_SPEC: Record<WeaponClass, WeaponSpec> = {
  sword: { prefix: 'sw', combo: 3, swingMs: 350, reach: 64, arc: 90, hands: 1, p0: true },
  greatsword: { prefix: 'gs', combo: 2, swingMs: 650, reach: 96, arc: 150, hands: 2, p0: true },
  dagger: { prefix: 'dg', combo: 4, swingMs: 200, reach: 44, arc: 70, hands: 1, p0: true },
  spear: { prefix: 'sp', combo: 3, swingMs: 450, reach: 120, arc: 45, hands: 2, p0: false },
  axe: { prefix: 'ax', combo: 2, swingMs: 480, reach: 72, arc: 120, hands: 1, p0: false },
  // 원거리 3종 — 근접(34~36 DPS)보다 낮게 잡는다. 거리 자체가 방어력이다 (결정 17)
  bow: {
    prefix: 'bw',
    combo: 1,
    swingMs: 620,
    reach: 560,
    arc: 0,
    hands: 2,
    p0: false,
    projectile: { speed: 980, range: 560 },
  },
  gun: {
    prefix: 'gn',
    combo: 3,
    swingMs: 240,
    reach: 460,
    arc: 0,
    hands: 1,
    p0: false,
    projectile: { speed: 1500, range: 460 },
  },
  staff: {
    prefix: 'st',
    combo: 1,
    swingMs: 520,
    reach: 520,
    arc: 0,
    hands: 2,
    p0: false,
    projectile: { speed: 760, range: 520, pierce: 2 },
  },
};

/** UI·프롬프트 공용 한글 라벨. 화면에 'sword' 같은 원문이 새면 안 된다 */
export const WEAPON_CLASS_KO: Record<WeaponClass, string> = {
  sword: '검',
  greatsword: '대검',
  dagger: '단검',
  spear: '창',
  axe: '도끼',
  bow: '활',
  gun: '총',
  staff: '스테프',
};

export const COMBO_RECOVERY_MS = 250;

/** 스프라이트 규격 — 어기면 전 무기 재작업이다 */
export const SPRITE_CANVAS = 96;
export const SPRITE_GRIP_MAIN: [number, number] = [24, 24];

// ── 난이도 ────────────────────────────────────

export const DIFFICULTY_MOD: Record<Difficulty, { hp: number; atk: number; maxTier: Tier }> = {
  easy: { hp: 1.0, atk: 1.0, maxTier: 'epic' },
  normal: { hp: 1.6, atk: 1.4, maxTier: 'unique' },
  hard: { hp: 2.5, atk: 1.9, maxTier: 'legendary' },
};

/** 하드 해금: 노말을 이 시간 안에 클리어 */
export const HARD_UNLOCK_MS = 20 * 60 * 1000;

// ── 스테이지 회차 스케일링 ──────────────────────

export interface StageScale {
  hpAtk: number;
  mobCount: number;
  tierUp: number;
  matDrop: number;
}

export const STAGE_SCALE: readonly StageScale[] = [
  { hpAtk: 1.0, mobCount: 1.0, tierUp: 0.0, matDrop: 1.0 },
  { hpAtk: 1.15, mobCount: 1.15, tierUp: 0.05, matDrop: 1.2 },
  { hpAtk: 1.32, mobCount: 1.3, tierUp: 0.12, matDrop: 1.4 },
  { hpAtk: 1.52, mobCount: 1.45, tierUp: 0.2, matDrop: 1.6 },
  { hpAtk: 1.75, mobCount: 1.6, tierUp: 0.3, matDrop: 1.8 },
] as const;

/** visit은 1부터. 5회차 이상은 고정 */
export function stageScale(visit: number): StageScale {
  const i = Math.min(Math.max(visit, 1), STAGE_SCALE.length) - 1;
  return STAGE_SCALE[i]!;
}

// ── 보스 HP 스케일링 ───────────────────────────

export const BOSS_BASE_HP = 1800;
export const BOSS_HP_PER_STAGE = 0.25;

/** 파밍을 많이 해도 보스전 길이가 90~120초로 유지되도록 */
export function bossHp(stageClearCount: number, d: Difficulty): number {
  return Math.round(
    BOSS_BASE_HP * (1 + BOSS_HP_PER_STAGE * stageClearCount) * DIFFICULTY_MOD[d].hp,
  );
}

// ── 드랍 ──────────────────────────────────────

export const DROP_RATE = { normalMob: 0.12, elite: 0.6, boss: 1.0 } as const;

/** [common, rare, epic, unique, legendary] — 합 1 */
export const DROP_TIER_TABLE: Record<'normalMob' | 'elite' | 'boss', readonly number[]> = {
  normalMob: [0.68, 0.27, 0.05, 0.0, 0.0],
  elite: [0.3, 0.5, 0.18, 0.02, 0.0],
  boss: [0.0, 0.4, 0.45, 0.15, 0.0],
};

export const BOSS_DROP_COUNT = 2;
/** 드랍의 이 비율은 타 플레이어가 각인한 아이템에서 뽑는다 */
export const GLOBAL_POOL_RATIO = 0.35;

// ── 대장간 확률 (260805 결정 7·9·10) ─────────────

/** 첫 N회 조합은 게이트 100% — 심사자가 하이라이트를 반드시 보게 한다 */
export const ONBOARDING_FORGE_COUNT = 3;

/**
 * ★ 벼리기 성공 게이트. 발견 상태에 따라 확률이 다르다.
 *
 * - rediscover 내가 이미 발견한 조합 = 아는 레시피. 실패하면 배신감만 남는다 → 확정
 * - discover   남이 발견한 조합을 따라 만드는 것 — 결과가 보이는 만큼 확률도 높다
 * - first      세상에 없는 조합 — 물음표. 낮아야 발견의 가치가 생긴다 (결정 9)
 *
 * 변이 주문서는 두 상태 모두에 적용된다 (결정 10).
 * 게이트에서 떨어지면 outcome='failed' — LLM 호출 0회, 캐시에 아무것도 남기지 않는다.
 * 성립 여부를 숨겨야 물음표의 긴장이 유지된다.
 */
export const FORGE_SUCCESS = {
  rediscover: 1.0,
  discover: { base: 0.6, mutate1: 0.75, mutate2: 0.9 },
  first: { base: 0.25, mutate1: 0.4, mutate2: 0.55 },
} as const;

/**
 * 최초 발견자의 **개체**에만 붙는 스탯 보정 (260805 결정 11).
 * 도감 원형의 수치는 모두에게 같다 — 초판 한 자루만 이만큼 더 세다.
 * 원형 자체를 올리면 이후 제작자 전원이 혜택을 받아 "최초"의 의미가 사라진다.
 */
export const FIRST_DISCOVERY_STAT_BONUS = 1.15;

/**
 * 마일스톤 적립 (260805 결정 2·3·15).
 * 발견(개인)이 마일스톤의 원천이다. 최초 발견의 주 보상은 랭킹·각인·초판이고,
 * 마일스톤은 "발견이기도 하므로" 조금 더 받는 정도로 둔다.
 */
export const MILESTONE_ON_DISCOVERY = 1;
export const MILESTONE_ON_FIRST_DISCOVERY = 3;

/** @deprecated 260805 결정으로 FORGE_SUCCESS 게이트로 대체. 데모 폴백 UI 만 참조 */
export const DISCOVERY_RATE = { base: 0.08, mutate1: 0.2, mutate2: 0.4 } as const;

export const DESTROY_BASE = 0.06;
export const DESTROY_PER_EXTRA_ITEM = 0.01;
export const DESTROY_TIER_MOD: Record<Tier, number> = {
  common: 0,
  rare: 0,
  epic: 0.02,
  unique: 0.05,
  legendary: 0.09,
};

/**
 * 인게임 주문서 드랍 (260807) — **극악**이다. 상점이 주 수급이고,
 * 이건 "오늘 운이 좋았다"를 만드는 장치다. 몹 1마리당 확률.
 */
export const SCROLL_DROP_RATE = 0.004;

export const SCROLL_COST: Record<string, number> = {
  mutate1: 300,
  mutate2: 800,
  protect: 250,
};

// ── 검증 시뮬 ──────────────────────────────────

export const SIM_RUNS = 200;

/**
 * 셀프플레이 통과 밴드.
 *
 * ★ 이 밴드는 **옵션이 만들어내는 폭발**을 잡는 자리다. 수치 총량은 이미
 *   clampToBudget() 이 등급 예산으로 잘라내고, 그건 결정적이라 흔들리지 않는다.
 *   그러니 여기서 또 좁게 조이면 정상 장비만 떨어뜨리게 된다.
 *
 * 두 번 틀렸던 기록을 남긴다.
 *   1차 0.85~1.2      → 전 등급 0% 통과. BASELINE_TTK_MS 가 3.6배 어긋나 있었다.
 *   2차 clearMax 0.99 → 또 0% 통과. 나머지 장비를 깔자 클리어율이 1.00 이 되어
 *                       상한 0.99 에 전부 걸렸다. "위험이 사라졌다"를 상한으로
 *                       재려던 발상 자체가 1대1 모형에서는 성립하지 않는다.
 *
 * 지금 기준
 *   · TTK 0.03 미만 = 기준의 30배로 녹인다 → 옵션이 터졌다
 *   · TTK 3.0 초과  = 사실상 못 잡는다
 *   · 클리어 0.5 미만 = 들고 나가면 절반은 죽는다
 *
 * 값을 바꾸기 전에 반드시 `npm run sim:calibrate` 로 실제 분포를 확인할 것.
 * 정상 롤 통과율이 95% 아래로 떨어지면 밴드가 잘못된 것이다.
 */
export const SIM_BAND = { ttkMin: 0.03, ttkMax: 3.0, clearMin: 0.5, clearMax: 1.0 } as const;
export const SIM_MAX_CORRECTION = 3;

// ── 마일스톤 ───────────────────────────────────

export const MILESTONE_PER_POINT = 0.003; // +0.3% / pt
/** 상한이 없으면 초기 유저 격차가 무한 확대된다 */
export const MILESTONE_MAX_POINTS = 50; // → 최대 +15%
export const ROYALTY_ON_DROP = 1;
/** 내 원형이 남의 재료로 쓰일 때 — 조합 계보의 핵심 보상 */
export const ROYALTY_ON_MATERIAL = 3;
