/**
 * 사운드 엔진. 소유: P3 (260810)
 *
 * ── 왜 오디오 파일이 없는가 ─────────────────────────────────────────────
 * 외부 CDN·에셋 반입이 금지돼 있고(개발문서/01), 라이선스가 불분명한 음원을
 * 제출물에 싣는 것은 그 자체로 위험이다. 그래서 **소리도 코드로 그린다** —
 * 몹 스프라이트를 캔버스로 그린 것과 같은 선택이다.
 *
 * ── 무엇을 만드는가 ─────────────────────────────────────────────────────
 * BGM 은 이 게임의 소재에서 그대로 나온다: **화로의 저음 드론 + 망치질 박자.**
 *   · drone   화로가 숨 쉬는 소리 (저역 사인 2개를 미세하게 어긋나게 겹친다)
 *   · anvil   망치가 모루를 치는 소리 = 이 게임의 메트로놈
 *   · melody  단조 5음 음계에서 고른 짧은 동기. 반복되지만 매번 자리가 조금 다르다
 * 세 층의 세기만 바꿔 로비(고요) / 전투(추동) / 보스(긴장) 를 만든다.
 * 파일이 0바이트이므로 로딩도 0ms 다.
 *
 * ── 규칙 ────────────────────────────────────────────────────────────────
 * 1. 브라우저는 사용자 제스처 전에 소리를 못 낸다. resume() 은 첫 클릭·키에서 부른다.
 * 2. 설정(on/off·볼륨)은 localStorage 에 남는다. 껐으면 다시 켜질 때까지 조용하다.
 * 3. 이 모듈은 절대 던지지 않는다. 오디오가 막힌 환경에서도 게임은 그대로 돌아간다.
 */

const KEY = 'sinsakkyo.audio';

export interface AudioSettings {
  bgmOn: boolean;
  sfxOn: boolean;
  /** 0..1 */
  bgmVolume: number;
  sfxVolume: number;
}

const DEFAULTS: AudioSettings = { bgmOn: true, sfxOn: true, bgmVolume: 0.5, sfxVolume: 0.7 };

export type BgmScene = 'lobby' | 'stage' | 'boss' | null;

function load(): AudioSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const p = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      bgmOn: p.bgmOn ?? DEFAULTS.bgmOn,
      sfxOn: p.sfxOn ?? DEFAULTS.sfxOn,
      bgmVolume: clamp01(p.bgmVolume ?? DEFAULTS.bgmVolume),
      sfxVolume: clamp01(p.sfxVolume ?? DEFAULTS.sfxVolume),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5;
}

/** 단조 5음 음계 (A 에올리안에서 고른 것) — 서늘하고 동양적인 인상 */
const SCALE_HZ = [220.0, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33];

class AudioEngine {
  private ctx: AudioContext | null = null;
  private bgmBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;

  private settings: AudioSettings = load();
  private scene: BgmScene = null;
  private timer: number | null = null;
  private step = 0;
  private noiseBuf: AudioBuffer | null = null;

  get current(): AudioSettings {
    return { ...this.settings };
  }

  /** 사용자 제스처에서 부른다. 두 번 불러도 안전하다 */
  unlock(): void {
    try {
      if (!this.ctx) this.build();
      void this.ctx?.resume();
    } catch {
      /* 오디오가 막힌 환경 — 게임은 계속된다 */
    }
  }

  private build(): void {
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;

    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);

    const bgm = ctx.createGain();
    bgm.gain.value = this.settings.bgmOn ? this.settings.bgmVolume : 0;
    bgm.connect(master);

    const sfx = ctx.createGain();
    sfx.gain.value = this.settings.sfxOn ? this.settings.sfxVolume : 0;
    sfx.connect(master);

    // 노이즈 버퍼 1장을 돌려 쓴다 — 타격·망치·바람이 전부 여기서 나온다
    const len = Math.floor(ctx.sampleRate * 0.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.ctx = ctx;
    this.bgmBus = bgm;
    this.sfxBus = sfx;
    this.noiseBuf = buf;
  }

  // ── 설정 ─────────────────────────────────────

  set(patch: Partial<AudioSettings>): AudioSettings {
    this.settings = { ...this.settings, ...patch };
    this.settings.bgmVolume = clamp01(this.settings.bgmVolume);
    this.settings.sfxVolume = clamp01(this.settings.sfxVolume);
    try {
      localStorage.setItem(KEY, JSON.stringify(this.settings));
    } catch {
      /* 저장 못 해도 이번 세션에는 적용된다 */
    }
    this.applyGains();
    // 껐다 켜면 곡이 다시 흐른다
    if (this.settings.bgmOn && this.scene !== null && this.timer === null) this.startLoop();
    if (!this.settings.bgmOn) this.stopLoop();
    return this.current;
  }

  private applyGains(): void {
    const t = this.ctx?.currentTime ?? 0;
    this.bgmBus?.gain.setTargetAtTime(this.settings.bgmOn ? this.settings.bgmVolume : 0, t, 0.08);
    this.sfxBus?.gain.setTargetAtTime(this.settings.sfxOn ? this.settings.sfxVolume : 0, t, 0.05);
  }

  // ── BGM ──────────────────────────────────────

  /** 장면이 바뀌면 곡의 성격이 바뀐다. 같은 장면을 다시 넣으면 아무 일도 없다 */
  playBgm(scene: BgmScene): void {
    if (this.scene === scene) return;
    this.scene = scene;
    if (scene === null) {
      this.stopLoop();
      return;
    }
    this.unlock();
    if (!this.settings.bgmOn) return;
    if (this.timer !== null) {
      this.drone(); // 이미 돌고 있으면 곡의 색만 바꾼다
      return;
    }
    this.startLoop();
  }

  private stopLoop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.stopDrone();
  }

  private startLoop(): void {
    if (this.timer !== null || !this.ctx) return;
    this.step = 0;
    // 100 BPM 의 16분음표(150ms). 8분음표로는 리듬을 못 쪼개 곡이 늘어졌다
    this.timer = window.setInterval(() => this.tick(), 150);
    this.drone();
  }

  /** 화로의 숨. 장면이 바뀌면 stopDrone() 이 걷어낸다 */
  private droneNodes: Array<{ osc: OscillatorNode; gain: GainNode }> = [];

  private drone(): void {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus) return;
    this.stopDrone();
    const base = this.scene === 'boss' ? 55 : 73.42; // D2 / A1 — 보스는 더 낮게
    const target = this.scene === 'lobby' ? 0.1 : 0.14;
    for (const detune of [0, 0.6]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = base + detune;
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(target, ctx.currentTime, 1.2);
      osc.connect(gain).connect(bus);
      osc.start();
      this.droneNodes.push({ osc, gain });
    }
  }

  /**
   * ⚠ 정리를 타이머 폴링으로 하지 않는다. 예전에 setInterval 로 "장면이 바뀌었나"를
   *   2초마다 확인했는데, 그 인터벌 자체를 아무도 지우지 않아 장면을 옮길 때마다
   *   영영 도는 타이머가 쌓였다. 소유자가 직접 끈다.
   */
  private stopDrone(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const { osc, gain } of this.droneNodes) {
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
      window.setTimeout(() => {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          /* 이미 멈춘 노드 */
        }
      }, 1200);
    }
    this.droneNodes = [];
  }

  /**
   * 16분음표 한 칸. 여기가 이 게임의 심장이다.
   *
   * 패턴은 문자열 한 줄로 적는다 — 16칸이 한 마디다.
   *   x 강타 · . 약타 · - 쉼
   * 코드로 그린 그림에 팔레트가 있듯, 코드로 만든 곡에는 이 표가 팔레트다.
   */
  private tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.bgmBus) return;
    const s = this.step++;
    const i = s % 16;
    const barNo = Math.floor(s / 16);
    const sc = this.scene;

    // ── 리듬 ──
    const kick =
      sc === 'lobby' ? 'x---.---x---.---' : sc === 'boss' ? 'x--xx--xx-x-x--x' : 'x--x--x-x--x--x-';
    const hat = sc === 'lobby' ? '--.---.---.---.-' : '..:...:...:...:.';
    const anvilPat =
      sc === 'lobby' ? '----x-------x---' : sc === 'boss' ? '--x---x---x-x-x-' : '----x-------x-x-';

    if (kick[i] === 'x') this.kick(sc === 'boss' ? 0.34 : 0.26);
    if (hat[i] === '.' || hat[i] === ':') this.hat(hat[i] === ':' ? 0.05 : 0.03);
    if (anvilPat[i] === 'x') this.anvil(sc === 'boss' ? 0.42 : 0.32);

    // ── 베이스 — 두 마디 주기로 근음이 움직인다. 이게 있어야 '곡'이 된다 ──
    const bassRoot = sc === 'boss' ? [55, 55, 61.74, 58.27] : [73.42, 73.42, 87.31, 82.41];
    const root = bassRoot[barNo % bassRoot.length] ?? 73.42;
    const bassPat = sc === 'lobby' ? 'x-------x-------' : 'x---x---x-x-x---';
    if (bassPat[i] === 'x')
      this.bass(root, sc === 'lobby' ? 0.5 : 0.28, sc === 'lobby' ? 0.1 : 0.14);

    // ── 선율 — 단조 5음. 전투에서는 아르페지오로 달린다 ──
    const leadPat =
      sc === 'lobby' ? '--x-------x-----' : sc === 'boss' ? 'x-x-x-x-x-x-x-x-' : '--x---x---x---x-';
    if (leadPat[i] === 'x') {
      const idx = (s * 3 + barNo * 2) % SCALE_HZ.length;
      const hz = SCALE_HZ[idx] ?? 220;
      this.tone(
        sc === 'boss' ? hz / 2 : hz,
        sc === 'lobby' ? 0.9 : 0.3,
        sc === 'lobby' ? 0.05 : 0.045,
      );
    }

    // 불씨 — 공간을 만드는 숨구멍
    if (i === 7 && barNo % 2 === 1) this.hiss(0.018);
  }

  /** 발치를 울리는 저역 — 곡의 추동력 */
  private kick(vol: number): void {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + 0.26);
  }

  /** 쇳가루가 스치는 하이햇 — 박을 쪼개 속도를 만든다 */
  private hat(vol: number): void {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    const g = ctx.createGain();
    const hp = ctx.createBiquadFilter();
    n.buffer = this.noiseBuf;
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    n.connect(hp).connect(g).connect(bus);
    n.start(t);
    n.stop(t + 0.06);
  }

  /** 톱니 베이스 — 저역 드론과 달리 음정이 움직인다 */
  private bass(hz: number, dur: number, vol: number): void {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    o.type = 'sawtooth';
    o.frequency.value = hz;
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(280, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private anvil(vol: number): void {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus || !this.noiseBuf) return;
    const t = ctx.currentTime;

    // 금속의 몸통 — 짧은 고음 사인이 급격히 감쇠한다
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(1180, t);
    o.frequency.exponentialRampToValueAtTime(620, t + 0.09);
    g.gain.setValueAtTime(vol * 0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + 0.3);

    // 때리는 순간의 파열음
    const n = ctx.createBufferSource();
    const ng = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    n.buffer = this.noiseBuf;
    bp.type = 'bandpass';
    bp.frequency.value = 2600;
    ng.gain.setValueAtTime(vol * 0.4, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    n.connect(bp).connect(ng).connect(bus);
    n.start(t);
    n.stop(t + 0.08);
  }

  private tone(hz: number, dur: number, vol: number): void {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    o.type = 'sine';
    o.frequency.value = hz;
    lp.type = 'lowpass';
    lp.frequency.value = 1800;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private hiss(vol: number): void {
    const ctx = this.ctx;
    const bus = this.bgmBus;
    if (!ctx || !bus || !this.noiseBuf) return;
    const t = ctx.currentTime;
    const n = ctx.createBufferSource();
    const g = ctx.createGain();
    const hp = ctx.createBiquadFilter();
    n.buffer = this.noiseBuf;
    hp.type = 'highpass';
    hp.frequency.value = 3200;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    n.connect(hp).connect(g).connect(bus);
    n.start(t);
    n.stop(t + 1);
  }

  // ── 효과음 ───────────────────────────────────

  /** 이름으로 부른다 — 호출부가 신시사이저를 몰라도 되게 */
  sfx(name: SfxName): void {
    if (!this.settings.sfxOn) return;
    if (!this.ctx) this.build();
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (!ctx || !bus) return;
    if (ctx.state === 'suspended') void ctx.resume();

    const t = ctx.currentTime;
    switch (name) {
      // 타격은 고역만으로는 "닿았다"가 안 느껴진다. 저역 덩어리를 얇게 깔아 무게를 준다.
      // 다만 전투 내내 울리는 소리라 서브는 항상 고역보다 작게 — 크게 하면 10분 만에 귀가 지친다.
      case 'hit':
        this.burst(t, 1400, 0.05, 0.18, 'bandpass');
        this.blip(t, 320, 180, 0.07, 0.12, 'square');
        this.blip(t, 170, 85, 0.08, 0.1, 'sine');
        break;
      case 'crit':
        this.burst(t, 2600, 0.06, 0.26, 'bandpass');
        this.blip(t, 660, 300, 0.12, 0.2, 'square');
        this.blip(t, 300, 70, 0.16, 0.17, 'sine'); // 치명타는 발밑이 꺼지는 느낌으로
        this.burst(t + 0.05, 5200, 0.09, 0.12, 'highpass');
        break;
      case 'kill':
        this.blip(t, 180, 60, 0.22, 0.22, 'sawtooth');
        this.burst(t + 0.02, 900, 0.16, 0.18, 'lowpass');
        this.blip(t + 0.01, 120, 45, 0.26, 0.15, 'sine');
        break;
      case 'hurt':
        this.blip(t, 220, 90, 0.24, 0.24, 'sawtooth');
        break;
      case 'drop':
        this.blip(t, 880, 1320, 0.16, 0.14, 'sine');
        break;
      case 'pickup':
        this.blip(t, 660, 990, 0.1, 0.12, 'triangle');
        break;
      case 'ui':
        this.blip(t, 520, 520, 0.05, 0.07, 'sine');
        break;
      case 'forge':
        this.anvilSfx(t);
        break;
      // 벼리기 성공 = 이 게임의 정체성이 드러나는 순간. 담금질 치익 소리를 먼저 깔고
      // 상승 화음을 얹는다. 소리만 듣고도 "뭔가 만들어졌다"를 알아야 한다.
      case 'success':
        this.burst(t, 3800, 0.34, 0.1, 'highpass');
        for (const [i, hz] of [523.25, 659.25, 783.99].entries()) {
          this.blip(t + i * 0.09, hz, hz, 0.3, 0.13, 'triangle');
        }
        this.blip(t + 0.27, 1046.5, 1046.5, 0.7, 0.11, 'triangle');
        this.blip(t + 0.27, 130.81, 130.81, 0.7, 0.09, 'sine');
        break;
      case 'fail':
        this.blip(t, 300, 140, 0.4, 0.16, 'sawtooth');
        break;
      // 구역을 깬 순간이 이 게임에서 가장 기분 좋아야 할 지점이다.
      // 상승 아르페지오 뒤에 화음을 길게 남겨 여운을 만든다.
      case 'clear':
        for (const [i, hz] of [392, 523.25, 659.25, 783.99].entries()) {
          this.blip(t + i * 0.12, hz, hz, 0.45, 0.14, 'sine');
          this.blip(t + i * 0.12, hz * 2, hz * 2, 0.3, 0.05, 'triangle');
        }
        for (const hz of [523.25, 659.25, 783.99, 1046.5]) {
          this.blip(t + 0.5, hz, hz, 1.1, 0.07, 'triangle');
        }
        this.burst(t + 0.48, 3200, 0.5, 0.06, 'highpass');
        break;
      case 'death':
        this.blip(t, 160, 55, 1.1, 0.2, 'sine');
        break;
      default:
        break;
    }
  }

  private blip(
    at: number,
    from: number,
    to: number,
    dur: number,
    vol: number,
    type: OscillatorType,
  ): void {
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (!ctx || !bus) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(Math.max(30, to), at + dur);
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(bus);
    o.start(at);
    o.stop(at + dur + 0.03);
  }

  private burst(at: number, hz: number, dur: number, vol: number, filter: BiquadFilterType): void {
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (!ctx || !bus || !this.noiseBuf) return;
    const n = ctx.createBufferSource();
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    n.buffer = this.noiseBuf;
    f.type = filter;
    f.frequency.value = hz;
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    n.connect(f).connect(g).connect(bus);
    n.start(at);
    n.stop(at + dur + 0.02);
  }

  /** 대장간 망치 — BGM 의 anvil 과 같은 소리지만 효과음 버스로 나간다 */
  private anvilSfx(at: number): void {
    this.blip(at, 1180, 620, 0.26, 0.22, 'triangle');
    this.burst(at, 2600, 0.06, 0.2, 'bandpass');
  }
}

export type SfxName =
  | 'hit'
  | 'crit'
  | 'kill'
  | 'hurt'
  | 'drop'
  | 'pickup'
  | 'ui'
  | 'forge'
  | 'success'
  | 'fail'
  | 'clear'
  | 'death';

export const audio = new AudioEngine();

/** 첫 사용자 제스처에서 오디오를 깨운다. main.ts 가 한 번 부른다 */
export function armAudioUnlock(): void {
  // ⚠ 캡처 단계로 듣는다. 모바일 조작 패드가 pointerdown 에 stopPropagation 을 걸어서
  //   버블링만 기다리면 패드만 만지는 플레이어에게는 소리가 영영 안 열린다.
  const once = (): void => {
    audio.unlock();
    window.removeEventListener('pointerdown', once, true);
    window.removeEventListener('keydown', once, true);
  };
  window.addEventListener('pointerdown', once, true);
  window.addEventListener('keydown', once, true);
}
