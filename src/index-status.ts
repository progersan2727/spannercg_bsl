/**
 * Runtime index status for a local repository.
 *
 * Query processes must decide ready vs indexing without opening the graph
 * database: a bulk index can hold write locks, drop FTS triggers, and leave
 * `index_state=indexing`. The container entrypoint writes a per-repo status
 * file; a live `spannercg.lock` PID and a read-only metadata peek cover the
 * same decision when that file is absent.
 */

import * as fs from 'fs';
import * as path from 'path';
import { getCodeGraphDir, isInitialized } from './directory';

export type LocalRepoStatus = 'ready' | 'indexing' | 'pending' | 'failed';

const STATUS_VALUES = new Set<LocalRepoStatus>(['ready', 'indexing', 'pending', 'failed']);

export function indexStatusDir(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.SPANNERCG_INDEX_STATUS_DIR?.trim();
  return raw || '/tmp/spannercg-index-status';
}

export function writeIndexStatusFile(
  repoName: string,
  status: LocalRepoStatus,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const dir = indexStatusDir(env);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, repoName), `${status}\n`);
}

export function readIndexStatusFile(
  repoName: string,
  env: NodeJS.ProcessEnv = process.env,
): LocalRepoStatus | null {
  try {
    const raw = fs.readFileSync(path.join(indexStatusDir(env), repoName), 'utf8').trim();
    return STATUS_VALUES.has(raw as LocalRepoStatus) ? (raw as LocalRepoStatus) : null;
  } catch {
    return null;
  }
}

/** True when `.spannercg/spannercg.lock` names a process that is still alive. */
export function indexLockHolderAlive(projectRoot: string): boolean {
  const lockPath = path.join(getCodeGraphDir(projectRoot), 'spannercg.lock');
  try {
    if (!fs.existsSync(lockPath)) return false;
    const pid = parseInt(fs.readFileSync(lockPath, 'utf8').trim(), 10);
    if (!Number.isFinite(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readIndexMeta(projectRoot: string): { indexState: string | null; fileCount: number } | null {
  const dbPath = path.join(getCodeGraphDir(projectRoot), 'spannercg.db');
  if (!fs.existsSync(dbPath)) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (path: string, opts?: { readOnly?: boolean }) => {
        prepare(sql: string): { get(...params: unknown[]): unknown };
        close(): void;
      };
    };
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db.prepare('SELECT value FROM project_metadata WHERE key = ?').get('index_state') as
        | { value?: string }
        | undefined;
      let fileCount = 0;
      try {
        const files = db.prepare('SELECT COUNT(*) AS c FROM files').get() as { c?: number } | undefined;
        fileCount = Number(files?.c ?? 0);
      } catch {
        fileCount = 0;
      }
      return { indexState: row?.value ?? null, fileCount };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/** A complete on-disk index that queries can still read. */
export function hasQueryableIndex(projectRoot: string): boolean {
  if (!isInitialized(projectRoot)) return false;
  const meta = readIndexMeta(projectRoot);
  if (!meta) return false;
  if (meta.fileCount <= 0) return false;
  return meta.indexState !== 'indexing' && meta.indexState !== 'failed';
}

/**
 * Decide whether a repository can answer queries right now.
 *
 * A live indexer always wins over an old complete database file. An
 * interrupted `index_state=indexing` with no live writer is pending, not ready.
 */
export function detectLocalRepoStatus(
  projectRoot: string,
  repoName: string,
  env: NodeJS.ProcessEnv = process.env,
): LocalRepoStatus {
  if (indexLockHolderAlive(projectRoot)) return 'indexing';

  const fileStatus = readIndexStatusFile(repoName, env);
  if (fileStatus === 'indexing' || fileStatus === 'failed') {
    return fileStatus;
  }

  const meta = readIndexMeta(projectRoot);
  if (meta?.indexState === 'indexing') return 'pending';
  if (meta?.indexState === 'failed') return 'failed';

  // A queued reindex must not hide a complete previous index. The repo stays
  // ready until its own indexer starts and marks the status file indexing.
  if (hasQueryableIndex(projectRoot)) return 'ready';
  if (fileStatus === 'pending') return 'pending';
  if (fileStatus === 'ready') return 'ready';
  return 'pending';
}

export function localRepoIsQueryable(status: LocalRepoStatus): boolean {
  return status === 'ready';
}
