import type Database from 'better-sqlite3'
import type { Assessment, ChatMessage, FollowUp, Memory, Usage } from '@shared/types'
import type { Store } from './types'

type Db = Database.Database

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS assessments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pr_key TEXT NOT NULL, commit_sha TEXT NOT NULL, created_on TEXT NOT NULL, json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS assessments_pr ON assessments(pr_key, id);
CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pr_key TEXT NOT NULL, json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_pr ON chat(pr_key, id);
CREATE TABLE IF NOT EXISTS usage (date TEXT PRIMARY KEY, tokens INTEGER NOT NULL, usd REAL NOT NULL);
CREATE TABLE IF NOT EXISTS followups (id TEXT PRIMARY KEY, updated_on TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memories (id TEXT PRIMARY KEY, updated_on TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value BLOB NOT NULL);
`

/** SQLite-backed store (better-sqlite3). The Database constructor is injected so tests and main can share it. */
export class SqliteStore implements Store {
  private readonly db: Db

  constructor(DatabaseCtor: typeof Database, file: string) {
    this.db = new DatabaseCtor(file)
    this.db.pragma('journal_mode = WAL')
    this.db.exec(SCHEMA)
  }

  transaction<T>(write: () => T): T {
    return this.db.transaction(write)()
  }

  getJson<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
    return row ? (JSON.parse(row.value) as T) : undefined
  }
  setJson(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO kv(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value))
  }
  putAssessment(a: Assessment): void {
    this.db
      .prepare('INSERT INTO assessments(pr_key, commit_sha, created_on, json) VALUES(?, ?, ?, ?)')
      .run(a.prKey, a.commit, a.createdOn, JSON.stringify(a))
  }
  latestAssessment(prKey: string): Assessment | undefined {
    const row = this.db.prepare('SELECT json FROM assessments WHERE pr_key = ? ORDER BY id DESC LIMIT 1').get(prKey) as
      | { json: string }
      | undefined
    return row ? (JSON.parse(row.json) as Assessment) : undefined
  }
  latestAssessments(repoId: string): Assessment[] {
    // pr_key is "workspace/slug#id"; GLOB keeps "_" and "%" in slugs literal
    const pattern = `${repoId.replace(/[[\]*?]/g, '[$&]')}#*`
    const rows = this.db
      .prepare('SELECT a.json FROM assessments a WHERE a.pr_key GLOB ? AND a.id = (SELECT MAX(id) FROM assessments b WHERE b.pr_key = a.pr_key) ORDER BY a.created_on DESC')
      .all(pattern) as { json: string }[]
    return rows.map((r) => JSON.parse(r.json) as Assessment)
  }
  getChat(prKey: string): ChatMessage[] {
    const rows = this.db.prepare('SELECT json FROM chat WHERE pr_key = ? ORDER BY id').all(prKey) as { json: string }[]
    return rows.map((r) => JSON.parse(r.json) as ChatMessage)
  }
  appendChat(prKey: string, messages: ChatMessage[]): void {
    const stmt = this.db.prepare('INSERT INTO chat(pr_key, json) VALUES(?, ?)')
    this.db.transaction(() => {
      for (const m of messages) stmt.run(prKey, JSON.stringify(m))
    })()
  }
  listFollowUps(): FollowUp[] {
    const rows = this.db.prepare('SELECT json FROM followups ORDER BY updated_on DESC').all() as { json: string }[]
    return rows.map((r) => JSON.parse(r.json) as FollowUp)
  }
  putFollowUp(f: FollowUp): void {
    this.db
      .prepare('INSERT INTO followups(id, updated_on, json) VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_on = excluded.updated_on, json = excluded.json')
      .run(f.id, f.updatedOn, JSON.stringify(f))
  }
  listMemories(): Memory[] {
    const rows = this.db.prepare('SELECT json FROM memories ORDER BY updated_on DESC').all() as { json: string }[]
    return rows.map((r) => JSON.parse(r.json) as Memory)
  }
  putMemory(m: Memory): void {
    this.db
      .prepare('INSERT INTO memories(id, updated_on, json) VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_on = excluded.updated_on, json = excluded.json')
      .run(m.id, m.updatedOn, JSON.stringify(m))
  }
  deleteMemory(id: string): void {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
  }
  addUsage(date: string, tokens: number, usd: number): Usage {
    this.db
      .prepare(
        'INSERT INTO usage(date, tokens, usd) VALUES(?, ?, ?) ON CONFLICT(date) DO UPDATE SET tokens = tokens + excluded.tokens, usd = usd + excluded.usd'
      )
      .run(date, tokens, usd)
    return this.getUsage(date)
  }
  getUsage(date: string): Usage {
    const row = this.db.prepare('SELECT tokens, usd FROM usage WHERE date = ?').get(date) as
      | { tokens: number; usd: number }
      | undefined
    return { date, tokens: row?.tokens ?? 0, usd: row?.usd ?? 0 }
  }
  getSecret(name: string): Buffer | undefined {
    const row = this.db.prepare('SELECT value FROM secrets WHERE name = ?').get(name) as { value: Buffer } | undefined
    return row?.value
  }
  setSecret(name: string, value: Buffer | null): void {
    if (value) {
      this.db
        .prepare('INSERT INTO secrets(name, value) VALUES(?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value')
        .run(name, value)
    } else {
      this.db.prepare('DELETE FROM secrets WHERE name = ?').run(name)
    }
  }
  close(): void {
    this.db.close()
  }
}
