import 'dotenv/config';
import { FORGE_SCROLL_SLOTS, FORGE_SLOTS } from '@shared/constants';
import type { ForgeRequest, ForgeResponse } from '@shared/types';
import Fastify from 'fastify';
import { getDb } from './db/index';
import { authRoutes } from './routes/auth';

/**
 * API 서버. 소유: P2 (개발문서/02 §3)
 *
 * ⚠️ 지금은 골격이다. 캐시 DB·LLM·검증기는 P2가 채운다.
 *    상세 명세: 개발문서/04_API명세.md · 05_AI연동.md
 */
const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

// DB는 첫 요청 전에 열어 스키마를 보장한다
getDb();

app.get('/health', async () => ({ ok: true, ts: new Date().toISOString() }));

await app.register(authRoutes);

/**
 * POST /api/forge — 조합
 * TODO(P2): recipeKey 계산 → 캐시 조회 → 확률 판정 → LLM → 검증 → 각인
 */
app.post<{ Body: ForgeRequest }>('/api/forge', async (req, reply) => {
  const { slots = [], scrolls = [] } = req.body ?? ({} as ForgeRequest);

  // 결정적 사전 필터 — LLM을 부르기 전에 막을 수 있는 것은 여기서 막는다
  if (slots.length < 1 || slots.length > FORGE_SLOTS) {
    return reply.code(400).send({
      error: {
        code: 'TOO_MANY_SLOTS',
        messageKo: `재료는 1~${FORGE_SLOTS}개까지 넣을 수 있습니다.`,
      },
    });
  }
  if (scrolls.length > FORGE_SCROLL_SLOTS) {
    return reply.code(400).send({
      error: { code: 'TOO_MANY_SLOTS', messageKo: '주문서는 2개까지만 넣을 수 있습니다.' },
    });
  }
  if (new Set(scrolls).size !== scrolls.length) {
    return reply.code(400).send({
      error: {
        code: 'DUPLICATE_SCROLL',
        messageKo: '같은 종류의 주문서는 하나만 넣을 수 있습니다.',
      },
    });
  }

  // TODO(P2): 실제 구현. 지금은 스텁이다.
  const stub: ForgeResponse = {
    outcome: 'nonsense',
    isFirstDiscovery: false,
    isNewArchetype: false,
    cacheHit: false,
    reasonKo: '대장간이 아직 준비되지 않았습니다. (서버 스텁)',
  };
  return stub;
});

/** TODO(P2): GET /api/droppool · /api/archetype/:id · /api/ranking/:kind · POST /api/run/complete */

const port = Number(process.env.PORT ?? 3000);
app
  .listen({ port, host: '0.0.0.0' })
  .then(() => app.log.info(`sinsakkyo api ready on :${port}`))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
