import { expect, test } from '@playwright/test';
import { skipIntroIfShown } from './helpers';

/**
 * 협동 모드 (기획 §7) — 실제 두 브라우저(두 계정)로 왕복 검증한다.
 * 매칭 → 역할 분리(용사 스테이지 / 대장장이 화로) → 채팅 중계 → 이탈 시 1인 전환.
 * 드랍→원격장착 릴레이는 채팅과 같은 SSE 경로라 채팅이 곧 회귀 방증이다.
 */

test('[C1] 협동 — 매칭·역할 분리·채팅·이탈 시 1인 전환', async ({ browser }) => {
  test.setTimeout(90_000);

  const ctxHero = await browser.newContext({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
  });
  const ctxSmith = await browser.newContext();
  const hero = await ctxHero.newPage();
  const smith = await ctxSmith.newPage();

  // 두 게스트 계정
  for (const p of [hero, smith]) {
    await p.goto('/');
    await p.locator('#guest').waitFor({ state: 'visible', timeout: 15_000 });
    await p.locator('#guest').click();
    await skipIntroIfShown(p);
    await p.locator('#lb-enter').waitFor({ state: 'visible', timeout: 20_000 });
  }

  // 용사가 먼저 큐에 → 대장장이가 들어오면 즉시 매칭
  await hero.locator('#lb-coop').click();
  await hero.locator('#lb-role-hero').click();
  await expect(hero.getByText('대장장이를 기다리는 중')).toBeVisible({ timeout: 5000 });

  await smith.locator('#lb-coop').click();
  await smith.locator('#lb-role-smith').click();

  // 매칭 결과 — 용사는 전투(채팅 위젯 + 캔버스), 대장장이는 화로(#forge-root)
  await hero.waitForSelector('#coop-chat', { timeout: 15_000 });
  await smith.waitForSelector('#coop-chat', { timeout: 15_000 });
  await smith.waitForSelector('#forge-root', { timeout: 10_000 });

  // 모바일 협동에서도 상시 도크 왼쪽에 이동·전투 조작 영역이 남아야 한다.
  await expect(hero.locator('body')).toHaveClass(/stage-coop/);
  await expect(hero.locator('.mobile-pad--move')).toBeVisible();
  await expect(hero.locator('.mobile-pad--action')).toBeVisible();
  const controlLayout = await hero.evaluate(() => {
    const dock = document.getElementById('ui-overlay')?.getBoundingClientRect();
    const move = document.querySelector('.mobile-pad--move')?.getBoundingClientRect();
    const action = document.querySelector('.mobile-pad--action')?.getBoundingClientRect();
    return {
      dockLeft: dock?.left ?? 0,
      moveRight: move?.right ?? Number.POSITIVE_INFINITY,
      actionRight: action?.right ?? Number.POSITIVE_INFINITY,
    };
  });
  expect(controlLayout.moveRight, '이동 패드가 협동 도크와 겹친다').toBeLessThan(
    controlLayout.dockLeft,
  );
  expect(controlLayout.actionRight, '전투 패드가 협동 도크와 겹친다').toBeLessThanOrEqual(
    controlLayout.dockLeft,
  );

  // ★ 아이템 공유 — 용사의 시작 장비가 매칭 직후 대장장이의 픽커에 보여야 한다
  await expect(smith.locator('#forge-root')).toContainText('녹슨 훈련검', { timeout: 8000 });

  // 용사의 F 는 대장장이 화면의 **미러**다 — 조작 불가, 상태는 실시간
  await hero.keyboard.press('f');
  await hero.waitForTimeout(1500); // smith-view 첫 스냅샷 도착 대기
  const heroDock = await hero.evaluate(
    () => document.getElementById('ui-overlay')?.textContent ?? '',
  );
  expect(heroDock, '용사의 F 도크가 대장장이 미러가 아니다').toContain('다루는 중');
  expect(heroDock.includes('재료 넣기'), '용사인데 조작 가능한 대장간이 열렸다').toBe(false);

  // 채팅 중계 — 대장장이 → 용사
  await smith.locator('#chat-input').fill('첫 재료 기다린다');
  await smith.locator('#chat-form button[type="submit"]').click();
  await expect(hero.locator('#chat-log')).toContainText('첫 재료 기다린다', { timeout: 8000 });

  // 반대 방향 — 용사 → 대장장이
  await hero.locator('#chat-input').fill('슬라임 구역 진입');
  await hero.locator('#chat-form button[type="submit"]').click();
  await expect(smith.locator('#chat-log')).toContainText('슬라임 구역 진입', { timeout: 8000 });

  // 대장장이 이탈 → 용사는 1인 모드로 전환, F 가 풀린다
  await smith.evaluate(() => {
    const b = [...document.querySelectorAll<HTMLElement>('[data-act="close"]')].pop();
    b?.click();
  });
  await hero.waitForSelector('#coop-chat', { state: 'detached', timeout: 10_000 });

  await hero.keyboard.press('f');
  await hero.waitForTimeout(900);
  const soloDock = await hero.evaluate(
    () => document.getElementById('ui-overlay')?.textContent ?? '',
  );
  // '재료 넣기' = 조작 가능한 진짜 대장간 1단계. 미러는 '재료를 고르는 중'이라 겹치지 않는다
  expect(soloDock, '1인 전환 후에도 조작 가능한 대장간이 안 열린다').toContain('재료 넣기');

  await ctxHero.close();
  await ctxSmith.close();
});
