/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Exact-name miss and scoped attribute lookup.
 *
 * A missing 1C identifier must return 0, not a fuzzy survey of neighboring
 * names. Asking for an attribute must not return a same-named BSL function.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import CodeGraph from '../src/index';
import { ToolHandler } from '../src/mcp/tools';
import { initGrammars, loadAllGrammars } from '../src/extraction/grammars';

const CATALOG_XML = `<?xml version="1.0" encoding="UTF-8"?>
<MetaDataObject xmlns="http://v8.1c.ru/8.3/MDClasses" xmlns:v8="http://v8.1c.ru/8.1/data/core">
	<Catalog uuid="a220310c-67c9-4f74-b7af-3fb6b9ad0176">
		<Properties>
			<Name>ПодразделенияОрганизаций</Name>
		</Properties>
		<ChildObjects>
			<Attribute uuid="c537650a-f18e-40f1-a815-0b9a0911d5ff">
				<Properties>
					<Name>Р_СокращенноеНаименование</Name>
					<Synonym>
						<v8:item>
							<v8:lang>ru</v8:lang>
							<v8:content>Сокращенное наименование</v8:content>
						</v8:item>
					</Synonym>
				</Properties>
			</Attribute>
			<Attribute uuid="fcb4b66b-9e5d-4136-9fff-8b7d4072ed22">
				<Properties>
					<Name>ОбособленноеПодразделение</Name>
				</Properties>
			</Attribute>
		</ChildObjects>
	</Catalog>
</MetaDataObject>`;

describe('exact miss and scoped attribute lookup', () => {
  let testDir: string;
  let cg: CodeGraph;
  let handler: ToolHandler;

  beforeEach(async () => {
    await initGrammars();
    await loadAllGrammars();
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codegraph-exact-miss-'));
    fs.mkdirSync(path.join(testDir, 'Catalogs'), { recursive: true });
    fs.mkdirSync(path.join(testDir, 'CommonModules', 'Обмен', 'Ext'), { recursive: true });
    fs.writeFileSync(path.join(testDir, 'Catalogs', 'ПодразделенияОрганизаций.xml'), CATALOG_XML);
    fs.writeFileSync(
      path.join(testDir, 'CommonModules', 'Обмен', 'Ext', 'Module.bsl'),
      [
        'Функция СокращенноеНаименование(Наименование)',
        '	Возврат Наименование;',
        'КонецФункции',
        '',
        'Процедура ФилиалПриИзменении()',
        'КонецПроцедуры',
        '',
      ].join('\n'),
    );

    cg = CodeGraph.initSync(testDir, {
      config: { include: ['**/*.xml', '**/*.bsl'], exclude: [] },
    });
    await cg.indexAll();
    handler = new ToolHandler(cg);
  });

  afterEach(() => {
    if (cg) cg.destroy();
    if (testDir && fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  async function run(tool: string, args: Record<string, unknown>): Promise<string> {
    const res = await handler.execute(tool, args);
    expect(res.isError).toBeFalsy();
    return res.content[0]!.text;
  }

  it('auto explore of a missing exact name returns 0, not a fuzzy survey', async () => {
    const text = await run('spannercg_explore', { query: 'Р_ЭтоФилиал' });
    expect(text).toContain('Exact matches for "Р_ЭтоФилиал": 0');
    expect(text).not.toContain('Found ');
    expect(text).not.toContain('ФилиалПриИзменении');
  });

  it('mode=full still surveys a missing name', async () => {
    const text = await run('spannercg_explore', { query: 'Р_ЭтоФилиал', mode: 'full' });
    expect(text).not.toContain('Exact matches for "Р_ЭтоФилиал": 0');
  });

  it('unscoped exact name reports the function, attribute zero, and synonym hit', async () => {
    const text = await run('spannercg_explore', { query: 'СокращенноеНаименование' });
    expect(text).toContain('(precise)');
    expect(text).toContain('Exact matches for "СокращенноеНаименование": 1');
    expect(text).toContain('field (attributes): 0');
    expect(text).toContain('function: 1');
    expect(text).toContain('СокращенноеНаименование');
    expect(text).toContain('Synonym matches (not the same name):');
    expect(text).toContain('Р_СокращенноеНаименование');
    expect(text).toContain('Синоним: Сокращенное наименование');
  });

  it('kind=attribute does not return a same-named BSL function', async () => {
    const text = await run('spannercg_explore', {
      query: 'СокращенноеНаименование',
      kind: 'attribute',
    });
    expect(text).toContain('Exact matches for "СокращенноеНаименование" with kind=field: 0');
    expect(text).toContain('Same name outside this scope');
    expect(text).toContain('function');
  });

  it('file scope finds the catalog attribute and misses a foreign file', async () => {
    const hit = await run('spannercg_explore', {
      query: 'Р_СокращенноеНаименование',
      kind: 'attribute',
      file: 'Catalogs/ПодразделенияОрганизаций.xml',
    });
    expect(hit).toContain('(precise)');
    expect(hit).toContain('Р_СокращенноеНаименование');
    expect(hit).toContain('Синоним: Сокращенное наименование');

    const miss = await run('spannercg_node', {
      symbol: 'СокращенноеНаименование',
      file: 'Catalogs/ПодразделенияОрганизаций.xml',
    });
    expect(miss).toContain('Exact matches for "СокращенноеНаименование"');
    expect(miss).toContain(': 0');
    expect(miss).toContain('Module.bsl');
  });

  it('qualified catalog attribute lookup resolves the dotted name', async () => {
    const text = await run('spannercg_explore', {
      query: 'Catalog.ПодразделенияОрганизаций.ОбособленноеПодразделение',
    });
    expect(text).toContain('ОбособленноеПодразделение');
    expect(text).toContain('Catalogs/ПодразделенияОрганизаций.xml');
  });
});
