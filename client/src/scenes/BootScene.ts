import Phaser from 'phaser';

/**
 * 에셋 로드 + 임시 텍스처 생성.
 * 소유: P3
 *
 * 아직 스프라이트가 없으므로 도형으로 텍스처를 만들어 쓴다.
 * 실제 에셋이 들어오면 preload()에서 load.atlas(...)로 교체한다.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  preload(): void {
    // TODO(P1): 무기·몹 아틀라스 로드
    //   this.load.atlas('weapons', 'assets/sprites/weapons.png', 'assets/sprites/weapons.json');
  }

  create(): void {
    this.makeRect('px-player', 28, 40, 0xd9c9a3);
    this.makeRect('px-ground', 64, 16, 0x3a332b);
    this.makeRect('px-mob', 24, 24, 0xa05a4a);

    this.scene.start('Stage');
  }

  /** 단색 사각형 텍스처를 만든다 (에셋 없이 개발을 시작하기 위한 임시 수단) */
  private makeRect(key: string, w: number, h: number, color: number): void {
    const g = this.add.graphics();
    g.fillStyle(color, 1);
    g.fillRect(0, 0, w, h);
    g.generateTexture(key, w, h);
    g.destroy();
  }
}
