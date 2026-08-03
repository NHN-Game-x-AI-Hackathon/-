/**
 * Claude 호출. 소유: P2
 *
 * 여기서 지키는 것 세 가지:
 *   1. system 을 캐시 대상으로 표시해 같은 프리픽스를 재사용한다
 *   2. content 를 읽기 **전에** refusal 을 확인한다 (안 하면 거부 시 크래시)
 *   3. 사용량을 기록한다 — 캐시가 실제로 먹었는지는 로그로만 알 수 있고,
 *      그 숫자가 제출 문서의 비용 절감 근거가 된다
 */

import Anthropic from '@anthropic-ai/sdk';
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
  const k = process.env.ANTHROPIC_API_KEY ?? '';
  return k.startsWith('sk-ant-') && k.length > 20;
}

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!llmEnabled()) throw new ForgeUnavailable('no_key');
  if (client === null) client = new Anthropic();
  return client;
}

// ── 사용량 집계 (제출 문서 재료) ────────────────

export interface UsageTotals {
  calls: number;
  cacheRead: number;
  cacheWrite: number;
  input: number;
  output: number;
}

const totals: UsageTotals = { calls: 0, cacheRead: 0, cacheWrite: 0, input: 0, output: 0 };

export function usageTotals(): UsageTotals {
  return { ...totals };
}

// ── 동시 실행 제한 ──────────────────────────────
// 1Core 4GB 서버라 동시 호출이 몰리면 이벤트 루프가 밀린다.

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
  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? 7000);

  const anthropic = getClient();
  await acquire(limit);
  try {
    const res = await anthropic.messages.create(
      {
        model: process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5',
        // ⚠️ thinking + 응답 합산이다. Sonnet 5 는 thinking 이 기본 ON 이라 넉넉히 잡는다
        max_tokens: 1500,
        output_config: {
          effort: 'low',
          format: { type: 'json_schema', schema: FORGE_SCHEMA },
        },
        system: [
          {
            type: 'text',
            text: FORGE_PROMPT,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: [{ role: 'user', content: userPrompt }],
      } as Anthropic.MessageCreateParamsNonStreaming,
      { timeout: timeoutMs },
    );

    // ★ content 를 읽기 전에 반드시 확인한다
    if (res.stop_reason === 'refusal') {
      const details = (res as { stop_details?: { category?: string } }).stop_details;
      throw new ForgeRefusal(details?.category ?? null);
    }

    totals.calls++;
    totals.cacheRead += res.usage.cache_read_input_tokens ?? 0;
    totals.cacheWrite += res.usage.cache_creation_input_tokens ?? 0;
    totals.input += res.usage.input_tokens ?? 0;
    totals.output += res.usage.output_tokens ?? 0;

    const block = res.content.find((b) => b.type === 'text');
    if (!block || block.type !== 'text') throw new ForgeUnavailable('bad_output');

    try {
      return JSON.parse(block.text) as LlmForgeOutput;
    } catch {
      throw new ForgeUnavailable('bad_output');
    }
  } catch (e) {
    if (e instanceof ForgeRefusal || e instanceof ForgeUnavailable) throw e;
    // SDK 가 이미 2회 재시도한 뒤다. 여기까지 왔으면 폴백으로 보낸다
    throw new ForgeUnavailable(
      e instanceof Error && /timeout|aborted/i.test(e.message) ? 'timeout' : 'api_error',
    );
  } finally {
    release();
  }
}

/**
 * 스키마 최초 컴파일 지연이 있고 이후 24시간 캐시된다.
 * 영상 촬영·심사 직전에 한 번 불러 첫 호출의 몇 초를 미리 태워 둔다.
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
