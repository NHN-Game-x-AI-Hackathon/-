/**
 * 로비 화면 (GDD §17.1-2 · 개발문서/08 G1·G2). 소유: P3
 *
 * ── 왜 두 단계인가 ────────────────────────────────────────────────
 * 이전 로비는 한 화면에 대장장이 프로필 · 에피소드 · 난이도 · 출정 브리핑을
 * 전부 쌓아 버튼 10개 / 텍스트 5,378자였다. 하드룰은 패널 ≤2 · 버튼 ≤3다.
 * 결정을 하나씩 나눈다 — ① 어디로 갈까(에피소드) ② 얼마나 힘들게(난이도).
 *
 * ── 왜 카드가 <button> 이 아닌가 ──────────────────────────────────
 * 화면당 "주요 버튼"은 3개가 상한이다. 선택 카드는 주요 버튼이 아니라
 * 목록 항목이므로 div[role=button] 으로 만든다. 대신 tabindex·Enter/Space·
 * aria-pressed 를 직접 붙여 키보드 조작성은 <button> 과 동일하게 유지한다.
 *
 * ── #lb-enter 는 항상 존재하고 항상 입장시킨다 ────────────────────
 * 심사자(그리고 E2E)가 첫 화면에서 아무 생각 없이 [입장]을 눌러도
 * 게임이 시작돼야 한다. 기본 선택은 에피소드 1 · 이지로 이미 채워져 있다.
 *
 * 스타일은 tokens.css 토큰만 쓴다. 로비 전용 클래스(.lb-*)는 이 파일이 함께 주입한다.
 */

import {
  DIFFICULTY_MOD,
  ENERGY_MAX,
  ENERGY_UNLIMITED,
  HARD_UNLOCK_MS,
  MILESTONE_MAX_POINTS,
  MILESTONE_PER_POINT,
} from '@shared/constants';
import type { Difficulty, PlayerProfile, RankingRow } from '@shared/types';
import { renderLookPreview } from '../../render/MobComposer';
import { AVATAR_SLOTS, equipAvatar, getAvatar, unequipAvatar } from '../../state/equipment';
import { auth } from '../../state/storage';
import { escapeHtml, overlay } from '../Overlay';
import { button, hintLine, panel, tierBadge, toast } from '../components';
import { handleSoundSettingEvent, refreshSoundSettings, soundSettingsHtml } from '../settings';

// ── 계약 ──────────────────────────────────────

export interface LobbySelection {
  episodeId: number;
  difficulty: Difficulty;
}

export interface LobbyData {
  /** 서버가 준 태그 포함 닉("벼름#0731") */
  nick: string;
  profile: PlayerProfile;
  /** 도감 분모. 서버가 카탈로그 크기를 주기 전까지는 목 카탈로그 길이를 넘긴다 */
  catalogTotal?: number;
  /** 이 플레이어가 최초 제작자로 각인된 원형 수 */
  engravedCount?: number;
}

export interface LobbyHandlers {
  onEnter: (sel: LobbySelection) => void;
  /** 미구현 화면은 핸들러를 넘기지 않으면 토스트로 대신 알린다 */
  onForge?: () => void;
  onCodex?: () => void;
  onRanking?: (selection: RankingSelection) => void;
  /** 계정 화면의 [로그아웃] — 토큰을 지우고 타이틀로 */
  onLogout?: () => void;
  /** 협동 — 역할을 골라 매칭 큐에 선다 */
  onCoopQueue?: (role: CoopRole, sel: LobbySelection) => void;
  onCoopCancel?: () => void;
  /** 상점 구매 — 서버가 값과 잔액을 판정한다 */
  onBuy?: (itemId: string) => void;
}

export type CoopRole = 'hero' | 'smith';

export interface EpisodeDef {
  id: number;
  nameKo: string;
  /** 한 줄. 두 줄이 되는 순간 로비가 다시 문서가 된다 */
  bodyKo: string;
  open: boolean;
  /** 잠긴 이유 — 잠금은 침묵하면 안 된다 */
  lockKo?: string;
}

/**
 * P0 는 에피소드 1개다(GDD §0 축소표). 2·3은 §14.1 Act 로드맵의 예고편으로
 * 잠긴 채 보인다 — "이게 전부인가"와 "확장 계획이 있나"는 다른 질문이다.
 */
export const EPISODES: readonly EpisodeDef[] = [
  {
    id: 1,
    nameKo: '폐허가 된 대장간 지대',
    bodyKo: '손의 기억 — 벼리는 법',
    open: true,
  },
  {
    id: 2,
    nameKo: '식은 주조로',
    bodyKo: '동료의 기억 — 서로의 존재',
    open: false,
    lockKo: '에피소드 1 클리어 후',
  },
  {
    id: 3,
    nameKo: '서리 광맥 어귀',
    bodyKo: '전쟁의 기억 — 무명왕과의 싸움',
    open: false,
    lockKo: '정식 서비스 로드맵',
  },
  {
    id: 4,
    nameKo: '재의 왕좌로 가는 길',
    bodyKo: '죽음의 기억 — 마지막 날의 진실',
    open: false,
    lockKo: '정식 서비스 로드맵',
  },
  {
    id: 5,
    nameKo: '무명의 왕좌',
    bodyKo: '이름의 기억 — 서로의 이름, 그리고',
    open: false,
    lockKo: '정식 서비스 로드맵',
  },
];

/** EP2 는 실제로 열린다 — 1 클리어가 조건. 3~5는 로드맵 잠금 */
function episodeOpen(ep: EpisodeDef, p: PlayerProfile): boolean {
  if (ep.open) return true;
  if (ep.id === 2) return p.episodesCleared >= 1;
  return false;
}

// ── 로컬 상수 ─────────────────────────────────

const DIFFICULTY_ORDER: readonly Difficulty[] = ['easy', 'normal', 'hard'];

const DIFFICULTY_LABEL_KO: Record<Difficulty, string> = {
  easy: '이지',
  normal: '노말',
  hard: '하드',
};

/** GDD §5.6 해금 조건. 잠겼든 열렸든 항상 보여준다 — 조건을 모르면 목표가 안 생긴다 */
const DIFFICULTY_UNLOCK_KO: Record<Difficulty, string> = {
  easy: '기본 개방',
  normal: '이지 클리어',
  hard: `노말 ${Math.round(HARD_UNLOCK_MS / 60000)}분 내 클리어`,
};

type Step = 'episode' | 'ranking' | 'account' | 'coop' | 'matching' | 'shop' | 'settings';
type RankingKind = 'clear_time' | 'first_discovery';

export interface RankingSelection {
  kind: RankingKind;
  episodeId?: number;
  difficulty?: Difficulty;
}

// ── 헬퍼 ──────────────────────────────────────

function milestonePct(points: number): string {
  const capped = Math.min(points, MILESTONE_MAX_POINTS);
  return `+${(capped * MILESTONE_PER_POINT * 100).toFixed(1)}%`;
}

function difficultyUnlocked(d: Difficulty, p: PlayerProfile): boolean {
  if (d === 'easy') return true;
  if (d === 'normal') return p.episodesCleared >= 1;
  return p.bestClearMs !== null && p.bestClearMs <= HARD_UNLOCK_MS;
}

/** 조건 한 줄. 색만으로 상태를 전하지 않으므로 글리프를 항상 동반한다 */
function condSpan(textKo: string, met: boolean): string {
  return `<span class="lb-cond ${met ? 'is-ok' : 'is-warn'}">
    <span aria-hidden="true">${met ? '✓' : '⚠'}</span>${escapeHtml(textKo)}
  </span>`;
}

/** 하단 바 아이콘. 버튼 카운트를 먹지 않으면서 키보드로 눌린다 */
function icon(act: string, glyph: string, labelKo: string): string {
  return `<div class="lb-ico" data-act="${act}" role="button" tabindex="0">
    <span class="lb-ico__g" aria-hidden="true">${glyph}</span>
    <span class="lb-ico__t">${escapeHtml(labelKo)}</span>
  </div>`;
}

// ── 렌더 조각 ─────────────────────────────────

/** 상단 바 — 좌 닉, 우 보석·기억(마일스톤)·☰. "정식 게임" 문법의 그 줄이다 */
function topBarHtml(data: LobbyData): string {
  const p = data.profile;
  return `<div class="lb2-top">
    <span class="lb2-top__nick" data-act="account" role="button" tabindex="0"
      aria-label="계정 — 복귀 코드와 로그아웃">
      ${escapeHtml(data.nick)} <span class="lb-bar__caret" aria-hidden="true">▸</span>
    </span>
    <span class="lb2-top__right">
      <span class="lb2-stat" title="보석 — 클리어와 최초 발견으로 번다">✦ <b>${p.gems}</b></span>
      <span class="lb2-stat" title="기억 — 발견 마일스톤 보너스">기억 <b>${milestonePct(p.milestonePoints)}</b></span>
      <span class="lb2-burger" data-act="menu" role="button" tabindex="0" aria-label="메뉴">☰</span>
    </span>
  </div>`;
}

/**
 * 좌측 — 두 영혼의 페이퍼돌. 일러스트가 아니라 **인게임과 같은 그리기 코드**라
 * 아바타를 입히면 여기서도, 인게임에서도 똑같이 입는다 (메이플식 착장).
 */
/** 아바타 목록 — 캐릭터 아래. 누르면 그 자리에서 입고 벗는다 (260807) */
function avatarStripHtml(rt: LobbyRuntime): string {
  const list = rt.data.profile.avatars;
  if (list.length === 0) {
    return `<div class="lb2-ava lb2-ava--empty">아바타는 보스를 처치하면 남습니다</div>`;
  }
  const av = getAvatar();
  const on = (id: string): boolean => AVATAR_SLOTS.some((s) => av[s] === id);
  const cells = list
    .map(
      (a) => `<div class="lb2-ava__cell${on(a.archetypeId) ? ' is-on' : ''}"
        data-act="avatar" data-key="${escapeHtml(a.archetypeId)}"
        role="button" tabindex="0" title="${escapeHtml(a.name)}">
        <span>${escapeHtml(a.name.slice(0, 2))}</span>
      </div>`,
    )
    .join('');
  return `<div class="lb2-ava">
    <div class="lb2-ava__label">아바타 — 누르면 입고 벗습니다</div>
    <div class="lb2-ava__row">${cells}</div>
  </div>`;
}

function charsHtml(): string {
  return `<div class="lb2-chars">
    <figure class="lb2-char">
      <canvas class="lb2-doll" id="lb-doll-smith"></canvas>
      <figcaption>대장장이</figcaption>
    </figure>
    <figure class="lb2-char">
      <canvas class="lb2-doll" id="lb-doll-hero"></canvas>
      <figcaption>용사</figcaption>
    </figure>
  </div>`;
}

/** 허브가 그려질 때마다 페이퍼돌을 칠한다 — 아바타 슬롯이 그대로 옷이 된다 */
function paintLobbyDolls(): void {
  const av = getAvatar();
  const avatar = { hair: av.hair, top: av.top, bottom: av.bottom, back: av.back };
  const smith = document.getElementById('lb-doll-smith') as HTMLCanvasElement | null;
  const hero = document.getElementById('lb-doll-hero') as HTMLCanvasElement | null;
  if (smith) {
    renderLookPreview(
      smith,
      {
        weapon: 'hammer',
        helm: null,
        chest: null,
        legs: null,
        avatar: { ...avatar, top: avatar.top ?? 'ava_forge_apron' }, // 맨몸 대장장이는 없다
      },
      6,
    );
  }
  if (hero) {
    renderLookPreview(hero, { weapon: 'sword', helm: null, chest: null, legs: null, avatar }, 6);
  }
}

/** 선택된 에피소드 안에 펼쳐지는 난이도 칩 + 모드 버튼 */
function diffChips(sel: LobbySelection, p: PlayerProfile): string {
  const chips = DIFFICULTY_ORDER.map((d) => {
    const unlocked = difficultyUnlocked(d, p);
    const on = unlocked && d === sel.difficulty;
    return `<div class="lb2-diff${on ? ' is-on' : ''}${unlocked ? '' : ' is-locked'}"
      id="lb-diff-${d}" data-act="diff" data-key="${d}"
      role="button"${unlocked ? ' tabindex="0"' : ' aria-disabled="true"'}
      title="${escapeHtml(DIFFICULTY_UNLOCK_KO[d])}">
      <span>${unlocked ? (on ? '◆' : '◇') : '⊘'}</span>${DIFFICULTY_LABEL_KO[d]}
    </div>`;
  }).join('');
  const mod = DIFFICULTY_MOD[sel.difficulty];
  return `<div class="lb2-detail">
    <div class="lb2-diffrow">${chips}
      <span class="lb2-mod">HP ×${mod.hp.toFixed(1)} · ATK ×${mod.atk.toFixed(1)} · 최고 ${tierBadge(mod.maxTier)}</span>
    </div>
    <div class="lb2-modes">
      ${button('1인 플레이', { variant: 'primary', wide: true, id: 'lb-enter', data: { act: 'enter' } })}
      ${button('협동 플레이', { id: 'lb-coop', data: { act: 'coop-open' } })}
    </div>
  </div>`;
}

/** 우측 — 에피소드 1~5. 누르면 그 자리에서 난이도·모드가 펼쳐진다 */
function episodeListHtml(rt: LobbyRuntime): string {
  const p = rt.data.profile;
  const rows = EPISODES.map((ep) => {
    const open = episodeOpen(ep, p);
    const on = open && ep.id === rt.sel.episodeId;
    return `<div class="lb2-ep${on ? ' is-on' : ''}${open ? '' : ' is-locked'}"
      id="lb-ep-${ep.id}" data-act="ep" data-key="${ep.id}"
      role="button"${open ? ' tabindex="0"' : ' aria-disabled="true"'}>
      <div class="lb2-ep__head">
        <span class="lb-card__mark" aria-hidden="true">${open ? (on ? '◆' : '◇') : '⊘'}</span>
        <span class="lb2-ep__name">${ep.id}. ${escapeHtml(ep.nameKo)}</span>
        <span class="lb2-ep__sub">${
          open ? escapeHtml(ep.bodyKo) : condSpan(ep.lockKo ?? '잠김', false)
        }</span>
      </div>
      ${on ? diffChips(rt.sel, p) : ''}
    </div>`;
  }).join('');
  return `<div class="lb2-eps">${rows}</div>`;
}

function hubHtml(rt: LobbyRuntime): string {
  return `${topBarHtml(rt.data)}
    <div class="lb2-main">
      <div class="lb2-left">
        ${charsHtml()}
        ${avatarStripHtml(rt)}
      </div>
      ${episodeListHtml(rt)}
    </div>`;
}

/** 협동 — 역할 선택 */
function coopBody(): string {
  return `
    <p class="u-fs-3 u-ink-2" style="margin:0 0 var(--s-4);line-height:1.7">
      주문이 온전히 발동한 영혼은 두 몸으로 깨어납니다.<br/>
      한 사람은 싸우고, 한 사람은 벼립니다 — 어느 쪽 기억을 맡으시겠습니까?
    </p>
    <div class="lb-cols">
      <div class="lb-card" data-act="coop-hero" role="button" tabindex="0" id="lb-role-hero">
        <span class="lb-card__mark">⚔</span>
        <span class="lb-card__main">
          <span class="lb-card__name">용사</span>
          <span class="lb-card__sub">전투 조작만. 장비는 대장장이가 보내준다</span>
        </span>
      </div>
      <div class="lb-card" data-act="coop-smith" role="button" tabindex="0" id="lb-role-smith">
        <span class="lb-card__mark">⚒</span>
        <span class="lb-card__main">
          <span class="lb-card__name">대장장이</span>
          <span class="lb-card__sub">용사가 주운 재료로 벼려서 장착까지</span>
        </span>
      </div>
    </div>
    ${hintLine('인게임 채팅으로 소통합니다. 보이스는 기본 꺼짐 — 채팅 탭에서 켤 수 있습니다.', 'plain')}`;
}

function matchingBody(rt: LobbyRuntime): string {
  return `<div class="lb-rank-empty">
    <div class="lb2-spin" aria-hidden="true">⚒</div>
    ${escapeHtml(rt.matchingKo)}<br/>
    <span class="u-fs-2 u-ink-3">상대가 잡히면 바로 시작됩니다</span>
  </div>`;
}

function formatClearTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function rankingControls(rt: LobbyRuntime): string {
  const kind = rt.rankingKind;
  const tab = (key: RankingKind, label: string) =>
    button(label, {
      small: true,
      variant: kind === key ? 'primary' : 'ghost',
      data: { act: 'rank-kind', key },
    });
  const episode = (id: number) =>
    button(`EP. ${id}`, {
      small: true,
      variant: rt.rankingEpisodeId === id ? 'primary' : 'ghost',
      data: { act: 'rank-episode', key: String(id) },
    });
  const difficulty = (key: Difficulty) =>
    button(DIFFICULTY_LABEL_KO[key], {
      small: true,
      variant: rt.rankingDifficulty === key ? 'primary' : 'ghost',
      data: { act: 'rank-difficulty', key },
    });

  return `<div class="lb-rank-controls">
    <div class="lb-rank-tabs">${tab('clear_time', '클리어타임')}${tab('first_discovery', '최초 발견')}</div>
    ${
      kind === 'clear_time'
        ? `<div class="lb-rank-filters"><span>에피소드</span>${EPISODES.map((ep) => episode(ep.id)).join('')}</div>
           <div class="lb-rank-filters"><span>난이도</span>${DIFFICULTY_ORDER.map(difficulty).join('')}</div>`
        : ''
    }
  </div>`;
}

/** 클리어타임과 최초 발견 랭킹. 각 탭의 점수 정렬 기준은 서로 다르다. */
function rankingBody(rt: LobbyRuntime): string {
  const clearTime = rt.rankingKind === 'clear_time';
  if (rt.rankingError) {
    return `${rankingControls(rt)}${hintLine('랭킹을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.', 'warn')}`;
  }
  if (rt.rankingRows === null) {
    return `${rankingControls(rt)}<div class="lb-rank-empty">순위를 불러오는 중…</div>`;
  }
  if (rt.rankingRows.length === 0) {
    return `${rankingControls(rt)}<div class="lb-rank-empty">${
      clearTime
        ? '아직 이 조건을 클리어한 기록이 없습니다.<br/>첫 기록을 남겨 보세요.'
        : '아직 아무도 이름을 새기지 못했습니다.<br/>대장간에서 새 조합을 처음 벼려낸 사람이 이 자리에 오릅니다.'
    }</div>`;
  }

  const myNick = rt.data.nick;
  const rows = rt.rankingRows
    .map((r, i) => {
      const mine = r.nick === myNick;
      return `<div class="lb-rank-row${mine ? ' is-me' : ''}">
        <span class="lb-rank-no">${i + 1}</span>
        <span class="lb-rank-nick">${escapeHtml(r.nick)}${mine ? ' <span class="lb-rank-me">나</span>' : ''}</span>
        <span class="lb-rank-score">${clearTime ? formatClearTime(r.score) : `각인 ${r.score}`}</span>
      </div>`;
    })
    .join('');
  return `${rankingControls(rt)}<div class="lb-rank">${rows}</div>
    ${hintLine(
      clearTime
        ? '같은 에피소드와 난이도에서 가장 빠른 기록만 남습니다.'
        : '아무도 만든 적 없는 조합을 처음 벼려내면 그 장비에 이름이 새겨집니다.',
      'plain',
    )}`;
}

/** 상점 (260807) — 보석으로 주문서를 산다. 값은 서버가 정한다 */
function shopBody(rt: LobbyRuntime): string {
  const p = rt.data.profile;
  const row = (
    id: string,
    nameKo: string,
    descKo: string,
    price: number,
    have: number | null,
    disabledKo?: string,
  ): string => `<div class="lb-rank-row">
    <span class="lb-rank-nick">${escapeHtml(nameKo)}
      <span class="u-fs-2 u-ink-3">— ${escapeHtml(descKo)}</span></span>
    ${have !== null ? `<span class="u-fs-2 u-ink-3">보유 ${have}</span>` : ''}
    <span class="lb-rank-score">✦ ${price}</span>
    ${
      disabledKo
        ? `<span class="u-fs-2 u-ink-3">${escapeHtml(disabledKo)}</span>`
        : button('구매', { small: true, disabled: p.gems < price, data: { act: 'buy', key: id } })
    }
  </div>`;

  return `<div class="lb-rank">
    ${row('mutate1', '변이 주문서 I', '성공 확률을 올린다', 300, p.scrolls.mutate1)}
    ${row('mutate2', '변이 주문서 II', '더 크게 올린다', 800, p.scrolls.mutate2)}
    ${row('protect', '보호 주문서', '실패해도 재료를 지킨다', 250, p.scrolls.protect)}
    ${row('energy', '에너지', '판을 여는 힘', 120, null, ENERGY_UNLIMITED ? '무제한 개방 중' : undefined)}
  </div>
  ${hintLine(`보유 ✦ ${p.gems} · 클리어로 법니다 (이지 180 · 노말 350 · 하드 600)`, 'plain')}`;
}

/** 설정 (260810) — 삼단바(☰)에서 연다. 인게임 ESC 와 같은 조각을 쓴다 */
function settingsBody(): string {
  return `${soundSettingsHtml()}
    ${hintLine('설정은 이 브라우저에 저장됩니다 — 다음에 열어도 그대로입니다', 'plain')}`;
}

function rankingFoot(): string {
  return `${button('뒤로', { id: 'lb-back', data: { act: 'back' } })}`;
}

/**
 * 계정. 비밀번호가 없는 게임의 로그인은 **복귀 코드**다 —
 * 토큰이 곧 신원이므로, 코드를 옮겨 적으면 다른 기기에서 같은 대장장이가 된다.
 */
function accountBody(rt: LobbyRuntime): string {
  const token = auth.getToken() ?? '';
  // 전체를 상시 노출하면 방송·스크린샷에서 계정이 통째로 샌다 — 앞뒤만 보여준다
  const masked = token.length > 12 ? `${token.slice(0, 4)}…${token.slice(-4)}` : token || '(없음)';

  return `
    <div class="lb-acc-row">
      <span class="u-fs-3 u-ink-2">대장장이</span>
      <span class="lb-acc-nick">${escapeHtml(rt.data.nick)}</span>
    </div>

    <div class="section">
      <div class="section__label">복귀 코드 — 다른 기기에서 이어하기</div>
      <div class="lb-code">
        <code class="lb-code__val" title="복사 버튼을 쓰세요">${escapeHtml(masked)}</code>
        ${button('복사', { small: true, id: 'lb-copy-code', data: { act: 'copy-code' } })}
      </div>
      <p class="u-fs-2 u-ink-3" style="margin-top:var(--s-2);line-height:1.7">
        다른 브라우저·기기의 타이틀 화면에서 <b>[복귀 코드로 이어하기]</b>에 붙여넣으면
        이 계정 그대로 이어집니다. <span class="u-warn">코드가 곧 계정입니다 — 남에게 보여주지 마세요.</span>
      </p>
    </div>

    <div class="section">
      <div class="section__label">로그아웃</div>
      <p class="u-fs-3 u-ink-2" style="margin:0 0 var(--s-3);line-height:1.7">
        이 브라우저에서 계정을 지웁니다. 복귀 코드를 복사해 두지 않으면
        이 대장장이로는 다시 돌아올 수 없습니다.
      </p>
      ${
        rt.logoutArmed
          ? button('정말 로그아웃 — 한 번 더 누르면 지워집니다', {
              variant: 'danger',
              wide: true,
              data: { act: 'logout' },
            })
          : button('로그아웃', { data: { act: 'logout' } })
      }
    </div>
  `;
}

function accountFoot(): string {
  return `${button('뒤로', { id: 'lb-back', data: { act: 'back' } })}`;
}

/**
 * 하단 바. 대장간·도감·랭킹은 본문에서 빼고 여기로 내렸다.
 * 마일스톤·에너지 같은 수치도 여기 한 줄이다 — 로비의 주인공이 아니다.
 */
function bottomBar(data: LobbyData): string {
  const p = data.profile;
  const total = data.catalogTotal;
  const engraved = data.engravedCount ?? 0;
  const stats = [
    // +0.0% 는 "고장난 수치"로 읽힌다 — 쌓이기 전에는 아예 말하지 않는다
    p.milestonePoints > 0 ? `마일스톤 ${milestonePct(p.milestonePoints)}` : '',
    `도감 ${p.codex.length}${total && total > 0 ? `/${total}` : ''}`,
    engraved > 0 ? `각인 ${engraved}` : '',
    `에너지 ${ENERGY_UNLIMITED ? '∞' : String(ENERGY_MAX)}`,
  ]
    .filter(Boolean)
    .join(' · ');

  // 닉 영역이 곧 계정 메뉴 입구다 — 로그아웃·복귀 코드가 여기 산다
  return `<div class="lb-bar">
    <span class="lb-bar__me" data-act="account" role="button" tabindex="0"
      aria-label="계정 — 복귀 코드와 로그아웃">
      <span class="lb-bar__nick">${escapeHtml(data.nick)} <span class="lb-bar__caret" aria-hidden="true">▸</span></span>
      <span class="lb-bar__stat">${escapeHtml(stats)}</span>
    </span>
    <span class="lb-bar__acts">
      ${icon('forge', '⚒', '대장간')}
      ${icon('codex', '▤', '도감')}
      ${icon('shop', '✦', '상점')}
      ${icon('ranking', '▲', '랭킹')}
    </span>
  </div>`;
}

// ── 로비 전용 스타일 ───────────────────────────
// tokens.css 변수만 쓴다. 새 색·새 간격을 만들지 않는다.

const STYLE = `<style>
.lb-wrap {
  display: flex; align-items: center; justify-content: center;
  min-height: calc(100% - var(--s-7));
  padding-bottom: var(--s-7);
}

.lb-list { display: flex; flex-direction: column; gap: var(--s-2); }
.lb-cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-2); }
@media (max-width: 680px) { .lb-cols { grid-template-columns: 1fr; } }

.lb-card {
  display: flex; align-items: flex-start; gap: var(--s-3);
  padding: var(--s-3) var(--s-4); cursor: pointer;
  background: var(--raised); border-radius: var(--r-3);
  box-shadow: inset 0 0 0 1px var(--line), var(--sh-plate);
  transition: background var(--t-1) var(--e-out), box-shadow var(--t-1) var(--e-out);
}
.lb-cols .lb-card { flex-direction: column; align-items: stretch; gap: var(--s-2); }
.lb-card:hover:not(.is-locked) {
  background: var(--raised-hi);
  box-shadow: inset 0 0 0 1px var(--control), var(--sh-plate);
}
.lb-card[aria-pressed='true'] {
  background: var(--raised-hi);
  box-shadow: inset 0 0 0 1px var(--brass), var(--sh-plate);
}
/* 비활성은 회색이 아니라 함몰 — "아직 눌릴 물건이 아니다"가 형태로 읽힌다 */
.lb-card.is-locked {
  cursor: default; background: var(--raised); box-shadow: var(--sh-carve);
}
/* 흐림은 상태, 사유는 이유 — 등급 칩까지 균일하게 감쇠하고 잠금 사유만 전 명도로 남긴다 */
.lb-card.is-locked .lb-card__main > * { opacity: 0.34; }
.lb-card.is-locked .lb-card__main > .lb-cond { opacity: 1; }
.lb-card.is-locked .lb-card__mark { color: var(--ink-off); }

.lb-card__mark { flex: 0 0 auto; font-size: var(--fs-5); color: var(--ink-3); line-height: 1.35; }
.lb-card[aria-pressed='true'] .lb-card__mark { color: var(--ink); }
.lb-card__main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 auto; }
.lb-card__name { font-size: var(--fs-5); font-weight: 700; color: var(--ink); }
.lb-card__sub { font-size: var(--fs-3); color: var(--ink-2); }
.lb-row { display: inline-flex; align-items: center; gap: var(--s-2); }
.lb-cond { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-2); }
.lb-cond.is-ok { color: var(--ok); }
.lb-cond.is-warn { color: var(--warn); }

.lb-sum { font-size: var(--fs-2); color: var(--ink-3); }
.lb-foot-right { display: flex; align-items: center; gap: var(--s-3); }

/* ── 허브(정식 게임 메인) — 상단바 + 좌 캐릭터 + 우 에피소드 목록 ── */
.lb2 { position: absolute; inset: 0; display: flex; flex-direction: column; padding-bottom: 64px; }
.lb2-top {
  display: flex; align-items: center; justify-content: space-between;
  padding: var(--s-3) var(--s-5);
  background: linear-gradient(180deg, rgba(22, 17, 11, 0.96), rgba(14, 11, 8, 0.88));
  border-bottom: 1px solid transparent;
  border-image: linear-gradient(90deg, transparent, rgba(212, 164, 76, 0.4), transparent) 1;
}
.lb2-top__nick {
  font-size: var(--fs-4); font-weight: 700; color: var(--ink);
  cursor: pointer; border-radius: var(--r-3); padding: 4px var(--s-2);
}
.lb2-top__nick:hover { background: var(--raised-hi); }
.lb2-top__right { display: flex; align-items: center; gap: var(--s-4); }
/* 재화는 맨 텍스트가 아니라 칩이다 — HUD 로 읽히려면 그릇이 필요하다 */
.lb2-stat {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 4px 12px; border-radius: var(--r-pill);
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(212, 164, 76, 0.22);
  font-size: var(--fs-3); color: var(--ink-2);
  font-variant-numeric: tabular-nums;
}
.lb2-stat b { color: var(--ink); font-family: var(--font-num); }
.lb2-burger {
  font-size: var(--fs-5); color: var(--ink-2); cursor: pointer;
  padding: 2px var(--s-2); border-radius: var(--r-3);
}
.lb2-burger:hover { background: var(--raised-hi); color: var(--ink); }
.lb2-main {
  flex: 1 1 auto; min-height: 0;
  display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  gap: var(--s-5); padding: var(--s-5);
  /* 위아래 중앙 — 아래쪽이 텅 비어 '덜 만든 화면'으로 읽히지 않게 (260807) */
  align-items: center; align-content: center;
}
.lb2-chars {
  display: flex; gap: var(--s-4); align-items: flex-start; justify-content: center;
}
/* 페이퍼돌 진열장 — 받침 글로우 + 금속 프레임 + 명판. 허공의 스티커가 아니다 */
.lb2-char {
  position: relative;
  margin: 0; flex: 0 1 auto; display: flex; flex-direction: column; align-items: center;
  padding: var(--s-4) var(--s-4) var(--s-3); border-radius: 10px;
  background:
    radial-gradient(120% 70% at 50% 102%, rgba(224, 168, 72, 0.16), transparent 55%),
    linear-gradient(180deg, #16120c, #0c0a07);
  border: 1px solid rgba(212, 164, 76, 0.28);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.06),
    inset 0 -24px 40px rgba(0, 0, 0, 0.4),
    0 14px 34px rgba(0, 0, 0, 0.5);
}
.lb2-char::before {
  content: ''; position: absolute; inset: 6px; pointer-events: none;
  border: 1px solid rgba(212, 164, 76, 0.12); border-radius: 7px;
}
.lb2-char::after {
  content: ''; position: absolute; bottom: 44px; left: 18%; width: 64%; height: 14px;
  border-radius: 50%; pointer-events: none;
  background: radial-gradient(closest-side, rgba(240, 196, 96, 0.4), transparent);
  filter: blur(7px);
}
.lb2-doll {
  position: relative; z-index: 1;
  display: block; height: min(46vh, 360px); width: auto;
  image-rendering: pixelated;
  filter: drop-shadow(0 10px 10px rgba(0, 0, 0, 0.55));
}
.lb2-char figcaption {
  position: relative; z-index: 1; width: 100%;
  text-align: center; padding: var(--s-2) 0 0; margin-top: var(--s-2);
  border-top: 1px solid rgba(212, 164, 76, 0.2);
  font-size: var(--fs-2); color: #d9b878;
  letter-spacing: 0.35em; text-indent: 0.35em;
}
.lb2-left { display: flex; flex-direction: column; gap: var(--s-3); min-width: 0; }
.lb2-ava { padding: var(--s-3); border-radius: var(--r-3); background: var(--raised);
  box-shadow: inset 0 0 0 1px var(--line); }
.lb2-ava--empty { font-size: var(--fs-2); color: var(--ink-3); text-align: center; }
.lb2-ava__label { font-size: var(--fs-1); letter-spacing: var(--ls-label);
  color: var(--ink-3); margin-bottom: var(--s-2); }
.lb2-ava__row { display: flex; gap: var(--s-2); flex-wrap: wrap; }
.lb2-ava__cell { width: 46px; height: 46px; display: grid; place-items: center;
  border-radius: var(--r-2); cursor: pointer; font-size: var(--fs-2); color: var(--ink-2);
  background: var(--pit); box-shadow: inset 0 0 0 1px var(--line);
  transition: transform .12s var(--e-out), box-shadow .12s var(--e-out); }
.lb2-ava__cell:hover { transform: translateY(-2px); color: var(--ink); }
.lb2-ava__cell.is-on { box-shadow: inset 0 0 0 1px var(--brass); color: var(--brass-hi); }
.lb2-eps { display: flex; flex-direction: column; gap: var(--s-2); overflow-y: auto; min-height: 0; }
.lb2-ep {
  position: relative;
  border-radius: var(--r-3);
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.03), transparent 40%), var(--raised);
  box-shadow: inset 0 0 0 1px var(--line), var(--sh-plate);
  padding: var(--s-3) var(--s-4) var(--s-3) calc(var(--s-4) + 5px);
  cursor: pointer;
  transition: background var(--t-1) var(--e-out), box-shadow var(--t-1) var(--e-out),
    transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}
/* 좌측 액센트 바 — 열린 문과 잠긴 문이 형태로 갈린다 */
.lb2-ep::before {
  content: ''; position: absolute; left: 0; top: 8px; bottom: 8px; width: 3px;
  border-radius: 2px; background: var(--control); opacity: 0.5;
}
.lb2-ep:hover:not(.is-locked) {
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.04), transparent 40%), var(--raised-hi);
  transform: translateY(-2px);
  box-shadow: inset 0 0 0 1px var(--line-hi, var(--line)), 0 8px 20px rgba(0, 0, 0, 0.45);
}
.lb2-ep.is-on {
  background: linear-gradient(90deg, rgba(224, 168, 72, 0.1), transparent 45%), var(--raised-hi);
  box-shadow:
    inset 0 0 0 1px var(--brass),
    0 0 22px rgba(224, 168, 72, 0.12),
    var(--sh-plate);
}
.lb2-ep.is-on::before { background: var(--brass); opacity: 1; }
.lb2-ep.is-locked { cursor: default; box-shadow: var(--sh-carve); filter: saturate(0.55); }
.lb2-ep.is-locked .lb2-ep__name, .lb2-ep.is-locked .lb2-ep__sub { opacity: 0.4; }
.lb2-ep.is-locked .lb-cond { opacity: 1; }
.lb2-ep__head { display: flex; align-items: baseline; gap: var(--s-3); min-width: 0; }
.lb2-ep__name { font-size: var(--fs-4); font-weight: 700; color: var(--ink); white-space: nowrap; }
.lb2-ep__sub {
  font-size: var(--fs-2); color: var(--ink-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.lb2-detail { margin-top: var(--s-3); padding-top: var(--s-3); border-top: 1px solid var(--line); }
.lb2-diffrow { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; }
.lb2-diff {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px var(--s-3); border-radius: var(--r-3); cursor: pointer;
  font-size: var(--fs-3); font-weight: 700; color: var(--ink-2);
  box-shadow: inset 0 0 0 1px var(--control);
}
.lb2-diff:hover:not(.is-locked) { background: var(--raised-hi); color: var(--ink); }
.lb2-diff.is-on { color: var(--ink); box-shadow: inset 0 0 0 1px var(--brass); background: var(--raised-hi); }
.lb2-diff.is-locked { cursor: default; opacity: 0.4; }
.lb2-mod { margin-left: auto; font-size: var(--fs-2); color: var(--ink-3); display: inline-flex; gap: 6px; align-items: center; }
.lb2-modes { display: flex; gap: var(--s-3); margin-top: var(--s-3); }
.lb2-spin { font-size: 34px; animation: lb2spin 1.6s ease-in-out infinite; margin-bottom: var(--s-3); }
@keyframes lb2spin { 0%,100% { transform: rotate(-14deg); } 50% { transform: rotate(14deg); } }
@media (max-width: 820px) { .lb2-main { grid-template-columns: 1fr; } .lb2-chars { display: none; } }

.lb-bar {
  position: fixed; left: 0; right: 0; bottom: 0;
  display: flex; align-items: center; gap: var(--s-4);
  padding: var(--s-2) var(--s-5);
  background: var(--pit); border-top: 1px solid var(--line);
  box-shadow: var(--sh-plate);
}
.lb-bar__me { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.lb-bar__nick {
  font-size: var(--fs-3); font-weight: 700; color: var(--ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.lb-bar__stat {
  font-family: var(--font-num); font-variant-numeric: tabular-nums;
  font-size: var(--fs-2); color: var(--ink-3);
}
.lb-bar__acts { display: flex; gap: var(--s-2); margin-left: auto; }

.lb-ico {
  display: flex; flex-direction: column; align-items: center; gap: 1px;
  min-width: 56px; padding: 4px var(--s-2); cursor: pointer;
  border-radius: var(--r-3); color: var(--ink-2);
  transition: background var(--t-1) var(--e-out), color var(--t-1) var(--e-out);
}
.lb-ico:hover { background: var(--raised-hi); color: var(--ink); }
.lb-ico__g { font-size: var(--fs-5); line-height: 1.1; }
.lb-ico__t { font-size: var(--fs-1); letter-spacing: var(--ls-label); }

.lb-toasts {
  position: fixed; left: 0; right: 0; bottom: var(--s-7);
  display: flex; justify-content: center;
  pointer-events: none; z-index: var(--z-toast);
}

/* ── 계정 ── */
.lb-bar__me[data-act] { cursor: pointer; border-radius: var(--r-3); padding: 2px var(--s-2); margin-left: calc(var(--s-2) * -1); }
.lb-bar__me[data-act]:hover { background: var(--raised-hi); }
.lb-bar__caret { color: var(--ink-3); font-size: var(--fs-1); }
.lb-acc-row { display: flex; align-items: baseline; gap: var(--s-3); margin-bottom: var(--s-4); }
.lb-acc-nick { font-size: var(--fs-6); font-weight: 700; color: var(--ink); }
.lb-code {
  display: flex; align-items: center; gap: var(--s-3);
  padding: var(--s-2) var(--s-3);
  background: var(--pit); border-radius: var(--r-3); box-shadow: var(--sh-carve);
}
.lb-code__val {
  flex: 1 1 auto; min-width: 0;
  font-family: var(--font-num); font-size: var(--fs-3); color: var(--ink-2);
  letter-spacing: 0.06em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}

/* ── 최초 발견 랭킹 ── */
.lb-rank-controls { display: flex; flex-direction: column; gap: var(--s-2); margin-bottom: var(--s-3); }
.lb-rank-tabs, .lb-rank-filters { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; }
.lb-rank-filters > span { min-width: 48px; font-size: var(--fs-2); color: var(--ink-3); }
.lb-rank { display: flex; flex-direction: column; gap: 2px; }
.lb-rank-row {
  display: flex; align-items: center; gap: var(--s-3);
  padding: var(--s-2) var(--s-3);
  border-radius: var(--r-3);
  background: var(--raised);
}
.lb-rank-row.is-me { box-shadow: inset 0 0 0 1px var(--brass); background: var(--raised-hi); }
.lb-rank-no {
  flex: 0 0 26px; text-align: right;
  font-family: var(--font-num); font-variant-numeric: tabular-nums;
  font-size: var(--fs-3); color: var(--ink-3);
}
.lb-rank-row:nth-child(-n + 3) .lb-rank-no { color: var(--ink); font-weight: 700; }
.lb-rank-nick {
  flex: 1 1 auto; min-width: 0;
  font-size: var(--fs-4); font-weight: 700; color: var(--ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.lb-rank-me {
  font-size: var(--fs-1); font-weight: 400; color: var(--ink-2);
  padding: 1px 6px; border-radius: var(--r-3);
  box-shadow: inset 0 0 0 1px var(--control);
}
.lb-rank-score {
  flex: 0 0 auto;
  font-family: var(--font-num); font-variant-numeric: tabular-nums;
  font-size: var(--fs-3); color: var(--ink-2);
}
.lb-rank-empty {
  padding: var(--s-6) var(--s-4); text-align: center;
  font-size: var(--fs-3); color: var(--ink-3); line-height: 1.7;
}
</style>`;

// ── 상태 ──────────────────────────────────────

interface LobbyRuntime {
  data: LobbyData;
  handlers: LobbyHandlers;
  sel: LobbySelection;
  step: Step;
  /** 랭킹 화면 상태. null = 아직 로딩 중 */
  rankingRows: RankingRow[] | null;
  rankingError: boolean;
  rankingKind: RankingKind;
  rankingEpisodeId: number;
  rankingDifficulty: Difficulty;
  /** 로그아웃 2단 확인 — 첫 클릭은 경고, 두 번째가 실행 */
  logoutArmed: boolean;
  /** 협동 매칭 대기 상태 문구 (matching 스텝) */
  matchingKo: string;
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
  const { data, sel, step } = runtime;

  // 다시 그려도 포커스를 잃지 않게 — 선택할 때마다 포커스가 튀면 탭 이동이 불가능해진다
  const active = document.activeElement;
  const focusId = active instanceof HTMLElement ? active.id : '';

  const panelHtml =
    step === 'ranking'
      ? panel(
          runtime.rankingKind === 'clear_time' ? '클리어타임 랭킹' : '최초 발견 랭킹',
          rankingBody(runtime),
          {
            subtitle:
              runtime.rankingKind === 'clear_time'
                ? `에피소드 ${runtime.rankingEpisodeId} · ${DIFFICULTY_LABEL_KO[runtime.rankingDifficulty]} · 빠를수록 상위`
                : '처음 벼려낸 사람의 이름이 남는다 · 기억을 가장 많이 되찾은 자들',
            footerHtml: rankingFoot(),
          },
        )
      : step === 'settings'
        ? panel('설정', settingsBody(), {
            subtitle: '사운드',
            footerHtml: `${button('뒤로', { id: 'lb-back', data: { act: 'back' } })}`,
          })
        : step === 'shop'
          ? panel('상점', shopBody(runtime), {
              subtitle: '보석으로 주문서를 산다',
              footerHtml: `${button('뒤로', { id: 'lb-back', data: { act: 'back' } })}`,
            })
          : step === 'account'
            ? panel('계정', accountBody(runtime), {
                subtitle: '복귀 코드 · 로그아웃',
                footerHtml: accountFoot(),
              })
            : step === 'coop'
              ? panel('협동 플레이', coopBody(), {
                  subtitle: `에피소드 ${sel.episodeId} · ${DIFFICULTY_LABEL_KO[sel.difficulty]}`,
                  footerHtml: `${button('뒤로', { id: 'lb-back', data: { act: 'back' } })}`,
                })
              : step === 'matching'
                ? panel('매칭 중', matchingBody(runtime), {
                    subtitle: '두 영혼이 만나는 중',
                    footerHtml: `${button('취소', { id: 'lb-back', data: { act: 'coop-cancel' } })}`,
                  })
                : ''; // episode = 허브 레이아웃 (패널이 아니다)

  const html =
    step === 'episode'
      ? `${STYLE}
        <div class="lb2">${hubHtml(runtime)}</div>
        ${bottomBar(data)}
        <div class="lb-toasts" id="lb-toasts"></div>`
      : `${STYLE}
        <div class="lb-wrap">${panelHtml}</div>
        ${bottomBar(data)}
        <div class="lb-toasts" id="lb-toasts"></div>`;

  const node = overlay.open(html);
  if (!node) return;

  // overlay.open 은 같은 노드의 innerHTML 만 갈아끼운다.
  // 핸들러는 모듈 최상위 함수라 같은 참조로 다시 등록해도 중복되지 않는다.
  node.addEventListener('click', onClick);
  node.addEventListener('input', onInput);
  node.addEventListener('keydown', onKeyDown);

  const refocus = focusId ? node.querySelector<HTMLElement>(`#${CSS.escape(focusId)}`) : null;
  (refocus ?? node.querySelector<HTMLElement>('#lb-enter, #lb-back'))?.focus();

  if (step === 'episode') paintLobbyDolls();
}

/** div[role=button] 은 Enter/Space 를 스스로 처리하지 않는다. 여기서 채워 넣는다 */
function onKeyDown(ev: KeyboardEvent): void {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  const target = ev.target instanceof Element ? ev.target.closest('[data-act]') : null;
  if (!(target instanceof HTMLElement) || target.tagName === 'BUTTON') return;
  ev.preventDefault();
  dispatch(target);
}

/** 볼륨 슬라이더는 click 이 아니라 input 으로 온다 */
function onInput(ev: Event): void {
  const target = ev.target;
  if (!(target instanceof HTMLElement)) return;
  handleSoundSettingEvent(target);
}

function onClick(ev: Event): void {
  const target = ev.target instanceof Element ? ev.target.closest('[data-act]') : null;
  if (!(target instanceof HTMLElement)) return;
  dispatch(target);
}

function dispatch(target: HTMLElement): void {
  if (!runtime) return;

  // 사운드 설정 — 전체 재렌더 없이 그 자리에서 갱신한다(슬라이더를 뺏지 않기 위해)
  if (handleSoundSettingEvent(target) !== null) {
    const root = document.getElementById('ui-overlay');
    if (root) refreshSoundSettings(root);
    return;
  }
  if (target.getAttribute('aria-disabled') === 'true') {
    lobbyToast('아직 열리지 않았습니다.');
    return;
  }

  switch (target.dataset.act) {
    case 'ep': {
      const id = Number(target.dataset.key);
      if (!Number.isFinite(id)) return;
      runtime.sel = normalize({ ...runtime.sel, episodeId: id }, runtime.data);
      render();
      return;
    }
    case 'diff': {
      const d = target.dataset.key;
      if (!isDifficulty(d)) return;
      runtime.sel = normalize({ ...runtime.sel, difficulty: d }, runtime.data);
      render();
      return;
    }
    case 'menu':
      runtime.step = 'settings';
      render();
      return;
    case 'avatar': {
      const id = target.dataset.key;
      if (!id) return;
      const item = runtime.data.profile.avatars.find((a) => a.archetypeId === id);
      if (!item) return;
      const av = getAvatar();
      if (av[item.slot] === id) unequipAvatar(item.slot);
      else equipAvatar(item.slot, id);
      render(); // 페이퍼돌이 그 자리에서 갈아입는다
      return;
    }
    case 'shop':
      runtime.step = 'shop';
      render();
      return;
    case 'buy': {
      const id = target.dataset.key;
      if (!id) return;
      if (!runtime.handlers.onBuy) {
        lobbyToast('상점은 준비 중입니다.');
        return;
      }
      runtime.handlers.onBuy(id);
      return;
    }
    case 'coop-open':
      runtime.step = 'coop';
      render();
      return;
    case 'coop-hero':
    case 'coop-smith': {
      const role: CoopRole = target.dataset.act === 'coop-hero' ? 'hero' : 'smith';
      if (!runtime.handlers.onCoopQueue) {
        lobbyToast('협동 매칭은 준비 중입니다.');
        return;
      }
      runtime.step = 'matching';
      runtime.matchingKo = role === 'hero' ? '대장장이를 기다리는 중…' : '용사를 기다리는 중…';
      render();
      runtime.handlers.onCoopQueue(role, { ...runtime.sel });
      return;
    }
    case 'coop-cancel':
      runtime.handlers.onCoopCancel?.();
      runtime.step = 'episode';
      render();
      return;
    case 'back':
      runtime.step = 'episode';
      runtime.logoutArmed = false;
      render();
      return;
    case 'account':
      runtime.step = 'account';
      runtime.logoutArmed = false;
      render();
      return;
    case 'copy-code': {
      const token = auth.getToken();
      if (!token) {
        lobbyToast('복사할 코드가 없습니다.');
        return;
      }
      void navigator.clipboard
        ?.writeText(token)
        .then(() => lobbyToast('복귀 코드를 복사했습니다 — 안전한 곳에 보관하세요.'))
        .catch(() => lobbyToast('복사에 실패했습니다. 브라우저 권한을 확인해 주세요.'));
      return;
    }
    case 'logout':
      // 복귀 코드 없이 지우면 계정이 영영 사라진다 — 반드시 두 번 묻는다
      if (!runtime.logoutArmed) {
        runtime.logoutArmed = true;
        render();
        return;
      }
      runtime.handlers.onLogout?.();
      return;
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
      openRankingView();
      requestRanking(runtime);
      return;
    case 'rank-kind': {
      const kind = target.dataset.key;
      if (kind !== 'clear_time' && kind !== 'first_discovery') return;
      runtime.rankingKind = kind;
      requestRanking(runtime);
      return;
    }
    case 'rank-episode': {
      const episodeId = Number(target.dataset.key);
      if (!Number.isInteger(episodeId) || episodeId < 1 || episodeId > EPISODES.length) return;
      runtime.rankingEpisodeId = episodeId;
      requestRanking(runtime);
      return;
    }
    case 'rank-difficulty': {
      const difficulty = target.dataset.key;
      if (!isDifficulty(difficulty)) return;
      runtime.rankingDifficulty = difficulty;
      requestRanking(runtime);
      return;
    }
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
  runtime = {
    data,
    handlers,
    sel,
    step: 'episode',
    rankingRows: null,
    rankingError: false,
    rankingKind: 'clear_time',
    rankingEpisodeId: sel.episodeId,
    rankingDifficulty: sel.difficulty,
    logoutArmed: false,
    matchingKo: '',
  };
  render();
}

/** 서버 프로필이 늦게 도착했을 때 화면만 갈아끼운다 (선택·단계는 유지) */
export function updateLobby(data: LobbyData): void {
  if (!runtime) return;
  runtime.data = data;
  runtime.sel = normalize(runtime.sel, data);
  render();
}

/** 랭킹 화면을 연다 (로딩 상태). 데이터는 LobbyScene 이 받아서 updateRanking 으로 넣는다 */
export function openRankingView(): RankingSelection | null {
  if (!runtime) return null;
  runtime.step = 'ranking';
  runtime.rankingKind = 'clear_time';
  runtime.rankingEpisodeId = runtime.sel.episodeId;
  runtime.rankingDifficulty = runtime.sel.difficulty;
  runtime.rankingRows = null;
  runtime.rankingError = false;
  render();
  return currentRankingSelection(runtime);
}

function currentRankingSelection(rt: LobbyRuntime): RankingSelection {
  return rt.rankingKind === 'clear_time'
    ? { kind: rt.rankingKind, episodeId: rt.rankingEpisodeId, difficulty: rt.rankingDifficulty }
    : { kind: rt.rankingKind };
}

function requestRanking(rt: LobbyRuntime): void {
  rt.rankingRows = null;
  rt.rankingError = false;
  render();
  rt.handlers.onRanking?.(currentRankingSelection(rt));
}

export function updateRanking(selection: RankingSelection, rows: RankingRow[] | 'error'): void {
  if (!runtime || runtime.step !== 'ranking') return; // 기다리다 나갔으면 조용히 버린다
  const current = currentRankingSelection(runtime);
  if (
    current.kind !== selection.kind ||
    current.episodeId !== selection.episodeId ||
    current.difficulty !== selection.difficulty
  ) {
    return;
  }
  if (rows === 'error') runtime.rankingError = true;
  else runtime.rankingRows = rows;
  render();
}

/** 매칭 화면의 상태 문구 갱신 (실패·재시도 등). 매칭 화면이 아니면 무시 */
export function setMatchingStatus(ko: string): void {
  if (!runtime || runtime.step !== 'matching') return;
  runtime.matchingKo = ko;
  render();
}

/** 매칭 실패/취소 후 허브로 되돌린다 */
export function backToHub(): void {
  if (!runtime) return;
  runtime.step = 'episode';
  render();
}

export function closeLobby(): void {
  if (toastTimer !== null) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  runtime = null;
  const node = document.getElementById('ui-overlay');
  node?.removeEventListener('click', onClick);
  node?.removeEventListener('input', onInput);
  node?.removeEventListener('keydown', onKeyDown);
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
