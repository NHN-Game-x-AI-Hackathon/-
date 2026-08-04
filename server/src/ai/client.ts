/**
 * LLM 호출. 소유: P2
 *
 * 모델: OpenAI **gpt-5-mini**. 선택 기준은 "빠를 것" 하나다 —
 * 대장간 연출이 서버 응답을 기다리는 구간이라, 여기가 느리면 게임이 통째로 느려 보인다.
 * 그래서 reasoning_effort 를 최소로 두고 출력도 짧게 잡는다.
 *
 * 여기서 지키는 것:
 *   1. 구조화 출력을 **strict** 로 강제한다. JSON 파싱이 실패할 여지를 없앤다
 *   2. refusal 을 content 읽기 **전에** 확인한다 (안 하면 거부 시 크래시)
 *   3. 사용량을 기록한다 — 캐시가 실제로 먹었는지는 로그로만 알 수 있고,
 *      그 숫자가 제출 문서의 비용 근거가 된다
 *
 * ⚠️ 키는 서버 환경변수에서만 읽는다. VITE_ 접두어를 붙이면 클라이언트 번들에 박힌다.
 */

import OpenAI from 'openai';
import { FORGE_PROMPT } from './prompt';
import { FORGE_SCHEMA, type LlmForgeOutput } from './schema';

export class ForgeRefusal extends Error {
  constructor(readonly category: string | null) {
    super(`REFUSAL:${category ?? 'unknown'}`);
    this.name = 'ForgeRefusal';
  }
}

export class ForgeUnavailable extends Error {
  constructor(readonly why: 'no_key' | 'timeout' | 'bad_output' | 'api_error') {
    super(`UNAVAILABLE:${why}`);
    this.name = 'ForgeUnavailable';
  }
}

/** 키가 없으면 조용히 캐시 전용 모드로 돈다. 게임은 계속 돌아야 한다 */
export function llmEnabled(): boolean {
  const k = process.env.OPENAI_API_KEY ?? '';
  return k.startsWith('sk-') && k.length > 20;
}

export function modelName(): string {
  return process.env.OPENAI_MODEL ?? 'gpt-5-mini';
}

let client: OpenAI | null = null;
function getClient(): OpenAI {
  if (!llmEnabled()) throw new ForgeUnavailable('no_key');
  if (client === null) {
    client = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      // SDK 자체 재시도. 조합은 멱등하지 않지만, 여기서 실패하는 건 응답을 못 받은
      // 경우라 재료가 두 번 소모되지는 않는다.
      maxRetries: 1,
      timeout: Number(process.env.LLM_TIMEOUT_MS ?? 7000),
    });
  }
  return client;
}

// ── 사용량 집계 (제출 문서 재료) ────────────────

export interface UsageTotals {
  calls: number;
  /** 프롬프트 캐시로 재사용된 입력 토큰 */
  cacheRead: number;
  cacheWrite: number;
  input: number;
  output: number;
  /** 실측 지연 (ms) */
  lastMs: number;
  avgMs: number;
}

const totals: UsageTotals = {
  calls: 0,
  cacheRead: 0,
  cacheWrite: 0,
  input: 0,
  output: 0,
  lastMs: 0,
  avgMs: 0,
};
let msSum = 0;

export function usageTotals(): UsageTotals {
  return { ...totals };
}

// ── 동시 실행 제한 ──────────────────────────────
// 2코어 4GB 서버라 동시 호출이 몰리면 이벤트 루프가 밀린다.

let inFlight = 0;
const waiting: (() => void)[] = [];

async function acquire(limit: number): Promise<void> {
  if (inFlight < limit) {
    inFlight++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
  inFlight++;
}

function release(): void {
  inFlight--;
  waiting.shift()?.();
}

// ── 호출 ───────────────────────────────────────

export async function callForge(userPrompt: string): Promise<LlmForgeOutput> {
  const limit = Number(process.env.LLM_CONCURRENCY ?? 20);
  const openai = getClient();

  await acquire(limit);
  const started = Date.now();
  try {
    const res = await openai.chat.completions.create({
      model: modelName(),
      // ★ 속도. gpt-5 계열은 기본적으로 추론을 돌리는데, 이 작업은 "이름을 읽고
      //   말이 되는지 판단" 이라 깊은 추론이 필요 없다. 최소로 둬야 체감이 산다.
      reasoning_effort: 'minimal',
      // 설명을 길게 쓰지 않게 한다. 우리가 쓰는 건 JSON 필드뿐이다
      verbosity: 'low',
      max_completion_tokens: 700,
      messages: [
        // 시스템 프롬프트는 매번 같은 문자열이라 자동 프롬프트 캐시가 걸린다.
        // 동적 값을 넣으면 프리픽스가 깨져 캐시가 무효화된다 — prompt.ts 참고
        { role: 'system', content: FORGE_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'forge_result', strict: true, schema: FORGE_SCHEMA },
      },
    });

    const choice = res.choices[0];

    // ★ content 를 읽기 전에 반드시 확인한다
    const refusal = choice?.message.refusal;
    if (typeof refusal === 'string' && refusal !== '') throw new ForgeRefusal(refusal.slice(0, 80));

    const ms = Date.now() - started;
    totals.calls++;
    totals.input += res.usage?.prompt_tokens ?? 0;
    totals.output += res.usage?.completion_tokens ?? 0;
    totals.cacheRead += res.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    totals.lastMs = ms;
    msSum += ms;
    totals.avgMs = Math.round(msSum / totals.calls);

    const text = choice?.message.content;
    if (typeof text !== 'string' || text === '') throw new ForgeUnavailable('bad_output');

    try {
      return JSON.parse(text) as LlmForgeOutput;
    } catch {
      throw new ForgeUnavailable('bad_output');
    }
  } catch (e) {
    if (e instanceof ForgeRefusal || e instanceof ForgeUnavailable) throw e;
    throw new ForgeUnavailable(
      e instanceof Error && /timeout|aborted|ETIMEDOUT/i.test(e.message) ? 'timeout' : 'api_error',
    );
  } finally {
    release();
  }
}

/**
 * 첫 호출은 스키마 처리 때문에 느릴 수 있다.
 * 영상 촬영·심사 직전에 한 번 불러 그 몇 초를 미리 태워 둔다.
 */
export async function warmup(): Promise<boolean> {
  if (!llmEnabled()) return false;
  try {
    await callForge('투입: 기본 강철검, 녹슨 못\nmode=create');
    return true;
  } catch {
    return false;
  }
}
