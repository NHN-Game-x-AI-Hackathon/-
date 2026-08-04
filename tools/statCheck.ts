/** 등급별 스탯 롤이 상식적인 범위인지 눈으로 본다. `npx tsx tools/statCheck.ts` */
import { POWER_BUDGET } from '@shared/constants';
import { statsToPoints } from '@shared/formula';
import type { Tier } from '@shared/types';
import { rollStats } from '../server/src/ai/verify';

const TIERS: Tier[] = ['common', 'rare', 'epic', 'unique', 'legendary'];

console.log('등급        예산   소모   ATK 표본 5개                     그 외');
console.log('─'.repeat(78));

for (const t of TIERS) {
  const rows = Array.from({ length: 5 }, (_, i) => rollStats(t, `sample-${t}-${i}`));
  const atks = rows.map((r) => r.atk.toFixed(1).padStart(6)).join('');
  const head = rows[0];
  if (!head) continue;
  const used = Math.round(statsToPoints(head));
  const others = Object.entries(head as unknown as Record<string, number>)
    .filter(([k, v]) => k !== 'atk' && v !== 0)
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');
  console.log(
    `${t.padEnd(11)} ${String(POWER_BUDGET[t]).padStart(4)}  ${String(used).padStart(4)}  ${atks}   ${others}`,
  );
}
