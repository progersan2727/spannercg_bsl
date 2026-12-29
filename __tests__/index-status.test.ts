import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { detectLocalRepoStatus, writeIndexStatusFile } from '../src/index-status';

describe('detectLocalRepoStatus', () => {
  const dirs: string[] = [];
  const originalStatusDir = process.env.SPANNERCG_INDEX_STATUS_DIR;

  afterEach(() => {
    if (originalStatusDir === undefined) delete process.env.SPANNERCG_INDEX_STATUS_DIR;
    else process.env.SPANNERCG_INDEX_STATUS_DIR = originalStatusDir;
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
    dirs.length = 0;
  });

  function tempRepo(name: string): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spannercg-index-status-'));
    dirs.push(root);
    const repo = path.join(root, name);
    fs.mkdirSync(repo);
    const statusDir = path.join(root, 'status');
    fs.mkdirSync(statusDir);
    process.env.SPANNERCG_INDEX_STATUS_DIR = statusDir;
    return repo;
  }

  function writeCompleteIndex(repo: string): void {
    const dir = path.join(repo, '.spannercg');
    fs.mkdirSync(dir, { recursive: true });
    const dbPath = path.join(dir, 'spannercg.db');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (path: string) => {
        exec(sql: string): void;
        prepare(sql: string): { run(...params: unknown[]): unknown };
        close(): void;
      };
    };
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE project_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    db.exec('CREATE TABLE files (path TEXT PRIMARY KEY)');
    db.prepare('INSERT INTO files (path) VALUES (?)').run('Module.bsl');
    db.prepare('INSERT INTO project_metadata (key, value, updated_at) VALUES (?, ?, ?)').run(
      'index_state',
      'complete',
      Date.now(),
    );
    db.close();
  }

  it('does not treat an old database file as ready while the status file says indexing', () => {
    const repo = tempRepo('zup');
    writeCompleteIndex(repo);
    writeIndexStatusFile('zup', 'indexing');
    expect(detectLocalRepoStatus(repo, 'zup')).toBe('indexing');
  });

  it('treats a live lock holder as indexing even when an old database exists', () => {
    const repo = tempRepo('zup');
    writeCompleteIndex(repo);
    fs.writeFileSync(path.join(repo, '.spannercg', 'spannercg.lock'), String(process.pid));
    expect(detectLocalRepoStatus(repo, 'zup')).toBe('indexing');
  });

  it('reports a complete unlocked index as ready', () => {
    const repo = tempRepo('lks');
    writeCompleteIndex(repo);
    expect(detectLocalRepoStatus(repo, 'lks')).toBe('ready');
  });

  it('keeps a complete previous index ready while a reindex is only queued', () => {
    const repo = tempRepo('lks');
    writeCompleteIndex(repo);
    writeIndexStatusFile('lks', 'pending');
    expect(detectLocalRepoStatus(repo, 'lks')).toBe('ready');
  });
});
