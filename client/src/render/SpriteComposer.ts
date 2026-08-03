/**
 * 조립식 스프라이트 렌더러. 소유: P3 (GDD §6.2 규격 · §6.5 · §18 "조립식 스프라이트 렌더러")
 *
 * ── 왜 이렇게 만드는가 ──────────────────────────────────────────────────
 * AI가 이름을 읽고 만들어내는 장비는 사전에 존재하지 않는다. 그림을 미리 그려둘 수
 * 없다는 뜻이다. 이미지 생성 모델을 부르면 판당 수 초와 비용이 붙고 오프라인에서
 * 죽는다. 그래서 외형을 4개의 정수(Visual)로 인코딩하고 **코드가 그린다.**
 *   blade 12 × hilt 8 × palette 16 × motif 10 = 15,360 가지.
 *
 * ── 어기면 안 되는 규격 (GDD §6.2 · CLAUDE.md 금지사항 6) ────────────────
 *   · 캔버스 96×96 (SPRITE_CANVAS)
 *   · grip_main = (24, 24), 좌하단 원점 (SPRITE_GRIP_MAIN)
 *   · 날은 grip_main 기준 정확히 45° 우상단(북동)을 향한다
 * 캔버스 2D는 좌상단 원점이므로 y를 뒤집어서 (24, 72)에 그립을 둔다.
 *
 * ── 결정성 ─────────────────────────────────────────────────────────────
 * 같은 Visual → 항상 같은 그림. 난수는 Visual 4개 값에서 파생된 시드 PRNG만 쓴다.
 * Math.random() 은 이 파일 어디에도 없다. 결과는 dataURL 로 캐싱한다.
 */

import { SPRITE_CANVAS, SPRITE_GRIP_MAIN } from '@shared/constants';
import type { ItemKind, Visual } from '@shared/types';
import { escapeHtml } from '../ui/Overlay';
import { type Palette, getPalette, rgba, shade } from './palette';

// ── 규격 상수 ──────────────────────────────────

const S = SPRITE_CANVAS;
/** 좌하단 원점 → 캔버스 좌표 */
const GRIP_X = SPRITE_GRIP_MAIN[0];
const GRIP_Y = S - SPRITE_GRIP_MAIN[1];
/** 날 기준각 45° 북동. 캔버스는 y가 아래로 자라므로 음수 회전이다 */
const BLADE_ANGLE = -Math.PI / 4;

/** 로컬 좌표계: +x = 날 방향, -y = 날등 위쪽(빛이 오는 쪽), 원점 = grip_main */
const BLADE_X0 = 4;

// ── 날 12종 ────────────────────────────────────

type EdgeStyle = 'plain' | 'serrated' | 'wavy';

interface BladeSpec {
  ko: string;
  /** false = 무기가 아니다. 재료·방어구 토큰으로 그린다 */
  weapon: boolean;
  /** 로컬 x 기준 날 끝 위치 */
  len: number;
  /** 최대 반폭 */
  half: number;
  /** [t, 반폭배율] — t 오름차순, 0과 1을 포함한다 */
  prof: readonly (readonly [number, number])[];
  /** 끝단 측면 휨. 음수 = 날등 쪽(위)으로 휜다 */
  curve: number;
  edge: EdgeStyle;
  /** 피홈 */
  fuller: boolean;
  /** >0 이면 그 길이만큼 자루(창대·도끼자루)를 먼저 깔고 그 위에 날을 얹는다 */
  shaft: number;
  forked: boolean;
  crescent: boolean;
}

function blade(ko: string, o: Partial<BladeSpec>): BladeSpec {
  return {
    ko,
    weapon: true,
    len: 70,
    half: 7,
    prof: [
      [0, 0.9],
      [0.12, 1],
      [0.78, 0.9],
      [1, 0],
    ],
    curve: 0,
    edge: 'plain',
    fuller: false,
    shaft: 0,
    forked: false,
    crescent: false,
    ...o,
  };
}

/** 0번은 무기가 아니다 — 재료/방어구의 외형 자리다 (mockData 가 vis(0,0,…) 로 쓴다) */
export const BLADES: readonly BladeSpec[] = [
  blade('조각', { weapon: false }),
  blade('직검', { len: 72, half: 6, fuller: true }),
  blade('톱니검', { len: 68, half: 7.5, edge: 'serrated' }),
  blade('단검', {
    len: 44,
    half: 6.5,
    prof: [
      [0, 0.65],
      [0.2, 1],
      [0.62, 0.78],
      [1, 0],
    ],
  }),
  blade('대검', {
    len: 78,
    half: 10,
    fuller: true,
    prof: [
      [0, 0.78],
      [0.08, 1],
      [0.8, 0.9],
      [1, 0],
    ],
  }),
  blade('창날', {
    shaft: 44,
    len: 78,
    half: 7.5,
    prof: [
      [0, 0.22],
      [0.22, 1],
      [0.58, 0.82],
      [1, 0],
    ],
  }),
  blade('곡도', {
    len: 74,
    half: 7,
    curve: -10,
    prof: [
      [0, 0.75],
      [0.18, 1],
      [0.82, 0.66],
      [1, 0],
    ],
  }),
  blade('갈래검', { len: 70, half: 7.5, forked: true }),
  blade('낫', {
    len: 68,
    half: 8,
    curve: -24,
    prof: [
      [0, 0.3],
      [0.28, 1],
      [0.72, 0.62],
      [1, 0],
    ],
  }),
  blade('물결검', { len: 76, half: 8, edge: 'wavy', fuller: true }),
  blade('관통검', {
    len: 80,
    half: 4,
    fuller: true,
    prof: [
      [0, 1],
      [0.85, 0.5],
      [1, 0],
    ],
  }),
  blade('도끼', { shaft: 60, len: 74, half: 16, crescent: true }),
];

// ── 자루 8종 ───────────────────────────────────

type GuardStyle = 'none' | 'bar' | 'disc' | 'hook' | 'wide' | 'ring' | 'wing' | 'cord';
type PommelStyle = 'none' | 'round' | 'diamond' | 'ring' | 'flat' | 'spike';

interface HiltSpec {
  ko: string;
  guard: GuardStyle;
  pommel: PommelStyle;
  gripLen: number;
  gripHalf: number;
  wraps: number;
}

export const HILTS: readonly HiltSpec[] = [
  { ko: '없음', guard: 'none', pommel: 'none', gripLen: 0, gripHalf: 0, wraps: 0 },
  { ko: '십자 코등이', guard: 'bar', pommel: 'round', gripLen: 18, gripHalf: 3.4, wraps: 4 },
  { ko: '원반 코등이', guard: 'disc', pommel: 'flat', gripLen: 16, gripHalf: 3.2, wraps: 3 },
  { ko: '갈고리 코등이', guard: 'hook', pommel: 'diamond', gripLen: 18, gripHalf: 3.4, wraps: 4 },
  { ko: '대검 가로', guard: 'wide', pommel: 'diamond', gripLen: 22, gripHalf: 4, wraps: 5 },
  { ko: '고리 코등이', guard: 'ring', pommel: 'ring', gripLen: 17, gripHalf: 3.3, wraps: 4 },
  { ko: '날개 코등이', guard: 'wing', pommel: 'spike', gripLen: 18, gripHalf: 3.4, wraps: 3 },
  { ko: '사슬 감기', guard: 'cord', pommel: 'round', gripLen: 21, gripHalf: 4.2, wraps: 7 },
];

// ── 무늬 10종 ──────────────────────────────────

export const MOTIF_NAMES: readonly string[] = [
  '민무늬',
  '이끼',
  '잉걸',
  '별',
  '서리',
  '리벳',
  '흑수',
  '송곳니',
  '매듭',
  '룬',
];

export const BLADE_COUNT = BLADES.length;
export const HILT_COUNT = HILTS.length;
export const MOTIF_COUNT = MOTIF_NAMES.length;

// ── 결정적 난수 ────────────────────────────────

function seedOf(v: Visual): number {
  const s =
    (Math.abs(v.bladeId | 0) * 73856093) ^
    (Math.abs(v.hiltId | 0) * 19349663) ^
    (Math.abs(v.paletteId | 0) * 83492791) ^
    (Math.abs(v.motifId | 0) * 2654435761);
  return s >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(arr: readonly T[], i: number): T {
  const n = arr.length;
  const k = Number.isFinite(i) ? ((Math.trunc(i) % n) + n) % n : 0;
  return arr[k];
}

// ── 날 형상 계산 ───────────────────────────────

function halfAt(spec: BladeSpec, t: number): number {
  const p = spec.prof;
  for (let i = 1; i < p.length; i += 1) {
    const cur = p[i];
    if (t <= cur[0]) {
      const prev = p[i - 1];
      const span = cur[0] - prev[0];
      const k = span <= 0 ? 0 : (t - prev[0]) / span;
      return spec.half * (prev[1] + (cur[1] - prev[1]) * k);
    }
  }
  return 0;
}

/** 날등(-1) / 날배(+1) 쪽 실루엣 변형 */
function edgeMod(spec: BladeSpec, t: number, side: -1 | 1): number {
  if (spec.edge === 'serrated') {
    if (side !== -1 || t < 0.1 || t > 0.88) return 0;
    return Math.floor(t * 15) % 2 === 0 ? 0 : 2.6;
  }
  if (spec.edge === 'wavy') {
    if (t < 0.08 || t > 0.9) return 0;
    return Math.sin(t * Math.PI * 6) * 1.9;
  }
  return 0;
}

function bladeStartX(spec: BladeSpec): number {
  return spec.shaft > 0 ? spec.shaft : BLADE_X0;
}

const SAMPLES = 40;

function tracedBlade(ctx: CanvasRenderingContext2D, spec: BladeSpec, tipT = 1): void {
  const x0 = bladeStartX(spec);
  const span = (spec.len - x0) * tipT;
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 1) {
    const t = (i / SAMPLES) * tipT;
    const x = x0 + span * (i / SAMPLES);
    const y = spec.curve * t * t - halfAt(spec, t) + edgeMod(spec, t, -1);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  for (let i = SAMPLES; i >= 0; i -= 1) {
    const t = (i / SAMPLES) * tipT;
    const x = x0 + span * (i / SAMPLES);
    const y = spec.curve * t * t + halfAt(spec, t) + edgeMod(spec, t, 1);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
}

// ── 그리기: 날 ─────────────────────────────────

function drawShaft(ctx: CanvasRenderingContext2D, spec: BladeSpec, pal: Palette): void {
  if (spec.shaft <= 0) return;
  const end = spec.crescent ? spec.len : spec.shaft + 6;
  ctx.fillStyle = shade(pal.accent, -0.55);
  ctx.fillRect(BLADE_X0 - 2, -2.4, end - BLADE_X0 + 2, 4.8);
  ctx.fillStyle = rgba(pal.hi, 0.22);
  ctx.fillRect(BLADE_X0 - 2, -2.4, end - BLADE_X0 + 2, 1.4);
  // 물미(ferrule) — 날과 자루의 경계는 반드시 금속이어야 "붙어 있다"로 읽힌다
  ctx.fillStyle = pal.base;
  ctx.fillRect(spec.shaft - 5, -3.4, 6, 6.8);
  ctx.fillStyle = rgba(pal.hi, 0.5);
  ctx.fillRect(spec.shaft - 5, -3.4, 6, 1.6);
}

function drawCrescent(ctx: CanvasRenderingContext2D, spec: BladeSpec, pal: Palette): void {
  const hx = spec.shaft;
  ctx.beginPath();
  ctx.arc(hx, 7, 23, Math.PI * 1.14, Math.PI * 1.86);
  ctx.arc(hx, 9, 13, Math.PI * 1.86, Math.PI * 1.14, true);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -18, 0, 6);
  g.addColorStop(0, pal.hi);
  g.addColorStop(0.5, pal.base);
  g.addColorStop(1, pal.lo);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = shade(pal.lo, -0.4);
  ctx.lineWidth = 1;
  ctx.stroke();
  // 날선
  ctx.beginPath();
  ctx.arc(hx, 7, 22.2, Math.PI * 1.16, Math.PI * 1.84);
  ctx.strokeStyle = rgba(shade(pal.hi, 0.4), 0.9);
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function drawFork(ctx: CanvasRenderingContext2D, spec: BladeSpec, pal: Palette): void {
  const be = spec.len - 22;
  const h = halfAt(spec, 0.86);
  const prong = (y0: number, yTip: number): void => {
    ctx.beginPath();
    ctx.moveTo(be, y0 - 2.4);
    ctx.lineTo(spec.len, yTip - 1);
    ctx.lineTo(spec.len, yTip + 1);
    ctx.lineTo(be, y0 + 2.4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  ctx.fillStyle = pal.base;
  ctx.strokeStyle = shade(pal.lo, -0.35);
  ctx.lineWidth = 1;
  prong(-h * 0.9, -h * 1.35);
  prong(h * 0.55, h * 0.25);
}

function drawBlade(ctx: CanvasRenderingContext2D, spec: BladeSpec, pal: Palette): void {
  drawShaft(ctx, spec, pal);

  if (spec.crescent) {
    drawCrescent(ctx, spec, pal);
    return;
  }

  const tipT = spec.forked
    ? (spec.len - 22 - bladeStartX(spec)) / (spec.len - bladeStartX(spec))
    : 1;

  const g = ctx.createLinearGradient(0, -spec.half, 0, spec.half);
  g.addColorStop(0, shade(pal.hi, 0.12));
  g.addColorStop(0.42, pal.base);
  g.addColorStop(1, pal.lo);

  tracedBlade(ctx, spec, tipT);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = shade(pal.lo, -0.4);
  ctx.lineWidth = 1;
  ctx.lineJoin = 'round';
  ctx.stroke();

  if (spec.forked) drawFork(ctx, spec, pal);

  // 피홈 — 무광 팔레트에는 파지 않는다. 홈이 보이려면 광이 있어야 한다
  if (spec.fuller && pal.ornate > 0) {
    const x0 = bladeStartX(spec);
    const a = x0 + (spec.len - x0) * 0.06;
    const b = x0 + (spec.len - x0) * 0.7 * tipT;
    ctx.fillStyle = rgba(shade(pal.lo, -0.2), 0.8);
    ctx.fillRect(a, -1.3, b - a, 2.6);
    ctx.fillStyle = rgba(pal.hi, 0.28);
    ctx.fillRect(a, 1.1, b - a, 0.8);
  }

  // 날선: 위쪽 실루엣만 한 줄 밝힌다. 빛은 위에서 온다
  const x0 = bladeStartX(spec);
  const span = (spec.len - x0) * tipT;
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 1) {
    const t = (i / SAMPLES) * tipT;
    const x = x0 + span * (i / SAMPLES);
    const y = spec.curve * t * t - halfAt(spec, t) + edgeMod(spec, t, -1) + 0.6;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = rgba(shade(pal.hi, 0.45), 0.85);
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // 화려함 2단계에서만 광채. 전 등급에 깔면 레전드리가 안 특별해진다
  if (pal.ornate === 2) {
    ctx.save();
    ctx.shadowColor = pal.accent;
    ctx.shadowBlur = 9;
    tracedBlade(ctx, spec, tipT);
    ctx.strokeStyle = rgba(pal.accent, 0.55);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }
}

// ── 그리기: 자루 ───────────────────────────────

function drawGuard(ctx: CanvasRenderingContext2D, h: HiltSpec, pal: Palette): void {
  ctx.fillStyle = pal.accent;
  ctx.strokeStyle = shade(pal.accent, -0.5);
  ctx.lineWidth = 1;

  switch (h.guard) {
    case 'none':
      return;
    case 'bar':
      ctx.fillRect(1, -10, 4.5, 20);
      ctx.strokeRect(1, -10, 4.5, 20);
      break;
    case 'disc':
      ctx.beginPath();
      ctx.ellipse(3, 0, 4, 9.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    case 'hook':
      ctx.fillRect(1, -8, 4, 16);
      ctx.strokeRect(1, -8, 4, 16);
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = pal.accent;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(3, 8 * s);
        ctx.quadraticCurveTo(-3, 12 * s, -7, 7 * s);
        ctx.stroke();
      }
      break;
    case 'wide':
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.lineTo(6.5, -10);
      ctx.lineTo(6.5, 10);
      ctx.lineTo(0, 14);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    case 'ring':
      ctx.lineWidth = 3;
      ctx.strokeStyle = pal.accent;
      ctx.beginPath();
      ctx.arc(3, 0, 8.5, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'wing':
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(1, 2 * s);
        ctx.quadraticCurveTo(4, 13 * s, -6, 12 * s);
        ctx.quadraticCurveTo(1, 8 * s, 1, 2 * s);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      break;
    case 'cord':
      ctx.fillRect(0, -8, 5, 16);
      ctx.strokeRect(0, -8, 5, 16);
      ctx.strokeStyle = shade(pal.accent, -0.6);
      ctx.lineWidth = 1;
      for (let i = -6; i <= 6; i += 3) {
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(5, i + 1.4);
        ctx.stroke();
      }
      break;
  }

  // 코등이 위쪽 광 — 판이 위를 향하고 있다는 신호
  ctx.fillStyle = rgba('#ffffff', 0.16);
  ctx.fillRect(1, -10, 5.5, 1.4);
}

function drawPommel(ctx: CanvasRenderingContext2D, h: HiltSpec, pal: Palette): void {
  if (h.pommel === 'none') return;
  const x = -h.gripLen - 2.5;
  ctx.fillStyle = pal.accent;
  ctx.strokeStyle = shade(pal.accent, -0.5);
  ctx.lineWidth = 1;

  switch (h.pommel) {
    case 'round':
      ctx.beginPath();
      ctx.arc(x, 0, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    case 'diamond':
      ctx.beginPath();
      ctx.moveTo(x - 5, 0);
      ctx.lineTo(x, -5);
      ctx.lineTo(x + 5, 0);
      ctx.lineTo(x, 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    case 'ring':
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = pal.accent;
      ctx.beginPath();
      ctx.arc(x - 1, 0, 4, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'flat':
      ctx.fillRect(x - 3.5, -4.5, 5, 9);
      ctx.strokeRect(x - 3.5, -4.5, 5, 9);
      break;
    case 'spike':
      ctx.beginPath();
      ctx.moveTo(x + 2, -3.5);
      ctx.lineTo(x - 7, 0);
      ctx.lineTo(x + 2, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
  }

  // 보석: 화려한 팔레트에서만. 무광 무기에 보석이 박히면 등급 위계가 무너진다
  if (pal.ornate > 0 && h.pommel !== 'ring' && h.pommel !== 'spike') {
    ctx.fillStyle = shade(pal.accent, 0.45);
    ctx.beginPath();
    ctx.arc(x, -0.6, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawGrip(ctx: CanvasRenderingContext2D, h: HiltSpec, pal: Palette): void {
  if (h.gripLen <= 0) return;
  const x0 = -h.gripLen;
  const w = h.gripLen + 2;
  const g = ctx.createLinearGradient(0, -h.gripHalf, 0, h.gripHalf);
  g.addColorStop(0, shade(pal.accent, -0.42));
  g.addColorStop(1, shade(pal.accent, -0.72));
  ctx.fillStyle = g;
  ctx.fillRect(x0, -h.gripHalf, w, h.gripHalf * 2);
  ctx.strokeStyle = shade(pal.accent, -0.78);
  ctx.lineWidth = 1;
  ctx.strokeRect(x0, -h.gripHalf, w, h.gripHalf * 2);

  // 감은 자국 — 자루가 "쥐는 것"으로 읽히게 하는 최소 단서
  ctx.strokeStyle = rgba('#000000', 0.45);
  for (let i = 0; i < h.wraps; i += 1) {
    const x = x0 + (w * (i + 0.7)) / (h.wraps + 0.4);
    ctx.beginPath();
    ctx.moveTo(x, -h.gripHalf);
    ctx.lineTo(x + 1.6, h.gripHalf);
    ctx.stroke();
  }
}

// ── 그리기: 무늬 ───────────────────────────────

interface Anchor {
  x: number;
  y: number;
}

interface MotifPoints {
  top: Anchor[];
  mid: Anchor[];
  bottom: Anchor[];
  grip: Anchor[];
}

function bladePoints(spec: BladeSpec, h: HiltSpec): MotifPoints {
  const x0 = bladeStartX(spec);
  const span = spec.len - x0;
  const ts = [0.22, 0.36, 0.5, 0.64, 0.78];
  const top: Anchor[] = [];
  const mid: Anchor[] = [];
  const bottom: Anchor[] = [];
  for (const t of ts) {
    const x = x0 + span * t;
    const c = spec.curve * t * t;
    const hw = halfAt(spec, t);
    top.push({ x, y: c - hw });
    mid.push({ x, y: c });
    bottom.push({ x, y: c + hw });
  }
  const grip: Anchor[] = [];
  for (let i = 0; i < 3 && h.gripLen > 0; i += 1) {
    grip.push({ x: -h.gripLen + 3 + i * ((h.gripLen - 4) / 2.4), y: 0 });
  }
  return { top, mid, bottom, grip };
}

function tokenPoints(): MotifPoints {
  const ring = (r: number, n: number, phase: number): Anchor[] =>
    Array.from({ length: n }, (_, i) => {
      const a = phase + (i / n) * Math.PI * 2;
      return { x: Math.cos(a) * r, y: Math.sin(a) * r };
    });
  return {
    top: ring(13, 5, -0.6),
    mid: ring(6, 4, 0.3),
    bottom: ring(17, 5, 1.1),
    grip: ring(9, 3, 2),
  };
}

function drawMotif(
  ctx: CanvasRenderingContext2D,
  motifId: number,
  pal: Palette,
  rnd: () => number,
  pts: MotifPoints,
): void {
  const id = ((Math.trunc(motifId) % MOTIF_COUNT) + MOTIF_COUNT) % MOTIF_COUNT;
  if (id === 0) return;

  ctx.save();
  ctx.lineCap = 'round';

  switch (id) {
    case 1: // 이끼 — 불규칙한 반점
      ctx.fillStyle = rgba(pal.accent, 0.5);
      for (const p of [...pts.mid, ...pts.bottom]) {
        for (let k = 0; k < 2; k += 1) {
          ctx.beginPath();
          ctx.arc(
            p.x + (rnd() - 0.5) * 7,
            p.y + (rnd() - 0.5) * 5,
            1.1 + rnd() * 2,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
      break;

    case 2: // 잉걸 — 식지 않는 불씨. 유일하게 shadowBlur 를 쓴다
      ctx.shadowColor = pal.accent;
      ctx.shadowBlur = 7;
      for (const p of pts.mid) {
        ctx.fillStyle = pal.accent;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.5 + rnd(), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff3dc';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      break;

    case 3: // 별 — 4각 반짝임
      ctx.strokeStyle = shade(pal.accent, 0.3);
      ctx.lineWidth = 1;
      for (const p of pts.top) {
        const r = 2 + rnd() * 2.5;
        ctx.beginPath();
        ctx.moveTo(p.x - r, p.y);
        ctx.lineTo(p.x + r, p.y);
        ctx.moveTo(p.x, p.y - r);
        ctx.lineTo(p.x, p.y + r);
        ctx.stroke();
      }
      break;

    case 4: // 서리 — 침상 결정
      ctx.strokeStyle = rgba(shade(pal.accent, 0.25), 0.9);
      ctx.lineWidth = 1;
      for (const p of pts.mid) {
        const a0 = rnd() * Math.PI;
        for (let k = 0; k < 3; k += 1) {
          const a = a0 + (k * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(p.x - Math.cos(a) * 3.5, p.y - Math.sin(a) * 3.5);
          ctx.lineTo(p.x + Math.cos(a) * 3.5, p.y + Math.sin(a) * 3.5);
          ctx.stroke();
        }
      }
      break;

    case 5: // 리벳 — 판을 이어붙인 흔적
      for (const p of pts.mid) {
        ctx.fillStyle = shade(pal.base, 0.3);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = shade(pal.lo, -0.35);
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      break;

    case 6: // 흑수 — 아래로 흘러내린다
      ctx.fillStyle = rgba(shade(pal.lo, -0.15), 0.85);
      for (const p of pts.bottom) {
        const len = 3 + rnd() * 5;
        ctx.beginPath();
        ctx.moveTo(p.x - 1.4, p.y - 1);
        ctx.lineTo(p.x + 1.4, p.y - 1);
        ctx.lineTo(p.x, p.y + len);
        ctx.closePath();
        ctx.fill();
      }
      break;

    case 7: // 송곳니 — 날등에서 돋아난 이빨
      ctx.fillStyle = shade(pal.accent, 0.2);
      for (const p of pts.top) {
        ctx.beginPath();
        ctx.moveTo(p.x - 2.2, p.y + 0.5);
        ctx.lineTo(p.x + 0.4, p.y - 4.2);
        ctx.lineTo(p.x + 2.2, p.y + 0.5);
        ctx.closePath();
        ctx.fill();
      }
      break;

    case 8: // 매듭 — 자루에 감긴 끈 (자루가 없으면 동심원)
      ctx.strokeStyle = shade(pal.accent, 0.15);
      ctx.lineWidth = 1.6;
      for (const p of pts.grip.length > 0 ? pts.grip : pts.mid) {
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, 2, 5, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;

    case 9: // 룬 — 읽을 수 없는 각인. 이 게임의 주제어다
      ctx.strokeStyle = rgba(shade(pal.accent, 0.35), 0.9);
      ctx.lineWidth = 1;
      for (const p of pts.mid) {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 2.2);
        ctx.lineTo(p.x, p.y + 2.2);
        ctx.moveTo(p.x, p.y - 2.2 + rnd() * 3);
        ctx.lineTo(p.x + 2.4, p.y - 2.2 + rnd() * 3);
        ctx.stroke();
      }
      break;
  }

  ctx.restore();
}

// ── 그리기: 비무기 토큰 (재료 · 방어구) ─────────

function drawShard(ctx: CanvasRenderingContext2D, pal: Palette, rnd: () => number): void {
  const n = 7;
  const pts: Anchor[] = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - 0.4;
    const r = 15 + rnd() * 9;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r * 0.92 };
  });
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < n; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -22, 0, 22);
  g.addColorStop(0, shade(pal.hi, 0.1));
  g.addColorStop(0.5, pal.base);
  g.addColorStop(1, pal.lo);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = shade(pal.lo, -0.4);
  ctx.lineWidth = 1;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // 깨진 면 하나 — 이게 없으면 그냥 돌멩이로 보인다
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  ctx.lineTo(pts[2].x * 0.35, pts[2].y * 0.35);
  ctx.lineTo(pts[4].x, pts[4].y);
  ctx.closePath();
  ctx.fillStyle = rgba(pal.hi, 0.28);
  ctx.fill();

  if (pal.ornate === 2) {
    ctx.save();
    ctx.shadowColor = pal.accent;
    ctx.shadowBlur = 10;
    ctx.strokeStyle = rgba(pal.accent, 0.6);
    ctx.stroke();
    ctx.restore();
  }
}

function drawPlate(ctx: CanvasRenderingContext2D, pal: Palette): void {
  ctx.beginPath();
  ctx.moveTo(-18, -20);
  ctx.lineTo(18, -20);
  ctx.lineTo(18, 6);
  ctx.quadraticCurveTo(18, 22, 0, 26);
  ctx.quadraticCurveTo(-18, 22, -18, 6);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -20, 0, 26);
  g.addColorStop(0, shade(pal.hi, 0.15));
  g.addColorStop(0.45, pal.base);
  g.addColorStop(1, pal.lo);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = shade(pal.lo, -0.4);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.strokeStyle = rgba(pal.accent, 0.75);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -18);
  ctx.lineTo(0, 22);
  ctx.stroke();

  ctx.fillStyle = rgba('#ffffff', 0.14);
  ctx.fillRect(-16, -18, 32, 3);

  if (pal.ornate === 2) {
    ctx.save();
    ctx.shadowColor = pal.accent;
    ctx.shadowBlur = 9;
    ctx.strokeStyle = rgba(pal.accent, 0.55);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }
}

// ── 공개 API ───────────────────────────────────

export interface SpriteOpts {
  /** 픽셀 배율. 56px 칸에 96px 원본을 축소해 넣으므로 2가 기본이다 */
  scale?: number;
  /** 무기가 아닌 원형(bladeId 0)의 토큰 모양을 가른다 */
  kind?: ItemKind;
  /**
   * tools/verifySprites.ts 용 규격 마커(#FF00FF 원점 · #00FF00 grip)를 찍는다.
   * ⚠ scale:1 에서만 픽셀이 정확히 1×1 이다. 화면용 렌더에는 절대 켜지 말 것
   */
  markers?: boolean;
}

const TRANSPARENT_PX =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const cache = new Map<string, string>();
/** 도감 600종 × 2배율까지 담고도 남는다. 넘으면 통째로 버린다(LRU 만들 이유가 없다) */
const CACHE_MAX = 1600;

function cacheKey(v: Visual, scale: number, kind: ItemKind, markers: boolean): string {
  return `${v.bladeId}|${v.hiltId}|${v.paletteId}|${v.motifId}|${scale}|${kind}|${markers ? 1 : 0}`;
}

function render(v: Visual, scale: number, kind: ItemKind, markers: boolean): string {
  if (typeof document === 'undefined') return TRANSPARENT_PX;
  const canvas = document.createElement('canvas');
  canvas.width = S * scale;
  canvas.height = S * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return TRANSPARENT_PX;
  ctx.scale(scale, scale);

  const pal = getPalette(v.paletteId);
  // 무기인데 bladeId 가 비무기 자리를 가리키면 직검으로 떨어뜨린다.
  // AI가 bladeId 0 을 뱉었다고 무기가 돌멩이로 보이면 안 된다
  const picked = pick(BLADES, v.bladeId);
  const spec = kind === 'weapon' && !picked.weapon ? BLADES[1] : picked;
  const hilt = pick(HILTS, v.hiltId);
  const rnd = mulberry32(seedOf(v));

  ctx.save();
  if (spec.weapon) {
    ctx.translate(GRIP_X, GRIP_Y);
    ctx.rotate(BLADE_ANGLE);
    drawBlade(ctx, spec, pal);
    drawGrip(ctx, hilt, pal);
    drawGuard(ctx, hilt, pal);
    drawPommel(ctx, hilt, pal);
    drawMotif(ctx, v.motifId, pal, rnd, bladePoints(spec, hilt));
  } else {
    ctx.translate(S / 2, S / 2);
    if (kind === 'armor') drawPlate(ctx, pal);
    else drawShard(ctx, pal, rnd);
    drawMotif(ctx, v.motifId, pal, rnd, tokenPoints());
  }
  ctx.restore();

  // GDD §6.2(7) 의 CI 마커. 화면용 렌더에는 절대 켜지 않는다
  if (markers) {
    ctx.fillStyle = '#FF00FF';
    ctx.fillRect(0, S - 1, 1, 1);
    ctx.fillStyle = '#00FF00';
    ctx.fillRect(GRIP_X, GRIP_Y - 1, 1, 1);
  }

  return canvas.toDataURL('image/png');
}

/** 같은 Visual 은 두 번 그리지 않는다 */
export function composeSprite(visual: Visual, opts: SpriteOpts = {}): string {
  const scale = opts.scale ?? 2;
  const kind = opts.kind ?? 'weapon';
  const markers = opts.markers === true;
  const key = cacheKey(visual, scale, kind, markers);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const url = render(visual, scale, kind, markers);
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, url);
  return url;
}

export function clearSpriteCache(): void {
  cache.clear();
}

export function spriteCacheSize(): number {
  return cache.size;
}

/**
 * 외형을 한국어 한 줄로. 툴팁 alt 와 도감 검색어로 쓴다.
 * 스크린리더에게 "이미지"가 아니라 "무엇으로 만들어졌는지"를 준다.
 */
export function describeVisual(visual: Visual, kind: ItemKind = 'weapon'): string {
  const pal = getPalette(visual.paletteId);
  const picked = pick(BLADES, visual.bladeId);
  const spec = kind === 'weapon' && !picked.weapon ? BLADES[1] : picked;
  const motif = pick(MOTIF_NAMES, visual.motifId);
  const parts: string[] = [pal.nameKo];
  if (spec.weapon) {
    parts.push(spec.ko, pick(HILTS, visual.hiltId).ko);
  } else {
    parts.push(kind === 'armor' ? '판금 조각' : '재료 조각');
  }
  if (motif !== '민무늬') parts.push(`${motif} 무늬`);
  return parts.join(' · ');
}

export interface SpriteImgOpts extends SpriteOpts {
  /** 화면에 표시할 한 변 크기(px). 미지정 시 CSS 가 정한다 */
  size?: number;
  className?: string;
}

/** innerHTML 에 바로 꽂을 수 있는 <img>. alt 는 반드시 escape 를 거친다 */
export function spriteImg(visual: Visual, alt: string, opts: SpriteImgOpts = {}): string {
  const url = composeSprite(visual, opts);
  const size = opts.size ? ` width="${opts.size}" height="${opts.size}"` : '';
  const cn = opts.className ? ` class="${escapeHtml(opts.className)}"` : '';
  return `<img src="${url}" alt="${escapeHtml(alt)}"${size}${cn} draggable="false" decoding="async" />`;
}
