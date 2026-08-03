/**
 * 전투 HUD. 소유: P3 (GDD §17.1 #3 — HP / 남은 시간 / 스테이지 진행도 / 드랍 알림)
 *
 * ── #ui-overlay 와 별도 레이어인 이유 ──────────────────────────────────
 * 오버레이는 모달이다. `.open` 이면 화면 전체를 --scrim 으로 덮고 클릭을 먹는다.
 * HUD는 전투 중 **항상** 보여야 하고 **절대** 입력을 막으면 안 된다.
 * 그래서 `#hud-layer` 를 따로 두고 pointer-events:none 을 건다.
 * z-index 는 --z-hud(5) < --z-panel(10) — 인벤/대장간을 열면 HUD가 그 아래로 깔린다.
 * 이건 사고가 아니라 의도다. 패널이 열린 동안 HP를 볼 이유가 없다.
 *
 * ── 갱신 방식 ────────────────────────────────────────────────────────
 * innerHTML 을 다시 쓰지 않는다. 마운트 때 한 번 만들고 이후엔 textContent 와
 * CSS 변수만 건드린다. 전투 프레임마다 문자열을 파싱하면 60fps가 무너진다.
 *
 * ── 스타일 ───────────────────────────────────────────────────────────
 * .hud / .hud__num / .hud--alert / .bar 는 tokens.css §13 에 이미 있다.
 * 여기서 주입하는 <style> 은 "레이어 배치와 드랍 토스트"만 담고,
 * 값은 전부 tokens.css 변수를 참조한다. 새 색·새 간격을 만들지 않는다.
 */

import { SESSION_CAP_MS, TIER_COLOR, TIER_LABEL_KO } from '@shared/constants';
import type { ItemKind, Tier } from '@shared/types';
import { composeSprite, describeVisual } from '../render/SpriteComposer';
import { escapeHtml } from './Overlay';
import { type ItemView, seal, tierBadge } from './components';

/** 세션 하드캡 10분 전부터 경고 연출 (GDD §11 · SESSION_CAP_MS) */
const SESSION_WARN_MS = 10 * 60 * 1000;
/** 동시에 떠 있는 드랍 알림 상한. 더 쌓이면 화면이 아니라 로그가 된다 */
const DROP_STACK_MAX = 4;
const DROP_LIFE_MS = 4200;

const LAYER_ID = 'hud-layer';
const STYLE_ID = 'hud-style';

// ── 주입 스타일 ────────────────────────────────
// tokens.css 를 수정하지 않고(내 담당 파일이 아니다) 레이어 규칙만 여기서 얹는다.
// 사용하는 값은 전부 var(--…) 다. 리터럴 색·px 는 배치 좌표 외에 쓰지 않는다.

const LAYER_CSS = `
#${LAYER_ID} {
  position: absolute; inset: 0;
  pointer-events: none;            /* ★ 전투 입력을 절대 먹지 않는다 */
  z-index: var(--z-hud);
  font-family: var(--font);
  overflow: hidden;
}
#${LAYER_ID} .hud { position: absolute; }
#${LAYER_ID} .hud-tl { left: var(--s-4); top: var(--s-4); }
#${LAYER_ID} .hud-tc { left: 50%; top: var(--s-4); transform: translateX(-50%); }
#${LAYER_ID} .hud-tr { right: var(--s-4); top: var(--s-4); }

/* HP·진행도는 2단(라벨행 + 막대)이라 .hud 기본 가로 배치를 덮는다 */
#${LAYER_ID} .hud--stack {
  flex-direction: column; align-items: stretch; gap: var(--s-1);
  min-width: 176px;
}
#${LAYER_ID} .hud__cap {
  font-size: var(--fs-1); letter-spacing: var(--ls-label); color: var(--ink-3);
}
#${LAYER_ID} .hud__line {
  display: flex; align-items: baseline; justify-content: space-between; gap: var(--s-3);
}
#${LAYER_ID} .hud-prog .bar > i { background: var(--ok); }

/* 피격: 칩이 흔들리고(tokens 의 shake) 화면 가장자리가 한 번 붉어진다 */
#${LAYER_ID} .is-hurt { animation: shake 220ms var(--e-out) 2; }
#${LAYER_ID} .hud-hurt {
  position: absolute; inset: 0; opacity: 0;
  background: radial-gradient(ellipse at center, transparent 42%, rgba(240, 85, 79, 0.42) 100%);
}
#${LAYER_ID} .hud-hurt.is-on { animation: hud-hurt 340ms var(--e-out) 1; }
@keyframes hud-hurt { 0% { opacity: 0; } 22% { opacity: 1; } 100% { opacity: 0; } }

/* ── 드랍 알림 ── */
#${LAYER_ID} .hud-drops {
  position: absolute; right: var(--s-4); bottom: var(--s-4);
  display: flex; flex-direction: column; align-items: flex-end; gap: var(--s-2);
  max-width: 340px;
}
#${LAYER_ID} .hud-drop {
  position: relative;                 /* 낙관이 모서리에 찍히려면 필요하다 */
  align-items: flex-start;
  border-left-color: var(--tier);     /* 등급색은 채움이 아니라 레일 (R2) */
  animation: rise var(--t-2) var(--e-out) 1, hud-drop-flash 620ms var(--e-out) 1;
}
#${LAYER_ID} .hud-drop.is-out { animation: hud-drop-out var(--t-2) var(--e-out) both; }
#${LAYER_ID} .hud-drop__icon {
  width: 40px; height: 40px; flex: 0 0 auto;
}
#${LAYER_ID} .hud-drop__name {
  font-family: var(--font-serif); font-weight: 700; font-size: var(--fs-5);
  color: var(--tier-ink); word-break: keep-all;
}
#${LAYER_ID} .hud-drop__maker {
  display: flex; align-items: center; gap: var(--s-1);
  margin-top: 2px; font-size: var(--fs-2);
  color: var(--brass-hi);             /* 각인은 R1 예외 — brass 가 허용되는 세 형태 중 하나 */
  letter-spacing: var(--ls-label);
}
#${LAYER_ID} .hud-drop__new {
  font-size: var(--fs-1); font-weight: 700; letter-spacing: var(--ls-label);
  color: var(--bg); background: var(--brass); border-radius: var(--r-1);
  padding: 1px 6px;
}
@keyframes hud-drop-flash {
  0%   { box-shadow: var(--sh-pop), 0 0 0 1px var(--tier), 0 0 34px -2px var(--tier); }
  100% { box-shadow: var(--sh-pop); }
}
@keyframes hud-drop-out {
  from { opacity: 1; transform: translateX(0); }
  to   { opacity: 0; transform: translateX(18px); }
}
`;

// ── 내부 상태 ──────────────────────────────────

interface Refs {
  layer: HTMLDivElement;
  hpChip: HTMLElement;
  hpNum: HTMLElement;
  hpFill: HTMLElement;
  timeChip: HTMLElement;
  timeNum: HTMLElement;
  stageLabel: HTMLElement;
  killNum: HTMLElement;
  totalNum: HTMLElement;
  progFill: HTMLElement;
  drops: HTMLElement;
  hurt: HTMLElement;
}

let refs: Refs | null = null;
let hpMax = 100;
let hp = 100;
let killed = 0;
let mobTotal = 1;
let sessionEndAt = 0;
let timerId: number | null = null;
let hurtTimer: number | null = null;
let warnFired = false;
let viewerNick: string | undefined;

export interface HudInit {
  hp?: number;
  hpMax?: number;
  stageName?: string;
  killed?: number;
  mobTotal?: number;
  /** 세션 총량. 기본 SESSION_CAP_MS(60분) */
  sessionMs?: number;
  /** 이미 흘러간 시간 — 새로고침 복귀 대응 */
  elapsedMs?: number;
  /** 각인 알림에서 "내 것"을 가르는 기준 */
  viewerNick?: string;
  /** false 면 타이머를 자동 시작하지 않는다 */
  autoStart?: boolean;
}

// ── 마운트 ─────────────────────────────────────

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = LAYER_CSS;
  document.head.appendChild(style);
}

function ensureLayer(): HTMLDivElement {
  const found = document.getElementById(LAYER_ID);
  if (found) return found as HTMLDivElement;
  const node = document.createElement('div');
  node.id = LAYER_ID;
  (document.getElementById('app') ?? document.body).appendChild(node);
  return node;
}

const LAYER_HTML = `
  <div class="hud hud--stack hud-tl" id="hud-hp" role="status" aria-label="체력">
    <div class="hud__line">
      <span class="hud__cap">체력</span>
      <span class="hud__num" id="hud-hp-num">0 / 0</span>
    </div>
    <div class="bar"><i id="hud-hp-fill" style="--w:100%"></i></div>
  </div>

  <div class="hud hud-tc" id="hud-time" role="timer" aria-label="세션 잔여 시간">
    <span aria-hidden="true">⏳</span>
    <span class="hud__cap">잔여</span>
    <span class="hud__num" id="hud-time-num">--:--</span>
  </div>

  <div class="hud hud--stack hud-tr hud-prog" id="hud-progress" role="status" aria-label="스테이지 진행도">
    <div class="hud__line">
      <span class="hud__cap" id="hud-stage">스테이지</span>
      <span class="hud__num"><span id="hud-kill">0</span> / <span id="hud-total">0</span></span>
    </div>
    <div class="bar"><i id="hud-prog-fill" style="--w:0%"></i></div>
  </div>

  <div class="hud-drops" id="hud-drops" role="log" aria-live="polite" aria-label="드랍 알림"></div>
  <div class="hud-hurt" id="hud-hurt" aria-hidden="true"></div>
`;

function q<T extends HTMLElement>(root: HTMLElement, id: string): T {
  return root.querySelector<T>(`#${id}`) as T;
}

function build(): Refs {
  ensureStyle();
  const layer = ensureLayer();
  layer.innerHTML = LAYER_HTML;
  return {
    layer,
    hpChip: q(layer, 'hud-hp'),
    hpNum: q(layer, 'hud-hp-num'),
    hpFill: q(layer, 'hud-hp-fill'),
    timeChip: q(layer, 'hud-time'),
    timeNum: q(layer, 'hud-time-num'),
    stageLabel: q(layer, 'hud-stage'),
    killNum: q(layer, 'hud-kill'),
    totalNum: q(layer, 'hud-total'),
    progFill: q(layer, 'hud-prog-fill'),
    drops: q(layer, 'hud-drops'),
    hurt: q(layer, 'hud-hurt'),
  };
}

// ── 그리기 헬퍼 ────────────────────────────────

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** mm:ss. 60분 하드캡이라 시(hour) 자리는 필요 없다 */
function formatMs(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function paintHp(): void {
  if (!refs) return;
  refs.hpNum.textContent = `${Math.max(0, Math.round(hp))} / ${Math.round(hpMax)}`;
  refs.hpFill.style.setProperty('--w', `${clamp01(hpMax > 0 ? hp / hpMax : 0) * 100}%`);
  refs.hpChip.classList.toggle('hud--alert', hpMax > 0 && hp / hpMax <= 0.25);
}

function paintProgress(): void {
  if (!refs) return;
  refs.killNum.textContent = String(killed);
  refs.totalNum.textContent = String(mobTotal);
  refs.progFill.style.setProperty('--w', `${clamp01(mobTotal > 0 ? killed / mobTotal : 0) * 100}%`);
}

function paintTime(): void {
  if (!refs) return;
  const remain = Math.max(0, sessionEndAt - Date.now());
  refs.timeNum.textContent = formatMs(remain);
  const warn = remain <= SESSION_WARN_MS;
  refs.timeChip.classList.toggle('hud--alert', warn);
  if (warn && !warnFired) {
    warnFired = true;
    notify('세션 종료까지 10분 남았습니다');
  }
  if (remain <= 0) stopSession();
}

function stopTimer(): void {
  if (timerId !== null) {
    window.clearInterval(timerId);
    timerId = null;
  }
}

function tierStyleVar(tier: Tier): string {
  return `--tier:${TIER_COLOR[tier]};--tier-ink:var(--tier-${tier}-ink)`;
}

function pushNode(node: HTMLElement): void {
  if (!refs) return;
  refs.drops.appendChild(node);
  while (refs.drops.children.length > DROP_STACK_MAX) {
    refs.drops.removeChild(refs.drops.children[0]);
  }
  window.setTimeout(() => {
    node.classList.add('is-out');
    window.setTimeout(() => node.remove(), 260);
  }, DROP_LIFE_MS);
}

// ── 공개 API ───────────────────────────────────

export interface DropOpts {
  /** 이번 드랍이 "아무도 만든 적 없던 조합"인가 */
  isNew?: boolean;
  /** 재료 스택 개수 */
  count?: number;
}

function mount(init: HudInit = {}): void {
  stopTimer(); // 재마운트 시 이전 인터벌이 유령으로 남지 않게
  refs = build();
  hpMax = Math.max(1, init.hpMax ?? 100);
  hp = init.hp ?? hpMax;
  killed = init.killed ?? 0;
  mobTotal = Math.max(1, init.mobTotal ?? 1);
  viewerNick = init.viewerNick;
  warnFired = false;

  refs.stageLabel.textContent = init.stageName ?? '스테이지';
  paintHp();
  paintProgress();

  if (init.autoStart === false) {
    refs.timeNum.textContent = formatMs(init.sessionMs ?? SESSION_CAP_MS);
  } else {
    startSession(init.sessionMs ?? SESSION_CAP_MS, init.elapsedMs ?? 0);
  }
}

function unmount(): void {
  stopTimer();
  if (hurtTimer !== null) {
    window.clearTimeout(hurtTimer);
    hurtTimer = null;
  }
  refs?.layer.remove();
  refs = null;
}

function isMounted(): boolean {
  return refs !== null;
}

function setHp(next: number, nextMax?: number): void {
  if (nextMax !== undefined) hpMax = Math.max(1, nextMax);
  hp = Math.max(0, Math.min(hpMax, next));
  paintHp();
}

/** 피격. 값 갱신 + 흔들림 + 화면 가장자리 붉은 플래시 1회 */
function hurt(next: number): void {
  setHp(next);
  if (!refs) return;
  const chip = refs.hpChip;
  const vig = refs.hurt;
  if (hurtTimer !== null) window.clearTimeout(hurtTimer);
  chip.classList.remove('is-hurt');
  vig.classList.remove('is-on');
  // 리플로우를 강제해야 같은 애니메이션이 연속 피격에서도 다시 돈다
  void chip.offsetWidth;
  chip.classList.add('is-hurt');
  vig.classList.add('is-on');
  // ★ 반드시 걷어낸다 — is-hurt 가 남으면 id 특이도가 .hud--alert 의 pulse 를 영구히 덮는다
  hurtTimer = window.setTimeout(() => {
    chip.classList.remove('is-hurt');
    vig.classList.remove('is-on');
    hurtTimer = null;
  }, 480);
}

function setStage(name: string): void {
  if (refs) refs.stageLabel.textContent = name;
}

function setProgress(next: number, total?: number): void {
  if (total !== undefined) mobTotal = Math.max(1, total);
  killed = Math.max(0, Math.min(mobTotal, next));
  paintProgress();
}

function addKill(n = 1): void {
  setProgress(killed + n);
}

function startSession(totalMs: number = SESSION_CAP_MS, elapsedMs = 0): void {
  sessionEndAt = Date.now() + Math.max(0, totalMs - elapsedMs);
  // 이미 경고 구간 안에서 시작했다면 토스트는 띄우지 않는다(중복 알림 방지). 칩 경고는 유지된다
  warnFired = totalMs - elapsedMs <= SESSION_WARN_MS;
  stopTimer();
  paintTime();
  timerId = window.setInterval(paintTime, 250);
}

function stopSession(): void {
  stopTimer();
}

function setSessionRemain(ms: number): void {
  sessionEndAt = Date.now() + Math.max(0, ms);
  paintTime();
}

/** 등급 없는 시스템 알림 (10분 경고 등) */
function notify(message: string): void {
  if (!refs) return;
  const node = document.createElement('div');
  node.className = 'toast hud-drop';
  node.innerHTML = `<span aria-hidden="true">⚒</span><span>${escapeHtml(message)}</span>`;
  pushNode(node);
}

/**
 * 드랍 알림. 등급색으로 한 번 번쩍이고, 각인된 물건이면 제작자 닉과 낙관을 함께 띄운다.
 * "다른 사람의 이름이 붙은 물건이 내 던전에 떨어진다"가 이 게임의 주장이므로
 * 제작자 줄은 부가 정보가 아니라 알림의 본문이다 (GDD §17.2 0:48 구간).
 */
function notifyDrop(item: ItemView, opts: DropOpts = {}): void {
  if (!refs) return;
  const { instance, archetype } = item;
  const maker = archetype.firstMaker;
  const mine = maker !== null && viewerNick !== undefined && maker === viewerNick;
  const kind: ItemKind = archetype.kind;

  const icon = composeSprite(archetype.visual, { kind, scale: 2 });
  const alt = describeVisual(archetype.visual, kind);

  const makerRow =
    maker === null
      ? ''
      : `<div class="hud-drop__maker">
           <span aria-hidden="true">⚒</span>
           <span>${escapeHtml(maker)}${mine ? ' — 내 각인' : ''}</span>
         </div>`;

  const node = document.createElement('div');
  node.className = 'toast hud-drop';
  node.setAttribute('style', tierStyleVar(instance.tier));
  node.innerHTML = `
    <img class="hud-drop__icon" src="${icon}" alt="${escapeHtml(alt)}" draggable="false" />
    <div class="u-grow">
      <div class="u-row u-wrap" style="gap:var(--s-1)">
        ${tierBadge(instance.tier)}
        ${opts.isNew ? '<span class="hud-drop__new">최초 발견</span>' : ''}
        ${opts.count && opts.count > 1 ? `<span class="u-fs-2 u-ink-3">×${opts.count}</span>` : ''}
      </div>
      <div class="hud-drop__name">${escapeHtml(archetype.name)}</div>
      ${makerRow}
    </div>
    ${maker === null ? '' : seal(maker, { mine, small: true })}
    <span class="u-sr">${escapeHtml(`${TIER_LABEL_KO[instance.tier]} ${archetype.name} 획득`)}</span>
  `;
  pushNode(node);
}

function clearDrops(): void {
  if (refs) refs.drops.innerHTML = '';
}

export const hud = {
  mount,
  unmount,
  isMounted,
  setHp,
  hurt,
  setStage,
  setProgress,
  addKill,
  startSession,
  stopSession,
  setSessionRemain,
  notify,
  notifyDrop,
  clearDrops,
};

// 목 데이터 데모(mountHudDemo)는 StageScene 이 실제 전투 값을 내보내기 시작하면서
// 제거했다. HUD 를 굴리는 것은 이제 씬이다 — mount / setHp / hurt / setProgress /
// notifyDrop / notify 를 직접 부른다.
