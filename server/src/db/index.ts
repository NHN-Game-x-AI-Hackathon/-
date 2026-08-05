import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * DB 커넥션. 소유: P2
 *
 * node:sqlite (Node 24 내장) — 네이티브 빌드 없음.
 * 스키마는 여기 인라인한다. esbuild가 단일 파일로 번들하므로
 * 런타임에 .sql 파일을 읽으면 배포가 깨진다.
 * 설계 근거는 개발문서/03_데이터모델.md §5.
 */

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS players (
  nick             TEXT PRIMARY KEY,
  base_nick        TEXT NOT NULL,
  tag              TEXT NOT NULL,
  token            TEXT NOT NULL UNIQUE,
  milestone_points INTEGER NOT NULL DEFAULT 0,
  episodes_cleared INTEGER NOT NULL DEFAULT 0,
  best_clear_ms    INTEGER,
  forge_count      INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_players_token ON players(token);
CREATE INDEX IF NOT EXISTS idx_players_base  ON players(base_nick);

CREATE TABLE IF NOT EXISTS archetypes (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL UNIQUE,
  kind                   TEXT NOT NULL,
  weapon_class           TEXT,
  armor_slot             TEXT,
  base_tier              TEXT NOT NULL,
  options                TEXT NOT NULL DEFAULT '[]',
  visual                 TEXT NOT NULL,
  flavor_ko              TEXT NOT NULL DEFAULT '',
  first_maker            TEXT,
  first_made_at          TEXT,
  used_as_material_count INTEGER NOT NULL DEFAULT 0,
  source                 TEXT NOT NULL,
  created_at             TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_arc_maker ON archetypes(first_maker);
CREATE INDEX IF NOT EXISTS idx_arc_kind  ON archetypes(kind, base_tier);

CREATE TABLE IF NOT EXISTS recipes (
  recipe_key       TEXT PRIMARY KEY,
  verdict          TEXT NOT NULL,
  result_archetype TEXT REFERENCES archetypes(id),
  reason_ko        TEXT,
  source           TEXT NOT NULL,
  first_maker      TEXT,
  first_made_at    TEXT,
  hit_count        INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rec_undiscovered ON recipes(first_maker);

CREATE TABLE IF NOT EXISTS codex (
  nick         TEXT NOT NULL REFERENCES players(nick),
  archetype_id TEXT NOT NULL REFERENCES archetypes(id),
  found_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (nick, archetype_id)
);

-- 개인 레시피 발견 (260805 결정 1). codex 는 "원형을 가져봤다", 여기는 "이 조합을
-- 내가 확인했다" — 같은 원형이 여러 레시피에서 나올 수 있어 별도 테이블이 필요하다.
-- 성립하지 않는 조합(nonsense)을 확인한 것도 발견이다 — 미리보기가 그걸 보여줘야 한다.
CREATE TABLE IF NOT EXISTS recipe_discoveries (
  nick       TEXT NOT NULL REFERENCES players(nick),
  recipe_key TEXT NOT NULL,
  found_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (nick, recipe_key)
);

CREATE TABLE IF NOT EXISTS rankings (
  kind       TEXT NOT NULL,
  nick       TEXT NOT NULL,
  score      REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, nick)
);
CREATE INDEX IF NOT EXISTS idx_rank ON rankings(kind, score);
`;

let instance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (instance) return instance;

  const path = process.env.DB_PATH ?? './data/game.db';
  mkdirSync(dirname(path), { recursive: true });

  instance = new DatabaseSync(path);
  instance.exec(SCHEMA);
  return instance;
}

export function closeDb(): void {
  instance?.close();
  instance = null;
}
