/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * `spannercg_callers` / callees / impact must honor `file` the same way
 * node/explore do: slash-normalize, case-insensitive, suffix/substring.
 * A hint that matches nothing is a scoped miss, not a dump of every namesake.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CodeGraph } from '../src';
import { ToolHandler } from '../src/mcp/tools';
import { initGrammars, loadAllGrammars } from '../src/extraction/grammars';

const FORM_MODULE = (catalog: string) =>
  `Catalogs/${catalog}/Forms/ФормаЭлемента/Ext/Form/Module.bsl`;

const TARGET_FILE = FORM_MODULE('ПодразделенияОрганизаций');

function formModuleSource(callerName: string): string {
  return [
    'Процедура Склонения(Команда)',
    'КонецПроцедуры',
    '',
    `Процедура ${callerName}()`,
    '\tСклонения(Неопределено);',
    'КонецПроцедуры',
    '',
  ].join('\n');
}

let tmpDir: string;
let cg: CodeGraph;
let handler: ToolHandler;

const text = async (tool: string, args: Record<string, unknown>): Promise<string> => {
  const res = await handler.execute(tool, args);
  expect(res.isError).toBeFalsy();
  return res.content?.[0]?.text ?? '';
};

beforeAll(async () => {
  await initGrammars();
  await loadAllGrammars();

  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-callers-file-'));
  const catalogs: Array<[string, string]> = [
    ['ПодразделенияОрганизаций', 'ОткрытьСклоненияПодразделения'],
    ['Организации', 'ОткрытьСклоненияОрганизации'],
    ['Сотрудники', 'ОткрытьСклоненияСотрудники'],
  ];
  for (const [catalog, caller] of catalogs) {
    const rel = FORM_MODULE(catalog);
    const full = path.join(tmpDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, formModuleSource(caller));
  }

  cg = CodeGraph.initSync(tmpDir);
  await cg.indexAll();
  handler = new ToolHandler(cg);
}, 120_000);

afterAll(async () => {
  cg?.destroy();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('callers/callees/impact file scope', () => {
  it('indexes the same-named form handlers in every catalog', async () => {
    const nodes = (await cg.getNodesByName('Склонения')).filter(
      (n) => n.language === 'bsl' && n.kind === 'function',
    );
    expect(nodes.length).toBeGreaterThanOrEqual(3);
  });

  it('callers: file hint narrows to one form module', async () => {
    const unscoped = await text('spannercg_callers', { symbol: 'Склонения' });
    expect(unscoped).toContain('distinct definitions');
    expect(unscoped).toContain('ОткрытьСклоненияОрганизации');
    expect(unscoped).toContain('ОткрытьСклоненияСотрудники');

    const out = await text('spannercg_callers', {
      symbol: 'Склонения',
      file: TARGET_FILE,
    });
    expect(out).toContain('ОткрытьСклоненияПодразделения');
    expect(out).not.toContain('ОткрытьСклоненияОрганизации');
    expect(out).not.toContain('ОткрытьСклоненияСотрудники');
    expect(out).not.toContain('distinct definitions');
    expect(out).not.toContain('Aggregated results');
    expect(out).not.toContain('Catalogs/Организации/');
    expect(out).not.toContain('Catalogs/Сотрудники/');
  });

  it('callers: backslash and substring file hints still narrow', async () => {
    const backslash = await text('spannercg_callers', {
      symbol: 'Склонения',
      file: TARGET_FILE.replace(/\//g, '\\'),
    });
    expect(backslash).toContain('ОткрытьСклоненияПодразделения');
    expect(backslash).not.toContain('ОткрытьСклоненияОрганизации');
    expect(backslash).not.toContain('distinct definitions');

    const substring = await text('spannercg_callers', {
      symbol: 'Склонения',
      file: 'ПодразделенияОрганизаций/Forms/ФормаЭлемента',
    });
    expect(substring).toContain('ОткрытьСклоненияПодразделения');
    expect(substring).not.toContain('ОткрытьСклоненияОрганизации');
    expect(substring).not.toContain('distinct definitions');
  });

  it('callers: unmatched file hint does not list every namesake', async () => {
    const missing = 'Catalogs/НетТакогоСправочника/Forms/ФормаЭлемента/Ext/Form/Module.bsl';
    const out = await text('spannercg_callers', { symbol: 'Склонения', file: missing });
    expect(out).toContain(`No definition of "Склонения" matches file "${missing}"`);
    expect(out).toContain(TARGET_FILE);
    expect(out).toContain(FORM_MODULE('Организации'));
    expect(out).not.toContain('distinct definitions');
    expect(out).not.toContain('showing all definitions');
    expect(out).not.toContain('ОткрытьСклоненияПодразделения');
    expect(out).not.toContain('ОткрытьСклоненияОрганизации');
    expect(out).not.toContain('Callers of Склонения');
  });

  it('callees and impact: file hint narrows, unmatched hint is a scoped miss', async () => {
    const callees = await text('spannercg_callees', { symbol: 'Склонения', file: TARGET_FILE });
    expect(callees).not.toContain('distinct definitions');
    expect(callees).not.toContain('Aggregated results');
    expect(callees).not.toContain('Catalogs/Организации/');

    const impact = await text('spannercg_impact', { symbol: 'Склонения', file: TARGET_FILE });
    expect(impact).not.toContain('distinct definitions');
    expect(impact).not.toContain('Aggregated results');
    expect(impact).not.toContain('Catalogs/Организации/');

    const missing = 'Catalogs/НетТакогоСправочника/Forms/ФормаЭлемента/Ext/Form/Module.bsl';
    const calleesMiss = await text('spannercg_callees', { symbol: 'Склонения', file: missing });
    expect(calleesMiss).toContain(`No definition of "Склонения" matches file "${missing}"`);
    expect(calleesMiss).not.toContain('distinct definitions');

    const impactMiss = await text('spannercg_impact', { symbol: 'Склонения', file: missing });
    expect(impactMiss).toContain(`No definition of "Склонения" matches file "${missing}"`);
    expect(impactMiss).not.toContain('distinct definitions');
  });
});
