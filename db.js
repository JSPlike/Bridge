import { DatabaseSync } from 'node:sqlite';

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      login_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      pw TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    -- 지인 관계. 항상 a < b 로 한 줄만 저장한다.
    CREATE TABLE IF NOT EXISTS connections (
      a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (a, b), CHECK (a < b)
    );
    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    -- kind=self: 회원 본인의 소개장 / kind=friend: 주선자가 올린 지인의 소개장
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('self','friend')),
      status TEXT NOT NULL CHECK (status IN ('pending','active','paused')),
      token TEXT UNIQUE,
      name TEXT NOT NULL, gender TEXT NOT NULL, birth_year INTEGER NOT NULL,
      area TEXT NOT NULL, job TEXT NOT NULL, intro TEXT NOT NULL,
      ideal TEXT NOT NULL, comment TEXT NOT NULL,
      contact TEXT NOT NULL DEFAULT '',
      photo BLOB, photo_type TEXT,
      consented_at INTEGER,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_self_card ON cards(owner_id) WHERE kind = 'self';
    -- asked: 주선자 확인 중 → offered: 상대 확인 중 → matched | declined | cancelled
    CREATE TABLE IF NOT EXISTS requests (
      id INTEGER PRIMARY KEY,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('asked','offered','matched','declined','cancelled')),
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_live_request ON requests(card_id, from_user)
      WHERE status <> 'cancelled';
  `);
  return db;
}
