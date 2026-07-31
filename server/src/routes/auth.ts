import { NICK_MAX, NICK_MIN } from '@shared/types';
import type { AuthRequest, AuthResponse, MeResponse } from '@shared/types';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  type PlayerRow,
  createPlayer,
  findPlayerByToken,
  getCodex,
  rowToProfile,
  touchPlayer,
} from '../db/queries';

/**
 * 인증. 소유: P2
 *
 * 비밀번호가 없는 것은 의도다 — 심사 요건이 "링크 클릭만으로 플레이"이고,
 * 로그인 벽은 첫 60초를 잃는 가장 확실한 방법이다.
 * 대신 서버가 토큰을 발급해 신원을 서버 권위로 만든다(각인·랭킹 위조 방지).
 */

/** 제어문자 제거 + 공백 정리. 실패하면 null */
export function sanitizeNick(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;

  // 정규식 대신 코드포인트로 거른다 — 제어문자·제로폭을 정규식 문자클래스에
  // 넣으면 린터가 (정당하게) 경고하고, 서로게이트 페어 처리도 까다롭다.
  const cleaned = [...raw]
    .filter((ch) => {
      const c = ch.codePointAt(0) ?? 0;
      if (c <= 0x1f || c === 0x7f) return false; // 제어문자
      if (c >= 0x200b && c <= 0x200d) return false; // 제로폭 (닉 위장 방지)
      if (c === 0xfeff) return false; // BOM
      return true;
    })
    .join('')
    .trim()
    .replace(/\s+/g, ' ');
  if (cleaned.length < NICK_MIN || cleaned.length > NICK_MAX) return null;
  if (cleaned.includes('#')) return null; // 태그 구분자는 서버가 붙인다
  return cleaned;
}

export function bearerToken(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return null;
  const t = h.slice(7).trim();
  return t.length > 0 ? t : null;
}

/** 토큰으로 플레이어를 찾는다. 없으면 401을 던지지 않고 null을 반환 */
export function authenticate(req: FastifyRequest): PlayerRow | null {
  const token = bearerToken(req);
  return token ? findPlayerByToken(token) : null;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  /** POST /api/auth — 닉네임으로 계정 생성 + 토큰 발급 */
  app.post<{ Body: AuthRequest }>('/api/auth', async (req, reply) => {
    const nick = sanitizeNick(req.body?.nick);
    if (!nick) {
      return reply.code(400).send({
        error: {
          code: 'INVALID_NICK',
          messageKo: `닉네임은 ${NICK_MIN}~${NICK_MAX}자여야 하고 #은 쓸 수 없습니다.`,
        },
      });
    }

    let row: PlayerRow;
    try {
      row = createPlayer(nick);
    } catch {
      return reply.code(503).send({
        error: {
          code: 'NICK_EXHAUSTED',
          messageKo: '지금은 계정을 만들 수 없습니다. 다시 시도해 주세요.',
        },
      });
    }

    const res: AuthResponse = {
      nick: row.nick,
      token: row.token,
      profile: rowToProfile(row, []),
      created: true,
    };
    return res;
  });

  /** GET /api/me — 토큰으로 자동 복귀 */
  app.get('/api/me', async (req, reply) => {
    const row = authenticate(req);
    if (!row) {
      return reply.code(401).send({
        error: {
          code: 'UNAUTHORIZED',
          messageKo: '세션이 만료되었습니다. 닉네임을 다시 입력해 주세요.',
        },
      });
    }
    touchPlayer(row.nick);

    const res: MeResponse = {
      nick: row.nick,
      profile: rowToProfile(row, getCodex(row.nick)),
    };
    return res;
  });
}
