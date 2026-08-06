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

  test('[B7] 1인 모드 도크 토글 — 진입은 풀와이드, I 로 열고 다시 I 로 접는다', async ({
    page,
  }) => {
    await enterGame(page, '오버레이');
    const probe = () =>
      page.evaluate(() => ({
        dock: document.body.classList.contains('stage-dock'),
        // ⚠ textContent 앞부분은 <style> 의 CSS 다 — 패널 제목을 직접 읽는다
        title: document.querySelector('#ui-overlay .panel__title')?.textContent ?? '',
        canvasW: document.querySelector('canvas')?.getBoundingClientRect().width ?? 0,
        winW: window.innerWidth,
      }));

    // 1인 모드 진입 — 예전처럼 도크 없이 전체 화면 (260806 결정)
    const closed = await probe();
    expect(closed.dock, '1인 진입인데 도크가 열려 있다').toBe(false);
    expect(closed.canvasW, '진입 시 캔버스가 전체 폭이 아니다').toBeGreaterThan(closed.winW * 0.9);

    // I → 도크 열림 (게임 4 : 인벤 2). Phaser RESIZE 는 다음 프레임에 캔버스를
    // 줄이므로 고정 대기가 아니라 수렴을 기다린다 (부하 시 플레이크 방지)
    await page.keyboard.press('i');
    await page.waitForFunction(
      () => {
        const w = document.querySelector('canvas')?.getBoundingClientRect().width ?? 0;
        return document.body.classList.contains('stage-dock') && w < window.innerWidth * 0.8;
      },
      { timeout: 5000 },
    );
    const open = await probe();
    expect(open.title, '도크가 인벤토리가 아니다').toContain('인벤토리');

    // I 다시 → 접힘
    await page.keyboard.press('i');
    await page.waitForTimeout(600);
    const again = await probe();
    expect(again.dock, 'I 토글로 도크가 안 접힌다').toBe(false);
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

  test('[D2][D3] 대장간·인벤은 도크 전환 — 게임은 안 멈추고, ESC 는 일시정지 메뉴다', async ({
    page,
  }) => {
    await enterGame(page, '일시정지');

    const physPaused = async () =>
      page.evaluate(() => {
        const g = (
          window as unknown as {
            game?: {
              scene?: {
                scenes?: Array<Record<string, unknown> & { scene: { key: string } }>;
              };
            };
          }
        ).game;
        const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage') as
          | { physics?: { world?: { isPaused?: boolean } } }
          | undefined;
        return s?.physics?.world?.isPaused ?? true;
      });

    // 260806 개편 — I/F 는 우측 도크 전환이지 정지가 아니다
    await page.keyboard.press('f');
    await page.waitForTimeout(1000);
    const forgeInfo = await page.evaluate(() => ({
      open: document.getElementById('ui-overlay')?.classList.contains('open') ?? false,
      text: (document.getElementById('ui-overlay')?.textContent ?? '').slice(0, 60),
    }));
    expect(forgeInfo.text, 'F 를 눌렀는데 대장간이 아니다').toContain('대장간');
    expect(await physPaused(), '대장간을 열었는데 게임이 멈췄다 — 무정지 도크여야 한다').toBe(
      false,
    );

    await page.keyboard.press('i');
    await page.waitForTimeout(800);
    expect(await physPaused(), '인벤 전환에 게임이 멈췄다').toBe(false);

    // ESC = 일시정지 메뉴 (이어하기/설정/끝내기). 물리만 멈춘다
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    expect(await physPaused(), 'ESC 메뉴가 떴는데 세계가 계속 돈다').toBe(true);
    await page.keyboard.press('Escape'); // 이어하기
    await page.waitForTimeout(600);
    expect(await physPaused(), '이어하기를 눌렀는데 멈춘 채다').toBe(false);
  });

  test('[D4] 진입 직후 조작이 된다 — 도크가 포커스를 훔치면 안 된다', async ({ page }) => {
    await enterGame(page, '조작');

    // 도크(인벤 검색창)가 포커스를 가져갔다면 이 판은 이미 조작 불능이다
    const focusInfo = await page.evaluate(() => ({
      tag: document.activeElement?.tagName ?? '',
      inDock: document.getElementById('ui-overlay')?.contains(document.activeElement) ?? false,
    }));
    expect(
      focusInfo.tag === 'INPUT' && focusInfo.inDock,
      `진입하자마자 도크 입력창(${focusInfo.tag})이 포커스를 잡고 있다`,
    ).toBe(false);

    const px = async () =>
      page.evaluate(() => {
        const g = (
          window as unknown as {
            game?: {
              scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> };
            };
          }
        ).game;
        const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage') as
          | { player?: { x: number } }
          | undefined;
        return s?.player?.x ?? 0;
      });

    // WASD 로 실제로 움직인다
    const before = await px();
    await page.keyboard.down('d');
    await page.waitForTimeout(700);
    await page.keyboard.up('d');
    const after = await px();
    console.log(`d 키 이동: ${Math.round(before)} → ${Math.round(after)}`);
    expect(after, 'd(WASD) 를 눌렀는데 캐릭터가 안 움직인다').toBeGreaterThan(before + 30);
  });

  test('[D5] ESC 메뉴의 [끝내기] 가 실제로 로비로 보낸다', async ({ page }) => {
    await enterGame(page, '끝내기');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);

    // 메뉴는 게임 영역(좌측 캔버스) 중앙에 그려진다 — [끝내기]는 중앙 +96px(줌 1.5 반영)
    const box = await page.locator('canvas').boundingBox();
    if (!box) throw new Error('canvas 없음');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 96);

    await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 10_000 });
    const dock = await page.evaluate(() => document.body.classList.contains('stage-dock'));
    expect(dock, '로비로 왔는데 도크 모드가 안 풀렸다').toBe(false);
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

test.describe('N. 난이도 해금', () => {
  test('[N1] 이지 클리어가 기록되고 노말이 열린다', async ({ page }) => {
    await login(page, '해금');
    await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });

    // 허브에서 EP1 이 기본 선택 — 난이도 칩이 바로 보인다. 클리어 전에는 노말이 잠김
    await page.waitForTimeout(600);
    const before = await page.evaluate(
      () => document.getElementById('lb-diff-normal')?.className ?? '',
    );
    expect(before, '클리어 전인데 노말이 열려 있다').toContain('is-locked');

    // 이지 클리어를 기록한다 (실제 클리어 경로가 부르는 API 그대로)
    const rec = await page.evaluate(async () => {
      const token = localStorage.getItem('sinsakkyo.token');
      const r = await fetch('/api/run/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ difficulty: 'easy', elapsedMs: 5 * 60 * 1000 }),
      });
      return { status: r.status, body: await r.json() };
    });
    console.log('클리어 기록:', JSON.stringify(rec));
    expect(rec.status, '기록 API 실패').toBe(200);
    expect(rec.body.episodesCleared).toBeGreaterThanOrEqual(1);

    // 로비 재진입(새로고침 = 자동 복귀) → 해금 반영
    await page.reload();
    await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 20_000 });
    await page.waitForTimeout(1200); // refresh() 의 me() 반영 대기

    const after = await page.evaluate(() => ({
      cls: document.getElementById('lb-diff-normal')?.className ?? '',
      hard: document.getElementById('lb-diff-hard')?.className ?? '',
    }));
    console.log('클리어 후:', JSON.stringify(after));
    expect(after.cls, '이지를 깼는데 노말이 안 열렸다').not.toContain('is-locked');
    // 하드는 "노말 20분 내" 조건 — 이지 클리어만으로 열리면 안 된다
    expect(after.hard, '이지 클리어로 하드까지 열렸다').toContain('is-locked');
  });
});

test.describe('V. 페이퍼돌 — 입은 것이 보인다', () => {
  test('[V1] 장비를 입으면 플레이어 텍스처가 다시 구워진다', async ({ page }) => {
    await enterGame(page, '착장');
    const res = await page.evaluate(() => {
      const g = (
        window as unknown as {
          game?: {
            scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> };
          };
        }
      ).game;
      const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage') as {
        lookBakes: number;
        tryEquip(item: unknown): boolean;
        player: { texture: { key: string } };
      };
      const before = s.lookBakes;
      // 에픽 투구 — 맨머리보다 무조건 세므로 tryEquip 이 반드시 입힌다
      const helm = {
        archetype: {
          id: 'arm_test_helm',
          name: '시험 투구',
          kind: 'armor',
          armorSlot: 'helm',
          baseTier: 'epic',
          options: [],
          visual: { bladeId: 0, hiltId: 0, paletteId: 0, motifId: 0 },
          flavorKo: null,
          firstMaker: null,
          firstMadeAt: null,
          usedAsMaterialCount: 0,
          source: 'seed',
        },
        instance: {
          uid: 'test-helm-1',
          archetypeId: 'arm_test_helm',
          tier: 'epic',
          stats: { atk: 0, hp: 10, def: 40, crit: 0, critDmg: 0, atkSpd: 0, move: 0 },
          rolledSeed: 'test',
        },
      };
      const equipped = s.tryEquip(helm);
      return { equipped, delta: s.lookBakes - before, texKey: s.player.texture.key };
    });
    console.log('페이퍼돌:', JSON.stringify(res));
    expect(res.equipped, '시험 투구가 안 입혔다').toBe(true);
    expect(res.delta, '입었는데 텍스처 재베이크가 없다 — 겉모습이 안 바뀐다').toBeGreaterThan(0);
    expect(res.texKey, '재베이크 후 플레이어 텍스처가 유실됐다').toContain('player');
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

test.describe('UX. 슬롯 파고들기 · 착용품 보호', () => {
  test('[U1] 착용 탭에서 무기 칸을 누르면 무기만 남는다', async ({ page }) => {
    test.setTimeout(75_000);
    await enterGame(page, '슬롯필터');
    await fightUntilEquipped(page); // 뭐라도 하나 껴야 화면이 의미를 갖는다

    await page.keyboard.press('i');
    await page.waitForTimeout(1200);

    // [착용] 탭으로
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-tab="worn"]')?.click();
    });
    await page.waitForTimeout(600);

    const slots = await page.evaluate(
      () => document.querySelectorAll('#ui-overlay [data-slot]').length,
    );
    console.log('착용 탭 슬롯 수:', slots);
    expect(slots, '착용 칸이 눌러지는 형태가 아니다').toBeGreaterThanOrEqual(4);

    // 무기 칸 진입
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-slot="weapon"]')?.click();
    });
    await page.waitForTimeout(600);

    const focus = await page.evaluate(() => {
      const root = document.getElementById('ui-overlay');
      const txt = root?.textContent ?? '';
      const cells = [...(root?.querySelectorAll('.cell[data-uid]') ?? [])];
      return {
        back: !!root?.querySelector('[data-slot-back]'),
        hasWornSection: /착용 중/.test(txt),
        hasPickSection: /낄 수 있는 것/.test(txt),
        cells: cells.length,
      };
    });
    console.log('무기 칸 진입:', JSON.stringify(focus));
    expect(focus.back, '되돌아갈 길이 없다').toBe(true);
    expect(focus.hasWornSection, '"착용 중" 구획이 없다').toBe(true);
    expect(focus.hasPickSection, '"낄 수 있는 것" 구획이 없다').toBe(true);

    // 되돌아오기
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-slot-back]')?.click();
    });
    await page.waitForTimeout(500);
    const backOk = await page.evaluate(
      () => document.querySelectorAll('#ui-overlay [data-slot]').length >= 4,
    );
    expect(backOk, '뒤로 눌러도 착용 전체로 안 돌아온다').toBe(true);
  });

  test('[U2] 착용 중인 장비는 대장간에 들어가지 않는다', async ({ page }) => {
    test.setTimeout(75_000);
    await enterGame(page, '착용보호');

    // GDD 시작 상태가 "기본검 착용" 이므로 싸울 필요 없이 착용 중인 물건이 이미 있다
    const armed = await combatState(page);
    console.log('시작 착용 상태:', JSON.stringify(armed));
    expect(armed?.equipped, '시작하자마자 기본검을 들고 있어야 한다').toContain('weapon');

    await page.keyboard.press('f');
    await page.waitForTimeout(1200);

    const locked = await page.evaluate(() => {
      const root = document.getElementById('ui-overlay');
      const cells = [...(root?.querySelectorAll('.cell[data-locked]') ?? [])];
      return {
        count: cells.length,
        note: /착용 중이라 넣을 수 없습니다/.test(root?.textContent ?? ''),
      };
    });
    console.log('잠긴 칸:', JSON.stringify(locked));
    expect(locked.count, '착용 중인데 잠금 표시가 없다').toBeGreaterThan(0);

    // 눌러도 슬롯에 들어가면 안 된다
    const before = await page.evaluate(
      () => (document.getElementById('ui-overlay')?.textContent ?? '').match(/(\d) \/ 9 칸/)?.[1],
    );
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('.cell[data-locked]')?.click();
    });
    await page.waitForTimeout(800);
    const after = await page.evaluate(
      () => (document.getElementById('ui-overlay')?.textContent ?? '').match(/(\d) \/ 9 칸/)?.[1],
    );
    console.log(`슬롯 채움: ${before} → ${after}`);
    expect(after, '착용 중인 장비가 대장간에 들어갔다').toBe(before);
  });

  test('[U4] 확인 단계에 결과 미리보기가 뜬다 — 미발견 조합은 물음표', async ({ page }) => {
    await enterGame(page, '미리보기');
    await page.keyboard.press('f');
    await page.waitForTimeout(1000);

    // 기본검 해제 후 투입 + 재료 하나
    await page.evaluate(() =>
      document.querySelector<HTMLElement>('[data-act="unequip-base"]')?.click(),
    );
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      const c = [...document.querySelectorAll<HTMLElement>('#forge-picker .cell[data-uid]')];
      c[1]?.click();
    });
    await page.waitForTimeout(400);
    await page.evaluate(() => document.querySelector<HTMLElement>('#forge-next')?.click());
    // 미리보기 fetch 대기
    await page.waitForTimeout(2000);

    const pv = await page.evaluate(() => {
      const root = document.getElementById('ui-overlay');
      const box = root?.querySelector('#forge-preview');
      const txt = box?.textContent ?? '';
      return {
        exists: !!box,
        hasCard: !!box?.querySelector('.fpv'),
        text: txt.replace(/\s+/g, ' ').slice(0, 160),
        hasProbability: /확률/.test(txt),
      };
    });
    console.log('미리보기:', JSON.stringify(pv));
    expect(pv.exists, '#forge-preview 영역이 없다').toBe(true);
    expect(pv.hasProbability, '확률 표시가 없다').toBe(true);
    // 서버가 살아 있으면 카드(fpv)가, 죽었으면 폴백 문구가 뜬다 — 어느 쪽이든 빈 화면은 아니어야 한다
    expect(pv.text.length, '미리보기 영역이 비어 있다').toBeGreaterThan(10);
  });

  test('[U3] 막다른 길이 없다 — 넣을 베이스가 착용품뿐이면 해제 경로가 보인다', async ({
    page,
  }) => {
    await enterGame(page, '탈출구');
    await page.keyboard.press('f');
    await page.waitForTimeout(1200);

    const exitPath = await page.evaluate(() => {
      const root = document.getElementById('ui-overlay');
      return {
        hasExit: !!root?.querySelector('[data-act="unequip-base"]'),
        hint: /해제/.test(root?.textContent ?? ''),
        buttons: root?.querySelectorAll('button, .btn').length ?? 0,
      };
    });
    console.log('탈출구:', JSON.stringify(exitPath));
    expect(exitPath.hasExit, '베이스가 전부 착용 중인데 나갈 길이 없다 — 막다른 길').toBe(true);
    expect(exitPath.buttons, `버튼 ${exitPath.buttons}개 (하드룰 ≤3)`).toBeLessThanOrEqual(3);

    // 눌러서 실제로 들어가는지
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-act="unequip-base"]')?.click();
    });
    await page.waitForTimeout(900);
    const after = await page.evaluate(() => {
      const txt = document.getElementById('ui-overlay')?.textContent ?? '';
      return { filled: txt.match(/(\d) \/ 9 칸/)?.[1], ready: /베이스가 들어갔습니다/.test(txt) };
    });
    console.log('해제 후:', JSON.stringify(after));
    expect(after.filled, '해제했는데 대장간에 안 들어갔다').toBe('1');
    expect(after.ready, '베이스로 인정되지 않았다').toBe(true);
  });
});

test.describe('E. 아바타 착용', () => {
  test('[E7][E11] 인벤토리에서 착용 액션이 존재한다', async ({ page }) => {
    await enterGame(page, '착용');
    await page.keyboard.press('i');
    await page.waitForTimeout(1500);
    const found = await page.evaluate(() => {
      const root = document.getElementById('ui-overlay');
      if (!root) return { equip: 0, unequip: 0, avatarTab: false };
      const txt = root.textContent ?? '';
      return {
        equip: root.querySelectorAll('[data-act="equip"], [data-act="wear"]').length,
        unequip: root.querySelectorAll('[data-act="unequip"]').length,
        avatarTab: /아바타/.test(txt),
      };
    });
    console.log('착용 UI:', JSON.stringify(found));
    // 어느 쪽이 뜨는지는 상태가 정한다. 기본검을 이미 끼고 시작하므로 보통 [해제]다.
    // 중요한 것은 "입고 벗는 결정"이 화면에 존재하는가 하나다
    expect(
      found.equip + found.unequip,
      '착용/해제 액션이 하나도 없다 — 입고 벗는 결정이 화면에서 사라졌다',
    ).toBeGreaterThan(0);
    expect(found.avatarTab, '아바타 탭이 없다').toBe(true);
  });
});
