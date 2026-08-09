/**
 * 인벤토리 화면 (GDD §3.2 · §7.1 · §7.4 · §17.1-4). 소유: 인벤토리 트랙
 *
 * 하드룰(체크리스트 G3): 기본 화면은 **그리드 + 검색**뿐. 패널 ≤2 · 버튼 ≤3 · 결정 1개.
 * 그래서 이 화면은 이렇게 접혀 있다.
 *   · 필터·정렬 → [필터 · 정렬] 을 펼쳤을 때만 DOM 에 생긴다 (닫혀 있으면 0개)
 *   · 캐릭터 프리뷰·장착 슬롯 → 별도 [착용] 탭
 *   · [대장간에 넣기]·[분해] → 상세의 [그 밖에] 안으로
 * 남는 결정은 하나다: **입을까 말까.**
 *
 * 탭은 `<button>` 이 아니라 role="tab" 인 div 다. 탭은 화면 전환이지 "주요 버튼"이 아니고,
 * 5개를 버튼으로 두면 그것만으로 예산을 다 쓴다. 키보드 조작은 그대로 살려 뒀다.
 *
 * 착용 상태는 이 화면의 소유가 아니다 — state/equipment.ts 가 갖고 localStorage 에 남는다.
 * 아바타는 성능 0(§7.1)이라 스탯 합산 루프에 아예 들어가지 않는다.
 */

import { INVENTORY_SIZE, TIERS, TIER_COLOR, TIER_LABEL_KO } from '@shared/constants';
import {
  type Archetype,
  type AvatarItem,
  type AvatarSlot,
  type EquippedSlots,
  type ItemInstance,
  type ItemKind,
  type PlayerProfile,
  STAT_KEYS,
  type Stats,
  type Tier,
  ZERO_STATS,
} from '@shared/types';
import { type PlayerLook, renderLookPreview } from '../../render/MobComposer';
import {
  AVATAR_SLOTS,
  type AvatarSlots,
  GEAR_SLOTS,
  equipAvatar,
  equipGear,
  getAvatar,
  releaseGearUid,
  seedGearIfEmpty,
  unequipAvatar,
  unequipGear,
} from '../../state/equipment';
import {
  actionRow,
  mountFloatingTooltip,
  renderItemDetail,
  secondaryActions,
} from '../ItemTooltip';
import { escapeHtml, overlay } from '../Overlay';
import {
  type ItemView,
  button,
  chip,
  emptyState,
  itemCell,
  itemGrid,
  panel,
  searchBar,
  section,
  statDelta,
  statList,
  toast,
} from '../components';
import {
  MOCK_ARCHETYPES,
  MOCK_ITEMS,
  MOCK_NICK,
  MOCK_PROFILE,
  MOCK_STACK_COUNT,
} from '../mockData';

// ── 상수 ───────────────────────────────────────

/** 좌측 프리뷰를 [착용] 탭으로 뺐으므로 §7.4 목업대로 8열 */
const COLS = 8;
const MIN_ROWS = 3;
const CODEX_PREFIX = 'codex:';
const AVATAR_PREFIX = 'avatar:';

type TabKey = 'gear' | 'worn' | 'avatar' | 'material' | 'codex';
type SortKey = 'tier' | 'recent' | 'name';

const KIND_KO: Record<ItemKind, string> = { weapon: '무기', armor: '방어구', material: '재료' };

const AVATAR_SLOT_KO: Record<AvatarSlot, string> = {
  hair: '머리',
  top: '상의',
  bottom: '하의',
  back: '등',
};

const GEAR_SLOT_KO: Record<keyof EquippedSlots, string> = {
  weapon: '무기',
  helm: '투구',
  chest: '상의',
  legs: '하의',
};

// ── 상태 ───────────────────────────────────────

interface State {
  viewerNick: string;
  items: ItemView[];
  archetypes: Archetype[];
  profile: PlayerProfile;
  stackCount: Record<string, number>;
  gear: EquippedSlots;
  avatar: AvatarSlots;
  tab: TabKey;
  query: string;
  tier: Tier | 'all';
  kind: ItemKind | 'all';
  sort: SortKey;
  selected: string | null;
  /** 마우스가 올라간 칸. 상세는 이걸 우선한다 (260807) */
  hover: string | null;
  /**
   * 착용 탭에서 슬롯 하나를 눌러 그 칸만 보고 있는 상태.
   * "이 칸에 뭘 낄 수 있지?" 가 플레이어가 실제로 하는 질문인데,
   * 전체 목록에서 그걸 눈으로 골라내게 하면 아무도 안 한다.
   */
  slotFocus: keyof EquippedSlots | null;
}

export interface InventoryOpts {
  viewerNick?: string;
  items?: ItemView[];
  archetypes?: Archetype[];
  profile?: PlayerProfile;
  stackCount?: Record<string, number>;
  /** 씬이 이미 들고 있는 착용 상태. 저장된 것이 없을 때만 씨앗으로 쓴다 */
  equipped?: EquippedSlots;
  /** [대장간에 넣기] — 대장간 화면(P2)이 붙으면 여기로 연결한다 */
  onForge?: (item: ItemView) => void;
  onClose?: () => void;
}

// ── 파생 ───────────────────────────────────────

function tierRank(tier: Tier): number {
  return TIERS.indexOf(tier);
}

/** 도감 항목은 소유물이 아니다. 화면이 요구하는 형태(ItemView)로만 감싼다 */
function codexView(a: Archetype): ItemView {
  const instance: ItemInstance = {
    uid: `${CODEX_PREFIX}${a.id}`,
    archetypeId: a.id,
    tier: a.baseTier,
    stats: ZERO_STATS,
    rolledSeed: '',
  };
  return { instance, archetype: a };
}

function slotOf(item: ItemView): keyof EquippedSlots | null {
  if (item.archetype.kind === 'weapon') return 'weapon';
  const s = item.archetype.armorSlot;
  return s === 'helm' || s === 'chest' || s === 'legs' ? s : null;
}

/**
 * 저장된 착용이 없는 첫 방문자를 위한 씨앗.
 * GDD 시작 상태는 "기본검 착용"이지 풀세트가 아니다 — 방어구까지 자동으로 입혀 버리면
 * 플레이어가 **입는다는 행위를 한 번도 하지 않은 채** 인벤을 닫는다. 무기만 쥐여 준다.
 */
function startingGear(items: ItemView[]): EquippedSlots {
  let best: ItemView | null = null;
  for (const v of items) {
    if (v.archetype.kind !== 'weapon') continue;
    if (!best || tierRank(v.instance.tier) > tierRank(best.instance.tier)) best = v;
  }
  return { weapon: best ? best.instance.uid : null, helm: null, chest: null, legs: null };
}

function owned(state: State, uid: string): ItemView | undefined {
  return state.items.find((v) => v.instance.uid === uid);
}

function resolveView(state: State, uid: string): ItemView | undefined {
  if (uid.startsWith(CODEX_PREFIX)) {
    const id = uid.slice(CODEX_PREFIX.length);
    const a = state.archetypes.find((x) => x.id === id);
    return a ? codexView(a) : undefined;
  }
  return owned(state, uid);
}

function isEquipped(state: State, uid: string): boolean {
  return GEAR_SLOTS.some((s) => state.gear[s] === uid);
}

function avatarOf(state: State, archetypeId: string): AvatarItem | undefined {
  return state.profile.avatars.find((a) => a.archetypeId === archetypeId);
}

function isAvatarOn(state: State, archetypeId: string): boolean {
  return AVATAR_SLOTS.some((s) => state.avatar[s] === archetypeId);
}

/** ⚠ 장비만 더한다. 아바타 슬롯은 이 루프에 들어오지 않는다 (§7.1 성능 0) */
function equippedStats(state: State): Stats {
  const sum: Stats = { ...ZERO_STATS };
  for (const s of GEAR_SLOTS) {
    const uid = state.gear[s];
    const v = uid === null ? undefined : owned(state, uid);
    if (!v) continue;
    for (const k of STAT_KEYS) sum[k] += v.instance.stats[k];
  }
  return sum;
}

function sourceViews(state: State): ItemView[] {
  if (state.tab === 'codex') return state.archetypes.map(codexView);
  if (state.tab === 'material') return state.items.filter((v) => v.archetype.kind === 'material');
  return state.items.filter((v) => v.archetype.kind !== 'material');
}

function filtered(state: State): ItemView[] {
  const q = state.query.trim().toLowerCase();
  const list = sourceViews(state).filter((v) => {
    if (q && !v.archetype.name.toLowerCase().includes(q)) return false;
    if (state.tier !== 'all' && v.instance.tier !== state.tier) return false;
    if (state.kind !== 'all' && v.archetype.kind !== state.kind) return false;
    return true;
  });

  const order = new Map(list.map((v, i) => [v.instance.uid, i]));
  return [...list].sort((a, b) => {
    if (state.sort === 'name') return a.archetype.name.localeCompare(b.archetype.name, 'ko');
    if (state.sort === 'tier') {
      const d = tierRank(b.instance.tier) - tierRank(a.instance.tier);
      if (d !== 0) return d;
      return a.archetype.name.localeCompare(b.archetype.name, 'ko');
    }
    const am = a.archetype.firstMadeAt;
    const bm = b.archetype.firstMadeAt;
    if (am && bm && am !== bm) return am < bm ? 1 : -1;
    return (order.get(b.instance.uid) ?? 0) - (order.get(a.instance.uid) ?? 0);
  });
}

/**
 * 탭을 열면 뭐 하나는 골라 둔다. 상세가 비어 있으면 이 화면이 "보관함"으로만 읽히고
 * 착용이라는 결정이 화면에서 사라진다. 이미 입고 있는 것보다 **아직 안 입은 것**을 고른다.
 */
function defaultSelection(state: State): string | null {
  if (state.tab === 'avatar') {
    const list = state.profile.avatars;
    const free = list.find((a) => !isAvatarOn(state, a.archetypeId));
    const pick = free ?? list[0];
    return pick ? `${AVATAR_PREFIX}${pick.archetypeId}` : null;
  }
  if (state.tab !== 'gear') return null;

  const gear = state.items.filter((v) => slotOf(v) !== null);
  const free = gear.filter((v) => !isEquipped(state, v.instance.uid));
  const pool = free.length > 0 ? free : gear;
  let best: ItemView | null = null;
  for (const v of pool) {
    if (!best || tierRank(v.instance.tier) > tierRank(best.instance.tier)) best = v;
  }
  return best ? best.instance.uid : null;
}

// ── 부분 렌더 ──────────────────────────────────

function selectBox(
  id: string,
  label: string,
  options: [string, string][],
  current: string,
): string {
  const opts = options
    .map(
      ([value, text]) =>
        `<option value="${escapeHtml(value)}"${value === current ? ' selected' : ''}>${escapeHtml(text)}</option>`,
    )
    .join('');
  return `<select class="select" id="${escapeHtml(id)}" aria-label="${escapeHtml(label)}">${opts}</select>`;
}

/** 접혀 있는 동안에는 이 문자열이 DOM 에 없다 — 그게 이 화면의 밀도 예산이다 */
function filtersHtml(state: State): string {
  const tierOpts: [string, string][] = [
    ['all', '등급 전체'],
    ...TIERS.map((t): [string, string] => [t, TIER_LABEL_KO[t]]),
  ];
  const kinds: ItemKind[] =
    state.tab === 'material'
      ? ['material']
      : state.tab === 'codex'
        ? ['weapon', 'armor', 'material']
        : ['weapon', 'armor'];
  const kindOpts: [string, string][] = [
    ['all', '종류 전체'],
    ...kinds.map((k): [string, string] => [k, KIND_KO[k]]),
  ];
  const sortOpts: [string, string][] = [
    ['tier', '정렬 · 등급순'],
    ['recent', '정렬 · 최신순'],
    ['name', '정렬 · 이름순'],
  ];
  return (
    selectBox('inv-tier', '등급 필터', tierOpts, state.tier) +
    selectBox('inv-kind', '종류 필터', kindOpts, state.kind) +
    selectBox('inv-sort', '정렬', sortOpts, state.sort)
  );
}

interface TabDef {
  key: TabKey;
  label: string;
  count?: number;
}

/** role="tab" 인 div. 버튼 예산은 착용/닫기에 쓴다 */
function tabBar(state: State): string {
  const gear = state.items.filter((v) => v.archetype.kind !== 'material').length;
  const mat = state.items.filter((v) => v.archetype.kind === 'material').length;
  const wornCount =
    GEAR_SLOTS.filter((s) => state.gear[s] !== null).length +
    AVATAR_SLOTS.filter((s) => state.avatar[s] !== null).length;

  const defs: TabDef[] = [
    { key: 'gear', label: '장비', count: gear },
    { key: 'worn', label: '착용', count: wornCount },
    { key: 'avatar', label: '아바타', count: state.profile.avatars.length },
    { key: 'material', label: '재료', count: mat },
    { key: 'codex', label: '도감', count: state.archetypes.length },
  ];

  const cells = defs
    .map((t) => {
      const on = t.key === state.tab;
      return `<div class="tab" role="tab" tabindex="0" aria-selected="${on}" data-tab="${t.key}">${escapeHtml(
        t.label,
      )}${t.count === undefined ? '' : `<span class="tab__count">${t.count}</span>`}</div>`;
    })
    .join('');
  return `<div class="tabs" role="tablist">${cells}</div>`;
}

function toolsHtml(state: State): string {
  if (state.tab === 'worn') return '';
  return `${searchBar('inv-q', '이름으로 찾기', { value: state.query })}
    <details class="fold" id="inv-fold">
      <summary class="fold__sum">필터 · 정렬</summary>
      <div class="fold__body" id="inv-fold-body"></div>
    </details>`;
}

/** 도감 탭의 한 줄 요약 — 이 게임이 무엇을 세는 게임인지 말하는 자리 */
function codexSummary(state: State): string {
  const mine = state.archetypes.filter((a) => a.firstMaker === state.viewerNick).length;
  const others = state.archetypes.filter(
    (a) => a.firstMaker !== null && a.firstMaker !== state.viewerNick,
  ).length;
  return `<p class="u-fs-3 u-ink-3">내가 새긴 것 <b class="u-num u-ink">${mine}</b>종 ·
    남이 새긴 것 <b class="u-num u-ink">${others}</b>종</p>`;
}

function avatarCell(state: State, av: AvatarItem): string {
  const on = isAvatarOn(state, av.archetypeId);
  const selected = state.selected === `${AVATAR_PREFIX}${av.archetypeId}`;
  return `<div class="cell${selected ? ' cell--selected' : ''}" role="gridcell" tabindex="0"
    data-avatar="${escapeHtml(av.archetypeId)}"${on ? ' data-eq="1"' : ''} style="--rail:var(--line)"
    aria-label="${escapeHtml(`${av.name} · ${AVATAR_SLOT_KO[av.slot]} 아바타${on ? ' · 착용 중' : ''}`)}">
    <span class="cell__tier" aria-hidden="true">외</span>
    <span class="cell__name">${escapeHtml(av.name)}</span>
  </div>`;
}

function avatarGridHtml(state: State): string {
  const list = state.profile.avatars;
  if (list.length === 0) {
    return emptyState('아직 아바타가 없습니다', {
      hint: '보스를 처치하면 보스가 입던 외형이 남습니다',
    });
  }
  // 입힌 결과를 그 자리에서 보여준다 — 미리보기 없는 옷장은 서랍일 뿐이다
  return `<div class="inv-fig inv-fig--avatar">
    <canvas id="inv-doll" class="inv-doll"></canvas>
    <i class="floor"></i>
  </div>${itemGridAvatars(state)}`;
}

function itemGridAvatars(state: State): string {
  const list = state.profile.avatars;
  return itemGrid(
    list.map((a) => avatarCell(state, a)),
    { cols: COLS },
  );
}

// ── 페이퍼돌 미리보기 (착용·아바타 탭 공용) ─────

function lookOf(state: State): PlayerLook {
  const get = (uid: string | null) => (uid === null ? undefined : owned(state, uid));
  const weapon = get(state.gear.weapon);
  return {
    weapon: weapon ? (weapon.archetype.weaponClass ?? 'sword') : null,
    helm: get(state.gear.helm)?.instance.tier ?? null,
    chest: get(state.gear.chest)?.instance.tier ?? null,
    legs: get(state.gear.legs)?.instance.tier ?? null,
    avatar: {
      hair: state.avatar.hair,
      top: state.avatar.top,
      bottom: state.avatar.bottom,
      back: state.avatar.back,
    },
  };
}

/** #inv-doll 이 화면에 있을 때만 그린다 — 탭마다 있는 게 아니다 */
function paintDoll(state: State): void {
  const cv = document.getElementById('inv-doll') as HTMLCanvasElement | null;
  if (cv) renderLookPreview(cv, lookOf(state), 4);
}

function itemGridHtml(state: State): string {
  const views = filtered(state);
  if (views.length === 0) {
    return state.query.trim()
      ? emptyState(`'${state.query.trim()}' 에 걸리는 것이 없습니다`)
      : emptyState('여기에는 아직 아무것도 없습니다');
  }

  const ownedIds = new Set(state.items.map((v) => v.archetype.id));
  const cells = views.map((v) =>
    itemCell(v, {
      selected: v.instance.uid === state.selected,
      count: state.stackCount[v.instance.uid],
      dimmed: state.tab === 'codex' && !ownedIds.has(v.archetype.id),
      viewerNick: state.viewerNick,
      data: isEquipped(state, v.instance.uid) ? { eq: '1' } : undefined,
    }),
  );

  // 빈 칸은 "인벤토리가 40칸짜리 틀"이라는 사실을 보여준다.
  // 검색·필터 중에는 결과가 아닌 빈 칸이 섞이면 거짓말이 되므로 채우지 않는다.
  const plain = !state.query.trim() && state.tier === 'all' && state.kind === 'all';
  if (plain && state.tab !== 'codex') {
    const target = Math.max(MIN_ROWS * COLS, Math.ceil(cells.length / COLS) * COLS);
    while (cells.length < target) cells.push(itemCell(null));
  }

  return itemGrid(cells, { cols: COLS });
}

/**
 * ★ 슬롯 하나만 파고든 화면.
 *
 * 착용 탭에서 [무기] 칸을 누르면 무기만 남는다 — 지금 낀 것과 낄 수 있는 것으로 나눠서.
 * 방어구 칸도 마찬가지로 그 부위만 걸린다(투구 칸에 흉갑은 안 나온다).
 * 화면 하나가 질문 하나에만 답하게 만드는 것이 여기 목적이다.
 */
function slotFocusHtml(state: State, slot: keyof EquippedSlots): string {
  const curUid = state.gear[slot];
  const cur = curUid === null ? null : (owned(state, curUid) ?? null);

  // 이 칸에 실제로 들어갈 수 있는 것만. slotOf 가 부위까지 본다
  const fits = state.items.filter((v) => slotOf(v) === slot);
  const others = fits
    .filter((v) => v.instance.uid !== curUid)
    .sort((a, b) => {
      const d = tierRank(b.instance.tier) - tierRank(a.instance.tier);
      return d !== 0 ? d : a.archetype.name.localeCompare(b.archetype.name, 'ko');
    });

  const wornBody = cur
    ? itemGrid(
        [
          itemCell(cur, {
            selected: cur.instance.uid === state.selected,
            viewerNick: state.viewerNick,
            data: { eq: '1' },
          }),
        ],
        { cols: COLS },
      )
    : emptyState('이 칸은 비어 있습니다', { hint: '아래에서 하나를 골라 착용하세요' });

  const restBody = others.length
    ? itemGrid(
        others.map((v) =>
          itemCell(v, {
            selected: v.instance.uid === state.selected,
            count: state.stackCount[v.instance.uid],
            viewerNick: state.viewerNick,
          }),
        ),
        { cols: COLS },
      )
    : emptyState(`아직 ${GEAR_SLOT_KO[slot]}(으)로 쓸 것이 없습니다`, {
        hint: '몹을 잡거나 대장간에서 벼려 보세요',
      });

  return `<div class="u-col">
    <div class="slotnav">
      <div class="slotnav__back" role="button" tabindex="0" data-slot-back="1"
        aria-label="착용 전체 보기로 돌아가기">← 착용 전체</div>
      <span class="slotnav__title">${escapeHtml(GEAR_SLOT_KO[slot])}</span>
    </div>
    ${section(`착용 중 · ${GEAR_SLOT_KO[slot]}`, wornBody)}
    ${section(`낄 수 있는 것 ${others.length}개`, restBody)}
  </div>`;
}

/** [착용] 탭 — 프리뷰와 장착 슬롯은 여기 하나에만 있다 */
function wornHtml(state: State): string {
  const weaponUid = state.gear.weapon;
  const weapon = weaponUid === null ? undefined : owned(state, weaponUid);
  const figStyle = weapon ? ` style="--tier:${TIER_COLOR[weapon.instance.tier]}"` : '';

  // 추상 도형 대신 진짜 페이퍼돌 — 인게임과 같은 그리기 코드가 같은 모습을 보증한다
  const figure = `<div class="inv-fig"${figStyle} role="img"
      aria-label="${escapeHtml(`${state.viewerNick} 의 착용 외형`)}">
    <i class="glow"></i>
    <canvas id="inv-doll" class="inv-doll"></canvas>
    <i class="floor"></i>
  </div>`;

  // 칸 자체가 "눌러서 들어가는 문"이다. 비어 있는 칸일수록 더 그래야 한다 —
  // 빈 칸만 4개 보여주고 끝내면 여기서 뭘 해야 하는지 아무도 모른다.
  const gearSlots = GEAR_SLOTS.map((key) => {
    const uid = state.gear[key];
    const view = uid === null ? null : (owned(state, uid) ?? null);
    const fits = state.items.filter((v) => slotOf(v) === key).length;
    const label = GEAR_SLOT_KO[key];
    return `<div class="inv-slot inv-slot--go" role="button" tabindex="0" data-slot="${key}"
      aria-label="${escapeHtml(`${label} 칸 · ${view ? view.archetype.name : '비어 있음'} · 낄 수 있는 것 ${fits}개`)}">
      ${itemCell(view, {
        selected: uid !== null && uid === state.selected,
        viewerNick: state.viewerNick,
        data: view ? { eq: '1' } : undefined,
      })}
      <span class="inv-slot__label">${escapeHtml(label)}${
        fits > 0 ? `<b class="inv-slot__n">${fits}</b>` : ''
      }</span>
    </div>`;
  }).join('');

  const avatarSlots = AVATAR_SLOTS.map((key) => {
    const id = state.avatar[key];
    const av = id === null ? undefined : avatarOf(state, id);
    const body = av
      ? avatarCell(state, av)
      : `<div class="cell cell--empty" role="gridcell" aria-label="비어 있음"></div>`;
    return `<div class="inv-slot">${body}
      <span class="inv-slot__label">${escapeHtml(AVATAR_SLOT_KO[key])}</span>
    </div>`;
  }).join('');

  const total = statList(equippedStats(state));

  return `<div class="inv-worn">
    ${figure}
    <div class="u-col">
      ${section('장비 · 성능', `<div class="inv-slots">${gearSlots}</div>`)}
      ${section('아바타 · 외형만', `<div class="inv-slots">${avatarSlots}</div>`)}
      ${total ? section('착용 합계', total) : ''}
    </div>
  </div>`;
}

function viewHtml(state: State): string {
  if (state.tab === 'worn' && state.slotFocus !== null)
    return slotFocusHtml(state, state.slotFocus);
  if (state.tab === 'worn') return wornHtml(state);
  if (state.tab === 'avatar') return avatarGridHtml(state);
  return `${state.tab === 'codex' ? codexSummary(state) : ''}${itemGridHtml(state)}`;
}

function avatarDetailHtml(state: State, archetypeId: string): string {
  const av = avatarOf(state, archetypeId);
  if (!av) return renderItemDetail(null);
  const on = isAvatarOn(state, archetypeId);

  // 아바타에는 스탯 블록이 없다. 없는 게 아니라 "성능이 없다"가 사양이다
  return `<div class="tip tip--inline" style="--tier:var(--control);--tier-ink:var(--ink-2)">
    <div class="tip__name">${escapeHtml(av.name)}</div>
    <div class="tip__meta">
      ${chip(AVATAR_SLOT_KO[av.slot])}
      <span class="tip__kind">아바타 · 성능 없음</span>
    </div>
    <p class="tip__flavor">에피소드가 끝나도 사라지지 않습니다. 남는 건 외형뿐입니다.</p>
    <div class="tip__actions">
      ${button(on ? '해제' : '착용', {
        variant: on ? 'ghost' : 'primary',
        small: true,
        data: { act: on ? 'unequip' : 'equip', av: av.archetypeId },
      })}
    </div>
  </div>`;
}

/**
 * 아무것도 고르지 않았을 때의 하단 — 지금 낀 것의 **주요 능력치**와 해제 버튼만.
 * 큰 상세 카드를 상시로 띄우면 도크가 세로로 터지고 스크롤이 생긴다.
 */
function wornSummaryHtml(state: State): string {
  const rows = GEAR_SLOTS.map((slot) => {
    const uid = state.gear[slot];
    const v = uid === null ? null : (owned(state, uid) ?? null);
    const name = v ? v.archetype.name : '—';
    return `<div class="u-row-between inv-sum__row">
      <span class="u-fs-2 u-ink-3">${GEAR_SLOT_KO[slot]}</span>
      <span class="u-fs-3 ${v ? 'u-ink' : 'u-ink-3'}">${escapeHtml(name)}</span>
      ${
        v
          ? button('해제', { small: true, data: { act: 'unequip', slot } })
          : '<span class="u-fs-2 u-ink-3">비어 있음</span>'
      }
    </div>`;
  }).join('');

  const t = equippedStats(state);
  const main = [
    ['ATK', Math.round(t.atk)],
    ['DEF', Math.round(t.def)],
    ['HP', Math.round(t.hp)],
  ]
    .map(([k, val]) => `<span class="inv-sum__stat"><b>${k}</b> <i>${val}</i></span>`)
    .join('');

  return `<div class="inv-sum">
    <div class="inv-sum__stats">${main}</div>
    ${rows}
    <p class="u-fs-2 u-ink-3" style="margin:var(--s-2) 0 0">칸에 마우스를 올리면 상세가 보입니다</p>
  </div>`;
}

function detailHtml(state: State): string {
  // 상세는 **올려놓았을 때만** 크게 뜬다. 아무 데도 없으면 착용 요약만 남긴다 (260807)
  const uid = state.hover ?? state.selected;
  if (uid === null) return wornSummaryHtml(state);
  if (uid.startsWith(AVATAR_PREFIX))
    return avatarDetailHtml(state, uid.slice(AVATAR_PREFIX.length));

  const view = resolveView(state, uid);
  if (!view) return renderItemDetail(null);

  if (uid.startsWith(CODEX_PREFIX)) {
    const have = state.items.some((v) => v.archetype.id === view.archetype.id);
    return renderItemDetail(view, {
      viewerNick: state.viewerNick,
      readOnly: true,
      note: have ? '도감 항목입니다. 사용은 장비·재료 탭에서.' : '아직 손에 들어온 적이 없습니다.',
    });
  }

  const equipped = isEquipped(state, uid);
  return renderItemDetail(view, {
    viewerNick: state.viewerNick,
    equipped,
    compareHtml: compareBlock(state, view, equipped),
    // 재료는 착용 버튼이 없다. 그러면 "그래서 이걸 어쩌라고" 로 끝나므로 갈 곳을 알려준다
    note:
      view.archetype.kind === 'material'
        ? '재료입니다 — 대장간(F)에 넣어 장비를 벼립니다.'
        : undefined,
  });
}

/** 지금 낀 것과의 차이. 이미 낀 것 자신이나 재료에는 띄우지 않는다 */
function compareBlock(state: State, view: ItemView, equipped: boolean): string | undefined {
  if (equipped) return undefined;
  const slot = slotOf(view);
  if (slot === null) return undefined;
  const curUid = state.gear[slot];
  const cur = curUid === null ? null : (owned(state, curUid) ?? null);
  return statDelta(view.instance.stats, cur ? cur.instance.stats : null);
}

function capacityHtml(state: State): string {
  const used = state.items.length;
  const tight = used >= INVENTORY_SIZE - 4;
  return `<span class="u-num u-fs-3 ${tight ? 'u-warn' : 'u-ink-3'}">${used} / ${INVENTORY_SIZE}</span>`;
}

// ── 셸 ─────────────────────────────────────────

const STYLE = `<style>
.inv { display:flex; flex-direction:column; gap: var(--s-3); }
.inv-tools { display:flex; flex-direction:column; gap: var(--s-2); }
.inv-tools .field { width: 100%; }

/* 접기 — <summary> 는 button 이 아니라서 밀도 예산을 먹지 않는다.
   닫혀 있는 동안 몸통은 아예 비어 있다(JS 가 열릴 때 채운다) */
.fold { border-top: 1px solid var(--line); }
.fold__sum { display:block; list-style:none; cursor:pointer; padding: var(--s-2) 0;
  font-size: var(--fs-3); letter-spacing: var(--ls-label); color: var(--ink-3); }
.fold__sum::-webkit-details-marker { display:none; }
.fold__sum::before { content:'▸'; margin-right: var(--s-2); }
details[open] > .fold__sum { color: var(--ink-2); }
details[open] > .fold__sum::before { content:'▾'; }
.fold__body { display:flex; flex-wrap:wrap; gap: var(--s-2); padding-bottom: var(--s-3); }
.tabs .tab { cursor:pointer; user-select:none; }

.tip__actions { flex-wrap:wrap; align-items:center; }
.more { flex: 1 1 100%; }
.more__body { display:flex; flex-wrap:wrap; gap: var(--s-2); padding-bottom: var(--s-2); }

/* 착용 중인 칸 — 색만으로 말하지 않는다. 놋빛 테두리 + '착' 글리프 */
.inv .cell[data-eq] { border-color: var(--brass); box-shadow: var(--sh-slot), 0 0 0 1px var(--brass-dim); }
.inv .cell[data-eq]::before { content:'착'; position:absolute; top:2px; right:3px;
  font-size: var(--fs-1); font-weight:700; line-height:1; color: var(--brass); }

.inv-worn { display:grid; grid-template-columns: calc(var(--slot) * 3) 1fr;
  gap: var(--s-5); align-items:start; }
@media (max-width: 700px) { .inv-worn { grid-template-columns: 1fr; } }

/* 에셋이 0개다. 실루엣은 토큰 색과 간격만으로 세운다 —
   착용한 무기의 등급색이 칼날에 그대로 들어간다 */
.inv-fig { position:relative; height: calc(var(--slot) * 3);
  background: var(--pit); border:1px solid var(--line); border-radius: var(--r-3);
  box-shadow: var(--sh-carve); overflow:hidden; }
.inv-fig i { position:absolute; display:block; background: var(--raised-hi); border:1px solid var(--edge); }
.inv-sum { display:flex; flex-direction:column; gap:6px; padding: var(--s-3);
  background: var(--raised); border-radius: var(--r-3); box-shadow: inset 0 0 0 1px var(--line); }
.inv-sum__stats { display:flex; gap: var(--s-4); padding-bottom: var(--s-2);
  border-bottom:1px solid var(--line); }
.inv-sum__stat b { font-size: var(--fs-1); letter-spacing: var(--ls-label); color: var(--ink-3); }
.inv-sum__stat i { font-style:normal; font-family: var(--font-num); font-size: var(--fs-4);
  font-weight:700; color: var(--ink); margin-left:5px; }
.inv-sum__row { align-items:center; gap: var(--s-2); }
.inv-doll { position:relative; display:block; margin:0 auto; height:96%; width:auto;
  image-rendering: pixelated; z-index:1; }
.inv-fig--avatar { height: calc(var(--slot) * 2.6); margin-bottom: var(--s-3); }
.inv-fig .head  { left:50%; top:14%; width:var(--s-5); height:var(--s-5);
  margin-left: calc(var(--s-5) / -2); border-radius: var(--r-pill); }
.inv-fig .torso { left:50%; top:36%; width:var(--s-7); height: calc(var(--s-7) - var(--s-2));
  margin-left: calc(var(--s-7) / -2); border-radius: var(--r-2); }
.inv-fig .legs  { left:50%; bottom:8%; width:var(--s-6); height:var(--s-6);
  margin-left: calc(var(--s-6) / -2); border-radius: 0 0 var(--r-2) var(--r-2); }
.inv-fig .blade { right:22%; top:20%; width:3px; height: calc(var(--s-7) + var(--s-5));
  border:0; border-radius: var(--r-pill); transform: rotate(16deg);
  background: linear-gradient(180deg, var(--tier), transparent); }
.inv-fig .glow  { left:0; right:0; bottom:0; height:45%; border:0;
  background: linear-gradient(0deg, var(--brass-dim), transparent); }
.inv-fig .floor { left:0; right:0; bottom:0; height:1px; border:0; background: var(--line); }

.inv-slots { display:grid; grid-template-columns: repeat(4, var(--slot));
  gap: var(--slot-gap); }
.inv-slot { display:flex; flex-direction:column; align-items:center; gap: var(--s-1); }
.inv-slot__label { font-size: var(--fs-1); letter-spacing: var(--ls-label); color: var(--ink-3); }

/* 칸이 "눌러서 들어가는 문"이라는 것을 보이게 한다 */
.inv-slot--go { cursor:pointer; border-radius: var(--r-2); padding: 2px; }
.inv-slot--go:hover .inv-slot__label,
.inv-slot--go:focus-visible .inv-slot__label { color: var(--brass); }
.inv-slot--go:focus-visible { outline: 2px solid var(--brass); outline-offset: 2px; }
/* 낄 수 있는 것의 개수 — 빈 칸이 왜 비어 있는지, 채울 게 있는지 없는지가 여기서 갈린다 */
.inv-slot__n { margin-left: var(--s-1); font-family: var(--font-num);
  font-weight: 700; color: var(--brass); }

/* 슬롯 파고들기 머리말 — 되돌아갈 길이 항상 보여야 한다 */
.slotnav { display:flex; align-items:center; gap: var(--s-3);
  padding-bottom: var(--s-2); border-bottom: 1px solid var(--line); }
.slotnav__back { cursor:pointer; font-size: var(--fs-3); color: var(--ink-3);
  padding: var(--s-1) var(--s-2); border-radius: var(--r-2); }
.slotnav__back:hover, .slotnav__back:focus-visible { color: var(--brass); }
.slotnav__back:focus-visible { outline: 2px solid var(--brass); outline-offset: 1px; }
.slotnav__title { font-size: var(--fs-4); font-weight:600; color: var(--ink); }

.inv-view { max-height: calc(var(--slot) * 5 + var(--slot-gap) * 5); overflow-y:auto; }
.inv-toast { position:fixed; left:50%; bottom: var(--s-5); transform: translateX(-50%); z-index: var(--z-toast); }
</style>`;

function shell(state: State): string {
  const body = `<div class="inv">
    <div class="inv-tools" id="inv-tools">${toolsHtml(state)}</div>
    <div id="inv-tabs">${tabBar(state)}</div>
    <div class="inv-view" id="inv-view">${viewHtml(state)}</div>
    <div id="inv-detail">${detailHtml(state)}</div>
  </div>`;

  const shellPanel = panel('인벤토리', body, {
    wide: true,
    id: 'inv-panel',
    headExtraHtml: `${capacityHtml(state)}${button('닫기', { id: 'inv-close', small: true })}`,
    footerHtml: `<span class="u-fs-3 u-ink-3">칸을 두 번 누르면 대장간으로</span>
      <span class="u-right u-fs-3 u-ink-3">Esc · 닫기</span>`,
  });

  return `${STYLE}${shellPanel}<div class="inv-toast" id="inv-toast"></div>`;
}

// ── 열기 / 닫기 ────────────────────────────────

let disposeTooltip: (() => void) | null = null;
let escHandler: ((ev: KeyboardEvent) => void) | null = null;
let toastTimer = 0;
let focusTimer = 0;
/**
 * 오버레이 노드는 화면이 바뀌어도 그대로 살아 있다(innerHTML만 갈린다).
 * 리스너를 떼지 않으면 로비로 돌아간 뒤에도 이 화면의 핸들러가 계속 붙어 있고,
 * 다시 열면 두 번씩 실행된다. 닫을 때 한 번에 끊는다.
 */
let listeners: AbortController | null = null;

export function closeInventory(): void {
  disposeTooltip?.();
  disposeTooltip = null;
  if (escHandler) window.removeEventListener('keydown', escHandler);
  escHandler = null;
  listeners?.abort();
  listeners = null;
  window.clearTimeout(toastTimer);
  window.clearTimeout(focusTimer);
  overlay.close();
}

export function openInventory(opts: InventoryOpts = {}): void {
  const items = opts.items ?? MOCK_ITEMS;
  // 저장된 착용이 우선이다. 씬이 준 것도, 자동 추천도 "비어 있을 때만" 들어간다
  const gear = seedGearIfEmpty(opts.equipped ?? startingGear(items));

  const state: State = {
    viewerNick: opts.viewerNick ?? MOCK_NICK,
    items: [...items],
    archetypes: opts.archetypes ?? MOCK_ARCHETYPES,
    profile: opts.profile ?? MOCK_PROFILE,
    stackCount: opts.stackCount ?? MOCK_STACK_COUNT,
    gear,
    avatar: getAvatar(),
    tab: 'gear',
    query: '',
    tier: 'all',
    kind: 'all',
    sort: 'tier',
    selected: null,
    hover: null,
    slotFocus: null,
  };
  state.selected = defaultSelection(state);

  const node = overlay.open(shell(state));
  if (!node) return;

  listeners?.abort();
  listeners = new AbortController();
  const on = { signal: listeners.signal };

  const pick = <T extends HTMLElement>(sel: string): T | null => node.querySelector<T>(sel);

  const flash = (message: string): void => {
    const holder = pick('#inv-toast');
    if (!holder) return;
    holder.innerHTML = toast(message);
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      holder.innerHTML = '';
    }, 1800);
  };

  const refresh = (parts: { tools?: boolean; view?: boolean; head?: boolean } = {}): void => {
    const detail = pick('#inv-detail');
    if (detail) detail.innerHTML = detailHtml(state);
    if (parts.view !== false) {
      const view = pick('#inv-view');
      if (view) view.innerHTML = viewHtml(state);
      const tabBarNode = pick('#inv-tabs');
      if (tabBarNode) {
        const hadFocus = tabBarNode.contains(document.activeElement);
        tabBarNode.innerHTML = tabBar(state);
        if (hadFocus) tabBarNode.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
      }
    }
    if (parts.tools) {
      const tools = pick('#inv-tools');
      if (tools) tools.innerHTML = toolsHtml(state);
    }
    if (parts.head) {
      const cap = pick('#inv-panel .panel__head .u-num');
      if (cap) cap.textContent = `${state.items.length} / ${INVENTORY_SIZE}`;
    }
    paintDoll(state); // 착용·아바타 탭의 페이퍼돌 — 입은 게 곧 보이는 것
  };

  const sendToForge = (view: ItemView): void => {
    // 대장간 쪽에서도 막지만 여기서 먼저 잡는다 — 칸 두 번 누르는 경로가
    // 제일 무심코 일어나고, 그때 "왜 안 들어가지" 가 아니라 이유가 보여야 한다
    if (isEquipped(state, view.instance.uid)) {
      flash(`${view.archetype.name} 은(는) 착용 중입니다 — [착용] 탭에서 해제 후 넣으세요`);
      return;
    }
    if (opts.onForge) opts.onForge(view);
    else flash(`${view.archetype.name} 을(를) 대장간에 올렸습니다`);
  };

  const selectCell = (cell: HTMLElement): void => {
    const avatarId = cell.dataset.avatar;
    state.selected = avatarId ? `${AVATAR_PREFIX}${avatarId}` : (cell.dataset.uid ?? null);
    refresh({ view: true });
  };

  const switchTab = (key: TabKey): void => {
    if (state.tab === key) return;
    state.tab = key;
    state.kind = 'all';
    // 탭을 옮기면 파고들었던 슬롯은 풀린다. 안 그러면 [착용] 으로 돌아왔을 때
    // 갑자기 무기 화면이 떠서 "내가 뭘 눌렀더라" 가 된다
    state.slotFocus = null;
    state.selected = defaultSelection(state);
    refresh({ view: true, tools: true });
  };

  function equipItem(view: ItemView): void {
    const slot = slotOf(view);
    if (slot === null) {
      flash('이 아이템은 착용할 수 없습니다');
      return;
    }
    state.gear = equipGear(slot, view.instance.uid);
    flash(`${view.archetype.name} 착용 · ${GEAR_SLOT_KO[slot]}`);
    refresh({ view: true });
  }

  function handleAvatarAction(act: string, archetypeId: string): void {
    const av = avatarOf(state, archetypeId);
    if (!av) return;
    // 여기서 스탯을 건드리지 않는 것이 §7.1 의 전부다
    if (act === 'equip') {
      state.avatar = equipAvatar(av.slot, archetypeId);
      flash(`${av.name} 착용 · 외형만 바뀝니다`);
    } else if (act === 'unequip') {
      state.avatar = unequipAvatar(av.slot);
      flash(`${av.name} 해제`);
    } else return;
    refresh({ view: true });
  }

  /** 착용 탭에서 칸을 눌러 그 슬롯만 파고든다 / 되돌아온다 */
  function focusSlot(slot: keyof EquippedSlots | null): void {
    state.slotFocus = slot;
    // 들어가면 그 칸에 낀 것을 미리 골라 둔다 — 상세가 비어 있으면 화면이 반쪽이다
    if (slot !== null) {
      const cur = state.gear[slot];
      const first = state.items.find((v) => slotOf(v) === slot);
      state.selected = cur ?? first?.instance.uid ?? null;
    }
    refresh({ view: true });
  }

  function handleAction(el: HTMLElement): void {
    const act = el.dataset.act ?? '';
    const avatarId = el.dataset.av;
    if (avatarId !== undefined) {
      handleAvatarAction(act, avatarId);
      return;
    }

    const view = owned(state, el.dataset.uid ?? '');
    if (!view) return;

    if (act === 'equip') {
      equipItem(view);
      return;
    }
    if (act === 'unequip') {
      const slot = slotOf(view);
      if (slot === null) return;
      state.gear = unequipGear(slot);
      flash(`${view.archetype.name} 해제`);
      refresh({ view: true });
      return;
    }
    if (act === 'forge') {
      sendToForge(view);
      return;
    }
    if (act === 'dismantle') {
      state.gear = releaseGearUid(view.instance.uid);
      state.items = state.items.filter((v) => v.instance.uid !== view.instance.uid);
      state.selected = defaultSelection(state);
      flash(`${view.archetype.name} 분해`);
      refresh({ view: true, head: true });
    }
  }

  // ── 호버 상세 (260807) — 올려놓은 칸만 크게 보여준다 ──
  const setHover = (uid: string | null): void => {
    if (state.hover === uid) return;
    state.hover = uid;
    const detail = pick('#inv-detail');
    if (detail) detail.innerHTML = detailHtml(state);
  };
  node.addEventListener('mouseover', (ev) => {
    const t = ev.target;
    if (!(t instanceof Element)) return;
    const cell = t.closest<HTMLElement>('.cell[data-uid]');
    setHover(cell?.dataset.uid ?? null);
  });
  node.addEventListener('mouseleave', () => setHover(null), true);

  // ── 클릭 ──
  node.addEventListener(
    'click',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;

      if (target.closest('#inv-close')) {
        closeInventory();
        opts.onClose?.();
        return;
      }

      const action = target.closest<HTMLElement>('[data-act]');
      if (action) {
        handleAction(action);
        return;
      }

      const tab = target.closest<HTMLElement>('[data-tab]');
      if (tab) {
        switchTab((tab.dataset.tab ?? 'gear') as TabKey);
        return;
      }

      if (target.closest('[data-slot-back]')) {
        focusSlot(null);
        return;
      }
      // 슬롯 진입은 칸 선택보다 먼저 본다. 순서가 바뀌면 칸만 선택되고 안 들어간다
      const slotGo = target.closest<HTMLElement>('[data-slot]');
      if (slotGo && state.slotFocus === null) {
        focusSlot(slotGo.dataset.slot as keyof EquippedSlots);
        return;
      }

      const cell = target.closest<HTMLElement>('.cell[data-uid], .cell[data-avatar]');
      if (cell) selectCell(cell);
    },
    on,
  );

  // ── 칸 두 번 = 대장간으로 ──
  node.addEventListener(
    'dblclick',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const cell = target.closest<HTMLElement>('.cell[data-uid]');
      const uid = cell?.dataset.uid;
      if (uid === undefined || uid.startsWith(CODEX_PREFIX)) return;
      const view = owned(state, uid);
      if (view) sendToForge(view);
    },
    on,
  );

  node.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      // ⚠ 인게임 도크에서 스페이스는 점프다 — 여기서 가로채면 안 된다.
      //   Phaser KeyboardManager 는 defaultPrevented 인 keydown 을 통째로 버린다
      //   (onKeyDown 첫 줄). 그래서 preventDefault 한 번이면 점프가 죽는다.
      //   탭을 한 번 누르면 refresh 가 포커스를 탭에 돌려주므로(아래 tabBarNode)
      //   그 뒤로는 스페이스가 영영 안 먹혔다. 활성화는 Enter 로만 한다.
      if (ev.key === ' ' && document.body.classList.contains('stage-dock')) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;

      const tab = target.closest<HTMLElement>('[data-tab]');
      if (tab) {
        ev.preventDefault();
        switchTab((tab.dataset.tab ?? 'gear') as TabKey);
        return;
      }
      if (target.closest('[data-slot-back]')) {
        ev.preventDefault();
        focusSlot(null);
        return;
      }
      const slotGo = target.closest<HTMLElement>('[data-slot]');
      if (slotGo && state.slotFocus === null) {
        ev.preventDefault();
        focusSlot(slotGo.dataset.slot as keyof EquippedSlots);
        return;
      }
      const cell = target.closest<HTMLElement>('.cell[data-uid], .cell[data-avatar]');
      if (!cell) return;
      ev.preventDefault();
      selectCell(cell);
    },
    on,
  );

  // ── 접기: 열릴 때만 몸통을 만든다. toggle 은 버블링하지 않으므로 캡처로 받는다 ──
  node.addEventListener(
    'toggle',
    (ev) => {
      const el = ev.target;
      if (!(el instanceof HTMLDetailsElement)) return;

      if (el.id === 'inv-fold') {
        const body = el.querySelector<HTMLElement>('#inv-fold-body');
        if (body) body.innerHTML = el.open ? filtersHtml(state) : '';
        return;
      }
      const uid = el.dataset.more;
      if (uid === undefined) return;
      const body = el.querySelector<HTMLElement>('.more__body');
      if (!body) return;
      const view = owned(state, uid);
      body.innerHTML = el.open && view ? actionRow(view, secondaryActions()) : '';
    },
    { ...on, capture: true },
  );

  // ── 검색 · 필터 ──
  node.addEventListener(
    'input',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLInputElement) || target.id !== 'inv-q') return;
      state.query = target.value;
      state.selected = null;
      const view = pick('#inv-view');
      if (view) view.innerHTML = viewHtml(state);
      const detail = pick('#inv-detail');
      if (detail) detail.innerHTML = detailHtml(state);
    },
    on,
  );

  node.addEventListener(
    'change',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLSelectElement)) return;
      if (target.id === 'inv-tier') state.tier = target.value as Tier | 'all';
      else if (target.id === 'inv-kind') state.kind = target.value as ItemKind | 'all';
      else if (target.id === 'inv-sort') state.sort = target.value as SortKey;
      else return;
      state.selected = null;
      refresh({ view: true });
    },
    on,
  );

  // ── 떠 있는 툴팁 ──
  disposeTooltip = mountFloatingTooltip(node, {
    viewerNick: state.viewerNick,
    resolve: (uid) => resolveView(state, uid),
  });

  escHandler = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape') return;
    // 인게임 도크에서는 ESC 가 일시정지 메뉴의 것이다
    if (document.body.classList.contains('stage-dock')) return;
    closeInventory();
    opts.onClose?.();
  };
  window.addEventListener('keydown', escHandler);

  // 검색이 코어 기능이므로 열리자마자 커서가 검색창에 있다 (§3.2)
  //
  // ⚠ 같은 태스크에서 포커스를 주면 안 된다. 이 화면을 여는 것은 게임 안의 [I] 키인데,
  //    그 keydown 의 기본 동작(문자 입력)이 아직 남아 있어서 방금 포커스를 받은 검색창에
  //    'i' 가 그대로 찍힌다. 그러면 열자마자 검색어가 'i' 라 그리드가 비고 착용 버튼이
  //    사라진다(E2E [E7] 이 여기서 깨졌다). 다음 태스크로 미루면 문자 입력이 끝난 뒤다.
  // ⚠ 인게임 도크에서는 절대 검색창을 잡지 않는다 — 게임이 안 멈추므로
  //   포커스를 가져가면 WASD·스페이스가 전부 검색창으로 들어가 조작 불능이 된다.
  const searchBox = pick<HTMLInputElement>('#inv-q');
  if (searchBox && !document.body.classList.contains('stage-dock')) {
    focusTimer = window.setTimeout(() => {
      // 미루는 사이에 화면이 닫혔을 수 있다
      if (searchBox.isConnected) searchBox.focus();
    }, 0);
  }

  paintDoll(state); // 첫 렌더에도 페이퍼돌이 서 있어야 한다
}
