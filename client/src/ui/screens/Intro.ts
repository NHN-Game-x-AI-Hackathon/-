import { audio } from '../../audio/engine';
import { overlay } from '../Overlay';

/**
 * 인트로 컷 — 《리셋》 프롤로그 12비트 (기획/260806_스토리기획_리셋.md §2). 소유: P3
 *
 * 2천 년 전(1~8) → 현재 분할 화면(9~12). 계정을 새로 만든 직후 딱 한 번 재생한다.
 * 클릭 = 다음, ESC/건너뛰기 = 즉시 종료, 가만히 둬도 자동으로 흘러간다.
 * 이미지가 404여도 진행된다 — 배경색 + 텍스트만으로 이야기가 서야 한다.
 */

const KEY_SEEN = 'sinsakkyo.introSeen';

export function introSeen(): boolean {
  try {
    return localStorage.getItem(KEY_SEEN) === '1';
  } catch {
    return true; // 저장소가 없으면 매번 트는 쪽이 더 나쁘다
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(KEY_SEEN, '1');
  } catch {
    /* noop */
  }
}

/** 로그아웃 시 호출 — 새 영혼(새 계정)은 프롤로그를 다시 본다 */
export function resetIntroSeen(): void {
  try {
    localStorage.removeItem(KEY_SEEN);
  } catch {
    /* noop */
  }
}

const V = (t: string): string => `<p class="in-voice">${t}</p>`;
const S = (t: string): string => `<p class="in-say">${t}</p>`;

type Beat =
  /** 검은 화면 + 자막 한 줄 */
  | { kind: 'caption'; html: string; ms: number }
  /** 풀블리드 컷 + 하단 자막 */
  | { kind: 'full'; img: string; html?: string; ms: number }
  /** 분할 화면. focus 로 한쪽을 가운데로 당긴다 */
  | {
      kind: 'split';
      focus?: 'l' | 'r';
      left?: string;
      right?: string;
      center?: string;
      ms: number;
    };

const BEATS: Beat[] = [
  // ── 2천 년 전 ──
  { kind: 'caption', html: `<div class="in-era">2천 년 전</div>`, ms: 2400 },
  { kind: 'full', img: 'pro-forge', html: S('깡— &nbsp;깡— &nbsp;깡—'), ms: 2800 },
  {
    kind: 'full',
    img: 'pro-train',
    html: S('벼린 것은 휘둘러졌고, 휘두른 만큼 벼려졌다.'),
    ms: 2800,
  },
  { kind: 'full', img: 'pro-standoff', html: S('그리고 — 이름을 삼키는 왕 앞에 섰다.'), ms: 3000 },
  { kind: 'full', img: 'pro-victory', html: S('이겼다.'), ms: 2400 },
  { kind: 'full', img: 'pro-fallen', html: S('…이기고도, 쓰러졌다.'), ms: 2800 },
  {
    kind: 'full',
    img: 'pro-spell',
    html: `${S('마도사가 마지막 주문을 외웠다.')}${V('——&nbsp;리셋!!')}`,
    ms: 3000,
  },
  { kind: 'full', img: 'pro-float', html: V('죽음은 무르마. 값은… 기억이다.'), ms: 3200 },

  // ── 현재 ──
  { kind: 'split', ms: 1800 },
  { kind: 'split', focus: 'l', left: `${S('……뭐지.')}${S('여긴, 어디지…')}`, ms: 3200 },
  { kind: 'split', focus: 'r', right: `${S('……뭐지.')}${S('이곳은… 어딘 거야…')}`, ms: 3200 },
  {
    kind: 'split',
    left: `${V('대장장이여 —')}${V('너의 풀무질로<br/>기억을 되찾아라.')}`,
    right: `${V('용사여 —')}${V('너의 용맹함으로<br/>기억을 되찾아라.')}`,
    center: `<div class="in-endgap"></div><div class="in-title">銘</div>
      <div class="in-tag">리셋된 영혼은, 이름을 새겨야 돌아온다</div>
      <button id="intro-done" class="in-go">깨어나기</button>`,
    ms: 0, // 마지막 비트는 [깨어나기]가 닫는다
  },
];

let timer: number | null = null;

export function openIntro(onDone: () => void): void {
  // 프롤로그가 무음이면 12장면이 슬라이드쇼처럼 보인다. 화로의 곡을 먼저 깐다 —
  // 로비도 같은 곡이라 인트로가 끝나도 음악이 끊기지 않고 그대로 이어진다.
  audio.playBgm('lobby');

  const finish = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    markSeen();
    document.removeEventListener('keydown', onKey);
    overlay.close();
    onDone();
  };

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') finish();
  };

  const node = overlay.open(`
    <style>
      .in-wrap { position:absolute; inset:0; overflow:hidden; background:#080605; user-select:none; cursor:pointer; }
      .in-layer { position:absolute; inset:0; }
      /* 풀블리드 컷 */
      .in-full { position:absolute; inset:0; background-color:#0d0b09; background-size:cover;
        background-position:center; display:flex; align-items:center; justify-content:center; }
      /* 글자가 화면 한가운데 서므로 그 자리를 눌러 준다 — 안 그러면 그림에 먹힌다 */
      .in-full::after { content:''; position:absolute; inset:0;
        background:radial-gradient(60% 42% at 50% 50%, rgba(8,6,5,.72), rgba(8,6,5,.34) 70%),
          linear-gradient(180deg, rgba(8,6,5,.3), rgba(8,6,5,.5)); }
      /* 분할 */
      .in-half { position:absolute; top:0; bottom:0; width:50%;
        background-size:cover; background-position:center;
        transition: width .9s ease, opacity .9s ease, filter .9s ease;
        display:flex; align-items:center; justify-content:center; overflow:hidden; }
      .in-half--l { left:0; background-color:#14100c; background-image:url('/story/intro-smith.png'); }
      .in-half--r { right:0; background-color:#100f12; background-image:url('/story/intro-hero.png'); }
      .in-half::after { content:''; position:absolute; inset:0;
        background:radial-gradient(70% 45% at 50% 52%, rgba(8,6,5,.7), rgba(8,6,5,.3) 72%),
          linear-gradient(180deg, rgba(8,6,5,.35), rgba(8,6,5,.6)); }
      .in-split { position:absolute; left:50%; top:0; bottom:0; width:2px; transform:translateX(-50%);
        background:linear-gradient(180deg, transparent, rgba(255,140,50,.5), transparent); z-index:2;
        transition:opacity .6s ease; }
      /* 포커스 — 한쪽이 가운데로 밀려 들어온다 */
      .is-fl .in-half--l { width:72%; z-index:3; }
      .is-fl .in-half--r { width:28%; opacity:.25; filter:brightness(.4); }
      .is-fr .in-half--r { width:72%; z-index:3; }
      .is-fr .in-half--l { width:28%; opacity:.25; filter:brightness(.4); }
      .is-fl .in-split, .is-fr .in-split { opacity:0; }
      .in-text { position:relative; z-index:3; max-width:86%; text-align:center; }
      .in-say { margin:0 0 16px; font-size:clamp(22px, 3.2vw, 34px); font-weight:600;
        line-height:1.6; color:#f2ede4; letter-spacing:.01em;
        text-shadow:0 3px 16px rgba(0,0,0,.95), 0 0 40px rgba(0,0,0,.8); }
      .in-voice { margin:0 0 20px; font-family:var(--font-serif, serif);
        font-size:clamp(24px, 3.6vw, 40px); line-height:1.7; color:#e7d5ad;
        text-shadow:0 3px 18px rgba(0,0,0,.95), 0 0 44px rgba(255,140,50,.14); }
      .in-voice::before { content:'『'; color:#8a7f6d; }
      .in-voice::after { content:'』'; color:#8a7f6d; }
      .in-era { font-family:var(--font-serif, serif); font-size:clamp(38px, 6vw, 64px);
        letter-spacing:.3em; text-indent:.3em; color:#e7d5ad;
        text-shadow:0 0 40px rgba(255,122,26,.25); }
      .in-center { position:absolute; inset:0; z-index:4; display:flex; flex-direction:column;
        align-items:center; justify-content:center; text-align:center; padding:0 24px; pointer-events:none; }
      .in-center button { pointer-events:auto; }
      .in-endgap { height:20vh; }
      .in-title { font-family:var(--font-serif, serif); font-size:76px; font-weight:700;
        color:#efe8db; margin:10px 0 4px; text-shadow:0 0 46px rgba(255,122,26,.3); }
      .in-tag { font-size:13px; color:#a89c88; letter-spacing:.08em; margin-bottom:20px; }
      .in-go { padding:12px 42px; font-size:16px; font-weight:700; border:0; border-radius:9px;
        background:#c9a227; color:#1a1613; cursor:pointer; }
      #intro-skip { position:absolute; top:16px; right:20px; z-index:9;
        background:rgba(8,6,5,.5); border:1px solid #4a4034; border-radius:8px; cursor:pointer;
        color:#8a7f6d; font-size:12px; padding:7px 14px; }
      #intro-skip:hover { color:#c2b7a3; }
      .in-fade { animation:inFade .8s ease both; }
      @keyframes inFade { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
      @media (prefers-reduced-motion: reduce) { .in-fade { animation:none; } .in-half { transition:none; } }
    </style>
    <div class="in-wrap" id="intro-stage">
      <div class="in-layer" id="in-scene"></div>
      <div class="in-center" id="in-center"></div>
      <button id="intro-skip">건너뛰기 (ESC)</button>
    </div>
  `);
  if (!node) {
    finish();
    return;
  }

  const stage = node.querySelector<HTMLElement>('#intro-stage');
  const scene = node.querySelector<HTMLElement>('#in-scene');
  const center = node.querySelector<HTMLElement>('#in-center');
  if (!stage || !scene || !center) {
    finish();
    return;
  }

  let beat = -1;
  const show = (i: number): void => {
    const b = BEATS[i];
    if (!b) {
      finish();
      return;
    }
    const prev = BEATS[beat];
    beat = i;

    if (b.kind === 'caption') {
      scene.innerHTML = '';
      center.innerHTML = `<div class="in-fade">${b.html}</div>`;
    } else if (b.kind === 'full') {
      scene.innerHTML = `<div class="in-full in-fade" style="background-image:url('/story/${b.img}.png')">
        <div class="in-text">${b.html ?? ''}</div>
      </div>`;
      center.innerHTML = '';
    } else {
      // split — 이전 비트도 split 이면 DOM 을 유지해 width 트랜지션(포커스 이동)이 걸린다
      const keep = prev !== undefined && prev.kind === 'split';
      if (!keep) {
        scene.innerHTML = `
          <div class="in-half in-half--l"><div class="in-text" id="in-left"></div></div>
          <div class="in-half in-half--r"><div class="in-text" id="in-right"></div></div>
          <div class="in-split"></div>`;
      }
      stage.classList.toggle('is-fl', b.focus === 'l');
      stage.classList.toggle('is-fr', b.focus === 'r');
      const left = scene.querySelector<HTMLElement>('#in-left');
      const right = scene.querySelector<HTMLElement>('#in-right');
      if (left) left.innerHTML = b.left ? `<div class="in-fade">${b.left}</div>` : '';
      if (right) right.innerHTML = b.right ? `<div class="in-fade">${b.right}</div>` : '';
      center.innerHTML = b.center ? `<div class="in-fade">${b.center}</div>` : '';
    }

    if (timer !== null) clearTimeout(timer);
    timer = b.ms > 0 ? window.setTimeout(() => show(i + 1), b.ms) : null;
  };

  stage.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    if (t.id === 'intro-skip' || t.id === 'intro-done') {
      finish();
      return;
    }
    if (beat < BEATS.length - 1) show(beat + 1);
  });
  document.addEventListener('keydown', onKey);

  show(0);
}
