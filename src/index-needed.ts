/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Cheap start-up decision for a mounted repository.
 *
 * Docker recreates the container when a new bind is added. Existing indexes
 * live in each tree's `.spannercg/` directory, so a complete current index
 * does not need `sync` or `status` just because another repo appeared.
 */

import * as path from 'path';
import { getCodeGraphDir, isInitialized } from './directory';
import { EXTRACTION_VERSION } from './extraction/extraction-version';

export type IndexNeed = 'skip' | 'index' | 'reindex' | 'sync';

export interface IndexNeedResult {
  action: IndexNeed;
  reason: string;
}

function readMeta(dbPath: string): {
  indexState: string | null;
  extractionVersion: number | null;
  fileCount: number;
} | null {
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
      const meta = (key: string): string | null => {
        const row = db.prepare('SELECT value FROM project_metadata WHERE key = ?').get(key) as
          | { value?: string }
          | undefined;
        return row?.value ?? null;
      };
      const files = db.prepare('SELECT COUNT(*) AS c FROM files').get() as { c?: number } | undefined;
      const evRaw = meta('indexed_with_extraction_version');
      const parsed = evRaw != null ? parseInt(evRaw, 10) : NaN;
      return {
        indexState: meta('index_state'),
        extractionVersion: Number.isFinite(parsed) ? parsed : null,
        fileCount: Number(files?.c ?? 0),
      };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * Decide what container start should do with one repository.
 *
 * `refresh` restores the old start-up behaviour: sync an existing index so
 * file edits made while the container was down are picked up.
 */
export function decideIndexNeed(
  projectRoot: string,
  options: { refresh?: boolean } = {}
): IndexNeedResult {
  const root = path.resolve(projectRoot);
  if (!isInitialized(root)) {
    return { action: 'index', reason: 'no index database' };
  }

  const dbPath = path.join(getCodeGraphDir(root), 'spannercg.db');
  const meta = readMeta(dbPath);
  if (!meta) {
    return { action: 'reindex', reason: 'index database is unreadable' };
  }
  if (meta.fileCount <= 0) {
    return { action: 'reindex', reason: 'index database has no files' };
  }
  if (meta.indexState === 'indexing' || meta.indexState === 'failed' || meta.indexState === 'partial') {
    return { action: 'reindex', reason: `index_state=${meta.indexState}` };
  }
  if (meta.extractionVersion == null || meta.extractionVersion < EXTRACTION_VERSION) {
    return {
      action: 'reindex',
      reason: `extraction version ${meta.extractionVersion ?? 'missing'} < ${EXTRACTION_VERSION}`,
    };
  }
  if (options.refresh) {
    return { action: 'sync', reason: 'SPANNERCG_REFRESH=1' };
  }
  return { action: 'skip', reason: 'index is complete and current' };
}
