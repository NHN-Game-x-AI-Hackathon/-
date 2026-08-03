import { expect, test } from '@playwright/test';
import {
  collectErrors,
  combatState,
  enterGame,
  fightUntilEquipped,
  login,
  overlayDensity,
  overlayOpen,
  rendererType,
  shotDiff,
  shotStats,
} from './helpers';

/**
 * 개발문서/08_체크리스트.md 의 [A] 항목을 실제로 검증한다.
 * 테스트 이름 앞 대괄호가 체크리스트 ID다.
 *
 * ⚠️ 로비는 오버레이로 뜨는 게 정상이다. 인게임 테스트는 반드시 enterGame() 으로
 *    로비를 통과한 뒤 캔버스를 만져야 한다. (1차 실행에서 이걸 몰라 전부 오탐이 났다)
 */

test.describe('A. 부팅·인증', () => {
  test('[A1][A2] 에러 없이 로드되고 타이틀이 뜬다', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('/');
    await expect(page.locator('#nick')).toBeVisible({ timeout: 15_000 });
    expect(errors, `콘솔 에러:\n${errors.join('\n')}`).toHaveLength(0);
  });

  test('[A3][A4][A5] 닉네임 입력 → 계정 생성 → 토큰 저장', async ({ page }) => {
    await login(page, '무성');
    const stored = await page.evaluate(() => ({
      token: localStorage.getItem('sinsakkyo.token'),
      nick: localStorage.getItem('sinsakkyo.nick'),
    }));
    expect(stored.token, '토큰 미저장').toBeTruthy();
    expect(stored.nick, '태그가 안 붙음').toMatch(/#\d{4}$/);
  });

  test('[A6] 새로고침 시 타이틀을 건너뛴다', async ({ page }) => {
    await login(page, '복귀');
    await page.reload();
    await page.waitForTimeout(4000);
    const titleVisible = await page
      .locator('#nick')
      .isVisible()
      .catch(() => false);
    expect(titleVisible, '자동 복귀 실패 — 타이틀이 다시 떴다').toBe(false);
  });

  test('[A7] 잘못된 닉네임을 거부한다', async ({ page }) => {
    await page.goto('/');
    // maxlength 때문에 길이 초과는 입력이 안 된다. # 는 서버가 거부한다.
    await page.locator('#nick').fill('has#tag');
    await page.locator('#go').click();
    await page.waitForTimeout(2500);
    const stillOnTitle = await page
      .locator('#nick')
      .isVisible()
      .catch(() => false);
    expect(stillOnTitle, '# 가 든 닉이 통과됐다').toBe(true);
  });
});

test.describe('B. 화면 전환', () => {
  test('[B1][B2] 로그인 → 로비 → 전투까지 실제로 이어진다', async ({ page }) => {
    const scenes = await enterGame(page, '흐름');
    console.log('진입 후 활성 씬:', JSON.stringify(scenes));
    expect(scenes, 'Stage 씬에 도달하지 못했다').toContain('Stage');
  });

  test('[B7] 전투 진입 후 오버레이가 닫혀 캔버스를 만질 수 있다', async ({ page }) => {
    await enterGame(page, '오버레이');
    const open = await overlayOpen(page);
    expect(open, '전투 중인데 오버레이가 캔버스를 덮고 있다').toBe(false);
  });
});

test.describe('C. 인게임 ★핵심', () => {
  test('[C1] 화면에 실제로 무언가 그려진다 (스크린샷 근거)', async ({ page }) => {
    await enterGame(page, '전투');
    await page.waitForTimeout(2500);
    const r = await rendererType(page);
    const s = await shotStats(page);
    console.log(`렌더러=${r} · 스크린샷 ${s.bytes}바이트 · 단색추정=${s.looksBlank}`);
    expect(s.looksBlank, `화면이 사실상 단색이다 (PNG ${s.bytes}바이트)`).toBe(false);
  });

  test('[C3] 화면이 스스로 움직인다 (몹 AI 근거)', async ({ page }) => {
    await enterGame(page, '이동');
    const d = await shotDiff(page, 2500);
    console.log(`2.5초간 화면 변화율: ${(d * 100).toFixed(2)}%`);
    expect(d, '화면 정지 — 몹이 안 움직이거나 스폰되지 않음').toBeGreaterThan(0.001);
  });

  test('[C6][C7] 공격 입력이 화면을 바꾼다', async ({ page }) => {
    await enterGame(page, '공격');
    const before = await page.locator('canvas').screenshot();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('j');
      await page.waitForTimeout(100);
    }
    const after = await page.locator('canvas').screenshot();
    const changed = before.length !== after.length || !before.equals(after);
    console.log(`공격 전 ${before.length}바이트 → 후 ${after.length}바이트, 변화=${changed}`);
    expect(changed, '공격해도 화면에 아무 변화가 없다').toBe(true);
  });

  test('[C16] 이동하면 화면이 스크롤된다', async ({ page }) => {
    await enterGame(page, '스크롤');
    const before = await page.locator('canvas').screenshot();
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(1800);
    await page.keyboard.up('ArrowRight');
    const after = await page.locator('canvas').screenshot();
    const changed = before.length !== after.length || !before.equals(after);
    console.log(`이동 전 ${before.length}바이트 → 후 ${after.length}바이트, 변화=${changed}`);
    expect(changed, '이동해도 화면이 그대로 — 카메라가 안 따라감').toBe(true);
  });

  test('[I5] 플레이 중 콘솔 에러가 없다', async ({ page }) => {
    const errors = collectErrors(page);
    await enterGame(page, '에러체크');
    for (const k of ['ArrowRight', 'j', 'k', 'ArrowLeft', 'Space', 'j']) {
      await page.keyboard.press(k);
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(1500);
    expect(errors, `런타임 에러:\n${errors.slice(0, 10).join('\n')}`).toHaveLength(0);
  });
});

test.describe('D. 대장간 · E. 인벤토리 (인게임 접근)', () => {
  test('[E1] 전투 중 I 키로 인벤토리가 열린다', async ({ page }) => {
    await enterGame(page, '인벤');
    await page.keyboard.press('i');
    await page.waitForTimeout(1500);
    expect(await overlayOpen(page), 'I 키를 눌러도 인벤토리가 안 열린다').toBe(true);
  });

  test('[D1] 전투 중 F 키로 대장간이 열린다', async ({ page }) => {
    await enterGame(page, '대장간');
    await page.keyboard.press('f');
    await page.waitForTimeout(1500);
    const info = await page.evaluate(() => {
      const root = document.getElementById('ui-overlay');
      return {
        open: root?.classList.contains('open') ?? false,
        text: (root?.textContent ?? '').slice(0, 120),
      };
    });
    console.log('F 키 결과:', JSON.stringify(info));
    expect(info.open && /대장간|벼리기|조합/.test(info.text), '인게임 대장간 미구현').toBe(true);
  });

  test('[D2][D3] 대장간을 열면 전투가 멈추고, 닫으면 이어서 싸운다', async ({ page }) => {
    await enterGame(page, '일시정지');

    const paused = async () =>
      page.evaluate(() => {
        const g = (
          window as unknown as {
            game?: { scene?: { scenes?: Array<{ scene: { key: string; isPaused(): boolean } }> } };
          }
        ).game;
        return (g?.scene?.scenes ?? []).some((s) => s.scene.key === 'Stage' && s.scene.isPaused());
      });

    expect(await paused(), '열기 전인데 이미 멈춰 있다').toBe(false);

    await page.keyboard.press('f');
    await page.waitForTimeout(1200);
    expect(await paused(), '대장간이 열렸는데 전투가 계속 돈다 — 열어둔 채 맞아 죽는다').toBe(true);

    // 닫으면 restart 가 아니라 resume 이어야 한다. restart 면 이번 판 진행이 날아간다
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => {
      const g = (
        window as unknown as {
          game?: {
            scene?: { scenes?: Array<{ scene: { key: string; isPaused(): boolean } }> };
          };
        }
      ).game;
      const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage');
      const root = document.getElementById('ui-overlay');
      return {
        paused: s?.scene.isPaused() ?? true,
        overlayOpen: root?.classList.contains('open') ?? false,
      };
    });
    console.log('닫은 뒤:', JSON.stringify(after));
    expect(after.overlayOpen, '닫았는데 오버레이가 남아 있다').toBe(false);
    expect(after.paused, '닫았는데 전투가 멈춘 채다 — 게임이 얼어붙는다').toBe(false);
  });

  test('[G3] 인벤토리 화면 밀도', async ({ page }) => {
    await enterGame(page, '밀도');
    await page.keyboard.press('i');
    await page.waitForTimeout(1500);
    const d = await overlayDensity(page);
    console.log('인벤토리 밀도:', JSON.stringify(d));
    expect(d, '인벤토리가 안 열려 측정 불가').not.toBeNull();
    if (d) {
      expect(d.panels, `패널 ${d.panels}개 (하드룰 ≤2)`).toBeLessThanOrEqual(2);
      expect(d.buttons, `버튼 ${d.buttons}개 (하드룰 ≤3)`).toBeLessThanOrEqual(3);
    }
  });

  test('[G1] 로비 화면 밀도', async ({ page }) => {
    await login(page, '로비밀도');
    await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });
    const d = await overlayDensity(page);
    console.log('로비 밀도:', JSON.stringify(d));
    expect(d).not.toBeNull();
    if (d) {
      expect(d.panels, `패널 ${d.panels}개 (하드룰 ≤2)`).toBeLessThanOrEqual(2);
      expect(d.buttons, `버튼 ${d.buttons}개 (하드룰 ≤3)`).toBeLessThanOrEqual(3);
    }
  });
});

test.describe('E9. 착용이 전투에 반영된다 ★', () => {
  test('[E9] 인벤에서 해제하면 전투 스탯이 실제로 바뀐다', async ({ page }) => {
    test.setTimeout(75_000); // 드랍이 뜰 때까지 실제로 싸우므로 기본 30초로는 부족하다
    await enterGame(page, '반영');

    // 드랍은 확률이라 고정 대기로는 안 잡힌다. 장착될 때까지 실제로 싸운다
    const armed = await fightUntilEquipped(page);
    console.log('장착 후:', JSON.stringify(armed));
    expect(armed, '씬 상태를 못 읽었다').not.toBeNull();
    expect(
      armed?.equipped.length,
      `25초를 싸웠는데 아무것도 장착되지 않았다 (주운 것 ${armed?.collected}개)`,
    ).toBeGreaterThan(0);

    const before = armed as NonNullable<typeof armed>;

    await page.keyboard.press('i');
    await page.waitForTimeout(1200);

    // 해제 버튼이 있으면 해제, 없으면 다른 것을 착용해 본다
    const acted = await page.evaluate(() => {
      const root = document.getElementById('ui-overlay');
      if (!root) return 'no-overlay';
      const pick =
        root.querySelector<HTMLElement>('[data-act="unequip"]') ??
        root.querySelector<HTMLElement>('[data-act="equip"]');
      if (!pick) return 'no-button';
      pick.click();
      return pick.dataset.act ?? '?';
    });
    console.log('누른 액션:', acted);
    expect(acted, '인벤에 착용/해제 버튼이 없다').not.toBe('no-button');

    await page.waitForTimeout(600);
    const after = await combatState(page);
    const fmt = (s: typeof before) =>
      `atk=${s.atk} def=${s.def} hpMax=${s.hpMax} 슬롯=${s.equipped.join(',') || '없음'}`;
    console.log(`before ${fmt(before)}`);
    console.log(`after  ${after ? fmt(after) : 'null'}`);

    expect(after, '착용 변경 후 씬 상태를 못 읽었다').not.toBeNull();
    if (after === null) return;

    // 슬롯 목록만 보면 applyGear 가 스탯 재계산을 빼먹어도 통과한다.
    // 반드시 **수치**가 움직였는지로 판정한다 — 그게 "전투에 반영됐다"의 뜻이다
    expect(after.equipped.length, `${acted} 했는데 착용 슬롯이 그대로다`).not.toBe(
      before.equipped.length,
    );

    const statMoved =
      after.atk !== before.atk || after.def !== before.def || after.hpMax !== before.hpMax;
    const slotMsg = `${before.equipped.join(',') || '없음'} → ${after.equipped.join(',') || '없음'}`;
    expect(
      statMoved,
      `착용 슬롯은 ${slotMsg} 로 바뀌었는데 atk/def/hpMax 가 하나도 안 움직였다 — 스탯 재계산이 빠졌다`,
    ).toBe(true);
  });
});

test.describe('E. 아바타 착용', () => {
  test('[E7][E11] 인벤토리에서 착용 액션이 존재한다', async ({ page }) => {
    await enterGame(page, '착용');
    await page.keyboard.press('i');
    await page.waitForTimeout(1500);
    const found = await page.evaluate(() => {
      const root = document.getElementById('ui-overlay');
      if (!root) return { equip: 0, avatarTab: false };
      const txt = root.textContent ?? '';
      return {
        equip: root.querySelectorAll('[data-act="equip"], [data-act="wear"]').length,
        avatarTab: /아바타/.test(txt),
      };
    });
    console.log('착용 UI:', JSON.stringify(found));
    expect(found.equip, '착용 버튼(data-act=equip)이 하나도 없다').toBeGreaterThan(0);
  });
});
