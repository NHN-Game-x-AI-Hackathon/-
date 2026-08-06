/**
 * UI 컴포넌트 — HTML 문자열을 반환하는 순수 함수 모음. 소유: P3
 *
 * 프레임워크 없음. 템플릿 리터럴만 쓴다 (개발문서/01 §2.2).
 * 스타일은 전부 client/src/ui/tokens.css 의 클래스에 있다. 인라인 스타일은
 * "인스턴스마다 달라지는 값"(등급색·기울기·막대 높이)에만 CSS 변수로 넣는다.
 *
 * ⚠ 여기서 나가는 문자열은 innerHTML 로 들어간다.
 *   사람이 입력한 값(닉네임)과 AI가 만든 값(아이템 이름·플레이버)은
 *   전부 escapeHtml() 을 통과해야 한다. 이 게임에서 XSS가 가장 먼저 터질 곳은
 *   각인 줄이다 — 남의 닉네임이 내 화면에 그려지는 유일한 지점이기 때문이다.
 */

import { TIER_COLOR, TIER_LABEL_KO, WEAPON_CLASS_KO } from '@shared/constants';
import {
  type Archetype,
  type Condition,
  type Effect,
  type ItemInstance,
  type Option,
  STAT_KEYS,
  type Stats,
  type Tier,
  type Trigger,
} from '@shared/types';
import { escapeHtml } from './Overlay';

// ── 뷰 모델 ────────────────────────────────────
// ItemInstance 에는 이름이 없다(archetypeId 만 있다). 화면은 항상 둘을 함께 본다.

export interface ItemView {
  instance: ItemInstance;
  archetype: Archetype;
}

// ── 내부 헬퍼 ──────────────────────────────────

function attr(name: string, value: string | undefined): string {
  return value === undefined || value === '' ? '' : ` ${name}="${escapeHtml(value)}"`;
}

function cls(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

function dataAttrs(data: Record<string, string> | undefined): string {
  if (!data) return '';
  return Object.entries(data)
    .map(([k, v]) => ` data-${k}="${escapeHtml(v)}"`)
    .join('');
}

/** 등급색은 shared/constants 가 유일한 출처다. 인스턴스 스코프로 꽂는다 */
function tierStyle(tier: Tier): string {
  return `--tier:${TIER_COLOR[tier]};--tier-ink:var(--tier-${tier}-ink)`;
}

/** 색 없이도 등급을 읽게 하는 1글자 라벨 — 색각 이상 + 흑백 캡처 대응 */
function tierInitial(tier: Tier): string {
  return TIER_LABEL_KO[tier].charAt(0);
}

function pct(ratio: number): string {
  return `${Math.round(ratio * 1000) / 10}%`;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 닉네임 → 안정적인 32bit 해시. 같은 사람의 낙관은 어디서 보든 같아야 한다 */
function hashNick(nick: string): number {
  let h = 2166136261;
  for (let i = 0; i < nick.length; i += 1) {
    h ^= nick.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ============================================================================
// 1. 패널
// ============================================================================

export interface PanelOpts {
  id?: string;
  subtitle?: string;
  /** 제목 줄 오른쪽에 붙는 임의 HTML (탭 카운트, 닫기 버튼 등) */
  headExtraHtml?: string;
  footerHtml?: string;
  /** 인벤토리처럼 8열 그리드가 들어가는 넓은 패널 */
  wide?: boolean;
  full?: boolean;
  className?: string;
}

export function panel(title: string, bodyHtml: string, opts: PanelOpts = {}): string {
  const head = title
    ? `<div class="panel__head">
         <h2 class="panel__title">${escapeHtml(title)}</h2>
         ${opts.subtitle ? `<span class="panel__sub">${escapeHtml(opts.subtitle)}</span>` : ''}
         ${opts.headExtraHtml ? `<div class="u-right">${opts.headExtraHtml}</div>` : ''}
       </div>`
    : '';
  const foot = opts.footerHtml ? `<div class="panel__foot">${opts.footerHtml}</div>` : '';
  return `<section class="${cls('panel', opts.wide && 'panel--wide', opts.full && 'panel--full', opts.className)}"${attr('id', opts.id)}>
    ${head}
    <div class="panel__body">${bodyHtml}</div>
    ${foot}
  </section>`;
}

/** 패널 안에 패널을 넣지 않는다 — 표면 명도차가 1.06뿐이라 중첩이 안 보인다 */
export function section(label: string, bodyHtml: string): string {
  return `<div class="section">
    ${label ? `<div class="section__label">${escapeHtml(label)}</div>` : ''}
    ${bodyHtml}
  </div>`;
}

// ============================================================================
// 2. 버튼
// ============================================================================

export type ButtonVariant = 'primary' | 'ghost' | 'danger';

export interface ButtonOpts {
  variant?: ButtonVariant;
  disabled?: boolean;
  id?: string;
  small?: boolean;
  full?: boolean;
  /** [벼리기] → [벼리는 중] 처럼 라벨이 바뀌어도 레이아웃이 흔들리지 않게 */
  wide?: boolean;
  data?: Record<string, string>;
  ariaLabel?: string;
  title?: string;
}

export function button(label: string, opts: ButtonOpts = {}): string {
  const variant = opts.variant ?? 'ghost';
  return `<button type="button" class="${cls(
    'btn',
    `btn--${variant}`,
    opts.small && 'btn--sm',
    opts.full && 'btn--full',
    opts.wide && 'btn--wide',
  )}"${attr('id', opts.id)}${attr('aria-label', opts.ariaLabel)}${attr('title', opts.title)}${dataAttrs(
    opts.data,
  )}${opts.disabled ? ' disabled' : ''}>${escapeHtml(label)}</button>`;
}

export type HintTone = 'warn' | 'ok' | 'plain';

/**
 * 비활성 사유 한 줄. 색만으로 상태를 전달하지 않으므로 글리프를 항상 동반한다.
 * GDD §8.1 의 `⚠ 무기 또는 방어구 1개 필수` 가 정확히 이 자리다.
 */
export function hintLine(text: string, tone: HintTone = 'warn'): string {
  const glyph = tone === 'ok' ? '✓' : tone === 'warn' ? '⚠' : '·';
  return `<p class="${cls('hint', tone !== 'plain' && `hint--${tone}`)}">
    <span class="hint__glyph" aria-hidden="true">${glyph}</span>
    <span>${escapeHtml(text)}</span>
  </p>`;
}

// ============================================================================
// 3. 등급 배지 / 칩
// ============================================================================

export function tierBadge(tier: Tier): string {
  return `<span class="tier-chip" style="${tierStyle(tier)}">${escapeHtml(TIER_LABEL_KO[tier])}</span>`;
}

export function chip(label: string, opts: { scroll?: boolean; glyph?: string } = {}): string {
  return `<span class="${cls('chip', opts.scroll && 'chip--scroll')}">${
    opts.glyph ? `<span aria-hidden="true">${opts.glyph}</span>` : ''
  }${escapeHtml(label)}</span>`;
}

// ============================================================================
// 4. 아이템 칸 (인벤 40칸 / 대장간 9칸 공용)
//
// 등급 식별을 3단으로 이중화한다: 좌측 레일(일반은 없음) · 외곽 테두리 · 1글자 라벨.
// 각인 노치는 색이 아니라 "채움 여부"로 내 것/남의 것을 가른다.
// ============================================================================

export interface ItemCellOpts {
  selected?: boolean;
  dimmed?: boolean;
  /** 재료 스택 수 */
  count?: number;
  /** 대장간 슬롯이면 큰 칸 + 이름 3줄 */
  forge?: boolean;
  /** 빈 칸에 표시할 슬롯 번호 (대장간 1~9) */
  slotNo?: number;
  /** 무기/방어구가 반드시 하나 필요한 빈 칸 */
  required?: boolean;
  /** 각인 노치를 "내 것"으로 채울지 판단할 기준 닉 */
  viewerNick?: string;
  id?: string;
  data?: Record<string, string>;
}

export function itemCell(item: ItemView | null, opts: ItemCellOpts = {}): string {
  const base = cls(
    'cell',
    opts.forge && 'cell--forge',
    opts.selected && 'cell--selected',
    opts.dimmed && 'cell--dim',
  );

  if (!item) {
    return `<div class="${cls(base, 'cell--empty', opts.required && 'cell--required')}" role="gridcell"${attr(
      'id',
      opts.id,
    )}${dataAttrs(opts.data)} aria-label="${opts.required ? '비어 있음 · 베이스 필요' : '비어 있음'}">
      ${opts.slotNo ? `<span class="cell__slotno" aria-hidden="true">${opts.slotNo}</span>` : ''}
    </div>`;
  }

  const { instance, archetype } = item;
  const maker = archetype.firstMaker;
  const mine = maker !== null && opts.viewerNick !== undefined && maker === opts.viewerNick;

  return `<div class="${cls(base, maker !== null && 'cell--sigil', mine && 'cell--sigil-mine')}"
    role="gridcell" tabindex="0"
    style="${tierStyle(instance.tier)}"
    data-tier="${instance.tier}" data-uid="${escapeHtml(instance.uid)}"${dataAttrs(opts.data)}${attr('id', opts.id)}
    aria-label="${escapeHtml(`${archetype.name} · ${TIER_LABEL_KO[instance.tier]}`)}">
    <span class="cell__tier" aria-hidden="true">${tierInitial(instance.tier)}</span>
    <span class="cell__name">${escapeHtml(archetype.name)}</span>
    ${opts.count && opts.count > 1 ? `<span class="cell__count">${opts.count}</span>` : ''}
  </div>`;
}

export function itemGrid(
  cellsHtml: string[],
  opts: { cols?: number; forge?: boolean } = {},
): string {
  const style = opts.forge ? '' : ` style="--cols:${opts.cols ?? 8}"`;
  return `<div class="${cls('grid', opts.forge && 'grid--forge')}" role="grid"${style}>${cellsHtml.join('')}</div>`;
}

/** 3×3 대장간 그리드. FORGE_SLOTS(9) 만큼 받는다 */
export function forgeGrid(slots: (ItemView | null)[], opts: { viewerNick?: string } = {}): string {
  const cells = slots.map((s, i) =>
    itemCell(s, {
      forge: true,
      slotNo: i + 1,
      viewerNick: opts.viewerNick,
      data: { slot: String(i) },
    }),
  );
  return itemGrid(cells, { forge: true });
}

// ============================================================================
// 5. ★ 각인 (銘) — 이 게임의 감정적 핵심
//
// 텍스트 한 줄이 아니라 물리적인 것으로 만든다.
//   ① 슴베(tang) : 툴팁 하단을 --sh-pit 로 파낸 홈. 본문과 재질이 다르다
//   ② 낙관(seal) : 제작자 도장. 기울기와 인주 결손 무늬를 닉네임 해시로 뽑기 때문에
//                  같은 사람의 도장은 어디서 보든 같은 모양이다. 도장이 유니크해야
//                  소유가 성립한다. 에셋 0바이트, 순수 CSS.
//
// 절대 규칙: 제작자 이름에 등급색을 쓰지 않는다.
//   레전드리를 만든 사람이라고 이름이 붉어지지 않는다. brass는 사람, tier는 물건이다.
// ============================================================================

/** 낙관 하나. sigilLine 안에서 쓰이지만 결과 화면에서 단독으로도 쓴다 */
export function seal(makerNick: string, opts: { mine?: boolean; small?: boolean } = {}): string {
  const h = hashNick(makerNick);
  const tilt = (h % 11) - 5;
  const sx = [20 + ((h >>> 3) % 55), 25 + ((h >>> 9) % 50), 18 + ((h >>> 15) % 60)];
  const sy = [18 + ((h >>> 6) % 50), 30 + ((h >>> 12) % 50), 40 + ((h >>> 18) % 45)];
  const glyph = [...makerNick.split('#')[0]].slice(0, 2).join('') || '銘';
  const style =
    `--tilt:${tilt}deg;` +
    `--sx1:${sx[0]}%;--sy1:${sy[0]}%;` +
    `--sx2:${sx[1]}%;--sy2:${sy[1]}%;` +
    `--sx3:${sx[2]}%;--sy3:${sy[2]}%`;
  return `<span class="${cls('seal', opts.mine && 'seal--mine', opts.small && 'seal--sm')}" style="${style}" aria-hidden="true">${escapeHtml(glyph)}</span>`;
}

export interface SigilOpts {
  /** 내가 최초 제작자인가 */
  mine?: boolean;
  /** 방금 발견한 순간 — 스윕 1회. 끝나면 클래스를 제거한다(무한 반짝임 금지) */
  isNew?: boolean;
  /** 이 장비를 재료로 만들어진 장비 수 (§7.4 🧬). 0이면 줄을 렌더하지 않는다 */
  lineageCount?: number;
  /** 툴팁 밖에서 단독으로 쓸 때 (결과 화면 등) */
  standalone?: boolean;
  /** "유래: 무성#0412의 〈서리 물린 강철검〉" — 각인은 지워지지 않는다 */
  originKo?: string;
}

/**
 * 각인 표시. makerNick 이 null 이면 "아직 아무도 새기지 않았다".
 * 회색 빈칸이 곧 초대장이다 — 조합 직전 프리뷰에서 이 상태를 보여준다.
 */
export function sigilLine(
  makerNick: string | null,
  madeAt: string | null,
  opts: SigilOpts = {},
): string {
  const wrap = (inner: string, extra: string): string =>
    `<div class="${cls('sigil', extra, opts.standalone && 'sigil--standalone')}">${inner}${
      opts.lineageCount ? lineageLine(opts.lineageCount) : ''
    }</div>`;

  if (makerNick === null) {
    return wrap(
      `<div class="sigil__label">⚒ 최초 제작</div>
       <div class="sigil__name">아직 아무도 새기지 않았습니다</div>`,
      'sigil--none',
    );
  }

  const date = madeAt ? `<span class="sigil__date">${escapeHtml(madeAt.slice(0, 10))}</span>` : '';
  const label = opts.mine
    ? '<span class="sigil__badge">나</span>'
    : '<span class="sigil__label">⚒ 최초 제작</span>';

  return wrap(
    `<div class="u-row u-wrap" style="gap:var(--s-2)">${label}${date}</div>
     <div class="sigil__name">${escapeHtml(makerNick)}</div>
     ${opts.originKo ? `<div class="u-fs-2 u-ink-3">${escapeHtml(opts.originKo)}</div>` : ''}
     ${seal(makerNick, { mine: opts.mine })}`,
    cls(opts.mine && 'sigil--mine', opts.isNew && 'sigil--new'),
  );
}

/**
 * 계보. 내 창작물이 남의 입력값이 됐다는 증거이자 명장 랭킹의 실체(§7.4 · §10).
 * 0종은 자랑이 아니라 침묵이므로 호출부에서 걸러도 되고, 여기서도 빈 문자열을 낸다.
 */
export function lineageLine(count: number): string {
  if (count <= 0) return '';
  const dots = Array.from(
    { length: Math.min(count, 12) },
    () => '<i class="lineage__dot"></i>',
  ).join('');
  return `<div class="lineage">
    <span aria-hidden="true">🧬</span>
    <span class="lineage__dots" aria-hidden="true">${dots}</span>
    <span class="lineage__n">${count}</span>
    <span>종이 이 장비를 재료로 만들어졌습니다</span>
  </div>`;
}

// ============================================================================
// 6. 스탯 · 옵션
// ============================================================================

interface StatMeta {
  label: string;
  suffix: string;
  signed: boolean;
}

const STAT_META: Record<keyof Stats, StatMeta> = {
  atk: { label: 'ATK', suffix: '', signed: false },
  hp: { label: 'HP', suffix: '', signed: false },
  def: { label: 'DEF', suffix: '', signed: false },
  crit: { label: 'CRIT', suffix: '%', signed: false },
  critDmg: { label: 'CRIT DMG', suffix: '%', signed: false },
  atkSpd: { label: 'ATK SPD', suffix: '%', signed: true },
  move: { label: 'MOVE', suffix: '%', signed: true },
};

/** 0인 스탯은 숨긴다 — 아이템 비교에서 0은 정보가 아니라 잡음이다 */
export function statList(stats: Stats): string {
  const rows = STAT_KEYS.filter((k) => stats[k] !== 0).map((k) => {
    const meta = STAT_META[k];
    const v = Math.round(stats[k] * 10) / 10;
    const sign = meta.signed && v > 0 ? '+' : '';
    return `<div class="stats__row">
      <span class="stats__key">${meta.label}</span>
      <span class="stats__val">${sign}${v}${meta.suffix}</span>
    </div>`;
  });
  if (rows.length === 0) return '';
  return `<div class="stats">${rows.join('')}</div>`;
}

/**
 * ★ 지금 낀 것 대비 얼마나 좋아지는가.
 *
 * 이게 없으면 플레이어는 두 아이템을 번갈아 눌러 가며 암산해야 한다.
 * 40칸을 그렇게 훑을 사람은 없고, 결국 아무거나 입거나 아무것도 안 입는다.
 * "입을까 말까"가 이 화면의 유일한 결정이므로, 그 결정에 필요한 숫자를 여기서 준다.
 *
 * 변화가 없는 스탯은 지운다 — 0은 정보가 아니라 잡음이다.
 */
export function statDelta(next: Stats, current: Stats | null): string {
  const rows = STAT_KEYS.map((k) => {
    const d = Math.round((next[k] - (current?.[k] ?? 0)) * 10) / 10;
    if (d === 0) return '';
    const meta = STAT_META[k];
    const tone = d > 0 ? 'is-up' : 'is-down';
    return `<div class="stats__row">
      <span class="stats__key">${meta.label}</span>
      <span class="stats__val ${tone}">${d > 0 ? '+' : ''}${d}${meta.suffix}</span>
    </div>`;
  }).filter(Boolean);

  const head = current === null ? '빈 칸에 낍니다' : '지금 낀 것 대비';
  if (rows.length === 0) {
    return `<div class="delta"><span class="delta__head">${head}</span>
      <span class="u-fs-3 u-ink-3">성능 차이 없음</span></div>`;
  }
  return `<div class="delta"><span class="delta__head">${escapeHtml(head)}</span>
    <div class="stats">${rows.join('')}</div></div>`;
}

const TRIGGER_KO: Record<Trigger, string> = {
  on_hit: '적중 시',
  on_crit: '치명타 시',
  on_kill: '처치 시',
  on_dodge: '회피 시',
  on_damaged: '피격 시',
  on_hp_below: '체력 저하 시',
};

const EFFECT_KO: Record<Effect, string> = {
  damage: '추가 피해',
  aoe_burst: '광역 폭발',
  heal: '회복',
  shield: '보호막',
  buff_atk: '공격력 증가',
  buff_speed: '이동속도 증가',
  slow: '둔화',
  dot: '지속 피해',
  chain: '연쇄',
  lifesteal: '흡혈',
  knockback: '밀쳐내기',
};

const CONDITION_KO: Record<Condition['type'], string> = {
  hp_ratio: '체력',
  enemy_count: '적 수',
  combo_count: '연타',
};

function conditionKo(c: Condition): string {
  const unit = c.type === 'hp_ratio' ? '%' : '';
  return `${CONDITION_KO[c.type]} ${c.value}${unit} ${c.op === 'lt' ? '미만' : '초과'}일 때`;
}

/**
 * 옵션 1줄. §7.4 목업의 `◈ 베어낸 자리가 3초간 굳는다 (치명 시 둔화 40%)` 형식.
 * 사람이 읽는 문장(flavorKo)이 앞, 기계적 사실이 괄호 안.
 */
export function optionLine(option: Option): string {
  const mech: string[] = [];
  if (option.condition) mech.push(conditionKo(option.condition));
  mech.push(`${TRIGGER_KO[option.trigger]} ${EFFECT_KO[option.effect]} ${option.magnitude}`);
  if (option.durationMs > 0) mech.push(`${Math.round(option.durationMs / 100) / 10}초`);
  if (option.cooldownMs > 0) mech.push(`재사용 ${Math.round(option.cooldownMs / 100) / 10}초`);

  return `<p class="opt">
    <span class="opt__glyph" aria-hidden="true">◈</span>
    <span>${escapeHtml(option.flavorKo)}
      <span class="opt__cond">(${escapeHtml(mech.join(' · '))})</span>
    </span>
  </p>`;
}

// ============================================================================
// 7. 툴팁 / 아이템 상세 (§7.4 목업 구조 그대로)
//
// 위계를 일부러 뒤집는다: 툴팁에서 가장 밝은 글자는 아이템 이름이 아니라
// 제작자 이름이다. 이 게임에서 아이템보다 중요한 건 그걸 처음 만든 사람이다.
// ============================================================================

export interface TooltipOpts {
  viewerNick?: string;
  /** 툴팁을 패널 안에 붙박이로 넣을 때 (인벤 하단 상세) */
  inline?: boolean;
  /** [대장간에 넣기] [착용] [분해] 같은 버튼 행 */
  actionsHtml?: string;
  isNew?: boolean;
}

export function itemTooltip(item: ItemView, opts: TooltipOpts = {}): string {
  const { instance, archetype } = item;
  const kindKo =
    archetype.kind === 'weapon' ? '무기' : archetype.kind === 'armor' ? '방어구' : '재료';
  const mine =
    archetype.firstMaker !== null &&
    opts.viewerNick !== undefined &&
    archetype.firstMaker === opts.viewerNick;

  const stats = statList(instance.stats);
  const options = archetype.options.map(optionLine).join('');

  return `<div class="${cls('tip', opts.inline && 'tip--inline')}" style="${tierStyle(instance.tier)}" role="group">
    <div class="tip__name">${escapeHtml(archetype.name)}</div>
    <div class="tip__meta">
      ${tierBadge(instance.tier)}
      <span class="tip__kind">${kindKo}${archetype.weaponClass ? ` · ${WEAPON_CLASS_KO[archetype.weaponClass]}` : ''}</span>
    </div>
    ${archetype.flavorKo ? `<p class="tip__flavor">${escapeHtml(archetype.flavorKo)}</p>` : ''}
    ${stats ? `<hr class="u-hr" />${stats}` : ''}
    ${options ? `<hr class="u-hr" />${options}` : ''}
    ${sigilLine(archetype.firstMaker, archetype.firstMadeAt, {
      mine,
      isNew: opts.isNew,
      lineageCount: archetype.usedAsMaterialCount,
    })}
    ${opts.actionsHtml ? `<div class="tip__actions">${opts.actionsHtml}</div>` : ''}
  </div>`;
}

// ============================================================================
// 8. 검색 · 탭
// ============================================================================

export interface SearchBarOpts {
  value?: string;
  /** 우측에 표시할 결과 수 — "3 / 40" 같은 문자열을 그대로 받는다 */
  countLabel?: string;
  maxLength?: number;
}

/**
 * 검색은 편의 기능이 아니라 코어 기능이다 (§3.2) — 3×3 조합의 전제 조건.
 * 인벤이 열리면 여기에 자동 포커스한다.
 */
export function searchBar(id: string, placeholder: string, opts: SearchBarOpts = {}): string {
  return `<label class="field" for="${escapeHtml(id)}">
    <span class="field__glyph" aria-hidden="true">🔍</span>
    <input class="field__input" id="${escapeHtml(id)}" type="search"
      placeholder="${escapeHtml(placeholder)}"
      value="${escapeHtml(opts.value ?? '')}"
      maxlength="${opts.maxLength ?? 24}"
      autocomplete="off" spellcheck="false" />
    ${opts.countLabel ? `<span class="field__count">${escapeHtml(opts.countLabel)}</span>` : ''}
  </label>`;
}

export interface TabItem {
  key: string;
  label: string;
  count?: number;
}

export function tabs(items: TabItem[], activeKey: string): string {
  const buttons = items
    .map((t) => {
      const on = t.key === activeKey;
      return `<button type="button" class="tab" role="tab" aria-selected="${on}"
        data-tab="${escapeHtml(t.key)}">${escapeHtml(t.label)}${
          t.count === undefined ? '' : `<span class="tab__count">${t.count}</span>`
        }</button>`;
    })
    .join('');
  return `<div class="tabs" role="tablist">${buttons}</div>`;
}

// ============================================================================
// 9. 확률 표시 (§8.1)
//
// 조합 전 확률이 실시간으로 바뀌는 걸 보여줘야 지갑이 열린다.
// 숫자는 카운트업하지 않는다 — 굴러가는 숫자는 안 믿긴다. 확정값으로 즉시 바뀌고 1회 tick.
// 후값의 색은 증감이 아니라 "플레이어에게 유리한가"로 정한다.
// ============================================================================

export interface ProbabilityOpts {
  /** 이 확률은 높을수록 좋은가(발견) 낮을수록 좋은가(파괴) */
  betterWhen?: 'higher' | 'lower';
  /** 주문서가 적용됐다는 ✦ 표식 */
  scrolled?: boolean;
  /** 값이 방금 바뀌었다 — 1회 tick */
  tick?: boolean;
  /** 확률 막대를 함께 그린다. 22%가 얼마나 큰지 숫자만으로는 안 와닿는다 */
  bar?: boolean;
}

/** before/after 는 0..1 비율로 받는다 (DISCOVERY_RATE / DESTROY_BASE 와 같은 단위) */
export function probabilityRow(
  label: string,
  before: number,
  after: number,
  opts: ProbabilityOpts = {},
): string {
  const better = opts.betterWhen ?? 'higher';
  const changed = Math.abs(after - before) > 1e-9;
  const good = better === 'higher' ? after > before : after < before;

  let afterCls = '';
  if (changed) {
    if (good) afterCls = better === 'higher' ? 'prob__after--gain' : 'prob__after--good';
    else afterCls = 'prob__after--bad';
  }

  const hot = better === 'lower' && after >= 0.15;

  return `<div class="${cls('prob', opts.tick && 'prob--tick', hot && 'prob--hot')}" aria-live="polite">
    <span class="prob__label">${escapeHtml(label)}</span>
    <span class="prob__before">${changed ? pct(before) : ''}</span>
    <span class="prob__arrow" aria-hidden="true">${changed ? '→' : ''}</span>
    <span class="${cls('prob__after', afterCls)}">${pct(after)}</span>
    <span class="prob__mark" aria-hidden="true">${opts.scrolled ? '✦' : ''}</span>
    ${opts.bar ? `<span class="prob__bar"><i style="--w:${Math.round(clamp01(after) * 100)}%"></i></span>` : ''}
  </div>`;
}

// ============================================================================
// 10. 빈 상태 · 토스트 · 검증 그래프
// ============================================================================

export function emptyState(message: string, opts: { hint?: string } = {}): string {
  return `<div class="empty">
    <div class="empty__msg">${escapeHtml(message)}</div>
    ${opts.hint ? `<div class="empty__hint">${escapeHtml(opts.hint)}</div>` : ''}
  </div>`;
}

export function toast(message: string): string {
  return `<div class="toast" role="status"><span aria-hidden="true">⚒</span>${escapeHtml(message)}</div>`;
}

export interface SimGraphOpts {
  /** SIM_BAND 의 ttkMin/ttkMax */
  bandMin?: number;
  bandMax?: number;
  /** y축 상한 */
  max?: number;
  /** SIM_RUNS. 아직 안 돈 판은 빈 자리로 남는다 */
  total?: number;
}

/**
 * 셀프플레이 200판 그래프 (§8.5).
 * 로딩 스피너 대신 "지금 200판 돌리는 중"을 보여주는 것이 이 연출의 전부다.
 * ⚠ 값은 Web Worker 의 실제 진행률에 바인딩한다. 가짜 프로그레스바는 심사에서 들킨다.
 */
export function simGraph(curve: number[], opts: SimGraphOpts = {}): string {
  const max = opts.max ?? 2;
  const bandMin = opts.bandMin ?? 0.85;
  const bandMax = opts.bandMax ?? 1.2;
  const total = opts.total ?? 200;

  const bars = curve
    .slice(0, total)
    .map((v, i) => {
      const h = Math.round(clamp01(v / max) * 100);
      const out = v < bandMin || v > bandMax;
      return `<i class="${out ? 'out' : ''}" style="--i:${i};--h:${h}%"></i>`;
    })
    .join('');

  const bandTop = Math.round((1 - clamp01(bandMax / max)) * 100);
  const bandH = Math.round((clamp01(bandMax / max) - clamp01(bandMin / max)) * 100);

  return `<div class="sim" role="img" aria-label="셀프플레이 검증 ${curve.length} / ${total}판">
    <span class="sim__band" style="--band-top:${bandTop}%;--band-h:${bandH}%"></span>
    ${bars}
  </div>
  <div class="u-row-between" style="margin-top:var(--s-2)">
    <span class="u-caps">엔진이 ${total}판을 돌린다</span>
    <span class="sim__counter">${curve.length}<small> / ${total}</small></span>
  </div>`;
}
