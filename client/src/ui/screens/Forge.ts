/**
 * ★ 대장간 화면 — 3×3 이름 조합 (기획/GDD_v0.2.md §8.1 · §8.3 · §8.4 · §8.5)
 *
 * 이 화면이 이 게임의 심장이다. 그래서 두 가지를 특별히 지킨다.
 *
 * ① 로딩 스피너를 쓰지 않는다.
 *    LLM 대기 2~5초는 "빈 시간"이 아니라 화로가 이름을 읽는 시간이다(§8.5).
 *    막1(가열·이름 읽기) → 막2(200판 검증 그래프) → 막3(결과·각인) 3막으로 나눠
 *    대기 자체를 콘텐츠로 만든다. 스피너를 쓰는 순간 "이름을 읽는 게임"이라는
 *    주장을 화면이 스스로 부정한다.
 *
 * ② 확률은 조합 전에 실시간으로 바뀐다.
 *    주문서를 꽂는 순간 숫자가 확정값으로 즉시 바뀌고 1회 tick 한다(§8.1).
 *
 * 스타일은 전부 ui/tokens.css, 마크업 조각은 전부 ui/components.ts 를 쓴다.
 * 여기서 새 색·새 간격을 만들지 않는다.
 */

import {
  DESTROY_BASE,
  DESTROY_PER_EXTRA_ITEM,
  DESTROY_TIER_MOD,
  DISCOVERY_RATE,
  FORGE_SCROLL_SLOTS,
  FORGE_SLOTS,
  INVENTORY_SIZE,
  ONBOARDING_FORGE_COUNT,
  SCROLL_COST,
  SIM_BAND,
  SIM_RUNS,
  TIERS,
  TIER_COLOR,
} from '@shared/constants';
import type {
  Archetype,
  ForgeOutcome,
  ForgeRequest,
  ForgeResponse,
  ItemInstance,
  ScrollId,
  Stats,
  Tier,
} from '@shared/types';
import { ZERO_STATS } from '@shared/types';
import { ApiError, api } from '../../net/api';
import { gearSlotOfUid, isGearEquipped, unequipGear } from '../../state/equipment';
import { auth } from '../../state/storage';
import { escapeHtml, overlay } from '../Overlay';
import {
  type ItemView,
  button,
  chip,
  emptyState,
  forgeGrid,
  hintLine,
  itemCell,
  itemGrid,
  optionLine,
  panel,
  probabilityRow,
  searchBar,
  section,
  sigilLine,
  simGraph,
  statList,
  tierBadge,
  toast,
} from '../components';
import { MOCK_ITEMS, MOCK_NICK, MOCK_SIM_CURVE, findArchetype } from '../mockData';

// ── 연출 타이밍 ────────────────────────────────
// 막1은 실제 응답이 늦으면 그만큼 길어진다(= 진짜 대기). 최소 길이만 보장한다.
const T_ACT1_MIN = 1200;
const T_ACT2 = 1700;
/**
 * 검증 연출의 하한. 앞에서 오래 기다린 사람은 뒤를 줄여 준다.
 * 0 으로 두지 않는 이유는 200판 그래프가 이 게임의 핵심 주장("엔진이 검증한다")이라
 * 아예 안 보이면 안 되기 때문이다.
 */
const T_ACT2_MIN = 700;
/** 캐시 히트여도 짧게 재생한다 — 연출 일관성(§8.5) */
const T_ACT2_CACHED = 600;
const T_ACT3_DELAY = 260;
/** 데모 모드에서 LLM 왕복을 흉내내는 지연 */
const T_DEMO_LATENCY = 2100;

/** simGraph y축 상한. curve 는 TTK 배율이므로 2.0 이 사실상 천장이다 */
const SIM_MAX_Y = 2;

// ── 공개 타입 ──────────────────────────────────

/** 심사 영상 촬영용 강제 결과. 서버가 스텁이라 이게 없으면 nonsense 만 보게 된다 */
export type DemoOutcome = 'success' | 'discovery' | 'nonsense' | 'destroyed';

export interface ForgeScreenOpts {
  /** 각인 "내 것" 판정 기준. 없으면 storage → 목데이터 순으로 떨어진다 */
  nick?: string;
  inventory?: ItemView[];
  slots?: (ItemView | null)[];
  /** 온보딩 보정(§9.4) 판정용. 기본값은 온보딩을 지난 상태 = §8.1 목업 숫자 */
  forgeCount?: number;
  /** 지정하면 api.forge() 를 타지 않고 이 결과를 만든다 */
  demo?: DemoOutcome | null;
  /** 데모 버튼 줄 노출 여부. 기본: dev 빌드이거나 ?demo=1 */
  demoBar?: boolean;
  onClose?: () => void;
  onForged?: (res: ForgeResponse) => void;
}

// ── 내부 상태 ──────────────────────────────────

/**
 * 4단계. 한 화면에 다 넣으면 패널 5·버튼 7이 되어 아무도 못 읽는다(체크리스트 G4).
 * 기능은 하나도 빼지 않고 자리만 옮긴다.
 *
 *   materials 재료 넣기  3×3 + 인벤 목록
 *   confirm   확인       재료 요약 + 주문서 2칸 + 확률 + [벼리기]
 *   forging   연출       전체화면. 다른 UI 없음
 *   result    결과       만들어진 물건 하나 + 각인
 */
type Phase = 'materials' | 'confirm' | 'forging' | 'result';

interface ScrollKind {
  key: 'mutate' | 'protect';
  labelKo: string;
}

/** 슬롯은 2칸이고 종류는 3종이다 — "변이 + 보호"가 표준 조합이 된다(§8.4) */
const ALL_SCROLL_KINDS: ScrollKind[] = [
  { key: 'mutate', labelKo: '변이' },
  { key: 'protect', labelKo: '보호' },
];
const SCROLL_KINDS: ScrollKind[] = ALL_SCROLL_KINDS.slice(0, FORGE_SCROLL_SLOTS);

interface State {
  nick: string;
  inv: ItemView[];
  slots: (ItemView | null)[];
  mutate: ScrollId | null;
  protect: boolean;
  forgeCount: number;
  phase: Phase;
  query: string;
  result: ForgeResponse | null;
  demo: DemoOutcome | null;
  demoBar: boolean;
  /** 확률이 방금 바뀌었는가 — 1회 tick 용 */
  tick: boolean;
  lastProb: [number, number];
  /** 진행 중인 연출을 무효화하는 토큰. 닫히면 증가한다 */
  seq: number;
  raf: number;
  onClose?: () => void;
  onForged?: (res: ForgeResponse) => void;
}

function emptySlots(): (ItemView | null)[] {
  return Array.from({ length: FORGE_SLOTS }, () => null);
}

const st: State = {
  nick: MOCK_NICK,
  inv: [],
  slots: emptySlots(),
  mutate: null,
  protect: false,
  forgeCount: ONBOARDING_FORGE_COUNT,
  phase: 'materials',
  query: '',
  result: null,
  demo: null,
  demoBar: false,
  tick: false,
  lastProb: [0, 0],
  seq: 0,
  raf: 0,
};

let root: HTMLElement | null = null;
let bound = false;

// ── 계산 ──────────────────────────────────────

function filledItems(): ItemView[] {
  return st.slots.filter((s): s is ItemView => s !== null);
}

function hasBase(): boolean {
  return filledItems().some((v) => v.archetype.kind !== 'material');
}

function topTier(items: ItemView[]): Tier {
  let best: Tier = 'common';
  for (const v of items) {
    if (TIERS.indexOf(v.instance.tier) > TIERS.indexOf(best)) best = v.instance.tier;
  }
  return best;
}

/** §9.4 — 온보딩 첫 3회는 100%. 심사자가 하이라이트를 반드시 보게 한다 */
function discoveryRate(mutate: ScrollId | null): number {
  if (st.forgeCount < ONBOARDING_FORGE_COUNT) return 1;
  if (mutate === 'mutate2') return DISCOVERY_RATE.mutate2;
  if (mutate === 'mutate1') return DISCOVERY_RATE.mutate1;
  return DISCOVERY_RATE.base;
}

/** §8.3 산식: 6% + (투입 수 − 2) × 1%p + 등급 보정. 보호 주문서면 0% */
function destroyRate(protect: boolean): number {
  const items = filledItems();
  if (items.length === 0) return 0;
  if (protect) return 0;
  const raw =
    DESTROY_BASE +
    Math.max(0, items.length - 2) * DESTROY_PER_EXTRA_ITEM +
    DESTROY_TIER_MOD[topTier(items)];
  return Math.min(1, Math.max(0, raw));
}

function tierVars(tier: Tier): string {
  return `--tier:${TIER_COLOR[tier]};--tier-ink:var(--tier-${tier}-ink)`;
}

function kindKo(a: Archetype): string {
  return a.kind === 'weapon' ? '무기' : a.kind === 'armor' ? '방어구' : '재료';
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ── 1단계: 재료 넣기 / 2단계: 확인 ──────────────

function scrollSlotHtml(kind: ScrollKind): string {
  const filled = kind.key === 'mutate' ? st.mutate !== null : st.protect;
  const name =
    kind.key === 'mutate'
      ? st.mutate === 'mutate2'
        ? '변이 II'
        : st.mutate === 'mutate1'
          ? '변이 I'
          : ''
      : st.protect
        ? '보호'
        : '';
  const cost =
    kind.key === 'mutate'
      ? st.mutate
        ? SCROLL_COST[st.mutate]
        : null
      : st.protect
        ? SCROLL_COST.protect
        : null;

  // 주문서는 등급이 없다 → 레일을 brass 로 덮어 "사람이 꽂은 것"으로 읽히게 한다
  const style = filled ? '--rail:var(--brass)' : '';
  const cls = filled ? 'cell cell--forge' : 'cell cell--forge cell--empty';

  // ⚠ <button> 이 아니라 <div role="button"> 이다. 주문서 칸은 아이템 칸과 같은 물건이고
  //   (itemCell 도 div 다), 화면당 "주요 버튼 ≤3" 예산을 슬롯이 잡아먹으면 안 된다.
  return `<div class="u-col" style="align-items:center;gap:var(--s-1)">
    <div class="${cls}" style="${style}" role="button" tabindex="0"
      data-act="scroll" data-kind="${kind.key}"
      aria-label="${escapeHtml(`${kind.labelKo} 주문서 슬롯`)}">
      <span class="cell__tier" aria-hidden="true">✦</span>
      ${filled ? `<span class="cell__name">${escapeHtml(name)}</span>` : ''}
      ${cost !== null ? `<span class="cell__count">${cost}</span>` : ''}
    </div>
    <span class="u-caps">${escapeHtml(kind.labelKo)}</span>
  </div>`;
}

function probabilityHtml(): string {
  const discBefore = discoveryRate(null);
  const discAfter = discoveryRate(st.mutate);
  const destBefore = destroyRate(false);
  const destAfter = destroyRate(st.protect);

  const changed = st.tick && (st.lastProb[0] !== discAfter || st.lastProb[1] !== destAfter);
  st.lastProb = [discAfter, destAfter];

  return `${probabilityRow('신규 발견 확률', discBefore, discAfter, {
    betterWhen: 'higher',
    scrolled: st.mutate !== null,
    tick: changed,
  })}
  ${probabilityRow('파괴 확률', destBefore, destAfter, {
    betterWhen: 'lower',
    scrolled: st.protect,
    tick: changed,
    bar: true,
  })}`;
}

function pickerHtml(): string {
  const inSlot = new Set(filledItems().map((v) => v.instance.uid));
  const q = st.query.trim();
  const list = q
    ? st.inv.filter((v) => v.archetype.name.includes(q) || kindKo(v.archetype).includes(q))
    : st.inv;

  // 베이스(무기·방어구)를 앞으로 끌어올린다. 재료가 훨씬 많이 떨어지므로 섞어 놓으면
  // "무기 또는 방어구 1개 필수" 를 읽고도 그걸 찾느라 헤맨다.
  // 착용 중인 것은 어차피 못 넣으므로 맨 뒤로 보낸다.
  const rank = (v: ItemView): number => {
    if (isGearEquipped(v.instance.uid)) return 2;
    return v.archetype.kind === 'material' ? 1 : 0;
  };
  const sorted = [...list].sort((a, b) => rank(a) - rank(b));

  const lockedCount = list.filter((v) => isGearEquipped(v.instance.uid)).length;

  const cells = sorted.map((v) => {
    const locked = isGearEquipped(v.instance.uid);
    return itemCell(v, {
      dimmed: locked || inSlot.has(v.instance.uid),
      viewerNick: st.nick,
      // 잠긴 칸도 누를 수는 있게 둔다 — 눌렀을 때 왜 안 되는지 말해 주는 편이
      // 아무 반응 없는 것보다 낫다
      data: locked ? { act: 'pick', locked: '1' } : { act: 'pick' },
    });
  });

  const body = cells.length
    ? itemGrid(cells, { cols: 8 })
    : emptyState('검색 결과가 없습니다', { hint: '이름 일부만 입력해도 됩니다' });

  // 규칙은 부딪히기 전에 말한다. 부딪힌 뒤에만 알려 주면 그건 함정이다
  const lockedNote =
    lockedCount > 0
      ? `<p class="u-fs-3 u-ink-3" style="margin-top:var(--s-2)">
          착(着) 표시 ${lockedCount}개는 착용 중이라 넣을 수 없습니다 — 인벤토리(I)에서 해제하세요
        </p>`
      : '';

  return section(
    '인벤토리 — 칸을 누르면 대장간에 들어갑니다',
    `${searchBar('forge-search', '이름으로 찾기', {
      value: st.query,
      countLabel: `${list.length} / ${INVENTORY_SIZE}`,
    })}
    <div id="forge-picker" style="margin-top:var(--s-3);max-height:186px;overflow:auto">${body}</div>
    ${lockedNote}`,
  );
}

/**
 * 데모 강제 결과. 버튼 5개짜리 줄이었는데 <select> 한 줄로 접었다 —
 * 기능은 그대로지만 2단계의 버튼 예산(≤3)을 건드리지 않는다.
 */
function demoBarHtml(): string {
  if (!st.demoBar) return '';
  const opts: { key: DemoOutcome | 'server'; label: string }[] = [
    { key: 'server', label: '서버에 물어본다' },
    { key: 'success', label: '성공' },
    { key: 'discovery', label: '최초 발견' },
    { key: 'nonsense', label: '불성립' },
    { key: 'destroyed', label: '파괴' },
  ];
  const options = opts
    .map((o) => {
      const on = (st.demo ?? 'server') === o.key;
      return `<option value="${o.key}"${on ? ' selected' : ''}>${escapeHtml(o.label)}</option>`;
    })
    .join('');
  return section(
    '데모 — 다음 벼리기의 결과를 강제한다 (심사 영상 촬영용)',
    `<label class="field" for="forge-demo">
      <span class="field__glyph" aria-hidden="true">✦</span>
      <select class="field__input" id="forge-demo">${options}</select>
    </label>`,
  );
}

/** 1단계 — 3×3 그리드와 인벤 목록. 확률도 주문서도 여기 없다 */
function materialsHtml(): string {
  const items = filledItems();
  const ok = hasBase();

  // 픽업하면 더 센 것이 자동 장착되므로, 무기는 대개 "착용 중" 상태다.
  // 그 상태에서 "무기 또는 방어구 1개 필수" 만 띄우면 넣을 게 눈앞에 있는데
  // 왜 안 되는지 알 수 없는 막다른 길이 된다. 이유와 나갈 길을 같이 말한다.
  const freeBase = st.inv.some(
    (v) => v.archetype.kind !== 'material' && !isGearEquipped(v.instance.uid),
  );
  const hint = ok
    ? hintLine('베이스가 들어갔습니다 — [다음]으로', 'ok')
    : freeBase
      ? hintLine('무기 또는 방어구 1개 필수', 'warn')
      : hintLine('넣을 수 있는 무기·방어구가 없습니다 — 인벤토리(I)에서 해제하세요', 'warn');

  const body = `
    <div id="forge-slots">${forgeGrid(st.slots, { viewerNick: st.nick })}</div>
    <div style="margin-top:var(--s-3)">${hint}</div>
    ${pickerHtml()}
  `;

  // 넣을 수 있는 베이스가 하나도 없으면 [비우기] 는 아무 일도 하지 않는다(칸이 비었으니).
  // 그 자리를 유일한 출구로 바꾼다 — 버튼 예산(≤3)은 그대로 두고 막다른 길만 없앤다.
  // 해제는 여전히 **명시적 행동**이다. 착용품이 조용히 녹는 일은 일어나지 않는다.
  const mid =
    !ok && !freeBase
      ? button('무기 해제하고 넣기', { small: true, data: { act: 'unequip-base' } })
      : button('비우기', { small: true, disabled: items.length === 0, data: { act: 'clear' } });

  const foot = `${button('다음 →', {
    variant: 'primary',
    wide: true,
    id: 'forge-next',
    disabled: !ok,
    data: { act: 'next' },
  })}
  ${mid}
  <span class="u-right">${button('닫기', { data: { act: 'close' } })}</span>`;

  return panel('대장간', body, {
    subtitle: `1 / 4 · 재료 넣기 — ${items.length} / ${FORGE_SLOTS} 칸`,
    footerHtml: foot,
  });
}

/** 2단계 — 넣은 것을 요약해서 보여주고, 주문서와 확률만 다룬다 */
function confirmHtml(): string {
  const items = filledItems();
  const ok = hasBase();

  const summary = items.length
    ? `<div class="u-row u-wrap">${items
        .map((v) => chip(`${v.archetype.name} · ${kindKo(v.archetype)}`))
        .join('')}</div>`
    : emptyState('재료가 비었습니다', { hint: '[뒤로] 에서 다시 넣으세요' });

  const hint =
    st.forgeCount < ONBOARDING_FORGE_COUNT
      ? hintLine(`첫 ${ONBOARDING_FORGE_COUNT}회 조합은 신규 발견이 확정됩니다`, 'ok')
      : hintLine('되돌릴 수 없습니다. 재료는 소모됩니다', 'plain');

  const body = `
    ${section(`재료 ${items.length}개`, summary)}
    ${section(
      '주문서 — 종류별 1개. 실패해도 소모됩니다',
      `<div class="u-row" style="gap:var(--slot-gap);align-items:flex-start">
        ${SCROLL_KINDS.map(scrollSlotHtml).join('')}
      </div>`,
    )}
    ${section('확률', `${probabilityHtml()}<div style="margin-top:var(--s-2)">${hint}</div>`)}
    ${demoBarHtml()}
  `;

  const foot = `${button('벼 리 기', {
    variant: 'primary',
    wide: true,
    id: 'forge-do',
    disabled: !ok,
    data: { act: 'forge' },
  })}
  ${button('← 뒤로', { small: true, data: { act: 'back' } })}
  <span class="u-right">${button('닫기', { data: { act: 'close' } })}</span>`;

  return panel('대장간', body, { subtitle: '2 / 4 · 확인', footerHtml: foot });
}

// ── 3단계: 연출 — 막1/막2를 한 번에 마운트하고 토글한다 ──
// 재렌더로 갈아끼우면 .cell--heating 의 가열 애니메이션이 처음부터 다시 돈다.
// 버튼을 하나도 두지 않는다. 여기서 누를 수 있는 것이 없다는 게 이 단계의 내용이다.

/**
 * 대기 중 멘트. 새 조합은 LLM 왕복에 3~4.5초가 걸리고, 그 시간은 없앨 수 없다.
 * 없앨 수 없으면 **볼 만하게** 만든다.
 *
 * 진행 상황을 흉내내는 가짜 문구("70% 완료")는 쓰지 않는다. 실제로 아는 것만 말한다 —
 * 지금 무엇을 하고 있는지, 그리고 이 게임이 어떤 게임인지.
 */
const ANVIL_LINES: readonly string[] = [
  '화로에 불을 올린다',
  '쇠가 붉어지기를 기다린다',
  '넣은 것들의 이름을 읽는다',
  '이름과 이름 사이를 맞춰 본다',
  '말이 되는 결합인지 헤아린다',
  '형태를 잡는다',
  '날을 세운다',
  '두들겨 결을 편다',
  '식히기 전에 한 번 더 본다',
];

/** 재료 이름을 한 번은 불러 준다 — 내가 넣은 것이 화면에 등장해야 내 조합이 된다 */
function anvilLines(): string[] {
  const mats = filledItems().map((v) => v.archetype.name);
  const lines = [...ANVIL_LINES];
  if (mats.length > 0) lines.splice(2, 0, `${mats[0]}… 쓸 만한 쇠다`);
  if (mats.length > 1) lines.splice(5, 0, `${mats[1]}… 여기에 섞는다`);
  return lines;
}

/** 모루와 망치. 에셋이 없으므로 도형과 그림자만으로 세운다 */
function anvilHtml(): string {
  return `<div class="anvil" role="img" aria-label="대장장이가 망치질하는 중">
    <div class="anvil__stage">
      <i class="anvil__hammer"></i>
      <i class="anvil__body"></i>
      <i class="anvil__base"></i>
      <i class="anvil__glow"></i>
      <span class="anvil__spark" style="--d:0ms;--x:-26px"></span>
      <span class="anvil__spark" style="--d:60ms;--x:-9px"></span>
      <span class="anvil__spark" style="--d:30ms;--x:11px"></span>
      <span class="anvil__spark" style="--d:90ms;--x:28px"></span>
    </div>
  </div>`;
}

function forgingHtml(): string {
  const body = `
    <div id="forge-slots">${forgeGrid(st.slots, { viewerNick: st.nick })}</div>

    <div class="forge-stage u-col" style="align-items:center;justify-content:center;margin-top:var(--s-5);gap:var(--s-3)">
      <div id="forge-act1" class="u-col u-center" style="align-items:center;gap:var(--s-3)">
        ${anvilHtml()}
        <p class="anvil__line" id="forge-line">${escapeHtml(anvilLines()[0] ?? '')}</p>
        <p class="u-fs-3 u-ink-3">이름만으로 무엇이 될지 정해진다</p>
      </div>

      <div id="forge-act2" class="u-hidden" style="width:100%">
        <div class="u-center" style="margin-bottom:var(--s-3)">
          <span class="u-caps">막 2 — 만든 것이 게임을 망치지 않는지 검증한다</span>
        </div>
        <div id="forge-sim">${simGraph([], {
          bandMin: SIM_BAND.ttkMin,
          bandMax: SIM_BAND.ttkMax,
          max: SIM_MAX_Y,
          total: SIM_RUNS,
        })}</div>
      </div>
    </div>
  `;

  return panel('대장간', body, {
    subtitle: '3 / 4 · 벼리는 중',
    full: true,
    footerHtml: `<span class="u-fs-2 u-ink-3">화로가 이름을 읽는 중 — 지금 되돌릴 수 없습니다</span>`,
  });
}

// ── 4단계: 결과 — §8.3 3분기 ───────────────────

function lossRow(key: string, value: string, tone: 'ok' | 'gone' | 'danger'): string {
  const cls = tone === 'ok' ? 'u-ok' : tone === 'danger' ? 'u-danger' : 'u-ink-3';
  return `<div class="u-row-between">
    <span class="u-fs-3 u-ink-2">${escapeHtml(key)}</span>
    <span class="u-fs-3 ${cls}">${escapeHtml(value)}</span>
  </div>`;
}

/** §8.3 손실 규칙표를 화면에 그대로 옮긴다. 뭘 잃었는지 안 보여주면 도박이 성립하지 않는다 */
function lossTableHtml(outcome: ForgeOutcome): string {
  const base =
    outcome === 'success'
      ? lossRow('베이스 장비', '새 장비로 대체', 'ok')
      : outcome === 'nonsense'
        ? lossRow('베이스 장비', '보존', 'ok')
        : lossRow('베이스 장비', '소실', 'danger');
  const scrolls =
    st.mutate === null && !st.protect
      ? lossRow('주문서', '사용 안 함', 'ok')
      : lossRow('주문서', '소실', 'gone');
  return section(
    '이번 벼림의 손실',
    `<div class="u-col" style="gap:2px">
      ${base}
      ${lossRow('재료', '소실', 'gone')}
      ${scrolls}
    </div>`,
  );
}

/**
 * 벼려낸 물건의 그림. 서버가 이미지 모델로 원형마다 한 장씩 만든다.
 *
 * 없을 수 있다 — 레이트 리밋에 걸렸거나 토큰이 없거나 아직 만드는 중일 수 있다.
 * 그래서 404 면 스스로 사라지고, 화면은 이름·등급·각인만으로도 완성되게 둔다.
 * 그림이 없다고 결과 화면이 깨지면 안 된다.
 */
function spriteHtml(a: Archetype): string {
  return `<img class="forge-sprite" alt="${escapeHtml(`${a.name} 스프라이트`)}"
    src="/api/sprite/${encodeURIComponent(a.id)}"
    onerror="this.remove()" />`;
}

function successHtml(res: ForgeResponse): string {
  const a = res.archetype;
  const inst = res.instance;
  if (!a || !inst) return nonsenseHtml(res);

  const mine = a.firstMaker !== null && a.firstMaker === st.nick;
  const stats = statList(inst.stats);
  const options = a.options.map(optionLine).join('');

  const banner = res.isFirstDiscovery
    ? `<span class="forge-banner">★ 최초 발견 — 이 이름은 세상에 없었습니다</span>`
    : res.cacheHit
      ? `<span class="u-caps">이미 누군가 벼려낸 적 있는 조합입니다</span>`
      : '';

  const body = `
    <div class="u-col u-center" style="align-items:center;gap:var(--s-3)">
      ${banner}
      ${spriteHtml(a)}
      <div class="forge-result" style="${tierVars(inst.tier)}">${escapeHtml(a.name)}</div>
      <div class="u-row" style="justify-content:center">
        ${tierBadge(inst.tier)}
        ${chip(`${kindKo(a)}${a.weaponClass ? ` · ${a.weaponClass}` : ''}`)}
        ${res.simReport ? chip(`검증 ${res.simReport.runs}판 통과`, { glyph: '✓' }) : ''}
      </div>
      ${a.flavorKo ? `<p class="tip__flavor u-center">${escapeHtml(a.flavorKo)}</p>` : ''}
    </div>

    ${stats ? section('능력치', stats) : ''}
    ${options ? section('옵션', options) : ''}

    ${section(
      '각인',
      sigilLine(a.firstMaker, a.firstMadeAt, {
        mine,
        isNew: res.isFirstDiscovery,
        lineageCount: a.usedAsMaterialCount,
        standalone: true,
      }),
    )}

    ${lossTableHtml('success')}
  `;

  return panel('벼림 완료', body, {
    subtitle: `4 / 4 · ${res.isFirstDiscovery ? '최초 제작' : '성공'}`,
    footerHtml: resultFootHtml(),
  });
}

function nonsenseHtml(res: ForgeResponse): string {
  // 불성립은 무섭게 생기면 안 된다 — 실험을 멈추는 순간 캐시도 AI 다양성도 죽는다(§8.3)
  const body = `
    <div class="u-col u-center" style="align-items:center;gap:var(--s-3)">
      <span class="forge-nonsense">조합 불성립</span>
      <p class="tip__flavor u-center" style="max-width:380px">
        ${escapeHtml(res.reasonKo ?? '이 이름들은 서로 아무 말도 하지 않았습니다.')}
      </p>
      <p class="u-fs-3 u-ink-3">베이스 장비는 그대로 돌려받았습니다. 다시 시도해도 됩니다.</p>
    </div>
    ${lossTableHtml('nonsense')}
  `;
  return panel('벼림 실패', body, { subtitle: '4 / 4 · 불성립', footerHtml: resultFootHtml() });
}

function destroyedHtml(res: ForgeResponse): string {
  const lost = st.slots.find(
    (s): s is ItemView => s !== null && s.instance.uid === res.destroyedUid,
  );
  const lostName = lost?.archetype.name ?? '베이스 장비';

  // 소실된 이름은 --ink-3 으로 그린다. danger-hi ↔ legendary-ink 대비가 1.04라
  // 붉게 칠하면 레전드리 이름과 구분이 안 된다. 그리고 이미 사라진 물건이다.
  const body = `
    <div class="u-col u-center" style="align-items:center;gap:var(--s-3)">
      <span class="u-fs-6 u-danger">💥 화로가 이겨냈습니다</span>
      <div class="forge-result" style="color:var(--ink-3)">${escapeHtml(lostName)}</div>
      <p class="tip__flavor u-center" style="max-width:380px">
        ${escapeHtml(res.reasonKo ?? '쇠가 견디지 못하고 갈라졌습니다.')}
      </p>
      <p class="u-fs-3 u-ink-3">
        ${
          lost?.archetype.kind === 'armor'
            ? '해당 부위가 공란이 됩니다.'
            : '맨손으로도 싸울 수 있습니다. 무기는 곧 다시 떨어집니다.'
        }
      </p>
    </div>
    ${lossTableHtml('destroyed')}
  `;
  return panel('벼림 실패', body, { subtitle: '4 / 4 · 파괴', footerHtml: resultFootHtml() });
}

/** 결과 화면의 결정은 하나다 — 여기서 그만두거나(보관), 한 번 더 넣거나(계속) */
function resultFootHtml(): string {
  return `${button('보관하고 나가기', { variant: 'primary', wide: true, data: { act: 'close' } })}
    <span class="u-right">${button('계속 벼리기', { data: { act: 'again' } })}</span>`;
}

function resultHtml(): string {
  const res = st.result;
  if (!res) return materialsHtml();
  if (res.outcome === 'success') return successHtml(res);
  if (res.outcome === 'destroyed') return destroyedHtml(res);
  return nonsenseHtml(res);
}

// ── 렌더 ──────────────────────────────────────

function stepHtml(): string {
  if (st.phase === 'materials') return materialsHtml();
  if (st.phase === 'confirm') return confirmHtml();
  if (st.phase === 'forging') return forgingHtml();
  return resultHtml();
}

function render(): void {
  if (!root) return;
  root.innerHTML = stepHtml();
  st.tick = false;
  if (st.phase === 'materials') {
    enableDragPick();
    enableDropSlots();
  }
}

/** 각인 스윕은 1회다. 끝나면 클래스를 뗀다 — background-clip:text 가 남으면 선택 영역이 깨진다 */
function stripSweep(): void {
  const el = root?.querySelector('.sigil--new');
  if (!el) return;
  el.addEventListener('animationend', () => el.classList.remove('sigil--new'), { once: true });
}

// ── 드래그 앤 드롭 (클릭으로도 전부 가능하다. 드래그는 덤) ──

function enableDragPick(): void {
  if (!root) return;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-act="pick"]'))) {
    el.draggable = true;
    el.addEventListener('dragstart', (ev) => {
      ev.dataTransfer?.setData('text/plain', el.dataset.uid ?? '');
    });
  }
}

function enableDropSlots(): void {
  if (!root) return;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('#forge-slots [data-slot]'))) {
    el.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      el.classList.add('cell--drop');
    });
    el.addEventListener('dragleave', () => el.classList.remove('cell--drop'));
    el.addEventListener('drop', (ev) => {
      ev.preventDefault();
      el.classList.remove('cell--drop');
      const uid = ev.dataTransfer?.getData('text/plain');
      const slot = Number(el.dataset.slot);
      if (uid && Number.isInteger(slot)) placeAt(uid, slot);
    });
  }
}

// ── 조작 ──────────────────────────────────────

function placeAt(uid: string, slot: number): void {
  const item = st.inv.find((v) => v.instance.uid === uid);
  if (!item) return;
  if (filledItems().some((v) => v.instance.uid === uid)) return;

  // ★ 착용 중인 것은 녹이지 못한다.
  // 벼리기는 재료를 소모하고 실패하면 파괴까지 한다. 지금 입고 있는 것이 그렇게
  // 사라지면 다음 판을 맨몸으로 시작하게 되는데, 그 순간을 클릭 한 번으로 만들면 안 된다.
  // 여기가 클릭·드래그 양쪽이 지나는 유일한 길목이라 검사는 이 한 곳이면 된다.
  if (isGearEquipped(uid)) {
    showToast(`${item.archetype.name} 은(는) 착용 중입니다 — 인벤토리(I)에서 해제 후 넣으세요`);
    return;
  }
  // 찬 칸에 떨어뜨리면 그 칸의 물건을 밀어내지 않는다 — 조용히 사라지는 게 제일 나쁘다
  let target = slot;
  if (st.slots[target] !== null) {
    const free = st.slots.findIndex((s) => s === null);
    if (free < 0) {
      showToast(`대장간이 가득 찼습니다 (${FORGE_SLOTS}칸)`);
      return;
    }
    target = free;
  }
  st.slots[target] = item;
  st.tick = true;
  render();
}

/**
 * 넣을 수 있는 베이스가 착용 중인 것뿐일 때의 유일한 출구.
 * 자동으로 벗기지 않고 **플레이어가 누른 순간에만** 벗는다 — 그게 이 규칙의 요지다.
 */
function unequipBaseAndPlace(): void {
  const base = st.inv.find(
    (v) => v.archetype.kind !== 'material' && isGearEquipped(v.instance.uid),
  );
  if (!base) return;
  const slot = gearSlotOfUid(base.instance.uid);
  if (slot !== null) unequipGear(slot);
  placeFirstEmpty(base.instance.uid);
  showToast(`${base.archetype.name} 해제 후 넣었습니다`);
}

function placeFirstEmpty(uid: string): void {
  const i = st.slots.findIndex((s) => s === null);
  if (i < 0) {
    showToast(`대장간이 가득 찼습니다 (${FORGE_SLOTS}칸)`);
    return;
  }
  placeAt(uid, i);
}

function toggleScroll(kind: string): void {
  if (kind === 'mutate') {
    // 상위 효과만 적용되므로 I·II 동시 투입은 의미가 없다 → 한 칸에서 순환시킨다(§8.4)
    st.mutate = st.mutate === null ? 'mutate1' : st.mutate === 'mutate1' ? 'mutate2' : null;
  } else {
    st.protect = !st.protect;
  }
  st.tick = true;
  render();
}

function showToast(message: string): void {
  if (!root) return;
  const host = document.createElement('div');
  host.style.cssText =
    'position:fixed;left:50%;bottom:var(--s-5);transform:translateX(-50%);z-index:var(--z-toast)';
  host.innerHTML = toast(message);
  root.appendChild(host);
  setTimeout(() => host.remove(), 2600);
}

// ── 데모 응답 ──────────────────────────────────
// 서버가 스텁이라 nonsense 만 돌려준다. 성공·최초발견·파괴 연출은
// 이 경로로 촬영한다. 실제 서버가 붙으면 demo 를 null 로 두면 된다.

function demoInstance(a: Archetype, tier: Tier, stats: Partial<Stats>): ItemInstance {
  return {
    uid: `demo-${a.id}`,
    archetypeId: a.id,
    tier,
    stats: { ...ZERO_STATS, ...stats },
    rolledSeed: 'demo-0001',
  };
}

const DEMO_NEW_ARCH: Archetype = {
  id: 'wpn_frostsaw_fang',
  name: '서리 문 톱니 송곳',
  kind: 'weapon',
  weaponClass: 'dagger',
  baseTier: 'unique',
  options: [
    {
      trigger: 'on_hit',
      condition: null,
      effect: 'slow',
      magnitude: 32,
      durationMs: 2500,
      cooldownMs: 0,
      flavorKo: '톱니가 문 자리에 서리가 앉는다.',
    },
    {
      trigger: 'on_crit',
      condition: null,
      effect: 'dot',
      magnitude: 14,
      durationMs: 4000,
      cooldownMs: 3000,
      flavorKo: '벌어진 상처가 얼면서 더 벌어진다.',
    },
    {
      trigger: 'on_kill',
      condition: { type: 'enemy_count', op: 'gt', value: 2 },
      effect: 'buff_speed',
      magnitude: 24,
      durationMs: 5000,
      cooldownMs: 9000,
      flavorKo: '하나가 쓰러지면 나머지 사이를 빠져나간다.',
    },
  ],
  visual: { bladeId: 3, hiltId: 2, paletteId: 5, motifId: 5 },
  flavorKo: '서리 결정을 톱니 조각에 물려 담금질했다. 물면 놓지 않고, 놓아도 얼어 있다.',
  firstMaker: null,
  firstMadeAt: null,
  usedAsMaterialCount: 0,
  source: 'runtime',
};

function demoResponse(kind: DemoOutcome): ForgeResponse {
  const sim = {
    runs: SIM_RUNS,
    avgTtkMs: 8420,
    clearRate: 0.78,
    passed: true,
    curve: MOCK_SIM_CURVE,
  };

  if (kind === 'nonsense') {
    return {
      outcome: 'nonsense',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: true,
      reasonKo: '쇳조각과 이끼는 서로 아무것도 되지 못했습니다. 이름이 붙을 자리가 없습니다.',
    };
  }

  if (kind === 'destroyed') {
    const base = filledItems().find((v) => v.archetype.kind !== 'material') ?? filledItems()[0];
    return {
      outcome: 'destroyed',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: false,
      destroyedUid: base?.instance.uid,
      reasonKo: '이름 두 개가 서로를 밀어냈고, 그 사이에서 쇠가 갈라졌습니다.',
    };
  }

  if (kind === 'discovery') {
    const a: Archetype = {
      ...DEMO_NEW_ARCH,
      firstMaker: st.nick,
      firstMadeAt: new Date().toISOString(),
    };
    return {
      outcome: 'success',
      isFirstDiscovery: true,
      isNewArchetype: true,
      cacheHit: false,
      archetype: a,
      instance: demoInstance(a, 'unique', {
        atk: 61,
        crit: 18.5,
        critDmg: 38,
        atkSpd: 14,
        move: 6,
      }),
      simReport: sim,
    };
  }

  // success — 이미 남이 각인한 원형을 내가 다시 뽑은 경우.
  // 결과 화면에 남의 이름이 뜨는 걸 보여주는 것이 이 분기의 존재 이유다.
  const known = findArchetype('wpn_nine_knot_blade') ?? DEMO_NEW_ARCH;
  return {
    outcome: 'success',
    isFirstDiscovery: false,
    isNewArchetype: false,
    cacheHit: true,
    archetype: known,
    instance: demoInstance(known, 'unique', { atk: 74, crit: 14.5, critDmg: 41, atkSpd: 9 }),
    simReport: sim,
  };
}

// ── 벼리기 ────────────────────────────────────

function buildRequest(): ForgeRequest {
  const scrolls: ScrollId[] = [];
  if (st.mutate) scrolls.push(st.mutate);
  if (st.protect) scrolls.push('protect');
  return {
    nick: st.nick,
    slots: filledItems().map((v) => ({
      uid: v.instance.uid,
      archetypeId: v.instance.archetypeId,
    })),
    scrolls,
    forgeCount: st.forgeCount,
  };
}

/** §8.3 손실 규칙을 로컬 인벤에 실제로 적용한다. 화면만 바뀌면 데모에서 티가 난다 */
function consume(res: ForgeResponse): void {
  const used = filledItems();
  const keep = new Set<string>();
  if (res.outcome === 'nonsense') {
    for (const v of used) if (v.archetype.kind !== 'material') keep.add(v.instance.uid);
  }
  const drop = new Set(used.filter((v) => !keep.has(v.instance.uid)).map((v) => v.instance.uid));
  st.inv = st.inv.filter((v) => !drop.has(v.instance.uid));

  if (res.outcome === 'success' && res.archetype && res.instance) {
    st.inv = [{ instance: res.instance, archetype: res.archetype }, ...st.inv];
  }
  st.mutate = null;
  st.protect = false;
  st.forgeCount += 1;
}

/** 200판 그래프. 막대는 한 번에 갈아끼우지 않고 append 한다 — 재렌더하면 전부 다시 자란다 */
function runSim(curve: number[], durationMs: number, seq: number): Promise<void> {
  const bars = root?.querySelector('#forge-sim .sim');
  const counter = root?.querySelector('#forge-sim .sim__counter');
  if (!bars || !counter) return Promise.resolve();

  const total = Math.min(curve.length, SIM_RUNS);
  if (total === 0) return Promise.resolve();

  return new Promise((resolve) => {
    let drawn = 0;
    const t0 = performance.now();
    const step = (now: number): void => {
      if (seq !== st.seq) {
        resolve();
        return;
      }
      const p = Math.min(1, (now - t0) / durationMs);
      const want = Math.floor(p * total);
      while (drawn < want) {
        const v = curve[drawn] ?? 1;
        const bar = document.createElement('i');
        if (v < SIM_BAND.ttkMin || v > SIM_BAND.ttkMax) bar.className = 'out';
        bar.style.setProperty('--h', `${Math.round(Math.min(1, v / SIM_MAX_Y) * 100)}%`);
        bars.appendChild(bar);
        drawn += 1;
      }
      counter.textContent = '';
      counter.append(String(drawn));
      const small = document.createElement('small');
      small.textContent = ` / ${SIM_RUNS}`;
      counter.append(small);

      if (p < 1) {
        st.raf = requestAnimationFrame(step);
      } else {
        bars.setAttribute('aria-label', `셀프플레이 검증 ${drawn} / ${SIM_RUNS}판 완료`);
        resolve();
      }
    };
    st.raf = requestAnimationFrame(step);
  });
}

/**
 * 대기 중 멘트를 돌린다. 반환값은 정지 함수 — 반드시 부른다.
 *
 * 응답이 언제 올지 모르므로 마지막 줄에서 멈추지 않고 계속 순환시킨다.
 * 멈춰 있는 화면은 "멈췄다"로 읽히고, 그 순간 사람은 새로고침을 누른다.
 */
function startAnvilLines(seq: number): () => void {
  const lines = anvilLines();
  let i = 0;
  const timer = window.setInterval(() => {
    if (seq !== st.seq) return;
    const el = root?.querySelector<HTMLElement>('#forge-line');
    if (!el) return;
    i = (i + 1) % lines.length;
    el.textContent = lines[i] ?? '';
    // 애니메이션을 재시작시키려면 클래스를 한 번 떼었다 붙여야 한다
    el.classList.remove('is-swap');
    void el.offsetWidth;
    el.classList.add('is-swap');
  }, 1400);

  return () => window.clearInterval(timer);
}

async function doForge(): Promise<void> {
  if (!hasBase() || st.phase !== 'confirm') return;

  const seq = st.seq;
  st.phase = 'forging';
  render();

  const stopLines = startAnvilLines(seq);

  // 막1 — 가열. 등급 테두리가 탈색되면서 화로 색만 남는다(tokens.css §12)
  const cells = Array.from(
    root?.querySelectorAll<HTMLElement>('#forge-slots .cell:not(.cell--empty)') ?? [],
  );
  cells.forEach((el, i) => {
    el.style.setProperty('--i', String(i));
    el.classList.add('cell--heating');
  });

  // 실제 대기가 여기서 일어난다. 응답이 빨라도 최소 T_ACT1_MIN 은 읽는 모습을 보여준다.
  const call: Promise<ForgeResponse> = st.demo
    ? wait(T_DEMO_LATENCY).then(() => demoResponse(st.demo as DemoOutcome))
    : api.forge(buildRequest());

  const waitStart = Date.now();
  let res: ForgeResponse;
  try {
    const [r] = await Promise.all([call, wait(T_ACT1_MIN)]);
    res = r;
  } catch (err) {
    stopLines();
    if (seq !== st.seq) return;
    st.phase = 'confirm';
    render();
    showToast(
      err instanceof ApiError ? err.messageKo : '서버와 통신하지 못했습니다. 다시 시도해 주세요.',
    );
    return;
  }
  stopLines();
  if (seq !== st.seq) return;

  // 이미 오래 기다린 사람에게 검증 연출까지 길게 보여주면 그때부터는 지루함이다.
  // 실측: 캐시 미스 2.9~4.5초, 캐시 히트 0.02초. 앞에서 쓴 시간만큼 뒤를 줄인다.
  const waited = Date.now() - waitStart;
  const act2Ms = Math.max(T_ACT2_MIN, T_ACT2 - Math.max(0, waited - T_ACT1_MIN));

  // 막2 — 검증 200판. 불성립·파괴는 검증할 물건 자체가 없으므로 건너뛴다.
  if (res.outcome === 'success') {
    const act1 = root?.querySelector('#forge-act1');
    const act2 = root?.querySelector('#forge-act2');
    act1?.classList.add('u-hidden');
    act2?.classList.remove('u-hidden');
    const curve = res.simReport?.curve.length ? res.simReport.curve : MOCK_SIM_CURVE;
    await runSim(curve, res.cacheHit ? T_ACT2_CACHED : act2Ms, seq);
    if (seq !== st.seq) return;
  }

  await wait(T_ACT3_DELAY);
  if (seq !== st.seq) return;

  // 막3 — 결과·각인
  consume(res);
  st.result = res;
  st.phase = 'result';
  render();
  stripSweep();
  st.onForged?.(res);
}

// ── 이벤트 ────────────────────────────────────

function onClick(ev: Event): void {
  const target = ev.target as HTMLElement | null;
  if (!target) return;

  const scrollBtn = target.closest<HTMLElement>('[data-act="scroll"]');
  if (scrollBtn) {
    toggleScroll(scrollBtn.dataset.kind ?? '');
    return;
  }

  const slotCell = target.closest<HTMLElement>('#forge-slots [data-slot]');
  if (slotCell && st.phase === 'materials') {
    const i = Number(slotCell.dataset.slot);
    if (Number.isInteger(i) && st.slots[i]) {
      st.slots[i] = null;
      st.tick = true;
      render();
    }
    return;
  }

  const pick = target.closest<HTMLElement>('[data-act="pick"]');
  if (pick) {
    const uid = pick.dataset.uid;
    if (uid) placeFirstEmpty(uid);
    return;
  }

  const act = target.closest<HTMLElement>('[data-act]');
  if (!act) return;

  switch (act.dataset.act) {
    case 'next':
      if (!hasBase()) return;
      st.phase = 'confirm';
      st.tick = true;
      render();
      break;
    case 'back':
      st.phase = 'materials';
      render();
      break;
    case 'forge':
      void doForge();
      break;
    case 'clear':
      st.slots = emptySlots();
      st.mutate = null;
      st.protect = false;
      st.tick = true;
      render();
      break;
    case 'unequip-base':
      unequipBaseAndPlace();
      break;
    case 'again':
      st.result = null;
      st.phase = 'materials';
      st.query = '';
      render();
      break;
    case 'close':
      closeForge();
      break;
    default:
      break;
  }
}

function onInput(ev: Event): void {
  const el = ev.target as HTMLInputElement | HTMLSelectElement | null;
  if (!el) return;

  if (el.id === 'forge-demo') {
    // 다시 그리지 않는다 — select 가 이미 고른 값을 보여주고 있다
    st.demo = el.value === 'server' ? null : (el.value as DemoOutcome);
    return;
  }
  if (el.id !== 'forge-search') return;
  st.query = el.value;
  // 검색창은 다시 그리지 않는다 — 포커스와 커서 위치가 날아간다
  const grid = root?.querySelector('#forge-picker');
  if (!grid) return;
  const inSlot = new Set(filledItems().map((v) => v.instance.uid));
  const q = st.query.trim();
  const list = q
    ? st.inv.filter((v) => v.archetype.name.includes(q) || kindKo(v.archetype).includes(q))
    : st.inv;
  grid.innerHTML = list.length
    ? itemGrid(
        list.map((v) =>
          itemCell(v, {
            dimmed: inSlot.has(v.instance.uid),
            viewerNick: st.nick,
            data: { act: 'pick' },
          }),
        ),
        { cols: 8 },
      )
    : emptyState('검색 결과가 없습니다', { hint: '이름 일부만 입력해도 됩니다' });

  const count = root?.querySelector('.field__count');
  if (count) count.textContent = `${list.length} / ${INVENTORY_SIZE}`;
  enableDragPick();
}

function onKey(ev: KeyboardEvent): void {
  if (ev.key === 'Escape' && st.phase !== 'forging') closeForge();
}

// ── 공개 API ──────────────────────────────────

export function isForgeOpen(): boolean {
  return root !== null && overlay.isOpen();
}

/**
 * 인벤토리 [대장간에 넣기] 연결용.
 * 대장간이 이미 열려 있으면 상태를 버리지 않고 빈 칸에 꽂는다.
 * 닫혀 있으면 false — 호출부가 openForge({ slots: [item] }) 로 새로 열면 된다.
 */
/**
 * 대장간이 소모·추가를 끝낸 뒤의 인벤토리.
 * 인게임(StageScene)은 닫힐 때 이걸로 런 인벤토리를 맞춘다 — 그러지 않으면
 * 방금 녹여 없앤 재료가 다음에 다시 목록에 나타난다.
 */
export function forgeInventory(): ItemView[] {
  return st.inv.slice();
}

export function pushToForge(item: ItemView): boolean {
  if (!isForgeOpen() || st.phase !== 'materials') return false;
  // 인벤에서 밀어 넣는 경로는 placeAt 을 타지 않는다. 같은 규칙을 여기서도 건다 —
  // 한쪽만 막아 두면 그 우회로가 결국 발견된다
  if (isGearEquipped(item.instance.uid)) {
    showToast(`${item.archetype.name} 은(는) 착용 중입니다 — 해제 후 넣으세요`);
    return false;
  }
  const i = st.slots.findIndex((s) => s === null);
  if (i < 0) {
    showToast(`대장간이 가득 찼습니다 (${FORGE_SLOTS}칸)`);
    return false;
  }
  if (!st.inv.some((v) => v.instance.uid === item.instance.uid)) st.inv = [item, ...st.inv];
  st.slots[i] = item;
  st.tick = true;
  render();
  return true;
}

export function openForge(opts: ForgeScreenOpts = {}): void {
  const demoParam =
    typeof location !== 'undefined' && new URLSearchParams(location.search).get('demo') === '1';

  st.nick = opts.nick ?? auth.getNick() ?? MOCK_NICK;
  st.inv = opts.inventory ?? MOCK_ITEMS.slice();
  st.slots = opts.slots ? opts.slots.slice(0, FORGE_SLOTS) : emptySlots();
  while (st.slots.length < FORGE_SLOTS) st.slots.push(null);
  st.mutate = null;
  st.protect = false;
  st.forgeCount = opts.forgeCount ?? ONBOARDING_FORGE_COUNT;
  st.phase = 'materials';
  st.query = '';
  st.result = null;
  st.demo = opts.demo ?? null;
  st.demoBar = opts.demoBar ?? (import.meta.env.DEV || demoParam);
  st.tick = false;
  st.lastProb = [discoveryRate(null), destroyRate(false)];
  st.seq += 1;
  st.onClose = opts.onClose;
  st.onForged = opts.onForged;

  const node = overlay.open('<div id="forge-root"></div>');
  root = node?.querySelector<HTMLElement>('#forge-root') ?? null;
  if (!root) return;

  if (!bound) {
    // 위임이라 root 를 갈아끼워도 살아남는다
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    document.addEventListener('keydown', onKey);
    bound = true;
  }
  render();
}

export function closeForge(): void {
  st.seq += 1;
  if (st.raf) cancelAnimationFrame(st.raf);
  st.raf = 0;
  if (root && bound) {
    root.removeEventListener('click', onClick);
    root.removeEventListener('input', onInput);
    document.removeEventListener('keydown', onKey);
    bound = false;
  }
  root = null;
  st.phase = 'materials';
  overlay.close();
  // ⚠ 콜백은 한 번 쓰고 버린다. 모듈 싱글턴이라 남겨두면 다음 closeForge() 가
  //   이미 사라진 화면(예: 종료된 씬)의 onClose 를 다시 부른다.
  const done = st.onClose;
  st.onClose = undefined;
  st.onForged = undefined;
  done?.();
}
