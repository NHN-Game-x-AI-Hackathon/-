import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../server/src/app';
import { closeDb, getDb } from '../../server/src/db/index';

describe('POST /api/forge', () => {
  let app: FastifyInstance;
  let token: string;

  beforeEach(async () => {
    process.env.DB_PATH = ':memory:';
    closeDb();
    app = await buildApp();

    const auth = await app.inject({
      method: 'POST',
      url: '/api/auth',
      payload: { nick: 'forge-tester' },
    });
    token = (auth.json() as { token: string }).token;
  });

  afterEach(async () => {
    await app.close();
    closeDb();
  });

  it('rejects requests without a bearer token', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/forge',
      payload: { nick: 'ignored', slots: [], scrolls: [], forgeCount: 0 },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });

  it('rejects an unknown archetype without consuming a forge attempt', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/forge',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        nick: 'ignored',
        slots: [{ uid: 'item-1', archetypeId: 'arc_missing' }],
        scrolls: [],
        forgeCount: 0,
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_COMBINATION' } });

    const player = getDb()
      .prepare('SELECT forge_count FROM players WHERE token = ?')
      .get(token) as { forge_count: number };
    expect(player.forge_count).toBe(0);
  });

  it('rejects an empty material list before it reaches forge processing', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/forge',
      headers: { authorization: `Bearer ${token}` },
      payload: { nick: 'ignored', slots: [], scrolls: [], forgeCount: 0 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_COMBINATION' } });
  });
});
