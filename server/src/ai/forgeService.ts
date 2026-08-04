/**
 * 조합 서비스. 소유: P2 — 이 게임의 심장.
 *
 * 흐름 (개발문서/05_AI연동.md §5):
 *   [1] 결정적 사전 필터          LLM 0콜
 *   [2] recipeKey → 캐시 조회
 *       ├ HIT  → 그대로 반환      LLM 0콜 · 최초 발견이면 여기서 각인
 *       └ MISS → 확률 판정 → LLM 1콜 (create 또는 map) → 검증 → 캐시 등재
 *
 * ★ 확률이 통제하는 것은 "LLM 호출 여부"가 아니라 **"새 원형을 만들지 / 기존 것에
 *   매핑할지"**다. 확률에 떨어졌다고 LLM 을 안 부르면 "말이 되는 조합인가" 판정
 *   자체를 못 해서 GDD §8.2 규칙2 가 무너진다.
 *
 * ★ 캐시에 있던 조합이라도 first_maker 가 비어 있으면 처음 찾은 사람이 최초 제작자다.
 *   프리베이크(미리 만들어둠)와 발견의 영예를 양립시키는 장치다 (§10.1).
 */

import { randomUUID } from 'node:crypto';
import {
  DISCOVERY_RATE,
  FORGE_SCROLL_SLOTS,
  FORGE_SLOTS,
  ONBOARDING_FORGE_COUNT,
  ROYALTY_ON_DROP,
} from '@shared/constants';
import { destroyChance, seededRng } from '@shared/formula';
import type { Archetype, ForgeRequest, ForgeResponse, ItemInstance, Tier } from '@shared/types';
import {
  addMilestonePoints,
  addToCodex,
  archetypeNames,
  bumpForgeCount,
  bumpMaterialUse,
  bumpRecipeHit,
  claimFirstMaker,
  existingArchetypeIds,
  findArchetype,
  findArchetypeByName,
  findRecipe,
  insertArchetype,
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

// ── [1] 사전 필터 ───────────────────────────────

interface Validated {
  ids: string[];
  baseArchetypes: Archetype[];
  baseTier: Tier;
}

export function validate(req: ForgeRequest): Validated {
  const slots = Array.isArray(req.slots) ? req.slots : [];
  if (slots.length === 0) throw new ForgeBadRequest('넣은 것이 없다.');
  if (slots.length > FORGE_SLOTS) throw new ForgeBadRequest(`재료는 최대 ${FORGE_SLOTS}칸이다.`);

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

/** 결과가 될 형태를 한국어로. 이름과 부위가 어긋나는 것을 막는다 */
function shapeKo(base: Archetype): string {
  if (base.kind !== 'armor') return '무기';
  return ARMOR_KO[base.armorSlot ?? 'chest'] ?? '방어구';
}

// ── [2] 레시피 키 ───────────────────────────────

/**
 * 순서와 상관없이 같은 조합이면 같은 키가 나와야 한다 —
 * 3×3 어느 칸에 넣었는지로 캐시가 갈리면 히트율이 바닥난다.
 * 개수는 구분한다(점액 ×2 와 ×8 은 다른 조합이다).
 * 주문서는 키에 넣지 않는다. 주문서는 "무엇이 나오는가"가 아니라
 * "새 원형을 만들 확률"만 바꾸기 때문이다.
 */
export function recipeKey(ids: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, n]) => (n > 1 ? `${id}*${n}` : id))
    .join('+');
}

// ── 인스턴스 생성 ───────────────────────────────

function makeInstance(arc: Archetype, key: string): ItemInstance {
  return {
    uid: `it_${randomUUID().slice(0, 12)}`,
    archetypeId: arc.id,
    tier: arc.baseTier,
    // 같은 원형이라도 개체마다 수치가 조금 다르다. 시드에 uid 를 섞지 않는 이유는
    // 같은 조합이 항상 같은 성능을 내야 캐시가 "결과의 캐시"로 성립하기 때문이다
    stats: rollStats(arc.baseTier, key),
    rolledSeed: key,
  };
}

// ── 확률 판정 ───────────────────────────────────

function discoveryRate(req: ForgeRequest): number {
  // 온보딩 보정 — 첫 세 번은 반드시 새것이 나온다. 이게 없으면 첫 인상이 "실패"다
  if (req.forgeCount < ONBOARDING_FORGE_COUNT) return 1;
  if (req.scrolls.includes('mutate2')) return DISCOVERY_RATE.mutate2;
  if (req.scrolls.includes('mutate1')) return DISCOVERY_RATE.mutate1;
  return DISCOVERY_RATE.base;
}

// ── 본체 ───────────────────────────────────────

export async function forge(req: ForgeRequest, nick: string): Promise<ForgeResponse> {
  const v = validate(req);
  const key = recipeKey(v.ids);

  bumpForgeCount(nick);
  bumpMaterialUse(v.ids);

  const cached = findRecipe(key);
  if (cached !== null) return fromCache(cached, key, req, nick);

  // ── 캐시 미스 ──
  if (!llmEnabled()) {
    // 키가 없으면 캐시 전용 모드. 거짓 결과를 지어내는 대신 정직하게 말한다
    return {
      outcome: 'nonsense',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: false,
      reasonKo: '대장간의 불이 꺼져 있다. 알려진 조합만 벼릴 수 있다.',
    };
  }

  const names = v.ids
    .map((id) => findArchetype(id)?.name)
    .filter((n): n is string => typeof n === 'string');

  const rng = seededRng(`${key}:${nick}:${req.forgeCount}`);
  const mode: 'create' | 'map' = rng() < discoveryRate(req) ? 'create' : 'map';

  let raw: Awaited<ReturnType<typeof callForge>>;
  try {
    raw = await callForge(
      // map 후보에서 투입물을 뺀다 — 안 그러면 넣은 것을 그대로 골라 온다
      buildUserPrompt(
        names,
        mode,
        mode === 'map' ? archetypeNames(v.ids) : undefined,
        shapeKo(v.baseArchetypes[0] as Archetype),
      ),
    );
  } catch (e) {
    // 폴백: 어떤 경우에도 게임은 계속 돈다. 캐시에 등재하지 않는다 —
    // 장애 때문에 나온 결과를 영구 레시피로 굳히면 나중에 되돌릴 수 없다
    const why =
      e instanceof ForgeRefusal ? 'refusal' : e instanceof ForgeUnavailable ? e.why : 'unknown';
    return {
      outcome: 'nonsense',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: false,
      reasonKo:
        why === 'timeout'
          ? '대장장이가 손을 놓쳤다. 다시 시도해 보라.'
          : '대장장이가 이 조합을 읽어내지 못했다.',
    };
  }

  const result = verify(raw, key);
  if (!result.ok) {
    // 말이 안 되는 조합은 **캐시에 남긴다.** 같은 걸 또 넣어도 0콜로 같은 답이 나온다
    insertRecipe({
      key,
      verdict: 'nonsense',
      resultArchetype: null,
      reasonKo: result.reasonKo,
      source: 'runtime',
      firstMaker: null,
    });
    return {
      outcome: 'nonsense',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: false,
      reasonKo: result.reasonKo,
    };
  }

  // map 모드는 새로 만들지 않는다. 이름이 이미 도감에 있으면 그것을 쓴다
  const existing = findArchetypeByName(result.name);
  const isNewArchetype = mode === 'create' && existing === null;

  // ★ 형태는 LLM 이 아니라 **투입한 베이스**가 정한다 (GDD §8.2 규칙3).
  //   출력 스키마에는 sword/greatsword/dagger 밖에 없어서 방어구를 표현할 방법이 없다.
  //   그런데 kind 를 'weapon' 으로 박아 두는 바람에, 투구를 넣어도 무기가 등록되고
  //   그림까지 검으로 나왔다. 실제로 「늑골 투구」가 검 스프라이트를 달고 나왔다.
  //   서버는 무엇이 들어갔는지 이미 알고 있으므로 여기서 결정한다.
  const shaper = v.baseArchetypes[0] as Archetype;
  const isArmor = shaper.kind === 'armor';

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

  // 넣은 것이 그대로 나왔다면 조합이 성립한 것이 아니다.
  // 재료를 태우고 같은 물건을 돌려받는 것만큼 배신감을 주는 결과가 없다.
  if (v.ids.includes(arc.id)) {
    insertRecipe({
      key,
      verdict: 'nonsense',
      resultArchetype: null,
      reasonKo: '넣은 것과 다른 무엇도 되지 못했다.',
      source: 'runtime',
      firstMaker: null,
    });
    return {
      outcome: 'nonsense',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: false,
      reasonKo: '넣은 것과 다른 무엇도 되지 못했다.',
    };
  }

  insertRecipe({
    key,
    verdict: 'valid',
    resultArchetype: arc.id,
    reasonKo: null,
    source: 'runtime',
    firstMaker: nick,
  });
  addToCodex(nick, arc.id);
  addMilestonePoints(nick, ROYALTY_ON_DROP);

  // 그림은 조합을 붙잡지 않는다. 연출 2.9초 동안 만들어지면 결과 화면에 뜨고,
  // 못 만들면 코드로 그린 것으로 대체된다 — 어느 쪽이든 조합은 성공이다
  ensureSpriteBackground(arc);

  return withDestroy(
    {
      outcome: 'success',
      isFirstDiscovery: true,
      isNewArchetype,
      cacheHit: false,
      archetype: arc,
      instance: makeInstance(arc, key),
      simReport: result.sim,
    },
    req,
    arc.baseTier,
    key,
  );
}

// ── 캐시 히트 ───────────────────────────────────

function fromCache(
  row: {
    verdict: string;
    result_archetype: string | null;
    reason_ko: string | null;
    first_maker: string | null;
  },
  key: string,
  req: ForgeRequest,
  nick: string,
): ForgeResponse {
  bumpRecipeHit(key);

  if (row.verdict !== 'valid' || row.result_archetype === null) {
    return {
      outcome: 'nonsense',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: true,
      reasonKo: row.reason_ko ?? '이 조합은 의미가 통하지 않는다.',
    };
  }

  const arc = findArchetype(row.result_archetype);
  if (arc === null) {
    return {
      outcome: 'nonsense',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: true,
      reasonKo: '도감에서 이 결과를 찾지 못했다.',
    };
  }

  // ★ 미리 만들어져 있었더라도, 아무도 찾지 않았다면 지금 이 사람이 최초 제작자다
  const claimed = row.first_maker === null && claimFirstMaker(key, arc.id, nick);
  if (claimed) addMilestonePoints(nick, ROYALTY_ON_DROP);
  addToCodex(nick, arc.id);

  return withDestroy(
    {
      outcome: 'success',
      isFirstDiscovery: claimed,
      isNewArchetype: false,
      cacheHit: true,
      // 각인 직후의 상태를 돌려줘야 화면에 "최초 제작자: 나"가 뜬다
      archetype: claimed ? { ...arc, firstMaker: nick } : arc,
      instance: makeInstance(arc, key),
    },
    req,
    arc.baseTier,
    key,
  );
}

// ── 파괴 판정 ───────────────────────────────────

/**
 * GDD §8.3 — 실패해도 재료가 전부 사라지지는 않지만, 낮은 확률로 베이스 장비가 부서진다.
 * 보호 주문서가 있으면 0%. 성공한 조합에도 적용되는 이유는 "벼리는 행위 자체의 위험"이기 때문이다.
 */
function withDestroy(
  res: ForgeResponse,
  req: ForgeRequest,
  tier: Tier,
  key: string,
): ForgeResponse {
  const chance = destroyChance(req.slots.length, tier, req.scrolls.includes('protect'));
  const rng = seededRng(`destroy:${key}:${req.forgeCount}`);
  if (rng() >= chance) return res;

  const victim = req.slots.find((s) => s.uid !== undefined);
  return { ...res, destroyedUid: victim?.uid };
}
