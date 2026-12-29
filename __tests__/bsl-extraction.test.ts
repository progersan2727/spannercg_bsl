/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CodeGraph } from '../src';
import { ToolHandler } from '../src/mcp/tools';
import { extractFromSource } from '../src/extraction/tree-sitter';
import {
  detectLanguage,
  getSupportedLanguages,
  initGrammars,
  isLanguageSupported,
  loadAllGrammars,
} from '../src/extraction/grammars';
import { describeBslModule, describeConfiguratorMetadata, describeForm } from '../src/extraction/bsl-path';

beforeAll(async () => {
  await initGrammars();
  await loadAllGrammars();
});

describe('1C language detection', () => {
  it('detects BSL, metadata, forms, and queries', () => {
    expect(detectLanguage('CommonModules/X/Module.bsl')).toBe('bsl');
    expect(detectLanguage('script.os')).toBe('bsl');
    expect(detectLanguage('Catalogs/X/X.mdo')).toBe('mdo');
    expect(detectLanguage('Catalogs/X/Forms/F/Form.form')).toBe('form');
    expect(detectLanguage('query.sdbl')).toBe('sdbl');
  });

  it('reports 1C languages as supported', () => {
    expect(isLanguageSupported('bsl')).toBe(true);
    expect(isLanguageSupported('mdo')).toBe(true);
    expect(isLanguageSupported('form')).toBe(true);
    expect(getSupportedLanguages()).toContain('bsl');
    expect(getSupportedLanguages()).toContain('mdo');
    expect(getSupportedLanguages()).toContain('form');
  });
});

describe('BSL path identity', () => {
  it('names common, manager, object, and form modules', () => {
    expect(describeBslModule('src/CommonModules/лксОбщегоНазначения/Module.bsl').moduleName).toBe(
      'лксОбщегоНазначения'
    );
    expect(describeBslModule('src/Catalogs/лксЗаявки/ManagerModule.bsl').aliases).toEqual(
      expect.arrayContaining(['Справочники.лксЗаявки', 'Catalogs.лксЗаявки'])
    );
    expect(describeBslModule('src/Catalogs/лксЗаявки/ObjectModule.bsl').moduleName).toBe(
      'Catalog.лксЗаявки'
    );
    expect(
      describeBslModule('src/Catalogs/лксЗаявки/Forms/ФормаЭлемента/Module.bsl').moduleName
    ).toBe('Catalog.лксЗаявки.Form.ФормаЭлемента');
    expect(describeForm('src/Catalogs/лксЗаявки/Forms/ФормаЭлемента/Form.form')).toBe(
      'Catalog.лксЗаявки.Form.ФормаЭлемента'
    );
    expect(
      describeForm('Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Ext/Form.xml')
    ).toBe('Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента');
    expect(
      describeConfiguratorMetadata('Catalogs/ПодразделенияОрганизаций.xml', 'ПодразделенияОрганизаций')
        .qualifiedName
    ).toBe('Catalog.ПодразделенияОрганизаций');
    expect(
      describeConfiguratorMetadata(
        'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента.xml',
        'ФормаЭлемента'
      ).qualifiedName
    ).toBe('Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента');
  });
});

describe('BSL extraction', () => {
  const src = `
&НаСервере
&ИзменениеИКонтроль("ПриСозданииНаСервере")
Процедура лксПриСозданииНаСервере(Отказ, СтандартнаяОбработка) Экспорт
	ВерсионированиеОбъектов.ПриСозданииНаСервере(ЭтотОбъект);
	ЗаполнитьДанныеФормыПоОрганизации();
	Справочники.лксЗаявки.НайтиПоКоду("1");
	Запрос = Новый Запрос;
	Запрос.Текст =
	"ВЫБРАТЬ
	|	Товар.Ссылка
	|ИЗ
	|	Справочник.Номенклатура КАК Товар";
КонецПроцедуры

Функция Служебная()
	Возврат 1;
КонецФункции
`;

  it('extracts exported procedures, calls, extensions, and query tables', () => {
    const result = extractFromSource(
      'Documents/ИзменениеУсловийОплатыОтпускаПоУходуЗаРебенком/Forms/ФормаДокумента/Module.bsl',
      src
    );
    const names = result.nodes.map((n) => n.qualifiedName);
    expect(names).toContain(
      'Document.ИзменениеУсловийОплатыОтпускаПоУходуЗаРебенком.Form.ФормаДокумента::лксПриСозданииНаСервере'
    );
    const exported = result.nodes.find((n) => n.name === 'лксПриСозданииНаСервере');
    expect(exported?.isExported).toBe(true);
    expect(exported?.decorators?.some((d) => d.includes('ИзменениеИКонтроль'))).toBe(true);

    const calls = result.unresolvedReferences.filter((r) => r.referenceKind === 'calls');
    expect(calls.map((c) => c.referenceName)).toEqual(
      expect.arrayContaining([
        'ВерсионированиеОбъектов::ПриСозданииНаСервере',
        'ЗаполнитьДанныеФормыПоОрганизации',
        'Справочники.лксЗаявки::НайтиПоКоду',
      ])
    );
    expect(calls.map((c) => c.referenceName)).not.toContain('ПриСозданииНаСервере');
    expect(calls.map((c) => c.referenceName)).not.toContain('НайтиПоКоду');

    const refs = result.unresolvedReferences.map((r) => r.referenceName);
    expect(refs).toContain('ПриСозданииНаСервере');
    expect(refs).toContain('Catalog.Номенклатура');
  });
});

describe('EDT metadata and forms', () => {
  it('extracts a catalog, attributes, and type refs', () => {
    const mdo = `<?xml version="1.0" encoding="UTF-8"?>
<mdclass:Catalog>
  <name>лксЗаявки</name>
  <defaultObjectForm>Catalog.лксЗаявки.Form.ФормаЭлемента</defaultObjectForm>
  <attributes uuid="1">
    <name>ПользовательЛК</name>
    <type>
      <types>CatalogRef.ФизическиеЛица</types>
    </type>
  </attributes>
  <tabularSections uuid="2">
    <name>Файлы</name>
    <attributes uuid="3">
      <name>ИмяЭлемента</name>
    </attributes>
  </tabularSections>
</mdclass:Catalog>`;
    const result = extractFromSource('Catalogs/лксЗаявки/лксЗаявки.mdo', mdo);
    expect(result.nodes.some((n) => n.qualifiedName === 'Catalog.лксЗаявки')).toBe(true);
    expect(result.nodes.some((n) => n.qualifiedName === 'Catalog.лксЗаявки.ПользовательЛК')).toBe(
      true
    );
    expect(result.nodes.some((n) => n.qualifiedName === 'Catalog.лксЗаявки.Файлы.ИмяЭлемента')).toBe(
      true
    );
    const refs = result.unresolvedReferences.map((r) => r.referenceName);
    expect(refs).toContain('Catalog.ФизическиеЛица');
    expect(refs).toContain('Catalog.лксЗаявки.Form.ФормаЭлемента');
  });

  it('extracts form event and command handlers', () => {
    const form = `<?xml version="1.0" encoding="UTF-8"?>
<form:Form>
  <handlers>
    <event>OnCreateAtServer</event>
    <name>ПриСозданииНаСервере</name>
  </handlers>
  <formCommands>
    <name>АктуализироватьСейчас</name>
    <action>
      <handler>
        <name>АктуализироватьСейчас</name>
      </handler>
    </action>
  </formCommands>
</form:Form>`;
    const result = extractFromSource(
      'InformationRegisters/лксОчередьАктуализацияИсполнителей/Forms/ListForm/Form.form',
      form
    );
    expect(
      result.nodes.some(
        (n) =>
          n.qualifiedName ===
          'InformationRegister.лксОчередьАктуализацияИсполнителей.Form.ListForm'
      )
    ).toBe(true);
    const refs = result.unresolvedReferences.map((r) => r.referenceName);
    expect(refs).toContain(
      'InformationRegister.лксОчередьАктуализацияИсполнителей.Form.ListForm::ПриСозданииНаСервере'
    );
    expect(refs).toContain(
      'InformationRegister.лксОчередьАктуализацияИсполнителей.Form.ListForm::АктуализироватьСейчас'
    );
  });

  it('extracts named EDT form items without colliding with command handlers', () => {
    const form = `<?xml version="1.0" encoding="UTF-8"?>
<form:Form>
  <items xsi:type="form:FormGroup">
    <name>ГруппаНаименование</name>
    <id>397</id>
    <items xsi:type="form:FormField">
      <name>Наименование</name>
      <id>3</id>
      <handlers>
        <event>OnChange</event>
        <name>НаименованиеПриИзменении</name>
      </handlers>
      <extendedTooltip>
        <name>НаименованиеExtendedTooltip</name>
        <id>173</id>
        <type>Label</type>
      </extendedTooltip>
      <contextMenu>
        <name>НаименованиеКонтекстноеМеню</name>
        <id>4</id>
      </contextMenu>
      <type>InputField</type>
    </items>
    <items xsi:type="form:Button">
      <name>Склонения</name>
      <id>399</id>
      <extendedTooltip>
        <name>СклоненияРасширеннаяПодсказка</name>
        <id>400</id>
        <type>Label</type>
      </extendedTooltip>
      <type>Hyperlink</type>
      <commandName>Form.Command.Склонения</commandName>
    </items>
    <extendedTooltip>
      <name>ГруппаНаименованиеРасширеннаяПодсказка</name>
      <id>398</id>
    </extendedTooltip>
    <type>UsualGroup</type>
  </items>
  <formCommands>
    <name>Склонения</name>
    <action>
      <handler>
        <name>Склонения</name>
      </handler>
    </action>
  </formCommands>
</form:Form>`;
    const file = 'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Form.form';
    const result = extractFromSource(file, form);
    const formNode = result.nodes.find(
      (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента'
    );
    const field = result.nodes.find(
      (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.Наименование'
    );
    const button = result.nodes.find(
      (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.Склонения'
    );
    const group = result.nodes.find(
      (n) =>
        n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.ГруппаНаименование'
    );
    const handler = result.nodes.find(
      (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Склонения'
    );

    expect(field?.kind).toBe('field');
    expect(field?.name).toBe('Наименование');
    expect(field?.signature).toBe('InputField');
    expect(field?.startLine).toBe(form.split('\n').findIndex((l) => l.includes('form:FormField')) + 1);
    expect(button?.kind).toBe('field');
    expect(button?.signature).toBe('Button');
    expect(button?.startLine).toBe(form.split('\n').findIndex((l) => l.includes('form:Button')) + 1);
    expect(group?.signature).toBe('UsualGroup');
    expect(handler?.kind).toBe('function');
    expect(result.nodes.some((n) => n.name === 'НаименованиеExtendedTooltip')).toBe(false);
    expect(result.nodes.some((n) => n.name === 'СклоненияРасширеннаяПодсказка')).toBe(false);
    expect(result.nodes.some((n) => n.name === 'НаименованиеКонтекстноеМеню')).toBe(false);
    expect(
      result.edges.some((e) => e.source === formNode?.id && e.target === field?.id && e.kind === 'contains')
    ).toBe(true);
    expect(
      result.edges.some((e) => e.source === formNode?.id && e.target === button?.id && e.kind === 'contains')
    ).toBe(true);

    const changeHandler = result.nodes.find(
      (n) =>
        n.qualifiedName ===
        'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::НаименованиеПриИзменении'
    );
    expect(
      result.edges.some((e) => e.source === button?.id && e.target === handler?.id && e.kind === 'calls')
    ).toBe(true);
    expect(
      result.edges.some(
        (e) => e.source === field?.id && e.target === changeHandler?.id && e.kind === 'calls'
      )
    ).toBe(true);
    const handlerCall = result.unresolvedReferences.find(
      (r) =>
        r.fromNodeId === handler?.id &&
        r.referenceName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Склонения'
    );
    expect(handlerCall?.referenceKind).toBe('calls');
  });
});

describe('Configurator metadata and forms', () => {
  it('extracts a catalog, attributes, tabular sections, and type refs', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<MetaDataObject xmlns="http://v8.1c.ru/8.3/MDClasses" xmlns:cfg="http://v8.1c.ru/8.1/data/enterprise/current-config" xmlns:v8="http://v8.1c.ru/8.1/data/core">
	<Catalog uuid="a220310c-67c9-4f74-b7af-3fb6b9ad0176">
		<InternalInfo>
			<xr:GeneratedType name="CatalogRef.ПодразделенияОрганизаций" category="Ref"/>
		</InternalInfo>
		<Properties>
			<Name>ПодразделенияОрганизаций</Name>
			<DefaultObjectForm>Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента</DefaultObjectForm>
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
					<Type>
						<v8:Type>xs:string</v8:Type>
					</Type>
				</Properties>
			</Attribute>
			<Attribute uuid="3efa11a4-787e-496a-88ef-a3dff16373dc">
				<Properties>
					<Name>Владелец</Name>
					<Type>
						<v8:Type>cfg:CatalogRef.Организации</v8:Type>
					</Type>
				</Properties>
			</Attribute>
			<TabularSection uuid="4b8dbace-beda-4010-a052-35efb8c8ecd4">
				<Properties>
					<Name>ДополнительныеРеквизиты</Name>
				</Properties>
				<ChildObjects>
					<Attribute uuid="bbcc3af2-ed68-433b-aae4-118ac632c957">
						<Properties>
							<Name>Свойство</Name>
						</Properties>
					</Attribute>
				</ChildObjects>
			</TabularSection>
			<Form>ФормаЭлемента</Form>
		</ChildObjects>
	</Catalog>
</MetaDataObject>`;
    const result = extractFromSource('Catalogs/ПодразделенияОрганизаций.xml', xml);
    const names = result.nodes.map((n) => n.qualifiedName);
    expect(names).toContain('Catalog.ПодразделенияОрганизаций');
    expect(names).toContain('Catalog.ПодразделенияОрганизаций.Р_СокращенноеНаименование');
    expect(
      result.nodes.find((n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Р_СокращенноеНаименование')
        ?.docstring,
    ).toBe('Синоним: Сокращенное наименование');
    expect(names).toContain('Catalog.ПодразделенияОрганизаций.ДополнительныеРеквизиты');
    expect(names).toContain('Catalog.ПодразделенияОрганизаций.ДополнительныеРеквизиты.Свойство');
    expect(names).not.toContain('Catalog.ПодразделенияОрганизаций.Свойство');
    const refs = result.unresolvedReferences.map((r) => r.referenceName);
    expect(refs).toContain('Catalog.Организации');
    expect(refs).toContain('Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента');
  });

  it('extracts Configurator form event and command handlers', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Form xmlns="http://v8.1c.ru/8.3/xcf/logform">
	<Events>
		<Event name="OnCreateAtServer">ПриСозданииНаСервере</Event>
	</Events>
	<Commands>
		<Command name="КомандаЗаписать" id="1">
			<Action>КомандаЗаписать</Action>
		</Command>
	</Commands>
</Form>`;
    const result = extractFromSource(
      'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Ext/Form.xml',
      xml
    );
    expect(
      result.nodes.some(
        (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента'
      )
    ).toBe(true);
    const refs = result.unresolvedReferences.map((r) => r.referenceName);
    expect(refs).toContain(
      'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::ПриСозданииНаСервере'
    );
    expect(refs).toContain(
      'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::КомандаЗаписать'
    );
  });

  it('extracts named Configurator form items without colliding with command handlers', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Form xmlns="http://v8.1c.ru/8.3/xcf/logform">
	<ChildItems>
		<UsualGroup name="ГруппаНаименование" id="397">
			<ExtendedTooltip name="ГруппаНаименованиеРасширеннаяПодсказка" id="398"/>
			<ChildItems>
				<InputField name="Наименование" id="3">
					<ContextMenu name="НаименованиеКонтекстноеМеню" id="4"/>
					<ExtendedTooltip name="НаименованиеExtendedTooltip" id="173"/>
					<Events>
						<Event name="OnChange">НаименованиеПриИзменении</Event>
					</Events>
				</InputField>
				<Button name="Склонения" id="399">
					<Type>Hyperlink</Type>
					<CommandName>Form.Command.Склонения</CommandName>
					<ExtendedTooltip name="СклоненияРасширеннаяПодсказка" id="400"/>
				</Button>
				<CheckBoxField name="Сформировано" id="46"/>
				<LabelField name="НаименованиеОрганаФСГС" id="438"/>
				<RadioButtonField name="ВидМестаВыплатыЗарплатыКакВсем" id="71"/>
				<Table name="МестаВыплатыЗарплатыДетализация" id="542"/>
			</ChildItems>
		</UsualGroup>
	</ChildItems>
	<Commands>
		<Command name="Склонения" id="10">
			<Action>Склонения</Action>
		</Command>
	</Commands>
</Form>`;
    const result = extractFromSource(
      'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Ext/Form.xml',
      xml
    );
    const formNode = result.nodes.find(
      (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента'
    );
    const field = result.nodes.find(
      (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.Наименование'
    );
    const button = result.nodes.find(
      (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.Склонения'
    );
    const handler = result.nodes.find(
      (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Склонения'
    );
    const lines = xml.split('\n');

    expect(field?.kind).toBe('field');
    expect(field?.name).toBe('Наименование');
    expect(field?.signature).toBe('InputField');
    expect(field?.startLine).toBe(lines.findIndex((l) => l.includes('<InputField name="Наименование"')) + 1);
    expect(button?.kind).toBe('field');
    expect(button?.signature).toBe('Button');
    expect(button?.startLine).toBe(lines.findIndex((l) => l.includes('<Button name="Склонения"')) + 1);
    expect(
      result.nodes.find(
        (n) =>
          n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.ГруппаНаименование'
      )?.signature
    ).toBe('UsualGroup');
    expect(
      result.nodes.find(
        (n) => n.qualifiedName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.Сформировано'
      )?.signature
    ).toBe('CheckBoxField');
    expect(
      result.nodes.find(
        (n) =>
          n.qualifiedName ===
          'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.НаименованиеОрганаФСГС'
      )?.signature
    ).toBe('LabelField');
    expect(
      result.nodes.find(
        (n) =>
          n.qualifiedName ===
          'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.ВидМестаВыплатыЗарплатыКакВсем'
      )?.signature
    ).toBe('RadioButtonField');
    expect(
      result.nodes.find(
        (n) =>
          n.qualifiedName ===
          'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.МестаВыплатыЗарплатыДетализация'
      )?.signature
    ).toBe('Table');
    expect(handler?.kind).toBe('function');
    expect(result.nodes.some((n) => n.name === 'НаименованиеExtendedTooltip')).toBe(false);
    expect(result.nodes.some((n) => n.name === 'СклоненияРасширеннаяПодсказка')).toBe(false);
    expect(result.nodes.some((n) => n.name === 'НаименованиеКонтекстноеМеню')).toBe(false);
    expect(
      result.edges.some((e) => e.source === formNode?.id && e.target === field?.id && e.kind === 'contains')
    ).toBe(true);
    expect(
      result.edges.some((e) => e.source === formNode?.id && e.target === button?.id && e.kind === 'contains')
    ).toBe(true);

    const changeHandler = result.nodes.find(
      (n) =>
        n.qualifiedName ===
        'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::НаименованиеПриИзменении'
    );
    expect(
      result.edges.some((e) => e.source === button?.id && e.target === handler?.id && e.kind === 'calls')
    ).toBe(true);
    expect(
      result.edges.some(
        (e) => e.source === field?.id && e.target === changeHandler?.id && e.kind === 'calls'
      )
    ).toBe(true);
    const handlerCall = result.unresolvedReferences.find(
      (r) =>
        r.fromNodeId === handler?.id &&
        r.referenceName === 'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Склонения'
    );
    expect(handlerCall?.referenceKind).toBe('calls');
  });

  it('leaves dumpinfo and ordinary XML without 1C symbols', () => {
    const dump = `<?xml version="1.0" encoding="UTF-8"?>
<ConfigDumpInfo xmlns="http://v8.1c.ru/8.3/xcf/dumpinfo">
	<ConfigVersions>
		<Metadata name="Catalog.ПодразделенияОрганизаций" id="1"/>
	</ConfigVersions>
</ConfigDumpInfo>`;
    const result = extractFromSource('ConfigDumpInfo.xml', dump);
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0]?.kind).toBe('file');
  });
});

describe('Form handler resolution to Module.bsl', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
    dirs.length = 0;
  });

  async function indexFormProject(files: Record<string, string>): Promise<CodeGraph> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spannercg-form-handlers-'));
    dirs.push(root);
    for (const [rel, contents] of Object.entries(files)) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, contents);
    }
    const cg = CodeGraph.initSync(root);
    await cg.indexAll();
    return cg;
  }

  it('lets callers of the BSL command handler see the form command', async () => {
    const cg = await indexFormProject({
      'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Ext/Form.xml': `<?xml version="1.0" encoding="UTF-8"?>
<Form xmlns="http://v8.1c.ru/8.3/xcf/logform">
	<ChildItems>
		<InputField name="Наименование" id="3">
			<Events>
				<Event name="OnChange">НаименованиеПриИзменении</Event>
			</Events>
		</InputField>
		<Button name="Склонения" id="399">
			<CommandName>Form.Command.Склонения</CommandName>
		</Button>
	</ChildItems>
	<Commands>
		<Command name="Склонения" id="10">
			<Action>Склонения</Action>
		</Command>
	</Commands>
</Form>`,
      'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Ext/Form/Module.bsl': `
Процедура Склонения(Команда)
КонецПроцедуры

Процедура НаименованиеПриИзменении(Элемент)
КонецПроцедуры
`,
    });
    try {
      const bslHandler = (await cg.getNodesByName('Склонения')).find(
        (n) => n.language === 'bsl' && n.kind === 'function'
      );
      expect(bslHandler).toBeTruthy();
      const callers = await cg.getCallers(bslHandler!.id);
      expect(
        callers.some(
          (c) =>
            c.node.language === 'form' &&
            c.node.name === 'Склонения' &&
            c.node.kind === 'function'
        )
      ).toBe(true);

      const formHandler = (await cg.getNodesByName('Склонения')).find(
        (n) => n.language === 'form' && n.kind === 'function'
      );
      const formCallers = await cg.getCallers(formHandler!.id);
      expect(formCallers.some((c) => c.node.name === 'Склонения' && c.node.kind === 'field')).toBe(
        true
      );

      const changeHandler = (await cg.getNodesByName('НаименованиеПриИзменении')).find(
        (n) => n.language === 'bsl' && n.kind === 'function'
      );
      const changeCallers = await cg.getCallers(changeHandler!.id);
      expect(
        changeCallers.some((c) => c.node.language === 'form' && c.node.name === 'НаименованиеПриИзменении')
      ).toBe(true);
    } finally {
      cg.close();
    }
  });

  it('resolves EDT form command handlers to the sibling Module.bsl procedure', async () => {
    const cg = await indexFormProject({
      'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Form.form': `<?xml version="1.0" encoding="UTF-8"?>
<form:Form>
  <items xsi:type="form:FormField">
    <name>Наименование</name>
    <handlers>
      <event>OnChange</event>
      <name>НаименованиеПриИзменении</name>
    </handlers>
    <type>InputField</type>
  </items>
  <items xsi:type="form:Button">
    <name>Склонения</name>
    <type>Hyperlink</type>
    <commandName>Form.Command.Склонения</commandName>
  </items>
  <formCommands>
    <name>Склонения</name>
    <action>
      <handler>
        <name>Склонения</name>
      </handler>
    </action>
  </formCommands>
</form:Form>`,
      'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Module.bsl': `
Процедура Склонения(Команда)
КонецПроцедуры

Процедура НаименованиеПриИзменении(Элемент)
КонецПроцедуры
`,
    });
    try {
      const bslHandler = (await cg.getNodesByName('Склонения')).find(
        (n) => n.language === 'bsl' && n.kind === 'function'
      );
      expect(bslHandler).toBeTruthy();
      const callers = await cg.getCallers(bslHandler!.id);
      expect(
        callers.some(
          (c) =>
            c.node.language === 'form' &&
            c.node.name === 'Склонения' &&
            c.node.kind === 'function'
        )
      ).toBe(true);
    } finally {
      cg.close();
    }
  });

  it('includes the form command handler and button in impact of the BSL handler', async () => {
    const cg = await indexFormProject({
      'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Ext/Form.xml': `<?xml version="1.0" encoding="UTF-8"?>
<Form xmlns="http://v8.1c.ru/8.3/xcf/logform">
	<ChildItems>
		<InputField name="Наименование" id="3">
			<Events>
				<Event name="OnChange">НаименованиеПриИзменении</Event>
			</Events>
		</InputField>
		<Button name="Склонения" id="399">
			<CommandName>Form.Command.Склонения</CommandName>
		</Button>
	</ChildItems>
	<Commands>
		<Command name="Склонения" id="10">
			<Action>Склонения</Action>
		</Command>
	</Commands>
</Form>`,
      'Catalogs/ПодразделенияОрганизаций/Forms/ФормаЭлемента/Ext/Form/Module.bsl': `
Процедура Склонения(Команда)
КонецПроцедуры

Процедура НаименованиеПриИзменении(Элемент)
КонецПроцедуры

Процедура ДругаяКоманда(Команда)
КонецПроцедуры
`,
    });
    try {
      const bslHandler = (await cg.getNodesByName('Склонения')).find(
        (n) => n.language === 'bsl' && n.kind === 'function'
      );
      const formHandler = (await cg.getNodesByName('Склонения')).find(
        (n) => n.language === 'form' && n.kind === 'function'
      );
      const button = (await cg.getNodesByName('Склонения')).find(
        (n) =>
          n.kind === 'field' &&
          n.qualifiedName ===
            'Catalog.ПодразделенияОрганизаций.Form.ФормаЭлемента::Item.Склонения'
      );
      const unrelated = (await cg.getNodesByName('ДругаяКоманда')).find(
        (n) => n.language === 'bsl' && n.kind === 'function'
      );
      const changeHandler = (await cg.getNodesByName('НаименованиеПриИзменении')).find(
        (n) => n.language === 'bsl' && n.kind === 'function'
      );
      expect(bslHandler).toBeTruthy();
      expect(formHandler).toBeTruthy();
      expect(button).toBeTruthy();
      expect(unrelated).toBeTruthy();
      expect(changeHandler).toBeTruthy();

      const bslImpact = await cg.getImpactRadius(bslHandler!.id, 2);
      const bslImpactNames = [...bslImpact.nodes.values()].map((n) => n.qualifiedName);
      expect(bslImpact.nodes.has(formHandler!.id)).toBe(true);
      expect(bslImpact.nodes.has(button!.id)).toBe(true);
      expect(bslImpact.nodes.has(unrelated!.id)).toBe(false);
      expect(bslImpact.nodes.has(changeHandler!.id)).toBe(false);

      const formImpact = await cg.getImpactRadius(formHandler!.id, 2);
      expect(formImpact.nodes.has(button!.id)).toBe(true);
      expect(formImpact.nodes.has(unrelated!.id)).toBe(false);

      const buttonImpact = await cg.getImpactRadius(button!.id, 2);
      expect(buttonImpact.nodes.has(formHandler!.id)).toBe(true);
      expect(buttonImpact.nodes.has(unrelated!.id)).toBe(false);
      expect(buttonImpact.nodes.has(changeHandler!.id)).toBe(false);

      const mcp = new ToolHandler(cg);
      const mcpOut = await mcp.execute('spannercg_impact', {
        symbol: bslHandler!.qualifiedName,
        file: 'Module.bsl',
        depth: 2,
      });
      const mcpText = mcpOut.content[0]?.text ?? '';
      expect(mcpOut.isError).toBeFalsy();
      expect(
        mcpText.includes('::Item.Склонения') ||
          mcpText.includes(`${button!.name}:${button!.startLine}`)
      ).toBe(true);
      expect(bslImpactNames).toEqual(
        expect.arrayContaining([
          bslHandler!.qualifiedName,
          formHandler!.qualifiedName,
          button!.qualifiedName,
        ])
      );

      const mcpButton = await mcp.execute('spannercg_impact', {
        symbol: button!.qualifiedName,
        depth: 2,
      });
      const mcpButtonText = mcpButton.content[0]?.text ?? '';
      expect(mcpButton.isError).toBeFalsy();
      expect(mcpButtonText.includes(`${formHandler!.name}:${formHandler!.startLine}`)).toBe(true);
    } finally {
      cg.close();
    }
  });
});
