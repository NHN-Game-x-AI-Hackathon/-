import { test } from '@playwright/test';

/**
 * 화면을 실제로 눈으로 보기 위한 캡처. 판정하지 않는다.
 * "구현했다"와 "그렇게 보인다"는 다른 말이다 — 디자인 작업은 반드시 여기서 시작한다.
 */
const DIR = 'tests/shots';

test('모든 화면 캡처', async ({ page }) => {
  test.setTimeout(240_000);

  // 1. 타이틀
  await page.goto('/');
  await page.locator('#nick').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${DIR}/01-타이틀.png` });

  // 16·17. 인트로 — 새 계정 직후 한 번만 나오므로 수동 가입으로 잡는다
  await page.locator('#nick').fill('벼름');
  await page.locator('#go').click();
  await page.locator('#intro-skip').waitFor({ state: 'visible', timeout: 20_000 });
  await page.locator('#intro-stage').click(); // → 2비트: 프롤로그 (망치질)
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${DIR}/16-인트로-프롤로그.png` });
  for (let i = 0; i < 8; i++) await page.locator('#intro-stage').click(); // → 10비트: 좌측 포커스
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${DIR}/19-인트로-포커스.png` });
  await page.locator('#intro-stage').click();
  await page.locator('#intro-stage').click(); // → 12비트: 銘 + [깨어나기]
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `${DIR}/17-인트로-엔딩.png` });
  await page.locator('#intro-done').click();

  // 2·3. 로비 — 에피소드 / 난이도
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/02-로비-에피소드.png` });
  // 03 — 협동 역할 선택 (난이도는 02 허브에 인라인으로 이미 찍힌다)
  await page.evaluate(() => document.querySelector<HTMLElement>('#lb-coop')?.click());
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${DIR}/03-협동-역할선택.png` });
  await page.evaluate(() => document.querySelector<HTMLElement>('#lb-back')?.click());
  await page.waitForTimeout(400);

  // 14. 최초 발견 랭킹 (번호는 추가 순서 — 화면 흐름상 로비 곁이라 여기서 찍는다)
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-act="ranking"]')?.click());
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${DIR}/14-랭킹.png` });
  await page.evaluate(() => document.querySelector<HTMLElement>('#lb-back')?.click());
  await page.waitForTimeout(400);

  // 15. 계정 — 복귀 코드·로그아웃
  await page.evaluate(() => document.querySelector<HTMLElement>('.lb-bar__me')?.click());
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${DIR}/15-계정.png` });
  await page.evaluate(() => document.querySelector<HTMLElement>('#lb-back')?.click());
  await page.waitForTimeout(400);

  // 4·5. 인게임
  await page.locator('#lb-enter').click();
  await page.waitForTimeout(3200);
  await page.screenshot({ path: `${DIR}/04-인게임-시작.png` });
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('j');
    await page.waitForTimeout(140);
  }
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${DIR}/05-인게임-전투.png` });

  // 18. ESC 일시정지 메뉴 (이어하기/설정/끝내기)
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${DIR}/18-일시정지.png` });
  await page.keyboard.press('Escape'); // 이어하기
  await page.waitForTimeout(400);

  // 6·7. 인벤토리 (우측 상시 도크 — 게임은 계속 돈다)
  await page.keyboard.press('i');
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `${DIR}/06-인벤-장비.png` });
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-tab="worn"]')?.click());
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${DIR}/07-인벤-착용.png` });

  // 8~10. 대장간 — 재료 / 확인(미리보기 물음표) / 실패 결과(데모)
  await page.keyboard.press('f');
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `${DIR}/08-대장간-재료.png` });
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-act="unequip-base"]')?.click(),
  );
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const c = [...document.querySelectorAll<HTMLElement>('#forge-picker .cell[data-uid]')];
    c[1]?.click();
    c[2]?.click();
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector<HTMLElement>('#forge-next')?.click());
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `${DIR}/09-대장간-확인-미리보기.png` });

  // 데모로 실패 결과
  await page.evaluate(() => {
    const sel = document.querySelector<HTMLSelectElement>('#forge-demo');
    if (sel) {
      sel.value = 'failed';
      sel.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll<HTMLElement>('[data-act="forge"]')].pop();
    b?.click();
  });
  await page.waitForTimeout(7500);
  await page.screenshot({ path: `${DIR}/10-대장간-실패결과.png` });
  await page.keyboard.press('i'); // 도크를 인벤으로 되돌린다 (ESC 는 이제 일시정지)
  await page.waitForTimeout(800);

  // 11·12. 사망 / 클리어 카드 (씬 내부 호출 — 연출 확인용)
  const callFinish = (kind: string) =>
    page.evaluate((k) => {
      const g = (
        window as unknown as {
          game?: {
            scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> };
          };
        }
      ).game;
      const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage') as
        | (Record<string, unknown> & { finish?: (k: string) => void })
        | undefined;
      (s as { finish?: (k: string) => void })?.finish?.(k);
    }, kind);

  await callFinish('dead');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/11-사망카드.png` });

  // 13. 보스방
  await page.evaluate(() => {
    const g = (window as unknown as { game?: { scene?: { start(k: string, d?: unknown): void } } })
      .game;
    g?.scene?.start('Stage', { nick: '벼름', difficulty: 'easy', stageIndex: 3 });
  });
  await page.waitForTimeout(3000);
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1600);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${DIR}/12-보스방.png` });

  await callFinish('complete');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${DIR}/13-클리어카드.png` });
});
