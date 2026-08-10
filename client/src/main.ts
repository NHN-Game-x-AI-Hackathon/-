import Phaser from 'phaser';
import { armAudioUnlock } from './audio/engine';
import { BootScene } from './scenes/BootScene';
import { LobbyScene } from './scenes/LobbyScene';
import { StageScene } from './scenes/StageScene';
import { TitleScene } from './scenes/TitleScene';

/**
 * 진입점. 씬 등록만 한다 — 씬 내부 로직은 각 파일에서.
 * 소유: P3 (개발문서/02 §3)
 */
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-canvas',
  backgroundColor: '#1a1613',
  scale: {
    mode: Phaser.Scale.RESIZE,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: '100%',
    height: '100%',
  },
  physics: {
    default: 'arcade',
    arcade: {
      gravity: { x: 0, y: 1400 },
      debug: false,
    },
  },
  scene: [BootScene, TitleScene, LobbyScene, StageScene],
};

const game = new Phaser.Game(config);

// 브라우저는 사용자 제스처 전에 소리를 못 낸다 — 첫 클릭·키에서 깨운다
armAudioUnlock();

// E2E 테스트용 디버그 훅. 프로덕션에서도 읽기 전용이라 무해하다.
(window as unknown as { game: Phaser.Game }).game = game;
