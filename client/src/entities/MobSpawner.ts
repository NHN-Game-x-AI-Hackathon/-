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
import { MOB_SPEC, Mob, type MobKind, type MobWorld } from './Mob';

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
      // 보스방 — 배치가 아니라 연출이다. 한 마리를 정면에 세운다
      this.plannedTotal = 1;
      this.pending = [{ kind: 'boss1', x: bounds.centerX + bounds.width * 0.2 }];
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

  private makeMob(kind: MobKind, x: number, y: number): Mob {
    const mob = new Mob(this.scene, x, y, kind, this, this.hpMul, this.atkMul);
    this.group.add(mob);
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

  get killCount(): number {
    return this.killed;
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

  private releasePending(player: Phaser.Physics.Arcade.Sprite): void {
    while (this.pending.length > 0) {
      const next = this.pending[0];
      if (!next) break;
      if (this.alive >= CONCURRENT_CAP) break;
      if (next.x > player.x + ACTIVATE_AHEAD) break;
      this.pending.shift();
      const spec = MOB_SPEC[next.kind];
      this.makeMob(next.kind, next.x, this.groundTop - spec.radius - 6);
    }
  }

  private reap(mob: Mob): void {
    this.killed++;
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

  private contactCheck(
    mob: Mob,
    player: Phaser.Physics.Arcade.Sprite,
    time: number,
  ): void {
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
      if (Phaser.Math.Distance.Between(h.x, h.y, player.x, player.y) <= h.radius) {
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
    const spec = MOB_SPEC[kind];
    const sx = Phaser.Math.Clamp(x, bounds.x + 20, bounds.right - 20);
    const mob = this.makeMob(kind, sx, Math.min(y, this.groundTop - spec.radius - 6));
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
    bolt.setData('until', this.scene.time.now + BOLT_LIFE_MS);
    bolt.setRotation(Math.atan2(vy, vx));
  }

  addHazard(x: number, y: number, radius: number, damage: number, durationMs: number): void {
    const now = this.scene.time.now;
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
    this.hitPlayerAt(amount, sourceX, kind, this.scene.time.now);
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
