/**
 * 전투 절대 시각. 소유: 전투 트랙.
 *
 * Phaser Clock 은 `paused = true` 여도 `now` 를 멈추지 않는다 —
 * `Clock.update()` 가 paused 검사보다 **먼저** `this.now = time` 을 대입하기 때문이다.
 * `time.paused` 가 멈추는 것은 delayedCall 같은 타이머 이벤트뿐이다.
 *
 * 그래서 scene.time.now(= update 의 time 인자)를 그대로 쓰면 ESC 메뉴로 세계를
 * 멈춘 동안에도 시각이 계속 흐르고, 메뉴를 오래 열었다 닫는 순간 몹의
 * stateUntil·예고·돌진 쿨다운이 한꺼번에 만료된다.
 *
 * 멈춘 동안의 시간을 여기서 빼서 "정말로 멈추는 시계"를 만든다.
 * 전투의 모든 절대 시각(stateUntil·dashReadyAt·swingEndAt·장판 until…)은
 * scene.time.now 대신 이 함수 하나만 쓴다. 섞어 쓰면 그 값만 어긋난다.
 */

import type Phaser from 'phaser';

/** 멈춰 있던 시간의 누적. 게임 루프 시계는 씬 재시작으로 초기화되지 않으므로 함께 유지한다 */
let frozenTotalMs = 0;
/** 0이 아니면 멈춰 있는 중. 그 순간의 raw 시각 */
let frozenAt = 0;

export function combatNow(scene: Phaser.Scene): number {
  return (frozenAt !== 0 ? frozenAt : scene.time.now) - frozenTotalMs;
}

export function freezeCombatClock(scene: Phaser.Scene): void {
  if (frozenAt === 0) frozenAt = scene.time.now;
}

export function unfreezeCombatClock(scene: Phaser.Scene): void {
  if (frozenAt === 0) return;
  frozenTotalMs += Math.max(0, scene.time.now - frozenAt);
  frozenAt = 0;
}
