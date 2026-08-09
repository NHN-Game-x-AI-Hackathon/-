/**
 * 에피소드 종료 정산. 소유: P2
 *
 * 이 라우트가 없어서 "이지를 깼는데 노말이 안 열리는" 버그가 있었다 —
 * 클리어가 서버 어디에도 기록되지 않아 episodes_cleared 가 영원히 0 이었다.
 *
 * 보안 메모(04_API명세): elapsedMs 는 클라 값이라 신뢰할 수 없다.
 * 최소한 60분 세션 캡을 넘는 값은 거부한다 — 하드 해금(20분 내)이 걸린 값이므로
 * 0 이하·비정상 값도 막는다.
 */

import { SESSION_CAP_MS } from '@shared/constants';
import type { RunCompleteRequest, RunCompleteResponse } from '@shared/types';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { findPlayerByToken, recordRunComplete } from '../db/queries';

const DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
const MAX_EPISODE_ID = 5;

function resolveNick(req: FastifyRequest): string | null {
  const auth = req.headers.authorization;
  const token = typeof auth === 'string' ? auth.replace(/^Bearer\s+/i, '') : '';
  return token === '' ? null : (findPlayerByToken(token)?.nick ?? null);
}

export async function runRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: RunCompleteRequest }>('/api/run/complete', async (req, reply) => {
    const nick = resolveNick(req);
    if (nick === null) {
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', messageKo: '누구의 기록인지 알 수 없습니다.' },
      });
    }

    const body = req.body ?? ({} as RunCompleteRequest);
    const episodeId = Number(body.episodeId);
    if (!Number.isInteger(episodeId) || episodeId < 1 || episodeId > MAX_EPISODE_ID) {
      return reply.code(400).send({
        error: { code: 'BAD_EPISODE', messageKo: '알 수 없는 에피소드입니다.' },
      });
    }
    const difficulty = DIFFICULTIES.find((d) => d === body.difficulty);
    if (!difficulty) {
      return reply.code(400).send({
        error: { code: 'BAD_DIFFICULTY', messageKo: '알 수 없는 난이도입니다.' },
      });
    }
    const elapsedMs = Number(body.elapsedMs);
    if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || elapsedMs > SESSION_CAP_MS) {
      return reply.code(400).send({
        error: { code: 'BAD_ELAPSED', messageKo: '기록 시간이 올바르지 않습니다.' },
      });
    }

    const res: RunCompleteResponse = recordRunComplete(
      nick,
      episodeId,
      difficulty,
      Math.round(elapsedMs),
    );
    return res;
  });
}
