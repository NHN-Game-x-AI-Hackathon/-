/**
 * 타격 이펙트. 소유: P3
 *
 * ── 이 파일이 하는 일 ───────────────────────────────────────────────────
 * "인게임이 구리다"는 대부분 여기서 결정된다. 몹 HP를 깎는 것은 Attack.ts 지만,
 * 플레이어가 **때렸다고 느끼는** 것은 다음 4개가 같은 프레임에 겹칠 때다.
 *   ① 궤적(swingArc)  — 무기가 지나간 자리
 *   ② 스파크(hitSpark) — 닿은 지점
 *   ③ 숫자(damageNumber) — 얼마나
 *   ④ 정지(hitStop) — 그 순간 세상이 멈춘다   ← 손맛의 90%
 *
 * ── 절제 규칙 (과하면 피곤한 게임이 된다) ────────────────────────────────
 * · hitStop 은 마지막 타 · 치명타 · 처치에만. 잡몹 1타마다 멈추면 조작이 끊긴다.
 * · screenShake 는 폭발 · 엘리트 · 보스에만. 호출자가 지킬 규칙이지만
 *   여기서도 상한(0.018)을 걸어 최악의 경우를 막는다.
 * · prefers-reduced-motion 이면 흔들림과 정지를 끈다. 정보(숫자·스파크)는 남긴다.
 *
 * ── 구현 방식: Graphics 1장 + 자체 파티클 배열 ────────────────────────────
 * 이펙트마다 GameObject 를 만들고 tween 을 걸면 몹 30마리 난전에서 GC 가 튄다.
 * 그래서 파티클은 평범한 배열로 적분하고 매 프레임 Graphics 하나에 다시 그린다.
 * 생성·파괴가 없으니 프레임이 흔들리지 않고, 자체 timeScale 을 곱하기만 하면
 * hitStop 이 파티클까지 정확히 같이 멈춘다.
 */

import Phaser from 'phaser';

// tokens.css 미러. 새 색을 만들지 않는다
const C = {
  core: 0xfff3dc,
  emberHi: 0xffa24b,
  ember: 0xff6a21,
  emberDeep: 0xb33a08,
  brassHi: 0xf0c86a,
  ink: 0xede6da,
  danger: 0xf0554f,
  steel: 0x8a949d,
} as const;

const DEPTH_ARC = 90;
const DEPTH_FX = 100;
const DEPTH_TEXT = 120;

/** 한 프레임에 살아 있을 수 있는 파티클 상한. 넘으면 오래된 것부터 버린다 */
const MAX_PARTICLES = 260;
const MAX_NUMBERS = 24;

/** 프레임 정지 시 시간 배율. 0 은 쓰지 않는다 — 물리 timeScale 이 1/s 라 발산한다 */
const HITSTOP_SCALE = 0.08;
const HITSTOP_MAX_MS = 130;

const REDUCED =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 0 = 파편(사각) · 1 = 스파크(속도 방향 선) · 2 = 불티(원) */
type Shape = 0 | 1 | 2;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: number;
  alpha: number;
  grav: number;
  drag: number;
  shape: Shape;
  rot: number;
  spin: number;
}

interface Ring {
  x: number;
  y: number;
  r0: number;
  r1: number;
  life: number;
  maxLife: number;
  color: number;
  width: number;
  alpha: number;
}

interface Swing {
  x: number;
  y: number;
  facing: 1 | -1;
  reach: number;
  /** 반각(rad) */
  half: number;
  life: number;
  maxLife: number;
}

interface DmgNumber {
  text: Phaser.GameObjects.Text;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  crit: boolean;
}

/** 몹 종류 → 파편 색. deathBurst 의 kind 는 string 계약이라 폴백이 필수다 */
const KIND_COLOR: Record<string, number> = {
  slime: 0x86a45f,
  charger: 0x8f6446,
  archer: 0x5c7d8e,
  bomber: 0xff6a21,
  shield: 0x8f99a3,
  summon: 0x9b59d0,
  golem: 0x79858f,
  boss1: 0xa9855c,
};

function parseColor(css: string): number {
  const h = css.trim().replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h;
  const n = Number.parseInt(full, 16);
  return Number.isFinite(n) ? n & 0xffffff : C.ink;
}

export class Effects {
  private readonly scene: Phaser.Scene;
  private readonly arcG: Phaser.GameObjects.Graphics;
  private readonly fxG: Phaser.GameObjects.Graphics;

  private readonly particles: Particle[] = [];
  private readonly rings: Ring[] = [];
  private readonly swings: Swing[] = [];
  private readonly numbers: DmgNumber[] = [];
  private readonly numberPool: Phaser.GameObjects.Text[] = [];

  /** hitStop 중 0.08. 자체 파티클 적분에도 곱해서 화면 전체가 함께 멈춘다 */
  private timeScale = 1;
  /** 게임 루프의 실시간(ms). update 가 채운다 */
  private now = 0;
  private stopUntil = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.arcG = scene.add.graphics().setDepth(DEPTH_ARC);
    this.fxG = scene.add.graphics().setDepth(DEPTH_FX);

    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  // ── 공개 API ─────────────────────────────────

  /**
   * 타격 지점. 짧고 날카롭게 — 길게 늘어지면 다음 타가 묻힌다.
   * 불티는 공격 방향의 반대로 튄다(맞은 쪽이 튕겨나가는 방향).
   */
  hitSpark(x: number, y: number, facing: 1 | -1): void {
    const back = -facing;
    for (let i = 0; i < 7; i++) {
      const a = (Math.random() - 0.5) * 1.5 + (back === 1 ? 0 : Math.PI);
      const sp = 190 + Math.random() * 260;
      this.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        life: 130 + Math.random() * 90,
        maxLife: 220,
        size: 1.6,
        color: i < 2 ? C.core : C.emberHi,
        alpha: 1,
        grav: 620,
        drag: 0.9,
        shape: 1,
        rot: 0,
        spin: 0,
      });
    }
    // 접촉 순간의 백열 — 1프레임짜리 흰 점이 "닿았다"를 만든다
    this.rings.push({
      x,
      y,
      r0: 2,
      r1: 13,
      life: 90,
      maxLife: 90,
      color: C.core,
      width: 3,
      alpha: 0.95,
    });
  }

  /** 위로 튀어올랐다가 떨어지며 사라진다. 치명타는 더 크고 더 밝다 */
  damageNumber(x: number, y: number, amount: number, isCrit: boolean): void {
    const t = this.takeText();
    if (!t) return;
    const v = Math.max(1, Math.round(amount));
    t.setText(isCrit ? `${v}!` : String(v));
    t.setFontSize(isCrit ? 27 : 17);
    t.setColor(isCrit ? '#fff3dc' : '#ede6da');
    t.setStroke('#0b0a08', isCrit ? 5 : 4);
    t.setShadow(0, 0, isCrit ? '#ff6a21' : '#000000', isCrit ? 9 : 0, false, true);
    t.setScale(isCrit ? 1.5 : 1.15);
    t.setAlpha(1);
    t.setVisible(true);
    t.setPosition(x, y);

    this.numbers.push({
      text: t,
      x,
      y,
      vx: (Math.random() - 0.5) * 46,
      vy: isCrit ? -270 : -190,
      life: isCrit ? 780 : 620,
      maxLife: isCrit ? 780 : 620,
      crit: isCrit,
    });
  }

  /** 몹이 자기 색으로 터진다. 잔상 링이 있어야 "사라짐"이 아니라 "파괴"로 읽힌다 */
  deathBurst(x: number, y: number, kind: string): void {
    const col = KIND_COLOR[kind] ?? C.steel;
    const big = kind === 'golem' || kind === 'boss1';
    const n = big ? 22 : 13;

    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (big ? 130 : 90) + Math.random() * (big ? 320 : 230);
      this.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 110,
        life: 380 + Math.random() * 320,
        maxLife: 700,
        size: big ? 3.4 : 2.4,
        color: i % 5 === 0 ? C.emberHi : col,
        alpha: 1,
        grav: 900,
        drag: 0.985,
        shape: 0,
        rot: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 14,
      });
    }
    // 잔상 — 몸이 있던 자리가 한 번 부풀었다가 꺼진다
    this.rings.push({
      x,
      y,
      r0: big ? 10 : 5,
      r1: big ? 52 : 28,
      life: 260,
      maxLife: 260,
      color: col,
      width: big ? 7 : 4,
      alpha: 0.75,
    });
    this.rings.push({
      x,
      y,
      r0: 2,
      r1: big ? 26 : 15,
      life: 150,
      maxLife: 150,
      color: C.core,
      width: 3,
      alpha: 0.8,
    });
  }

  /** 드랍. 등급색이 위로 솟는다 — 무엇이 떨어졌는지 줍기 전에 알아야 한다 */
  dropPop(x: number, y: number, tierColor: string): void {
    const col = parseColor(tierColor);
    for (let i = 0; i < 8; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.5;
      const sp = 110 + Math.random() * 150;
      this.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 420 + Math.random() * 220,
        maxLife: 640,
        size: 2.2,
        color: i % 3 === 0 ? C.brassHi : col,
        alpha: 1,
        grav: 520,
        drag: 0.99,
        shape: 2,
        rot: 0,
        spin: 0,
      });
    }
    // 수직 광주 — 난전 중에도 눈이 걸린다
    this.push({
      x,
      y,
      vx: 0,
      vy: -150,
      life: 380,
      maxLife: 380,
      size: 3,
      color: col,
      alpha: 0.8,
      grav: 0,
      drag: 1,
      shape: 1,
      rot: 0,
      spin: 0,
    });
    this.rings.push({
      x,
      y,
      r0: 3,
      r1: 22,
      life: 300,
      maxLife: 300,
      color: col,
      width: 2,
      alpha: 0.9,
    });
  }

  /**
   * 앰비언트 잔불 — 지하 대장간의 공기. 화면 어딘가에서 늘 잔불이 떠오른다.
   * StageScene 이 매 프레임 부르고, 여기서 스스로 빈도를 조절한다(평균 2.5개/초).
   */
  private nextEmberAt = 0;

  ambientEmbers(viewLeft: number, viewRight: number, groundY: number): void {
    if (REDUCED) return;
    if (this.now < this.nextEmberAt) return;
    this.nextEmberAt = this.now + 300 + Math.random() * 250;
    this.push({
      x: viewLeft + Math.random() * (viewRight - viewLeft),
      y: groundY - Math.random() * 30,
      vx: (Math.random() - 0.5) * 14,
      vy: -(14 + Math.random() * 22),
      life: 2600 + Math.random() * 1800,
      maxLife: 4400,
      size: 1 + Math.random() * 1.4,
      color: Math.random() < 0.3 ? C.emberHi : C.emberDeep,
      alpha: 0.55,
      grav: -4, // 열기류 — 위로 갈수록 살짝 가속
      drag: 0.995,
      shape: 2,
      rot: 0,
      spin: 0,
    });
  }

  /** 착지 먼지 — 전투 밖에서도 몸이 세계와 부딪히고 있다는 감각 */
  landPuff(x: number, y: number): void {
    for (let i = 0; i < 5; i++) {
      const a = Math.PI + (Math.random() - 0.5) * 1.2 + (i % 2 === 0 ? 0 : Math.PI);
      this.push({
        x: x + (Math.random() - 0.5) * 10,
        y,
        vx: Math.cos(a) * (30 + Math.random() * 50),
        vy: -(10 + Math.random() * 26),
        life: 260 + Math.random() * 140,
        maxLife: 400,
        size: 2 + Math.random() * 1.6,
        color: 0x5a4e3d,
        alpha: 0.4,
        grav: -18, // 먼지는 떠오르다 흩어진다
        drag: 0.94,
        shape: 2,
        rot: 0,
        spin: 0,
      });
    }
  }

  /** 투사체 트레일 — 화살·총알·마탄이 지나간 자리에 짧은 여운을 남긴다 */
  trailDot(x: number, y: number, color: number): void {
    this.push({
      x,
      y,
      vx: 0,
      vy: 0,
      life: 150,
      maxLife: 150,
      size: 1.8,
      color,
      alpha: 0.5,
      grav: 0,
      drag: 1,
      shape: 2,
      rot: 0,
      spin: 0,
    });
  }

  /**
   * 무기 궤적. WEAPON_SPEC 의 reach/arc 를 그대로 받아 부채꼴 잔상을 그린다.
   * 대검(96/150°)과 단검(44/70°)이 눈에 띄게 달라야 무기를 바꾼 보람이 있다.
   */
  swingArc(x: number, y: number, facing: 1 | -1, reach: number, arc: number): void {
    this.swings.push({
      x,
      y,
      facing,
      reach: Math.max(8, reach),
      half: (Phaser.Math.Clamp(arc, 10, 300) * Math.PI) / 360,
      life: 160,
      maxLife: 160,
    });
  }

  /**
   * 폭발·엘리트·보스 전용.
   * intensity 는 px 로 받는다. 1 미만이면 Phaser 원래 단위(화면비)로 해석한다 —
   * 호출자가 어느 쪽으로 부르든 화면이 뒤집히지 않게 하는 보험이다.
   */
  screenShake(intensity: number, durationMs: number): void {
    if (REDUCED || intensity <= 0 || durationMs <= 0) return;
    const cam = this.scene.cameras.main;
    if (!cam) return;
    const h = Math.max(1, this.scene.scale.height);
    const raw = intensity < 1 ? intensity : intensity / h;
    cam.shake(Math.min(durationMs, 600), Math.min(raw, 0.018), false);
  }

  /**
   * ★ 손맛의 핵심. 타격 순간 세상을 수 ms 멈춘다.
   * 물리 world.timeScale 은 값이 클수록 느려지는 역수축이라 1/s 를 넣는다.
   * 복구는 tween 이 아니라 실시간(update 의 time)으로 한다 — timeScale 을
   * 낮춘 장본인이 자기 자신을 tween 으로 되돌리면 영원히 안 깨어난다.
   */
  hitStop(ms: number): void {
    if (REDUCED || ms <= 0) return;
    const until = this.now + Math.min(ms, HITSTOP_MAX_MS);
    if (until <= this.stopUntil) return;
    this.stopUntil = until;
    this.setTimeScale(HITSTOP_SCALE);
  }

  update(time: number, delta: number): void {
    this.now = time;
    if (this.stopUntil > 0 && time >= this.stopUntil) {
      this.stopUntil = 0;
      this.setTimeScale(1);
    }

    // 탭 전환 후 첫 프레임의 거대한 delta 가 파티클을 화면 밖으로 날린다
    const dt = Math.min(delta, 50) * this.timeScale;
    this.stepParticles(dt);
    this.stepRings(dt);
    this.stepSwings(dt);
    this.stepNumbers(dt);
    this.drawFx();
    this.drawArcs();
  }

  // ── 내부 ─────────────────────────────────────

  private push(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push(p);
  }

  private setTimeScale(s: number): void {
    this.timeScale = s;
    this.scene.time.timeScale = s;
    this.scene.tweens.timeScale = s;
    this.scene.anims.globalTimeScale = s;
    const world = this.scene.physics?.world;
    if (world) world.timeScale = 1 / s;
  }

  private takeText(): Phaser.GameObjects.Text | null {
    const free = this.numberPool.pop();
    if (free) return free;
    if (this.numbers.length >= MAX_NUMBERS) {
      // 가장 오래된 것을 강제 회수한다. 숫자가 안 뜨는 것보다 낫다
      const old = this.numbers.shift();
      if (old) return old.text;
      return null;
    }
    return this.scene.add
      .text(0, 0, '', {
        fontFamily: 'ui-monospace, "Cascadia Mono", Consolas, monospace',
        fontSize: '17px',
        color: '#ede6da',
      })
      .setOrigin(0.5, 1)
      .setDepth(DEPTH_TEXT);
  }

  private stepParticles(dt: number): void {
    const s = dt / 1000;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.grav * s;
      p.vx *= p.drag;
      p.vy *= p.drag;
      p.x += p.vx * s;
      p.y += p.vy * s;
      p.rot += p.spin * s;
    }
  }

  private stepRings(dt: number): void {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
  }

  private stepSwings(dt: number): void {
    for (let i = this.swings.length - 1; i >= 0; i--) {
      const w = this.swings[i];
      w.life -= dt;
      if (w.life <= 0) this.swings.splice(i, 1);
    }
  }

  private stepNumbers(dt: number): void {
    const s = dt / 1000;
    for (let i = this.numbers.length - 1; i >= 0; i--) {
      const n = this.numbers[i];
      n.life -= dt;
      if (n.life <= 0) {
        n.text.setVisible(false);
        this.numberPool.push(n.text);
        this.numbers.splice(i, 1);
        continue;
      }
      n.vy += 620 * s;
      n.x += n.vx * s;
      n.y += n.vy * s;
      const t = 1 - n.life / n.maxLife;
      n.text.setPosition(n.x, n.y);
      // 튀어나올 때 크고, 끝에서만 사라진다. 처음부터 흐려지면 숫자를 못 읽는다
      n.text.setAlpha(t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3);
      const punch = t < 0.18 ? 1 - t / 0.18 : 0;
      n.text.setScale((n.crit ? 1.5 : 1.15) + punch * 0.5);
    }
  }

  private drawFx(): void {
    const g = this.fxG;
    g.clear();

    for (const r of this.rings) {
      const t = 1 - r.life / r.maxLife;
      const e = 1 - (1 - t) * (1 - t);
      g.lineStyle(r.width * (1 - t * 0.7), r.color, r.alpha * (1 - t));
      g.strokeCircle(r.x, r.y, r.r0 + (r.r1 - r.r0) * e);
    }

    for (const p of this.particles) {
      const t = p.life / p.maxLife;
      const a = p.alpha * Math.min(1, t * 2.2);
      if (p.shape === 1) {
        // 속도 방향으로 늘어난 선 — 점보다 훨씬 빠르게 보인다
        g.lineStyle(p.size, p.color, a);
        g.lineBetween(p.x, p.y, p.x - p.vx * 0.02, p.y - p.vy * 0.02);
      } else if (p.shape === 2) {
        g.fillStyle(p.color, a);
        g.fillCircle(p.x, p.y, p.size * t + 0.6);
      } else {
        const s = p.size * (0.4 + t * 0.6);
        g.fillStyle(p.color, a);
        g.save();
        g.translateCanvas(p.x, p.y);
        g.rotateCanvas(p.rot);
        g.fillRect(-s, -s, s * 2, s * 2);
        g.restore();
      }
    }
  }

  /**
   * 부채꼴을 각도 조각으로 나눠 조각마다 알파를 올린다.
   * Graphics 는 그라디언트를 못 채우므로, 조각 알파 램프가 유일한 "잔상" 표현이다.
   * 선두(칼끝)가 가장 밝고 꼬리로 갈수록 사라진다.
   */
  private drawArcs(): void {
    const g = this.arcG;
    g.clear();
    const SEG = 9;

    for (const w of this.swings) {
      const t = 1 - w.life / w.maxLife;
      const ease = t * t * (3 - 2 * t);
      const fade = 1 - t;
      const lead = -w.half + 2 * w.half * ease;
      const tail = Math.max(-w.half, lead - w.half * 1.25);
      const rOut = w.reach;
      const rIn = w.reach * 0.42;

      for (let i = 0; i < SEG; i++) {
        const a0 = tail + ((lead - tail) * i) / SEG;
        const a1 = tail + ((lead - tail) * (i + 1)) / SEG;
        const k = (i + 1) / SEG;
        const p0 = this.arcPoint(w, a0, rOut);
        const p1 = this.arcPoint(w, a1, rOut);
        const p2 = this.arcPoint(w, a1, rIn);
        const p3 = this.arcPoint(w, a0, rIn);
        g.fillStyle(k > 0.82 ? C.core : C.emberHi, fade * 0.55 * k * k);
        g.fillPoints([p0, p1, p2, p3], true, true);
      }
      // 칼끝 궤적 — 얇은 흰 선 하나가 부채꼴 전체보다 날카롭다
      const e0 = this.arcPoint(w, Math.max(tail, lead - w.half * 0.5), rOut);
      const e1 = this.arcPoint(w, lead, rOut);
      g.lineStyle(2.4, C.core, fade * 0.85);
      g.lineBetween(e0.x, e0.y, e1.x, e1.y);
    }
  }

  /** local 각도(0 = 정면, 음수 = 위)를 facing 에 맞춰 월드 좌표로 */
  private arcPoint(w: Swing, local: number, r: number): Phaser.Geom.Point {
    const world = w.facing === 1 ? local : Math.PI - local;
    return new Phaser.Geom.Point(w.x + Math.cos(world) * r, w.y + Math.sin(world) * r);
  }

  private destroy(): void {
    // 씬을 나가는 순간 hitStop 중이면 다음 씬이 통째로 슬로우모션이 된다
    if (this.stopUntil > 0) {
      this.stopUntil = 0;
      this.setTimeScale(1);
    }
    for (const n of this.numbers) n.text.destroy();
    for (const t of this.numberPool) t.destroy();
    this.numbers.length = 0;
    this.numberPool.length = 0;
    this.particles.length = 0;
    this.rings.length = 0;
    this.swings.length = 0;
    this.arcG.destroy();
    this.fxG.destroy();
  }
}
