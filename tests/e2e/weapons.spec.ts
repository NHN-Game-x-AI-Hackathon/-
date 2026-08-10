import { expect, test } from '@playwright/test';
import { enterGame, login, skipIntroIfShown } from './helpers';

/**
 * 결정 17 — 무기 8종이 전부 "실제로 몹을 잡는가".
 * 근접 5종은 부채꼴, 원거리 3종(활·총·스테프)은 투사체 경로를 지난다.
 * 좌표·데미지 로그가 아니라 spawner.killCount(사망 처리 완료)로 판정한다 —
 * 판정·넉백·사망·드랍 파이프라인 전체가 돌아야 카운트가 오른다.
 */

const MELEE = ['sword', 'greatsword', 'dagger', 'spear', 'axe'] as const;
const RANGED = ['bow', 'gun', 'staff'] as const;

interface StageProbe {
  weaponClass: string;
  killCount: number;
}

test('[W1] 무기 8종 전부 실제로 몹을 잡는다', async ({ page }) => {
  test.setTimeout(180_000);
  await enterGame(page, '무기검증');

  // 스테이지 몹에게 맞아 죽으면 테스트가 무기와 무관하게 깨진다 — 체력만 보정
  await page.evaluate(() => {
    const g = (
      window as unknown as {
        game?: { scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> } };
      }
    ).game;
    const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage') as Record<
      string,
      unknown
    >;
    (s as { hp: number }).hp = 100_000;
  });

  const classes: string[] = [...MELEE, ...RANGED];
  for (const cls of classes) {
    const result = await page.evaluate(async (weaponCls) => {
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const g = (
        window as unknown as {
          game?: {
            scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> };
          };
        }
      ).game;
      const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage') as {
        weaponClass: string;
        player: { x: number; y: number };
        attack: {
          setWeapon(c: string): void;
          tryAttack(
            px: number,
            py: number,
            facing: number,
            mobs: unknown,
            atk: number,
            crit: number,
            critDmg: number,
          ): boolean;
        };
        spawner: {
          killCount: number;
          groundTop: number;
          group: unknown;
          summon(kind: string, x: number, y: number): void;
        };
      };

      const ranged = weaponCls === 'bow' || weaponCls === 'gun' || weaponCls === 'staff';
      const dist = ranged ? 320 : 50;

      s.weaponClass = weaponCls;
      s.attack.setWeapon(weaponCls);
      const before = s.spawner.killCount;

      // 과녁 소환 — 40px 위 출생 후 낙하하므로 정착을 기다린다
      s.spawner.summon('slime', s.player.x + dist, s.spawner.groundTop);
      await sleep(1200);

      // atk 999 — 한 방이면 죽는다. 슬라임이 도약으로 등 뒤로 넘어갈 수 있으므로
      // 매 시도마다 가장 가까운 몹 쪽으로 방향을 다시 잡는다 (플레이크 방지)
      for (let i = 0; i < 4; i++) {
        const group = s.spawner.group as unknown as {
          getChildren(): Array<{ active: boolean; hp: number; x: number }>;
        };
        const alive = group.getChildren().filter((m) => m.active && m.hp > 0);
        let facing = 1;
        if (alive.length > 0) {
          const near = alive.reduce((a, b) =>
            Math.abs(a.x - s.player.x) < Math.abs(b.x - s.player.x) ? a : b,
          );
          facing = near.x >= s.player.x ? 1 : -1;
        }
        s.attack.tryAttack(s.player.x, s.player.y, facing, s.spawner.group, 999, 0, 150);
        await sleep(500);
      }

      // 사망 처리(reap)는 다음 프레임 — 투사체 비행 포함 최대 3초 대기
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (s.spawner.killCount > before) return { ok: true, weaponClass: s.weaponClass };
        await sleep(120);
      }
      return { ok: false, weaponClass: s.weaponClass };
    }, cls);

    expect(result.ok, `${cls} 가 몹을 처치하지 못했다`).toBe(true);
    console.log(`${cls} ✓ 처치 확인`);
  }
});

test('[G1] 로그인 없이 [바로 시작] — 재방문하면 같은 계정으로 이어진다', async ({ page }) => {
  await page.goto('/');
  await page.locator('#guest').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#guest').click();
  await skipIntroIfShown(page);

  // 자동 생성 닉으로 로비 도착
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 20_000 });
  const nick1 = await page.locator('.lb-bar__nick').textContent();
  expect(nick1, '게스트 닉이 비어 있다').toBeTruthy();

  // 브라우저를 닫았다 다시 연 상황 — 타이틀 폼 없이 곧장 같은 계정으로 복귀해야 한다
  await page.reload();
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 20_000 });
  expect(await page.locator('#nick').count(), '재방문인데 닉네임 폼이 다시 떴다').toBe(0);
  const nick2 = await page.locator('.lb-bar__nick').textContent();
  expect(nick2).toBe(nick1);
});

test('[G2] 로그아웃 → 복귀 코드로 같은 계정 재로그인', async ({ page }) => {
  test.setTimeout(60_000);
  // 게스트 계정 생성
  await page.goto('/');
  await page.locator('#guest').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#guest').click();
  await skipIntroIfShown(page);
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 20_000 });
  const nick = await page.locator('.lb-bar__nick').textContent();

  // 계정 화면 — 복귀 코드(=토큰)를 확보하고 로그아웃 (2단 확인)
  await page.locator('.lb-bar__me').click();
  await expect(page.locator('#lb-copy-code')).toBeVisible({ timeout: 5000 });
  const code = await page.evaluate(() => localStorage.getItem('sinsakkyo.token'));
  expect(code, '토큰이 저장되어 있지 않다').toBeTruthy();

  await page.locator('[data-act="logout"]').click(); // 1차 — 경고로 바뀐다
  await page.locator('[data-act="logout"]').click(); // 2차 — 실행
  await page.locator('#guest').waitFor({ state: 'visible', timeout: 15_000 });
  expect(await page.evaluate(() => localStorage.getItem('sinsakkyo.token'))).toBeNull();

  // 복귀 코드로 로그인 — 같은 닉으로 돌아와야 한다
  await page.locator('#ti-code-toggle').click();
  await page.locator('#code').fill(code ?? '');
  await page.locator('#code-go').click();
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 20_000 });
  expect(await page.locator('.lb-bar__nick').textContent()).toBe(nick);
});

test('[W2] 랭킹 화면이 열리고 내용이 그려진다', async ({ page }) => {
  await login(page, '랭킹검증');
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });

  await page.evaluate(() => document.querySelector<HTMLElement>('[data-act="ranking"]')?.click());

  // 랭킹은 2종(클리어타임·최초 발견) 탭이 됐다 — 어느 쪽이 기본이든 제목은 '랭킹'이다
  await expect(page.locator('#ui-overlay .panel__title')).toContainText('랭킹', {
    timeout: 5000,
  });
  await page.waitForSelector('.lb-rank-row, .lb-rank-empty, .hint', { timeout: 5000 });

  // [뒤로]로 에피소드 화면 복귀
  await page.locator('#lb-back').click();
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 5000 });
});

test('[S1] 상점 — 보석으로 주문서를 사고 서버 잔액이 실제로 줄어든다', async ({ page }) => {
  await login(page, '상점검증');
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });

  // 보석을 벌어 온다 — 클리어 기록 API 가 유일한 수입원이다
  const before = await page.evaluate(async () => {
    const token = localStorage.getItem('sinsakkyo.token');
    // 이지 1회는 180 — 보호 주문서(250)에 모자라다. 두 번 깬다
    for (let i = 0; i < 2; i++) {
      await fetch('/api/run/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ episodeId: 1, difficulty: 'easy', elapsedMs: 5 * 60 * 1000 }),
      });
    }
    const me = await (
      await fetch('/api/me', { headers: { Authorization: `Bearer ${token}` } })
    ).json();
    return me.profile as { gems: number; scrolls: Record<string, number> };
  });
  console.log('구매 전:', JSON.stringify(before));
  expect(before.gems, '클리어했는데 보석이 안 들어왔다').toBeGreaterThan(0);

  // 상점 열기 → 보호 주문서 구매
  await page.reload();
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(1200); // me() 반영
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-act="shop"]')?.click());
  await page.waitForSelector('[data-act="buy"][data-key="protect"]', { timeout: 5000 });
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-act="buy"][data-key="protect"]')?.click(),
  );
  await page.waitForTimeout(1500);

  const after = await page.evaluate(async () => {
    const token = localStorage.getItem('sinsakkyo.token');
    const me = await (
      await fetch('/api/me', { headers: { Authorization: `Bearer ${token}` } })
    ).json();
    return me.profile as { gems: number; scrolls: Record<string, number> };
  });
  console.log('구매 후:', JSON.stringify(after));
  expect(after.scrolls.protect, '샀는데 주문서가 안 늘었다').toBe(before.scrolls.protect + 1);
  expect(after.gems, '샀는데 보석이 안 줄었다').toBe(before.gems - 250);
});

test('[F1] 대장간 픽커 분류 탭 — 부위별로 골라 담는다 (260807)', async ({ page }) => {
  await enterGame(page, '분류탭');
  await page.keyboard.press('f');
  await page.waitForTimeout(1200);

  const tabs = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-act="pick-tab"]')].map(
      (t) => t.dataset.key ?? '',
    ),
  );
  console.log('픽커 탭:', JSON.stringify(tabs));
  expect(tabs, '부위별 분류 탭이 없다').toEqual([
    'all',
    'weapon',
    'helm',
    'chest',
    'legs',
    'material',
  ]);

  // 무기 탭 — 시작 장비(녹슨 훈련검)가 보여야 한다
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-act="pick-tab"][data-key="weapon"]')?.click(),
  );
  await page.waitForTimeout(500);
  const onWeapon = await page.evaluate(
    () => document.querySelectorAll('#forge-picker .cell[data-uid]').length,
  );
  expect(onWeapon, '무기 탭인데 무기가 안 보인다').toBeGreaterThan(0);

  // 투구 탭 — 아직 없으므로 빈 안내가 떠야 한다 (빈 그리드가 아니라 말이 있어야 한다)
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-act="pick-tab"][data-key="helm"]')?.click(),
  );
  await page.waitForTimeout(500);
  const helm = await page.evaluate(() => ({
    cells: document.querySelectorAll('#forge-picker .cell[data-uid]').length,
    text: document.getElementById('forge-picker')?.textContent ?? '',
  }));
  expect(helm.cells, '투구가 없는데 뭔가 보인다').toBe(0);
  expect(helm.text, '빈 분류인데 안내가 없다').toContain('투구');
});

test('[F2] 인벤 상세의 [그 밖에] 에는 분해만 남는다 (260807)', async ({ page }) => {
  await enterGame(page, '분해만');
  await page.keyboard.press('i');
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.cell[data-uid]')?.click();
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const d = document.querySelector<HTMLDetailsElement>('#inv-detail details');
    if (d) d.open = true;
    d?.dispatchEvent(new Event('toggle'));
  });
  await page.waitForTimeout(400);

  const acts = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#inv-detail [data-act]')].map(
      (b) => b.dataset.act ?? '',
    ),
  );
  console.log('상세 액션:', JSON.stringify(acts));
  expect(acts, '대장간에 넣기가 아직 남아 있다').not.toContain('forge');
});

test('[SND] 사운드 설정 — 로비 ☰ 와 인게임 ESC 양쪽에서 끄고 볼륨을 줄인다 (260810)', async ({
  page,
}) => {
  test.setTimeout(75_000);
  await login(page, '사운드');
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });

  // 로비 ☰ → 설정
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-act="menu"]')?.click());
  await page.waitForSelector('[data-act="snd-toggle"][data-key="bgm"]', { timeout: 5000 });

  // BGM 끄기 → localStorage 에 남아야 한다
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-act="snd-toggle"][data-key="bgm"]')?.click(),
  );
  await page.waitForTimeout(300);
  const afterOff = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('sinsakkyo.audio') ?? '{}'),
  );
  console.log('BGM 끈 뒤:', JSON.stringify(afterOff));
  expect(afterOff.bgmOn, 'BGM 을 껐는데 설정이 안 남았다').toBe(false);

  // 효과음 볼륨 조절
  await page.evaluate(() => {
    const r = document.querySelector<HTMLInputElement>('[data-act="snd-vol"][data-key="sfx"]');
    if (r) {
      r.value = '20';
      r.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await page.waitForTimeout(300);
  const afterVol = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('sinsakkyo.audio') ?? '{}'),
  );
  expect(afterVol.sfxVolume, '볼륨이 저장되지 않았다').toBeCloseTo(0.2, 2);

  // 인게임 ESC → 설정에서도 같은 조각이 뜨고, 저장된 상태를 그대로 읽는다
  await page.evaluate(() => document.querySelector<HTMLElement>('#lb-back')?.click());
  await page.locator('#lb-enter').click();
  await page.waitForTimeout(3000);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('canvas 없음');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 12); // [설정]
  await page.waitForSelector('#stage-sound [data-act="snd-toggle"][data-key="bgm"]', {
    timeout: 5000,
  });
  const inGame = await page.evaluate(() => ({
    bgmOn: document
      .querySelector('#stage-sound [data-act="snd-toggle"][data-key="bgm"]')
      ?.classList.contains('is-on'),
    sfxOn: document
      .querySelector('#stage-sound [data-act="snd-toggle"][data-key="sfx"]')
      ?.classList.contains('is-on'),
  }));
  console.log('인게임 설정 상태:', JSON.stringify(inGame));
  expect(inGame.bgmOn, '로비에서 끈 BGM 이 인게임 설정에 반영되지 않았다').toBe(false);
  expect(inGame.sfxOn, '효과음은 켜져 있어야 한다').toBe(true);
});
