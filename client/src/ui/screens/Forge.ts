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
  FORGE_PER_ITEM_CAP,
  FORGE_SCROLL_SLOTS,
  FORGE_SLOTS,
  FORGE_SUCCESS,
  INVENTORY_SIZE,
  ONBOARDING_FORGE_COUNT,
  SCROLL_COST,
  SIM_BAND,
  SIM_RUNS,
  TIERS,
  TIER_COLOR,
  WEAPON_CLASS_KO,
} from '@shared/constants';
import type {
  Archetype,
  ForgeDiscoveryState,
  ForgeOutcome,
  ForgePreviewResponse,
  ForgeRequest,
  ForgeResponse,
  ItemInstance,
  ScrollId,
  Stats,
  Tier,
} from '@shared/types';
import { ZERO_STATS } from '@shared/types';
import { audio } from '../../audio/engine';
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
import {
  MOCK_ITEMS,
  MOCK_NICK,
  MOCK_SIM_CURVE,
  MOCK_STACK_COUNT,
  findArchetype,
} from '../mockData';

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

/** 심사 영상 촬영용 강제 결과 */
export type DemoOutcome = 'success' | 'discovery' | 'nonsense' | 'destroyed' | 'failed';

export interface ForgeScreenOpts {
  /** 각인 "내 것" 판정 기준. 없으면 storage → 목데이터 순으로 떨어진다 */
  nick?: string;
  inventory?: ItemView[];
  /**
   * uid 별 보유 개수 (260805 결정 6). 같은 재료 5개는 uid 하나에 개수 5 로 온다.
   * 없으면 전부 1개로 취급한다.
   */
  stackCount?: Record<string, number>;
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
  /** uid → 보유 개수. 없는 uid 는 1개 (결정 6) */
  counts: Record<string, number>;
  slots: (ItemView | null)[];
  mutate: ScrollId | null;
  protect: boolean;
  forgeCount: number;
  phase: Phase;
  query: string;
  /** 픽커 분류 탭 (260807) */
  pickTab: PickTab;
  result: ForgeResponse | null;
  /** 확인 단계의 결과 미리보기 (결정 8·9). null = 아직/실패 → 로컬 폴백 표시 */
  preview: ForgePreviewResponse | null;
  /** 미리보기 fetch 경합 방지 토큰 */
  previewSeq: number;
  /** 미리보기 요청이 실패했는가 — 로딩 문구 대신 폴백 안내를 띄운다 */
  previewFailed: boolean;
  /**
   * 이번 벼림에 실제로 쓴 주문서 — 결과 화면 손실표용.
   * consume() 이 토글을 리셋한 **뒤에** 결과가 렌더되므로, 리셋 전 값을 여기 붙잡아
   * 둬야 "주문서: 사용 안 함" 같은 거짓 표시가 안 나온다 (리뷰 적발).
   */
  lossScrolls: { mutate: ScrollId | null; protect: boolean };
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
  counts: {},
  slots: emptySlots(),
  mutate: null,
  protect: false,
  forgeCount: ONBOARDING_FORGE_COUNT,
  phase: 'materials',
  query: '',
  pickTab: 'all',
  result: null,
  preview: null,
  previewSeq: 0,
  previewFailed: false,
  lossScrolls: { mutate: null, protect: false },
  demo: null,
  demoBar: false,
  tick: false,
  lastProb: [0, 0],
  seq: 0,
  raf: 0,
};

let root: HTMLElement | null = null;
let bound = false;

function unbind(): void {
  if (root && bound) {
    root.removeEventListener('click', onClick);
    root.removeEventListener('input', onInput);
  }
  if (bound) document.removeEventListener('keydown', onKey);
  bound = false;
}

// ── 계산 ──────────────────────────────────────

function filledItems(): ItemView[] {
  return st.slots.filter((s): s is ItemView => s !== null);
}

/** 이 uid 를 몇 개 갖고 있나. 스택(재료 ×8)은 uid 하나에 개수만 다르다 */
function availableCount(uid: string): number {
  return Math.max(1, st.counts[uid] ?? 1);
}

/** 이 uid 가 슬롯에 몇 개 올라가 있나 */
function placedCount(uid: string): number {
  return st.slots.filter((s) => s !== null && s.instance.uid === uid).length;
}

/** 같은 원형이 슬롯에 몇 개 올라가 있나 — 결정 6의 5개 상한 판정용 */
function placedArchetypeCount(archetypeId: string): number {
  return st.slots.filter((s) => s !== null && s.instance.archetypeId === archetypeId).length;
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
  // 서버는 결과 원형의 등급으로 파괴를 굴린다 — 미리보기로 결과를 알면 같은 기준을 쓴다
  const known = st.preview?.result?.baseTier;
  const raw =
    DESTROY_BASE +
    Math.max(0, items.length - 2) * DESTROY_PER_EXTRA_ITEM +
    DESTROY_TIER_MOD[known ?? topTier(items)];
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
      ${
        filled
          ? `<span class="cell__tier" aria-hidden="true">✦</span>
             <span class="cell__name">${escapeHtml(name)}</span>`
          : // 빈 칸이 "깨진 칸"으로 보이면 안 된다 — 가운데 글리프 + 행동 유도
            `<span class="scroll-empty" aria-hidden="true">✦</span>
             <span class="cell__name" style="color:var(--ink-off)">누르면 장착</span>`
      }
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

// ── 결과 미리보기 (260805 결정 8·9) ─────────────
// 발견된 조합이면 "벼리면 이것이 나온다"를, 미발견이면 물음표를 보여준다.
// 물음표는 눈에 띄어야 한다 — 그 긴장이 최초 발견의 가치다.

/** 미리보기 카드가 요구하는 형태로만 감싼다. 소유물이 아니다 */
function previewItemView(a: Archetype): ItemView {
  return {
    instance: {
      uid: `preview:${a.id}`,
      archetypeId: a.id,
      tier: a.baseTier,
      stats: ZERO_STATS,
      rolledSeed: '',
    },
    archetype: a,
  };
}

/**
 * 표시용 성공 확률 — 서버 gateProbability 의 미러.
 * 주문서를 끼웠다 뺄 때마다 서버를 다시 부르지 않기 위해 로컬로 계산한다.
 * 상수(FORGE_SUCCESS)가 shared 라 서버와 어긋날 수 없다.
 */
function successRate(
  state: ForgeDiscoveryState,
  mutate: ScrollId | null,
  onboarding: boolean,
): number {
  if (state === 'rediscover' || state === 'nonsense_known') return 1;
  // 온보딩 여부는 서버가 계정 기준으로 판정한 플래그를 쓴다 —
  // 클라의 런 단위 카운터는 매 런 0 으로 리셋되어 믿을 수 없다
  if (onboarding) return 1;
  const table = state === 'discover' ? FORGE_SUCCESS.discover : FORGE_SUCCESS.first;
  if (mutate === 'mutate2') return table.mutate2;
  if (mutate === 'mutate1') return table.mutate1;
  return table.base;
}

function previewBodyHtml(): string {
  // 파괴 확률은 결과 등급 기준이다(서버 판정과 동일). 결과를 아는 상태면 그 등급으로 계산 —
  // 투입 등급으로 계산하면 결과가 상향됐을 때 화면이 약속한 위험보다 실제 위험이 커진다
  const destroyRow = probabilityRow('파괴 확률', destroyRate(false), destroyRate(st.protect), {
    betterWhen: 'lower',
    scrolled: st.protect,
    tick: st.tick,
    bar: true,
  });
  const onboardingNow = st.preview?.onboarding ?? st.forgeCount < ONBOARDING_FORGE_COUNT;
  const hint = onboardingNow
    ? // 성공 100% 옆에 파괴 6% 가 나란히 보인다 — 모순이 아니라 별개 판정임을 말해 준다
      hintLine(`첫 ${ONBOARDING_FORGE_COUNT}회 조합은 성공이 확정됩니다 · 파괴 판정은 별개`, 'ok')
    : hintLine('되돌릴 수 없습니다. 재료는 소모됩니다', 'plain');

  // 데모 모드는 서버를 타지 않으므로 종전 로컬 표시로 폴백
  if (st.demo !== null) {
    return section('확률', `${probabilityHtml()}<div style="margin-top:var(--s-2)">${hint}</div>`);
  }

  const p = st.preview;
  if (p === null) {
    const note = st.previewFailed
      ? `<p class="u-fs-3 u-ink-3">미리보기를 불러오지 못했습니다 — 벼려 보면 알게 됩니다</p>`
      : `<p class="u-fs-3 u-ink-3">화로가 조합을 살펴봅니다…</p>`;
    return `${section('결과 미리보기', note)}
      ${section('확률', `${destroyRow}<div style="margin-top:var(--s-2)">${hint}</div>`)}`;
  }

  const rate = successRate(p.state, st.mutate, p.onboarding);
  const successRow = probabilityRow(
    '벼리기 성공 확률',
    successRate(p.state, null, p.onboarding),
    rate,
    {
      betterWhen: 'higher',
      scrolled: st.mutate !== null,
      tick: st.tick,
    },
  );

  let card = '';
  if (p.state === 'first') {
    // ★ 물음표 — 캐시에 있어도 임자가 없으면 서버가 결과를 숨긴다 (결정 9)
    card = section(
      '결과 미리보기',
      `<div class="fpv fpv--unknown">
        <span class="fpv__q" aria-hidden="true">?</span>
        <div class="u-col" style="gap:2px;min-width:0">
          <b class="u-fs-5">아직 아무도 벼려낸 적 없는 조합</b>
          <span class="u-fs-3 u-ink-3">성공하면 당신의 이름이 최초 제작자로 각인됩니다</span>
        </div>
      </div>`,
    );
  } else if (p.state === 'nonsense_known') {
    card = section(
      '결과 미리보기',
      `<div class="fpv fpv--nonsense">
        <span class="fpv__q" aria-hidden="true">✕</span>
        <div class="u-col" style="gap:2px;min-width:0">
          <b class="u-fs-4">성립하지 않는 조합</b>
          <span class="u-fs-3 u-ink-3">${escapeHtml(p.reasonKo ?? '이 이름들은 서로 아무 말도 하지 않습니다.')}</span>
        </div>
      </div>`,
    );
  } else if (p.result) {
    // 발견된 조합 — 결과와 최초 제작자를 그대로 보여준다 (결정 8)
    const a = p.result;
    const mine = a.firstMaker !== null && a.firstMaker === st.nick;
    card = section(
      '결과 미리보기 — 벼리면 이것이 나옵니다',
      `<div class="fpv" style="${tierVars(a.baseTier)}">
        ${itemCell(previewItemView(a), { viewerNick: st.nick })}
        <div class="u-col" style="gap:var(--s-1);min-width:0">
          <b class="u-fs-5" style="color:var(--tier-ink)">${escapeHtml(a.name)}</b>
          <div class="u-row u-wrap">${tierBadge(a.baseTier)}${chip(kindKo(a))}</div>
          ${sigilLine(a.firstMaker, a.firstMadeAt, { mine, standalone: true })}
        </div>
      </div>
      ${p.state === 'rediscover' ? hintLine('이미 발견한 조합 — 성공이 확정됩니다', 'ok') : ''}`,
    );
  }

  if (p.state === 'nonsense_known') {
    // "성립하지 않는 조합" 카드 밑에 "성공 확률 100%" 를 붙이면 모순이다 —
    // 게이트 통과율이지 성공 확률이 아니다. 재료만 잃는다는 사실을 말한다
    return `${card}${section(
      '확률',
      `${hintLine('벼려도 성립하지 않습니다 — 재료만 잃습니다', 'warn')}`,
    )}`;
  }
  return `${card}${section('확률', `${successRow}${destroyRow}<div style="margin-top:var(--s-2)">${hint}</div>`)}`;
}

function renderPreview(): void {
  const el = root?.querySelector('#forge-preview');
  if (el) el.innerHTML = previewBodyHtml();
}

/** 확인 단계에 들어설 때 한 번 부른다. 주문서 토글은 로컬 미러로 계산하므로 재호출 불필요 */
function loadPreview(): void {
  st.preview = null;
  st.previewFailed = false;
  if (st.demo !== null) return; // 데모는 서버를 타지 않는다

  const seqAtStart = ++st.previewSeq;
  api
    .forgePreview(buildRequest())
    .then((res) => {
      if (seqAtStart !== st.previewSeq || st.phase !== 'confirm') return;
      st.preview = res;
      renderPreview();
    })
    .catch(() => {
      if (seqAtStart !== st.previewSeq || st.phase !== 'confirm') return;
      st.previewFailed = true;
      renderPreview();
    });
}

/**
 * 인벤 셀 하나 — pickerHtml 과 검색(onInput) 경로가 **반드시 같은 규칙**을 쓴다.
 * 전에는 검색 경로가 별도 로직이라 개수 배지가 사라지고 잔여가 있어도 흐려졌다 (리뷰 적발).
 */
function pickerCell(v: ItemView): string {
  const locked = isGearEquipped(v.instance.uid);
  // 남은 개수만큼 계속 넣을 수 있다 (결정 6). 다 넣었으면 흐려진다
  const remaining = availableCount(v.instance.uid) - placedCount(v.instance.uid);
  return itemCell(v, {
    // 착용 중이어도 누르면 해제되며 들어간다 — 흐리게 만들 이유가 없다
    dimmed: remaining <= 0,
    count: availableCount(v.instance.uid) > 1 ? Math.max(0, remaining) : undefined,
    viewerNick: st.nick,
    // 잠긴 칸도 누를 수는 있게 둔다 — 눌렀을 때 왜 안 되는지 말해 주는 편이
    // 아무 반응 없는 것보다 낫다
    data: locked ? { act: 'pick', locked: '1' } : { act: 'pick' },
  });
}

/** 대장간 픽커 분류 (260807) — 부위별로 골라 담는다. 인벤을 왕복할 이유가 없어졌다 */
type PickTab = 'all' | 'weapon' | 'helm' | 'chest' | 'legs' | 'material';

const PICK_TAB_KO: Record<PickTab, string> = {
  all: '전체',
  weapon: '무기',
  helm: '투구',
  chest: '상의',
  legs: '하의',
  material: '재료',
};

function matchesTab(v: ItemView, tab: PickTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'material') return v.archetype.kind === 'material';
  if (tab === 'weapon') return v.archetype.kind === 'weapon';
  return v.archetype.kind === 'armor' && v.archetype.armorSlot === tab;
}

function pickerHtml(): string {
  const q = st.query.trim();
  const searched = q
    ? st.inv.filter((v) => v.archetype.name.includes(q) || kindKo(v.archetype).includes(q))
    : st.inv;
  const list = searched.filter((v) => matchesTab(v, st.pickTab));

  // 탭 — 개수를 함께 적는다. 0개인 탭도 남긴다("여긴 아직 비었다"도 정보다)
  const tabs = (Object.keys(PICK_TAB_KO) as PickTab[])
    .map((t) => {
      const n = searched.filter((v) => matchesTab(v, t)).length;
      return `<div class="forge-tab${st.pickTab === t ? ' is-on' : ''}"
        data-act="pick-tab" data-key="${t}" role="tab"
        aria-selected="${st.pickTab === t}" tabindex="0">
        ${PICK_TAB_KO[t]}<span class="forge-tab__n">${n}</span>
      </div>`;
    })
    .join('');

  // 착용 중인 것은 눌러야 벗겨지므로 뒤로 보낸다 — 실수로 먼저 집히지 않게
  const rank = (v: ItemView): number => (isGearEquipped(v.instance.uid) ? 1 : 0);
  const sorted = [...list].sort((a, b) => rank(a) - rank(b));
  const cells = sorted.map(pickerCell);

  const body = cells.length
    ? itemGrid(cells, { cols: 8 })
    : emptyState(
        q ? '검색 결과가 없습니다' : `${PICK_TAB_KO[st.pickTab]}(으)로 넣을 것이 없습니다`,
        { hint: q ? '이름 일부만 입력해도 됩니다' : '다른 분류를 눌러 보세요' },
      );

  const lockedCount = list.filter((v) => isGearEquipped(v.instance.uid)).length;
  const lockedNote =
    lockedCount > 0
      ? `<p class="u-fs-3 u-ink-3" style="margin-top:var(--s-2)">
          착(着) ${lockedCount}개는 착용 중 — 누르면 해제되며 화로에 오릅니다
        </p>`
      : '';

  return section(
    '인벤토리 — 칸을 누르면 대장간에 들어갑니다',
    `<div class="forge-tabs" role="tablist">${tabs}</div>
    ${searchBar('forge-search', '이름으로 찾기', {
      value: st.query,
      countLabel: `${list.length} / ${INVENTORY_SIZE}`,
    })}
    <div id="forge-picker" class="forge-picker-scroll">${body}</div>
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
    { key: 'failed', label: '실패 (게이트)' },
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

  // 착용 중이어도 누르면 해제되며 들어간다 (260807) — 막다른 길은 사라졌다
  const anyBase = st.inv.some((v) => v.archetype.kind !== 'material');
  const hint = ok
    ? hintLine('베이스가 들어갔습니다 — [다음]으로', 'ok')
    : anyBase
      ? hintLine('무기 또는 방어구 1개 필수 — 착용 중인 것도 누르면 해제되며 들어갑니다', 'warn')
      : hintLine('넣을 무기·방어구가 없습니다 — 몹을 잡아 장비를 주우세요', 'warn');

  // 좌: 화로(3×3), 우: 인벤토리 — 넓은 화면에선 스크롤 없이 넣기가 한눈에 끝난다
  const body = `
    <div class="forge-duo">
      <div>
        <div id="forge-slots">${forgeGrid(st.slots, { viewerNick: st.nick })}</div>
        <div style="margin-top:var(--s-3)">${hint}</div>
      </div>
      <div>${pickerHtml()}</div>
    </div>
  `;

  // 넣을 수 있는 베이스가 하나도 없으면 [비우기] 는 아무 일도 하지 않는다(칸이 비었으니).
  // 그 자리를 유일한 출구로 바꾼다 — 버튼 예산(≤3)은 그대로 두고 막다른 길만 없앤다.
  // 해제는 여전히 **명시적 행동**이다. 착용품이 조용히 녹는 일은 일어나지 않는다.
  const mid = button('비우기', {
    small: true,
    disabled: items.length === 0,
    data: { act: 'clear' },
  });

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
    className: 'panel--duo',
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

  // 좌: 내가 거는 것(재료·주문서), 우: 돌아올 것(미리보기·확률) — 거래가 한 화면에 선다
  const body = `
    <div class="forge-duo">
      <div>
        ${section(`재료 ${items.length}개`, summary)}
        ${section(
          '주문서 — 종류별 1개. 실패해도 소모됩니다',
          `<div class="u-row" style="gap:var(--slot-gap);align-items:flex-start">
            ${SCROLL_KINDS.map(scrollSlotHtml).join('')}
          </div>`,
        )}
        ${demoBarHtml()}
      </div>
      <div id="forge-preview">${previewBodyHtml()}</div>
    </div>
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

  return panel('대장간', body, {
    subtitle: '2 / 4 · 확인',
    footerHtml: foot,
    className: 'panel--duo',
  });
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
  // 잃은 것이 표에서 가장 큰 소리를 내야 한다 — '소실'을 회색으로 그리면
  // "이 게임은 도박"이라는 사실이 숨는다. 보존은 조용해도 된다.
  const cls = tone === 'ok' ? 'u-ok' : 'u-danger';
  const weight = tone === 'ok' ? '' : 'font-weight:700';
  return `<div class="u-row-between">
    <span class="u-fs-3 u-ink-2">${escapeHtml(key)}</span>
    <span class="u-fs-3 ${cls}" style="${weight}">${escapeHtml(value)}</span>
  </div>`;
}

/** §8.3 손실 규칙표를 화면에 그대로 옮긴다. 뭘 잃었는지 안 보여주면 도박이 성립하지 않는다 */
function lossTableHtml(outcome: ForgeOutcome, transient = false): string {
  // 결과 화면 시점에는 토글이 이미 리셋됐다 — consume 이 캡처해 둔 값을 읽는다
  const usedScroll = st.lossScrolls.mutate !== null || st.lossScrolls.protect;

  if (transient) {
    // 판정이 없었다 — 전량 보존
    return section(
      '이번 벼림의 손실',
      `<div class="u-col" style="gap:2px">
        ${lossRow('베이스 장비', '보존', 'ok')}
        ${lossRow('재료', '보존 — 판정이 이뤄지지 않았습니다', 'ok')}
        ${lossRow('주문서', '보존', 'ok')}
      </div>`,
    );
  }

  // failed + 보호 주문서 = 아무것도 잃지 않는다. 주문서가 밥값을 하는 순간이다
  const protectedFail = outcome === 'failed' && st.lossScrolls.protect;

  const base =
    outcome === 'success'
      ? lossRow('베이스 장비', '새 장비로 대체', 'ok')
      : outcome === 'nonsense' || outcome === 'failed'
        ? lossRow('베이스 장비', '보존', 'ok')
        : lossRow('베이스 장비', '소실', 'danger');
  const materials = protectedFail
    ? lossRow('재료', '보존 — 보호 주문서', 'ok')
    : lossRow('재료', '소실', 'gone');
  const scrolls = !usedScroll
    ? lossRow('주문서', '사용 안 함', 'ok')
    : lossRow('주문서', '소실', 'gone');
  return section(
    '이번 벼림의 손실',
    `<div class="u-col" style="gap:2px">
      ${base}
      ${materials}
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

  // 좌: 벼려낸 물건(그림·이름·서사), 우: 숫자(능력치·각인·손실) — 감상과 정산의 분리
  const body = `
    <div class="forge-duo">
      <div class="u-col u-center" style="align-items:center;gap:var(--s-3)">
        ${banner}
        ${spriteHtml(a)}
        <div class="forge-result" style="${tierVars(inst.tier)}">${escapeHtml(a.name)}</div>
        <div class="u-row" style="justify-content:center">
          ${tierBadge(inst.tier)}
          ${chip(`${kindKo(a)}${a.weaponClass ? ` · ${WEAPON_CLASS_KO[a.weaponClass]}` : ''}`)}
          ${res.simReport ? chip(`검증 ${res.simReport.runs}판 통과`, { glyph: '✓' }) : ''}
        </div>
        ${a.flavorKo ? `<p class="tip__flavor u-center">${escapeHtml(a.flavorKo)}</p>` : ''}
      </div>
      <div>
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
      </div>
    </div>
  `;

  return panel('벼림 완료', body, {
    subtitle: `4 / 4 · ${res.isFirstDiscovery ? '최초 제작' : '성공'}`,
    footerHtml: resultFootHtml(),
    className: 'panel--duo',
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

/**
 * 확률 게이트 탈락 (260805 결정 7·9). nonsense 와 다르다 —
 * 조합이 성립하는지 아닌지를 **말해 주지 않는다.** 그게 물음표의 긴장을 지킨다.
 */
function failedHtml(res: ForgeResponse): string {
  // 장애(transient)는 실패가 아니다 — 붉은 인장을 찍으면 "잃었다"로 오독한다
  const stamp = res.transient === true ? 'forge-nonsense' : 'forge-stamp';
  const body = `
    <div class="u-col u-center" style="align-items:center;gap:var(--s-3)">
      <span class="${stamp}">벼림 실패</span>
      <p class="tip__flavor u-center" style="max-width:380px">
        ${escapeHtml(res.reasonKo ?? '불꽃이 사그라들었다 — 이번에는 벼려내지 못했다.')}
      </p>
      <p class="u-fs-3 u-ink-3">
        같은 조합을 다시 시도할 수 있습니다. 변이 주문서가 성공 확률을 올립니다.
      </p>
    </div>
    ${lossTableHtml('failed', res.transient === true)}
  `;
  return panel('벼림 실패', body, { subtitle: '4 / 4 · 실패', footerHtml: resultFootHtml() });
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
      <span class="u-fs-6 u-danger">✸ 화로가 이겨냈습니다</span>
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
  if (res.outcome === 'failed') return failedHtml(res);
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

  // ★ 같은 아이템도 보유 개수만큼 넣을 수 있다 (결정 6).
  //   전에는 uid 중복을 무조건 막아서, 재료 8개를 주워도 1개밖에 못 넣었다.
  if (placedCount(uid) >= availableCount(uid)) {
    showToast(`${item.archetype.name} 은(는) 더 없습니다`);
    return;
  }
  if (placedArchetypeCount(item.instance.archetypeId) >= FORGE_PER_ITEM_CAP) {
    showToast(`같은 아이템은 ${FORGE_PER_ITEM_CAP}개까지만 넣을 수 있습니다`);
    return;
  }

  // ★ 착용 중인 것도 넣을 수 있다 — 단 **자동으로 벗기고** 알린다 (260807).
  //   예전에는 여기서 막고 "인벤토리에서 해제하세요"라고 돌려보냈는데,
  //   자동 장착이 빈 칸만 채우도록 바뀐 뒤로는 첫 무기가 늘 착용 상태라
  //   대장간이 텅 빈 것처럼 보였다. 인벤을 왕복시키는 UX 는 그 자체가 벌이다.
  //   조용히 녹이지 않는다는 원칙은 "해제됨" 통지로 지킨다.
  const wornSlot = gearSlotOfUid(uid);
  if (wornSlot !== null) {
    unequipGear(wornSlot);
    showToast(`${item.archetype.name} 을(를) 해제하고 화로에 올렸습니다`);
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

  if (kind === 'failed') {
    return {
      outcome: 'failed',
      isFirstDiscovery: false,
      isNewArchetype: false,
      cacheHit: false,
      reasonKo: '불꽃이 사그라들었다 — 이번에는 벼려내지 못했다.',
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

/**
 * §8.3 손실 규칙을 로컬 인벤에 실제로 적용한다. 화면만 바뀌면 데모에서 티가 난다.
 *
 * 개수(counts)를 실제로 차감한다 (결정 6) — 같은 재료 5개를 넣었으면 5개가 빠진다.
 * - success/destroyed  넣은 것 전부 소모
 * - nonsense/failed    베이스는 보존, 재료만 소모
 * - failed + 보호 주문서  아무것도 잃지 않는다 (주문서가 그 값을 한다)
 */
function consume(res: ForgeResponse): void {
  // 손실표가 읽을 "이번에 쓴 주문서" 를 리셋 전에 붙잡는다
  st.lossScrolls = { mutate: st.mutate, protect: st.protect };

  // ★ 서버/LLM 장애 — 판정 자체가 없었다. 아무것도 소모하지 않는다.
  //   인프라 장애로 재료가 증발하면 안 된다 (리뷰 적발).
  if (res.transient) {
    st.mutate = null;
    st.protect = false;
    return;
  }

  const used = filledItems();
  const protectAll = res.outcome === 'failed' && st.protect;

  if (!protectAll) {
    const consumeBase = res.outcome === 'success' || res.outcome === 'destroyed';
    const spent = new Map<string, number>();
    for (const v of used) {
      if (!consumeBase && v.archetype.kind !== 'material') continue;
      spent.set(v.instance.uid, (spent.get(v.instance.uid) ?? 0) + 1);
    }
    for (const [uid, n] of spent) {
      const left = availableCount(uid) - n;
      if (left > 0) {
        st.counts[uid] = left;
      } else {
        delete st.counts[uid];
        st.inv = st.inv.filter((v) => v.instance.uid !== uid);
      }
    }
  }

  if (res.outcome === 'success' && res.archetype && res.instance) {
    st.inv = [{ instance: res.instance, archetype: res.archetype }, ...st.inv];
    st.counts[res.instance.uid] = 1;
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
  audio.sfx('forge');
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
  audio.sfx(res.outcome === 'success' ? 'success' : 'fail');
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
      // 확인 단계에 들어서는 순간 결과 미리보기를 묻는다 (결정 8·9)
      loadPreview();
      break;
    case 'back':
      st.phase = 'materials';
      render();
      break;
    case 'forge':
      void doForge();
      break;
    case 'pick-tab': {
      const t = act.dataset.key as PickTab | undefined;
      if (!t) return;
      st.pickTab = t;
      render();
      return;
    }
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
      st.pickTab = 'all';
      // ★ 슬롯을 반드시 비운다. 소모된 아이템이 슬롯에 남은 채 재벼리기가 가능하면
      //   보유 0개인 재료로 무한 생산이 된다 (리뷰 적발 — critical).
      st.slots = emptySlots();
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
    st.demo = el.value === 'server' ? null : (el.value as DemoOutcome);
    // 확인 단계라면 미리보기 영역을 갈아끼운다 — 안 하면 demo→서버 전환 시
    // 진행 중인 요청이 없는 채로 "살펴봅니다…" 에 영원히 갇힌다 (리뷰 적발)
    if (st.phase === 'confirm') {
      if (st.demo === null) loadPreview();
      renderPreview();
    }
    return;
  }
  if (el.id !== 'forge-search') return;
  st.query = el.value;
  // 검색창은 다시 그리지 않는다 — 포커스와 커서 위치가 날아간다
  const grid = root?.querySelector('#forge-picker');
  if (!grid) return;
  const q = st.query.trim();
  const list = q
    ? st.inv.filter((v) => v.archetype.name.includes(q) || kindKo(v.archetype).includes(q))
    : st.inv;
  grid.innerHTML = list.length
    ? itemGrid(list.map(pickerCell), { cols: 8 })
    : emptyState('검색 결과가 없습니다', { hint: '이름 일부만 입력해도 됩니다' });

  const count = root?.querySelector('.field__count');
  if (count) count.textContent = `${list.length} / ${INVENTORY_SIZE}`;
  enableDragPick();
}

function onKey(ev: KeyboardEvent): void {
  // 인게임 도크에서는 ESC 가 일시정지 메뉴의 것이다 — 대장간은 I/F 로만 전환한다
  if (
    ev.key === 'Escape' &&
    st.phase !== 'forging' &&
    !document.body.classList.contains('stage-dock')
  )
    closeForge();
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
  // 개수를 펼쳐서 돌려준다 — StageScene 의 collected 는 중복 uid 로 개수를 표현한다.
  // 접힌 채로 돌려주면 재료 8개를 주웠는데 대장간을 열었다 닫기만 해도 7개가 증발한다
  // (실제로 그 버그가 있었다).
  const out: ItemView[] = [];
  for (const v of st.inv) {
    const n = availableCount(v.instance.uid);
    for (let i = 0; i < n; i++) out.push(v);
  }
  return out;
}

/**
 * 협동 — 용사의 드랍을 대장장이의 **픽커 인벤토리**에 합류시킨다.
 * pushToForge 와 다르다: 화로 슬롯에 꽂지 않고, 어느 단계에서든 조용히 쌓인다.
 * 재료 단계면 그 자리에서 다시 그려 "방금 주운 게 보이는" 실시간감을 만든다.
 */
export function addToForgeInventory(item: ItemView): void {
  if (!isForgeOpen()) return;
  if (!st.inv.some((v) => v.instance.uid === item.instance.uid)) {
    st.inv = [item, ...st.inv];
    if (st.phase === 'materials') render();
  }
}

/** 협동 미러용 스냅샷 — 대장장이가 지금 뭘 하는지 용사에게 흘려보낼 최소 데이터 */
export interface ForgeSnapshot {
  screen: 'forge';
  phase: string;
  slots: string[];
  invCount: number;
  resultName: string | null;
  outcome: string | null;
}

export function forgeSnapshot(): ForgeSnapshot | null {
  if (!isForgeOpen()) return null;
  return {
    screen: 'forge',
    phase: st.phase,
    slots: st.slots.filter((s): s is ItemView => s !== null).map((s) => s.archetype.name),
    invCount: st.inv.length,
    resultName: st.result?.archetype?.name ?? null,
    outcome: st.result?.outcome ?? null,
  };
}

export function pushToForge(item: ItemView): boolean {
  if (!isForgeOpen() || st.phase !== 'materials') return false;
  const i = st.slots.findIndex((s) => s === null);
  if (i < 0) {
    showToast(`대장간이 가득 찼습니다 (${FORGE_SLOTS}칸)`);
    return false;
  }
  if (!st.inv.some((v) => v.instance.uid === item.instance.uid)) st.inv = [item, ...st.inv];
  // placeAt 을 타게 한다 — 착용·개수·5개 상한 검사가 전부 그 길목에 있다.
  // 전에는 여기서 직접 슬롯을 채워서 uid 중복 검사가 통째로 우회됐다.
  const before = placedCount(item.instance.uid);
  placeAt(item.instance.uid, i);
  return placedCount(item.instance.uid) > before;
}

export function openForge(opts: ForgeScreenOpts = {}): void {
  // F 토글이나 다른 화면 전환이 overlay.innerHTML만 비운 경우에도 이전 root와
  // bound 상태가 남을 수 있다. 새 DOM을 만들기 전에 반드시 리스너 상태를 초기화한다.
  unbind();
  const demoParam =
    typeof location !== 'undefined' && new URLSearchParams(location.search).get('demo') === '1';

  st.nick = opts.nick ?? auth.getNick() ?? MOCK_NICK;
  st.inv = opts.inventory ?? MOCK_ITEMS.slice();
  // 개수 (결정 6). 인벤이 안 넘어온 목데이터 폴백에서는 스택 표를 그대로 쓴다
  st.counts = { ...(opts.stackCount ?? (opts.inventory ? {} : MOCK_STACK_COUNT)) };
  st.preview = null;
  st.previewFailed = false;
  st.previewSeq += 1;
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

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  document.addEventListener('keydown', onKey);
  bound = true;
  render();
}

export function closeForge(): void {
  st.seq += 1;
  if (st.raf) cancelAnimationFrame(st.raf);
  st.raf = 0;
  unbind();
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
