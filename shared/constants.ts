/**
 * 게임 수치 상수. 밸런싱은 이 파일 하나만 고치면 되도록 유지한다.
 * 출처: 기획/GDD_v0.2.md · 개발문서/03_데이터모델.md
 */

import type { Difficulty, Stats, Tier, WeaponClass } from './types';

// ── 인벤토리 / 세션 ────────────────────────────

export const INVENTORY_SIZE = 40;
export const FORGE_SLOTS = 9; // 3×3
export const FORGE_SCROLL_SLOTS = 2;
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
  /** px, grip_main 기준 */
  reach: number;
  /** deg */
  arc: number;
  hands: 1 | 2;
  /** P0 구현 대상인가 */
  p0: boolean;
}

export const WEAPON_SPEC: Record<WeaponClass, WeaponSpec> = {
  sword: { prefix: 'sw', combo: 3, swingMs: 350, reach: 64, arc: 90, hands: 1, p0: true },
  greatsword: { prefix: 'gs', combo: 2, swingMs: 650, reach: 96, arc: 150, hands: 2, p0: true },
  dagger: { prefix: 'dg', combo: 4, swingMs: 200, reach: 44, arc: 70, hands: 1, p0: true },
  spear: { prefix: 'sp', combo: 3, swingMs: 450, reach: 120, arc: 45, hands: 2, p0: false },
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

// ── 대장간 확률 ────────────────────────────────

/** 첫 N회 조합은 신규 발견 100% — 심사자가 하이라이트를 반드시 보게 한다 */
export const ONBOARDING_FORGE_COUNT = 3;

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

export const SCROLL_COST: Record<string, number> = {
  mutate1: 300,
  mutate2: 800,
  protect: 250,
};

// ── 검증 시뮬 ──────────────────────────────────

export const SIM_RUNS = 200;
export const SIM_BAND = { ttkMin: 0.85, ttkMax: 1.2, clearMin: 0.6, clearMax: 0.95 } as const;
export const SIM_MAX_CORRECTION = 3;

// ── 마일스톤 ───────────────────────────────────

export const MILESTONE_PER_POINT = 0.003; // +0.3% / pt
/** 상한이 없으면 초기 유저 격차가 무한 확대된다 */
export const MILESTONE_MAX_POINTS = 50; // → 최대 +15%
export const ROYALTY_ON_DROP = 1;
/** 내 원형이 남의 재료로 쓰일 때 — 조합 계보의 핵심 보상 */
export const ROYALTY_ON_MATERIAL = 3;
