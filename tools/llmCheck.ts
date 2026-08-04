/**
 * LLM 연결 점검. `npm run llm:check`
 *
 * 심사·영상 촬영 직전에 이걸 한 번 돌린다. 두 가지를 동시에 한다.
 *   ① 키·모델·스키마가 실제로 동작하는지 확인
 *   ② 첫 호출의 스키마 처리 지연을 미리 태워 둔다(워밍업)
 *
 * 키는 환경변수에서만 읽는다. 인자로 받지 않는다 — 셸 히스토리에 남는다.
 */

import 'dotenv/config';
import { callForge, llmEnabled, modelName, usageTotals } from '../server/src/ai/client';
import { buildUserPrompt } from '../server/src/ai/prompt';
import { verify } from '../server/src/ai/verify';

if (!llmEnabled()) {
  console.error('❌ OPENAI_API_KEY 가 없다 (.env 확인). 서버는 캐시 전용 모드로 돈다.');
  process.exit(1);
}

console.log(`모델: ${modelName()}`);

/** 세 갈래를 다 태운다 — 성립 / 불성립 / 재료 여러 개 */
const CASES: { names: string[]; label: string }[] = [
  { names: ['녹슨 훈련검', '서리 결정'], label: '성립할 조합' },
  { names: ['낡은 단검', '거대한 바위'], label: '말이 안 되는 조합' },
  { names: ['녹슨 훈련검', '톱니 조각', '늑대 송곳니'], label: '재료 3개' },
];

let fail = 0;

for (const c of CASES) {
  const t = Date.now();
  try {
    const raw = await callForge(buildUserPrompt(c.names, 'create'));
    const ms = Date.now() - t;
    const res = verify(raw, c.names.join('+'));

    console.log(`\n[${c.label}] ${ms}ms`);
    console.log(`  투입   ${c.names.join(' + ')}`);
    console.log(`  판정   ${raw.verdict}`);
    if (raw.verdict === 'nonsense') {
      console.log(`  사유   ${raw.reason_ko}`);
    } else {
      console.log(`  이름   ${raw.result_name}  (${raw.category} · ${raw.tier_hint})`);
      console.log(`  문구   ${raw.flavor_ko}`);
      console.log(`  옵션   ${raw.options.length}개`);
    }
    console.log(`  검증기 ${res.ok ? '통과' : `거부 — ${res.reasonKo}`}`);
    if (res.ok) {
      console.log(
        `  결과   ATK ${res.stats.atk} · 셀프플레이 ${res.sim.runs}판 통과=${res.sim.passed}`,
      );
    }
  } catch (e) {
    fail++;
    console.log(`\n[${c.label}] ❌ ${e instanceof Error ? e.message : String(e)}`);
  }
}

const u = usageTotals();
console.log('\n─── 사용량 ───');
console.log(`호출 ${u.calls}회 · 평균 ${u.avgMs}ms · 마지막 ${u.lastMs}ms`);
console.log(`토큰 입력 ${u.input} · 출력 ${u.output} · 캐시읽기 ${u.cacheRead}`);
if (u.calls > 0 && u.cacheRead === 0) {
  console.log('ℹ️ 캐시읽기 0 — 시스템 프롬프트가 짧아 캐시 최소 길이에 못 미칠 수 있다.');
}

process.exit(fail > 0 ? 1 : 0);
