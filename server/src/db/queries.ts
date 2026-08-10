import { randomBytes, randomInt } from 'node:crypto';
import { MILESTONE_MAX_POINTS, MILESTONE_PER_POINT } from '@shared/constants';
import type { PlayerProfile } from '@shared/types';
import { recordClearTime } from './forgeQueries';
import { getDb } from './index';

/**
 * DB 접근은 전부 여기를 거친다. snake_case ↔ camelCase 변환도 한 곳에서.
 * 소유: P2
 */

export interface PlayerRow {
  nick: string;
  base_nick: string;
  tag: string;
  token: string;
  milestone_points: number;
  episodes_cleared: number;
  best_clear_ms: number | null;
  forge_count: number;
  gems: number;
  scroll_mutate1: number;
  scroll_mutate2: number;
  scroll_protect: number;
  created_at: string;
  last_seen_at: string;
}

/** 마일스톤 보너스는 상한이 있다 — 초기 유저 격차가 무한 확대되지 않도록 */
export function milestoneBonus(points: number): number {
  return Math.min(points, MILESTONE_MAX_POINTS) * MILESTONE_PER_POINT;
}

export function rowToProfile(r: PlayerRow, codex: string[]): PlayerProfile {
  return {
    nick: r.nick,
    milestonePoints: r.milestone_points,
    episodesCleared: r.episodes_cleared,
    bestClearMs: r.best_clear_ms,
    avatars: [], // TODO(P3): 아바타 보유 테이블 연동
    codex,
    gems: r.gems ?? 0,
    scrolls: {
      mutate1: r.scroll_mutate1 ?? 0,
      mutate2: r.scroll_mutate2 ?? 0,
      protect: r.scroll_protect ?? 0,
    },
  };
}

// ── 조회 ──────────────────────────────────────

export function findPlayerByToken(token: string): PlayerRow | null {
  const row = getDb().prepare('SELECT * FROM players WHERE token = ?').get(token);
  return (row as PlayerRow | undefined) ?? null;
}

export function findPlayerByNick(nick: string): PlayerRow | null {
  const row = getDb().prepare('SELECT * FROM players WHERE nick = ?').get(nick);
  return (row as PlayerRow | undefined) ?? null;
}

export function getCodex(nick: string): string[] {
  const rows = getDb().prepare('SELECT archetype_id FROM codex WHERE nick = ?').all(nick) as Array<{
    archetype_id: string;
  }>;
  return rows.map((r) => r.archetype_id);
}

/**
 * 에피소드 클리어 기록 (난이도 해금의 원천).
 * - episodes_cleared 는 난이도 무관 +1 → 노말 해금 조건 (이지 클리어)
 * - best_clear_ms 는 **노말 이상**에서만 갱신 → 하드 해금 조건이
 *   "노말을 20분 내 클리어"(GDD §5.6)라서다. 이지 기록으로 하드가 열리면 안 된다.
 */
export function recordRunComplete(
  nick: string,
  episodeId: number,
  difficulty: 'easy' | 'normal' | 'hard',
  elapsedMs: number,
): { episodesCleared: number; bestClearMs: number | null } {
  const db = getDb();
  // 클리어 보상 — 상점의 유일한 수입원. 난이도가 곧 보상이다 (260807)
  const gems = difficulty === 'hard' ? 600 : difficulty === 'normal' ? 350 : 180;
  db.prepare(
    'UPDATE players SET episodes_cleared = episodes_cleared + 1, gems = gems + ? WHERE nick = ?',
  ).run(gems, nick);
  if (difficulty !== 'easy') {
    db.prepare(`
      UPDATE players SET best_clear_ms = ?
      WHERE nick = ? AND (best_clear_ms IS NULL OR best_clear_ms > ?)
    `).run(elapsedMs, nick, elapsedMs);
  }
  recordClearTime(clearTimeRankingKind(episodeId, difficulty), nick, elapsedMs);
  const row = db
    .prepare('SELECT episodes_cleared, best_clear_ms FROM players WHERE nick = ?')
    .get(nick) as { episodes_cleared: number; best_clear_ms: number | null } | undefined;
  return {
    episodesCleared: row?.episodes_cleared ?? 1,
    bestClearMs: row?.best_clear_ms ?? null,
  };
}

export function clearTimeRankingKind(
  episodeId: number,
  difficulty: 'easy' | 'normal' | 'hard',
): string {
  return `clear_time:${episodeId}:${difficulty}`;
}

export function touchPlayer(nick: string): void {
  getDb().prepare("UPDATE players SET last_seen_at = datetime('now') WHERE nick = ?").run(nick);
}

// ── 생성 ──────────────────────────────────────

/** 4자리 태그를 붙여 유일한 식별자를 만든다. "무성" → "무성#0412" */
function allocateNick(baseNick: string): { nick: string; tag: string } {
  const db = getDb();
  for (let attempt = 0; attempt < 40; attempt++) {
    const tag = String(randomInt(0, 10000)).padStart(4, '0');
    const nick = `${baseNick}#${tag}`;
    const hit = db.prepare('SELECT 1 FROM players WHERE nick = ?').get(nick);
    if (!hit) return { nick, tag };
  }
  // 40회 모두 충돌 — 사실상 불가능하지만 조용히 실패하지는 않는다
  throw new Error('NICK_EXHAUSTED');
}

export function createPlayer(baseNick: string): PlayerRow {
  const { nick, tag } = allocateNick(baseNick);
  const token = randomBytes(24).toString('hex');

  getDb()
    .prepare('INSERT INTO players (nick, base_nick, tag, token) VALUES (?, ?, ?, ?)')
    .run(nick, baseNick, tag, token);

  const row = findPlayerByNick(nick);
  if (!row) throw new Error('CREATE_FAILED');
  return row;
}
