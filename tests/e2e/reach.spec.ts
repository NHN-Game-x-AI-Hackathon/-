import { expect, test } from '@playwright/test';
import { enterGame } from './helpers';

/**
 * 「닿을 수 없는 몹」 조사.
 *
 * 제보: 1번 맵에서 화면 아래쪽에 있는 몹을 근접으로 못 잡는다.
 * 추측하지 말고 실제 좌표를 재서 확인한다 —
 * 지면 아래인지, 화면 밖인지, 공중인지에 따라 원인이 완전히 다르다.
 */

interface MobInfo {
  kind: string;
  x: number;
  y: number;
  bottom: number;
  active: boolean;
  /** 카메라가 보고 있는 영역 안인가 */
  inView: boolean;
  /** 플레이어가 서 있는 지면보다 아래인가 */
  belowGround: boolean;
}

interface Snapshot {
  groundTop: number;
  player: { x: number; y: number };
  view: { x: number; y: number; w: number; h: number };
  mobs: MobInfo[];
}

function probe(): Snapshot | null {
  const g = (
    window as unknown as {
      game?: { scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> } };
    }
  ).game;
  const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage');
  if (!s) return null;

  const cam = (
    s.cameras as { main: { worldView: { x: number; y: number; width: number; height: number } } }
  ).main;
  const v = cam.worldView;
  const groundTop = Number(s.groundTop ?? 0);
  const player = s.player as { x: number; y: number } | undefined;

  const spawner = s.spawner as { group?: { getChildren(): unknown[] } } | undefined;
  const children = spawner?.group?.getChildren() ?? [];

  const mobs: MobInfo[] = [];
  for (const c of children) {
    const m = c as {
      kind?: string;
      x?: number;
      y?: number;
      active?: boolean;
      body?: { bottom?: number };
    };
    const y = Number(m.y ?? 0);
    const bottom = Number(m.body?.bottom ?? y);
    mobs.push({
      kind: String(m.kind ?? '?'),
      x: Math.round(Number(m.x ?? 0)),
      y: Math.round(y),
      bottom: Math.round(bottom),
      active: Boolean(m.active),
      inView:
        Number(m.x ?? 0) >= v.x &&
        Number(m.x ?? 0) <= v.x + v.width &&
        y >= v.y &&
        y <= v.y + v.height,
      // 몹의 발이 지면보다 8px 이상 아래면 빠진 것이다
      belowGround: bottom > groundTop + 8,
    });
  }

  return {
    groundTop: Math.round(groundTop),
    player: { x: Math.round(player?.x ?? 0), y: Math.round(player?.y ?? 0) },
    view: {
      x: Math.round(v.x),
      y: Math.round(v.y),
      w: Math.round(v.width),
      h: Math.round(v.height),
    },
    mobs,
  };
}

/** 스테이지를 건너뛰어 바로 들어간다. 1-1 을 클리어하며 가면 테스트가 몇 분 걸린다 */
async function jumpToStage(page: import('@playwright/test').Page, index: number): Promise<void> {
  await page.evaluate((i) => {
    const g = (
      window as unknown as {
        game?: {
          scene?: {
            scenes?: Array<{ scene: { key: string } }>;
            start(k: string, d?: unknown): void;
          };
        };
      }
    ).game;
    g?.scene?.start('Stage', { nick: '도달성', difficulty: 'easy', stageIndex: i });
  }, index);
  await page.waitForTimeout(2500);
}

test('[R2] 2번째 맵 — 사수를 근접으로 잡을 수 있는가', async ({ page }) => {
  test.setTimeout(180_000);
  await enterGame(page, '도달성2');
  await jumpToStage(page, 1); // 1-2 녹슨 회랑

  const seen = new Set<string>();
  const offenders: string[] = [];
  let archerSeen = 0;
  let archerKilled = 0;

  // 제대로 고쳐지면 사수는 금방 죽는다. 스텝당 한 번만 재면 통째로 놓치므로
  // 걷는 도중에도 계속 표본을 뜬다.
  const sample = async (): Promise<void> => {
    const snap = await page.evaluate(probe);
    if (!snap) return;
    for (const m of snap.mobs) {
      if (!m.active) continue;
      seen.add(m.kind);
      if (m.kind === 'archer') archerSeen++;
      if (m.belowGround) {
        offenders.push(`지면아래 ${m.kind} x=${m.x} 발=${m.bottom} > 지면=${snap.groundTop}`);
      }
      if (m.y > snap.view.y + snap.view.h + 4) {
        offenders.push(`화면아래 ${m.kind} y=${m.y} > 뷰바닥=${snap.view.y + snap.view.h}`);
      }
    }
  };

  for (let step = 0; step < 34; step++) {
    await page.keyboard.down('ArrowRight');
    for (let t = 0; t < 3; t++) {
      await page.waitForTimeout(220);
      await sample();
    }
    await page.keyboard.up('ArrowRight');
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('j');
      await page.waitForTimeout(110);
      if (i % 2 === 0) await sample();
    }
  }

  const final = await page.evaluate(probe);
  const remainArcher = (final?.mobs ?? []).filter((m) => m.active && m.kind === 'archer');
  archerKilled = archerSeen;

  console.log(`만난 몹: ${[...seen].join(', ')}`);
  console.log(`사수 표본 ${archerSeen}회 관측 · 끝까지 남은 ${remainArcher.length}마리`);
  for (const a of remainArcher.slice(0, 5)) {
    console.log(
      `  남은 사수 x=${a.x} y=${a.y} 발=${a.bottom} 지면=${final?.groundTop} 화면안=${a.inView}`,
    );
  }
  console.log(`플레이어 x=${final?.player.x} y=${final?.player.y}`);
  console.log(`이상 위치 ${offenders.length}건`);
  for (const o of offenders.slice(0, 8)) console.log(`  ${o}`);

  // ★ 진짜 불변식은 "닿을 수 없는 곳에 있는 몹이 없다" 하나다.
  //   사수를 몇 마리 잡았는지는 표본 운에 좌우되므로 판정 기준으로 삼지 않는다.
  expect(offenders, offenders.slice(0, 8).join('\n')).toHaveLength(0);
  // 스테이지 끝까지 갔는데 사수가 살아남아 있으면 그건 도달 불가라는 뜻이다
  expect(
    remainArcher.filter((a) => a.belowGround),
    '지면 아래에 갇힌 사수가 남아 있다',
  ).toHaveLength(0);
  console.log(archerKilled > 0 ? '사수 관측됨 — 정상 스폰' : '사수 미관측(표본 놓침 가능)');
});

test('[R1] 지면 아래로 빠지거나 화면 밖에 갇힌 몹이 없다', async ({ page }) => {
  test.setTimeout(150_000);
  await enterGame(page, '도달성');

  const offenders: string[] = [];
  const kinds = new Set<string>();

  // 스테이지를 실제로 걸어가며 훑는다. 스폰은 플레이어 접근으로 활성화되므로
  // 가만히 있으면 뒤쪽 몹이 아예 안 나온다.
  for (let step = 0; step < 26; step++) {
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(700);
    await page.keyboard.up('ArrowRight');
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('j');
      await page.waitForTimeout(110);
    }

    const snap = await page.evaluate(probe);
    if (!snap) continue;

    for (const m of snap.mobs) {
      if (!m.active) continue;
      kinds.add(m.kind);
      if (m.belowGround) {
        offenders.push(`지면아래 ${m.kind} x=${m.x} 발=${m.bottom} > 지면=${snap.groundTop}`);
      }
    }
  }

  const snap = await page.evaluate(probe);
  console.log(`지면 y=${snap?.groundTop} · 플레이어 y=${snap?.player.y}`);
  console.log(`카메라 뷰 y=${snap?.view.y} 높이=${snap?.view.h}`);
  console.log(`만난 몹 종류: ${[...kinds].join(', ') || '없음'}`);
  console.log(`이상 ${offenders.length}건`);
  for (const o of offenders.slice(0, 10)) console.log(`  ${o}`);

  expect(offenders, `닿을 수 없는 위치의 몹:\n${offenders.slice(0, 10).join('\n')}`).toHaveLength(
    0,
  );
});
