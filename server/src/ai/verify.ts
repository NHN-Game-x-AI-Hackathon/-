/**
 * LLM 출력 검증기. 소유: P2
 *
 * ★ 원칙: **LLM 출력은 적대적 입력으로 취급한다.**
 *
 * 스키마는 "필드가 있는가 / 열거값인가"까지만 막는다. 범위·총량·중복·금칙어는
 * 전부 여기서 막아야 한다. 여기가 뚫리면 magnitude 999 짜리 장비가 나오고,
 * 그 순간 게임의 밸런스는 물론 "AI가 만들고 엔진이 검증한다"는 주장 자체가 거짓이 된다.
 */

import { OPTION_COUNT, POINT_VALUE, POWER_BUDGET, ROLL_MIN_SHARE } from '@shared/constants';
import { clampOption, clampToBudget, seededRng } from '@shared/formula';
import { bandVerdict, simulate } from '@shared/sim/simulate';
import {
  type Condition,
  type Effect,
  type Option,
  type SimReport,
  type Stats,
  type Tier,
  type Trigger,
  type Visual,
  type WeaponClass,
  ZERO_STATS,
} from '@shared/types';
import type { LlmForgeOutput } from './schema';

const VALID_CATEGORIES: readonly WeaponClass[] = [
  'sword',
  'greatsword',
  'dagger',
  'spear',
  'axe',
  'bow',
  'gun',
  'staff',
];
/** 방어구 카테고리. 실제 부위는 서버가 투입물에서 정하므로 값 자체는 쓰이지 않는다 */
const ARMOR_CATEGORIES: readonly string[] = ['helm', 'chest', 'legs'];
const TRIGGERS: readonly Trigger[] = [
  'on_hit',
  'on_crit',
  'on_kill',
  'on_dodge',
  'on_damaged',
  'on_hp_below',
];
const EFFECTS: readonly Effect[] = [
  'damage',
  'aoe_burst',
  'heal',
  'shield',
  'buff_atk',
  'buff_speed',
  'slow',
  'dot',
  'chain',
  'lifesteal',
  'knockback',
];

/** 스프라이트 부품 개수. 범위를 못 거는 visual id 를 여기로 접는다 */
const VISUAL_PARTS = { blade: 8, hilt: 6, palette: 10, motif: 6 } as const;

/** 이름에 들어가면 게임의 톤이 깨지는 것들 */
const NAME_BANNED = [
  '레벨',
  'lv',
  'Lv',
  'LV',
  '등급',
  '티어',
  'tier',
  '강화',
  '+1',
  '+2',
  '+3',
  'null',
  'undefined',
];

export interface VerifyOk {
  ok: true;
  name: string;
  tier: Tier;
  weaponClass: WeaponClass;
  options: Option[];
  stats: Stats;
  visual: Visual;
  flavorKo: string;
  sim: SimReport;
}

export interface VerifyFail {
  ok: false;
  reasonKo: string;
  /**
   * 일시적 실패 — 조합의 의미가 틀린 게 아니라 이번 시도가 나빴을 뿐이다
   * (밸런스 밴드 탈락 등). **캐시에 nonsense 로 굳히면 안 된다** —
   * 성립하는 조합이 전 서버에서 영구 봉인된다.
   */
  transient?: boolean;
}

export type VerifyResult = VerifyOk | VerifyFail;

// ── 이름 ───────────────────────────────────────

/** 제어문자·금칙어·길이. 통과 못 하면 null — 이름이 없으면 원형을 만들지 않는다 */
export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = [...raw]
    .filter((ch) => {
      const c = ch.codePointAt(0) ?? 0;
      if (c <= 0x1f || c === 0x7f) return false;
      if (c >= 0x200b && c <= 0x200d) return false;
      return true;
    })
    .join('')
    .trim()
    .replace(/\s+/g, ' ');

  if (cleaned.length < 2 || cleaned.length > 16) return null;
  const lower = cleaned.toLowerCase();
  if (NAME_BANNED.some((w) => lower.includes(w.toLowerCase()))) return null;
  return cleaned;
}

// ── 옵션 ───────────────────────────────────────

function toCondition(raw: LlmForgeOutput['options'][number]['condition']): Condition | null {
  if (raw === null || typeof raw !== 'object') return null;
  const type = raw.type;
  const op = raw.op;
  if (type !== 'hp_ratio' && type !== 'enemy_count' && type !== 'combo_count') return null;
  if (op !== 'lt' && op !== 'gt') return null;
  if (typeof raw.value !== 'number' || !Number.isFinite(raw.value)) return null;
  return { type, op, value: raw.value };
}

/** 열거값 밖이면 통째로 버린다. 억지로 보정하면 의도하지 않은 효과가 붙는다 */
function toOption(raw: LlmForgeOutput['options'][number]): Option | null {
  const trigger = TRIGGERS.find((t) => t === raw.trigger);
  const effect = EFFECTS.find((e) => e === raw.effect);
  if (!trigger || !effect) return null;
  if (!Number.isFinite(raw.magnitude)) return null;

  // ★ 스키마가 못 막는 부분. 여기가 실질적인 상한이다
  return clampOption({
    trigger,
    condition: toCondition(raw.condition),
    effect,
    magnitude: raw.magnitude,
    durationMs: Number.isFinite(raw.duration_ms) ? raw.duration_ms : 0,
    cooldownMs: Number.isFinite(raw.cooldown_ms) ? raw.cooldown_ms : 0,
    flavorKo: typeof raw.flavor_ko === 'string' ? raw.flavor_ko.slice(0, 60) : '',
  });
}

// ── 스탯 롤 ────────────────────────────────────

/** 등급 예산을 2~4개 스탯에 나눈다. 결정적 시드라 같은 조합은 같은 결과가 나온다 */
export function rollStats(tier: Tier, seed: string): Stats {
  const rng = seededRng(seed);
  const budget = POWER_BUDGET[tier];
  const [minC, maxC] = [2, 4];
  const count = minC + Math.floor(rng() * (maxC - minC + 1));

  // atk 는 항상 포함한다. 공격력이 0인 무기는 아무리 옵션이 좋아도 못 쓴다
  const pool: (keyof Stats)[] = ['hp', 'def', 'crit', 'critDmg', 'atkSpd'];
  const picked: (keyof Stats)[] = ['atk'];
  while (picked.length < count && pool.length > 0) {
    const i = Math.floor(rng() * pool.length);
    picked.push(pool.splice(i, 1)[0] as keyof Stats);
  }

  // 최소 지분을 먼저 떼고 나머지를 랜덤 분배 — 안 그러면 0에 가까운 스탯이 붙는다
  const weights = picked.map(() => ROLL_MIN_SHARE + rng());
  const sum = weights.reduce((a, b) => a + b, 0);

  const out: Stats = { ...ZERO_STATS };
  picked.forEach((k, i) => {
    const share = ((weights[i] as number) / sum) * budget; // 이 스탯이 가져갈 "포인트"
    // statsToPoints 는 value / POINT_VALUE 로 점수를 낸다. 되돌리려면 **곱해야** 한다.
    // 나누면 crit(POINT_VALUE 0.125) 같은 항목이 예산을 64배 잡아먹고,
    // clampToBudget 이 전체를 짓눌러 rare 무기 ATK 가 0.5 로 나온다. 실제로 그랬다.
    out[k] = Math.round(share * POINT_VALUE[k] * 10) / 10;
  });
  return clampToBudget(out, tier);
}

// ── 이름-형태 일치 (260805 결정 13·14) ───────────
// 각반인데 "장갑", 투구인데 "~검" 같은 어긋남을 코드로 막는다.
// 프롬프트 힌트만으로는 LLM 이 어겨도 통과됐다 — 실제로 「봉인된 가죽 장갑」이 나왔다.

const WEAPON_NAME_HINTS = [
  '검',
  '도',
  '단검',
  '대검',
  '창',
  '칼',
  '날',
  '도끼',
  '활',
  '총',
  '스테프',
  '지팡이',
  '완드',
];
const ARMOR_NAME_HINTS = ['투구', '갑옷', '흉갑', '갑', '각반', '부츠', '장화', '헬름', '메일'];

/**
 * 무기 클래스별 이름 어미 (결정 14 — "검이면 검만").
 * 이름 끝이 다른 클래스를 말하면 거른다. 긴 어미부터 봐야 "단검"이 "검"으로 안 읽힌다.
 * 어느 클래스도 말하지 않는 끝("~송곳니")은 통과 — 과하게 조이면 창의성이 죽는다.
 */
const CLASS_NAME_HINTS: Record<WeaponClass, string[]> = {
  sword: ['검', '도', '세이버', '블레이드'],
  greatsword: ['대검', '참마도', '그레이트소드'],
  dagger: ['단검', '단도', '비수', '대거'],
  spear: ['창', '스피어', '랜스', '미늘창'],
  axe: ['도끼', '액스', '부월', '손도끼'],
  bow: ['활', '보우', '궁'],
  gun: ['총', '화승총', '권총', '장총', '건'],
  staff: ['스테프', '지팡이', '스태프', '완드'],
};

/** 이름 끝이 말하는 무기 클래스. 가장 긴 어미가 이긴다 — 없으면 null */
export function classSignaledByName(name: string): WeaponClass | null {
  let best: WeaponClass | null = null;
  let bestLen = 0;
  for (const [cls, hints] of Object.entries(CLASS_NAME_HINTS) as [WeaponClass, string[]][]) {
    for (const h of hints) {
      if (h.length > bestLen && name.endsWith(h)) {
        best = cls;
        bestLen = h.length;
      }
    }
  }
  return best;
}

/**
 * 그 부위가 **아닌** 이름의 어미. '장갑'·'건틀릿'은 존재하지 않는 부위라 전 부위 금지 —
 * 실제로 각반을 넣었는데 「봉인된 가죽 장갑」이 나왔다.
 */
const WRONG_SLOT_HINTS: Record<string, string[]> = {
  helm: ['갑옷', '흉갑', '각반', '부츠', '장화', '메일', '장갑', '건틀릿'],
  chest: ['투구', '헬름', '각반', '부츠', '장화', '장갑', '건틀릿'],
  legs: ['투구', '헬름', '갑옷', '흉갑', '메일', '장갑', '건틀릿'],
};

/** 형태와 정면으로 어긋나는 이름만 거른다. 애매하면 통과 — 과하게 조이면 창의성이 죽는다 */
export function nameMatchesKind(
  name: string,
  kind: 'weapon' | 'armor',
  armorSlot?: string,
): boolean {
  const banned = kind === 'weapon' ? ARMOR_NAME_HINTS : WEAPON_NAME_HINTS;
  // 끝 글자 기준 — "서리검" 은 무기, "이끼 낀 판금 흉갑" 은 방어구로 읽힌다.
  // 중간 포함까지 보면 "검은 물 투구"(검다) 같은 정상 이름이 걸린다.
  if (banned.some((w) => name.endsWith(w))) return false;
  if (kind === 'armor' && armorSlot !== undefined) {
    const wrong = WRONG_SLOT_HINTS[armorSlot] ?? [];
    if (wrong.some((w) => name.endsWith(w))) return false;
  }
  return true;
}

export interface VerifyOpts {
  /** 투입 베이스의 최고 등급 — 결과가 이 아래로 내려가지 않는다 (결정 12) */
  baseTier?: Tier;
  /** 결과가 되어야 하는 형태 — 이름이 어긋나면 거부한다 (결정 13·14) */
  expectedKind?: 'weapon' | 'armor';
  /** 방어구일 때의 부위 — 다른 부위 어미("각반"인데 "투구")를 거른다 */
  armorSlot?: string;
  /**
   * 베이스 무기의 클래스 (결정 14 — 검을 넣으면 검이 나온다).
   * category 도 이름 어미도 이 클래스와 어긋나면 거부한다.
   */
  expectedWeaponClass?: WeaponClass;
}

// ── 본체 ───────────────────────────────────────

/**
 * @param seed 조합 키. 같은 조합은 항상 같은 수치가 나와야 캐시가 의미를 갖는다
 */
export function verify(raw: LlmForgeOutput, seed: string, opts: VerifyOpts = {}): VerifyResult {
  if (raw.verdict === 'nonsense') {
    return { ok: false, reasonKo: sanitizeReason(raw.reason_ko) };
  }

  // 1. 카테고리 — 스키마가 이미 막지만 이중 방어.
  //    방어구 값(helm/chest/legs)도 허용한다. 실제 부위는 서버가 투입물에서 정하므로
  //    여기서는 "열거값 안에 있는가"만 본다. weaponClass 는 무기일 때만 쓰인다.
  const isArmorCategory = ARMOR_CATEGORIES.some((c) => c === raw.category);
  let weaponClass = isArmorCategory ? 'sword' : VALID_CATEGORIES.find((c) => c === raw.category);
  if (!weaponClass) return { ok: false, reasonKo: '대장장이가 형태를 잡지 못했다.' };

  // 1.5. 검을 넣으면 검이 나온다 (결정 14). LLM 이 다른 클래스를 골랐으면
  //      틀린 판정이 아니라 나쁜 응답이다 — transient 로 두어 캐시에 안 굳는다.
  if (opts.expectedWeaponClass !== undefined && !isArmorCategory) {
    if (weaponClass !== opts.expectedWeaponClass) {
      return { ok: false, reasonKo: '결과가 베이스의 형태를 벗어났다.', transient: true };
    }
    weaponClass = opts.expectedWeaponClass;
  }

  // 2. 이름 — 금칙어·길이에 더해, 형태와 어긋난 이름을 거른다 (결정 13·14)
  const name = sanitizeName(raw.result_name);
  if (name === null) return { ok: false, reasonKo: '이 조합에 붙일 이름을 찾지 못했다.' };
  if (opts.expectedKind && !nameMatchesKind(name, opts.expectedKind, opts.armorSlot)) {
    // 이름이 나빴을 뿐 조합 자체가 틀린 게 아니다 — 캐시에 굳히지 않는다
    return { ok: false, reasonKo: '이름이 형태와 어긋나 벼릴 수 없었다.', transient: true };
  }
  // 이름 끝이 다른 무기 클래스를 말하면 거른다 — "활"인데 「…검」이 나오면 안 된다
  if (opts.expectedWeaponClass !== undefined && opts.expectedKind === 'weapon') {
    const signaled = classSignaledByName(name);
    if (signaled !== null && signaled !== opts.expectedWeaponClass) {
      return { ok: false, reasonKo: '이름이 형태와 어긋나 벼릴 수 없었다.', transient: true };
    }
  }

  // 3. 옵션 — 개수 상한은 등급이 정한다.
  //    ★ 등급은 베이스 아래로 내려가지 않는다 (결정 12). 에픽을 넣었는데 레어가
  //      나오면 조합이 손해가 되고, 그 순간 아무도 상위 장비를 조합에 안 쓴다.
  const hinted = normalizeTier(raw.tier_hint);
  const tier =
    opts.baseTier !== undefined && tierOrder(opts.baseTier) > tierOrder(hinted)
      ? opts.baseTier
      : hinted;
  const maxOptions = (OPTION_COUNT[tier]?.[1] ?? 3) as number;
  const options = raw.options
    .slice(0, Math.min(3, maxOptions))
    .map(toOption)
    .filter((o): o is Option => o !== null);

  // 4. 스탯 롤 + 예산 클램프
  const stats = rollStats(tier, seed);

  // 5. 셀프플레이 — 밴드 밖이면 magnitude 를 깎아 재시뮬 (최대 3회)
  const corrected = correctUntilInBand({ stats, options, weaponClass }, seed);
  if (!corrected.sim.passed) {
    // 밸런스 탈락은 **일시 실패**다. nonsense 로 캐시에 굳히면 의미가 통하는
    // 조합이 전 서버에서 영구 봉인된다 — 리뷰가 잡아낸 실결함.
    return { ok: false, reasonKo: '벼려냈지만 균형을 잃어 부서졌다.', transient: true };
  }

  return {
    ok: true,
    name,
    tier,
    weaponClass,
    options: corrected.options,
    stats,
    visual: normalizeVisual(raw.visual),
    flavorKo: typeof raw.flavor_ko === 'string' ? raw.flavor_ko.slice(0, 80) : '',
    sim: corrected.sim,
  };
}

/**
 * 밴드를 벗어나면 옵션 계수만 조정한다. 스탯은 등급 예산이 이미 잡고 있어
 * 여기서 또 건드리면 등급과 실제 성능이 어긋난다.
 */
function correctUntilInBand(
  input: { stats: Stats; options: Option[]; weaponClass: WeaponClass },
  seed: string,
): { options: Option[]; sim: SimReport } {
  let options = input.options;
  let sim = simulate({ ...input, options }, undefined, seed);

  for (let i = 0; i < 3 && !sim.passed; i++) {
    const verdict = bandVerdict(sim);
    if (verdict === 'ok') break;
    const k = verdict === 'too_strong' ? 0.7 : 1.3;
    options = options.map((o) => clampOption({ ...o, magnitude: o.magnitude * k }));
    sim = simulate({ ...input, options }, undefined, seed);
  }
  return { options, sim };
}

function tierOrder(t: Tier): number {
  return ['common', 'rare', 'epic', 'unique', 'legendary'].indexOf(t);
}

function normalizeTier(raw: unknown): Tier {
  const t = ['common', 'rare', 'epic', 'unique', 'legendary'].find((v) => v === raw);
  return (t ?? 'common') as Tier;
}

/** 범위를 못 거니 부품 개수로 접는다. 음수·거대값·소수 모두 안전하게 들어온다 */
function normalizeVisual(v: LlmForgeOutput['visual']): Visual {
  const fold = (n: unknown, mod: number): number => {
    const x = typeof n === 'number' && Number.isFinite(n) ? Math.floor(Math.abs(n)) : 0;
    return x % mod;
  };
  return {
    bladeId: fold(v?.blade_id, VISUAL_PARTS.blade),
    hiltId: fold(v?.hilt_id, VISUAL_PARTS.hilt),
    paletteId: fold(v?.palette_id, VISUAL_PARTS.palette),
    motifId: fold(v?.motif_id, VISUAL_PARTS.motif),
  };
}

/** 사유는 그대로 사용자에게 보이므로 길이와 제어문자를 자른다 */
export function sanitizeReason(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') return '이 조합은 의미가 통하지 않는다.';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 80);
}
