/**
 * 목 데이터 — 서버 없이 화면을 만들기 위한 것. 소유: P3
 *
 * 진짜 데이터처럼 생겨야 한다. 특히 이름:
 * 이 게임은 "이름을 읽는" 게임이라 목업에 `아이템1` 같은 게 들어가면
 * 화면을 만드는 동안 아무도 이 게임이 뭘 하는 게임인지 모르게 된다.
 *
 * firstMaker 가 채워진 원형이 절반쯤 섞여 있다 — 각인 UI를 시연해야 하고,
 * GLOBAL_POOL_RATIO(0.35)상 실제 드랍 3개 중 1개꼴로 남의 이름이 붙어 있다.
 */

import type {
  Archetype,
  ArmorSlot,
  AvatarItem,
  ItemInstance,
  ItemKind,
  Option,
  PlayerProfile,
  Stats,
  Tier,
  Visual,
  WeaponClass,
} from '@shared/types';
import type { ItemView } from './components';

/** 이 목 데이터를 보는 사람 */
export const MOCK_NICK = '벼름#0731';

const OTHER = {
  musung: '무성#0412',
  seolya: '설야#1187',
  goyo: '고요#0093',
  hanbam: '한밤#2205',
} as const;

// ── 빌더 ──────────────────────────────────────

const ZERO: Stats = { atk: 0, hp: 0, def: 0, crit: 0, critDmg: 0, atkSpd: 0, move: 0 };

function st(partial: Partial<Stats>): Stats {
  return { ...ZERO, ...partial };
}

function vis(bladeId: number, hiltId: number, paletteId: number, motifId: number): Visual {
  return { bladeId, hiltId, paletteId, motifId };
}

function opt(
  trigger: Option['trigger'],
  effect: Option['effect'],
  magnitude: number,
  flavorKo: string,
  extra: Partial<Option> = {},
): Option {
  return {
    trigger,
    condition: null,
    effect,
    magnitude,
    durationMs: 0,
    cooldownMs: 0,
    flavorKo,
    ...extra,
  };
}

interface ArchSeed {
  id: string;
  name: string;
  kind: ItemKind;
  weaponClass?: WeaponClass;
  armorSlot?: ArmorSlot;
  baseTier: Tier;
  options?: Option[];
  visual: Visual;
  flavorKo: string;
  firstMaker?: string;
  firstMadeAt?: string;
  usedAsMaterialCount?: number;
  source?: Archetype['source'];
}

function arch(s: ArchSeed): Archetype {
  return {
    id: s.id,
    name: s.name,
    kind: s.kind,
    weaponClass: s.weaponClass,
    armorSlot: s.armorSlot,
    baseTier: s.baseTier,
    options: s.options ?? [],
    visual: s.visual,
    flavorKo: s.flavorKo,
    firstMaker: s.firstMaker ?? null,
    firstMadeAt: s.firstMadeAt ?? null,
    usedAsMaterialCount: s.usedAsMaterialCount ?? 0,
    source: s.source ?? (s.firstMaker ? 'runtime' : 'seed'),
  };
}

// ── 원형 24종 ─────────────────────────────────
// 재료 → 무기 → 방어구 순. 계보(usedAsMaterialCount)는 재료와 저등급 장비에 몰려 있다.

export const MOCK_ARCHETYPES: Archetype[] = [
  // ── 재료 ──────────────────────────────────
  arch({
    id: 'mat_scrap_iron',
    name: '녹슨 쇳조각',
    kind: 'material',
    baseTier: 'common',
    visual: vis(0, 0, 1, 0),
    flavorKo: '어느 무기의 일부였는지는 아무도 모른다.',
    usedAsMaterialCount: 41,
  }),
  arch({
    id: 'mat_star_dust',
    name: '별 부스러기',
    kind: 'material',
    baseTier: 'common',
    visual: vis(0, 0, 7, 3),
    flavorKo: '밤이 떨어뜨리고 간 것.',
    usedAsMaterialCount: 12,
  }),
  arch({
    id: 'mat_bog_moss',
    name: '늪지 이끼',
    kind: 'material',
    baseTier: 'common',
    visual: vis(0, 0, 4, 1),
    flavorKo: '축축하고, 이상하게 따뜻하다.',
    usedAsMaterialCount: 6,
  }),
  arch({
    id: 'mat_saw_shard',
    name: '톱니 조각',
    kind: 'material',
    baseTier: 'common',
    visual: vis(0, 0, 1, 5),
    flavorKo: '쥐면 손이 베인다. 쥐라고 만들어진 것이 아니다.',
    usedAsMaterialCount: 19,
  }),
  arch({
    id: 'mat_leather_cord',
    name: '무두질한 가죽끈',
    kind: 'material',
    baseTier: 'common',
    visual: vis(0, 0, 3, 0),
    flavorKo: '무엇이든 한 번은 묶어준다.',
    usedAsMaterialCount: 3,
  }),
  arch({
    id: 'mat_live_ember',
    name: '식지 않는 잉걸',
    kind: 'material',
    baseTier: 'rare',
    visual: vis(0, 0, 8, 2),
    flavorKo: '대장간 바닥에서 백 년째 꺼지지 않는다.',
    usedAsMaterialCount: 27,
  }),
  arch({
    id: 'mat_frost_crystal',
    name: '서리 결정',
    kind: 'material',
    baseTier: 'rare',
    visual: vis(0, 0, 5, 4),
    flavorKo: '녹지 않는다. 대신 닿은 것을 얼린다.',
    usedAsMaterialCount: 33,
  }),
  arch({
    id: 'mat_black_drop',
    name: '검은 물 한 방울',
    kind: 'material',
    baseTier: 'rare',
    visual: vis(0, 0, 9, 6),
    flavorKo: '흘리면 바닥이 아니라 그림자가 젖는다.',
    firstMaker: OTHER.hanbam,
    firstMadeAt: '2026-07-22T11:04:00Z',
    usedAsMaterialCount: 8,
  }),
  arch({
    id: 'mat_wolf_fang',
    name: '늑대 송곳니',
    kind: 'material',
    baseTier: 'rare',
    visual: vis(0, 0, 2, 7),
    flavorKo: '물어뜯은 마지막 것의 냄새가 아직 난다.',
    usedAsMaterialCount: 5,
  }),
  arch({
    id: 'mat_old_oath',
    name: '오래된 맹세 조각',
    kind: 'material',
    baseTier: 'epic',
    visual: vis(0, 0, 6, 8),
    flavorKo: '누가 무엇을 맹세했는지는 깨진 면에 남아 있지 않다.',
    firstMaker: OTHER.seolya,
    firstMadeAt: '2026-07-19T08:31:00Z',
    usedAsMaterialCount: 14,
  }),

  // ── 무기 ──────────────────────────────────
  arch({
    id: 'wpn_rusty_trainer',
    name: '녹슨 훈련검',
    kind: 'weapon',
    weaponClass: 'sword',
    baseTier: 'common',
    visual: vis(1, 1, 1, 0),
    flavorKo: '벨 수 있는 것보다 부러질 것이 더 많다.',
    usedAsMaterialCount: 62,
  }),
  arch({
    id: 'wpn_nameless_dagger',
    name: '무명 단검',
    kind: 'weapon',
    weaponClass: 'dagger',
    baseTier: 'common',
    visual: vis(3, 2, 1, 0),
    flavorKo: '아무도 이름을 새기지 않은 채로 여기까지 왔다.',
    usedAsMaterialCount: 9,
  }),
  arch({
    id: 'wpn_woodcutter_axe',
    name: '나무꾼의 도끼',
    kind: 'weapon',
    weaponClass: 'axe',
    baseTier: 'common',
    visual: vis(5, 3, 3, 0),
    flavorKo: '나무를 베던 날이 이제 다른 것을 벤다.',
    usedAsMaterialCount: 18,
  }),
  arch({
    id: 'wpn_drill_spear',
    name: '훈련용 장창',
    kind: 'weapon',
    weaponClass: 'spear',
    baseTier: 'common',
    visual: vis(6, 2, 1, 0),
    flavorKo: '찌르기 백 번. 백한 번째부터가 실전이다.',
    usedAsMaterialCount: 11,
  }),
  arch({
    id: 'wpn_hunter_bow',
    name: '사냥꾼의 활',
    kind: 'weapon',
    weaponClass: 'bow',
    baseTier: 'common',
    visual: vis(7, 1, 2, 0),
    flavorKo: '시위를 당기는 만큼만 정직하게 날아간다.',
    usedAsMaterialCount: 15,
  }),
  arch({
    id: 'wpn_rusty_matchlock',
    name: '녹슨 화승총',
    kind: 'weapon',
    weaponClass: 'gun',
    baseTier: 'rare',
    options: [
      opt('on_hit', 'knockback', 20, '총구가 밀어낸 만큼 거리가 벌어진다.', { cooldownMs: 2500 }),
    ],
    visual: vis(4, 5, 4, 1),
    flavorKo: '화약 냄새는 녹슬지 않는다.',
    firstMaker: OTHER.goyo,
    firstMadeAt: '2026-07-28T11:20:00Z',
    usedAsMaterialCount: 6,
  }),
  arch({
    id: 'wpn_ashwood_staff',
    name: '물푸레나무 스테프',
    kind: 'weapon',
    weaponClass: 'staff',
    baseTier: 'rare',
    options: [
      opt('on_kill', 'buff_speed', 14, '쓰러진 것의 기운이 지팡이를 타고 오른다.', {
        durationMs: 3000,
        cooldownMs: 5000,
      }),
    ],
    visual: vis(1, 4, 6, 2),
    flavorKo: '나무는 벼락을 맞은 자리부터 단단해진다.',
    firstMaker: OTHER.hanbam,
    firstMadeAt: '2026-07-27T16:44:00Z',
    usedAsMaterialCount: 3,
  }),
  arch({
    id: 'wpn_sawchain_sword',
    name: '톱니 사슬검',
    kind: 'weapon',
    weaponClass: 'sword',
    baseTier: 'rare',
    options: [
      opt('on_hit', 'dot', 6, '베인 자리가 계속 벌어진다.', { durationMs: 3000, cooldownMs: 0 }),
    ],
    visual: vis(2, 1, 1, 5),
    flavorKo: '한 번 베면 톱니가 물고 놓지 않는다.',
    firstMaker: OTHER.musung,
    firstMadeAt: '2026-07-24T14:12:00Z',
    usedAsMaterialCount: 23,
  }),
  arch({
    id: 'wpn_blackwater_dagger',
    name: '검은 물 단검',
    kind: 'weapon',
    weaponClass: 'dagger',
    baseTier: 'rare',
    options: [
      opt('on_dodge', 'buff_speed', 18, '피하고 나면 몸이 가벼워진다.', {
        durationMs: 2500,
        cooldownMs: 6000,
      }),
    ],
    visual: vis(3, 2, 9, 6),
    flavorKo: '칼날이 아니라 그림자를 밀어 넣는다.',
    firstMaker: OTHER.hanbam,
    firstMadeAt: '2026-07-26T02:47:00Z',
    usedAsMaterialCount: 4,
  }),
  arch({
    id: 'wpn_frostbit_steel',
    name: '서리 물린 강철검',
    kind: 'weapon',
    weaponClass: 'sword',
    baseTier: 'epic',
    options: [
      opt('on_crit', 'slow', 40, '베어낸 자리가 3초간 굳는다.', {
        durationMs: 3000,
        cooldownMs: 4000,
      }),
      opt('on_kill', 'buff_atk', 12, '식은 숨이 손끝까지 올라온다.', { durationMs: 5000 }),
    ],
    visual: vis(2, 3, 5, 4),
    flavorKo: '서리가 강철을 문 것인지, 강철이 서리를 문 것인지 모른다.',
    firstMaker: OTHER.musung,
    firstMadeAt: '2026-08-03T09:15:00Z',
    usedAsMaterialCount: 12,
  }),
  arch({
    id: 'wpn_ashswallow_greatsword',
    name: '재를 삼킨 대검',
    kind: 'weapon',
    weaponClass: 'greatsword',
    baseTier: 'epic',
    options: [
      opt('on_hit', 'aoe_burst', 24, '휘두른 자리에 재가 인다.', { cooldownMs: 5000 }),
      opt('on_hp_below', 'buff_atk', 25, '꺼져갈수록 뜨거워진다.', {
        condition: { type: 'hp_ratio', op: 'lt', value: 40 },
        durationMs: 6000,
        cooldownMs: 12000,
      }),
    ],
    visual: vis(4, 4, 8, 2),
    flavorKo: '화로에 한 번 잠겼다가 다시 나온 쇠.',
    firstMaker: MOCK_NICK,
    firstMadeAt: '2026-07-29T21:03:00Z',
    usedAsMaterialCount: 7,
  }),
  arch({
    id: 'wpn_nine_knot_blade',
    name: '아홉 매듭 도',
    kind: 'weapon',
    weaponClass: 'sword',
    baseTier: 'unique',
    options: [
      opt('on_hit', 'chain', 9, '아홉 번째 매듭까지 힘이 흘러간다.', { cooldownMs: 2000 }),
      opt('on_crit', 'lifesteal', 14, '베면 벤 만큼 돌아온다.', {}),
      opt('on_kill', 'heal', 20, '매듭 하나가 풀린다.', { cooldownMs: 8000 }),
    ],
    visual: vis(2, 5, 6, 8),
    flavorKo: '자루에 아홉 번 감긴 끈은 아홉 사람의 것이었다.',
    firstMaker: OTHER.seolya,
    firstMadeAt: '2026-07-27T18:22:00Z',
    usedAsMaterialCount: 31,
  }),
  arch({
    id: 'wpn_nightcleaver_spear',
    name: '밤을 가르는 창',
    kind: 'weapon',
    weaponClass: 'spear',
    baseTier: 'unique',
    options: [
      opt('on_hit', 'knockback', 30, '찌른 자리에서 어둠이 물러난다.', { cooldownMs: 3000 }),
      opt('on_dodge', 'shield', 45, '물러선 발끝에 벽이 선다.', {
        durationMs: 2000,
        cooldownMs: 9000,
      }),
      opt('on_damaged', 'buff_speed', 20, '맞으면 더 멀리 선다.', { durationMs: 3000 }),
    ],
    visual: vis(5, 6, 9, 3),
    flavorKo: '길이가 아니라 어둠을 재는 창.',
    firstMaker: OTHER.goyo,
    firstMadeAt: '2026-07-25T05:58:00Z',
    usedAsMaterialCount: 2,
  }),
  arch({
    id: 'wpn_broken_oath_greatsword',
    name: '부러진 맹세의 대검',
    kind: 'weapon',
    weaponClass: 'greatsword',
    baseTier: 'legendary',
    options: [
      opt('on_hit', 'damage', 40, '부러진 자리가 먼저 닿는다.', {}),
      opt('on_crit', 'aoe_burst', 55, '지키지 못한 말이 한꺼번에 터진다.', { cooldownMs: 6000 }),
      opt('on_hp_below', 'shield', 80, '마지막에야 약속을 지킨다.', {
        condition: { type: 'hp_ratio', op: 'lt', value: 25 },
        durationMs: 4000,
        cooldownMs: 30000,
      }),
      opt('on_kill', 'buff_atk', 18, '하나씩, 갚아나간다.', { durationMs: 8000 }),
    ],
    visual: vis(4, 7, 6, 8),
    flavorKo: '이 검을 처음 만든 사람은 이 검으로 죽었다.',
    firstMaker: MOCK_NICK,
    firstMadeAt: '2026-07-30T23:41:00Z',
    usedAsMaterialCount: 0,
  }),

  // ── 방어구 ────────────────────────────────
  arch({
    id: 'arm_sewn_greaves',
    name: '재봉된 가죽 각반',
    kind: 'armor',
    armorSlot: 'legs',
    baseTier: 'common',
    visual: vis(0, 0, 3, 0),
    flavorKo: '몇 번을 기웠는지 세다가 그만뒀다.',
    usedAsMaterialCount: 15,
  }),
  arch({
    id: 'arm_sooted_helm',
    name: '그을린 무쇠 투구',
    kind: 'armor',
    armorSlot: 'helm',
    baseTier: 'rare',
    options: [
      opt('on_damaged', 'shield', 20, '한 대는 화로가 대신 맞는다.', { cooldownMs: 10000 }),
    ],
    visual: vis(0, 0, 8, 2),
    flavorKo: '불 앞에 너무 오래 서 있었다.',
    usedAsMaterialCount: 11,
  }),
  arch({
    id: 'arm_frostlink_mail',
    name: '서리 낀 사슬 갑옷',
    kind: 'armor',
    armorSlot: 'chest',
    baseTier: 'rare',
    options: [opt('on_damaged', 'slow', 25, '닿은 손이 먼저 언다.', { durationMs: 2000 })],
    visual: vis(0, 0, 5, 4),
    flavorKo: '고리 사이마다 서리가 자란다.',
    firstMaker: OTHER.musung,
    firstMadeAt: '2026-07-21T16:09:00Z',
    usedAsMaterialCount: 18,
  }),
  arch({
    id: 'arm_mossplate_cuirass',
    name: '이끼 낀 판금 흉갑',
    kind: 'armor',
    armorSlot: 'chest',
    baseTier: 'epic',
    options: [
      opt('on_hp_below', 'heal', 30, '이끼가 상처를 덮는다.', {
        condition: { type: 'hp_ratio', op: 'lt', value: 35 },
        cooldownMs: 20000,
      }),
      opt('on_damaged', 'dot', 8, '갑옷을 친 손이 오래 아프다.', { durationMs: 4000 }),
    ],
    visual: vis(0, 0, 4, 1),
    flavorKo: '늪이 이 갑옷을 오래 입고 있었다.',
    firstMaker: OTHER.goyo,
    firstMadeAt: '2026-07-23T13:30:00Z',
    usedAsMaterialCount: 6,
  }),
  arch({
    id: 'arm_ember_greaves',
    name: '잉걸불 정강이받이',
    kind: 'armor',
    armorSlot: 'legs',
    baseTier: 'epic',
    options: [
      opt('on_kill', 'buff_speed', 22, '밟은 자리마다 불티가 남는다.', { durationMs: 4000 }),
      opt('on_dodge', 'dot', 10, '지나간 자리가 뜨겁다.', { durationMs: 3000, cooldownMs: 5000 }),
    ],
    visual: vis(0, 0, 8, 2),
    flavorKo: '식지 않는 잉걸을 그대로 안쪽에 댔다.',
    firstMaker: MOCK_NICK,
    firstMadeAt: '2026-07-30T20:11:00Z',
    usedAsMaterialCount: 1,
  }),
  arch({
    id: 'arm_greywolf_helm',
    name: '잿빛 늑대 투구',
    kind: 'armor',
    armorSlot: 'helm',
    baseTier: 'unique',
    options: [
      opt('on_kill', 'buff_atk', 20, '무리의 앞자리가 비었다.', { durationMs: 6000 }),
      opt('on_crit', 'lifesteal', 10, '이빨이 먼저 배운다.', {}),
      opt('on_damaged', 'knockback', 25, '물러서는 법을 모른다.', { cooldownMs: 7000 }),
    ],
    visual: vis(0, 0, 2, 7),
    flavorKo: '벗으면 다시 사람 소리가 난다.',
    firstMaker: OTHER.seolya,
    firstMadeAt: '2026-07-28T07:44:00Z',
    usedAsMaterialCount: 9,
  }),
];

const BY_ID = new Map(MOCK_ARCHETYPES.map((a) => [a.id, a]));

export function findArchetype(id: string): Archetype | undefined {
  return BY_ID.get(id);
}

// ── 인스턴스 24개 ─────────────────────────────
// 같은 원형이라도 롤이 다르다(rolledSeed). 인벤토리에 중복이 있는 게 정상이다.

interface InstSeed {
  uid: string;
  archetypeId: string;
  tier: Tier;
  stats: Partial<Stats>;
}

function inst(s: InstSeed, i: number): ItemInstance {
  return {
    uid: s.uid,
    archetypeId: s.archetypeId,
    tier: s.tier,
    stats: st(s.stats),
    rolledSeed: `seed-${(i + 1).toString().padStart(4, '0')}`,
  };
}

const INSTANCE_SEEDS: InstSeed[] = [
  {
    uid: 'i01',
    archetypeId: 'wpn_frostbit_steel',
    tier: 'epic',
    stats: { atk: 47, crit: 8.2, atkSpd: 6 },
  },
  {
    uid: 'i02',
    archetypeId: 'wpn_sawchain_sword',
    tier: 'rare',
    stats: { atk: 31, crit: 5.5, atkSpd: 4 },
  },
  { uid: 'i03', archetypeId: 'wpn_rusty_trainer', tier: 'common', stats: { atk: 14, atkSpd: 2 } },
  { uid: 'i04', archetypeId: 'wpn_rusty_trainer', tier: 'common', stats: { atk: 12, hp: 18 } },
  // 1스테이지부터 여러 무기가 떨어져야 8종 전투가 실제로 체험된다 (260807)
  { uid: 'i20', archetypeId: 'wpn_hunter_bow', tier: 'common', stats: { atk: 13, crit: 4 } },
  { uid: 'i21', archetypeId: 'wpn_woodcutter_axe', tier: 'common', stats: { atk: 16, move: -2 } },
  { uid: 'i22', archetypeId: 'wpn_drill_spear', tier: 'common', stats: { atk: 15, atkSpd: 1 } },
  { uid: 'i23', archetypeId: 'wpn_nameless_dagger', tier: 'common', stats: { atk: 11, atkSpd: 8 } },
  {
    uid: 'i24',
    archetypeId: 'wpn_rusty_matchlock',
    tier: 'rare',
    stats: { atk: 27, crit: 7, atkSpd: 3 },
  },
  {
    uid: 'i25',
    archetypeId: 'wpn_ashwood_staff',
    tier: 'rare',
    stats: { atk: 29, hp: 22, move: 3 },
  },
  {
    uid: 'i05',
    archetypeId: 'wpn_ashswallow_greatsword',
    tier: 'epic',
    stats: { atk: 68, critDmg: 34, move: -3 },
  },
  {
    uid: 'i06',
    archetypeId: 'wpn_nine_knot_blade',
    tier: 'unique',
    stats: { atk: 74, crit: 14.5, critDmg: 41, atkSpd: 9 },
  },
  {
    uid: 'i07',
    archetypeId: 'wpn_broken_oath_greatsword',
    tier: 'legendary',
    stats: { atk: 118, crit: 11, critDmg: 62, hp: 90 },
  },
  { uid: 'i08', archetypeId: 'wpn_nameless_dagger', tier: 'common', stats: { atk: 9, atkSpd: 11 } },
  {
    uid: 'i09',
    archetypeId: 'wpn_blackwater_dagger',
    tier: 'rare',
    stats: { atk: 22, crit: 12.5, move: 7 },
  },
  {
    uid: 'i10',
    archetypeId: 'wpn_nightcleaver_spear',
    tier: 'unique',
    stats: { atk: 66, def: 18, move: 11, crit: 9 },
  },
  { uid: 'i11', archetypeId: 'arm_sooted_helm', tier: 'rare', stats: { hp: 62, def: 14 } },
  {
    uid: 'i12',
    archetypeId: 'arm_frostlink_mail',
    tier: 'rare',
    stats: { hp: 78, def: 19, move: -2 },
  },
  { uid: 'i13', archetypeId: 'arm_mossplate_cuirass', tier: 'epic', stats: { hp: 124, def: 31 } },
  {
    uid: 'i14',
    archetypeId: 'arm_ember_greaves',
    tier: 'epic',
    stats: { hp: 71, def: 22, move: 9 },
  },
  {
    uid: 'i15',
    archetypeId: 'arm_greywolf_helm',
    tier: 'unique',
    stats: { hp: 96, def: 34, crit: 7.5, atkSpd: 5 },
  },
  { uid: 'i16', archetypeId: 'arm_sewn_greaves', tier: 'common', stats: { hp: 24, def: 5 } },
  { uid: 'i17', archetypeId: 'arm_sewn_greaves', tier: 'common', stats: { hp: 20, move: 4 } },
  { uid: 'i18', archetypeId: 'mat_scrap_iron', tier: 'common', stats: {} },
  { uid: 'i19', archetypeId: 'mat_saw_shard', tier: 'common', stats: {} },
  { uid: 'i20', archetypeId: 'mat_star_dust', tier: 'common', stats: {} },
  { uid: 'i21', archetypeId: 'mat_bog_moss', tier: 'common', stats: {} },
  { uid: 'i22', archetypeId: 'mat_leather_cord', tier: 'common', stats: {} },
  { uid: 'i23', archetypeId: 'mat_frost_crystal', tier: 'rare', stats: {} },
  { uid: 'i24', archetypeId: 'mat_live_ember', tier: 'rare', stats: {} },
  { uid: 'i25', archetypeId: 'mat_black_drop', tier: 'rare', stats: {} },
  { uid: 'i26', archetypeId: 'mat_wolf_fang', tier: 'rare', stats: {} },
  { uid: 'i27', archetypeId: 'mat_old_oath', tier: 'epic', stats: {} },
];

export const MOCK_INSTANCES: ItemInstance[] = INSTANCE_SEEDS.map(inst);

/** 화면이 실제로 쓰는 형태 — 인스턴스와 원형은 항상 함께 다닌다 */
export const MOCK_ITEMS: ItemView[] = MOCK_INSTANCES.flatMap((instance) => {
  const archetype = BY_ID.get(instance.archetypeId);
  return archetype ? [{ instance, archetype }] : [];
});

export function findItem(uid: string): ItemView | undefined {
  return MOCK_ITEMS.find((v) => v.instance.uid === uid);
}

/** 재료는 스택으로 보인다. 목업 그리드에서 개수 배지를 시연하기 위한 값 */
export const MOCK_STACK_COUNT: Record<string, number> = {
  i18: 7,
  i19: 4,
  i20: 12,
  i21: 3,
  i22: 9,
  i23: 2,
  i24: 5,
};

// ── 대장간 목 상태 ────────────────────────────
// 3×3 중 일부만 채운 상태 = [벼리기] 활성 조건(무기/방어구 1개 이상)을 만족한다.

export const MOCK_FORGE_SLOTS: (ItemView | null)[] = [
  findItem('i01') ?? null,
  findItem('i23') ?? null,
  findItem('i19') ?? null,
  findItem('i18') ?? null,
  null,
  null,
  null,
  null,
  null,
];

/** SimReport.curve 대용 — 초반에 튀다가 SIM_BAND(0.85~1.20) 안으로 수렴한다 */
export const MOCK_SIM_CURVE: number[] = Array.from({ length: 200 }, (_, i) => {
  const t = i / 199;
  const settle = 0.62 * (1 - t) ** 2;
  const wobble = Math.sin(i * 1.7) * 0.08 * (1 - t * 0.8);
  return Math.max(0.2, 1.03 + wobble + settle * (i % 3 === 0 ? 1 : -1));
});

// ── 플레이어 ──────────────────────────────────

const MOCK_AVATARS: AvatarItem[] = [
  {
    archetypeId: 'ava_ashen_mane',
    slot: 'hair',
    visual: vis(0, 0, 8, 2),
    name: '잿빛 갈기',
  },
  {
    archetypeId: 'ava_forge_apron',
    slot: 'top',
    visual: vis(0, 0, 3, 0),
    name: '대장간 앞치마',
  },
  {
    archetypeId: 'ava_wolf_cloak',
    slot: 'back',
    visual: vis(0, 0, 2, 7),
    name: '늑대 등가죽',
  },
];

export const MOCK_PROFILE: PlayerProfile = {
  nick: MOCK_NICK,
  milestonePoints: 27,
  episodesCleared: 4,
  bestClearMs: 17 * 60 * 1000 + 42 * 1000,
  avatars: MOCK_AVATARS,
  gems: 1200,
  scrolls: { mutate1: 2, mutate2: 0, protect: 1 },
  codex: MOCK_ARCHETYPES.filter((a) => a.source !== 'runtime' || a.firstMaker === MOCK_NICK).map(
    (a) => a.id,
  ),
};
