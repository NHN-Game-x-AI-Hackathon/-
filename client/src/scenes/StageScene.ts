import { MOVE_SPEED_PX, PLAYER_BASE, STARTER_WEAPON_ATK } from '@shared/constants';
import Phaser from 'phaser';

/**
 * 전투 본체. 소유: P1 (개발문서/02 §3)
 *
 * ⚠️ 지금은 "스택이 돌아간다"를 증명하는 최소 골격이다.
 *    이동·점프만 있고 공격·대시·몹 AI·보스는 없다. P1이 채운다.
 */
export class StageScene extends Phaser.Scene {
  private player!: Phaser.Types.Physics.Arcade.SpriteWithDynamicBody;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private hud!: Phaser.GameObjects.Text;
  private nick = '';

  constructor() {
    super('Stage');
  }

  init(data: { nick?: string }): void {
    this.nick = data?.nick ?? '이름 없음';
  }

  create(): void {
    const { width, height } = this.scale;

    // 바닥
    const ground = this.physics.add.staticGroup();
    for (let x = 0; x < width + 64; x += 64) {
      ground
        .create(x, height - 40, 'px-ground')
        .setOrigin(0, 0)
        .refreshBody();
    }

    // 플레이어
    this.player = this.physics.add.sprite(120, height - 160, 'px-player');
    this.player.setCollideWorldBounds(true);
    this.physics.add.collider(this.player, ground);

    this.cursors = this.input.keyboard!.createCursorKeys();

    // @shared 경로 별칭이 실제로 해석되는지 화면으로 확인한다
    const atk = PLAYER_BASE.atk + STARTER_WEAPON_ATK;
    this.hud = this.add
      .text(16, 16, '', { fontSize: '14px', color: '#e8e3da', lineSpacing: 4 })
      .setScrollFactor(0);
    this.hud.setText([
      `${this.nick} — 접속됨`,
      `기본 ATK ${PLAYER_BASE.atk} + 기본검 ${STARTER_WEAPON_ATK} = ${atk}   (@shared 로드 OK)`,
      '← → 이동 · ↑ 점프',
      '',
      'TODO(P1): 공격/대시/몹/보스   TODO(P2): 대장간   TODO(P3): 인벤·UI',
    ]);
  }

  update(): void {
    const body = this.player.body;
    const onGround = body.blocked.down || body.touching.down;

    if (this.cursors.left.isDown) {
      this.player.setVelocityX(-MOVE_SPEED_PX);
      this.player.setFlipX(true);
    } else if (this.cursors.right.isDown) {
      this.player.setVelocityX(MOVE_SPEED_PX);
      this.player.setFlipX(false);
    } else {
      this.player.setVelocityX(0);
    }

    if (this.cursors.up.isDown && onGround) {
      this.player.setVelocityY(-620);
    }
  }
}
