import { COMBO_RECOVERY_MS, WEAPON_SPEC } from '@shared/constants';
import { computeDamage } from '@shared/formula';
import type { WeaponClass } from '@shared/types';
import Phaser from 'phaser';
import type { Mob } from '../entities/Mob';
import { type SectorSpec, SwingHitLog, sectorHitsCircle } from './HitBox';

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
};

/** 콤보 마지막 타 이후 후딜(ms). GDD §5.2 는 한손검 0.25s 기준 */
const ENDLAG_MS: Record<WeaponClass, number> = {
  sword: 250,
  greatsword: 400,
  dagger: 150,
  spear: 300,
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

export class WeaponAttack extends Phaser.Events.EventEmitter {
  private readonly scene: Phaser.Scene;
  private weaponClass: WeaponClass;

  /** 다음 공격이 사용할 콤보 단계 (0 = 체인 없음) */
  private combo = 0;
  private swingEndAt = 0;
  private nextReadyAt = 0;
  private comboExpiresAt = 0;
  private endingCombo = false;
  private pending: PendingSwing | null = null;

  constructor(scene: Phaser.Scene, weaponClass: WeaponClass) {
    super();
    this.scene = scene;
    this.weaponClass = weaponClass;
  }

  setWeapon(weaponClass: WeaponClass): void {
    if (weaponClass === this.weaponClass) return;
    this.weaponClass = weaponClass;
    this.pending = null;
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
    const time = this.scene.time.now;
    if (time < this.nextReadyAt) return false;

    const steps = COMBO_PROFILE[this.weaponClass];
    const spec = WEAPON_SPEC[this.weaponClass];
    const index = Math.min(this.combo, steps.length - 1);
    const step = steps[index];

    const reach = spec.reach * step.reachMul;
    const arc = Math.min(spec.arc * step.arcMul, 360);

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

    const isFinal = index >= steps.length - 1;
    this.swingEndAt = time + spec.swingMs;
    this.nextReadyAt = this.swingEndAt + (isFinal ? ENDLAG_MS[this.weaponClass] : 0);
    this.comboExpiresAt = this.nextReadyAt + COMBO_RECOVERY_MS;
    this.combo = isFinal ? 0 : index + 1;
    this.endingCombo = isFinal;

    const info: SwingInfo = { comboIndex: index, reach, arc, facing };
    this.emit('swing', info);
    return true;
  }

  update(time: number): void {
    const swing = this.pending;
    if (swing !== null && time >= swing.activeFrom) {
      this.resolve(swing);
      if (time >= swing.activeTo) this.pending = null;
    }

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
    return this.scene.time.now < this.swingEndAt;
  }

  private resolve(swing: PendingSwing): void {
    for (const obj of swing.mobs.getChildren()) {
      const mob = obj as Mob;
      if (!mob.active || mob.hp <= 0) continue;
      if (!sectorHitsCircle(swing.sector, { x: mob.x, y: mob.y, radius: mob.spec.radius })) continue;
      if (!swing.log.tryHit(mob)) continue;

      // 크리 판정 난수를 computeDamage 와 공유해야 표시(isCrit)와 실제 데미지가 어긋나지 않는다
      const roll = Math.random();
      const isCrit = roll < swing.crit / 100;

      const raw = computeDamage(
        swing.atk * swing.step.damage,
        swing.crit,
        swing.critDmg,
        0,
        roll,
      );
      // 방패병 전방 감소 등 — 몹이 스스로 판단한다
      const damage = Math.max(1, Math.round(raw * mob.damageMultiplierFrom(swing.sector.x)));

      const killed = mob.takeDamage(damage, swing.sector.facing * swing.step.knockback);

      const info: HitInfo = { mob, damage, isCrit, killed, x: mob.x, y: mob.y };
      this.emit('hit', info);
    }
  }
}
