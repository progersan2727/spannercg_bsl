/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { decideIndexNeed } from '../src/index-needed';
import { EXTRACTION_VERSION } from '../src/extraction/extraction-version';

describe('decideIndexNeed', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
    dirs.length = 0;
  });

  function tempRepo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spannercg-index-needed-'));
    dirs.push(dir);
    return dir;
  }

  function writeIndex(
    root: string,
    meta: { indexState?: string; extractionVersion?: number | null; files?: number }
  ): void {
    const dir = path.join(root, '.spannercg');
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
      CREATE TABLE files (path TEXT PRIMARY KEY);
    `);
    const put = db.prepare(
      'INSERT INTO project_metadata (key, value, updated_at) VALUES (?, ?, ?)'
    );
    if (meta.indexState) put.run('index_state', meta.indexState, Date.now());
    if (meta.extractionVersion != null) {
      put.run('indexed_with_extraction_version', String(meta.extractionVersion), Date.now());
    }
    const files = meta.files ?? 1;
    const insertFile = db.prepare('INSERT INTO files (path) VALUES (?)');
    for (let i = 0; i < files; i++) insertFile.run(`f${i}.bsl`);
    db.close();
  }

  it('asks to index a repository with no database', () => {
    expect(decideIndexNeed(tempRepo()).action).toBe('index');
  });

  it('skips a complete current index', () => {
    const root = tempRepo();
    writeIndex(root, { indexState: 'complete', extractionVersion: EXTRACTION_VERSION });
    expect(decideIndexNeed(root).action).toBe('skip');
  });

  it('reindexes when extraction is stale', () => {
    const root = tempRepo();
    writeIndex(root, { indexState: 'complete', extractionVersion: EXTRACTION_VERSION - 1 });
    expect(decideIndexNeed(root).action).toBe('reindex');
  });

  it('reindexes an interrupted index', () => {
    const root = tempRepo();
    writeIndex(root, { indexState: 'indexing', extractionVersion: EXTRACTION_VERSION });
    expect(decideIndexNeed(root).action).toBe('reindex');
  });

  it('syncs a complete index when refresh is requested', () => {
    const root = tempRepo();
    writeIndex(root, { indexState: 'complete', extractionVersion: EXTRACTION_VERSION });
    expect(decideIndexNeed(root, { refresh: true }).action).toBe('sync');
  });
});
