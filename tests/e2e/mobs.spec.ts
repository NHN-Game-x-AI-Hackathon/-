import { expect, test } from '@playwright/test';
import { enterGame } from './helpers';

/**
 * 모든 몹 종류가 지면에 제대로 서는가.
 *
 * ⚠ 이 파일이 존재하는 이유 —
 *   스테이지를 걸어 다니며 만나기를 기다리는 방식(reach.spec.ts)은 RNG 에 좌우돼
 *   방패병·골렘 같은 후반 몹을 통째로 놓친다. 실제로 그래서 "이상 0건"이라고
 *   보고했는데 화면에는 몹들이 땅에 묻혀 있었다.
 *   여기서는 종류별로 **직접 소환해서** 하나도 빠짐없이 확인한다.
 *
 * ⚠ 판정은 **스프라이트** 기준이다. 바디만 보면 눈에 보이는 위치가 어긋나도 통과한다.
 *   그게 바로 위 사고의 원인이었다.
 */

const KINDS = ['slime', 'charger', 'archer', 'bomber', 'shield', 'summon', 'golem'] as const;

interface Landing {
  kind: string;
  spriteBottom: number;
  bodyBottom: number;
}

test('[M1] 모든 몹이 지면 위에 선다 (스프라이트 기준)', async ({ page }) => {
  test.setTimeout(120_000);
  await enterGame(page, '몹착지');
  await page.waitForTimeout(1200);

  const out = await page.evaluate(async (kinds: readonly string[]) => {
    const g = (
      window as unknown as {
        game?: { scene?: { scenes?: Array<Record<string, unknown> & { scene: { key: string } }> } };
      }
    ).game;
    const s = (g?.scene?.scenes ?? []).find((v) => v.scene.key === 'Stage');
    if (!s) return null;

    const ground = Number(s.groundTop ?? 0);
    const player = s.player as { x: number } | undefined;
    const spawner = s.spawner as
      | { summon(k: string, x: number, y: number): void; group: { getChildren(): unknown[] } }
      | undefined;
    if (!spawner || !player) return null;

    kinds.forEach((k, i) => spawner.summon(k, player.x + 120 + i * 90, ground));
    // 중력으로 안정될 때까지
    await new Promise((r) => setTimeout(r, 2500));

    const rows: Landing[] = [];
    for (const c of spawner.group.getChildren()) {
      const m = c as {
        kind?: string;
        active?: boolean;
        y?: number;
        displayHeight?: number;
        originY?: number;
        summoned?: boolean;
        body?: { bottom?: number };
      };
      if (!m.active || !m.summoned) continue;
      const dh = Number(m.displayHeight ?? 0);
      rows.push({
        kind: String(m.kind ?? '?'),
        spriteBottom: Math.round(Number(m.y ?? 0) - dh * Number(m.originY ?? 0.5) + dh),
        bodyBottom: Math.round(Number(m.body?.bottom ?? 0)),
      });
    }
    return { ground, rows };
  }, KINDS);

  expect(out, '씬 상태를 못 읽었다').not.toBeNull();
  if (!out) return;

  console.log(`지면 y=${out.ground}`);
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const r of out.rows) {
    seen.add(r.kind);
    const dSpr = r.spriteBottom - out.ground;
    const dBody = r.bodyBottom - out.ground;
    console.log(
      `  ${r.kind.padEnd(8)} 스프라이트발 ${dSpr >= 0 ? '+' : ''}${dSpr} · 바디발 ${dBody >= 0 ? '+' : ''}${dBody}`,
    );
    // 발이 지면보다 24px 넘게 아래면 눈에 보이게 묻힌 것이다
    if (dSpr > 24) bad.push(`${r.kind} 스프라이트가 지면보다 ${dSpr}px 아래`);
    if (dBody > 8) bad.push(`${r.kind} 바디가 지면보다 ${dBody}px 아래`);
  }

  for (const k of KINDS) {
    if (!seen.has(k)) bad.push(`${k} 가 소환되지 않았다`);
  }

  expect(bad, bad.join('\n')).toHaveLength(0);
});
