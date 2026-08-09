import { COMBO_RECOVERY_MS, WEAPON_SPEC } from '@shared/constants';
import { computeDamage } from '@shared/formula';
import type { WeaponClass } from '@shared/types';
import Phaser from 'phaser';
import type { Mob } from '../entities/Mob';
import { type SectorSpec, SwingHitLog, sectorHitsCircle } from './HitBox';
import { combatNow } from './clock';

/**
 * 무기 공격 판정. 소유: 전투 트랙.
 *
 * 원칙 3가지
 *  1. 판정은 스프라이트가 아니라 WEAPON_SPEC 의 reach/arc 숫자로만 한다 (GDD §6.2-4)
 *  2. 데미지는 반드시 @shared/formula 의 computeDamage() 를 쓴다.
 *     전투와 검증 시뮬이 다른 계산을 하면 AI 아이템 검증이 무의미해진다.
 *  3. 이 클래스는 그리지 않는다. 'swing'/'hit' 을 emit 하고 연출은 Effects 가 받는다.
 */

export interface HitInfo {
  mob: Mob;
  damage: number;
  isCrit: boolean;
  killed: boolean;
  x: number;
  y: number;
}

export interface SwingInfo {
  comboIndex: number;
  reach: number;
  arc: number;
  facing: 1 | -1;
}

/** 콤보 한 타의 손맛 파라미터 */
export interface ComboStep {
  /** ATK 배수 — 마지막 타가 가장 세다 */
  damage: number;
  /** WEAPON_SPEC.reach 에 곱한다 */
  reachMul: number;
  /** WEAPON_SPEC.arc 에 곱한다 */
  arcMul: number;
  /** 넉백 속도(px/s) */
  knockback: number;
  /** 입력 → 판정 발생까지(ms). 대검이 묵직한 이유 */
  windupMs: number;
  /** 판정 유지 시간(ms). 이 구간 동안 매 프레임 검사한다 */
  activeMs: number;
}

/**
 * 무기 클래스별 콤보 테이블.
 * 배수 총합 ÷ 사이클 시간이 전 무기 34~36 DPS(기본 ATK 15)로 맞춰져 있다 — GDD §5.2 기준선.
 * 총 DPS는 같고 **한 방의 무게와 리듬만 다르다.**
 */
export const COMBO_PROFILE: Record<WeaponClass, ComboStep[]> = {
  // 3타 · 350ms · reach 64 · arc 90 — 표준. 사이클 1.30s, 배수합 3.05
  sword: [
    { damage: 0.8, reachMul: 1.0, arcMul: 1.0, knockback: 140, windupMs: 90, activeMs: 80 },
    { damage: 0.95, reachMul: 1.05, arcMul: 1.05, knockback: 170, windupMs: 80, activeMs: 80 },
    { damage: 1.3, reachMul: 1.25, arcMul: 1.3, knockback: 340, windupMs: 130, activeMs: 110 },
  ],
  // 2타 · 650ms · reach 96 · arc 150 — 느리고 넓고 한 방이 크다. 사이클 1.70s, 배수합 3.90
  greatsword: [
    { damage: 1.55, reachMul: 1.0, arcMul: 1.0, knockback: 320, windupMs: 220, activeMs: 140 },
    { damage: 2.35, reachMul: 1.15, arcMul: 1.2, knockback: 560, windupMs: 260, activeMs: 170 },
  ],
  // 4타 · 200ms · reach 44 · arc 70 — 난타. 사이클 0.95s, 배수합 2.25
  dagger: [
    { damage: 0.45, reachMul: 1.0, arcMul: 1.0, knockback: 70, windupMs: 45, activeMs: 55 },
    { damage: 0.45, reachMul: 1.0, arcMul: 1.0, knockback: 70, windupMs: 40, activeMs: 55 },
    { damage: 0.5, reachMul: 1.05, arcMul: 1.05, knockback: 90, windupMs: 40, activeMs: 55 },
    { damage: 0.85, reachMul: 1.2, arcMul: 1.2, knockback: 240, windupMs: 60, activeMs: 70 },
  ],
  // 3타 · 450ms · reach 120 · arc 45 — P1. 길고 좁다. 사이클 1.65s, 배수합 3.75
  spear: [
    { damage: 0.95, reachMul: 1.0, arcMul: 1.0, knockback: 150, windupMs: 110, activeMs: 90 },
    { damage: 1.05, reachMul: 1.1, arcMul: 1.0, knockback: 180, windupMs: 110, activeMs: 90 },
    { damage: 1.75, reachMul: 1.3, arcMul: 1.15, knockback: 420, windupMs: 150, activeMs: 110 },
  ],
  // 2타 · 480ms · reach 72 · arc 120 — 검과 대검 사이. 사이클 1.28s, 배수합 3.0
  axe: [
    { damage: 1.3, reachMul: 1.0, arcMul: 1.0, knockback: 260, windupMs: 180, activeMs: 120 },
    { damage: 1.7, reachMul: 1.15, arcMul: 1.15, knockback: 480, windupMs: 200, activeMs: 140 },
  ],
  // ── 원거리. reachMul/arcMul 은 안 쓰고 damage/knockback/windupMs 만 의미가 있다.
  //    DPS 는 근접의 ~80% — 거리가 이미 방어다.
  // 1발 · 시위 200ms — 묵직한 한 발. 사이클 0.90s, 배수합 1.45
  bow: [{ damage: 1.45, reachMul: 1, arcMul: 1, knockback: 90, windupMs: 200, activeMs: 0 }],
  // 3연발 · 가볍고 빠르다. 사이클 1.10s, 배수합 1.74
  gun: [
    { damage: 0.58, reachMul: 1, arcMul: 1, knockback: 40, windupMs: 60, activeMs: 0 },
    { damage: 0.58, reachMul: 1, arcMul: 1, knockback: 40, windupMs: 55, activeMs: 0 },
    { damage: 0.58, reachMul: 1, arcMul: 1, knockback: 60, windupMs: 55, activeMs: 0 },
  ],
  // 1발 · 관통 2 — 줄 세우면 이득. 사이클 0.82s, 배수합 1.2
  staff: [{ damage: 1.2, reachMul: 1, arcMul: 1, knockback: 120, windupMs: 150, activeMs: 0 }],
};

/** 콤보 마지막 타 이후 후딜(ms). GDD §5.2 는 한손검 0.25s 기준 */
const ENDLAG_MS: Record<WeaponClass, number> = {
  sword: 250,
  greatsword: 400,
  dagger: 150,
  spear: 300,
  axe: 320,
  bow: 280,
  gun: 380,
  staff: 300,
};

interface PendingSwing {
  sector: SectorSpec;
  step: ComboStep;
  activeFrom: number;
  activeTo: number;
  mobs: Phaser.Physics.Arcade.Group;
  atk: number;
  crit: number;
  critDmg: number;
  log: SwingHitLog<Mob>;
}

/** windupMs 뒤에 발사될 원거리 한 발 */
interface PendingShot {
  x: number;
  y: number;
  facing: 1 | -1;
  step: ComboStep;
  fireAt: number;
  mobs: Phaser.Physics.Arcade.Group;
  atk: number;
  crit: number;
  critDmg: number;
}

/** 날아가는 중인 투사체. Phaser 물리 대신 직접 적분한다 — 몹 볼트(MobSpawner)와 같은 방식 */
interface Projectile {
  img: Phaser.GameObjects.Image;
  vx: number;
  startX: number;
  range: number;
  pierceLeft: number;
  hit: Set<Mob>;
  step: ComboStep;
  facing: 1 | -1;
  mobs: Phaser.Physics.Arcade.Group;
  atk: number;
  crit: number;
  critDmg: number;
}

export interface ShootInfo {
  x: number;
  y: number;
  facing: 1 | -1;
  weaponClass: WeaponClass;
}

/** 투사체 텍스처 키 — 클래스별 생김새가 다르다 */
const PROJECTILE_KEY: Partial<Record<WeaponClass, string>> = {
  bow: 'proj-arrow',
  gun: 'proj-bullet',
  staff: 'proj-bolt',
};

/** 투사체 트레일 색 — 클래스별 여운 */
const TRAIL_COLOR: Partial<Record<WeaponClass, number>> = {
  bow: 0xc9b98a,
  gun: 0xffe9a8,
  staff: 0xc9aaff,
};

export class WeaponAttack extends Phaser.Events.EventEmitter {
  private readonly scene: Phaser.Scene;
  private weaponClass: WeaponClass;
  /** 트레일 콜백 — Effects 가 꽂는다. 이 클래스는 그리지 않는다는 원칙 유지 */
  onTrail: ((x: number, y: number, color: number) => void) | null = null;

  /** 다음 공격이 사용할 콤보 단계 (0 = 체인 없음) */
  private combo = 0;
  private swingEndAt = 0;
  private nextReadyAt = 0;
  private comboExpiresAt = 0;
  private endingCombo = false;
  private pending: PendingSwing | null = null;
  private pendingShot: PendingShot | null = null;
  private readonly projectiles: Projectile[] = [];

  constructor(scene: Phaser.Scene, weaponClass: WeaponClass) {
    super();
    this.scene = scene;
    this.weaponClass = weaponClass;
    this.ensureProjectileTextures();
  }

  private ensureProjectileTextures(): void {
    const t = this.scene.textures;
    if (!t.exists('proj-arrow')) {
      const g = this.scene.add.graphics();
      g.fillStyle(0xc9b98a, 1);
      g.fillRect(0, 3, 16, 2); // 살대
      g.fillStyle(0xd8dee4, 1);
      g.fillTriangle(16, 0, 16, 8, 21, 4); // 촉
      g.fillStyle(0x8a6f4a, 1);
      g.fillRect(0, 1, 4, 6); // 깃
      g.generateTexture('proj-arrow', 21, 8);
      g.destroy();
    }
    if (!t.exists('proj-bullet')) {
      const g = this.scene.add.graphics();
      g.fillStyle(0xffe9a8, 1);
      g.fillCircle(4, 3, 3);
      g.fillStyle(0xfff7dd, 1);
      g.fillCircle(3, 2, 1.3);
      g.generateTexture('proj-bullet', 8, 6);
      g.destroy();
    }
    if (!t.exists('proj-bolt')) {
      const g = this.scene.add.graphics();
      g.fillStyle(0x9a6cff, 0.45);
      g.fillCircle(7, 7, 7);
      g.fillStyle(0xc9aaff, 1);
      g.fillCircle(7, 7, 4);
      g.fillStyle(0xffffff, 0.9);
      g.fillCircle(6, 6, 1.8);
      g.generateTexture('proj-bolt', 14, 14);
      g.destroy();
    }
  }

  setWeapon(weaponClass: WeaponClass): void {
    if (weaponClass === this.weaponClass) return;
    this.weaponClass = weaponClass;
    this.pending = null;
    this.pendingShot = null; // 이미 날아간 투사체는 계속 난다 — 쏜 화살은 무기를 바꿔도 화살이다
    this.swingEndAt = 0;
    this.nextReadyAt = 0;
    if (this.combo > 0 || this.endingCombo) {
      this.combo = 0;
      this.endingCombo = false;
      this.emit('combo-end');
    }
  }

  /**
   * 공격 시도. false = 쿨다운/후딜 중.
   * 판정은 즉시가 아니라 windupMs 뒤에 발생하고 activeMs 동안 유지된다 (update 에서 처리).
   */
  tryAttack(
    px: number,
    py: number,
    facing: 1 | -1,
    mobs: Phaser.Physics.Arcade.Group,
    atk: number,
    crit: number,
    critDmg: number,
  ): boolean {
    const time = combatNow(this.scene);
    if (time < this.nextReadyAt) return false;

    const steps = COMBO_PROFILE[this.weaponClass];
    const spec = WEAPON_SPEC[this.weaponClass];
    const index = Math.min(this.combo, steps.length - 1);
    const step = steps[index];

    const reach = spec.reach * step.reachMul;
    const arc = Math.min(spec.arc * step.arcMul, 360);

    if (spec.projectile) {
      // 원거리 — 부채꼴 대신 windup 뒤 투사체 한 발. 쿨다운·콤보 흐름은 근접과 같다
      this.pendingShot = {
        x: px + facing * 16,
        y: py - 4,
        facing,
        step,
        fireAt: time + step.windupMs,
        mobs,
        atk,
        crit,
        critDmg,
      };
    } else {
      this.pending = {
        sector: { x: px, y: py, facing, reach, arc },
        step,
        activeFrom: time + step.windupMs,
        activeTo: time + step.windupMs + step.activeMs,
        mobs,
        atk,
        crit,
        critDmg,
        log: new SwingHitLog<Mob>(),
      };
    }

    const isFinal = index >= steps.length - 1;
    this.swingEndAt = time + spec.swingMs;
    this.nextReadyAt = this.swingEndAt + (isFinal ? ENDLAG_MS[this.weaponClass] : 0);
    this.comboExpiresAt = this.nextReadyAt + COMBO_RECOVERY_MS;
    this.combo = isFinal ? 0 : index + 1;
    this.endingCombo = isFinal;

    // 원거리의 swing 은 반동 플릭 — Effects 가 작은 부채꼴로 손맛만 준다
    const info: SwingInfo = spec.projectile
      ? { comboIndex: index, reach: 26, arc: 28, facing }
      : { comboIndex: index, reach, arc, facing };
    this.emit('swing', info);
    return true;
  }

  update(time: number): void {
    const swing = this.pending;
    if (swing !== null && time >= swing.activeFrom) {
      this.resolve(swing);
      if (time >= swing.activeTo) this.pending = null;
    }

    const shot = this.pendingShot;
    if (shot !== null && time >= shot.fireAt) {
      this.pendingShot = null;
      this.fire(shot);
    }
    if (this.projectiles.length > 0) this.updateProjectiles();

    if (time < this.nextReadyAt) return;

    // 마지막 타를 친 뒤 후딜이 끝났거나, 체인 도중 COMBO_RECOVERY_MS 를 넘겼으면 초기화
    if (this.endingCombo) {
      this.endingCombo = false;
      this.emit('combo-end');
    } else if (this.combo > 0 && time >= this.comboExpiresAt) {
      this.combo = 0;
      this.emit('combo-end');
    }
  }

  get comboIndex(): number {
    return this.combo;
  }

  get isAttacking(): boolean {
    return combatNow(this.scene) < this.swingEndAt;
  }

  private resolve(swing: PendingSwing): void {
    for (const obj of swing.mobs.getChildren()) {
      const mob = obj as Mob;
      if (!mob.active || mob.hp <= 0) continue;
      if (!sectorHitsCircle(swing.sector, { x: mob.x, y: mob.y, radius: mob.spec.radius }))
        continue;
      if (!swing.log.tryHit(mob)) continue;
      this.applyHit(
        mob,
        swing.sector.x,
        swing.sector.facing,
        swing.step,
        swing.atk,
        swing.crit,
        swing.critDmg,
      );
    }
  }

  /**
   * 피해 적용 한 곳 — 근접 부채꼴이든 투사체든 반드시 여기를 지난다.
   * computeDamage 를 안 거친 피해가 생기는 순간 AI 장비 검증이 거짓이 된다 (원칙 2).
   */
  private applyHit(
    mob: Mob,
    sourceX: number,
    facing: 1 | -1,
    step: ComboStep,
    atk: number,
    crit: number,
    critDmg: number,
  ): void {
    // 크리 판정 난수를 computeDamage 와 공유해야 표시(isCrit)와 실제 데미지가 어긋나지 않는다
    const roll = Math.random();
    const isCrit = roll < crit / 100;

    const raw = computeDamage(atk * step.damage, crit, critDmg, 0, roll);
    // 방패병 전방 감소 등 — 몹이 스스로 판단한다
    const damage = Math.max(1, Math.round(raw * mob.damageMultiplierFrom(sourceX)));

    const killed = mob.takeDamage(damage, facing * step.knockback);

    const info: HitInfo = { mob, damage, isCrit, killed, x: mob.x, y: mob.y };
    this.emit('hit', info);
  }

  // ── 투사체 ───────────────────────────────────

  private fire(shot: PendingShot): void {
    const spec = WEAPON_SPEC[this.weaponClass];
    const proj = spec.projectile;
    if (!proj) return; // windup 중에 근접으로 바꾼 경우 — 쏘지 않는다

    const key = PROJECTILE_KEY[this.weaponClass] ?? 'proj-bullet';
    const img = this.scene.add
      .image(shot.x, shot.y, key)
      .setDepth(7)
      .setFlipX(shot.facing === -1);

    this.projectiles.push({
      img,
      vx: shot.facing * proj.speed,
      startX: shot.x,
      range: proj.range,
      pierceLeft: proj.pierce ?? 1,
      hit: new Set(),
      step: shot.step,
      facing: shot.facing,
      mobs: shot.mobs,
      atk: shot.atk,
      crit: shot.crit,
      critDmg: shot.critDmg,
    });

    const info: ShootInfo = {
      x: shot.x,
      y: shot.y,
      facing: shot.facing,
      weaponClass: this.weaponClass,
    };
    this.emit('shoot', info);
  }

  private updateProjectiles(): void {
    const dt = this.scene.game.loop.delta / 1000;
    const bounds = this.scene.physics.world.bounds;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p) continue;
      p.img.x += p.vx * dt;
      this.onTrail?.(p.img.x, p.img.y, TRAIL_COLOR[this.weaponClass] ?? 0xc9b98a);

      const gone =
        Math.abs(p.img.x - p.startX) >= p.range ||
        p.img.x < bounds.x - 40 ||
        p.img.x > bounds.right + 40;

      if (!gone) {
        for (const obj of p.mobs.getChildren()) {
          const mob = obj as Mob;
          if (!mob.active || mob.hp <= 0 || p.hit.has(mob)) continue;
          // 납작한 히트박스 — 투사체는 수평으로 난다. 세로는 몸통 높이만큼만 본다
          if (Math.abs(mob.x - p.img.x) > mob.spec.radius + 10) continue;
          if (Math.abs(mob.y - p.img.y) > mob.spec.radius + 16) continue;

          p.hit.add(mob);
          this.applyHit(mob, p.img.x, p.facing, p.step, p.atk, p.crit, p.critDmg);
          p.pierceLeft--;
          if (p.pierceLeft <= 0) break;
        }
      }

      if (gone || p.pierceLeft <= 0) {
        p.img.destroy();
        this.projectiles.splice(i, 1);
      }
    }
  }
}
