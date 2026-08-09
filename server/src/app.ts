import 'dotenv/config';
import Fastify from 'fastify';
import { llmEnabled } from './ai/client';
import { getDb } from './db/index';
import { authRoutes } from './routes/auth';
import { forgeRoutes } from './routes/forge';
import { partyRoutes } from './routes/party';
import { runRoutes } from './routes/run';
import { shopRoutes } from './routes/shop';

/** Builds the API without binding a port, so routes can be exercised in tests. */
export async function buildApp() {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

  getDb();

  app.get('/health', async () => ({
    ok: true,
    ts: new Date().toISOString(),
    llm: llmEnabled() ? 'ready' : 'cache-only',
  }));

  await app.register(authRoutes);
  await app.register(forgeRoutes);
  await app.register(runRoutes);
  await app.register(partyRoutes);
  await app.register(shopRoutes);

  return app;
}
