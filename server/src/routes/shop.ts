import type { FastifyInstance } from 'fastify';
import { getDb } from '../db/index';
import { getCodex, rowToProfile } from '../db/queries';
import { authenticate } from './auth';

/**
 * 상점. 소유: P2 (260807)
 *
 * 재화는 **보석(gems)** 하나다. 클리어·최초 발견으로 벌고, 여기서 주문서로 바꾼다.
 * 값은 서버가 정하고 서버가 깎는다 — 클라가 보낸 가격을 믿으면 그 순간 상점이 아니다.
 */

const PRICE: Record<string, number> = {
  mutate1: 300,
  mutate2: 800,
  protect: 250,
  energy: 120,
};

const COLUMN: Record<string, string> = {
  mutate1: 'scroll_mutate1',
  mutate2: 'scroll_mutate2',
  protect: 'scroll_protect',
};

export async function shopRoutes(app: FastifyInstance): Promise<void> {
  /** 상품표 — 값을 화면이 지어내지 않게 서버가 내려준다 */
  app.get('/api/shop', async () => ({ prices: PRICE }));

  app.post<{ Body: { item?: string; count?: number } }>('/api/shop/buy', async (req, reply) => {
    const player = authenticate(req);
    if (!player) {
      return reply
        .code(401)
        .send({ error: { code: 'UNAUTHORIZED', messageKo: '세션이 만료되었습니다.' } });
    }
    const item = req.body?.item ?? '';
    const count = Math.max(1, Math.min(9, Math.floor(req.body?.count ?? 1)));
    const unit = PRICE[item];
    if (unit === undefined) {
      return reply.code(400).send({ error: { code: 'NO_ITEM', messageKo: '없는 상품입니다.' } });
    }

    const cost = unit * count;
    const db = getDb();
    // 잔액 확인과 차감을 한 문장으로 — 두 문장으로 나누면 동시 요청에 음수 잔액이 난다
    const res = db
      .prepare('UPDATE players SET gems = gems - ? WHERE token = ? AND gems >= ?')
      .run(cost, player.token, cost);
    if (res.changes === 0) {
      return reply.code(409).send({ error: { code: 'NO_GEMS', messageKo: '보석이 모자랍니다.' } });
    }

    const col = COLUMN[item];
    if (col) {
      db.prepare(`UPDATE players SET ${col} = ${col} + ? WHERE token = ?`).run(count, player.token);
    }
    // energy 는 지금 무제한 개방(ENERGY_UNLIMITED)이라 차감만 하고 보관하지 않는다.
    // 개방을 닫는 날 여기에 energy 컬럼을 더한다 — 그때까지는 상점에서 비활성으로 보인다.

    const row = db.prepare('SELECT * FROM players WHERE token = ?').get(player.token) as never;
    return { ok: true, profile: rowToProfile(row, getCodex(player.nick)) };
  });
}
