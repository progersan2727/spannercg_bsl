/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Cheap explore/callers paths that used to fall through to a dump-wide
 * FTS survey and time out on a large 1C index.
 *
 * A lone form path must return the file symbol map. An exact attribute
 * name must resolve through getNodesByName and return quickly when the
 * field has no callers.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import CodeGraph from '../src/index';
import { ToolHandler } from '../src/mcp/tools';
import { initGrammars, loadAllGrammars } from '../src/extraction/grammars';

const FORM_PATH = 'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Ext/Form.xml';

const FORM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Form xmlns="http://v8.1c.ru/8.3/xcf/logform">
	<ChildItems>
		<UsualGroup name="ГруппаНаименование" id="397">
			<ChildItems>
				<InputField name="Наименование" id="3">
					<Events>
						<Event name="OnChange">НаименованиеПриИзменении</Event>
					</Events>
				</InputField>
				<Button name="Склонения" id="399">
					<Type>Hyperlink</Type>
					<CommandName>Form.Command.Склонения</CommandName>
				</Button>
			</ChildItems>
		</UsualGroup>
	</ChildItems>
	<Commands>
		<Command name="Склонения" id="10">
			<Action>Склонения</Action>
		</Command>
	</Commands>
</Form>`;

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
		</ChildObjects>
	</Catalog>
</MetaDataObject>`;

describe('cheap explore of a form path and callers of an unused field', () => {
  let testDir: string;
  let cg: CodeGraph;
  let handler: ToolHandler;

  beforeEach(async () => {
    await initGrammars();
    await loadAllGrammars();
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codegraph-cheap-file-'));
    const formFull = path.join(testDir, FORM_PATH);
    fs.mkdirSync(path.dirname(formFull), { recursive: true });
    fs.writeFileSync(formFull, FORM_XML);
    fs.mkdirSync(path.join(testDir, 'Catalogs'), { recursive: true });
    fs.writeFileSync(path.join(testDir, 'Catalogs', 'ПодразделенияОрганизаций.xml'), CATALOG_XML);
    fs.mkdirSync(path.join(testDir, 'CommonModules', 'Обмен', 'Ext'), { recursive: true });
    fs.writeFileSync(
      path.join(testDir, 'CommonModules', 'Обмен', 'Ext', 'Module.bsl'),
      ['Функция СокращенноеНаименование(Наименование)', '\tВозврат Наименование;', 'КонецФункции', ''].join('\n'),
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

  function forbidSearch(): () => number {
    let calls = 0;
    const originalSearch = cg.searchNodes.bind(cg);
    cg.searchNodes = async (query, options) => {
      calls += 1;
      return originalSearch(query, options);
    };
    const originalSurvey = cg.findRelevantContext.bind(cg);
    cg.findRelevantContext = async (query, options) => {
      calls += 1;
      return originalSurvey(query, options);
    };
    return () => calls;
  }

  it('indexes the form button as ::Item.Склонения', async () => {
    const nodes = await cg.getNodesInFile(FORM_PATH);
    expect(
      nodes.some(
        (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.Склонения',
      ),
    ).toBe(true);
  });

  it('auto explore of a form file path returns the form symbol map without an FTS survey', async () => {
    const searchCalls = forbidSearch();
    const started = Date.now();
    const text = await run('spannercg_explore', { query: FORM_PATH });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(searchCalls()).toBe(0);
    expect(text).toContain(FORM_PATH);
    expect(text).toContain('**Symbols**');
    expect(text).toContain('::Item.Склонения');
    expect(text).toContain('Button');
    expect(text).not.toContain('Found ');
    expect(text).not.toContain('(precise)');
  });

  it('mode=full of a lone form path still returns the file map without surveying the dump', async () => {
    const searchCalls = forbidSearch();
    const text = await run('spannercg_explore', { query: FORM_PATH, mode: 'full' });
    expect(searchCalls()).toBe(0);
    expect(text).toContain('::Item.Склонения');
    expect(text).toContain('Button');
    expect(text).not.toContain('Found ');
  });

  it('callers of a field with no callers returns quickly without FTS', async () => {
    const fields = (await cg.getNodesByName('Р_СокращенноеНаименование')).filter((n) => n.kind === 'field');
    expect(fields.length).toBeGreaterThanOrEqual(1);

    const searchCalls = forbidSearch();
    const started = Date.now();
    const text = await run('spannercg_callers', { symbol: 'Р_СокращенноеНаименование' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(searchCalls()).toBe(0);
    expect(text).toContain('No callers found for "Р_СокращенноеНаименование"');
    expect(text).not.toContain('СокращенноеНаименование(Наименование)');
  });
});
