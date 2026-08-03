/**
 * 조합 라우트. 소유: P2
 *
 * ⚠️ 이 엔드포인트는 **멱등하지 않다.** 재시도하면 재료가 두 번 소모될 수 있으므로
 *    클라이언트는 절대 자동 재시도하지 않는다 (04_API명세 §2).
 *    그래서 여기서 던지는 에러는 전부 "재시도해도 안전한 상태"로 남겨야 한다.
 */

import type { ForgeRequest, ForgeResponse } from '@shared/types';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { usageTotals } from '../ai/client';
import { ForgeBadRequest, forge } from '../ai/forgeService';
import { findPlayerByNick, findPlayerByToken } from '../db/queries';

/** 각인의 주인을 클라가 보낸 닉으로 정하면 누구든 남의 이름으로 발견할 수 있다 */
function resolveNick(req: FastifyRequest, body: ForgeRequest): string | null {
  const auth = req.headers.authorization;
  const token = typeof auth === 'string' ? auth.replace(/^Bearer\s+/i, '') : '';
  const byToken = token === '' ? null : findPlayerByToken(token);
  if (byToken) return byToken.nick;

  // 토큰이 없으면 닉으로 한 번 더 본다. 해커톤 범위에서는 여기까지 허용하고,
  // 사업화 문서에 "실서비스 시 토큰 필수"로 명시한다.
  const claimed = typeof body?.nick === 'string' ? body.nick : '';
  return claimed === '' ? null : (findPlayerByNick(claimed)?.nick ?? null);
}

export async function forgeRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: ForgeRequest }>('/api/forge', async (req, reply) => {
    const body = req.body ?? ({} as ForgeRequest);

    const nick = resolveNick(req, body);
    if (nick === null) {
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', messageKo: '누가 벼리는지 알 수 없습니다.' },
      });
    }

    try {
      const res: ForgeResponse = await forge(body, nick);
      return res;
    } catch (e) {
      if (e instanceof ForgeBadRequest) {
        return reply.code(400).send({
          error: { code: 'INVALID_COMBINATION', messageKo: e.messageKo },
        });
      }
      req.log.error({ err: e }, 'forge failed');
      // 500 을 그대로 노출하면 클라가 로컬 폴백으로 넘어간다 — 그게 맞는 동작이다
      return reply.code(503).send({
        error: { code: 'FORGE_UNAVAILABLE', messageKo: '대장간이 잠시 멎었습니다.' },
      });
    }
  });

  /**
   * 캐시가 실제로 먹었는지는 로그로만 알 수 있다.
   * 이 숫자가 제출 문서의 비용 절감 근거가 되므로 조회 가능하게 열어둔다.
   */
  app.get('/api/forge/usage', async () => {
    const u = usageTotals();
    const totalIn = u.input + u.cacheRead;
    return {
      ...u,
      cacheHitRatio: totalIn === 0 ? 0 : Math.round((u.cacheRead / totalIn) * 1000) / 1000,
    };
  });
}
