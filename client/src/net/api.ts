import type {
  AuthResponse,
  ForgePreviewResponse,
  ForgeRequest,
  ForgeResponse,
  Difficulty,
  MeResponse,
  RankingResponse,
  RunCompleteRequest,
  RunCompleteResponse,
} from '@shared/types';
import { auth } from '../state/storage';

/**
 * 서버 호출 래퍼. 소유: P3
 * 명세: 개발문서/04_API명세.md
 *
 * 경로는 항상 상대(`/api/...`)로 둔다.
 * 개발에서는 vite proxy가, 운영에서는 nginx가 각각 백엔드로 넘긴다.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly messageKo: string,
  ) {
    super(`${code}: ${messageKo}`);
  }
}

const TIMEOUT_DEFAULT = 3000;
/** 조합은 LLM을 타므로 길다. 그리고 멱등하지 않아 재시도 금지 */
const TIMEOUT_FORGE = 8000;

async function request<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = TIMEOUT_DEFAULT,
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  const token = auth.getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  try {
    const res = await fetch(path, { ...init, headers, signal: ctrl.signal });
    const body = await res.json().catch(() => null);

    if (!res.ok) {
      const e = body?.error;
      throw new ApiError(
        res.status,
        e?.code ?? 'UNKNOWN',
        e?.messageKo ?? '서버와 통신하지 못했습니다.',
      );
    }
    return body as T;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  /** 닉네임으로 계정 생성 + 토큰 발급 */
  signUp: (nick: string) =>
    request<AuthResponse>('/api/auth', { method: 'POST', body: JSON.stringify({ nick }) }),

  /** 저장된 토큰으로 자동 복귀. 토큰이 없거나 만료면 401 */
  me: () => request<MeResponse>('/api/me'),

  /** ⚠️ 멱등하지 않다. 타임아웃이 나도 절대 자동 재시도하지 말 것 */
  forge: (req: ForgeRequest) =>
    request<ForgeResponse>(
      '/api/forge',
      { method: 'POST', body: JSON.stringify(req) },
      TIMEOUT_FORGE,
    ),

  /**
   * 조합 미리보기 (260805 결정 8·9). forge 와 달리 부작용이 없어 안전하다.
   * 발견된 조합이면 결과·확률, 미발견이면 물음표용 상태만 온다.
   */
  forgePreview: (req: ForgeRequest) =>
    request<ForgePreviewResponse>('/api/forge/preview', {
      method: 'POST',
      body: JSON.stringify(req),
    }),

  /** 에피소드 클리어 기록 — 난이도 해금의 원천 */
  runComplete: (req: RunCompleteRequest) =>
    request<RunCompleteResponse>('/api/run/complete', {
      method: 'POST',
      body: JSON.stringify(req),
    }),

  /** 상점 구매 — 값·잔액 판정은 전부 서버다 */
  buy: (item: string, count = 1) =>
    request<{ ok: boolean; profile: import('@shared/types').PlayerProfile }>('/api/shop/buy', {
      method: 'POST',
      body: JSON.stringify({ item, count }),
    }),

  /** 랭킹. 클리어타임은 에피소드와 난이도가 필수 필터다. */
  ranking: (kind = 'first_discovery', filter?: { episodeId: number; difficulty: Difficulty }) => {
    const params =
      kind === 'clear_time' && filter
        ? `?episodeId=${filter.episodeId}&difficulty=${encodeURIComponent(filter.difficulty)}`
        : '';
    return request<RankingResponse>(`/api/ranking/${encodeURIComponent(kind)}${params}`);
  },
};

// ── 클리어 기록 큐 (04_API명세 §폴백) ────────────
// 클리어 순간 서버가 죽어 있으면 기록을 잃는다 — 큐에 담아 다음 로비 진입 때 다시 민다.
// "이지를 깼는데 노말이 안 열린다"가 통신 한 번 실패로 재발하면 안 된다.

const PENDING_KEY = 'sinsakkyo.pendingClears';

function readPending(): RunCompleteRequest[] {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RunCompleteRequest[]) : [];
  } catch {
    return [];
  }
}

function writePending(list: RunCompleteRequest[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    /* 저장 못 해도 게임은 계속 */
  }
}

/** 클리어를 기록한다. 실패하면 큐에 남겨 두고 조용히 넘어간다 — 화면을 막지 않는다 */
export function reportRunComplete(req: RunCompleteRequest): void {
  api.runComplete(req).catch(() => {
    writePending([...readPending(), req]);
  });
}

/** 밀린 클리어 기록을 재전송한다. 로비 진입 시 부른다 */
export async function flushPendingClears(): Promise<void> {
  const pending = readPending();
  if (pending.length === 0) return;
  const still: RunCompleteRequest[] = [];
  for (const req of pending) {
    try {
      await api.runComplete(req);
    } catch {
      still.push(req);
    }
  }
  writePending(still);
}
