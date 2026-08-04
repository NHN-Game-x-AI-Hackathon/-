import { expect, test } from '@playwright/test';
import { collectErrors, enterGame, login } from './helpers';

/**
 * 에러 전수 점검. 개발 원칙 1순위가 "에러가 없는 것" 이므로 별도 파일로 둔다.
 *
 * 화면 하나만 열어 보고 "에러 없음" 이라고 하면 안 된다. 실제로 사람이 지나가는
 * 경로를 전부 밟으면서 console.error · pageerror · 실패한 네트워크 요청을 모은다.
 */

/** 정상 동작인데 에러처럼 보이는 것들 — 근거를 적지 않은 예외는 두지 않는다 */
const EXPECTED = [
  // 스프라이트가 아직 없으면 클라이언트가 img 를 지우고 코드 그림으로 대체한다.
  // 이 404 는 설계된 폴백 경로다.
  /\/api\/sprite\//,
];

function unexpected(list: string[]): string[] {
  return list.filter((e) => !EXPECTED.some((re) => re.test(e)));
}

test('[E-ALL] 전 화면을 지나가며 에러를 모은다', async ({ page }) => {
  test.setTimeout(120_000);

  const errors = collectErrors(page);
  const netFails: string[] = [];
  page.on('requestfailed', (r) =>
    netFails.push(`${r.method()} ${r.url()} — ${r.failure()?.errorText ?? '?'}`),
  );
  page.on('response', (r) => {
    if (r.status() >= 400) netFails.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });

  // 타이틀 → 로비 → 전투
  await enterGame(page, '에러전수');
  await page.waitForTimeout(1500);

  // 실제 조작 — 이동·점프·공격·대시
  for (const k of ['ArrowRight', 'Space', 'j', 'k', 'ArrowLeft', 'j', 'j']) {
    await page.keyboard.press(k);
    await page.waitForTimeout(220);
  }

  // 인벤토리 전 탭
  await page.keyboard.press('i');
  await page.waitForTimeout(1000);
  for (const tab of ['worn', 'avatar', 'material', 'codex', 'gear']) {
    await page.evaluate((t) => {
      document.querySelector<HTMLElement>(`[data-tab="${t}"]`)?.click();
    }, tab);
    await page.waitForTimeout(400);
  }
  // 착용 슬롯 파고들기
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-tab="worn"]')?.click());
  await page.waitForTimeout(400);
  for (const slot of ['weapon', 'helm', 'chest', 'legs']) {
    await page.evaluate((s) => {
      document.querySelector<HTMLElement>(`[data-slot="${s}"]`)?.click();
    }, slot);
    await page.waitForTimeout(300);
    await page.evaluate(() => document.querySelector<HTMLElement>('[data-slot-back]')?.click());
    await page.waitForTimeout(250);
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);

  // 대장간 — 재료 넣고 되돌리기까지
  await page.keyboard.press('f');
  await page.waitForTimeout(1000);
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-act="unequip-base"]')?.click(),
  );
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const c = [...document.querySelectorAll<HTMLElement>('#forge-picker .cell[data-uid]')];
    for (const x of c.slice(0, 2)) x.click();
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector<HTMLElement>('#forge-next')?.click());
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-act="back"]')?.click());
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-act="clear"]')?.click());
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);

  // 전투 복귀 후 조금 더
  for (const k of ['ArrowRight', 'j', 'Space', 'j']) {
    await page.keyboard.press(k);
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(1200);

  const bad = unexpected(errors);
  const badNet = unexpected(netFails);
  if (bad.length) console.log(`콘솔 에러:\n${bad.join('\n')}`);
  if (badNet.length) console.log(`네트워크 실패:\n${badNet.join('\n')}`);
  console.log(
    `콘솔 ${errors.length}건(예외 제외 ${bad.length}) · 네트워크 ${netFails.length}건(예외 제외 ${badNet.length})`,
  );

  expect(bad, `콘솔·런타임 에러 ${bad.length}건`).toHaveLength(0);
  expect(badNet, `실패한 요청 ${badNet.length}건`).toHaveLength(0);
});

test('[E-LOBBY] 로비에서 머물러도 에러가 없다', async ({ page }) => {
  const errors = collectErrors(page);
  await login(page, '로비에러');
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(2500);
  expect(unexpected(errors), unexpected(errors).join('\n')).toHaveLength(0);
});
