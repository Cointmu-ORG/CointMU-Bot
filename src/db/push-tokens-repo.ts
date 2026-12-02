import type { Db } from './database.js';

/** Expo push tokens of mobile installs. */
export class PushTokensRepo {
  private readonly upsertStmt;
  private readonly listStmt;
  private readonly removeStmt;

  constructor(private readonly db: Db) {
    this.upsertStmt = db.prepare(
      `INSERT INTO push_tokens (token, created_at, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (token) DO UPDATE SET updated_at = excluded.updated_at`,
    );
    this.listStmt = db.prepare<[], { token: string }>(
      'SELECT token FROM push_tokens ORDER BY created_at ASC, token ASC',
    );
    this.removeStmt = db.prepare('DELETE FROM push_tokens WHERE token = ?');
  }

  register(token: string, now: number): void {
    this.upsertStmt.run(token, now, now);
  }

  list(): string[] {
    return this.listStmt.all().map((row) => row.token);
  }

  /** Returns how many were removed. */
  removeMany(tokens: readonly string[]): number {
    return this.db.transaction(() =>
      tokens.reduce((removed, token) => removed + this.removeStmt.run(token).changes, 0),
    )();
  }
}
