import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../server/src/app';
import { closeDb } from '../../server/src/db/index';

describe('clear-time rankings', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    process.env.DB_PATH = ':memory:';
    closeDb();
    app = await buildApp();
  });

  afterEach(async () => {
    await app.close();
    closeDb();
  });

  async function createPlayer(nick: string): Promise<string> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth',
      payload: { nick },
    });
    return (response.json() as { token: string }).token;
  }

  async function complete(token: string, episodeId: number, difficulty: string, elapsedMs: number) {
    return app.inject({
      method: 'POST',
      url: '/api/run/complete',
      headers: { authorization: `Bearer ${token}` },
      payload: { episodeId, difficulty, elapsedMs },
    });
  }

  it('keeps each player best time and ranks each episode/difficulty independently', async () => {
    const slowToken = await createPlayer('slow');
    const fastToken = await createPlayer('fast');

    expect((await complete(slowToken, 1, 'easy', 240_000)).statusCode).toBe(200);
    expect((await complete(slowToken, 1, 'easy', 300_000)).statusCode).toBe(200);
    expect((await complete(fastToken, 1, 'easy', 180_000)).statusCode).toBe(200);
    expect((await complete(fastToken, 1, 'hard', 210_000)).statusCode).toBe(200);

    const easy = await app.inject({
      method: 'GET',
      url: '/api/ranking/clear_time?episodeId=1&difficulty=easy',
    });
    expect(easy.statusCode).toBe(200);
    expect(easy.json()).toMatchObject({
      kind: 'clear_time',
      episodeId: 1,
      difficulty: 'easy',
      rows: [
        { nick: expect.stringMatching(/^fast#/), score: 180_000 },
        { nick: expect.stringMatching(/^slow#/), score: 240_000 },
      ],
    });

    const hard = await app.inject({
      method: 'GET',
      url: '/api/ranking/clear_time?episodeId=1&difficulty=hard',
    });
    expect(hard.json()).toMatchObject({
      rows: [{ nick: expect.stringMatching(/^fast#/), score: 210_000 }],
    });
  });

  it('rejects a clear-time ranking request without both filters', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/ranking/clear_time?episodeId=1',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'BAD_RANKING_FILTER' } });
  });

  it('rejects a completion with an invalid episode id', async () => {
    const token = await createPlayer('episodecheck');
    const response = await complete(token, 0, 'easy', 180_000);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'BAD_EPISODE' } });
  });
});
