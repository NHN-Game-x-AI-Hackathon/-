/**
 * 조합 라우트. 소유: P2
 *
 * ⚠️ 이 엔드포인트는 **멱등하지 않다.** 재시도하면 재료가 두 번 소모될 수 있으므로
 *    클라이언트는 절대 자동 재시도하지 않는다 (04_API명세 §2).
 *    그래서 여기서 던지는 에러는 전부 "재시도해도 안전한 상태"로 남겨야 한다.
 */

import { createReadStream } from 'node:fs';
import type { Difficulty, ForgePreviewResponse, ForgeRequest, ForgeResponse } from '@shared/types';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { usageTotals } from '../ai/client';
import { ForgeBadRequest, RANK_FIRST_DISCOVERY, forge, preview } from '../ai/forgeService';
import { spriteExists, spritePath } from '../ai/sprite';
import { clearTimeTop, rankingTop } from '../db/forgeQueries';
import { clearTimeRankingKind, type PlayerRow, findPlayerByToken } from '../db/queries';

/**
 * ★ 토큰만 신뢰한다.
 *
 * 종전에는 토큰이 없으면 body.nick 으로 폴백했는데, 발견이 유저별이 된 순간
 * 그 폴백이 구멍이 됐다 — 랭킹 API 로 공개되는 닉을 preview 에 넣으면
 * **남의 발견 상태로 결과를 조회**할 수 있었다 (리뷰 적발). 물음표가 뚫린다.
 * 클라이언트는 로그인 후에만 대장간에 도달하므로 토큰은 항상 있다.
 */
function resolvePlayer(req: FastifyRequest): PlayerRow | null {
  const auth = req.headers.authorization;
  const token = typeof auth === 'string' ? auth.replace(/^Bearer\s+/i, '') : '';
  return token === '' ? null : findPlayerByToken(token);
}

export async function forgeRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: ForgeRequest }>('/api/forge', async (req, reply) => {
    const body = req.body ?? ({} as ForgeRequest);

    const player = resolvePlayer(req);
    if (player === null) {
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', messageKo: '누가 벼리는지 알 수 없습니다.' },
      });
    }

    try {
      // ★ 게이트·온보딩은 서버의 forge_count 로 판정한다 — 요청 본문 값은 무시
      const res: ForgeResponse = await forge(body, player.nick, player.forge_count);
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
   * ★ 조합 미리보기 (260805 결정 8·9).
   * 재료를 올려놓으면 "벼렸을 때 무엇이 나오는가"를 보여준다 —
   * 발견된 조합은 결과·각인·확률, 미발견 조합은 물음표.
   * 부작용이 없어 몇 번을 불러도 안전하다 (forge 와 달리 멱등).
   */
  app.post<{ Body: ForgeRequest }>('/api/forge/preview', async (req, reply) => {
    const body = req.body ?? ({} as ForgeRequest);
    const player = resolvePlayer(req);
    if (player === null) {
      return reply.code(401).send({
        error: { code: 'UNAUTHORIZED', messageKo: '누가 벼리는지 알 수 없습니다.' },
      });
    }
    try {
      const res: ForgePreviewResponse = preview(body, player.nick, player.forge_count);
      return res;
    } catch (e) {
      if (e instanceof ForgeBadRequest) {
        return reply.code(400).send({
          error: { code: 'INVALID_COMBINATION', messageKo: e.messageKo },
        });
      }
      req.log.error({ err: e }, 'preview failed');
      return reply.code(503).send({
        error: { code: 'PREVIEW_UNAVAILABLE', messageKo: '미리보기를 불러오지 못했습니다.' },
      });
    }
  });

  /**
   * 최초 발견 랭킹 (260805 결정 2). 최초 발견의 주 보상은 이 순위표다.
   */
  app.get<{
    Params: { kind: string };
    Querystring: { episodeId?: string; difficulty?: string };
  }>('/api/ranking/:kind', async (req, reply) => {
    const kind = req.params.kind;
    if (kind === RANK_FIRST_DISCOVERY) {
      return { kind, rows: rankingTop(kind, 10) };
    }
    if (kind === 'clear_time') {
      const episodeId = Number(req.query.episodeId);
      const difficulty = req.query.difficulty as Difficulty;
      if (
        !Number.isInteger(episodeId) ||
        episodeId < 1 ||
        episodeId > 5 ||
        !['easy', 'normal', 'hard'].includes(difficulty)
      ) {
        return reply.code(400).send({
          error: { code: 'BAD_RANKING_FILTER', messageKo: '에피소드와 난이도를 확인해 주세요.' },
        });
      }
      return {
        kind,
        episodeId,
        difficulty,
        rows: clearTimeTop(clearTimeRankingKind(episodeId, difficulty), 10),
      };
    }
    {
      return reply.code(404).send({
        error: { code: 'UNKNOWN_RANKING', messageKo: '없는 랭킹입니다.' },
      });
    }
  });

  /**
   * 조합으로 만들어진 스프라이트. 없으면 404 —
   * 클라이언트는 404 를 받으면 코드로 그린 그림으로 대체한다(그게 정상 동작이다).
   *
   * /api/ 아래에 두는 이유: nginx 가 이미 /api/ 를 프록시하고 있어 배포 설정을
   * 건드릴 필요가 없고, 개발 서버에서도 vite 프록시로 그대로 동작한다.
   */
  app.get<{ Params: { id: string } }>('/api/sprite/:id', async (req, reply) => {
    const id = req.params.id;
    // 경로 조작 차단. 원형 id 는 arc_xxx / wpn_xxx 형태뿐이다
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
      return reply.code(400).send({ error: { code: 'BAD_ID', messageKo: '잘못된 요청입니다.' } });
    }
    if (!spriteExists(id)) {
      return reply.code(404).send({ error: { code: 'NO_SPRITE', messageKo: '그림이 없습니다.' } });
    }
    return (
      reply
        .type('image/png')
        // 원형당 그림은 한 번 만들어지면 바뀌지 않는다
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .send(createReadStream(spritePath(id)))
    );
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
