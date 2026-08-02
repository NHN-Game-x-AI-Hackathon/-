/**
 * 인벤토리 화면 (GDD §3.2 · §7.4 · §17.1-4). 소유: 인벤토리 트랙
 *
 * 검색은 편의 기능이 아니라 코어 기능이다 — 3×3 조합에 넣을 것을 수백 개 중에서
 * 찾아야 하므로. 그래서 검색창은 탭·필터보다 위에 있고, 열리자마자 포커스를 받는다.
 *
 * 스타일은 tokens.css 가 전부 갖고 있다. 여기 <style> 블록은 이 화면에만 필요한
 * "배치"(좌측 프리뷰 / 그리드 스크롤 영역)뿐이고 값은 전부 CSS 변수에서 가져온다.
 */

import { INVENTORY_SIZE, TIERS, TIER_COLOR, TIER_LABEL_KO } from '@shared/constants';
import {
  type Archetype,
  type AvatarItem,
  type EquippedSlots,
  type ItemInstance,
  type ItemKind,
  type PlayerProfile,
  STAT_KEYS,
  type Stats,
  type Tier,
  ZERO_STATS,
} from '@shared/types';
import { mountFloatingTooltip, renderItemDetail } from '../ItemTooltip';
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
  statList,
  tabs,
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

/** 좌측 프리뷰가 붙었으므로 §7.4 목업의 8열 대신 6열. 6×56 + 5×8 = 376px */
const COLS = 6;
const MIN_ROWS = 3;
const CODEX_PREFIX = 'codex:';
const AVATAR_PREFIX = 'avatar:';

type TabKey = 'gear' | 'avatar' | 'material' | 'codex';
type SortKey = 'tier' | 'recent' | 'name';

const KIND_KO: Record<ItemKind, string> = { weapon: '무기', armor: '방어구', material: '재료' };

const AVATAR_SLOT_KO: Record<AvatarItem['slot'], string> = {
  hair: '머리',
  top: '상의',
  bottom: '하의',
  back: '등',
};

const GEAR_SLOTS: { key: keyof EquippedSlots; ko: string }[] = [
  { key: 'weapon', ko: '무기' },
  { key: 'helm', ko: '투구' },
  { key: 'chest', ko: '상의' },
  { key: 'legs', ko: '하의' },
];

// ── 상태 ───────────────────────────────────────

interface State {
  viewerNick: string;
  items: ItemView[];
  archetypes: Archetype[];
  profile: PlayerProfile;
  stackCount: Record<string, number>;
  equipped: EquippedSlots;
  tab: TabKey;
  query: string;
  tier: Tier | 'all';
  kind: ItemKind | 'all';
  sort: SortKey;
  selected: string | null;
}

export interface InventoryOpts {
  viewerNick?: string;
  items?: ItemView[];
  archetypes?: Archetype[];
  profile?: PlayerProfile;
  stackCount?: Record<string, number>;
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

function autoEquip(items: ItemView[]): EquippedSlots {
  const pick = (test: (v: ItemView) => boolean): string | null => {
    let best: ItemView | null = null;
    for (const v of items) {
      if (!test(v)) continue;
      if (!best || tierRank(v.instance.tier) > tierRank(best.instance.tier)) best = v;
    }
    return best ? best.instance.uid : null;
  };
  return {
    weapon: pick((v) => v.archetype.kind === 'weapon'),
    helm: pick((v) => v.archetype.armorSlot === 'helm'),
    chest: pick((v) => v.archetype.armorSlot === 'chest'),
    legs: pick((v) => v.archetype.armorSlot === 'legs'),
  };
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
  return GEAR_SLOTS.some((s) => state.equipped[s.key] === uid);
}

function slotOf(item: ItemView): keyof EquippedSlots | null {
  if (item.archetype.kind === 'weapon') return 'weapon';
  const s = item.archetype.armorSlot;
  return s === 'helm' || s === 'chest' || s === 'legs' ? s : null;
}

function equippedStats(state: State): Stats {
  const sum: Stats = { ...ZERO_STATS };
  for (const s of GEAR_SLOTS) {
    const uid = state.equipped[s.key];
    const v = uid ? owned(state, uid) : undefined;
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

function tabsHtml(state: State): string {
  const gear = state.items.filter((v) => v.archetype.kind !== 'material').length;
  const mat = state.items.filter((v) => v.archetype.kind === 'material').length;
  return tabs(
    [
      { key: 'gear', label: '장비', count: gear },
      { key: 'avatar', label: '아바타', count: state.profile.avatars.length },
      { key: 'material', label: '재료', count: mat },
      { key: 'codex', label: '도감', count: state.archetypes.length },
    ],
    state.tab,
  );
}

/** 도감 탭의 한 줄 요약 — 이 게임이 무엇을 세는 게임인지 말하는 자리 */
function codexSummary(state: State): string {
  const mine = state.archetypes.filter((a) => a.firstMaker === state.viewerNick).length;
  const others = state.archetypes.filter(
    (a) => a.firstMaker !== null && a.firstMaker !== state.viewerNick,
  ).length;
  const unsigned = state.archetypes.length - mine - others;
  return `<p class="u-fs-3 u-ink-3">
    내가 처음 새긴 것 <b class="u-num u-ink">${mine}</b>종 ·
    남이 처음 새긴 것 <b class="u-num u-ink">${others}</b>종 ·
    이름 없는 것 <b class="u-num u-ink">${unsigned}</b>종
  </p>`;
}

function avatarCell(av: AvatarItem, selected: boolean): string {
  return `<div class="cell${selected ? ' cell--selected' : ''}" role="gridcell" tabindex="0"
    data-avatar="${escapeHtml(av.archetypeId)}" style="--rail:var(--line)"
    aria-label="${escapeHtml(`${av.name} · ${AVATAR_SLOT_KO[av.slot]} 아바타`)}">
    <span class="cell__tier" aria-hidden="true">외</span>
    <span class="cell__name">${escapeHtml(av.name)}</span>
  </div>`;
}

function gridHtml(state: State): string {
  if (state.tab === 'avatar') {
    const list = state.profile.avatars;
    if (list.length === 0) {
      return emptyState('아직 아바타가 없습니다', {
        hint: '보스를 처치하면 보스가 입던 외형이 남습니다',
      });
    }
    const cells = list.map((a) =>
      avatarCell(a, state.selected === `${AVATAR_PREFIX}${a.archetypeId}`),
    );
    return itemGrid(cells, { cols: COLS });
  }

  const views = filtered(state);
  if (views.length === 0) {
    return state.query.trim()
      ? emptyState(`'${state.query.trim()}' 에 걸리는 것이 없습니다`, {
          hint: '이름 일부만 입력해도 됩니다',
        })
      : emptyState('여기에는 아직 아무것도 없습니다', { hint: '던전에서 주워 오면 채워집니다' });
  }

  const ownedIds = new Set(state.items.map((v) => v.archetype.id));
  const cells = views.map((v) =>
    itemCell(v, {
      selected: v.instance.uid === state.selected,
      count: state.stackCount[v.instance.uid],
      dimmed: state.tab === 'codex' && !ownedIds.has(v.archetype.id),
      viewerNick: state.viewerNick,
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

function sideHtml(state: State): string {
  const weapon = state.equipped.weapon ? owned(state, state.equipped.weapon) : undefined;
  const figStyle = weapon ? ` style="--tier:${TIER_COLOR[weapon.instance.tier]}"` : '';

  const figure = `<div class="inv-fig"${figStyle} role="img"
      aria-label="${escapeHtml(`${state.viewerNick} 의 착용 외형`)}">
    <i class="glow"></i>
    <i class="head"></i>
    <i class="torso"></i>
    <i class="legs"></i>
    ${weapon ? '<i class="blade"></i>' : ''}
    <i class="floor"></i>
  </div>`;

  const slots = GEAR_SLOTS.map((s) => {
    const uid = state.equipped[s.key];
    const view = uid ? (owned(state, uid) ?? null) : null;
    return `<div class="inv-slot">
      ${itemCell(view, {
        selected: uid !== null && uid === state.selected,
        viewerNick: state.viewerNick,
        data: { slot: s.key },
      })}
      <span class="inv-slot__label">${escapeHtml(s.ko)}</span>
    </div>`;
  }).join('');

  const total = statList(equippedStats(state));

  return `${figure}
    ${section('착용 중', `<div class="inv-slots">${slots}</div>`)}
    ${total ? section('착용 합계', total) : ''}`;
}

function detailHtml(state: State): string {
  const uid = state.selected;
  if (!uid) return renderItemDetail(null);

  if (uid.startsWith(AVATAR_PREFIX)) {
    const id = uid.slice(AVATAR_PREFIX.length);
    const av = state.profile.avatars.find((a) => a.archetypeId === id);
    if (!av) return renderItemDetail(null);
    return `<div class="tip tip--inline" style="--tier:var(--control);--tier-ink:var(--ink-2)">
      <div class="tip__name">${escapeHtml(av.name)}</div>
      <div class="tip__meta">
        ${chip(AVATAR_SLOT_KO[av.slot])}
        <span class="tip__kind">아바타 · 성능 없음</span>
      </div>
      <p class="tip__flavor">에피소드가 끝나도 사라지지 않습니다. 남는 건 외형뿐입니다.</p>
    </div>`;
  }

  const view = resolveView(state, uid);
  if (!view) return renderItemDetail(null);

  if (uid.startsWith(CODEX_PREFIX)) {
    const have = state.items.some((v) => v.archetype.id === view.archetype.id);
    return renderItemDetail(view, {
      viewerNick: state.viewerNick,
      readOnly: true,
      note: have
        ? '도감 항목입니다. 사용은 장비·재료 탭에서 합니다.'
        : '도감에만 있습니다. 아직 손에 들어온 적은 없습니다.',
    });
  }

  return renderItemDetail(view, {
    viewerNick: state.viewerNick,
    equipped: isEquipped(state, uid),
  });
}

function capacityHtml(state: State): string {
  const used = state.items.length;
  const tight = used >= INVENTORY_SIZE - 4;
  return `<span class="u-num u-fs-3 ${tight ? 'u-warn' : 'u-ink-3'}">${used} / ${INVENTORY_SIZE}</span>`;
}

// ── 셸 ─────────────────────────────────────────

const STYLE = `<style>
.inv { display:grid; grid-template-columns: calc(var(--slot) * 3) 1fr; gap: var(--s-5); align-items: start; }
@media (max-width: 760px) { .inv { grid-template-columns: 1fr; } }
.inv-side { display:flex; flex-direction:column; gap: var(--s-3); }

/* 에셋이 0개다. 실루엣은 토큰 색과 간격만으로 세운다 —
   착용한 무기의 등급색이 칼날에 그대로 들어간다 */
.inv-fig { position:relative; height: calc(var(--slot) * 3);
  background: var(--pit); border:1px solid var(--line); border-radius: var(--r-3);
  box-shadow: var(--sh-carve); overflow:hidden; }
.inv-fig i { position:absolute; display:block; background: var(--raised-hi); border:1px solid var(--edge); }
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

.inv-slots { display:grid; grid-template-columns: repeat(2, var(--slot));
  gap: var(--slot-gap); justify-content:center; }
.inv-slot { display:flex; flex-direction:column; align-items:center; gap: var(--s-1); }
.inv-slot__label { font-size: var(--fs-1); letter-spacing: var(--ls-label); color: var(--ink-3); }

.inv-tools { display:flex; flex-wrap:wrap; gap: var(--s-2); align-items:center; margin-bottom: var(--s-3); }
.inv-tools .field { flex: 1 1 100%; }
.inv-gridwrap { max-height: calc(var(--slot) * 5 + var(--slot-gap) * 5);
  overflow-y:auto; padding: var(--s-3) 0; }
.inv-detail { margin-top: var(--s-4); }
.inv-toast { position:fixed; left:50%; bottom: var(--s-5); transform: translateX(-50%); z-index: var(--z-toast); }
</style>`;

function shell(state: State): string {
  const body = `<div class="inv">
    <aside class="inv-side" id="inv-side">${sideHtml(state)}</aside>
    <div class="inv-main">
      <div class="inv-tools">
        ${searchBar('inv-q', '이름으로 찾기', { value: state.query })}
        <span id="inv-filters" class="u-row">${filtersHtml(state)}</span>
      </div>
      <div id="inv-tabs">${tabsHtml(state)}</div>
      <div id="inv-summary">${state.tab === 'codex' ? codexSummary(state) : ''}</div>
      <div class="inv-gridwrap" id="inv-grid">${gridHtml(state)}</div>
      <div class="inv-detail" id="inv-detail">${detailHtml(state)}</div>
    </div>
  </div>`;

  const shellPanel = panel('인벤토리', body, {
    wide: true,
    id: 'inv-panel',
    headExtraHtml: `${capacityHtml(state)}${button('닫기', { id: 'inv-close', small: true })}`,
    footerHtml: `<span class="u-fs-3 u-ink-3">칸을 두 번 누르면 대장간으로 보냅니다</span>
      <span class="u-right u-fs-3 u-ink-3">Esc · 닫기</span>`,
  });

  return `${STYLE}${shellPanel}<div class="inv-toast" id="inv-toast"></div>`;
}

// ── 열기 / 닫기 ────────────────────────────────

let disposeTooltip: (() => void) | null = null;
let escHandler: ((ev: KeyboardEvent) => void) | null = null;
let toastTimer = 0;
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
  overlay.close();
}

export function openInventory(opts: InventoryOpts = {}): void {
  const items = opts.items ?? MOCK_ITEMS;
  const state: State = {
    viewerNick: opts.viewerNick ?? MOCK_NICK,
    items: [...items],
    archetypes: opts.archetypes ?? MOCK_ARCHETYPES,
    profile: opts.profile ?? MOCK_PROFILE,
    stackCount: opts.stackCount ?? MOCK_STACK_COUNT,
    equipped: opts.equipped ?? autoEquip(items),
    tab: 'gear',
    query: '',
    tier: 'all',
    kind: 'all',
    sort: 'tier',
    selected: null,
  };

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

  const refresh = (parts: { side?: boolean; grid?: boolean; head?: boolean } = {}): void => {
    const detail = pick('#inv-detail');
    if (detail) detail.innerHTML = detailHtml(state);
    if (parts.grid !== false) {
      const grid = pick('#inv-grid');
      if (grid) grid.innerHTML = gridHtml(state);
      const summary = pick('#inv-summary');
      if (summary) summary.innerHTML = state.tab === 'codex' ? codexSummary(state) : '';
      const filters = pick('#inv-filters');
      if (filters) filters.innerHTML = filtersHtml(state);
      const tabBar = pick('#inv-tabs');
      if (tabBar) {
        const hadFocus = tabBar.contains(document.activeElement);
        tabBar.innerHTML = tabsHtml(state);
        if (hadFocus) tabBar.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
      }
    }
    if (parts.side) {
      const side = pick('#inv-side');
      if (side) side.innerHTML = sideHtml(state);
    }
    if (parts.head) {
      const cap = pick('#inv-panel .panel__head .u-num');
      if (cap) cap.textContent = `${state.items.length} / ${INVENTORY_SIZE}`;
    }
  };

  const sendToForge = (view: ItemView): void => {
    if (opts.onForge) opts.onForge(view);
    else flash(`${view.archetype.name} 을(를) 대장간에 올렸습니다`);
  };

  // ── 선택 ──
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
        handleAction(action.dataset.act ?? '', action.dataset.uid ?? '');
        return;
      }

      const tab = target.closest<HTMLElement>('[data-tab]');
      if (tab) {
        state.tab = (tab.dataset.tab ?? 'gear') as TabKey;
        state.kind = 'all';
        state.selected = null;
        refresh();
        return;
      }

      const cell = target.closest<HTMLElement>('.cell[data-uid], .cell[data-avatar]');
      if (cell) {
        const avatarId = cell.dataset.avatar;
        state.selected = avatarId ? `${AVATAR_PREFIX}${avatarId}` : (cell.dataset.uid ?? null);
        refresh({ grid: true, side: true });
      }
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
      if (!uid || uid.startsWith(CODEX_PREFIX)) return;
      const view = owned(state, uid);
      if (view) sendToForge(view);
    },
    on,
  );

  node.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const cell = target.closest<HTMLElement>('.cell[data-uid], .cell[data-avatar]');
      if (!cell) return;
      ev.preventDefault();
      const avatarId = cell.dataset.avatar;
      state.selected = avatarId ? `${AVATAR_PREFIX}${avatarId}` : (cell.dataset.uid ?? null);
      refresh({ grid: true, side: true });
    },
    on,
  );

  // ── 검색 · 필터 ──
  node.addEventListener(
    'input',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLInputElement) || target.id !== 'inv-q') return;
      state.query = target.value;
      state.selected = null;
      const grid = pick('#inv-grid');
      if (grid) grid.innerHTML = gridHtml(state);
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
      refresh();
    },
    on,
  );

  function handleAction(act: string, uid: string): void {
    const view = owned(state, uid);
    if (!view) return;

    if (act === 'equip') {
      const slot = slotOf(view);
      if (!slot) return;
      state.equipped[slot] = uid;
      flash(`${view.archetype.name} 을(를) 착용했습니다`);
      refresh({ grid: true, side: true });
      return;
    }
    if (act === 'unequip') {
      const slot = slotOf(view);
      if (!slot) return;
      state.equipped[slot] = null;
      flash(`${view.archetype.name} 을(를) 해제했습니다`);
      refresh({ grid: true, side: true });
      return;
    }
    if (act === 'forge') {
      sendToForge(view);
      return;
    }
    if (act === 'dismantle') {
      const slot = slotOf(view);
      if (slot && state.equipped[slot] === uid) state.equipped[slot] = null;
      state.items = state.items.filter((v) => v.instance.uid !== uid);
      state.selected = null;
      flash(`${view.archetype.name} 을(를) 분해했습니다`);
      refresh({ grid: true, side: true, head: true });
    }
  }

  // ── 떠 있는 툴팁 ──
  disposeTooltip = mountFloatingTooltip(node, {
    viewerNick: state.viewerNick,
    resolve: (uid) => resolveView(state, uid),
  });

  escHandler = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape') return;
    closeInventory();
    opts.onClose?.();
  };
  window.addEventListener('keydown', escHandler);

  // 검색이 코어 기능이므로 열리자마자 커서가 검색창에 있다 (§3.2)
  pick<HTMLInputElement>('#inv-q')?.focus();
}
