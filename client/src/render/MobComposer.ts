/**
 * 몹·플레이어 텍스처 생성기. 소유: P3 (GDD §5.3 몹 재설계표 · §6.2 규격)
 *
 * ── 왜 코드로 그리는가 ──────────────────────────────────────────────────
 * 외부 이미지·CDN 금지. 그런데 "몬스터가 안 보인다"가 이 프로젝트의 1순위
 * 피드백이다. 색칠한 사각형으로는 8종이 구분되지 않는다.
 * 그래서 캔버스 2D로 **실루엣**을 그린다. 색은 두 번째 축일 뿐이고,
 * 플레이어가 0.2초 안에 판단하는 것은 윤곽선이다.
 *
 * ── 실루엣 계약 (이게 무너지면 전투가 안 읽힌다) ─────────────────────────
 *   slime   가로로 퍼진 물컹한 덩어리      — 위협 없음
 *   charger 오른쪽으로 뾰족한 쐐기          — "찌른다"
 *   archer  세로로 긴 막대 + 렌즈           — "멀리서 본다"
 *   bomber  완전한 원 + 심지                — "터진다" (스케일 애니 전제라 좌우대칭)
 *   shield  한쪽에만 붙은 큰 판             — 방향 = 약점 위치
 *   summon  다리 없는 종(鐘) + 부유 그림자  — "닿지 않는다"
 *   golem   다른 몹의 2배 이상. 각지고 무겁다
 *   boss1   golem 과 같은 문법의 확대판 + 망치 (§5.3 녹슨 망치 골렘)
 *
 * ── 색 규칙 (tokens.css 팔레트 준수. 새 색값을 만들지 않는다) ─────────────
 * 몹은 차갑고 탁한 쪽(철·이끼·서리·검은 물), 플레이어와 열원은 따뜻한 쪽
 * (달군 쇠·놋쇠). 난색 픽셀은 "사람" 아니면 "지금 위험한 것"만 가리킨다.
 * 그래서 자폭체의 심지, 골렘의 균열, 방패병 후방 약점이 전부 ember 다.
 * 화면에서 주황색을 찾으면 그게 곧 다음에 눌러야 할 것이다.
 *
 * ── 결정성 ─────────────────────────────────────────────────────────────
 * 리벳·균열 위치에 Math.random() 을 쓰지 않는다. 새로고침마다 몹 생김새가
 * 바뀌면 "같은 종"으로 학습되지 않는다. 시드 PRNG만 쓴다.
 */

import { TIER_COLOR } from '@shared/constants';
import type { Tier, WeaponClass } from '@shared/types';
import type Phaser from 'phaser';
import type { MobKind } from '../entities/Mob';

type Ctx = CanvasRenderingContext2D;
type Pt = readonly [number, number];

/** --pit. 어두운 배경에서 실루엣을 세우는 유일한 수단 */
const OUTLINE = '#0b0a08';

// ── 캔버스 크기 ────────────────────────────────
// 여기 숫자가 곧 화면상 위압감이다. 골렘이 슬라임의 2배가 아니면 엘리트로 안 읽힌다.

const SIZE: Record<MobKind, Pt> = {
  slime: [46, 34],
  charger: [56, 32],
  archer: [34, 56],
  bomber: [42, 42],
  shield: [52, 56],
  summon: [44, 58],
  golem: [78, 88],
  boss1: [132, 144],
};

// ── 캔버스 유틸 ────────────────────────────────

/** CanvasPath.roundRect 는 TS DOM lib 버전을 탄다. 직접 만든다 */
function roundRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function poly(ctx: Ctx, pts: readonly Pt[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** 채우고 같은 패스를 어두운 선으로 두른다. 선이 없으면 배경에 묻힌다 */
function fillOutline(ctx: Ctx, fill: string | CanvasGradient, lw = 2): void {
  ctx.fillStyle = fill;
  ctx.fill();
  if (lw > 0) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = lw;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
  }
}

/** 빛은 위에서 온다 — 3스톱 세로 그라디언트가 금속·젤리 양쪽을 다 만든다 */
function vgrad(
  ctx: Ctx,
  y0: number,
  y1: number,
  hi: string,
  base: string,
  lo: string,
): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, hi);
  g.addColorStop(0.5, base);
  g.addColorStop(1, lo);
  return g;
}

function radial(
  ctx: Ctx,
  x: number,
  y: number,
  r: number,
  inner: string,
  outer: string,
): CanvasGradient {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, inner);
  g.addColorStop(0.55, inner);
  g.addColorStop(1, outer);
  return g;
}

function glow(ctx: Ctx, color: string, blur: number, draw: () => void): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  draw();
  ctx.restore();
}

function dot(ctx: Ctx, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

/** 접지 그림자. 이게 없으면 몹이 바닥에 떠 있는 것처럼 보인다 */
function contactShadow(ctx: Ctx, cx: number, y: number, rx: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, y, rx, rx * 0.22, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  ctx.fill();
  ctx.restore();
}

/** 균열·핏줄용 지그재그 선 */
function jagged(ctx: Ctx, from: Pt, to: Pt, segs: number, spread: number, rnd: () => number): void {
  ctx.beginPath();
  ctx.moveTo(from[0], from[1]);
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const nx = from[0] + (to[0] - from[0]) * t;
    const ny = from[1] + (to[1] - from[1]) * t;
    const off = i === segs ? 0 : (rnd() - 0.5) * spread;
    ctx.lineTo(nx + off, ny - off * 0.6);
  }
}

/** 같은 종은 언제나 같은 얼굴이어야 한다 — 시드 고정 PRNG */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── 잔해 슬라임 ────────────────────────────────
// 직선이 한 곳도 없다. 좌우 비대칭 혹이 "물컹"을 만든다.

function drawSlime(ctx: Ctx, w: number, h: number): void {
  const b = h - 2;
  contactShadow(ctx, w / 2, h - 1.5, w * 0.4);

  ctx.beginPath();
  ctx.moveTo(4, b);
  ctx.bezierCurveTo(0, b - 14, 5, 5, 17, 4);
  ctx.bezierCurveTo(24, 3.4, 26, 7, 31, 8);
  ctx.bezierCurveTo(42, 9.5, 46, 20, 42, b);
  ctx.bezierCurveTo(34, b + 1.5, 12, b + 1.5, 4, b);
  ctx.closePath();
  fillOutline(ctx, vgrad(ctx, 3, b, '#86a45f', '#4d6a3c', '#1e2a1c'));

  // 젤리의 투명감 = 위쪽 하이라이트 하나로 충분하다
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(15, 12, 7, 4.2, -0.35, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(184,196,106,0.34)';
  ctx.fill();
  ctx.restore();

  // 삼킨 잔해 — 이 몹이 "잔해" 슬라임인 이유
  ctx.save();
  ctx.fillStyle = 'rgba(107,115,124,0.85)';
  ctx.translate(12, 24);
  ctx.rotate(0.5);
  ctx.fillRect(-3, -1.5, 6, 3);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(33, 21);
  ctx.rotate(-0.8);
  ctx.fillRect(-2.5, -1.2, 5, 2.4);
  ctx.restore();

  // 핵
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(23, 22, 8.5, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,29,17,0.72)';
  ctx.fill();
  ctx.restore();

  dot(ctx, 19, 20.5, 2.4, '#c7d68a');
  dot(ctx, 28, 20.5, 2.4, '#c7d68a');
  dot(ctx, 19.6, 21, 1.1, OUTLINE);
  dot(ctx, 28.6, 21, 1.1, OUTLINE);
}

// ── 돌진충 ─────────────────────────────────────
// 오른쪽 끝이 한 점으로 모인다. 뒤는 제비꼬리로 파여 "앞뒤"가 즉시 읽힌다.

function drawCharger(ctx: Ctx, w: number, h: number): void {
  const cy = h * 0.5;
  contactShadow(ctx, w * 0.45, h - 1.5, w * 0.33);

  // 다리 — 몸통보다 먼저 그려 뒤로 보낸다
  ctx.strokeStyle = '#1d1512';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  for (const lx of [16, 26, 36]) {
    ctx.beginPath();
    ctx.moveTo(lx, cy + 8);
    ctx.lineTo(lx - 2, h - 2);
    ctx.stroke();
  }

  poly(ctx, [
    [w - 3, cy],
    [w - 22, cy - 12],
    [12, cy - 11],
    [4, cy - 7],
    [13, cy],
    [4, cy + 7],
    [12, cy + 11],
    [w - 22, cy + 12],
  ]);
  fillOutline(ctx, vgrad(ctx, cy - 12, cy + 12, '#8f6446', '#5a3f30', '#241a15'));

  // 등껍질 마디
  ctx.strokeStyle = 'rgba(20,14,11,0.8)';
  ctx.lineWidth = 1.6;
  for (const sx of [24, 32, 40]) {
    ctx.beginPath();
    ctx.moveTo(sx, cy - 11.5);
    ctx.quadraticCurveTo(sx - 3, cy, sx, cy + 11.5);
    ctx.stroke();
  }
  // 등 가시
  ctx.fillStyle = '#3d2b22';
  for (const sx of [22, 31, 40]) {
    poly(ctx, [
      [sx, cy - 11],
      [sx + 4, cy - 16],
      [sx + 6, cy - 10],
    ]);
    ctx.fill();
  }

  // 뿔 — 유일한 밝은 면. 위험은 앞에 있다
  poly(ctx, [
    [w - 2, cy],
    [w - 20, cy - 6],
    [w - 17, cy],
    [w - 20, cy + 6],
  ]);
  fillOutline(ctx, vgrad(ctx, cy - 6, cy + 6, '#e0e6ea', '#a9b2bb', '#5a6169'), 1.4);

  glow(ctx, '#f0554f', 6, () => {
    dot(ctx, w - 24, cy - 5, 1.9, '#ff7b72');
    dot(ctx, w - 24, cy + 5, 1.9, '#ff7b72');
  });
}

// ── 사수 ───────────────────────────────────────
// 세로로 길다. 실루엣 비율만으로 잡몹 중 유일하게 "선다".

function drawArcher(ctx: Ctx, w: number, h: number): void {
  contactShadow(ctx, w / 2, h - 1.5, w * 0.4);

  ctx.strokeStyle = '#22303a';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  for (const lx of [13, 21]) {
    ctx.beginPath();
    ctx.moveTo(lx, h - 18);
    ctx.lineTo(lx, h - 3);
    ctx.stroke();
  }

  // 뒤로 늘어진 겉옷 — 방향을 한 번 더 말해준다
  poly(ctx, [
    [11, 18],
    [11, h - 12],
    [3, h - 6],
    [5, 22],
  ]);
  fillOutline(ctx, '#243440', 1.4);

  poly(ctx, [
    [10, 14],
    [24, 14],
    [26, h - 16],
    [8, h - 16],
  ]);
  fillOutline(ctx, vgrad(ctx, 14, h - 16, '#a8cbd9', '#5c7d8e', '#2b3a44'));

  // 활 — 오른쪽(정면)에 붙는다
  ctx.strokeStyle = '#7e5a41';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(24, 28, 11, -1.15, 1.15);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(237,230,218,0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(24 + Math.cos(-1.15) * 11, 28 + Math.sin(-1.15) * 11);
  ctx.lineTo(24 + Math.cos(1.15) * 11, 28 + Math.sin(1.15) * 11);
  ctx.stroke();

  poly(ctx, [
    [10, 3],
    [24, 3],
    [25, 14],
    [9, 14],
  ]);
  fillOutline(ctx, vgrad(ctx, 3, 14, '#b8d6e2', '#4e6d7d', '#243440'), 1.6);

  // 조준경 — 이 몹의 정체 전부
  dot(ctx, 20, 8.5, 4.6, OUTLINE);
  glow(ctx, '#f0554f', 7, () => {
    ctx.beginPath();
    ctx.arc(20, 8.5, 3.1, 0, Math.PI * 2);
    ctx.strokeStyle = '#f0554f';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    dot(ctx, 20, 8.5, 1.1, '#ff7b72');
  });
  ctx.strokeStyle = 'rgba(240,85,79,0.5)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(25, 8.5);
  ctx.lineTo(33, 8.5);
  ctx.stroke();
}

// ── 자폭체 ─────────────────────────────────────
// 완전한 원 + 좌우대칭. 스케일 애니메이션으로 부풀릴 때 형태가 안 무너진다.

function drawBomber(ctx: Ctx, w: number, h: number): void {
  const cx = w / 2;
  const cy = h * 0.55;
  const r = 15;
  const rnd = prng(4021);
  contactShadow(ctx, cx, h - 1.5, r * 0.85);

  // 짧은 다리
  ctx.strokeStyle = '#1a1210';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  for (const lx of [cx - 6, cx + 6]) {
    ctx.beginPath();
    ctx.moveTo(lx, cy + r - 3);
    ctx.lineTo(lx, h - 2.5);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  fillOutline(ctx, radial(ctx, cx - 5, cy - 6, r * 1.7, '#6a4a3a', '#1a1210'));

  // 균열에서 새어나오는 열 — "안에 뭔가 차 있다"
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = '#ff6a21';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.shadowColor = '#ff6a21';
  ctx.shadowBlur = 6;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4;
    jagged(ctx, [cx, cy], [cx + Math.cos(a) * r * 1.05, cy + Math.sin(a) * r * 1.05], 3, 5, rnd);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, 7.5, 0, Math.PI * 2);
  ctx.fillStyle = radial(ctx, cx, cy, 7.5, 'rgba(255,243,220,0.9)', 'rgba(255,106,33,0)');
  ctx.fill();
  ctx.restore();

  // 심지
  ctx.strokeStyle = '#8a7b62';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r + 1);
  ctx.quadraticCurveTo(cx + 3, cy - r - 4, cx + 7, cy - r - 4.5);
  ctx.stroke();
  glow(ctx, '#ffa24b', 8, () => {
    dot(ctx, cx + 7.5, cy - r - 5, 2.4, '#fff3dc');
  });

  // 눈
  dot(ctx, cx - 6, cy - 3, 2.6, OUTLINE);
  dot(ctx, cx + 6, cy - 3, 2.6, OUTLINE);
  glow(ctx, '#ff6a21', 5, () => {
    dot(ctx, cx - 6, cy - 3, 1.3, '#ffa24b');
    dot(ctx, cx + 6, cy - 3, 1.3, '#ffa24b');
  });
}

// ── 방패병 ─────────────────────────────────────
// 오른쪽(정면)에만 큰 판이 붙는다. 좌우 비대칭이 곧 §5.3 "후방 약점" 교육이다.

function drawShield(ctx: Ctx, w: number, h: number): void {
  contactShadow(ctx, w * 0.45, h - 1.5, w * 0.36);

  // 다리
  ctx.fillStyle = '#242b31';
  ctx.fillRect(15, h - 14, 7, 12);
  ctx.fillRect(26, h - 14, 7, 12);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(15, h - 14, 7, 12);
  ctx.strokeRect(26, h - 14, 7, 12);

  poly(ctx, [
    [12, 16],
    [34, 16],
    [36, h - 12],
    [10, h - 12],
  ]);
  fillOutline(ctx, vgrad(ctx, 16, h - 12, '#8f99a3', '#4a535c', '#1c2126'));

  poly(ctx, [
    [17, 5],
    [30, 5],
    [31, 16],
    [16, 16],
  ]);
  fillOutline(ctx, vgrad(ctx, 5, 16, '#a9b2bb', '#5c666e', '#232a2f'), 1.6);
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(19, 9, 10, 2.6);
  dot(ctx, 22, 10.2, 0.9, '#a8cbd9');
  dot(ctx, 27, 10.2, 0.9, '#a8cbd9');

  // ★ 후방 배기구 — 화면에서 유일한 난색. "뒤로 돌아라"를 색으로 말한다
  ctx.save();
  roundRectPath(ctx, 7, 24, 5, 14, 2);
  ctx.fillStyle = OUTLINE;
  ctx.fill();
  ctx.shadowColor = '#ff6a21';
  ctx.shadowBlur = 9;
  roundRectPath(ctx, 8.2, 25.5, 2.6, 11, 1.3);
  ctx.fillStyle = '#b33a08';
  ctx.fill();
  ctx.fillStyle = '#ff6a21';
  ctx.fillRect(8.9, 27, 1.2, 8);
  ctx.restore();

  // 방패 — 몸통보다 밝고 크다
  roundRectPath(ctx, 35, 7, 14, h - 15, 3);
  fillOutline(ctx, vgrad(ctx, 7, h - 8, '#ccd5db', '#79838c', '#3a4249'), 2);
  ctx.strokeStyle = 'rgba(11,10,8,0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(42, 9);
  ctx.lineTo(42, h - 10);
  ctx.stroke();
  dot(ctx, 42, h / 2, 4.4, '#b6c0c8');
  ctx.beginPath();
  ctx.arc(42, h / 2, 4.4, 0, Math.PI * 2);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  for (const ry of [11, h / 2, h - 14]) {
    dot(ctx, 37.5, ry, 1, 'rgba(11,10,8,0.7)');
    dot(ctx, 46.5, ry, 1, 'rgba(11,10,8,0.7)');
  }
}

// ── 소환사 ─────────────────────────────────────
// 다리가 없다. 아래를 너덜너덜하게 끊고 그림자를 띄워 "떠 있음"을 만든다.

function drawSummon(ctx: Ctx, w: number, h: number): void {
  const cx = w / 2;
  const hem = h - 10;

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, h - 3, 12, 2.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.fill();
  ctx.restore();

  // 로브 — 아랫단은 삼각 톱니로 끊는다
  ctx.beginPath();
  ctx.moveTo(cx, 5);
  ctx.bezierCurveTo(cx + 9, 7, cx + 13, 22, cx + 16, hem);
  const teeth = 6;
  for (let i = 0; i <= teeth; i++) {
    const x = cx + 16 - (32 * i) / teeth;
    ctx.lineTo(x, hem + (i % 2 === 0 ? 0 : 7));
  }
  ctx.bezierCurveTo(cx - 13, 22, cx - 9, 7, cx, 5);
  ctx.closePath();
  fillOutline(ctx, vgrad(ctx, 5, hem, '#4d5b78', '#232b3a', '#0d1016'));

  // 후드 안쪽 — 이 게임에서 가장 어두운 면
  ctx.beginPath();
  ctx.ellipse(cx, 15, 8, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#05060a';
  ctx.fill();
  glow(ctx, '#9b59d0', 7, () => {
    dot(ctx, cx - 3, 15, 1.7, '#be8ce8');
    dot(ctx, cx + 3, 15, 1.7, '#be8ce8');
  });

  // 소매
  poly(ctx, [
    [cx + 10, 24],
    [cx + 18, 30],
    [cx + 14, 38],
    [cx + 9, 34],
  ]);
  fillOutline(ctx, '#1b2231', 1.2);
  poly(ctx, [
    [cx - 10, 24],
    [cx - 18, 30],
    [cx - 14, 38],
    [cx - 9, 34],
  ]);
  fillOutline(ctx, '#1b2231', 1.2);

  // 소환진 — 방치하면 늘어나는 몹이라는 예고
  ctx.save();
  ctx.shadowColor = '#9b59d0';
  ctx.shadowBlur = 8;
  ctx.strokeStyle = '#9b59d0';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(cx + 15, 12, 6.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
    ctx.moveTo(cx + 15, 12);
    ctx.lineTo(cx + 15 + Math.cos(a) * 6.5, 12 + Math.sin(a) * 6.5);
  }
  ctx.stroke();
  ctx.restore();
}

// ── 골렘 / 보스 ────────────────────────────────
// 하나의 함수가 둘을 그린다. 보스는 "본 적 있는 것의 확대·강화판"이어야
// 처음 봤을 때 무엇인지 즉시 알고, 동시에 압도된다.

interface GolemOpts {
  /** 녹슨 쇠를 섞는다 (§5.3 녹슨 망치 골렘) */
  rust: boolean;
  /** 오른팔을 망치로 바꾼다 */
  hammer: boolean;
  /** 균열 밝기 */
  heat: number;
  /** 부서진 왕관 */
  crown: boolean;
}

function drawGolem(ctx: Ctx, w: number, h: number, o: GolemOpts): void {
  const rnd = prng(o.hammer ? 90210 : 1337);
  const P = (u: number, v: number): Pt => [u * w, v * h];
  const body = o.rust
    ? vgrad(ctx, h * 0.12, h, '#8a6a4c', '#4b3a2c', '#181310')
    : vgrad(ctx, h * 0.12, h, '#79858f', '#3b444d', '#161b20');
  const plate = o.rust
    ? vgrad(ctx, h * 0.1, h * 0.5, '#a9855c', '#61492f', '#221a12')
    : vgrad(ctx, h * 0.1, h * 0.5, '#95a0aa', '#4d5760', '#1d2227');
  const lw = Math.max(2, w * 0.028);

  contactShadow(ctx, w * 0.5, h - 2, w * 0.42);

  // 다리
  poly(ctx, [P(0.18, 0.68), P(0.36, 0.68), P(0.38, 0.98), P(0.15, 0.98)]);
  fillOutline(ctx, body, lw);
  poly(ctx, [P(0.6, 0.68), P(0.78, 0.68), P(0.8, 0.98), P(0.58, 0.98)]);
  fillOutline(ctx, body, lw);

  // 왼팔(뒤)
  poly(ctx, [P(0.07, 0.38), P(0.22, 0.34), P(0.24, 0.64), P(0.08, 0.68)]);
  fillOutline(ctx, body, lw);
  poly(ctx, [P(0.05, 0.62), P(0.26, 0.58), P(0.28, 0.78), P(0.06, 0.82)]);
  fillOutline(ctx, plate, lw);

  // 몸통
  poly(ctx, [
    P(0.16, 0.28),
    P(0.34, 0.16),
    P(0.64, 0.16),
    P(0.84, 0.28),
    P(0.78, 0.7),
    P(0.2, 0.7),
  ]);
  fillOutline(ctx, body, lw);

  // 판 이음매
  ctx.strokeStyle = 'rgba(11,10,8,0.55)';
  ctx.lineWidth = Math.max(1, w * 0.016);
  ctx.beginPath();
  ctx.moveTo(w * 0.19, h * 0.45);
  ctx.lineTo(w * 0.8, h * 0.45);
  ctx.moveTo(w * 0.5, h * 0.45);
  ctx.lineTo(w * 0.5, h * 0.7);
  ctx.stroke();

  // 머리 — 어깨 사이에 파묻힌다. 작을수록 몸이 커 보인다
  poly(ctx, [P(0.4, 0.05), P(0.62, 0.05), P(0.65, 0.19), P(0.37, 0.19)]);
  fillOutline(ctx, plate, lw);
  ctx.save();
  ctx.shadowColor = '#ff6a21';
  ctx.shadowBlur = 10 * o.heat;
  ctx.fillStyle = o.heat > 1 ? '#ffa24b' : '#ff6a21';
  ctx.fillRect(w * 0.42, h * 0.1, w * 0.07, h * 0.024);
  ctx.fillRect(w * 0.54, h * 0.1, w * 0.07, h * 0.024);
  ctx.restore();

  if (o.crown) {
    for (const u of [0.42, 0.5, 0.58]) {
      poly(ctx, [P(u - 0.03, 0.05), P(u, 0.0), P(u + 0.03, 0.05)]);
      fillOutline(ctx, '#d8a43a', 1.4);
    }
  }

  // 어깨 — 실루엣의 폭을 결정하는 부분
  poly(ctx, [P(0.035, 0.22), P(0.26, 0.11), P(0.3, 0.34), P(0.07, 0.4)]);
  fillOutline(ctx, plate, lw);
  poly(ctx, [P(0.965, 0.2), P(0.72, 0.09), P(0.68, 0.34), P(0.93, 0.42)]);
  fillOutline(ctx, plate, lw);

  if (o.hammer) {
    // 망치 자루
    ctx.save();
    ctx.translate(w * 0.8, h * 0.42);
    ctx.rotate(0.25);
    ctx.fillStyle = '#4a3227';
    ctx.fillRect(-w * 0.03, 0, w * 0.06, h * 0.3);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = lw * 0.7;
    ctx.strokeRect(-w * 0.03, 0, w * 0.06, h * 0.3);
    ctx.restore();
    // 망치 머리 — 화면에서 가장 큰 단일 덩어리
    poly(ctx, [P(0.66, 0.5), P(0.985, 0.45), P(0.985, 0.81), P(0.66, 0.86)]);
    fillOutline(ctx, plate, lw);
    for (let i = 0; i < 4; i++) {
      dot(
        ctx,
        w * (0.72 + (i % 2) * 0.16),
        h * (0.56 + Math.floor(i / 2) * 0.16),
        w * 0.014,
        'rgba(11,10,8,0.55)',
      );
    }
    ctx.fillStyle = 'rgba(255,244,224,0.14)';
    ctx.fillRect(w * 0.67, h * 0.5, w * 0.32, h * 0.04);
  } else {
    // 오른팔 — 왼팔보다 크다. 비대칭이 무게를 만든다
    poly(ctx, [P(0.93, 0.4), P(0.74, 0.36), P(0.72, 0.66), P(0.91, 0.7)]);
    fillOutline(ctx, body, lw);
    poly(ctx, [P(0.965, 0.62), P(0.68, 0.58), P(0.66, 0.84), P(0.985, 0.88)]);
    fillOutline(ctx, plate, lw);
  }

  // 균열 — 골렘 계열의 정체성. 안쪽이 아직 뜨겁다
  ctx.save();
  ctx.strokeStyle = o.heat > 1 ? '#ffa24b' : '#ff6a21';
  ctx.lineWidth = Math.max(1.2, w * 0.02);
  ctx.lineCap = 'round';
  ctx.shadowColor = '#ff6a21';
  ctx.shadowBlur = 9 * o.heat;
  jagged(ctx, P(0.24, 0.3), P(0.46, 0.66), 4, w * 0.09, rnd);
  ctx.stroke();
  jagged(ctx, P(0.72, 0.26), P(0.56, 0.6), 4, w * 0.08, rnd);
  ctx.stroke();
  if (o.heat > 1) {
    jagged(ctx, P(0.3, 0.72), P(0.42, 0.95), 3, w * 0.06, rnd);
    ctx.stroke();
  }
  ctx.restore();

  if (o.rust) {
    // 놋쇠 띠 — 보스만 가지는 유일한 장식. "이름이 있는 것"의 표식
    ctx.fillStyle = '#8c6a22';
    ctx.fillRect(w * 0.2, h * 0.34, w * 0.6, h * 0.05);
    ctx.fillStyle = '#d0a848';
    ctx.fillRect(w * 0.2, h * 0.34, w * 0.6, h * 0.016);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(w * 0.2, h * 0.34, w * 0.6, h * 0.05);
  }
}

// ── 등록 ───────────────────────────────────────

const DRAW: Record<MobKind, (ctx: Ctx, w: number, h: number) => void> = {
  slime: drawSlime,
  charger: drawCharger,
  archer: drawArcher,
  bomber: drawBomber,
  shield: drawShield,
  summon: drawSummon,
  golem: (ctx, w, h) => drawGolem(ctx, w, h, { rust: false, hammer: false, heat: 1, crown: false }),
  boss1: (ctx, w, h) => drawGolem(ctx, w, h, { rust: true, hammer: true, heat: 1.6, crown: true }),
};

export function mobTextureKey(kind: MobKind): string {
  return `mob-${kind}`;
}

function paint(
  scene: Phaser.Scene,
  key: string,
  w: number,
  h: number,
  draw: (ctx: Ctx, w: number, h: number) => void,
  replace: boolean,
): void {
  const has = scene.textures.exists(key);
  if (has && !replace) return;

  /**
   * ⚠ 다시 구울 때 textures.remove() 를 부르면 안 된다.
   *
   * remove() 는 TextureSource.destroy() 까지 내려가 **glTexture 를 null 로** 만든다.
   * 그 프레임을 아직 들고 있는 오브젝트가 하나라도 남아 있으면 다음 렌더에서
   *   TypeError: Cannot read properties of null (reading 'glTexture')
   * 가 나고 렌더 루프가 통째로 죽어 화면이 검게 변한다(HUD 는 DOM 이라 남는다).
   *
   * 실제 경로: 대시 잔상(ghost)은 플레이어 포즈 텍스처를 230ms 동안 참조한다.
   * 그 사이에 드랍을 주워 자동 장착되면 rebakeLook() 이 같은 키를 다시 굽는데,
   * 플레이어 스프라이트는 setTexture 로 갱신돼도 잔상은 죽은 프레임을 든 채 남는다.
   *
   * 규격이 같으면 캔버스 위에 다시 그리고 refresh() 만 한다 — 프레임 객체가
   * 그대로라 누가 참조하고 있든 안전하고, 다음 프레임부터 새 그림이 보인다.
   */
  let tex = has ? (scene.textures.get(key) as Phaser.Textures.CanvasTexture) : null;
  if (tex && !(typeof tex.refresh === 'function' && tex.width === w && tex.height === h)) {
    scene.textures.remove(key); // 캔버스 텍스처가 아니거나 규격이 다르면 어쩔 수 없다
    tex = null;
  }
  if (!tex) tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  const ctx = tex.context;
  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  draw(ctx, w, h);
  tex.refresh();
}

/** BootScene 에서 1회. 이후 Mob 은 mobTextureKey(kind) 로만 참조한다 */
export function ensureMobTextures(scene: Phaser.Scene): void {
  for (const k of Object.keys(SIZE) as MobKind[]) {
    const [w, h] = SIZE[k];
    paint(scene, mobTextureKey(k), w, h, DRAW[k], false);
  }
}

// ── 플레이어 ───────────────────────────────────
// 몹이 차가운 만큼 플레이어는 따뜻해야 한다. 화면에서 주황·놋쇠를 찾으면
// 그게 나다. 머리/몸/다리 3분할과 앞머리·목도리로 정면을 만든다.
// 기본 방향은 오른쪽 — Phaser setFlipX 규약(GDD §6.2(5))을 따른다.

type Pose = 'idle' | 'runA' | 'runB' | 'jump' | 'atkA' | 'atkB';

const PLAYER_W = 30;
const PLAYER_H = 46;

const SKIN = '#e8cfa8';
const HAIR = '#2b241a';
const TUNIC_HI = '#e0722a';
const TUNIC = '#8c3410';
const TUNIC_LO = '#401307';
const LEATHER = '#4a3227';
const BOOT = '#2b1e16';
const BRASS = '#d8a43a';
const SCARF = '#f0c86a';

// ── 페이퍼돌 (착장 시각화) ──────────────────────
// 리깅(Spine)·메시 변형 대신 **레이어 합성**을 쓴다 — 장비가 바뀌면 같은 키로
// 텍스처를 다시 굽는다. 46px 캔버스 4장이라 재베이크는 밀리초 단위다.

/** 캐릭터에 실제로 입혀지는 것들. null = 기본 모습. 'hammer' 는 로비의 대장장이 전용 */
export interface PlayerLook {
  weapon: WeaponClass | 'hammer' | null;
  helm: Tier | null;
  chest: Tier | null;
  legs: Tier | null;
  avatar: { hair: string | null; top: string | null; bottom: string | null; back: string | null };
  /**
   * 무기 외형 시드 — 아이템의 Visual(bladeId/hiltId/paletteId)에서 온다.
   * 같은 클래스라도 아이템마다 날 색·길이·자루가 달라야 "새 무기를 얻었다"가 보인다.
   */
  weaponVisual?: { bladeId: number; hiltId: number; paletteId: number } | null;
}

/** 날 색 팔레트 — paletteId 로 고른다. 강철·서리·잉걸·놋쇠·그림자·뼈… */
const BLADE_PALETTE: readonly string[] = [
  '#c4ccd2', // 강철
  '#a8d4e8', // 서리
  '#e8a34b', // 달군 쇠
  '#d8c48a', // 놋쇠
  '#8e93c9', // 어스름
  '#e0dcc8', // 뼈
  '#9fc2a0', // 이끼 낀 쇠
  '#c98a8a', // 녹슨 피
  '#bfa9d8', // 자석(磁)
  '#8fa0a8', // 무명 강철
];
const HILT_PALETTE: readonly string[] = ['#4a3227', '#2f2a24', '#5d4433', '#3a3f4a', '#54463a'];

export const DEFAULT_LOOK: PlayerLook = {
  weapon: 'sword',
  helm: null,
  chest: null,
  legs: null,
  avatar: { hair: null, top: null, bottom: null, back: null },
};

/** 등급 트림 = UI 의 TIER_COLOR — 화면 어디서든 같은 등급은 같은 색이다 */
const TIER_TRIM = TIER_COLOR;

/** 방어구 기본 금속색 — 등급 트림이 그 위에 얹힌다 */
const ARMOR = '#6a7076';
const ARMOR_LO = '#43484d';

function drawPlayer(
  ctx: Ctx,
  w: number,
  h: number,
  pose: Pose,
  look: PlayerLook = DEFAULT_LOOK,
): void {
  const bob = pose === 'runB' ? 1 : pose === 'atkB' ? 1 : 0;
  const airborne = pose === 'jump';
  const atk = pose === 'atkA' || pose === 'atkB';
  const top = 3 + bob;

  if (!airborne) contactShadow(ctx, w * 0.5, h - 1.5, 9);

  // 공격 포즈 — 몸을 통째로 앞으로 기울인다. 이 한 줄이 "휘둘렀다"를 만든다
  if (atk) {
    ctx.save();
    ctx.translate(w * 0.5, h);
    ctx.rotate(pose === 'atkA' ? -0.1 : 0.13);
    ctx.translate(-w * 0.5, -h);
  }

  // 등 뒤 망토 (아바타 back) — 모든 것보다 먼저, 몸 뒤에 깔린다
  if (look.avatar.back !== null) {
    ctx.beginPath();
    ctx.moveTo(11, 15 + bob);
    ctx.quadraticCurveTo(2, 24 + bob, 4, 40 + bob - (airborne ? 5 : 0));
    ctx.lineTo(13, 33 + bob);
    ctx.closePath();
    ctx.fillStyle = look.avatar.back === 'ava_wolf_cloak' ? '#6d5b48' : '#54463a';
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 다리 — 각반(legs)을 입으면 가죽이 금속으로 바뀐다
  ctx.strokeStyle = look.legs !== null ? ARMOR_LO : LEATHER;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  const legs: readonly (readonly [number, number, number, number])[] = airborne
    ? [
        [12, 31, 8, 39],
        [18, 31, 23, 37],
      ]
    : pose === 'runA'
      ? [
          [12, 31, 7, 42],
          [18, 31, 24, 41],
        ]
      : pose === 'runB'
        ? [
            [12, 31, 10, 42],
            [18, 31, 21, 43],
          ]
        : [
            [12, 31, 11, 43],
            [18, 31, 20, 43],
          ];
  for (const [x0, y0, x1, y1] of legs) {
    ctx.beginPath();
    ctx.moveTo(x0, y0 + bob);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.strokeStyle = look.legs !== null ? ARMOR : BOOT;
  ctx.lineWidth = 5.5;
  for (const [, , x1, y1] of legs) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + 3, y1);
    ctx.stroke();
  }
  // 각반 트림 — 정강이에 등급색 한 줄. 작아도 색은 읽힌다
  if (look.legs !== null) {
    ctx.strokeStyle = TIER_TRIM[look.legs];
    ctx.lineWidth = 1.6;
    for (const [x0, y0, x1, y1] of legs) {
      ctx.beginPath();
      ctx.moveTo((x0 + x1) / 2, (y0 + bob + y1) / 2);
      ctx.lineTo(x1, y1 - 1);
      ctx.stroke();
    }
  }

  // 목도리 — 뒤(왼쪽)로 흐른다. 정지해 있어도 방향이 읽힌다
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(12, 16 + bob);
  ctx.quadraticCurveTo(4, 13 + bob - (airborne ? 4 : 0), 1, 17 + bob - (airborne ? 5 : 0));
  ctx.quadraticCurveTo(5, 18 + bob, 12, 20 + bob);
  ctx.closePath();
  ctx.fillStyle = SCARF;
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // 몸통 — 갑옷(chest)을 입으면 튜닉이 금속 흉갑으로
  poly(ctx, [
    [10, 15 + bob],
    [21, 15 + bob],
    [23, 32 + bob],
    [9, 32 + bob],
  ]);
  if (look.chest !== null) {
    fillOutline(ctx, vgrad(ctx, 15 + bob, 32 + bob, '#8b9299', ARMOR, ARMOR_LO), 1.6);
    // 어깨선 트림 — 등급색
    ctx.strokeStyle = TIER_TRIM[look.chest];
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(10, 16.5 + bob);
    ctx.lineTo(21, 16.5 + bob);
    ctx.stroke();
  } else {
    fillOutline(ctx, vgrad(ctx, 15 + bob, 32 + bob, TUNIC_HI, TUNIC, TUNIC_LO), 1.6);
  }

  // 앞치마 (아바타 top) — 몸통 위에 얹히는 가죽 판
  if (look.avatar.top !== null) {
    poly(ctx, [
      [12, 18 + bob],
      [20, 18 + bob],
      [21.5, 31 + bob],
      [10.5, 31 + bob],
    ]);
    ctx.fillStyle = look.avatar.top === 'ava_forge_apron' ? '#5d4433' : '#4d4438';
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 허리띠 — 놋쇠는 사람을 가리킨다(tokens.css R1)
  ctx.fillStyle = LEATHER;
  ctx.fillRect(9.5, 26 + bob, 13.5, 3.4);
  ctx.fillStyle = BRASS;
  ctx.fillRect(14.5, 26.4 + bob, 3, 2.6);

  // 들고 있는 무기 — 클래스별 실루엣 (페이퍼돌의 핵심 레이어).
  // 손보다 먼저 그려 그립이 손에 덮이게 한다. 캔버스가 30px 라 길이를 조절해 잘림을 막는다.
  if (look.weapon !== null) {
    // 공격 프레임에서는 손이 머리 위(A)로 갔다가 앞아래(B)로 내려온다
    const hx = atk ? (pose === 'atkA' ? 22 : 27) : airborne ? 26.5 : pose === 'runA' ? 25 : 23.2;
    const hy = atk
      ? pose === 'atkA'
        ? 12
        : 24 + bob
      : airborne
        ? 12
        : pose === 'runA'
          ? 26 + bob
          : 28 + bob;
    const dx = atk
      ? pose === 'atkA'
        ? 0.42
        : 0.95
      : airborne
        ? 0.3
        : pose === 'runA'
          ? 0.58
          : 0.6;
    const dy = atk ? (pose === 'atkA' ? -0.91 : 0.3) : airborne ? -0.94 : 0.78;
    const cap = atk ? 12 : pose === 'runA' ? 8 : 10;
    ctx.lineCap = 'butt';

    // 아이템별 외형 — 같은 '검'도 날 색·길이·자루가 다르다
    const wv = look.weaponVisual ?? null;
    const bladeColor = BLADE_PALETTE[(wv?.paletteId ?? 0) % BLADE_PALETTE.length] ?? '#c4ccd2';
    const hiltColor = HILT_PALETTE[(wv?.hiltId ?? 0) % HILT_PALETTE.length] ?? LEATHER;
    /** -1 ~ +2px 길이 편차 — bladeId 가 형태의 개성을 만든다 */
    const lenBias = ((wv?.bladeId ?? 0) % 4) - 1;
    const widthBias = (wv?.bladeId ?? 0) % 3 === 2 ? 0.7 : 0; // 3개 중 하나는 두껍다

    const line = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      color: string,
      width: number,
    ): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    };
    /** 손에서 (dx,dy) 방향으로 뻗는 외곽+심 이중선 */
    const blade = (len: number, coreColor: string, coreW: number, outW: number): void => {
      line(hx - dx * 2, hy - dy * 2, hx + dx * len, hy + dy * len, OUTLINE, outW);
      line(
        hx + dx * 1.5,
        hy + dy * 1.5,
        hx + dx * (len - 0.5),
        hy + dy * (len - 0.5),
        coreColor,
        coreW,
      );
    };
    const guard = (): void =>
      line(hx + dy * 2.4, hy - dx * 2.4, hx - dy * 2.4, hy + dx * 2.4, BRASS, 1.6);

    switch (look.weapon) {
      case 'greatsword':
        blade(Math.min(cap + 3 + lenBias, 12), bladeColor, 3.2 + widthBias, 4.8 + widthBias);
        guard();
        break;
      case 'dagger':
        blade(6 + Math.max(0, lenBias), bladeColor, 2 + widthBias, 3.2 + widthBias);
        guard();
        break;
      case 'spear': {
        // 장봉은 손에서 위아래로 길게 — 세로로 세워 든다
        line(hx, hy + 8, hx + 2, hy - 14, hiltColor, 2.6);
        line(hx + 1.6, hy - 13, hx + 2.4, hy - 17 - lenBias, bladeColor, 2.4 + widthBias);
        break;
      }
      case 'axe': {
        blade(7, hiltColor, 2.4, 3.6); // 자루
        const ax = hx + dx * 6;
        const ay = hy + dy * 6;
        ctx.fillStyle = bladeColor;
        ctx.beginPath();
        ctx.moveTo(ax, ay - 3.4);
        ctx.lineTo(ax + 4.2, ay - 1.8);
        ctx.lineTo(ax + 4.2, ay + 1.8);
        ctx.lineTo(ax, ay + 3.4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 1;
        ctx.stroke();
        break;
      }
      case 'hammer': {
        // 로비의 대장장이 — 어깨에 걸친 네모 쇠머리 망치 (일러스트와 같은 포즈)
        line(hx, hy, hx + 3.5, hy - 11, LEATHER, 2.6); // 자루: 손에서 어깨 위로
        ctx.fillStyle = '#aab2b8';
        ctx.fillRect(hx + 0.6, hy - 15.5, 7, 5.4);
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 1;
        ctx.strokeRect(hx + 0.6, hy - 15.5, 7, 5.4);
        break;
      }
      case 'bow': {
        // 활 — 손 앞의 곡선 + 시위
        ctx.strokeStyle = '#8a6f4a';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(hx + 1, hy, 7.5, -Math.PI * 0.42, Math.PI * 0.42);
        ctx.stroke();
        line(hx + 3.6, hy - 7, hx + 3.6, hy + 7, '#d8dee4', 0.9);
        break;
      }
      case 'gun': {
        // 권총 — 짧은 총열 + 그립
        line(hx - 1, hy, hx + 6.5, hy - 1, '#3d4348', 3);
        line(hx - 0.5, hy + 0.5, hx - 2, hy + 3.5, LEATHER, 2.6);
        break;
      }
      case 'staff': {
        // 지팡이 — 세로 장대 + 머리의 보석
        line(hx, hy + 8, hx + 1.5, hy - 13 - lenBias, hiltColor, 2.4);
        ctx.fillStyle = '#c9aaff';
        ctx.beginPath();
        ctx.arc(hx + 1.8, hy - 14.5, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 0.8;
        ctx.stroke();
        break;
      }
      default:
        blade(cap + lenBias, bladeColor, 2.2 + widthBias, 3.6 + widthBias); // sword
        guard();
    }
    ctx.lineCap = 'round';
  }

  // 앞팔
  ctx.strokeStyle = TUNIC_LO;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(20, 18 + bob);
  if (airborne) ctx.lineTo(26, 12);
  else if (pose === 'runA') ctx.lineTo(25, 26 + bob);
  else ctx.lineTo(23, 28 + bob);
  ctx.stroke();
  ctx.strokeStyle = SKIN;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  if (airborne) {
    ctx.moveTo(25, 13);
    ctx.lineTo(27, 11);
  } else if (pose === 'runA') {
    ctx.moveTo(24, 25 + bob);
    ctx.lineTo(26, 27 + bob);
  } else {
    ctx.moveTo(22.5, 27 + bob);
    ctx.lineTo(24, 29 + bob);
  }
  ctx.stroke();

  // 머리
  roundRectPath(ctx, 10, top, 13, 13, 4);
  fillOutline(ctx, SKIN, 1.6);

  if (look.helm !== null) {
    // 투구 — 머리 위 금속 캡. 앞머리는 안 보인다
    ctx.beginPath();
    ctx.moveTo(9.5, top + 6.5);
    ctx.quadraticCurveTo(9.5, top - 2.5, 16.5, top - 2.5);
    ctx.quadraticCurveTo(23.5, top - 2.5, 23.5, top + 6.5);
    ctx.lineTo(21.5, top + 6.5);
    ctx.quadraticCurveTo(21, top + 1, 16.5, top + 1);
    ctx.quadraticCurveTo(12, top + 1, 11.5, top + 6.5);
    ctx.closePath();
    ctx.fillStyle = ARMOR;
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // 이마의 등급 트림
    ctx.strokeStyle = TIER_TRIM[look.helm];
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(10.5, top + 5.5);
    ctx.quadraticCurveTo(16.5, top + 3.5, 22.5, top + 5.5);
    ctx.stroke();
  } else {
    // 앞머리는 뒤통수(왼쪽)에서 정수리를 덮고 오른쪽으로 짧게 떨어진다.
    // 아바타 hair 는 색과 볼륨을 바꾼다 (잿빛 갈기)
    const hairColor = look.avatar.hair === 'ava_ashen_mane' ? '#b9b3a8' : HAIR;
    ctx.beginPath();
    ctx.moveTo(9.5, top + 6);
    ctx.quadraticCurveTo(9, top - 2, 17, top - 1);
    ctx.quadraticCurveTo(23.5, top, 23.5, top + 5.5);
    ctx.lineTo(20, top + 4);
    ctx.quadraticCurveTo(15, top + 2.5, 12, top + 7);
    ctx.closePath();
    ctx.fillStyle = hairColor;
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1;
    ctx.stroke();
    if (look.avatar.hair !== null) {
      // 갈기 — 뒤로 흐르는 결 두 가닥
      ctx.strokeStyle = hairColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(10, top + 3);
      ctx.quadraticCurveTo(6.5, top + 6, 7.5, top + 11);
      ctx.stroke();
    }
  }

  dot(ctx, 19.5, top + 7.5, 1.3, OUTLINE);
  ctx.fillStyle = 'rgba(255,243,220,0.5)';
  ctx.fillRect(12, top + 1.5, 5, 1.2);

  if (atk) ctx.restore();
}

const PLAYER_POSE: Record<string, Pose> = {
  'px-player': 'idle',
  'player-idle': 'idle',
  'player-run-a': 'runA',
  'player-run-b': 'runB',
  'player-jump': 'jump',
  // 공격 2프레임 — 치켜들었다(A) 내리친다(B). 궤적만 있고 몸이 안 움직이면
  // "이펙트만 나가고 캐릭터는 가만히 있는" 싸구려 타격이 된다
  'player-atk-a': 'atkA',
  'player-atk-b': 'atkB',
};

/**
 * 플레이어 텍스처 4종.
 * ⚠ 'px-player' 는 BootScene 의 임시 사각형을 **덮어쓴다**(replace=true).
 *   기존 코드가 그 키를 그대로 쓰고 있어서, 새 키를 만들면 아무도 안 본다.
 *   호출 순서는 makeRect 이후여야 한다.
 */
export function ensurePlayerTextures(scene: Phaser.Scene): void {
  bakePlayerLook(scene, DEFAULT_LOOK);
}

/**
 * 페이퍼돌 재베이크 — 착장이 바뀔 때마다 같은 키로 4포즈를 다시 굽는다.
 * 46px 캔버스 4장이라 비용은 밀리초 단위. 스프라이트는 다음 setTexture 에서 새 그림을 집는다.
 */
export function bakePlayerLook(scene: Phaser.Scene, look: PlayerLook): void {
  for (const key of Object.keys(PLAYER_POSE)) {
    const pose = PLAYER_POSE[key] as Pose;
    paint(scene, key, PLAYER_W, PLAYER_H, (ctx, w, h) => drawPlayer(ctx, w, h, pose, look), true);
  }
}

/** 인벤토리의 아바타 미리보기 — Phaser 없이 HTML 캔버스에 같은 그림을 그린다 */
export function renderLookPreview(canvas: HTMLCanvasElement, look: PlayerLook, scale = 4): void {
  canvas.width = PLAYER_W * scale;
  canvas.height = PLAYER_H * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.scale(scale, scale);
  drawPlayer(ctx, PLAYER_W, PLAYER_H, 'idle', look);
}
