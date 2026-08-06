/**
 * 조합 결과 스프라이트 생성. 소유: P2
 *
 * 벼려낸 물건에 **그 물건만의 그림**이 붙는다. 이름만 새로 생기고 그림이 돌려막기면
 * "AI가 만들었다"는 말이 화면에서 거짓말이 된다.
 *
 * 모델: Hugging Face 라우팅 → together / FLUX.1-schnell
 *   · 512×512 기준 약 1초. 대장간 연출이 2.9초라 생성 시간이 통째로 숨는다.
 *   · sdxl-turbo 는 2026-08 기준 HF 에서 더 이상 서빙되지 않는다(프로바이더 없음).
 *
 * ⚠️ 무료 티어는 레이트 리밋이 빡빡하다(429). 그래서
 *   ① 원형당 **한 번만** 만든다 (파일이 있으면 즉시 반환)
 *   ② 동시 생성 1건으로 직렬화한다
 *   ③ 실패해도 조합은 성공으로 끝난다 — 그림은 없으면 코드로 그린 것으로 대체된다
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Archetype, WeaponClass } from '@shared/types';

const MODEL = process.env.HF_IMAGE_MODEL ?? 'black-forest-labs/FLUX.1-schnell';
const PROVIDER = process.env.HF_IMAGE_PROVIDER ?? 'together';
const ENDPOINT = `https://router.huggingface.co/${PROVIDER}/v1/images/generations`;

export function spriteDir(): string {
  return process.env.SPRITE_DIR ?? './data/sprites';
}

export function spritePath(archetypeId: string): string {
  return join(spriteDir(), `${archetypeId}.png`);
}

export function spriteExists(archetypeId: string): boolean {
  return existsSync(spritePath(archetypeId));
}

export function imagesEnabled(): boolean {
  const k = process.env.HF_TOKEN ?? '';
  return k.startsWith('hf_') && k.length > 20;
}

// ── 프롬프트 ───────────────────────────────────

const WEAPON_EN: Record<string, string> = {
  sword: 'straight one-handed sword',
  greatsword: 'huge two-handed greatsword',
  dagger: 'short dagger',
  spear: 'long spear',
  axe: 'single-headed battle axe',
  bow: 'wooden recurve bow, no arrow',
  gun: 'antique flintlock pistol',
  staff: 'wizard staff topped with a gem',
};

/** 방어구는 부위까지 말해야 한다. "piece of armor" 로만 주면 흉갑만 그린다 */
const ARMOR_EN: Record<string, string> = {
  helm: 'medieval helmet, headgear only',
  chest: 'chest plate armor, breastplate only',
  legs: 'leg armor greaves, boots and shin guards only',
};

/**
 * 팔레트를 못 박는 것이 핵심이다. 그냥 "pixel art" 라고만 하면 보라·노랑이 섞여
 * 게임 화면과 따로 논다. 실제로 그렇게 나왔다.
 */
function buildPrompt(a: Archetype): string {
  const kind =
    a.kind === 'armor'
      ? (ARMOR_EN[a.armorSlot ?? 'chest'] ?? 'chest plate armor')
      : (WEAPON_EN[(a.weaponClass ?? 'sword') as WeaponClass] ?? 'sword');

  // 개수 지시를 맨 앞에 두고 여러 번 반복한다. 뒤쪽에 한 번만 적었더니 검이 두 자루,
  // 단검은 교차된 한 쌍으로 나왔다 — 아이콘 관습이라 모델이 쉽게 빠진다.
  // 이 모델은 앞쪽 토큰을 더 세게 따르므로 개수를 문장 맨 앞에 세 번 박는다.
  return [
    `ONE ${kind}`,
    `a single lone ${kind} by itself`,
    'exactly 1 object, count: one, not two, not crossed, not a pair',
    'pixel art sprite',
    'chunky low-resolution pixels, 32x32 style upscaled, nearest neighbor, no anti-aliasing',
    '16-bit SNES JRPG inventory icon',
    // 게임의 토큰 색과 맞춘다 — tokens.css 의 ember / brass / pit
    'strict limited palette: dark charcoal, rusted brown, ember orange, brass gold, bone white',
    'pure black background, centered, whole item visible',
    'no text, no letters, no watermark, no border, no frame, no hands, no character',
  ].join(', ');
}

// ── 직렬화 (429 방지) ───────────────────────────

let chain: Promise<unknown> = Promise.resolve();
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  // 실패해도 사슬은 이어져야 한다. 안 그러면 한 번 터진 뒤로 전부 멈춘다
  chain = next.catch(() => undefined);
  return next;
}

// ── 생성 ───────────────────────────────────────

export interface SpriteResult {
  ok: boolean;
  cached: boolean;
  ms: number;
  reason?: string;
}

async function generate(a: Archetype): Promise<SpriteResult> {
  const started = Date.now();
  if (spriteExists(a.id)) return { ok: true, cached: true, ms: 0 };
  if (!imagesEnabled()) return { ok: false, cached: false, ms: 0, reason: 'no_token' };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Number(process.env.HF_TIMEOUT_MS ?? 12_000));

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.HF_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        prompt: buildPrompt(a),
        response_format: 'b64_json',
        width: 512,
        height: 512,
      }),
      signal: ctrl.signal,
    });

    if (!res.ok) {
      const body = (await res.text()).slice(0, 120).replace(/\s+/g, ' ');
      return {
        ok: false,
        cached: false,
        ms: Date.now() - started,
        reason: res.status === 429 ? 'rate_limited' : `http_${res.status}: ${body}`,
      };
    }

    const json = (await res.json()) as { data?: { b64_json?: string }[] };
    const b64 = json.data?.[0]?.b64_json;
    if (typeof b64 !== 'string' || b64 === '') {
      return { ok: false, cached: false, ms: Date.now() - started, reason: 'empty' };
    }

    mkdirSync(spriteDir(), { recursive: true });
    writeFileSync(spritePath(a.id), Buffer.from(b64, 'base64'));
    return { ok: true, cached: false, ms: Date.now() - started };
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    return {
      ok: false,
      cached: false,
      ms: Date.now() - started,
      reason: aborted ? 'timeout' : e instanceof Error ? e.message.slice(0, 80) : 'unknown',
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 원형당 한 번. 이미 있으면 네트워크를 타지 않는다 */
export function ensureSprite(a: Archetype): Promise<SpriteResult> {
  if (spriteExists(a.id)) return Promise.resolve({ ok: true, cached: true, ms: 0 });
  return serialize(() => generate(a));
}

/**
 * 조합 응답을 붙잡아 두지 않는다. 연출이 도는 동안 만들어지면 결과 화면에 뜨고,
 * 못 만들면 클라이언트가 코드로 그린 그림으로 대체한다. 어느 쪽이든 조합은 성공이다.
 */
export function ensureSpriteBackground(a: Archetype, log?: (m: string) => void): void {
  void ensureSprite(a).then((r) => {
    if (r.cached) return;
    log?.(
      r.ok
        ? `sprite ${a.id} 생성 ${r.ms}ms`
        : `sprite ${a.id} 실패 (${r.reason}) — 코드 스프라이트로 대체된다`,
    );
  });
}
