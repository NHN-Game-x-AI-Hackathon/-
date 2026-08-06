import type { Page } from '@playwright/test';

/**
 * 캔버스 게임을 DOM 없이 검사하기 위한 도구.
 * Phaser 는 canvas 하나만 남기므로 픽셀을 직접 본다.
 */

export interface CanvasStats {
  width: number;
  height: number;
  /** 서로 다른 색의 개수 (16단계로 양자화) */
  distinctColors: number;
  /** 가장 흔한 색 (배경으로 간주) */
  dominantHex: string;
  /** 배경이 아닌 픽셀 비율 0..1 */
  nonBgRatio: number;
  /** 화면을 4x4로 나눴을 때 내용이 있는 칸 수 */
  activeCells: number;
}

/** 캔버스 픽셀을 요약한다. "몹이 보이는가"를 판정하는 근거 */
export async function canvasStats(page: Page): Promise<CanvasStats> {
  return page.evaluate(() => {
    const cv = document.querySelector('canvas') as HTMLCanvasElement | null;
    if (!cv) throw new Error('canvas 없음');

    // WebGL 이든 Canvas2D 든 toDataURL 로 픽셀을 얻는다
    const off = document.createElement('canvas');
    off.width = cv.width;
    off.height = cv.height;
    const ctx = off.getContext('2d');
    if (!ctx) throw new Error('2d context 실패');
    ctx.drawImage(cv, 0, 0);
    const { data } = ctx.getImageData(0, 0, off.width, off.height);

    const counts = new Map<string, number>();
    const q = (v: number) => (v >> 4) << 4; // 16단계 양자화
    for (let i = 0; i < data.length; i += 4) {
      const k = `${q(data[i]!)},${q(data[i + 1]!)},${q(data[i + 2]!)}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }

    let domKey = '';
    let domCount = 0;
    for (const [k, c] of counts) {
      if (c > domCount) {
        domCount = c;
        domKey = k;
      }
    }
    const total = data.length / 4;

    // 4x4 격자 중 배경 아닌 픽셀이 2% 넘는 칸 개수
    const cols = 4;
    const rows = 4;
    const cw = Math.floor(off.width / cols);
    const ch = Math.floor(off.height / rows);
    let activeCells = 0;
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        let non = 0;
        let seen = 0;
        for (let y = gy * ch; y < (gy + 1) * ch; y += 3) {
          for (let x = gx * cw; x < (gx + 1) * cw; x += 3) {
            const i = (y * off.width + x) * 4;
            seen++;
            const k = `${q(data[i]!)},${q(data[i + 1]!)},${q(data[i + 2]!)}`;
            if (k !== domKey) non++;
          }
        }
        if (seen > 0 && non / seen > 0.02) activeCells++;
      }
    }

    const [r, g, b] = domKey.split(',').map(Number);
    const hex = `#${[r, g, b].map((n) => (n ?? 0).toString(16).padStart(2, '0')).join('')}`;

    return {
      width: off.width,
      height: off.height,
      distinctColors: counts.size,
      dominantHex: hex,
      nonBgRatio: 1 - domCount / total,
      activeCells,
    };
  });
}

/** 두 시점의 캔버스가 얼마나 달라졌는지 (0..1). 움직임 판정용 */
export async function canvasDiff(page: Page, waitMs: number): Promise<number> {
  const grab = () =>
    page.evaluate(() => {
      const cv = document.querySelector('canvas') as HTMLCanvasElement;
      const off = document.createElement('canvas');
      off.width = Math.floor(cv.width / 4);
      off.height = Math.floor(cv.height / 4);
      const ctx = off.getContext('2d')!;
      ctx.drawImage(cv, 0, 0, off.width, off.height);
      return Array.from(ctx.getImageData(0, 0, off.width, off.height).data);
    });

  const a = await grab();
  await page.waitForTimeout(waitMs);
  const b = await grab();

  let diff = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 12) diff++;
  }
  return diff / (a.length / 4);
}

/** 로그인해서 게임에 진입한다. 이후 테스트의 공통 전제 */
export async function login(page: Page, nick = '테스터'): Promise<void> {
  await page.goto('/');
  const input = page.locator('#nick');
  await input.waitFor({ state: 'visible', timeout: 15_000 });
  await input.fill(nick);
  await page.locator('#go').click();
  // 타이틀 오버레이가 사라지거나(=전투 직행) 로비가 뜨면 로그인 성공.
  // '오버레이가 닫힌 순간'만 기다리면 로비가 곧바로 열려 그 찰나를 놓친다.
  await page.waitForFunction(
    () => {
      const root = document.getElementById('ui-overlay');
      const closed = !root?.classList.contains('open');
      const lobby = !!document.getElementById('lb-enter');
      const gone = !document.getElementById('nick');
      return closed || lobby || gone;
    },
    { timeout: 20_000 },
  );
  await skipIntroIfShown(page);
}

/** 새 계정이면 프롤로그 인트로가 뜬다 — 테스트는 스토리를 감상하지 않는다 */
export async function skipIntroIfShown(page: Page): Promise<void> {
  await page.waitForSelector('#intro-skip, #lb-enter', { timeout: 15_000 }).catch(() => {});
  const skip = page.locator('#intro-skip');
  if ((await skip.count()) > 0) {
    await skip.click();
    await page.waitForSelector('#lb-enter', { timeout: 10_000 }).catch(() => {});
  }
}

/**
 * 로비까지 간 뒤 [입장]을 눌러 실제 전투 씬으로 들어간다.
 * 로비는 오버레이로 뜨는 게 정상이므로, 이걸 통과해야 캔버스를 만질 수 있다.
 */
export async function enterGame(page: Page, nick = '테스터'): Promise<string[]> {
  await login(page, nick);
  // 로비 오버레이가 뜰 때까지
  await page.locator('#lb-enter').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#lb-enter').click();
  // Stage 씬이 활성화될 때까지
  await page.waitForFunction(
    () => {
      const g = (
        window as unknown as {
          game?: { scene?: { scenes?: Array<{ scene: { key: string; isActive(): boolean } }> } };
        }
      ).game;
      return (g?.scene?.scenes ?? []).some((s) => s.scene.key === 'Stage' && s.scene.isActive());
    },
    { timeout: 20_000 },
  );
  await page.waitForTimeout(1500); // 스폰·연출 안정화
  return activeScenes(page);
}

/** 현재 활성 씬 목록 */
export async function activeScenes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const g = (
      window as unknown as {
        game?: { scene?: { scenes?: Array<{ scene: { key: string; isActive(): boolean } }> } };
      }
    ).game;
    return (g?.scene?.scenes ?? []).filter((s) => s.scene.isActive()).map((s) => s.scene.key);
  });
}

/** 오버레이가 닫혀 캔버스를 만질 수 있는 상태인가 */
export async function overlayOpen(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.getElementById('ui-overlay')?.classList.contains('open') ?? false,
  );
}

/** 콘솔 에러를 모은다 */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** 오버레이 안 요소 개수 — 화면 밀도 측정 */
export async function overlayDensity(page: Page) {
  return page.evaluate(() => {
    const root = document.getElementById('ui-overlay');
    if (!root || !root.classList.contains('open')) return null;
    const q = (s: string) => root.querySelectorAll(s).length;
    return {
      panels: q('.panel'),
      sections: q('.section'),
      buttons: q('button, .btn'),
      inputs: q('input, select'),
      text: (root.textContent ?? '').replace(/\s+/g, ' ').trim().length,
    };
  });
}

/**
 * 스크린샷 기반 화면 측정.
 *
 * ⚠️ 캔버스 readback(canvasStats)은 Phaser 가 WebGL 로 돌 때 검게 나온다.
 *    preserveDrawingBuffer 가 기본 false 라 합성 후 픽셀을 못 읽기 때문이다.
 *    Playwright 스크린샷은 합성된 실제 화면을 잡으므로 이 함정을 피한다.
 *    PNG 는 단색일수록 극단적으로 작게 압축되므로 크기가 복잡도의 지표가 된다.
 */
export interface ShotStats {
  bytes: number;
  /** 단색에 가까우면 true */
  looksBlank: boolean;
}

export async function shotStats(page: Page): Promise<ShotStats> {
  const buf = await page.locator('canvas').screenshot();
  return { bytes: buf.length, looksBlank: buf.length < 6000 };
}

/** 두 시점 스크린샷의 바이트 차이 비율 — 움직임 판정 */
export async function shotDiff(page: Page, waitMs: number): Promise<number> {
  const a = await page.locator('canvas').screenshot();
  await page.waitForTimeout(waitMs);
  const b = await page.locator('canvas').screenshot();
  if (a.length !== b.length) return 1; // 크기가 달라졌다 = 확실히 변함
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d / a.length;
}

// ── 전투 상태 읽기 ─────────────────────────────
// HUD 에 ATK 표시가 없어서 "착용이 전투에 반영됐다"를 화면으로는 증명할 수 없다.
// dev 빌드는 난독화가 없으므로 씬 내부 수치를 직접 읽어 근거로 삼는다.

export interface CombatState {
  atk: number;
  def: number;
  /** HP만 올려주는 방어구가 있어서 atk/def 만 보면 변화를 놓친다 */
  hpMax: number;
  weaponClass: string;
  /** 착용 중인 슬롯 이름들 */
  equipped: string[];
  /** 이번 판에서 주운 개수 */
  collected: number;
}

function stageProbe(): CombatState | null {
  const g = (
    window as unknown as {
      game?: { scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> } };
    }
  ).game;
  const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage');
  if (!s) return null;
  const stats = s.stats as { atk?: number; def?: number } | undefined;
  const gear = (s.gear ?? {}) as Record<string, unknown>;
  return {
    atk: Math.round(stats?.atk ?? -1),
    def: Math.round(stats?.def ?? -1),
    hpMax: Math.round(typeof s.hpMax === 'number' ? s.hpMax : -1),
    weaponClass: String(s.weaponClass ?? '?'),
    equipped: Object.keys(gear).filter((k) => gear[k] !== null && gear[k] !== undefined),
    collected: Array.isArray(s.collected) ? s.collected.length : -1,
  };
}

export async function combatState(page: Page): Promise<CombatState | null> {
  return page.evaluate(stageProbe);
}

/**
 * 장비가 하나라도 장착될 때까지 실제로 싸운다.
 * 드랍이 확률이라 고정 대기로는 잡히지 않는다 — 조건이 서면 즉시 빠져나온다.
 */
export async function fightUntilEquipped(page: Page, maxMs = 25_000): Promise<CombatState | null> {
  const deadline = Date.now() + maxMs;
  await page.keyboard.down('ArrowRight');
  try {
    while (Date.now() < deadline) {
      await page.keyboard.press('j');
      await page.waitForTimeout(120);
      const st = await page.evaluate(stageProbe);
      if (st && st.equipped.length > 0) return st;
    }
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  return page.evaluate(stageProbe);
}

/** 렌더러 종류 — WebGL 인지 Canvas 인지 */
export async function rendererType(page: Page): Promise<string> {
  return page.evaluate(() => {
    const g = (window as unknown as { game?: { renderer?: { type?: number } } }).game;
    const t = g?.renderer?.type;
    return t === 1 ? 'CANVAS' : t === 2 ? 'WEBGL' : `unknown(${String(t)})`;
  });
}
