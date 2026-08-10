import { expect, test } from '@playwright/test';
import { enterGame } from './helpers';

test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

/**
 * 모바일 1인 플레이 조작 (260809 팀 구현분 회귀).
 * 협동 모바일은 coop.spec.ts 가 본다 — 여기는 **혼자 할 때** 패드가 뜨고 실제로 움직이는가.
 *
 * ⚠ dispatchEvent('pointerdown') 으로 누르지 말 것. pointerId 가 없어
 *   setPointerCapture 에서 걸려 핸들러가 중간에 죽는다 — 제품은 멀쩡한데 테스트만 빨개진다.
 *   반드시 mouse/touchscreen 같은 실제 입력으로 누른다.
 */
test('[MOB] 1인 모바일 조작 패드가 뜨고 실제로 움직인다', async ({ page }) => {
  await enterGame(page, '모바일');
  const vis = await page.evaluate(() => {
    const root = document.getElementById('mobile-controls');
    const btns = [...document.querySelectorAll<HTMLElement>('[data-mobile]')].map(
      (b) => b.dataset.mobile ?? '',
    );
    return {
      cls: document.body.className,
      display: root ? getComputedStyle(root).display : 'none',
      btns,
    };
  });
  console.log('모바일 상태:', JSON.stringify(vis));
  expect(vis.display, '모바일인데 조작 패드가 안 보인다').not.toBe('none');

  // 오른쪽 버튼을 눌러 실제로 이동하는지
  const px = () =>
    page.evaluate(() => {
      const g = (
        window as unknown as {
          game?: {
            scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> };
          };
        }
      ).game;
      const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage') as {
        player?: { x: number };
      };
      return s?.player?.x ?? 0;
    });
  const before = await px();
  const box = await page.locator('[data-mobile="right"]').boundingBox();
  if (!box) throw new Error('버튼 없음');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  const after = await px();
  console.log(`모바일 이동: ${Math.round(before)} → ${Math.round(after)}`);
  expect(after, '모바일 ▶ 를 눌렀는데 안 움직인다').toBeGreaterThan(before + 20);
});
