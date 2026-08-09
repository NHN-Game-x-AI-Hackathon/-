/**
 * 몹 본체. 소유: P1 (개발문서/02 §3)
 *
 * 수치 출처는 GDD §5.3 몹 재설계표 하나뿐이다. 여기서 지어낸 HP/ATK는 없다.
 *
 * 설계 원칙 — "읽히는 행동".
 *   모든 위협 행동 앞에는 예고(telegraph)가 붙는다. 예고 없이 때리는 몹은
 *   플레이어에게 "내가 못 피했다"가 아니라 "게임이 불공정하다"로 읽힌다.
 *   예고 그리기는 drawTelegraph() 한 곳에 모아두고 MobSpawner 가 한 번에 그린다.
 */

import { BOSS_BASE_HP, TIER_COLOR } from '@shared/constants';
import type { Tier } from '@shared/types';
import Phaser from 'phaser';
import { combatNow } from '../combat/clock';
import { mobTextureKey } from '../render/MobComposer';

export type MobKind =
  | 'slime'
  | 'charger'
  | 'archer'
  | 'bomber'
  | 'shield'
  | 'summon'
  | 'golem'
  | 'boss1';

export interface MobSpec {
  kind: MobKind;
  label: string;
  hp: number;
  atk: number;
  speed: number;
  tier: 'normal' | 'sub' | 'elite' | 'boss';
  /** 히트박스 반경(px) */
  radius: number;
  /** 처치 시 드랍 등급 힌트 */
  dropTier: Tier | null;
}

/** GDD §5.3. HP/ATK는 절대 손대지 말 것 — 밸런스 전체가 여기에 걸려 있다 */
export const MOB_SPEC: Record<MobKind, MobSpec> = {
  slime: {
    kind: 'slime',
    label: '잔해 슬라임',
    hp: 20,
    atk: 4,
    speed: 55,
    tier: 'normal',
    radius: 12,
    dropTier: 'common',
  },
  charger: {
    kind: 'charger',
    label: '돌진충',
    hp: 35,
    atk: 7,
    speed: 70,
    tier: 'normal',
    radius: 13,
    dropTier: 'common',
  },
  archer: {
    kind: 'archer',
    label: '사수',
    hp: 20,
    atk: 6,
    speed: 80,
    tier: 'normal',
    radius: 12,
    dropTier: 'common',
  },
  bomber: {
    kind: 'bomber',
    label: '자폭체',
    hp: 15,
    atk: 18,
    speed: 145,
    tier: 'normal',
    radius: 11,
    dropTier: 'common',
  },
  shield: {
    kind: 'shield',
    label: '방패병',
    hp: 70,
    atk: 9,
    speed: 52,
    tier: 'sub',
    radius: 16,
    dropTier: 'rare',
  },
  summon: {
    kind: 'summon',
    label: '소환사',
    hp: 55,
    atk: 0,
    speed: 70,
    tier: 'sub',
    radius: 15,
    dropTier: 'rare',
  },
  golem: {
    kind: 'golem',
    label: '파쇄 골렘',
    hp: 350,
    atk: 15,
    speed: 62,
    tier: 'elite',
    radius: 30,
    dropTier: 'epic',
  },
  /** HP는 bossHp()로 계산한다. 여기 값은 배율의 기준선(BOSS_BASE_HP)일 뿐이다 */
  boss1: {
    kind: 'boss1',
    label: '녹슨 망치 골렘',
    hp: BOSS_BASE_HP,
    atk: 22,
    speed: 90,
    tier: 'boss',
    radius: 46,
    dropTier: 'unique',
  },
};

/** GDD §5.3 — 정면 6.9s vs 후방 2.1s 를 만드는 값 */
export const SHIELD_FRONT_REDUCTION = 0.7;

// ── 행동 타이밍 (GDD §5.3 명시값) ─────────────────

export const CHARGER_TELEGRAPH_MS = 400;
export const CHARGER_STUN_MS = 1500;
export const ARCHER_INTERVAL_MS = 2000;
export const ARCHER_TELEGRAPH_MS = 400;
export const BOMBER_FUSE_MS = 800;
export const SUMMON_INTERVAL_MS = 6000;
export const SUMMON_TELEGRAPH_MS = 600;
export const GOLEM_SLAM_TELEGRAPH_MS = 1000;
export const BOSS_SLAM_TELEGRAPH_MS = 1000;
export const BOSS_CHARGE_TELEGRAPH_MS = 600;

// 예고에서 지어낸 값이 아닌 것 = 위 상수들. 아래는 연출/사거리 튜닝값이다.
const CHARGER_DASH_SPEED = 480;
const CHARGER_DASH_MAX_MS = 1400;
const CHARGER_SIGHT = 340;
const CHARGER_COOLDOWN_MS = 900;
/** 돌진 사거리 — 예고선 길이와 **같은 상수**다. 선이 곧 공격 범위여야 한다 */
export const CHARGER_DASH_RANGE = 320;
/** 사수 조준선 길이 = 볼트 실사거리. MobSpawner 가 수명 계산에 그대로 쓴다 */
export const ARCHER_AIM_LEN = 520;

// 슬라임 도약 — "만만한데 방심하면 문다". 웅크림(예고) 뒤 포물선으로 덮친다
const SLIME_POUNCE_SIGHT = 170;
const SLIME_POUNCE_TELEGRAPH_MS = 450;
const SLIME_POUNCE_VX = 300;
const SLIME_POUNCE_VY = -320;
const SLIME_POUNCE_CD_MS = 2600;

const ARCHER_KEEP_MIN = 180;
const ARCHER_KEEP_MAX = 420;
const ARCHER_SIGHT = 560;
const ARCHER_BOLT_SPEED = 340;

const BOMBER_TRIGGER_DIST = 70;
const BOMBER_BLAST_RADIUS = 92;

const SHIELD_TURN_DELAY_MS = 450;

const SUMMON_KEEP_DIST = 240;

const GOLEM_SLAM_RANGE = 140;
const GOLEM_SLAM_RADIUS = 150;
const GOLEM_SLAM_RECOVER_MS = 900;
const GOLEM_SLAM_COOLDOWN_MS = 2500;

const BOSS_DASH_SPEED = 560;
const BOSS_DASH_MAX_MS = 1600;
/** 보스 돌진 예고선과 실제 이동 한계는 반드시 같은 거리여야 한다. */
export const BOSS_DASH_RANGE = 320;
const BOSS_SLAM_RADIUS = 200;
const BOSS_HAZARD_RADIUS = 74;
const BOSS_HAZARD_MS = 4000;
const BOSS_ROAR_MS = 800;
const BOSS_RECOVER_MS = 1000;
const BOSS_GAP_MS = 1200;

const STAGGER_MS = 130;

// 색은 전부 기존 토큰(TIER_COLOR)에서 가져온다. 새 색값을 만들지 않는다.
const C_DANGER = Phaser.Display.Color.HexStringToColor(TIER_COLOR.legendary).color;
const C_WARN = Phaser.Display.Color.HexStringToColor(TIER_COLOR.unique).color;
const C_SHIELD = Phaser.Display.Color.HexStringToColor(TIER_COLOR.rare).color;
const C_CAST = Phaser.Display.Color.HexStringToColor(TIER_COLOR.epic).color;
const C_NEUTRAL = Phaser.Display.Color.HexStringToColor(TIER_COLOR.common).color;

/**
 * 몹이 세계에 개입하는 통로.
 * Mob 이 MobSpawner 를 직접 알면 순환 참조가 되므로 좁은 인터페이스로만 뚫는다.
 */
export interface MobWorld {
  summon(kind: MobKind, x: number, y: number): void;
  fireBolt(x: number, y: number, vx: number, vy: number, damage: number): void;
  addHazard(x: number, y: number, radius: number, damage: number, durationMs: number): void;
  hitPlayer(amount: number, sourceX: number, kind: MobKind): void;
  burst(x: number, y: number, radius: number, kind: MobKind): void;
}

type MobMode =
  | 'idle'
  | 'aim'
  | 'dash'
  | 'stun'
  | 'fuse'
  | 'cast'
  | 'slam'
  | 'recover'
  | 'roar'
  | 'dead';

export class Mob extends Phaser.Physics.Arcade.Sprite {
  readonly kind: MobKind;
  readonly spec: MobSpec;
  hp: number;
  maxHp: number;
  /** 배율이 적용된 실제 공격력 */
  readonly atk: number;

  /** 소환사/보스가 부른 몹인가 — 스테이지 총량 카운트에서 제외한다 */
  summoned = false;

  private readonly world: MobWorld;
  private mode: MobMode = 'idle';
  private stateUntil = 0;
  private nextAt = 0;
  private pounceAt = 0;
  private dashFromX = 0;
  /** slow 옵션 — 이 시각까지 속도가 (1 - slowAmt) 배가 된다 */
  private slowUntil = 0;
  private slowAmt = 0;
  private facing: 1 | -1 = -1;
  private staggerUntil = 0;
  private turnPendingSince = 0;
  private target: Phaser.Physics.Arcade.Sprite | null = null;
  private telegraphFrom = 0;
  private phase = 1;
  private bossStep = 0;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    kind: MobKind,
    world: MobWorld,
    hpMul: number,
    atkMul: number,
  ) {
    super(scene, x, y, mobTextureKey(kind));
    this.kind = kind;
    this.spec = MOB_SPEC[kind];
    this.world = world;
    this.maxHp = Math.max(1, Math.round(this.spec.hp * hpMul));
    this.hp = this.maxHp;
    this.atk = Math.max(0, Math.round(this.spec.atk * atkMul));

    scene.add.existing(this);
    scene.physics.add.existing(this);
    this.setDepth(this.spec.tier === 'boss' ? 7 : 5);

    const b = this.ab;
    const r = this.spec.radius;
    b.setCircle(r, this.width / 2 - r, this.height / 2 - r);
    b.setCollideWorldBounds(true);
    b.setBounce(0, 0);
    b.setDragX(this.superArmor ? 900 : 420);
  }

  private get ab(): Phaser.Physics.Arcade.Body {
    return this.body as Phaser.Physics.Arcade.Body;
  }

  /** 골렘·보스는 경직되지 않는다 (GDD §5.3 슈퍼아머) */
  private get superArmor(): boolean {
    return this.kind === 'golem' || this.kind === 'boss1';
  }

  /** 예고/후딜 중이라 접촉 피해를 주지 않는 상태 */
  get harmlessNow(): boolean {
    if (this.atk <= 0) return true;
    if (this.kind === 'bomber') return true; // 폭발로만 피해를 준다
    return this.mode === 'stun' || this.mode === 'roar' || this.mode === 'dead';
  }

  get isDead(): boolean {
    return this.mode === 'dead';
  }

  /** 보스 페이즈 (1~3). HUD 표시용 */
  get bossPhase(): number {
    return this.phase;
  }

  // ── 피해 ────────────────────────────────────────

  /** true 반환 = 이번 피해로 죽음 */
  takeDamage(amount: number, knockbackX: number): boolean {
    if (this.mode === 'dead' || !this.active) return false;

    this.hp -= amount;
    this.setTintFill(0xffffff);
    this.scene.time.delayedCall(60, () => {
      if (this.active) this.clearTint();
    });

    if (this.hp <= 0) {
      this.die();
      return true;
    }

    if (!this.superArmor) {
      this.ab.setVelocityX(knockbackX);
      this.staggerUntil = combatNow(this.scene) + STAGGER_MS;
      // 예열/시전은 경직으로 끊긴다 — 자폭체·소환사를 먼저 치는 판단에 보상을 준다
      if (this.mode === 'fuse' || this.mode === 'cast' || this.mode === 'aim') {
        this.mode = 'idle';
        this.setScale(1);
        this.setAngle(0);
      }
    }
    return false;
  }

  /** 방패병 전방 감소 등. 1.0 = 감소 없음 */
  damageMultiplierFrom(attackerX: number): number {
    if (this.kind !== 'shield' || this.mode === 'dead') return 1;
    const side: 1 | -1 = attackerX < this.x ? -1 : 1;
    return side === this.facing ? 1 - SHIELD_FRONT_REDUCTION : 1;
  }

  private die(): void {
    this.mode = 'dead';
    this.setScale(1);
    this.setAngle(0);
    this.clearTint();
    this.disableBody(true, true);
  }

  // ── 사고 ────────────────────────────────────────

  /** 매 프레임. player 위치를 보고 행동 */
  think(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    if (this.mode === 'dead' || !this.active) return;
    this.target = player;

    if (time < this.staggerUntil) {
      if (!this.superArmor) return;
    }

    switch (this.kind) {
      case 'slime':
        this.thinkSlime(time, player);
        break;
      case 'charger':
        this.thinkCharger(time, player);
        break;
      case 'archer':
        this.thinkArcher(time, player);
        break;
      case 'bomber':
        this.thinkBomber(time, player);
        break;
      case 'shield':
        this.thinkShield(time, player);
        break;
      case 'summon':
        this.thinkSummon(time, player);
        break;
      case 'golem':
        this.thinkGolem(time, player);
        break;
      case 'boss1':
        this.thinkBoss(time, player);
        break;
    }
  }

  private face(px: number): 1 | -1 {
    const dir: 1 | -1 = px < this.x ? -1 : 1;
    this.facing = dir;
    this.setFlipX(dir < 0);
    return dir;
  }

  private walkTo(px: number, speed: number): void {
    const dir = this.face(px);
    this.ab.setVelocityX(dir * speed * this.slowFactor());
  }

  /** slow 옵션이 걸려 있으면 1 미만. 이동·돌진 속도에 곱한다 */
  private slowFactor(): number {
    if (combatNow(this.scene) >= this.slowUntil) return 1;
    return 1 - this.slowAmt;
  }

  /** 장비 slow 옵션 적용. 더 센 것이 이긴다 — 겹쳐서 정지시키지 않는다 */
  applySlow(amount: number, durationMs: number): void {
    if (this.mode === 'dead' || !this.active) return;
    const a = Phaser.Math.Clamp(amount, 0, 0.6);
    if (a >= this.slowAmt || combatNow(this.scene) >= this.slowUntil) this.slowAmt = a;
    this.slowUntil = Math.max(this.slowUntil, combatNow(this.scene) + durationMs);
    this.setTint(0x9fd6e8); // 얼어붙은 파란 기 — 걸렸다는 사실이 보여야 한다
    this.scene.time.delayedCall(durationMs, () => {
      if (this.active && combatNow(this.scene) >= this.slowUntil) this.clearTint();
    });
  }

  private beginTelegraph(mode: MobMode, time: number, ms: number): void {
    this.mode = mode;
    this.telegraphFrom = time;
    this.stateUntil = time + ms;
    this.ab.setVelocityX(0);
  }

  /** 0..1 예고 진행률 */
  private telegraphT(time: number): number {
    const span = this.stateUntil - this.telegraphFrom;
    if (span <= 0) return 1;
    return Phaser.Math.Clamp((time - this.telegraphFrom) / span, 0, 1);
  }

  // 잔해 슬라임 — 도약 추적. 가장 단순해야 다른 몹이 특별해 보인다
  private thinkSlime(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    // 도약 조준 — 웅크렸다가 플레이어 쪽으로 포물선을 그리며 덮친다
    if (this.mode === 'aim') {
      this.ab.setVelocityX(0);
      this.setScale(1, 0.78);
      if (time >= this.stateUntil) {
        this.setScale(1, 1);
        this.mode = 'idle';
        const dir = this.face(player.x);
        this.ab.setVelocityX(dir * SLIME_POUNCE_VX);
        if (this.ab.blocked.down) this.ab.setVelocityY(SLIME_POUNCE_VY);
      }
      return;
    }

    const near =
      Math.abs(player.x - this.x) < SLIME_POUNCE_SIGHT && Math.abs(player.y - this.y) < 80;
    if (near && time >= this.pounceAt && this.ab.blocked.down) {
      this.beginTelegraph('aim', time, SLIME_POUNCE_TELEGRAPH_MS);
      this.pounceAt = time + SLIME_POUNCE_CD_MS;
      return;
    }

    if (time < this.nextAt) return;
    const dir = this.face(player.x);
    this.ab.setVelocityX(dir * this.spec.speed);
    if (this.ab.blocked.down) this.ab.setVelocityY(-190);
    this.nextAt = time + 900;
  }

  // 돌진충 — 조준 → 예고 0.4s(정지+떨림) → 직선 돌진 → 벽 충돌 시 스턴 1.5s
  private thinkCharger(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    const b = this.ab;

    if (this.mode === 'stun') {
      b.setVelocityX(0);
      this.setAngle(Math.sin(time * 0.02) * 6);
      if (time >= this.stateUntil) {
        this.mode = 'idle';
        this.setAngle(0);
        this.nextAt = time + CHARGER_COOLDOWN_MS;
      }
      return;
    }

    if (this.mode === 'aim') {
      b.setVelocityX(0);
      this.setAngle(Math.sin(time * 0.09) * 7); // 떨림 = "온다"는 신호
      if (time >= this.stateUntil) {
        this.mode = 'dash';
        this.stateUntil = time + CHARGER_DASH_MAX_MS;
        this.dashFromX = this.x;
        this.setAngle(0);
        b.setVelocityX(this.facing * CHARGER_DASH_SPEED);
      }
      return;
    }

    if (this.mode === 'dash') {
      const hitWall = b.blocked.left || b.blocked.right;
      // ★ 예고선(CHARGER_DASH_RANGE)만큼만 달린다 — 선이 곧 공격 범위라는 약속
      const spent = Math.abs(this.x - this.dashFromX) >= CHARGER_DASH_RANGE;
      if (hitWall || spent || time >= this.stateUntil) {
        this.mode = 'stun';
        this.stateUntil = time + CHARGER_STUN_MS;
        b.setVelocityX(0);
        return;
      }
      b.setVelocityX(this.facing * CHARGER_DASH_SPEED);
      return;
    }

    const dx = player.x - this.x;
    const sameFloor = Math.abs(player.y - this.y) < 90;
    if (time >= this.nextAt && sameFloor && Math.abs(dx) < CHARGER_SIGHT) {
      this.face(player.x);
      this.beginTelegraph('aim', time, CHARGER_TELEGRAPH_MS);
      return;
    }
    this.walkTo(player.x, this.spec.speed);
  }

  // 사수 — 2.0s 간격, 예고선 0.4s 를 그린 뒤 투사체
  private thinkArcher(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    const b = this.ab;
    const dist = Math.abs(player.x - this.x);

    if (this.mode === 'aim') {
      b.setVelocityX(0);
      this.face(player.x);
      if (time >= this.stateUntil) {
        const ox = this.x + this.facing * (this.spec.radius + 6);
        const oy = this.y - 4;
        const ang = Math.atan2(player.y - oy, player.x - ox);
        this.world.fireBolt(
          ox,
          oy,
          Math.cos(ang) * ARCHER_BOLT_SPEED,
          Math.sin(ang) * ARCHER_BOLT_SPEED,
          this.atk,
        );
        this.mode = 'idle';
        this.nextAt = time + ARCHER_INTERVAL_MS;
      }
      return;
    }

    this.face(player.x);
    if (dist < ARCHER_KEEP_MIN) b.setVelocityX(-this.facing * this.spec.speed);
    else if (dist > ARCHER_KEEP_MAX) b.setVelocityX(this.facing * this.spec.speed);
    else b.setVelocityX(0);

    if (time >= this.nextAt && dist < ARCHER_SIGHT) {
      this.beginTelegraph('aim', time, ARCHER_TELEGRAPH_MS);
    }
  }

  // 자폭체 — 접근 → 0.8s 예열(부풀며 붉어짐) → 폭발(범위)
  private thinkBomber(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    if (this.mode === 'fuse') {
      this.ab.setVelocityX(0);
      const t = this.telegraphT(time);
      this.setScale(1 + 0.4 * t);
      this.setTint(Phaser.Display.Color.GetColor(255, Math.round(190 * (1 - t)), 80));
      if (time >= this.stateUntil) this.explode();
      return;
    }

    const dist = Phaser.Math.Distance.Between(this.x, this.y, player.x, player.y);
    if (dist < BOMBER_TRIGGER_DIST) {
      this.beginTelegraph('fuse', time, BOMBER_FUSE_MS);
      return;
    }
    this.walkTo(player.x, this.spec.speed);
  }

  private explode(): void {
    const p = this.target;
    this.world.burst(this.x, this.y, BOMBER_BLAST_RADIUS, this.kind);
    if (p && Phaser.Math.Distance.Between(this.x, this.y, p.x, p.y) <= BOMBER_BLAST_RADIUS) {
      this.world.hitPlayer(this.atk, this.x, this.kind);
    }
    this.hp = 0;
    this.die();
  }

  // 방패병 — 전방 70% 감소. 방향 전환이 느려서 등 뒤가 실제로 뚫린다
  private thinkShield(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    const side: 1 | -1 = player.x < this.x ? -1 : 1;
    if (side !== this.facing) {
      if (this.turnPendingSince === 0) this.turnPendingSince = time;
      else if (time - this.turnPendingSince >= SHIELD_TURN_DELAY_MS) {
        this.facing = side;
        this.setFlipX(side < 0);
        this.turnPendingSince = 0;
      }
    } else {
      this.turnPendingSince = 0;
    }
    // 방패를 든 방향으로만 전진한다 — 뒤를 잡히면 그대로 얻어맞는다
    this.ab.setVelocityX(this.facing === side ? side * this.spec.speed : 0);
  }

  // 소환사 — 6s마다 슬라임 2체. 방치하면 증식
  private thinkSummon(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    if (this.mode === 'cast') {
      this.ab.setVelocityX(0);
      this.setScale(1 + 0.12 * Math.sin(time * 0.03));
      if (time >= this.stateUntil) {
        this.setScale(1);
        this.mode = 'idle';
        this.nextAt = time + SUMMON_INTERVAL_MS;
        this.world.summon('slime', this.x - 26, this.y - 8);
        this.world.summon('slime', this.x + 26, this.y - 8);
      }
      return;
    }

    this.face(player.x);
    const dist = Math.abs(player.x - this.x);
    if (dist < SUMMON_KEEP_DIST) this.ab.setVelocityX(-this.facing * this.spec.speed);
    else this.ab.setVelocityX(0);

    if (time >= this.nextAt) this.beginTelegraph('cast', time, SUMMON_TELEGRAPH_MS);
  }

  // 파쇄 골렘 — 슈퍼아머 + 광역 슬램(예고 1.0s)
  private thinkGolem(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    if (this.mode === 'slam') {
      this.ab.setVelocityX(0);
      if (time >= this.stateUntil) {
        this.slamAoe(GOLEM_SLAM_RADIUS, this.atk);
        this.mode = 'recover';
        this.stateUntil = time + GOLEM_SLAM_RECOVER_MS;
        this.nextAt = time + GOLEM_SLAM_COOLDOWN_MS;
      }
      return;
    }
    if (this.mode === 'recover') {
      this.ab.setVelocityX(0);
      if (time >= this.stateUntil) this.mode = 'idle';
      return;
    }

    const dist = Math.abs(player.x - this.x);
    if (time >= this.nextAt && dist < GOLEM_SLAM_RANGE) {
      this.face(player.x);
      this.beginTelegraph('slam', time, GOLEM_SLAM_TELEGRAPH_MS);
      return;
    }
    this.walkTo(player.x, this.spec.speed);
  }

  /**
   * 슬램 판정 — **예고 타원과 같은 모양**으로 때린다 (유저 피드백: 선 = 범위).
   * drawTelegraph 의 slam 타원이 rx = r, ry = r × 0.35 이므로 판정도 그 타원이다.
   * 원으로 재면 타원 밖 머리 위에서도 맞는다 — 예고를 믿은 플레이어가 배신당한다.
   */
  private slamAoe(radius: number, damage: number): void {
    const p = this.target;
    this.world.burst(this.x, this.y, radius, this.kind);
    if (!p) return;
    const cx = this.x;
    const cy = this.y + this.spec.radius; // 타원 중심 = 접지점 (예고와 동일)
    const nx = (p.x - cx) / radius;
    const ny = (p.y - cy) / (radius * 0.35);
    if (nx * nx + ny * ny <= 1) {
      this.world.hitPlayer(damage, this.x, this.kind);
    }
  }

  // 보스 — 3페이즈 (돌진 / 광역슬램+장판 / 소환)
  private thinkBoss(time: number, player: Phaser.Physics.Arcade.Sprite): void {
    const b = this.ab;
    const ratio = this.hp / this.maxHp;
    const want = ratio > 2 / 3 ? 1 : ratio > 1 / 3 ? 2 : 3;
    if (want !== this.phase && this.mode !== 'roar') {
      this.phase = want;
      this.bossStep = 0;
      this.beginTelegraph('roar', time, BOSS_ROAR_MS);
      return;
    }

    switch (this.mode) {
      case 'roar':
        b.setVelocityX(0);
        this.setAngle(Math.sin(time * 0.05) * 4);
        if (time >= this.stateUntil) {
          this.setAngle(0);
          this.mode = 'idle';
          this.nextAt = time + 400;
        }
        return;

      case 'aim':
        b.setVelocityX(0);
        this.setAngle(Math.sin(time * 0.08) * 5);
        if (time >= this.stateUntil) {
          this.setAngle(0);
          this.mode = 'dash';
          this.stateUntil = time + BOSS_DASH_MAX_MS;
          this.dashFromX = this.x;
          b.setVelocityX(this.facing * BOSS_DASH_SPEED);
        }
        return;

      case 'dash': {
        const hitWall = b.blocked.left || b.blocked.right;
        const spent = Math.abs(this.x - this.dashFromX) >= BOSS_DASH_RANGE;
        if (hitWall || spent || time >= this.stateUntil) {
          this.mode = 'stun';
          this.stateUntil = time + (hitWall ? CHARGER_STUN_MS : BOSS_RECOVER_MS);
          b.setVelocityX(0);
          if (hitWall) this.slamAoe(BOSS_SLAM_RADIUS * 0.6, this.atk);
          return;
        }
        b.setVelocityX(this.facing * BOSS_DASH_SPEED);
        return;
      }

      case 'stun':
      case 'recover':
        b.setVelocityX(0);
        this.setAngle(this.mode === 'stun' ? Math.sin(time * 0.02) * 5 : 0);
        if (time >= this.stateUntil) {
          this.setAngle(0);
          this.mode = 'idle';
          this.nextAt = time + BOSS_GAP_MS;
        }
        return;

      case 'slam':
        b.setVelocityX(0);
        if (time >= this.stateUntil) {
          this.slamAoe(BOSS_SLAM_RADIUS, this.atk);
          if (this.phase >= 2) {
            // 장판 — 슬램 자리가 계속 위험해져서 플레이어가 자리를 옮기게 된다
            const dmg = Math.max(1, Math.round(this.atk * 0.4));
            this.world.addHazard(this.x - 130, this.y, BOSS_HAZARD_RADIUS, dmg, BOSS_HAZARD_MS);
            this.world.addHazard(this.x + 130, this.y, BOSS_HAZARD_RADIUS, dmg, BOSS_HAZARD_MS);
          }
          this.mode = 'recover';
          this.stateUntil = time + BOSS_RECOVER_MS;
        }
        return;

      case 'cast':
        b.setVelocityX(0);
        this.setScale(1 + 0.06 * Math.sin(time * 0.03));
        if (time >= this.stateUntil) {
          this.setScale(1);
          this.world.summon('slime', this.x - 60, this.y - 20);
          this.world.summon('slime', this.x + 60, this.y - 20);
          this.mode = 'recover';
          this.stateUntil = time + BOSS_RECOVER_MS;
        }
        return;

      default:
        break;
    }

    // idle — 접근하다가 순번에 따라 패턴을 뽑는다
    if (time < this.nextAt) {
      this.walkTo(player.x, this.spec.speed);
      return;
    }

    const dist = Math.abs(player.x - this.x);
    this.face(player.x);
    const step = this.bossStep++;

    if (this.phase === 1) {
      // 돌진 위주
      if (dist > 160 || step % 3 !== 2) {
        this.beginTelegraph('aim', time, BOSS_CHARGE_TELEGRAPH_MS);
      } else {
        this.beginTelegraph('slam', time, BOSS_SLAM_TELEGRAPH_MS);
      }
      return;
    }

    if (this.phase === 2) {
      // 광역 슬램 + 장판 위주
      if (dist > 260 && step % 3 === 0) {
        this.beginTelegraph('aim', time, BOSS_CHARGE_TELEGRAPH_MS);
      } else {
        this.beginTelegraph('slam', time, BOSS_SLAM_TELEGRAPH_MS);
      }
      return;
    }

    // 페이즈 3 — 소환을 섞는다
    if (step % 3 === 0) this.beginTelegraph('cast', time, SUMMON_TELEGRAPH_MS + 200);
    else if (step % 3 === 1) this.beginTelegraph('slam', time, BOSS_SLAM_TELEGRAPH_MS);
    else this.beginTelegraph('aim', time, BOSS_CHARGE_TELEGRAPH_MS);
  }

  // ── 예고 그리기 ──────────────────────────────────

  /**
   * MobSpawner 가 매 프레임 clear() 한 Graphics 를 넘겨준다.
   * 예고를 몹 자신이 그려야 상태와 그림이 어긋나지 않는다.
   */
  drawTelegraph(g: Phaser.GameObjects.Graphics, time: number): void {
    if (this.mode === 'dead' || !this.active) return;

    const bottom = this.y + this.spec.radius;

    if (this.kind === 'shield') {
      // 방패 방향을 상시 표시 — "어디가 약점인지"가 보여야 의미가 있다
      const sx = this.x + this.facing * (this.spec.radius + 3);
      g.lineStyle(4, C_SHIELD, 0.95);
      g.beginPath();
      g.moveTo(sx, this.y - this.spec.radius);
      g.lineTo(sx, this.y + this.spec.radius);
      g.strokePath();
      g.fillStyle(C_SHIELD, 0.18);
      g.fillRect(
        this.facing > 0 ? sx : sx - 10,
        this.y - this.spec.radius,
        10,
        this.spec.radius * 2,
      );
    }

    switch (this.mode) {
      case 'aim': {
        const t = this.telegraphT(time);

        if (this.kind === 'slime') {
          // 도약 예고 — 포물선 점 세 개. 착지점이 곧 위험 지점이다
          g.fillStyle(C_DANGER, 0.35 + 0.5 * t);
          for (let i = 1; i <= 3; i++) {
            const fx = this.x + this.facing * 40 * i;
            const fy = bottom - 34 * Math.sin((i / 3.4) * Math.PI);
            g.fillCircle(fx, fy, 2.4 + t);
          }
          break;
        }

        // 조준선 — 길이가 곧 **실제 사거리**다 (돌진 캡·볼트 수명과 같은 상수)
        const len =
          this.kind === 'archer'
            ? ARCHER_AIM_LEN
            : this.kind === 'boss1'
              ? BOSS_DASH_RANGE
              : CHARGER_DASH_RANGE;
        const p = this.target;
        const color = this.kind === 'archer' ? C_WARN : C_DANGER;
        g.lineStyle(2 + 2 * t, color, 0.35 + 0.5 * t);
        g.beginPath();
        g.moveTo(this.x, this.y);
        if (this.kind === 'archer' && p) {
          const ang = Math.atan2(p.y - this.y, p.x - this.x);
          g.lineTo(this.x + Math.cos(ang) * len, this.y + Math.sin(ang) * len);
        } else {
          g.lineTo(this.x + this.facing * len, this.y);
        }
        g.strokePath();
        break;
      }

      case 'fuse': {
        const t = this.telegraphT(time);
        g.lineStyle(2, C_DANGER, 0.4 + 0.5 * t);
        g.strokeCircle(this.x, this.y, BOMBER_BLAST_RADIUS);
        g.fillStyle(C_DANGER, 0.12 + 0.2 * t);
        g.fillCircle(this.x, this.y, BOMBER_BLAST_RADIUS * t);
        break;
      }

      case 'slam': {
        const t = this.telegraphT(time);
        const r = this.kind === 'boss1' ? BOSS_SLAM_RADIUS : GOLEM_SLAM_RADIUS;
        g.lineStyle(3, C_DANGER, 0.9);
        g.strokeEllipse(this.x, bottom, r * 2, r * 0.7);
        g.fillStyle(C_DANGER, 0.28);
        g.fillEllipse(this.x, bottom, r * 2 * t, r * 0.7 * t);
        break;
      }

      case 'cast': {
        const t = this.telegraphT(time);
        g.lineStyle(3, C_CAST, 0.5 + 0.4 * t);
        g.strokeCircle(this.x, this.y, 26 + 18 * t);
        break;
      }

      case 'roar': {
        const t = this.telegraphT(time);
        g.lineStyle(4, C_WARN, 1 - t);
        g.strokeCircle(this.x, this.y, 40 + 160 * t);
        break;
      }

      case 'stun': {
        g.fillStyle(C_NEUTRAL, 0.9);
        for (let i = 0; i < 3; i++) {
          const a = time * 0.006 + (i * Math.PI * 2) / 3;
          g.fillCircle(this.x + Math.cos(a) * 14, this.y - this.spec.radius - 12, 2.5);
        }
        break;
      }

      default:
        break;
    }

    this.drawHpBar(g);
  }

  /** 잔상(chip) 바용 — 실제 HP 를 천천히 따라온다. 얼마나 깎였는지가 잠깐 남는다 */
  private displayHp = -1;

  private drawHpBar(g: Phaser.GameObjects.Graphics): void {
    const damaged = this.hp < this.maxHp;
    const always = this.spec.tier !== 'normal';
    if (!damaged && !always) return;

    if (this.displayHp < 0) this.displayHp = this.hp;
    this.displayHp += (this.hp - this.displayHp) * 0.09;
    if (this.displayHp - this.hp < 0.5) this.displayHp = this.hp;

    const w = this.kind === 'boss1' ? 120 : this.spec.radius * 2 + 8;
    const h = this.kind === 'boss1' ? 7 : 4;
    const x = this.x - w / 2;
    // radius 는 판정용이라 스프라이트 키·오프셋에 따라 시각적 머리 위와 어긋난다 —
    // 보이는 경계(getBounds) 기준으로 붙여야 바가 "그 몹의 것"으로 읽힌다
    const y = this.getBounds().top - (this.kind === 'boss1' ? 16 : 7);
    const ratio = Phaser.Math.Clamp(this.hp / this.maxHp, 0, 1);
    const chip = Phaser.Math.Clamp(this.displayHp / this.maxHp, 0, 1);

    g.fillStyle(0x000000, 0.8);
    g.fillRect(x - 1, y - 1, w + 2, h + 2);
    g.fillStyle(C_NEUTRAL, 0.35);
    g.fillRect(x, y, w, h);
    // 방금 깎인 몫 — 밝게 남았다가 스르륵 따라온다. 이 잔상 하나로 타격이 읽힌다
    if (chip > ratio + 0.005) {
      g.fillStyle(0xf0e6d2, 0.6);
      g.fillRect(x, y, w * chip, h);
    }
    g.fillStyle(C_DANGER, 0.95);
    g.fillRect(x, y, w * ratio, h);
  }
}

export { MobSpawner } from './MobSpawner';
