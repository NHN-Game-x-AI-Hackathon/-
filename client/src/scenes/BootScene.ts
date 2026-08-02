import Phaser from 'phaser';
import { ensureMobTextures, ensurePlayerTextures } from '../render/MobComposer';

/**
 * 텍스처 생성. 소유: P3
 *
 * 외부 이미지·CDN 금지 규칙 때문에 모든 그림은 코드로 만든다.
 * 여기서 한 번만 굽고, 이후 씬은 키로만 참조한다.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  create(): void {
    // 단색 폴백. 아래 ensure*Textures 가 같은 키를 덮어써도 안전하도록 먼저 만든다
    this.makeRect('px-player', 28, 40, 0xd9c9a3);
    this.makeRect('px-ground', 64, 16, 0x3a332b);
    this.makeRect('px-mob', 24, 24, 0xa05a4a);

    // ★ 이 두 줄이 없으면 몹 8종이 전부 missing-texture(초록 사각형)로 뜬다.
    //   ensurePlayerTextures 는 'px-player' 를 의도적으로 덮어쓰므로 makeRect 뒤여야 한다.
    ensureMobTextures(this);
    ensurePlayerTextures(this);

    this.scene.start('Title');
  }

  private makeRect(key: string, w: number, h: number, color: number): void {
    if (this.textures.exists(key)) return;
    const g = this.add.graphics();
    g.fillStyle(color, 1);
    g.fillRect(0, 0, w, h);
    g.generateTexture(key, w, h);
    g.destroy();
  }
}
