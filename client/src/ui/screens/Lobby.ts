/**
 * 로비 화면 (GDD §17.1-2). 소유: P3
 *
 * 이 화면의 임무는 두 가지다.
 *  ① 에피소드·난이도를 고르고 [입장]으로 나가는 것
 *  ② ★ "최속 클리어 12분"을 심사자 눈에 박는 것 (GDD §4.2 / R12)
 *     60분 하드캡이 HUD에 떠 있으면 "1시간짜리 게임인가?" 오해를 산다.
 *     그 오해를 막을 수 있는 화면은 여기 하나뿐이라 문구를 두 곳(패널 부제 + 브리핑
 *     스트립)에 중복해서 둔다. 중복은 낭비가 아니라 보험이다.
 *
 * 스타일은 tokens.css 토큰만 쓴다. 로비 전용 클래스(.lb-*)는 이 파일이 오버레이에
 * 함께 주입한다 — tokens.css 는 P3 디자인 시스템 파일이라 화면 하나 때문에 늘리지 않는다.
 */

import {
  DIFFICULTY_MOD,
  ENERGY_MAX,
  ENERGY_REGEN_MS,
  ENERGY_UNLIMITED,
  HARD_UNLOCK_MS,
  MILESTONE_MAX_POINTS,
  MILESTONE_PER_POINT,
  SESSION_CAP_MS,
} from '@shared/constants';
import type { Difficulty, PlayerProfile } from '@shared/types';
import { escapeHtml, overlay } from '../Overlay';
import { button, hintLine, panel, seal, section, tierBadge, toast } from '../components';

// ── 계약 ──────────────────────────────────────

export interface LobbySelection {
  episodeId: number;
  difficulty: Difficulty;
}

export interface LobbyData {
  /** 서버가 준 태그 포함 닉("벼름#0731"). 낙관은 이 문자열의 해시로 그려진다 */
  nick: string;
  profile: PlayerProfile;
  /** 도감 분모. 서버가 카탈로그 크기를 주기 전까지는 목 카탈로그 길이를 넘긴다 */
  catalogTotal?: number;
  /** 이 플레이어가 최초 제작자로 각인된 원형 수. PlayerProfile 에 아직 필드가 없다 */
  engravedCount?: number;
}

export interface LobbyHandlers {
  onEnter: (sel: LobbySelection) => void;
  /** 미구현 화면은 핸들러를 넘기지 않으면 토스트로 대신 알린다 */
  onForge?: () => void;
  onCodex?: () => void;
  onRanking?: () => void;
}

export interface EpisodeDef {
  id: number;
  /** "폐허가 된 대장간 지대" */
  nameKo: string;
  /** 한 줄 구성 설명 */
  bodyKo: string;
  open: boolean;
  /** 잠긴 이유 — 잠금은 침묵하면 안 된다 */
  lockKo?: string;
}

/**
 * P0 는 에피소드 1개다(GDD §0 축소표). 2·3은 §14.1 Act 로드맵의 예고편으로
 * 잠긴 채 보인다 — "이게 전부인가"와 "확장 계획이 있나"는 심사에서 다른 질문이다.
 */
export const EPISODES: readonly EpisodeDef[] = [
  {
    id: 1,
    nameKo: '폐허가 된 대장간 지대',
    bodyKo: '스테이지 3 + 보스 1 · 금속/목재 재료 · 한손검 · 대검 · 단검',
    open: true,
  },
  {
    id: 2,
    nameKo: '식은 주조로',
    bodyKo: '같은 지대의 안쪽. 엘리트 밀도 상승 · 재료 계통 확장',
    open: false,
    lockKo: '에피소드 1을 클리어하면 열립니다',
  },
  {
    id: 3,
    nameKo: '서리 광맥 어귀',
    bodyKo: 'Act II 진입부 · 결정/광물 계통 · 2슬롯 동시 산출 조합',
    open: false,
    lockKo: '정식 서비스 로드맵 (GDD §14.1 Act II)',
  },
];

// ── 로컬 상수 ─────────────────────────────────
// GDD §4.1 목표 플레이타임 분포. 수치가 constants.ts 에 없어서 여기 둔다.
// 밸런싱 값이 아니라 "안내 문구"라 shared 계약에 올리지 않았다.

const FASTEST_CLEAR_MIN = 12;
const STANDARD_RANGE_KO = '25~35분';

const DIFFICULTY_ORDER: readonly Difficulty[] = ['easy', 'normal', 'hard'];

const DIFFICULTY_LABEL_KO: Record<Difficulty, string> = {
  easy: '이지',
  normal: '노말',
  hard: '하드',
};

/** GDD §5.6 해금 조건. 잠겼든 열렸든 항상 보여준다 — 조건을 모르면 목표가 안 생긴다 */
const DIFFICULTY_UNLOCK_KO: Record<Difficulty, string> = {
  easy: '기본 개방',
  normal: '이지 클리어 또는 재화 지불',
  hard: `노말을 ${Math.round(HARD_UNLOCK_MS / 60000)}분 이내 클리어`,
};

// ── 헬퍼 ──────────────────────────────────────

function minutes(ms: number): number {
  return Math.round(ms / 60000);
}

/** 17:42 */
function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function milestonePct(points: number): string {
  const capped = Math.min(points, MILESTONE_MAX_POINTS);
  return `+${(capped * MILESTONE_PER_POINT * 100).toFixed(1)}%`;
}

function difficultyUnlocked(d: Difficulty, p: PlayerProfile): boolean {
  if (d === 'easy') return true;
  if (d === 'normal') return p.episodesCleared >= 1;
  return p.bestClearMs !== null && p.bestClearMs <= HARD_UNLOCK_MS;
}

function fact(keyKo: string, valueHtml: string): string {
  return `<span class="lb-fact">
    <span class="lb-fact__k">${escapeHtml(keyKo)}</span>
    <span class="lb-fact__v">${valueHtml}</span>
  </span>`;
}

/**
 * 버튼 안에 들어가는 조건 한 줄.
 * components.hintLine() 을 못 쓴다 — <p> 는 <button> 안에서 유효하지 않다.
 * 색만으로 상태를 전하지 않는다는 규칙은 그대로 지킨다(글리프 동반).
 */
function condSpan(textKo: string, met: boolean): string {
  return `<span class="lb-cond ${met ? 'is-ok' : 'is-warn'}">
    <span aria-hidden="true">${met ? '✓' : '⚠'}</span>${escapeHtml(textKo)}
  </span>`;
}

// ── 렌더 조각 ─────────────────────────────────

function playerBlock(data: LobbyData): string {
  const p = data.profile;
  const codexTotal = data.catalogTotal;
  const engraved = data.engravedCount ?? 0;

  const codexValue =
    codexTotal && codexTotal > 0
      ? `${p.codex.length}<small> / ${codexTotal}</small>`
      : `${p.codex.length}<small> 종</small>`;

  const engravedValue =
    engraved > 0 ? `${engraved}<small> 종</small>` : '<small class="lb-none">아직 없음</small>';

  return `<div class="lb-player">
    <span class="lb-sealbox">${seal(data.nick, { mine: true })}</span>
    <span class="lb-id">
      <span class="lb-id__k">대장장이</span>
      <span class="lb-nick">${escapeHtml(data.nick)}</span>
    </span>
    <span class="lb-facts">
      ${fact('마일스톤', `<span class="lb-up">${milestonePct(p.milestonePoints)}</span>`)}
      ${fact('각인(최초 제작)', engravedValue)}
      ${fact('도감', codexValue)}
      ${fact('아바타', `${p.avatars.length}<small> 종</small>`)}
      ${fact('최고 기록', p.bestClearMs === null ? '<small class="lb-none">미기록</small>' : clock(p.bestClearMs))}
    </span>
  </div>
  <p class="lb-note">
    마일스톤 ${p.milestonePoints} / ${MILESTONE_MAX_POINTS} pt — 기본 스탯
    ${milestonePct(p.milestonePoints)} 적용 중
    (포인트당 +${(MILESTONE_PER_POINT * 100).toFixed(1)}% · 상한 +${(MILESTONE_MAX_POINTS * MILESTONE_PER_POINT * 100).toFixed(0)}%)
  </p>`;
}

function episodeBlock(sel: LobbySelection): string {
  const rows = EPISODES.map((ep) => {
    const on = ep.open && ep.id === sel.episodeId;
    const mark = ep.open ? (on ? '◆' : '◇') : '🔒';
    return `<button type="button" class="lb-opt" id="lb-ep-${ep.id}"
      data-act="ep" data-ep="${ep.id}"
      aria-pressed="${on}"${ep.open ? '' : ' disabled'}>
      <span class="lb-opt__mark" aria-hidden="true">${mark}</span>
      <span class="lb-opt__main">
        <span class="lb-opt__name">에피소드 ${ep.id} · ${escapeHtml(ep.nameKo)}</span>
        <span class="lb-opt__sub">${escapeHtml(ep.bodyKo)}</span>
        ${ep.lockKo ? condSpan(ep.lockKo, false) : ''}
      </span>
      <span class="lb-opt__meta">
        <span class="lb-tag">${ep.open ? '개방' : '잠김'}</span>
        ${ep.open ? `<span class="lb-opt__sub">1런 = ${FASTEST_CLEAR_MIN}~${minutes(SESSION_CAP_MS)}분</span>` : ''}
      </span>
    </button>`;
  }).join('');

  return `<div class="lb-list">${rows}</div>
    ${hintLine('P0 데모는 에피소드 1만 포함합니다. 2·3은 로드맵 예고입니다.', 'plain')}`;
}

function difficultyBlock(sel: LobbySelection, p: PlayerProfile): string {
  const cards = DIFFICULTY_ORDER.map((d) => {
    const mod = DIFFICULTY_MOD[d];
    const unlocked = difficultyUnlocked(d, p);
    const on = unlocked && d === sel.difficulty;
    const mark = unlocked ? (on ? '◆' : '◇') : '🔒';
    return `<button type="button" class="lb-opt" id="lb-diff-${d}"
      data-act="diff" data-diff="${d}"
      aria-pressed="${on}"${unlocked ? '' : ' disabled'}>
      <span class="lb-opt__head">
        <span class="lb-opt__mark" aria-hidden="true">${mark}</span>
        <span class="lb-opt__name">${escapeHtml(DIFFICULTY_LABEL_KO[d])}</span>
      </span>
      <span class="lb-opt__main">
        <span class="lb-opt__sub">몹 HP ×${mod.hp.toFixed(1)} · ATK ×${mod.atk.toFixed(1)}</span>
        <span class="lb-opt__sub lb-row">최고 등급 ${tierBadge(mod.maxTier)}</span>
        ${condSpan(DIFFICULTY_UNLOCK_KO[d], unlocked)}
      </span>
    </button>`;
  }).join('');

  return `<div class="lb-cols">${cards}</div>`;
}

function readyBlock(): string {
  const energy = ENERGY_UNLIMITED
    ? '<span class="lb-inf" aria-hidden="true">∞</span> 무제한'
    : `${ENERGY_MAX}<small> / ${ENERGY_MAX}</small>`;

  return `<div class="lb-brief">
      <span class="lb-brief__cell">
        <span class="lb-fact__k">최속 클리어</span>
        <span class="lb-brief__n">${FASTEST_CLEAR_MIN}분</span>
      </span>
      <span class="lb-brief__cell">
        <span class="lb-fact__k">표준 플레이</span>
        <span class="lb-brief__sub">${STANDARD_RANGE_KO}</span>
      </span>
      <span class="lb-brief__cell">
        <span class="lb-fact__k">하드캡</span>
        <span class="lb-brief__sub">${minutes(SESSION_CAP_MS)}분</span>
      </span>
      <span class="lb-brief__cell lb-brief__cell--wide">
        <span class="lb-fact__k">에너지</span>
        <span class="lb-brief__sub">${energy}</span>
      </span>
    </div>
    <p class="lb-note">
      한 판(=에피소드 1개)은 최소 경로로 ${FASTEST_CLEAR_MIN}분이면 끝납니다.
      ${minutes(SESSION_CAP_MS)}분은 무한 제작을 막는 상한일 뿐입니다.
    </p>
    ${hintLine(
      ENERGY_UNLIMITED
        ? `데모에서는 에너지를 소모하지 않습니다 (정식: 최대 ${ENERGY_MAX} · ${minutes(ENERGY_REGEN_MS)}분당 1 회복 · 보스전 무료)`
        : `스테이지 입장 1 소모 · 보스전 무료 · ${minutes(ENERGY_REGEN_MS)}분당 1 회복`,
      ENERGY_UNLIMITED ? 'ok' : 'plain',
    )}`;
}

function footer(sel: LobbySelection): string {
  const ep = EPISODES.find((e) => e.id === sel.episodeId);
  const summary = `${ep ? `에피소드 ${ep.id}` : '에피소드 —'} · ${DIFFICULTY_LABEL_KO[sel.difficulty]}`;
  return `${button('대장간', { id: 'lb-forge', data: { act: 'forge' } })}
    ${button('도감', { id: 'lb-codex', data: { act: 'codex' } })}
    ${button('랭킹', { id: 'lb-ranking', data: { act: 'ranking' } })}
    <span class="u-right lb-foot-right">
      <span class="lb-summary">${escapeHtml(summary)}</span>
      ${/* 자간은 .btn--wide 가 준다. 공백 문자를 넣으면 스크린리더가 한 글자씩 읽는다 */ ''}
      ${button('입장', { variant: 'primary', wide: true, id: 'lb-enter', data: { act: 'enter' } })}
    </span>`;
}

// ── 로비 전용 스타일 ───────────────────────────
// tokens.css 변수만 쓴다. 새 색·새 간격을 만들지 않는다.

const STYLE = `<style>
.lb-player {
  display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-4);
  padding: var(--s-3) var(--s-4);
  background: var(--pit); box-shadow: var(--sh-carve);
  border-left: 2px solid var(--brass);
  border-radius: var(--r-2);
}
.lb-sealbox { position: relative; width: 44px; height: 44px; flex: 0 0 auto; }
.lb-id { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lb-id__k { font-size: var(--fs-1); letter-spacing: var(--ls-label); color: var(--ink-3); }
.lb-nick {
  font-family: var(--font-serif); font-size: var(--fs-6); font-weight: 700;
  letter-spacing: var(--ls-stamp); color: var(--ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.lb-facts { display: flex; flex-wrap: wrap; gap: var(--s-3) var(--s-5); margin-left: auto; }
.lb-fact { display: flex; flex-direction: column; gap: 2px; }
.lb-fact__k { font-size: var(--fs-1); letter-spacing: var(--ls-label); color: var(--ink-3); }
.lb-fact__v {
  font-family: var(--font-num); font-variant-numeric: tabular-nums;
  font-size: var(--fs-5); font-weight: 700; color: var(--ink); line-height: 1.2;
}
.lb-fact__v small { font-size: var(--fs-2); font-weight: 400; color: var(--ink-3); }
.lb-none { font-family: var(--font); font-size: var(--fs-3); color: var(--ink-3); }
.lb-up { color: var(--ok); }
.lb-note { font-size: var(--fs-2); color: var(--ink-3); margin-top: var(--s-2); }

.lb-list { display: flex; flex-direction: column; gap: var(--s-2); }
.lb-cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-2); }
@media (max-width: 680px) { .lb-cols { grid-template-columns: 1fr; } }

.lb-opt {
  display: flex; align-items: flex-start; gap: var(--s-3); width: 100%;
  text-align: left; padding: var(--s-3) var(--s-4);
  background: var(--raised); border-radius: var(--r-3);
  box-shadow: inset 0 0 0 1px var(--line), var(--sh-plate);
  transition: background var(--t-1) var(--e-out), box-shadow var(--t-1) var(--e-out);
}
.lb-cols .lb-opt { flex-direction: column; align-items: stretch; gap: var(--s-2); }
.lb-opt:hover:not(:disabled) {
  background: var(--raised-hi);
  box-shadow: inset 0 0 0 1px var(--control), var(--sh-plate);
}
.lb-opt[aria-pressed='true'] {
  background: var(--raised-hi);
  box-shadow: inset 0 0 0 1px var(--brass), var(--sh-plate);
}
/* 비활성은 회색이 아니라 함몰 — "아직 눌릴 물건이 아니다"가 형태로 읽힌다 */
.lb-opt:disabled { background: var(--raised); box-shadow: var(--sh-carve); }
.lb-opt:disabled .lb-opt__name { color: var(--ink-off); }
.lb-opt:disabled .lb-opt__sub { color: var(--ink-off); }

.lb-opt__head { display: flex; align-items: center; gap: var(--s-2); }
.lb-opt__mark { flex: 0 0 auto; font-size: var(--fs-5); color: var(--ink-3); line-height: 1.35; }
.lb-opt[aria-pressed='true'] .lb-opt__mark { color: var(--ink); }
.lb-opt__main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 auto; }
.lb-opt__name { font-size: var(--fs-5); font-weight: 700; color: var(--ink); }
.lb-opt__sub { font-size: var(--fs-3); color: var(--ink-2); }
.lb-row { display: inline-flex; align-items: center; gap: var(--s-2); }
.lb-opt__meta {
  display: flex; flex-direction: column; align-items: flex-end; gap: 4px;
  flex: 0 0 auto; text-align: right; margin-left: auto;
}
.lb-tag {
  padding: 1px 7px; border-radius: var(--r-1);
  font-size: var(--fs-1); letter-spacing: var(--ls-label);
  color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--line);
}
.lb-opt:disabled .lb-tag { color: var(--ink-off); }
.lb-cond { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-2); }
.lb-cond.is-ok { color: var(--ok); }
.lb-cond.is-warn { color: var(--warn); }
.lb-opt:disabled .lb-cond.is-warn { color: var(--ink-off); }

/* ★ "1시간짜리 게임인가" 오해를 막는 자리 (GDD §4.2) */
.lb-brief {
  display: flex; flex-wrap: wrap; gap: var(--s-3) var(--s-6);
  padding: var(--s-3) var(--s-4);
  background: var(--pit); box-shadow: var(--sh-carve); border-radius: var(--r-2);
}
.lb-brief__cell { display: flex; flex-direction: column; gap: 2px; }
.lb-brief__cell--wide { margin-left: auto; }
.lb-brief__n {
  font-family: var(--font-num); font-variant-numeric: tabular-nums;
  font-size: var(--fs-6); font-weight: 700; color: var(--ink); letter-spacing: 0.04em;
}
.lb-brief__sub { font-size: var(--fs-4); color: var(--ink-2); }
.lb-inf { font-size: var(--fs-6); line-height: 1; color: var(--ink); }

.lb-foot-right { display: flex; align-items: center; gap: var(--s-3); }
.lb-summary { font-size: var(--fs-2); color: var(--ink-3); }

.lb-toasts {
  position: fixed; left: 0; right: 0; bottom: var(--s-5);
  display: flex; justify-content: center;
  pointer-events: none; z-index: var(--z-toast);
}
</style>`;

// ── 상태 ──────────────────────────────────────

interface LobbyRuntime {
  data: LobbyData;
  handlers: LobbyHandlers;
  sel: LobbySelection;
}

let runtime: LobbyRuntime | null = null;
let toastTimer: number | null = null;

function normalize(sel: LobbySelection, data: LobbyData): LobbySelection {
  const ep = EPISODES.find((e) => e.id === sel.episodeId && e.open) ?? EPISODES[0];
  const d = difficultyUnlocked(sel.difficulty, data.profile) ? sel.difficulty : 'easy';
  return { episodeId: ep?.id ?? 1, difficulty: d };
}

function render(): void {
  if (!runtime) return;
  const { data, sel } = runtime;

  // 다시 그려도 키보드 포커스를 잃지 않게 — 선택할 때마다 포커스가 튀면 탭 이동이 불가능해진다
  const active = document.activeElement;
  const focusId = active instanceof HTMLElement ? active.id : '';

  const body = [
    section('대장장이', playerBlock(data)),
    section('에피소드', episodeBlock(sel)),
    section('난이도', difficultyBlock(sel, data.profile)),
    section('출정 전', readyBlock()),
  ].join('');

  const panelHtml = panel('로비', body, {
    wide: true,
    subtitle: `최속 클리어 ${FASTEST_CLEAR_MIN}분 · 하드캡 ${minutes(SESSION_CAP_MS)}분`,
    footerHtml: footer(sel),
  });
  const html = `${STYLE}${panelHtml}<div class="lb-toasts" id="lb-toasts"></div>`;

  const node = overlay.open(html);
  if (!node) return;

  // overlay.open 은 같은 노드의 innerHTML 만 갈아끼운다.
  // onClick 은 모듈 최상위 함수라 같은 참조로 다시 등록해도 중복되지 않는다.
  node.addEventListener('click', onClick);

  const refocus = focusId ? node.querySelector<HTMLElement>(`#${CSS.escape(focusId)}`) : null;
  (refocus ?? node.querySelector<HTMLElement>('#lb-enter'))?.focus();
}

function onClick(ev: Event): void {
  if (!runtime) return;
  const target = ev.target instanceof Element ? ev.target.closest('[data-act]') : null;
  if (!(target instanceof HTMLElement)) return;

  switch (target.dataset.act) {
    case 'ep': {
      const id = Number(target.dataset.ep);
      if (!Number.isFinite(id)) return;
      runtime.sel = normalize({ ...runtime.sel, episodeId: id }, runtime.data);
      render();
      return;
    }
    case 'diff': {
      const d = target.dataset.diff;
      if (!isDifficulty(d)) return;
      runtime.sel = normalize({ ...runtime.sel, difficulty: d }, runtime.data);
      render();
      return;
    }
    case 'enter':
      runtime.handlers.onEnter({ ...runtime.sel });
      return;
    case 'forge':
      fire(runtime.handlers.onForge, '대장간');
      return;
    case 'codex':
      fire(runtime.handlers.onCodex, '도감');
      return;
    case 'ranking':
      fire(runtime.handlers.onRanking, '랭킹');
      return;
    default:
  }
}

function fire(handler: (() => void) | undefined, labelKo: string): void {
  if (handler) handler();
  else lobbyToast(`${labelKo} 화면은 아직 연결되지 않았습니다.`);
}

function isDifficulty(v: string | undefined): v is Difficulty {
  return v === 'easy' || v === 'normal' || v === 'hard';
}

// ── 공개 API ──────────────────────────────────

export function openLobby(
  data: LobbyData,
  handlers: LobbyHandlers,
  initial: Partial<LobbySelection> = {},
): void {
  const sel = normalize(
    {
      episodeId: initial.episodeId ?? EPISODES[0]?.id ?? 1,
      // 심사자가 아무 생각 없이 [입장]을 눌러도 막히지 않는 유일한 난이도
      difficulty: initial.difficulty ?? 'easy',
    },
    data,
  );
  runtime = { data, handlers, sel };
  render();
}

/** 서버 프로필이 늦게 도착했을 때 화면만 갈아끼운다 (선택 상태는 유지) */
export function updateLobby(data: LobbyData): void {
  if (!runtime) return;
  runtime.data = data;
  runtime.sel = normalize(runtime.sel, data);
  render();
}

export function closeLobby(): void {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  runtime = null;
  document.getElementById('ui-overlay')?.removeEventListener('click', onClick);
  overlay.close();
}

export function isLobbyOpen(): boolean {
  return runtime !== null;
}

/** 아직 없는 화면을 눌렀을 때 침묵하지 않기 위한 것 */
export function lobbyToast(messageKo: string): void {
  const slot = document.getElementById('lb-toasts');
  if (!slot) return;
  slot.innerHTML = toast(messageKo);
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    const s = document.getElementById('lb-toasts');
    if (s) s.innerHTML = '';
    toastTimer = null;
  }, 2600);
}
