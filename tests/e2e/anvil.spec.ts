import { expect, test } from '@playwright/test';
import { enterGame } from './helpers';

/**
 * 대기 연출을 눈으로 본다. 망치가 실제로 움직이는지, 멘트가 실제로 바뀌는지.
 * "구현했다"와 "화면에서 그렇게 보인다"는 다른 말이다.
 */
const DIR = 'tests/shots';

test('망치질 연출 캡처 + 멘트 교체 확인', async ({ page }) => {
  test.setTimeout(90_000);
  await enterGame(page, '망치');

  await page.keyboard.press('f');
  await page.waitForTimeout(1200);

  // 착용 중인 기본검을 해제해서 넣고, 재료를 하나 더 얹는다
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-act="unequip-base"]')?.click(),
  );
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const cells = [...document.querySelectorAll<HTMLElement>('#forge-picker .cell[data-uid]')];
    for (const c of cells.slice(0, 2)) c.click();
  });
  await page.waitForTimeout(600);

  await page.evaluate(() => document.querySelector<HTMLElement>('#forge-next')?.click());
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/20-대장간-확인.png` });

  // 벼리기 시작
  await page.evaluate(() => {
    const b = [...document.querySelectorAll<HTMLElement>('[data-act="forge"]')].pop();
    b?.click();
  });

  // 망치질 구간을 세 시점에서 잡는다 — 망치 각도가 달라야 움직이는 것이다
  await page.waitForTimeout(420);
  await page.screenshot({ path: `${DIR}/21-망치-a.png` });

  const line1 = await page.evaluate(() => document.querySelector('#forge-line')?.textContent ?? '');

  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${DIR}/22-망치-b.png` });

  const line2 = await page.evaluate(() => document.querySelector('#forge-line')?.textContent ?? '');

  await page.waitForTimeout(1500);
  const line3 = await page.evaluate(() => document.querySelector('#forge-line')?.textContent ?? '');
  await page.screenshot({ path: `${DIR}/23-망치-c.png` });

  console.log(`멘트 1: "${line1}"`);
  console.log(`멘트 2: "${line2}"`);
  console.log(`멘트 3: "${line3}"`);

  expect(line1, '대기 멘트가 비어 있다').not.toBe('');
  expect(
    line1 !== line2 || line2 !== line3,
    '멘트가 한 번도 안 바뀐다 — 멈춘 화면으로 읽힌다',
  ).toBe(true);

  // 결과까지
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${DIR}/24-결과.png` });
});
