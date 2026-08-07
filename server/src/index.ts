import 'dotenv/config';
import Fastify from 'fastify';
import { llmEnabled } from './ai/client';
import { getDb } from './db/index';
import { authRoutes } from './routes/auth';
import { forgeRoutes } from './routes/forge';
import { partyRoutes } from './routes/party';
import { runRoutes } from './routes/run';
import { shopRoutes } from './routes/shop';

/**
 * API 서버. 소유: P2 (개발문서/02 §3)
 *
 * 상세 명세: 개발문서/04_API명세.md · 05_AI연동.md
 */
const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

// DB는 첫 요청 전에 열어 스키마를 보장한다
getDb();

app.get('/health', async () => ({
  ok: true,
  ts: new Date().toISOString(),
  // 키가 없으면 캐시 전용 모드로 돈다. 배포 직후 이걸 안 보면
  // "왜 조합이 전부 실패하지"를 한참 헤매게 된다
  llm: llmEnabled() ? 'ready' : 'cache-only',
}));

await app.register(authRoutes);
await app.register(forgeRoutes);
await app.register(runRoutes);
await app.register(partyRoutes);
await app.register(shopRoutes);

/** TODO(P2): GET /api/droppool · /api/archetype/:id */

const port = Number(process.env.PORT ?? 3000);
app
  .listen({ port, host: '0.0.0.0' })
  .then(() => {
    app.log.info(`sinsakkyo api ready on :${port}`);
    if (!llmEnabled()) {
      app.log.warn('OPENAI_API_KEY 없음 — 캐시 전용 모드. 새 조합은 만들어지지 않는다');
    }
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
