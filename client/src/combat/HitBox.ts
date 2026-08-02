/**
 * 히트박스 기하 — GDD §6.2-(4).
 *
 * ★ 판정은 스프라이트와 **완전히 분리**된다.
 *   아티스트가(또는 AI가) 무기 외형을 아무리 크게 그려도 판정은 reach/arc 숫자만 본다.
 *   그래서 이 파일에는 Phaser 의존이 없다 — 순수 수학이고, 시뮬레이터도 같은 규칙을 쓸 수 있다.
 *
 * 좌표계: 화면 좌표(y가 아래로 증가). 부채꼴은 facing 방향(+x·facing)을 중심으로 좌우 대칭.
 */

const DEG2RAD = Math.PI / 180;

/** 플레이어 그립을 원점으로 하는 부채꼴 판정 */
export interface SectorSpec {
  /** 원점 x (플레이어 grip_main) */
  x: number;
  /** 원점 y */
  y: number;
  /** 1 = 오른쪽, -1 = 왼쪽 */
  facing: 1 | -1;
  /** 사거리(px). 원점부터의 반경 */
  reach: number;
  /** 부채꼴 전체 각도(deg). facing 방향 기준 ±arc/2 */
  arc: number;
}

/** 몹 히트박스 — 스프라이트 크기가 아니라 MobSpec.radius 를 쓴다 */
export interface CircleTarget {
  x: number;
  y: number;
  radius: number;
}

/** 점 (px,py) 와 선분 (0,0)-(bx,by) 사이 거리의 제곱 */
function distToSegmentSq(px: number, py: number, bx: number, by: number): number {
  const lenSq = bx * bx + by * by;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  const dx = px - bx * t;
  const dy = py - by * t;
  return dx * dx + dy * dy;
}

/**
 * 부채꼴 ∩ 원 판정.
 *
 * 중심각 안에 없더라도 몹의 반경이 부채꼴 변에 걸치면 맞는다.
 * (안 그러면 arc 45°인 창이 "분명 닿았는데 안 맞는" 무기가 된다)
 */
export function sectorHitsCircle(s: SectorSpec, t: CircleTarget): boolean {
  // 로컬 좌표: +x 가 항상 전방
  const dx = (t.x - s.x) * s.facing;
  const dy = t.y - s.y;

  const distSq = dx * dx + dy * dy;
  const outer = s.reach + t.radius;
  if (distSq > outer * outer) return false;

  // 원점이 몹 안에 있으면 각도와 무관하게 맞는다 (몹에 파묻힌 상태)
  if (distSq <= t.radius * t.radius) return true;

  const half = (s.arc / 2) * DEG2RAD;
  if (half >= Math.PI) return true;

  if (Math.abs(Math.atan2(dy, dx)) <= half) return true;

  // 부채꼴 두 변(선분)과의 거리
  const ex = Math.cos(half) * s.reach;
  const ey = Math.sin(half) * s.reach;
  const rSq = t.radius * t.radius;
  return distToSegmentSq(dx, dy, ex, ey) <= rSq || distToSegmentSq(dx, dy, ex, -ey) <= rSq;
}

/**
 * 부채꼴 외곽 폴리곤(월드 좌표 [x0,y0,x1,y1,...]).
 * 디버그 렌더링·이펙트용. 판정에는 쓰지 않는다.
 */
export function sectorPolygon(s: SectorSpec, segments = 8): number[] {
  const pts: number[] = [s.x, s.y];
  const half = (s.arc / 2) * DEG2RAD;
  for (let i = 0; i <= segments; i++) {
    const a = -half + (2 * half * i) / segments;
    pts.push(s.x + Math.cos(a) * s.reach * s.facing, s.y + Math.sin(a) * s.reach);
  }
  return pts;
}

/**
 * 한 번의 스윙이 같은 대상을 두 번 때리지 않게 하는 기록.
 * 판정 유지 구간(active window) 동안 매 프레임 검사하므로 반드시 필요하다.
 */
export class SwingHitLog<T extends object> {
  private readonly seen = new Set<T>();

  /** 이미 맞은 대상이면 false — 처음이면 기록하고 true */
  tryHit(target: T): boolean {
    if (this.seen.has(target)) return false;
    this.seen.add(target);
    return true;
  }

  clear(): void {
    this.seen.clear();
  }

  get count(): number {
    return this.seen.size;
  }
}
