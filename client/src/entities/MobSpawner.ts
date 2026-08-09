/**
 * 스테이지 몹 배치·진행·투사체·장판. 소유: P1
 *
 * 배치 출처: GDD §5.4 + 개발문서/03 §3 STAGE_LAYOUT. 회차 스케일은 stageScale(visit).
 *
 * 설계 원칙 — "한 번에 다 나오지 않는다".
 *   30마리를 화면에 동시에 뿌리면 몹이 안 보이고 프레임도 죽는다.
 *   몹은 x좌표를 갖고 대기하다가 플레이어가 다가오면 등장하며,
 *   동시 활성 수에도 상한을 둔다. 그래야 "구간을 밀고 나간다"는 감각이 생긴다.
 */

import {
  BOSS_BASE_HP,
  DIFFICULTY_MOD,
  HIT_IFRAME_MS,
  TIER_COLOR,
  bossHp,
  stageScale,
} from '@shared/constants';
import type { Difficulty } from '@shared/types';
import Phaser from 'phaser';
import { combatNow } from '../combat/clock';
import { ARCHER_AIM_LEN, MOB_SPEC, Mob, type MobKind, type MobWorld } from './Mob';

/** 1회차 기준 배치. 회차 스케일링은 stageScale(visit).mobCount 로 곱한다 */
export const STAGE_LAYOUT: Record<number, Partial<Record<MobKind, number>>> = {
  1: { slime: 14, charger: 8 },
  2: { slime: 10, charger: 10, archer: 8, shield: 2, golem: 1 },
  3: { slime: 12, charger: 10, archer: 8, bomber: 8, shield: 3, summon: 2, golem: 1 },
};

/** STAGE_LAYOUT 에 없는 번호 = 보스방 */
export const BOSS_STAGE_NO = 4;

/** 등장 순서 — 뒤쪽 몹일수록 스테이지 후반에 배치한다 */
const PLACEMENT_ORDER: MobKind[] = [
  'slime',
  'charger',
  'archer',
  'bomber',
  'shield',
  'summon',
  'golem',
];

/** 플레이어보다 이만큼 앞에 있는 몹까지 깨운다 */
const ACTIVATE_AHEAD = 760;
/**
 * ★ 스폰 시 지면에서 띄우는 높이. **0 이나 아주 작은 값으로 두면 안 된다.**
 *
 * 지면에 딱 붙여 놓으면 반올림 한 픽셀 차이로 정적 바디 안에 박히고, 아케이드 물리는
 * 박힌 동적 바디를 밖으로 밀어내다가 아래로 빼내 버린다. 그러면 몹은 월드 바닥까지
 * 가라앉아 근접 공격이 영원히 닿지 않는다.
 *
 * 실측: 여유 6px 은 부족했고(사수가 계속 가라앉음), 이 값이면 7종 전부 정확히 선다.
 * 몹은 화면 밖(ACTIVATE_AHEAD 760px 앞)에서 깨어나므로 떨어지는 모습은 보이지 않는다.
 */
const SPAWN_CLEARANCE = 40;
/**
 * 몹을 "태어나게" 하는 높이. 지면보다 이만큼 위에서 만든 뒤 제자리로 옮긴다.
 * 생성 순간에 지면 속에 있으면 물리가 밀어낼 방향을 아래로 잡는다 — makeMob 주석 참고.
 */
const SAFE_BIRTH_Y = 400;
/** 동시에 살아있을 수 있는 스테이지 몹 수 (소환된 몹은 별도) */
const CONCURRENT_CAP = 11;
const BOLT_KEY = 'mob-bolt';
const BOLT_LIFE_MS = 3200;
const BOLT_HIT_RADIUS = 16;
const HAZARD_TICK_MS = 500;
const PLAYER_HIT_RADIUS = 16;

const C_DANGER = Phaser.Display.Color.HexStringToColor(TIER_COLOR.legendary).color;
const C_WARN = Phaser.Display.Color.HexStringToColor(TIER_COLOR.unique).color;

interface Pending {
  kind: MobKind;
  x: number;
}

interface Hazard {
  x: number;
  y: number;
  radius: number;
  damage: number;
  until: number;
  nextTick: number;
}

/** 난이도 + 회차를 한 번에 계산한다. StageScene 은 이 결과를 spawnStage 에 그대로 넘기면 된다 */
export function stageMultipliers(
  visit: number,
  difficulty: Difficulty,
): { hpMul: number; atkMul: number } {
  const s = stageScale(visit);
  const d = DIFFICULTY_MOD[difficulty];
  return { hpMul: s.hpAtk * d.hp, atkMul: s.hpAtk * d.atk };
}

/** 보스는 회차가 아니라 누적 클리어 수로 스케일한다 (GDD §5.5) */
export function bossMultipliers(
  stageClearCount: number,
  difficulty: Difficulty,
): { hpMul: number; atkMul: number } {
  return {
    hpMul: bossHp(stageClearCount, difficulty) / BOSS_BASE_HP,
    atkMul: DIFFICULTY_MOD[difficulty].atk,
  };
}

/** 같은 스테이지도 회차마다 배치가 달라야 한다 (GDD §5.4) */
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

export class MobSpawner implements MobWorld {
  readonly group: Phaser.Physics.Arcade.Group;
  readonly bolts: Phaser.Physics.Arcade.Group;

  private readonly scene: Phaser.Scene;
  private readonly ground: Phaser.Physics.Arcade.StaticGroup;
  private readonly gfx: Phaser.GameObjects.Graphics;

  private pending: Pending[] = [];
  private hazards: Hazard[] = [];
  private plannedTotal = 0;
  private killed = 0;
  private killedPlaced = 0;
  private groundTop = 0;
  private hpMul = 1;
  private atkMul = 1;
  private playerIframeUntil = 0;
  private clearedNotified = false;

  constructor(scene: Phaser.Scene, ground: Phaser.Physics.Arcade.StaticGroup) {
    this.scene = scene;
    this.ground = ground;

    this.group = scene.physics.add.group({ runChildUpdate: false });
    this.bolts = scene.physics.add.group({ allowGravity: false, runChildUpdate: false });
    scene.physics.add.collider(this.group, ground);

    // 예고선·장판·HP바는 몹 위, HUD 아래
    this.gfx = scene.add.graphics().setDepth(6);

    this.ensureBoltTexture();

    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.gfx.destroy();
    });
  }

  // ── 배치 ────────────────────────────────────────

  /**
   * @param hpMul  난이도 × 회차 배율. stageMultipliers() / bossMultipliers() 결과를 넣는다
   * @param atkMul 위와 동일
   */
  spawnStage(stageNo: number, visit: number, hpMul: number, atkMul: number): void {
    this.reset();
    this.hpMul = hpMul;
    this.atkMul = atkMul;
    this.groundTop = this.findGroundTop();

    const bounds = this.scene.physics.world.bounds;
    const layout = STAGE_LAYOUT[stageNo];

    if (!layout) {
      // 보스방 — 배치가 아니라 연출이다. 한 마리를 정면에 세운다.
      // ⚠ 진입 첫 화면(줌 1.5 = 가로 ~853px) 안에 서 있어야 한다. 방 중앙+20% 에 두면
      //   입장했는데 빈 방으로 보인다 — "보스방에 보스가 없다"로 읽힌다.
      this.plannedTotal = 1;
      this.pending = [{ kind: 'boss1', x: bounds.x + Math.min(bounds.width * 0.5, 720) }];
      return;
    }

    const rng = mulberry32(stageNo * 7919 + visit * 104729);
    const scale = stageScale(visit);

    const startX = bounds.x + 320;
    const endX = Math.max(startX + 240, bounds.right - 140);
    const span = endX - startX;

    // 종류별 총량 → 순서대로 스테이지에 깔되, 후반 몹일수록 뒤쪽으로
    const queue: Pending[] = [];
    let slot = 0;
    let slotTotal = 0;
    for (const kind of PLACEMENT_ORDER) {
      const base = layout[kind];
      if (base) slotTotal += Math.max(1, Math.round(base * scale.mobCount));
    }

    for (const kind of PLACEMENT_ORDER) {
      const base = layout[kind];
      if (!base) continue;
      const count = Math.max(1, Math.round(base * scale.mobCount));
      const elite = MOB_SPEC[kind].tier === 'elite';

      for (let i = 0; i < count; i++) {
        // 엘리트는 GDD §5.3 대로 "각 스테이지 말"에 세운다
        const at = elite ? 0.94 : (slot + 0.5) / slotTotal;
        const jitter = (rng() - 0.5) * (span / Math.max(6, slotTotal)) * 2.2;
        const x = Phaser.Math.Clamp(startX + span * at + jitter, startX, endX);
        queue.push({ kind, x });
        slot++;
      }
    }

    queue.sort((a, b) => a.x - b.x);
    this.pending = queue;
    this.plannedTotal = queue.length;
  }

  private reset(): void {
    this.group.clear(true, true);
    this.bolts.clear(true, true);
    this.pending = [];
    this.hazards = [];
    this.plannedTotal = 0;
    this.killed = 0;
    this.killedPlaced = 0;
    this.clearedNotified = false;
    this.gfx.clear();
  }

  private findGroundTop(): number {
    const bounds = this.scene.physics.world.bounds;
    let top = bounds.bottom - 40;
    for (const child of this.ground.getChildren()) {
      const body = (child as Phaser.Physics.Arcade.Sprite).body;
      if (body) top = Math.min(top, body.top);
    }
    return top;
  }

  /**
   * @param footY 몹의 **발**이 놓일 y. 스프라이트 중심이 아니다.
   *
   * ★ 스프라이트마다 물리 바디의 위치가 다르다. 원형 바디를 스프라이트 안에
   *   앉히면서 오프셋이 생기는데, 그 값이 스프라이트 높이에 따라 달라진다.
   *     슬라임  46×34 → 오프셋 y 8
   *     돌진충  56×32 → 오프셋 y 4
   *     사수    34×56 → 오프셋 y 30   ← 세로로 긴 스프라이트
   *
   *   전에는 `groundTop - radius - 6` 으로 스프라이트 중심을 잡았다. 바디가
   *   정중앙에 있다는 가정인데, 사수는 아니어서 **지면 속에 8px 박힌 채로 태어났다.**
   *   아케이드 물리는 정적 바디에 박힌 동적 바디를 밖으로 밀어내다가 아래로
   *   빼내 버리고, 사수는 월드 바닥까지 가라앉아 근접으로 절대 닿지 않았다.
   *   (스테이지 2 사수 6마리 전원이 그 상태였다)
   *
   *   그래서 만든 뒤 실제 바디 바닥을 재서 발을 지면에 맞춘다. 스프라이트가
   *   어떻게 생겼든 상관없어진다.
   */
  private makeMob(kind: MobKind, x: number, footY: number): Mob {
    // ★ 생성 자체를 지면 한참 위에서 한다.
    //   footY 로 만들면 그 순간 바디가 지면 **속**에 들어간다. 아케이드 물리는 이전
    //   프레임 위치를 보고 밀어낼 방향을 정하는데, 태어날 때부터 박혀 있으면
    //   방향을 아래로 잡아 몹을 월드 바닥까지 빼내 버린다. 그러면 근접이 영원히 안 닿는다.
    //   (사수·소환사가 실제로 그 상태였다)
    const mob = new Mob(this.scene, x, footY - SAFE_BIRTH_Y, kind, this, this.hpMul, this.atkMul);
    this.group.add(mob);

    const b = mob.body as Phaser.Physics.Arcade.Body | null;
    if (b) {
      // ⚠ body.bottom 은 생성 직후엔 아직 갱신되지 않았다(다음 물리 스텝에서 계산된다).
      //   그걸 읽어서 보정했다가 전 몹이 월드 밖으로 튀어나갔다.
      //   대신 생성자에서 이미 확정된 값(offset·height)으로 직접 계산한다.
      //     바디바닥 = (스프라이트상단 + offset.y) + body.height
      //     스프라이트상단 = y - height * originY
      mob.y = footY - SPAWN_CLEARANCE + mob.height * mob.originY - b.offset.y - b.height;
      b.reset(mob.x, mob.y);
    }
    return mob;
  }

  // ── 조회 ────────────────────────────────────────

  get alive(): number {
    let n = 0;
    for (const child of this.group.getChildren()) {
      if ((child as Mob).active) n++;
    }
    return n;
  }

  get total(): number {
    return this.plannedTotal;
  }

  get remaining(): number {
    return this.pending.length + this.alive;
  }

  /** 결과 카드용 — 소환된 몹까지 포함한 총 처치 수 */
  get killCount(): number {
    return this.killed;
  }

  /**
   * 진행도용 — **배치된 몹만** 센다.
   * 분모(total = plannedTotal)에 소환 몹이 안 들어가므로 분자도 같아야 한다.
   * 섞어 쓰면 소환사를 방치할수록 진행도가 100% 를 넘고, 플레이어는 뭐가
   * 남았는지 알 방법이 없어진다.
   */
  get placedKillCount(): number {
    return this.killedPlaced;
  }

  get cleared(): boolean {
    return this.pending.length === 0 && this.alive === 0;
  }

  // ── 프레임 ───────────────────────────────────────

  update(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    this.releasePending(player);

    this.gfx.clear();
    this.drawHazards(time);

    for (const child of this.group.getChildren().slice()) {
      const mob = child as Mob;
      if (mob.isDead) {
        this.reap(mob);
        continue;
      }
      if (!mob.active) continue;
      this.keepAboveGround(mob);
      mob.think(time, player);
      mob.drawTelegraph(this.gfx, time);
      this.contactCheck(mob, player, time);
    }

    this.updateBolts(time, player);
    this.tickHazards(time, player);

    if (!this.clearedNotified && this.cleared && this.plannedTotal > 0) {
      this.clearedNotified = true;
      this.scene.events.emit('stage-cleared');
    }
  }

  /**
   * 빠르고 큰 몹이 Arcade 충돌 분리 한계를 넘어 지면 안으로 누적되는 것을 막는다.
   * 바디의 발이 지면보다 아래인 경우에만 침투한 픽셀만큼 정확히 되돌린다.
   *
   * ⚠ body.reset() 은 내부에서 stop() 을 불러 X 속도까지 0으로 만든다 —
   * 돌진 중 한 프레임 지면에 박히면 mode 는 'dash' 인데 속도만 꺼진 채 굳는다.
   * Y 좌표만 옮기고 바디를 다시 읽는다.
   */
  private keepAboveGround(mob: Mob): void {
    const body = mob.body as Phaser.Physics.Arcade.Body | null;
    if (!body || body.bottom <= this.groundTop) return;
    mob.y -= body.bottom - this.groundTop;
    body.updateFromGameObject();
    // ⚠ postUpdate 는 (position - prevFrame) 을 스프라이트에 **다시 더한다**.
    //   prevFrame 을 같이 옮기지 않으면 이 보정이 두 번 먹어 몹이 위로 튀고
    //   바디와 그림이 어긋난다. body.reset() 은 이걸 대신 해주고 있었다.
    body.prevFrame.copy(body.position);
    if (body.velocity.y > 0) body.setVelocityY(0);
  }

  private releasePending(player: Phaser.Physics.Arcade.Sprite): void {
    while (this.pending.length > 0) {
      const next = this.pending[0];
      if (!next) break;
      if (this.alive >= CONCURRENT_CAP) break;
      if (next.x > player.x + ACTIVATE_AHEAD) break;
      this.pending.shift();
      this.makeMob(next.kind, next.x, this.groundTop);
    }
  }

  private reap(mob: Mob): void {
    this.killed++;
    if (!mob.summoned) this.killedPlaced++;
    this.scene.events.emit('mob-death', {
      kind: mob.kind,
      label: mob.spec.label,
      tier: mob.spec.tier,
      dropTier: mob.spec.dropTier,
      x: mob.x,
      y: mob.y,
    });
    mob.destroy();
  }

  private contactCheck(mob: Mob, player: Phaser.Physics.Arcade.Sprite, time: number): void {
    if (mob.harmlessNow) return;
    const d = Phaser.Math.Distance.Between(mob.x, mob.y, player.x, player.y);
    if (d <= mob.spec.radius + PLAYER_HIT_RADIUS) {
      this.hitPlayerAt(mob.atk, mob.x, mob.kind, time);
    }
  }

  // ── 투사체 ───────────────────────────────────────

  private ensureBoltTexture(): void {
    if (this.scene.textures.exists(BOLT_KEY)) return;
    const g = this.scene.add.graphics();
    g.fillStyle(C_WARN, 1);
    g.fillCircle(5, 5, 4);
    g.fillStyle(0xffffff, 0.8);
    g.fillCircle(4, 4, 1.6);
    g.generateTexture(BOLT_KEY, 10, 10);
    g.destroy();
  }

  private updateBolts(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    const bounds = this.scene.physics.world.bounds;
    for (const child of this.bolts.getChildren().slice()) {
      const bolt = child as Phaser.Physics.Arcade.Image;
      if (!bolt.active) continue;

      const dead =
        time > (bolt.getData('until') as number) ||
        bolt.x < bounds.x - 40 ||
        bolt.x > bounds.right + 40 ||
        bolt.y > bounds.bottom + 40;
      if (dead) {
        bolt.destroy();
        continue;
      }

      if (Phaser.Math.Distance.Between(bolt.x, bolt.y, player.x, player.y) <= BOLT_HIT_RADIUS) {
        this.hitPlayerAt(bolt.getData('dmg') as number, bolt.x, 'archer', time);
        this.scene.events.emit('mob-burst', { x: bolt.x, y: bolt.y, radius: 18, kind: 'archer' });
        bolt.destroy();
      }
    }
  }

  // ── 장판 ────────────────────────────────────────

  private tickHazards(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    this.hazards = this.hazards.filter((h) => h.until > time);
    for (const h of this.hazards) {
      if (time < h.nextTick) continue;
      h.nextTick = time + HAZARD_TICK_MS;
      // 판정 = 그리기와 같은 타원 (drawHazards 의 ry = r × 0.375) — 원으로 재면
      // 장판 그림 밖 공중에서도 맞는다. 점프로 넘는 게 정답이 되게 한다.
      const nx = (player.x - h.x) / h.radius;
      const ny = (player.y - h.y) / (h.radius * 0.375);
      if (nx * nx + ny * ny <= 1) {
        this.hitPlayerAt(h.damage, h.x, 'boss1', time);
      }
    }
  }

  private drawHazards(time: number): void {
    for (const h of this.hazards) {
      const left = Phaser.Math.Clamp((h.until - time) / 600, 0, 1);
      this.gfx.fillStyle(C_DANGER, 0.18 * left + 0.08);
      this.gfx.fillEllipse(h.x, h.y, h.radius * 2, h.radius * 0.75);
      this.gfx.lineStyle(2, C_DANGER, 0.5 * left + 0.2);
      this.gfx.strokeEllipse(h.x, h.y, h.radius * 2, h.radius * 0.75);
    }
  }

  // ── MobWorld 구현 ────────────────────────────────

  summon(kind: MobKind, x: number, y: number): void {
    if (this.alive >= CONCURRENT_CAP + 6) return; // 소환사 방치의 대가에도 상한은 필요하다
    const bounds = this.scene.physics.world.bounds;
    const sx = Phaser.Math.Clamp(x, bounds.x + 20, bounds.right - 20);
    const mob = this.makeMob(kind, sx, Math.min(y, this.groundTop));
    mob.summoned = true;
    this.scene.events.emit('mob-summoned', { kind, x: sx, y: mob.y });
  }

  fireBolt(x: number, y: number, vx: number, vy: number, damage: number): void {
    const bolt = this.scene.physics.add.image(x, y, BOLT_KEY).setDepth(6);
    this.bolts.add(bolt);
    const body = bolt.body as Phaser.Physics.Arcade.Body;
    body.setAllowGravity(false);
    body.setVelocity(vx, vy);
    bolt.setData('dmg', damage);
    // 수명 = 조준선 길이 ÷ 속도 — 예고선 끝에서 볼트도 끝난다 (선 = 실사거리)
    const speed = Math.hypot(vx, vy) || 1;
    const rangeMs = (ARCHER_AIM_LEN / speed) * 1000;
    bolt.setData('until', combatNow(this.scene) + Math.min(BOLT_LIFE_MS, rangeMs));
    bolt.setRotation(Math.atan2(vy, vx));
  }

  addHazard(x: number, y: number, radius: number, damage: number, durationMs: number): void {
    const now = combatNow(this.scene);
    this.hazards.push({
      x,
      y: Math.min(y + 8, this.groundTop),
      radius,
      damage,
      until: now + durationMs,
      nextTick: now + HAZARD_TICK_MS,
    });
  }

  hitPlayer(amount: number, sourceX: number, kind: MobKind): void {
    this.hitPlayerAt(amount, sourceX, kind, combatNow(this.scene));
  }

  burst(x: number, y: number, radius: number, kind: MobKind): void {
    this.scene.events.emit('mob-burst', { x, y, radius, kind });
  }

  /**
   * 플레이어 피격은 전부 이 한 곳을 지난다.
   * 무적시간을 여기서 관리해야 슬램+장판+접촉이 한 프레임에 겹쳐도 3연타가 안 난다.
   */
  private hitPlayerAt(amount: number, sourceX: number, kind: MobKind, time: number): void {
    if (amount <= 0 || time < this.playerIframeUntil) return;
    this.playerIframeUntil = time + HIT_IFRAME_MS;
    this.scene.events.emit('mob-damage', { amount, sourceX, kind });
  }
}
