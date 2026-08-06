/**
 * 조합 서비스. 소유: P2 — 이 게임의 심장.
 *
 * ── 260805 결정 반영: 발견 게이트 모델 ─────────────────────────────────
 *
 * 발견은 유저별, 최초 발견은 전역이다 (결정 1). 같은 조합이라도 보는 사람에
 * 따라 상태가 다르고, 상태가 성공 확률을 정한다 (결정 7·9).
 *
 *   [1] 사전 필터 (개수 상한 포함)                              LLM 0콜
 *   [2] recipeKey → 캐시 + 내 발견 여부 → 상태 결정
 *   [3] ★ 성공 게이트 (FORGE_SUCCESS · 주문서 보정 · 온보딩)
 *        └ 탈락 → outcome='failed'. LLM 0콜, 캐시 기록 0.
 *          성립 여부를 드러내지 않는다 — 물음표의 긴장은 여기서 나온다.
 *   [4] 통과 →
 *        rediscover      캐시 지급. 보상 없음 (이미 아는 레시피)
 *        discover        캐시 지급 + 개인 발견 등재 + 마일스톤 (결정 3·15)
 *        first(캐시有)   프리베이크 미발견 — 각인 + 랭킹 + 초판 보정 (결정 2·11)
 *        first(캐시無)   LLM 1콜 → 검증 → 등재 + 각인 + 랭킹 + 초판 보정
 *
 * ★ 프리베이크되어 있어도 임자가 없으면 상태는 'first' 고 미리보기는 물음표다.
 *   미리 구웠다는 사실을 드러내면 발견의 영예가 시스템 티가 나서 죽는다 (§10.1).
 */

import { randomUUID } from 'node:crypto';
import {
  FIRST_DISCOVERY_STAT_BONUS,
  FORGE_PER_ITEM_CAP,
  FORGE_SCROLL_SLOTS,
  FORGE_SLOTS,
  FORGE_SUCCESS,
  MILESTONE_ON_DISCOVERY,
  MILESTONE_ON_FIRST_DISCOVERY,
  ONBOARDING_FORGE_COUNT,
  WEAPON_CLASS_KO,
} from '@shared/constants';
import { destroyChance, seededRng } from '@shared/formula';
import type {
  Archetype,
  ForgeDiscoveryState,
  ForgePreviewResponse,
  ForgeRequest,
  ForgeResponse,
  ForgeSlotItem,
  ItemInstance,
  ScrollId,
  Stats,
  Tier,
} from '@shared/types';
import {
  type RecipeRow,
  addMilestonePoints,
  addToCodex,
  bumpForgeCount,
  bumpMaterialUse,
  bumpRanking,
  bumpRecipeHit,
  claimFirstMaker,
  existingArchetypeIds,
  findArchetype,
  findArchetypeByName,
  findRecipe,
  hasDiscovered,
  insertArchetype,
  insertDiscovery,
  insertRecipe,
} from '../db/forgeQueries';
import { ForgeRefusal, ForgeUnavailable, callForge, llmEnabled } from './client';
import { buildUserPrompt } from './prompt';
import { ensureSpriteBackground } from './sprite';
import { rollStats, verify } from './verify';

export class ForgeBadRequest extends Error {
  constructor(readonly messageKo: string) {
    super(messageKo);
    this.name = 'ForgeBadRequest';
  }
}

/** 최초 발견 랭킹의 kind 값. GET /api/ranking/:kind 로 조회한다 (결정 2) */
export const RANK_FIRST_DISCOVERY = 'first_discovery';

// ── [1] 사전 필터 ───────────────────────────────

/**
 * 개수 규칙만 따로 뗀 순수 함수 — DB 없이 단위 테스트하기 위해서다.
 * 총 9칸, 같은 원형은 5개까지 (260805 결정 6).
 */
export function checkSlotCounts(slots: readonly ForgeSlotItem[]): string | null {
  if (slots.length === 0) return '넣은 것이 없다.';
  if (slots.length > FORGE_SLOTS) return `재료는 최대 ${FORGE_SLOTS}칸이다.`;

  const perItem = new Map<string, number>();
  for (const s of slots) {
    const n = (perItem.get(s.archetypeId) ?? 0) + 1;
    if (n > FORGE_PER_ITEM_CAP) return `같은 아이템은 ${FORGE_PER_ITEM_CAP}개까지만 넣을 수 있다.`;
    perItem.set(s.archetypeId, n);
  }
  return null;
}

interface Validated {
  ids: string[];
  baseArchetypes: Archetype[];
  baseTier: Tier;
}

export function validate(req: ForgeRequest): Validated {
  const slots = Array.isArray(req.slots) ? req.slots : [];
  const countError = checkSlotCounts(slots);
  if (countError !== null) throw new ForgeBadRequest(countError);

  const scrolls = Array.isArray(req.scrolls) ? req.scrolls : [];
  if (scrolls.length > FORGE_SCROLL_SLOTS) {
    throw new ForgeBadRequest(`주문서는 최대 ${FORGE_SCROLL_SLOTS}장이다.`);
  }
  if (new Set(scrolls).size !== scrolls.length) {
    throw new ForgeBadRequest('같은 주문서를 두 장 넣을 수 없다.');
  }

  const ids = slots.map((s) => s.archetypeId);
  // 클라가 보낸 id 를 신뢰하지 않는다 (04_API명세 §보안 메모)
  const known = existingArchetypeIds(ids);
  const unknown = ids.find((id) => !known.has(id));
  if (unknown !== undefined) throw new ForgeBadRequest('존재하지 않는 재료가 섞여 있다.');

  const archetypes = ids.map((id) => findArchetype(id)).filter((a): a is Archetype => a !== null);

  // GDD §8.1: 메인 장비가 반드시 하나는 들어가야 한다. 재료만으로는 못 만든다
  const bases = archetypes.filter((a) => a.kind === 'weapon' || a.kind === 'armor');
  if (bases.length === 0) {
    throw new ForgeBadRequest('무기나 방어구를 하나는 넣어야 벼릴 수 있다.');
  }

  const baseTier = bases.reduce<Tier>(
    (hi, a) => (tierRank(a.baseTier) > tierRank(hi) ? a.baseTier : hi),
    'common',
  );
  return { ids, baseArchetypes: bases, baseTier };
}

function tierRank(t: Tier): number {
  return ['common', 'rare', 'epic', 'unique', 'legendary'].indexOf(t);
}

const ARMOR_KO: Record<string, string> = {
  helm: '머리 방어구(투구)',
  chest: '몸통 방어구(갑옷)',
  legs: '다리 방어구(각반·부츠)',
};

/** 결과가 될 형태를 한국어로. 이름과 부위가 어긋나는 것을 막는다 (결정 13·14) */
function shapeKo(base: Archetype): string {
  if (base.kind !== 'armor') {
    // 검을 넣으면 검이 나온다 — 클래스까지 못박아야 활 베이스에서 "…검"이 안 나온다
    const ko = WEAPON_CLASS_KO[base.weaponClass ?? 'sword'];
    return `무기(${ko}) — category와 이름 모두 ${ko}이어야 한다`;
  }
  return ARMOR_KO[base.armorSlot ?? 'chest'] ?? '방어구';
}

// ── [2] 레시피 키 ───────────────────────────────

/**
 * 순서와 상관없이 같은 조합이면 같은 키가 나와야 한다 —
 * 3×3 어느 칸에 넣었는지로 캐시가 갈리면 히트율이 바닥난다.
 * ★ 개수는 구분한다 (결정 5) — 일반검 ×2 와 ×5 는 서로 다른 레시피다.
 * 주문서는 키에 넣지 않는다. 주문서는 "무엇이 나오는가"가 아니라
 * "성공 확률"만 바꾸기 때문이다 (결정 10).
 */
export function recipeKey(ids: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, n]) => (n > 1 ? `${id}*${n}` : id))
    .join('+');
}

// ── [3] 발견 상태 · 성공 게이트 ──────────────────
// 순수 함수로 둔다 — DB 없이 단위 테스트할 수 있어야 한다.

/**
 * 이 조합에 대한 **이 플레이어의** 상태 (결정 1·7).
 * 프리베이크(row 있음, 임자 없음)는 플레이어 입장에서 'first' 다 —
 * 미리보기에 물음표가 떠야 하고, 확률도 최초 발견 확률이어야 한다.
 */
export function resolveState(row: RecipeRow | null, mine: boolean): ForgeDiscoveryState {
  if (row === null) return 'first';
  if (row.verdict !== 'valid' || row.result_archetype === null) {
    return mine ? 'nonsense_known' : 'first';
  }
  if (mine) return 'rediscover';
  return row.first_maker === null ? 'first' : 'discover';
}

/**
 * 성공 확률 (결정 7·9·10). 변이 주문서는 상위 것 하나만 적용된다.
 * 온보딩(첫 3회)은 무조건 통과 — 첫 대장간 경험이 '실패'면 그 사람은 다시 안 온다.
 *
 * ⚠️ forgeCount 는 **서버의 players.forge_count** 여야 한다. 요청 본문의 값을 쓰면
 *    클라가 0 을 고정 전송하는 것만으로 온보딩 100% 를 무한 재사용할 수 있고,
 *    실제로 런마다 카운터가 0 으로 리셋되는 클라 구조 때문에 조작 없이도 뚫렸다.
 */
export function gateProbability(
  state: ForgeDiscoveryState,
  scrolls: readonly ScrollId[],
  forgeCount: number,
): number {
  if (state === 'rediscover' || state === 'nonsense_known') return 1;
  if (forgeCount < ONBOARDING_FORGE_COUNT) return 1;

  const table = state === 'discover' ? FORGE_SUCCESS.discover : FORGE_SUCCESS.first;
  if (scrolls.includes('mutate2')) return table.mutate2;
  if (scrolls.includes('mutate1')) return table.mutate1;
  return table.base;
}

// ── 미리보기 (결정 8·9) ─────────────────────────

/**
 * 재료를 올려놓은 상태에서 "벼리면 무엇이 나오는가"를 보여준다.
 * - 발견된 조합: 결과 원형 + 최초 제작자 + 확률
 * - 미발견 조합: 물음표 — 결과를 절대 드러내지 않는다 (프리베이크 포함)
 * 부작용 없음. 몇 번을 불러도 상태가 변하지 않는다.
 */
/**
 * @param serverForgeCount ★ players.forge_count — 요청 본문의 값이 아니다.
 */
export function preview(
  req: ForgeRequest,
  nick: string,
  serverForgeCount: number,
): ForgePreviewResponse {
  const v = validate(req);
  const key = recipeKey(v.ids);
  const row = findRecipe(key);
  const mine = hasDiscovered(nick, key);
  const state = resolveState(row, mine);
  const scrolls = Array.isArray(req.scrolls) ? req.scrolls : [];
  const probability = gateProbability(state, scrolls, serverForgeCount);
  const onboarding = serverForgeCount < ONBOARDING_FORGE_COUNT;

  if (state === 'nonsense_known') {
    return {
      state,
      probability,
      onboarding,
      reasonKo: row?.reason_ko ?? '이 조합은 성립하지 않는다.',
    };
  }

  if ((state === 'rediscover' || state === 'discover') && row?.result_archetype) {
    const arc = findArchetype(row.result_archetype);
    if (arc) return { state, probability, onboarding, result: arc };
  }

  // 'first' — 물음표. 캐시에 있어도 여기서는 아무것도 보여주지 않는다
  return { state, probability, onboarding };
}

// ── 인스턴스 생성 ───────────────────────────────

function scaleStats(s: Stats, k: number): Stats {
  const r = (n: number): number => Math.round(n * k * 10) / 10;
  return {
    atk: r(s.atk),
    hp: r(s.hp),
    def: r(s.def),
    crit: r(s.crit),
    critDmg: r(s.critDmg),
    atkSpd: r(s.atkSpd),
    move: r(s.move),
  };
}

/**
 * @param firstBonus 최초 발견자의 초판 보정 (결정 11).
 *   원형 수치는 모두에게 같고, **이 한 자루만** FIRST_DISCOVERY_STAT_BONUS 만큼 세다.
 */
function makeInstance(arc: Archetype, key: string, firstBonus = false): ItemInstance {
  const base = rollStats(arc.baseTier, key);
  return {
    uid: `it_${randomUUID().slice(0, 12)}`,
    archetypeId: arc.id,
    tier: arc.baseTier,
    stats: firstBonus ? scaleStats(base, FIRST_DISCOVERY_STAT_BONUS) : base,
    rolledSeed: firstBonus ? `${key}#first` : key,
  };
}

// ── 보상 ───────────────────────────────────────

function giveDiscoveryRewards(nick: string, key: string, arcId: string): void {
  insertDiscovery(nick, key);
  addToCodex(nick, arcId);
  addMilestonePoints(nick, MILESTONE_ON_DISCOVERY);
}

function giveFirstDiscoveryRewards(nick: string, key: string, arcId: string): void {
  insertDiscovery(nick, key);
  addToCodex(nick, arcId);
  addMilestonePoints(nick, MILESTONE_ON_FIRST_DISCOVERY);
  bumpRanking(RANK_FIRST_DISCOVERY, nick);
}

function failedResponse(): ForgeResponse {
  // cacheHit 을 항상 false 로 둔다 — true 면 "이 조합은 세상에 존재한다"는
  // 정보가 새고, 물음표의 긴장이 사라진다
  return {
    outcome: 'failed',
    isFirstDiscovery: false,
    isNewArchetype: false,
    cacheHit: false,
    reasonKo: '불꽃이 사그라들었다 — 이번에는 벼려내지 못했다.',
  };
}

/** 서버/LLM 장애 — 판정 자체가 없었다. 클라이언트는 아무것도 소모하지 않는다 */
function transientFailure(reasonKo: string): ForgeResponse {
  return {
    outcome: 'failed',
    transient: true,
    isFirstDiscovery: false,
    isNewArchetype: false,
    cacheHit: false,
    reasonKo,
  };
}

function nonsenseResponse(reasonKo: string, cacheHit: boolean): ForgeResponse {
  return {
    outcome: 'nonsense',
    isFirstDiscovery: false,
    isNewArchetype: false,
    cacheHit,
    reasonKo,
  };
}

// ── 본체 ───────────────────────────────────────

/**
 * @param serverForgeCount ★ players.forge_count — 게이트·온보딩·주사위 시드 전부
 *   이 값을 쓴다. 요청 본문의 forgeCount 는 신뢰하지 않는다 (온보딩 무한 재사용 방지).
 */
export async function forge(
  req: ForgeRequest,
  nick: string,
  serverForgeCount: number,
): Promise<ForgeResponse> {
  const v = validate(req);
  const key = recipeKey(v.ids);
  const scrolls: readonly ScrollId[] = Array.isArray(req.scrolls) ? req.scrolls : [];

  // 시도 자체를 센다 (실패 포함). 시드가 시도마다 달라지는 근거이기도 하다
  bumpForgeCount(nick);

  const row = findRecipe(key);
  const mine = hasDiscovered(nick, key);
  const state = resolveState(row, mine);

  // ── [3] 성공 게이트 ──
  // 서버 카운트가 매 시도마다 오르므로 같은 조합을 다시 시도하면 다른 주사위가 나온다.
  // 시드 재료가 전부 서버 통제 값이라 클라가 유리한 눈을 탐색할 수 없다.
  const p = gateProbability(state, scrolls, serverForgeCount);
  const roll = seededRng(`gate:${key}:${nick}:${serverForgeCount}`)();
  if (roll >= p) return failedResponse();

  // 캐시가 없고 LLM 도 없으면 여기서 멈춘다. ⚠ 게이트 **뒤**에 두는 이유:
  // 게이트 전에 즉답하면 "캐시에 없는 조합"만 다른 메시지를 받아
  // 어떤 조합이 프리베이크되어 있는지 그대로 드러난다. 판정이 없었으므로 transient.
  if (row === null && !llmEnabled()) {
    return transientFailure('대장간의 불이 꺼져 있다. 알려진 조합만 벼릴 수 있다.');
  }

  // ── [4] 통과 ──

  if (state === 'nonsense_known' && row !== null) {
    bumpRecipeHit(key);
    return nonsenseResponse(row.reason_ko ?? '이 조합은 의미가 통하지 않는다.', true);
  }

  if (row !== null && row.verdict === 'valid' && row.result_archetype !== null) {
    const arc = findArchetype(row.result_archetype);
    if (arc === null) {
      // 데이터 정합 이상 — 판정이 아니라 장애다. 재료를 잃게 하면 안 된다
      return transientFailure('도감에서 이 결과를 찾지 못했다.');
    }
    bumpRecipeHit(key);
    bumpMaterialUse(v.ids);

    if (state === 'rediscover') {
      return withDestroy(
        {
          outcome: 'success',
          isFirstDiscovery: false,
          isNewArchetype: false,
          cacheHit: true,
          archetype: arc,
          instance: makeInstance(arc, key),
        },
        req,
        arc.baseTier,
        key,
        v,
      );
    }

    if (state === 'discover') {
      giveDiscoveryRewards(nick, key, arc.id);
      return withDestroy(
        {
          outcome: 'success',
          isFirstDiscovery: false,
          isNewArchetype: false,
          cacheHit: true,
          archetype: arc,
          instance: makeInstance(arc, key),
        },
        req,
        arc.baseTier,
        key,
        v,
      );
    }

    // state === 'first' — 프리베이크 미발견. 지금 이 사람이 임자다 (§10.1)
    const claimed = claimFirstMaker(key, arc.id, nick);
    if (claimed) giveFirstDiscoveryRewards(nick, key, arc.id);
    else giveDiscoveryRewards(nick, key, arc.id); // 찰나에 남이 먼저 각인한 경합 — 발견으로 처리
    return withDestroy(
      {
        outcome: 'success',
        isFirstDiscovery: claimed,
        isNewArchetype: false,
        // ★ 프리베이크 은닉: cacheHit true 를 내리면 클라 연출이 0.6초로 짧아져
        //   "미리 구워둔 조합"이라는 사실이 체감으로 드러난다. 최초 발견의 얼굴을 지킨다
        cacheHit: false,
        archetype: claimed
          ? { ...arc, firstMaker: nick, firstMadeAt: new Date().toISOString() }
          : arc,
        // ★ 초판 보정은 각인에 성공한 사람에게만 (결정 11)
        instance: makeInstance(arc, key, claimed),
      },
      req,
      arc.baseTier,
      key,
      v,
    );
  }

  if (row !== null) {
    // row 가 nonsense 인데 내가 모르던 경우 — 게이트를 통과했으니 사실을 공개한다.
    // "성립하지 않는다"를 확인한 것도 발견이다. 다음 미리보기부터 물음표가 사라진다.
    bumpRecipeHit(key);
    insertDiscovery(nick, key);
    return nonsenseResponse(row.reason_ko ?? '이 조합은 의미가 통하지 않는다.', true);
  }

  // ── 진짜 미지의 조합 — LLM 1콜 ──

  const names = v.ids
    .map((id) => findArchetype(id)?.name)
    .filter((n): n is string => typeof n === 'string');
  const shaper = v.baseArchetypes[0] as Archetype;

  let raw: Awaited<ReturnType<typeof callForge>>;
  try {
    raw = await callForge(buildUserPrompt(names, 'create', undefined, shapeKo(shaper)));
  } catch (e) {
    // 장애 폴백: 캐시에 등재하지 않는다 — 장애로 나온 결과를 영구 레시피로 굳히면 못 되돌린다
    const why =
      e instanceof ForgeRefusal ? 'refusal' : e instanceof ForgeUnavailable ? e.why : 'unknown';
    // 판정이 아니라 장애다 — transient. 클라는 아무것도 소모하지 않는다.
    // 종전에는 nonsense 로 내려가 인프라 장애만으로 플레이어 재료가 증발했다.
    return transientFailure(
      why === 'timeout'
        ? '대장장이가 손을 놓쳤다. 다시 시도해 보라.'
        : '대장장이가 이 조합을 읽어내지 못했다.',
    );
  }

  const isArmor = shaper.kind === 'armor';
  const result = verify(raw, key, {
    baseTier: v.baseTier,
    expectedKind: isArmor ? 'armor' : 'weapon',
    armorSlot: isArmor ? shaper.armorSlot : undefined,
    expectedWeaponClass: isArmor ? undefined : (shaper.weaponClass ?? 'sword'),
  });

  if (!result.ok) {
    // ★ 일시 실패(밸런스 탈락·이름 불량)는 캐시에 굳히지 않는다 — 성립하는
    //   조합이 영구 봉인된다. 의미상 불성립(LLM nonsense)만 캐시한다.
    if (result.transient) return transientFailure(result.reasonKo);
    insertRecipe({
      key,
      verdict: 'nonsense',
      resultArchetype: null,
      reasonKo: result.reasonKo,
      source: 'runtime',
      firstMaker: null,
    });
    insertDiscovery(nick, key);
    return nonsenseResponse(result.reasonKo, false);
  }

  // ★ 형태는 LLM 이 아니라 투입한 베이스가 정한다 (GDD §8.2 규칙3, 결정 14)
  const existing = findArchetypeByName(result.name);
  const isNewArchetype = existing === null;

  // 기존 원형을 재사용하면 그 원형의 등급이 결과가 된다 — 그게 베이스보다 낮으면
  // 등급 하한(결정 12)이 이름 충돌로 우회된다. 레전드리를 태우고 커먼을 받는 일은 없어야 한다.
  // 이름이 나빴을 뿐이므로 캐시에 굳히지 않는다(재시도하면 다른 이름이 나온다).
  if (existing !== null && tierRank(existing.baseTier) < tierRank(v.baseTier)) {
    return transientFailure('이미 있는 이름과 겹쳐 벼리지 못했다. 다시 시도해 보라.');
  }
  // 이름 충돌로 형태 규칙(결정 14)이 우회되는 것도 막는다 —
  // 활 베이스인데 기존 '검' 원형과 이름이 겹치면 결과가 검이 되어 버린다.
  if (
    existing !== null &&
    (existing.kind !== shaper.kind ||
      (!isArmor && (existing.weaponClass ?? 'sword') !== (shaper.weaponClass ?? 'sword')) ||
      (isArmor && existing.armorSlot !== shaper.armorSlot))
  ) {
    return transientFailure('이미 있는 이름과 겹쳐 벼리지 못했다. 다시 시도해 보라.');
  }

  const arc =
    existing ??
    insertArchetype({
      name: result.name,
      kind: isArmor ? 'armor' : 'weapon',
      weaponClass: isArmor ? undefined : result.weaponClass,
      armorSlot: isArmor ? shaper.armorSlot : undefined,
      baseTier: result.tier,
      options: result.options,
      visual: result.visual,
      flavorKo: result.flavorKo,
      firstMaker: nick,
      source: 'runtime',
    });

  // 넣은 것이 그대로 나왔다면 조합이 성립한 것이 아니다
  if (v.ids.includes(arc.id)) {
    insertRecipe({
      key,
      verdict: 'nonsense',
      resultArchetype: null,
      reasonKo: '넣은 것과 다른 무엇도 되지 못했다.',
      source: 'runtime',
      firstMaker: null,
    });
    insertDiscovery(nick, key);
    return nonsenseResponse('넣은 것과 다른 무엇도 되지 못했다.', false);
  }

  // ★ 경합: LLM 대기 몇 초 사이에 같은 조합을 남이 먼저 등재했을 수 있다.
  //   INSERT OR IGNORE 라 조용히 무시되는데, 그걸 모르고 최초 발견 보상을 주면
  //   한 레시피에 최초 발견자가 둘 생긴다. 등재 여부를 반드시 확인한다.
  const won = insertRecipe({
    key,
    verdict: 'valid',
    resultArchetype: arc.id,
    reasonKo: null,
    source: 'runtime',
    firstMaker: nick,
  });
  bumpMaterialUse(v.ids);

  if (!won) {
    // 졌다 — 먼저 등재된 레시피의 결과를 그대로 받는 "발견"으로 처리한다
    const winner = findRecipe(key);
    const winnerArc =
      winner?.result_archetype !== null && winner?.result_archetype !== undefined
        ? (findArchetype(winner.result_archetype) ?? arc)
        : arc;
    giveDiscoveryRewards(nick, key, winnerArc.id);
    return withDestroy(
      {
        outcome: 'success',
        isFirstDiscovery: false,
        isNewArchetype: false,
        cacheHit: false,
        archetype: winnerArc,
        instance: makeInstance(winnerArc, key),
      },
      req,
      winnerArc.baseTier,
      key,
      v,
    );
  }

  giveFirstDiscoveryRewards(nick, key, arc.id);

  // 그림은 조합을 붙잡지 않는다. 연출 동안 만들어지면 결과 화면에 뜨고,
  // 못 만들면 코드로 그린 것으로 대체된다 — 어느 쪽이든 조합은 성공이다
  ensureSpriteBackground(arc);

  return withDestroy(
    {
      outcome: 'success',
      isFirstDiscovery: true,
      isNewArchetype,
      cacheHit: false,
      archetype: arc,
      instance: makeInstance(arc, key, true),
      simReport: result.sim,
    },
    req,
    arc.baseTier,
    key,
    v,
  );
}

// ── 파괴 판정 ───────────────────────────────────

/**
 * GDD §8.3 — 낮은 확률로 베이스 장비가 부서진다. 보호 주문서가 있으면 0%.
 *
 * ★ 파괴가 적중하면 outcome 을 **'destroyed' 로 바꾸고 결과물을 주지 않는다.**
 *   종전에는 success 에 destroyedUid 만 얹어 클라가 통째로 무시했다 — 파괴 확률과
 *   보호 주문서가 화면의 숫자로만 존재하는 죽은 메커니즘이었다 (리뷰 적발).
 *   발견·각인·랭킹은 유지된다 — 벼려낸 지식은 남고, 물건만 부서진 것이다.
 *
 * 파괴 대상은 슬롯 첫 칸이 아니라 **첫 번째 베이스**다 — "베이스 장비 소실" 규칙이니까.
 */
function withDestroy(
  res: ForgeResponse,
  req: ForgeRequest,
  tier: Tier,
  key: string,
  v: Validated,
): ForgeResponse {
  const scrolls = Array.isArray(req.scrolls) ? req.scrolls : [];
  const slots = Array.isArray(req.slots) ? req.slots : [];
  const chance = destroyChance(slots.length, tier, scrolls.includes('protect'));
  const rng = seededRng(`destroy:${key}:${res.instance?.uid ?? key}`);
  if (rng() >= chance) return res;

  const baseIds = new Set(v.baseArchetypes.map((a) => a.id));
  const victim = slots.find((s) => baseIds.has(s.archetypeId)) ?? slots[0];
  return {
    outcome: 'destroyed',
    isFirstDiscovery: res.isFirstDiscovery,
    isNewArchetype: res.isNewArchetype,
    cacheHit: res.cacheHit,
    destroyedUid: victim?.uid,
    reasonKo: '이름 둘이 서로를 밀어냈고, 그 사이에서 쇠가 갈라졌다.',
  };
}
