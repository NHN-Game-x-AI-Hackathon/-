import { test } from '@playwright/test';
import { enterGame, login } from './helpers';

/**
 * 화면을 실제로 눈으로 보기 위한 캡처. 판정하지 않는다.
 *
 * 그동안 밀도(버튼 개수)와 PNG 바이트만 재고 "통과" 라고 했는데,
 * 사용자는 세 번 연속 "구리다" 고 했다. 내 지표가 사람이 보는 것을 못 담았다는 뜻이다.
 * 고치기 전에 먼저 본다.
 */

const SHOT = { path: '', fullPage: false } as const;
const DIR = 'tests/shots';

test('모든 화면 캡처', async ({ page }) => {
  test.setTimeout(120_000);

  // 1. 타이틀
  await page.goto('/');
  await page.locator('#nick').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${DIR}/01-타이틀.png` });

  // 2. 로비
  await login(page, '벼름');
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/02-로비.png` });

  // 3. 인게임
  await page.locator('#lb-enter').click();
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${DIR}/03-인게임.png` });

  // 4. 인게임 — 좀 싸운 뒤
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('j');
    await page.waitForTimeout(140);
  }
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${DIR}/04-인게임-전투중.png` });

  // 5. 인벤토리 — 장비 탭
  await page.keyboard.press('i');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${DIR}/05-인벤-장비.png` });

  // 6. 인벤토리 — 착용 탭
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-tab="worn"]')?.click());
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/06-인벤-착용.png` });

  // 7. 인벤토리 — 무기 슬롯 파고들기
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-slot="weapon"]')?.click());
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/07-인벤-무기칸.png` });

  // 8. 인벤토리 — 도감
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-tab="codex"]')?.click());
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/08-인벤-도감.png` });

  // 9. 대장간 — 1단계
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);
  await page.keyboard.press('f');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${DIR}/09-대장간-재료.png` });

  // 10. 대장간 — 재료를 넣은 상태
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-act="unequip-base"]')?.click();
  });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const cells = [...document.querySelectorAll<HTMLElement>('#forge-picker .cell[data-uid]')];
    for (const c of cells.slice(0, 3)) c.click();
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${DIR}/10-대장간-재료넣음.png` });

  // 11. 대장간 — 2단계 확인
  await page.evaluate(() => document.querySelector<HTMLElement>('#forge-next')?.click());
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${DIR}/11-대장간-확인.png` });
});
