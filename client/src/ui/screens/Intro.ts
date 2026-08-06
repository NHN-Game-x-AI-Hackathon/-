import { overlay } from '../Overlay';

/**
 * 인트로 컷 — 《리셋》 프롤로그 (기획/260806_스토리기획_리셋.md §2). 소유: P3
 *
 * 계정을 새로 만든 직후 딱 한 번 재생한다. 재방문(토큰 복귀)에는 절대 안 나온다 —
 * 심사자의 두 번째 접속을 11초짜리 벽으로 막으면 안 된다.
 * 클릭 = 다음, ESC/건너뛰기 = 즉시 종료. 가만히 둬도 자동으로 흘러간다.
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

/** 마도사의 목소리 — 게임 전역과 같은 『』 + 명조 톤 */
const V = (t: string): string => `<p class="in-voice">${t}</p>`;

interface Beat {
  /** null = 분할 유지, 'dark' = 화면을 가라앉히고 목소리만 */
  mode: 'split' | 'dark' | 'merge';
  left?: string;
  right?: string;
  center?: string;
  ms: number;
}

const BEATS: Beat[] = [
  {
    mode: 'split',
    left: `<p class="in-say">……뭐지.</p><p class="in-say">여긴, 어디지…</p>
      <p class="in-act">(손을 내려다본다)</p><p class="in-say">손이… 뭔가를 기억하고 있어.</p>`,
    right: `<p class="in-say">……뭐지.</p><p class="in-say">이곳은… 어딘 거야…</p>
      <p class="in-act">(검자루를 쥔 손)</p><p class="in-say">몸이… 싸우는 법을 기억하고 있어.</p>`,
    ms: 5200,
  },
  {
    mode: 'dark',
    center: `${V('들리는가. 이름을 잃은 자들이여.')}${V('죽음은 물렀다. 값은 기억이었다.')}`,
    ms: 4200,
  },
  {
    mode: 'split',
    left: `${V('대장장이여 —')}${V('네가 가장 잘하는 것으로 기억을 되찾아라.')}${V('이름과 이름을 맞대어 벼려라.<br/>맞는 이름은, 떠오른다.')}`,
    right: `${V('용사여 —')}${V('너의 용맹함으로 되찾아라.')}${V('저것들을 수없이 무찔러라.<br/>네 손이 먼저 기억해낼 것이다.')}`,
    ms: 5600,
  },
  {
    mode: 'merge',
    center: `${V('서두르는 게 좋을 것이다.')}${V('…이름을 끝까지 잃으면,<br/>무엇이 되는지 곧 보게 될 테니.')}
      <div class="in-title">銘</div>
      <div class="in-tag">리셋된 영혼은, 이름을 새겨야 돌아온다</div>
      <button id="intro-done" class="in-go">깨어나기</button>`,
    ms: 0, // 마지막 비트는 자동 진행하지 않는다 — [깨어나기]가 닫는다
  },
];

let timer: number | null = null;

export function openIntro(onDone: () => void): void {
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
      .in-half {
        position:absolute; top:0; bottom:0; width:50%;
        background-size:cover; background-position:center;
        transition: opacity .9s ease, filter .9s ease;
        display:flex; align-items:flex-end; justify-content:center;
      }
      .in-half--l { left:0; background-color:#14100c; background-image:url('/story/intro-smith.png'); }
      .in-half--r { right:0; background-color:#100f12; background-image:url('/story/intro-hero.png'); }
      .in-half::after { content:''; position:absolute; inset:0;
        background:linear-gradient(180deg, rgba(8,6,5,.35), rgba(8,6,5,.86) 78%); }
      .in-split { position:absolute; left:50%; top:0; bottom:0; width:2px; transform:translateX(-50%);
        background:linear-gradient(180deg, transparent, rgba(255,140,50,.5), transparent); z-index:2; }
      .in-text { position:relative; z-index:3; max-width:82%; padding-bottom:9vh; text-align:center; }
      .in-say { margin:0 0 10px; font-size:17px; line-height:1.7; color:#e8e3da;
        text-shadow:0 2px 8px rgba(0,0,0,.9); }
      .in-act { margin:14px 0 10px; font-size:13px; color:#8a7f6d; }
      .in-voice { margin:0 0 14px; font-family:var(--font-serif, serif); font-size:19px;
        line-height:1.8; color:#d8c9a8; text-shadow:0 2px 10px rgba(0,0,0,.9); }
      .in-voice::before { content:'『'; color:#8a7f6d; }
      .in-voice::after { content:'』'; color:#8a7f6d; }
      .in-center { position:absolute; inset:0; z-index:4; display:flex; flex-direction:column;
        align-items:center; justify-content:center; text-align:center; padding:0 24px;
        background:rgba(8,6,5,0); transition:background .9s ease; }
      .is-dark .in-center { background:rgba(8,6,5,.82); }
      .is-dark .in-half { filter:brightness(.45) saturate(.7); }
      .is-merge .in-half { opacity:.28; filter:brightness(.4); }
      .is-merge .in-split { opacity:0; }
      .in-title { font-family:var(--font-serif, serif); font-size:88px; font-weight:700;
        color:#efe8db; margin:26px 0 6px; text-shadow:0 0 46px rgba(255,122,26,.3); }
      .in-tag { font-size:14px; color:#a89c88; letter-spacing:.08em; margin-bottom:30px; }
      .in-go { padding:13px 44px; font-size:16px; font-weight:700; border:0; border-radius:9px;
        background:#c9a227; color:#1a1613; cursor:pointer; }
      #intro-skip { position:absolute; top:16px; right:20px; z-index:9;
        background:none; border:1px solid #4a4034; border-radius:8px; cursor:pointer;
        color:#8a7f6d; font-size:12px; padding:7px 14px; }
      #intro-skip:hover { color:#c2b7a3; }
      .in-fade { animation:inFade .8s ease both; }
      @keyframes inFade { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
      @media (prefers-reduced-motion: reduce) { .in-fade { animation:none; } }
    </style>
    <div class="in-wrap" id="intro-stage">
      <div class="in-half in-half--l"><div class="in-text" id="in-left"></div></div>
      <div class="in-half in-half--r"><div class="in-text" id="in-right"></div></div>
      <div class="in-split"></div>
      <div class="in-center" id="in-center"></div>
      <button id="intro-skip">건너뛰기 (ESC)</button>
    </div>
  `);
  if (!node) {
    finish();
    return;
  }

  const stage = node.querySelector<HTMLElement>('#intro-stage');
  const left = node.querySelector<HTMLElement>('#in-left');
  const right = node.querySelector<HTMLElement>('#in-right');
  const center = node.querySelector<HTMLElement>('#in-center');
  if (!stage || !left || !right || !center) {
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
    beat = i;
    stage.classList.toggle('is-dark', b.mode === 'dark');
    stage.classList.toggle('is-merge', b.mode === 'merge');
    left.innerHTML = b.left ? `<div class="in-fade">${b.left}</div>` : '';
    right.innerHTML = b.right ? `<div class="in-fade">${b.right}</div>` : '';
    center.innerHTML = b.center ? `<div class="in-fade">${b.center}</div>` : '';

    if (timer !== null) clearTimeout(timer);
    timer = b.ms > 0 ? window.setTimeout(() => show(i + 1), b.ms) : null;
  };

  stage.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    if (t.id === 'intro-skip' || t.id === 'intro-done') {
      finish();
      return;
    }
    // 아무 데나 누르면 다음 — 기다리게 하는 인트로는 두 번 안 본다
    if (beat < BEATS.length - 1) show(beat + 1);
  });
  document.addEventListener('keydown', onKey);

  show(0);
}
