import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { findPlayerByToken } from '../db/queries';
import { authenticate } from './auth';

/**
 * 협동 매칭 + 파티 중계. 소유: P2 (기획/260806_스토리기획_리셋.md §7)
 *
 * 서버는 **심판이 아니라 우체부다** — 전투·인벤 판정은 여전히 클라이언트(원칙 2).
 * 여기서 하는 일은 셋뿐이다: ① 반대 역할끼리 짝짓기 ② SSE 로 상대 이벤트 전달
 * ③ 연결이 끊기면 상대에게 알리기. 전부 메모리다 — 재시작하면 파티는 사라지지만
 * 게임 진행(클라 권위)은 계속되고, 클라는 partner-left 를 받아 1인 모드로 전환한다.
 */

type Role = 'hero' | 'smith';

interface Waiting {
  token: string;
  nick: string;
  episodeId: number;
  difficulty: string;
}

interface Party {
  id: string;
  members: Record<Role, { token: string; nick: string }>;
  episodeId: number;
  difficulty: string;
}

const queues: Record<Role, Waiting[]> = { hero: [], smith: [] };
const partyByToken = new Map<string, { party: Party; role: Role }>();
const streams = new Map<string, FastifyReply>();

function sseSend(token: string, data: Record<string, unknown>): void {
  const reply = streams.get(token);
  if (!reply) return;
  try {
    reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch {
    streams.delete(token); // 끊긴 연결에 쓰다 서버가 죽으면 안 된다
  }
}

function partnerToken(token: string): string | null {
  const entry = partyByToken.get(token);
  if (!entry) return null;
  const other: Role = entry.role === 'hero' ? 'smith' : 'hero';
  return entry.party.members[other].token;
}

function removeFromQueues(token: string): void {
  queues.hero = queues.hero.filter((w) => w.token !== token);
  queues.smith = queues.smith.filter((w) => w.token !== token);
}

/** 파티 해산 + 상대 통지. reason 은 클라 배너 문구를 가른다 */
function dissolve(token: string, reason: 'left' | 'gone'): void {
  const entry = partyByToken.get(token);
  if (!entry) return;
  const other = partnerToken(token);
  partyByToken.delete(entry.party.members.hero.token);
  partyByToken.delete(entry.party.members.smith.token);
  if (other) sseSend(other, { type: 'partner-left', reason });
}

export async function partyRoutes(app: FastifyInstance): Promise<void> {
  /**
   * SSE 스트림. EventSource 는 헤더를 못 붙이므로 토큰을 쿼리로 받는다.
   * X-Accel-Buffering: no — nginx 프록시 버퍼링을 끄지 않으면 이벤트가 고여서 안 온다.
   */
  app.get<{ Querystring: { token?: string } }>('/api/party/stream', async (req, reply) => {
    const token = req.query.token ?? '';
    const player = token ? findPlayerByToken(token) : null;
    if (!player) {
      return reply.code(401).send({ error: { code: 'UNAUTHORIZED', messageKo: '토큰이 없다.' } });
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write('retry: 3000\n\n');

    // 같은 토큰의 이전 연결(새로고침)은 밀어낸다
    streams.get(token)?.raw.end();
    streams.set(token, reply);

    const ping = setInterval(() => {
      try {
        reply.raw.write(': ping\n\n');
      } catch {
        /* close 에서 정리한다 */
      }
    }, 25_000);

    req.raw.on('close', () => {
      clearInterval(ping);
      if (streams.get(token) === reply) {
        streams.delete(token);
        removeFromQueues(token);
        dissolve(token, 'gone'); // 브라우저를 닫았다 — 상대는 1인 모드로
      }
    });

    // Fastify 가 응답을 직접 끝내지 않게 스트림을 소유한다
    return reply.hijack();
  });

  /** 매칭 큐. 반대 역할이 기다리면 즉시 짝을 짓는다 */
  app.post<{ Body: { role?: Role; episodeId?: number; difficulty?: string } }>(
    '/api/party/queue',
    async (req, reply) => {
      const player = authenticate(req);
      if (!player) {
        return reply
          .code(401)
          .send({ error: { code: 'UNAUTHORIZED', messageKo: '세션이 만료되었습니다.' } });
      }
      const role = req.body?.role;
      if (role !== 'hero' && role !== 'smith') {
        return reply
          .code(400)
          .send({ error: { code: 'BAD_ROLE', messageKo: '역할이 올바르지 않습니다.' } });
      }

      // 재큐잉·파티 잔재 정리 — 같은 사람이 두 번 잡히면 안 된다
      removeFromQueues(player.token);
      dissolve(player.token, 'left');

      const other: Role = role === 'hero' ? 'smith' : 'hero';
      const waiting = queues[other].shift();

      if (!waiting || waiting.token === player.token) {
        if (waiting && waiting.token === player.token) queues[other].unshift(waiting);
        queues[role].push({
          token: player.token,
          nick: player.nick,
          episodeId: req.body?.episodeId ?? 1,
          difficulty: req.body?.difficulty ?? 'easy',
        });
        return { status: 'queued' };
      }

      // 먼저 기다린 쪽의 에피소드·난이도를 따른다 — 방장 규칙
      const party: Party = {
        id: randomUUID(),
        members:
          role === 'hero'
            ? {
                hero: { token: player.token, nick: player.nick },
                smith: { token: waiting.token, nick: waiting.nick },
              }
            : {
                hero: { token: waiting.token, nick: waiting.nick },
                smith: { token: player.token, nick: player.nick },
              },
        episodeId: waiting.episodeId,
        difficulty: waiting.difficulty,
      };
      partyByToken.set(party.members.hero.token, { party, role: 'hero' });
      partyByToken.set(party.members.smith.token, { party, role: 'smith' });

      const matchedOf = (r: Role) => ({
        type: 'matched',
        partyId: party.id,
        role: r,
        partnerNick: party.members[r === 'hero' ? 'smith' : 'hero'].nick,
        episodeId: party.episodeId,
        difficulty: party.difficulty,
      });
      sseSend(party.members.hero.token, matchedOf('hero'));
      sseSend(party.members.smith.token, matchedOf('smith'));
      return { status: 'matched', ...matchedOf(role) };
    },
  );

  /** 큐 취소 */
  app.delete('/api/party/queue', async (req, reply) => {
    const player = authenticate(req);
    if (!player) return reply.code(401).send({});
    removeFromQueues(player.token);
    return { ok: true };
  });

  /** 파티 이벤트 중계 — chat / drop / equip / signal(보이스) / leave */
  app.post<{ Body: { type?: string; payload?: unknown } }>(
    '/api/party/event',
    async (req, reply) => {
      const player = authenticate(req);
      if (!player) {
        return reply
          .code(401)
          .send({ error: { code: 'UNAUTHORIZED', messageKo: '세션이 만료되었습니다.' } });
      }
      const type = req.body?.type ?? '';
      const allowed = ['chat', 'drop', 'equip', 'signal', 'smith-view', 'leave'];
      if (!allowed.includes(type)) {
        return reply
          .code(400)
          .send({ error: { code: 'BAD_EVENT', messageKo: '알 수 없는 이벤트입니다.' } });
      }

      if (type === 'leave') {
        dissolve(player.token, 'left');
        return { ok: true };
      }

      const other = partnerToken(player.token);
      if (!other) {
        return reply.code(409).send({ error: { code: 'NO_PARTY', messageKo: '파티가 없습니다.' } });
      }
      // payload 는 그대로 흘린다 — 서버는 우체부다. 단 크기만 자른다 (채팅 폭탄 방지)
      const raw = JSON.stringify(req.body?.payload ?? null);
      if (raw.length > 20_000) {
        return reply
          .code(413)
          .send({ error: { code: 'TOO_BIG', messageKo: '내용이 너무 큽니다.' } });
      }
      sseSend(other, { type, from: player.nick, payload: req.body?.payload ?? null });
      return { ok: true };
    },
  );
}
