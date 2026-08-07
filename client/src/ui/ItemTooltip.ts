/**
 * 아이템 툴팁 / 상세. 소유: 인벤토리 트랙
 *
 * components.itemTooltip() 이 §7.4 목업의 "몸통"(이름·등급·스탯·옵션·각인·계보)을
 * 이미 그린다. 이 파일이 더하는 것은 두 가지뿐이다.
 *   ① 액션 — 결정 1개(착용/해제)만 버튼으로 두고 나머지는 접는다
 *   ② 떠 있는 툴팁 — 40칸 그리드를 훑을 때 클릭 없이 읽히게 한다
 *
 * ⚠ 여기서 나가는 문자열도 innerHTML 로 들어간다. 직접 만드는 문장은 전부 escapeHtml.
 */

import { escapeHtml } from './Overlay';
import { type ItemView, button, emptyState, itemTooltip } from './components';

// ============================================================================
// 1. 액션
//
// 하드룰: 한 화면 버튼 ≤3 · 결정 1개.
// 아이템을 골랐을 때 사람이 내리는 결정은 "입을까 말까" 하나다.
// [분해]는 그 결정을 흐리므로 접어 둔다.
// ⚠ [대장간에 넣기]는 260807 에 없앴다 — 대장간 UI 가 스스로 부위별로 골라 담게 됐고,
//   인벤에서 밀어 넣는 경로는 화면을 두 번 왕복시키기만 했다.
// ============================================================================

export type ItemAction = 'equip' | 'unequip' | 'forge' | 'dismantle';

const ACTION_LABEL: Record<ItemAction, string> = {
  equip: '착용',
  unequip: '해제',
  forge: '대장간에 넣기',
  dismantle: '분해',
};

function actionVariant(action: ItemAction): 'primary' | 'danger' | 'ghost' {
  if (action === 'equip') return 'primary';
  if (action === 'dismantle') return 'danger';
  return 'ghost';
}

/** 재료는 입을 수 없다 → 결정 없음 */
export function primaryAction(item: ItemView, equipped: boolean): ItemAction | null {
  if (item.archetype.kind === 'material') return null;
  return equipped ? 'unequip' : 'equip';
}

export function secondaryActions(): ItemAction[] {
  return ['dismantle'];
}

export function actionRow(item: ItemView, actions: ItemAction[]): string {
  return actions
    .map((a) =>
      button(ACTION_LABEL[a], {
        variant: actionVariant(a),
        small: true,
        data: { act: a, uid: item.instance.uid },
      }),
    )
    .join('');
}

/** 접힌 몸통은 **비워서** 내보낸다. 닫힌 채로도 DOM 에 남으면 화면 밀도가 그대로다 */
export function moreFold(item: ItemView, label = '그 밖에'): string {
  return `<details class="more" data-more="${escapeHtml(item.instance.uid)}">
    <summary class="fold__sum">${escapeHtml(label)}</summary>
    <div class="more__body"></div>
  </details>`;
}

// ============================================================================
// 2. 인벤 하단 상세 (§7.4 목업의 아래 절반)
// ============================================================================

export interface ItemDetailOpts {
  viewerNick?: string;
  /** 지금 착용 중인가 — [착용]/[해제] 를 가른다 */
  equipped?: boolean;
  /** 방금 발견한 순간. 각인 스윕 1회 */
  isNew?: boolean;
  /** 도감 항목처럼 "보고만 있는" 것 — 액션을 지운다 */
  readOnly?: boolean;
  /** readOnly 사유 한 줄 */
  note?: string;
  /** 지금 낀 것과의 차이. statDelta() 결과를 넣는다 */
  compareHtml?: string;
}

/**
 * item 이 null 이면 안내 문구. 빈 화면을 그냥 비워두면
 * 이 패널이 무엇을 하는 자리인지 아무도 모른다.
 */
export function renderItemDetail(item: ItemView | null, opts: ItemDetailOpts = {}): string {
  if (!item) {
    return emptyState('칸을 고르면 이름과 각인이 보입니다');
  }

  const primary = primaryAction(item, opts.equipped ?? false);
  const actionsHtml = opts.readOnly
    ? undefined
    : `${primary ? actionRow(item, [primary]) : ''}${moreFold(item)}`;

  const body = itemTooltip(item, {
    viewerNick: opts.viewerNick,
    inline: true,
    isNew: opts.isNew,
    actionsHtml,
  });

  const note = opts.note ? `<p class="u-fs-3 u-ink-3">${escapeHtml(opts.note)}</p>` : '';
  // 비교는 **액션 바로 위**에 둔다. 누를지 말지를 정하는 근거이므로
  // 스크롤해서 찾아야 하는 자리에 있으면 없는 것과 같다.
  const compare = opts.compareHtml ?? '';
  if (!note && !compare) return body;
  return `<div class="u-col">${body}${compare}${note}</div>`;
}

// ============================================================================
// 3. 떠 있는 툴팁
//
// 40칸을 클릭으로만 확인하게 하면 조합할 재료를 못 찾는다(§3.2 — 검색은 코어 기능).
// 마우스로 훑는 동안 이름·각인이 따라와야 한다.
// ============================================================================

export interface FloatingTooltipOpts {
  viewerNick?: string;
  /** data-uid → 뷰. 도감처럼 인벤에 없는 것도 여기서 만들어 준다 */
  resolve: (uid: string) => ItemView | undefined;
  /** 기본값: 아이템 칸만. 액션 버튼에도 data-uid 가 있으므로 .cell 로 좁힌다 */
  cellSelector?: string;
  delayMs?: number;
}

const EDGE_PAD = 8;
const CURSOR_GAP = 10;

/** 반환값은 해제 함수. overlay.close() 로도 사라지지만 화면 전환 시 명시적으로 부른다 */
export function mountFloatingTooltip(root: HTMLElement, opts: FloatingTooltipOpts): () => void {
  const selector = opts.cellSelector ?? '.cell[data-uid]';
  const delay = opts.delayMs ?? 110;

  const layer = document.createElement('div');
  layer.style.cssText =
    'position:fixed;left:0;top:0;display:none;pointer-events:none;z-index:var(--z-tooltip)';
  root.appendChild(layer);

  let timer = 0;

  const hide = (): void => {
    window.clearTimeout(timer);
    layer.style.display = 'none';
    layer.innerHTML = '';
  };

  const place = (cell: HTMLElement): void => {
    const uid = cell.dataset.uid;
    if (!uid) return;
    const view = opts.resolve(uid);
    if (!view) return;

    layer.innerHTML = itemTooltip(view, { viewerNick: opts.viewerNick });
    layer.style.display = 'block';

    const anchor = cell.getBoundingClientRect();
    const box = layer.getBoundingClientRect();

    let x = anchor.right + CURSOR_GAP;
    if (x + box.width > window.innerWidth - EDGE_PAD) x = anchor.left - box.width - CURSOR_GAP;
    if (x < EDGE_PAD) x = EDGE_PAD;

    let y = anchor.top - EDGE_PAD;
    if (y + box.height > window.innerHeight - EDGE_PAD) {
      y = window.innerHeight - box.height - EDGE_PAD;
    }
    if (y < EDGE_PAD) y = EDGE_PAD;

    layer.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };

  /** 마우스로 눌러서 생긴 포커스에는 뜨지 않는다 — 클릭하면 하단 상세가 이미 보인다 */
  function keyboardFocus(cell: HTMLElement): boolean {
    try {
      return cell.matches(':focus-visible');
    } catch {
      return true;
    }
  }

  const enter = (ev: Event): void => {
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const cell = target.closest<HTMLElement>(selector);
    if (!cell) return;
    if (ev.type === 'focusin' && !keyboardFocus(cell)) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => place(cell), delay);
  };

  /** 칸 안쪽(자식 요소)으로 옮겨간 것뿐이면 껐다 켜지 않는다 */
  const leave = (ev: Event): void => {
    const related = (ev as PointerEvent).relatedTarget;
    if (related instanceof Element && related.closest(selector)) return;
    hide();
  };

  root.addEventListener('pointerover', enter);
  root.addEventListener('focusin', enter);
  root.addEventListener('pointerout', leave);
  root.addEventListener('focusout', hide);
  // 선택하면 하단 상세가 같은 내용을 더 크게 보여준다. 둘이 겹칠 이유가 없다
  root.addEventListener('pointerdown', hide);
  root.addEventListener('scroll', hide, true);

  return (): void => {
    hide();
    root.removeEventListener('pointerover', enter);
    root.removeEventListener('focusin', enter);
    root.removeEventListener('pointerout', leave);
    root.removeEventListener('focusout', hide);
    root.removeEventListener('pointerdown', hide);
    root.removeEventListener('scroll', hide, true);
    layer.remove();
  };
}
