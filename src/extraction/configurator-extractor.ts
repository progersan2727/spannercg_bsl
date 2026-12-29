/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { Edge, ExtractionResult, Node, UnresolvedReference } from '../types';
import { generateNodeId } from './tree-sitter-helpers';
import {
  describeConfiguratorMetadata,
  describeForm,
  edtRefToMetadata,
} from './bsl-path';
import { configuratorSynonym, synonymDocstring } from './metadata-synonym';
import {
  collectConfiguratorFormCommands,
  collectConfiguratorFormItems,
  formCommandActions,
  formItemHandlerLinks,
  formItemQualifiedName,
} from './form-items';

/**
 * 1C Configurator dump extractor.
 *
 * Hierarchical XML dumps (`Catalogs/Name.xml`, `.../Ext/Form.xml`) use
 * `MetaDataObject` / MDClasses and logform markup. EDT extractors look for
 * `.mdo` / `Form.form`, so these files need their own pass. Generic XML
 * (MyBatis, dumpinfo, spreadsheet templates) stays on the MyBatis path.
 */

const MD_CLASSES_NS = 'http://v8.1c.ru/8.3/MDClasses';
const LOGFORM_NS = 'http://v8.1c.ru/8.3/xcf/logform';

export function isConfiguratorMetadataXml(source: string): boolean {
  const head = source.slice(0, 4096);
  return /<MetaDataObject[\s>]/.test(head) && head.includes(MD_CLASSES_NS);
}

export function isConfiguratorFormXml(filePath: string, source: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  if (!/(^|\/)Form\.xml$/i.test(normalized)) return false;
  const head = source.slice(0, 4096);
  return /<Form[\s>]/.test(head) && (head.includes(LOGFORM_NS) || head.includes('logform'));
}

function stripBom(source: string): string {
  return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
}

function memberName(body: string): string | null {
  return /<Name>([^<]+)<\/Name>/.exec(body)?.[1]?.trim() || null;
}

function collectRanges(source: string, tag: string): Array<{ start: number; end: number; body: string }> {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'g');
  const out: Array<{ start: number; end: number; body: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    out.push({ start: m.index, end: m.index + m[0].length, body: m[1] ?? '' });
  }
  return out;
}

function insideRanges(index: number, ranges: Array<{ start: number; end: number }>): boolean {
  return ranges.some((r) => index >= r.start && index < r.end);
}

export class ConfiguratorMetadataExtractor {
  private filePath: string;
  private source: string;
  private nodes: Node[] = [];
  private edges: Edge[] = [];
  private unresolvedReferences: UnresolvedReference[] = [];

  constructor(filePath: string, source: string) {
    this.filePath = filePath.replace(/\\/g, '/');
    this.source = stripBom(source);
  }

  extract(): ExtractionResult {
    const startTime = Date.now();
    const fileNode = this.createFileNode();
    const objectName = this.objectName();
    if (!objectName) {
      return this.result(startTime);
    }

    const described = describeConfiguratorMetadata(this.filePath, objectName);
    const objectNode = this.createNode(
      described.kind,
      objectName,
      described.qualifiedName,
      1,
      this.lineCount(),
      synonymDocstring(configuratorSynonym(/<Properties>[\s\S]*?<\/Properties>/.exec(this.source.replace(/<InternalInfo>[\s\S]*?<\/InternalInfo>/g, ''))?.[0] ?? '')),
    );
    this.edges.push({ source: fileNode.id, target: objectNode.id, kind: 'contains' });

    if (described.kind === 'class') {
      this.extractMembers(objectNode);
      this.extractTabularSections(objectNode);
      this.extractEnumValues(objectNode);
      this.extractTypeRefs(objectNode.id);
      this.extractFormLinks(objectNode.id, described.qualifiedName);
    }

    return this.result(startTime);
  }

  private objectName(): string | null {
    const stripped = this.source.replace(/<InternalInfo>[\s\S]*?<\/InternalInfo>/g, '');
    return memberName(stripped);
  }

  private extractMembers(parent: Node): void {
    const tabular = collectRanges(this.source, 'TabularSection');
    for (const tag of ['Attribute', 'Dimension', 'Resource'] as const) {
      const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'g');
      let m: RegExpExecArray | null;
      while ((m = re.exec(this.source)) !== null) {
        if (insideRanges(m.index, tabular)) continue;
        const name = memberName(m[1] ?? '');
        if (!name) continue;
        const line = this.lineAt(m.index);
        const node = this.createNode(
          'field',
          name,
          `${parent.qualifiedName}.${name}`,
          line,
          line,
          synonymDocstring(configuratorSynonym(m[1] ?? '')),
        );
        this.edges.push({ source: parent.id, target: node.id, kind: 'contains' });
      }
    }
  }

  private extractTabularSections(parent: Node): void {
    for (const sectionRange of collectRanges(this.source, 'TabularSection')) {
      const name = memberName(sectionRange.body);
      if (!name) continue;
      const line = this.lineAt(sectionRange.start);
      const section = this.createNode(
        'struct',
        name,
        `${parent.qualifiedName}.${name}`,
        line,
        line,
        synonymDocstring(configuratorSynonym(sectionRange.body)),
      );
      this.edges.push({ source: parent.id, target: section.id, kind: 'contains' });
      const attrRe = /<Attribute\b[^>]*>([\s\S]*?)<\/Attribute>/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(sectionRange.body)) !== null) {
        const attrName = memberName(am[1] ?? '');
        if (!attrName) continue;
        const attr = this.createNode(
          'field',
          attrName,
          `${section.qualifiedName}.${attrName}`,
          line,
          line,
          synonymDocstring(configuratorSynonym(am[1] ?? '')),
        );
        this.edges.push({ source: section.id, target: attr.id, kind: 'contains' });
      }
    }
  }

  private extractEnumValues(parent: Node): void {
    for (const value of collectRanges(this.source, 'EnumValue')) {
      const name = memberName(value.body);
      if (!name) continue;
      const line = this.lineAt(value.start);
      const node = this.createNode(
        'enum_member',
        name,
        `${parent.qualifiedName}.${name}`,
        line,
        line
      );
      this.edges.push({ source: parent.id, target: node.id, kind: 'contains' });
    }
  }

  private extractTypeRefs(fromNodeId: string): void {
    const re = /<v8:Type>(?:cfg:)?([^<]+)<\/v8:Type>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.source)) !== null) {
      const mapped = edtRefToMetadata(m[1] ?? '');
      if (!mapped) continue;
      this.unresolvedReferences.push({
        fromNodeId,
        referenceName: mapped,
        referenceKind: 'references',
        line: this.lineAt(m.index),
        column: 0,
        filePath: this.filePath,
        language: 'mdo',
      });
    }
  }

  private extractFormLinks(fromNodeId: string, objectQualified: string): void {
    const defaultRe =
      /<(?:DefaultObjectForm|DefaultListForm|DefaultChoiceForm|DefaultRecordForm)>([^<]+)<\/(?:DefaultObjectForm|DefaultListForm|DefaultChoiceForm|DefaultRecordForm)>/g;
    let m: RegExpExecArray | null;
    while ((m = defaultRe.exec(this.source)) !== null) {
      const formPath = (m[1] ?? '').trim();
      if (!formPath) continue;
      this.unresolvedReferences.push({
        fromNodeId,
        referenceName: formPath,
        referenceKind: 'references',
        line: this.lineAt(m.index),
        column: 0,
        filePath: this.filePath,
        language: 'mdo',
      });
    }
    const childFormRe = /<Form>([^<]+)<\/Form>/g;
    while ((m = childFormRe.exec(this.source)) !== null) {
      const formName = (m[1] ?? '').trim();
      if (!formName) continue;
      this.unresolvedReferences.push({
        fromNodeId,
        referenceName: `${objectQualified}.Form.${formName}`,
        referenceKind: 'references',
        line: this.lineAt(m.index),
        column: 0,
        filePath: this.filePath,
        language: 'mdo',
      });
    }
  }

  private result(startTime: number): ExtractionResult {
    return {
      nodes: this.nodes,
      edges: this.edges,
      unresolvedReferences: this.unresolvedReferences,
      errors: [],
      durationMs: Date.now() - startTime,
    };
  }

  private lineCount(): number {
    return this.source.split('\n').length || 1;
  }

  private lineAt(index: number): number {
    return this.source.slice(0, index).split('\n').length;
  }

  private createFileNode(): Node {
    const node: Node = {
      id: `file:${this.filePath}`,
      kind: 'file',
      name: this.filePath.split('/').pop() || this.filePath,
      qualifiedName: this.filePath,
      filePath: this.filePath,
      language: 'mdo',
      startLine: 1,
      endLine: this.lineCount(),
      startColumn: 0,
      endColumn: 0,
      updatedAt: Date.now(),
    };
    this.nodes.push(node);
    return node;
  }

  private createNode(
    kind: Node['kind'],
    name: string,
    qualifiedName: string,
    startLine: number,
    endLine: number,
    docstring?: string,
  ): Node {
    const node: Node = {
      id: generateNodeId(this.filePath, kind, qualifiedName, startLine),
      kind,
      name,
      qualifiedName,
      filePath: this.filePath,
      language: 'mdo',
      startLine,
      endLine,
      startColumn: 0,
      endColumn: 0,
      docstring,
      updatedAt: Date.now(),
    };
    this.nodes.push(node);
    return node;
  }
}

export class ConfiguratorFormExtractor {
  private filePath: string;
  private source: string;
  private nodes: Node[] = [];
  private edges: Edge[] = [];
  private unresolvedReferences: UnresolvedReference[] = [];

  constructor(filePath: string, source: string) {
    this.filePath = filePath.replace(/\\/g, '/');
    this.source = stripBom(source);
  }

  extract(): ExtractionResult {
    const startTime = Date.now();
    const fileNode = this.createFileNode();
    const formName = describeForm(this.filePath);
    const formNode = this.createNode('component', formName, formName, 1, this.lineCount());
    this.edges.push({ source: fileNode.id, target: formNode.id, kind: 'contains' });

    this.extractHandlers(formNode);
    this.extractCommandHandlers(formNode);
    this.extractItems(formNode);

    return {
      nodes: this.nodes,
      edges: this.edges,
      unresolvedReferences: this.unresolvedReferences,
      errors: [],
      durationMs: Date.now() - startTime,
    };
  }

  private extractItems(formNode: Node): void {
    const items = collectConfiguratorFormItems(this.source);
    const itemNodes = new Map<string, Node>();
    for (const item of items) {
      const node = this.createNode(
        'field',
        item.name,
        formItemQualifiedName(formNode.qualifiedName, item.name),
        item.line,
        item.line
      );
      node.signature = item.itemType;
      this.edges.push({ source: formNode.id, target: node.id, kind: 'contains' });
      itemNodes.set(item.name, node);
    }
    this.linkItemHandlers(formNode, items, itemNodes);
  }

  private linkItemHandlers(
    formNode: Node,
    items: ReturnType<typeof collectConfiguratorFormItems>,
    itemNodes: Map<string, Node>
  ): void {
    const handlers = new Map<string, Node>();
    for (const node of this.nodes) {
      if (node.kind !== 'function') continue;
      if (!node.qualifiedName.startsWith(`${formNode.qualifiedName}::`)) continue;
      if (!handlers.has(node.name)) handlers.set(node.name, node);
    }
    const actions = formCommandActions(collectConfiguratorFormCommands(this.source));
    for (const link of formItemHandlerLinks(items, actions)) {
      const item = itemNodes.get(link.itemName);
      const handler = handlers.get(link.handlerName);
      if (!item || !handler) continue;
      this.edges.push({
        source: item.id,
        target: handler.id,
        kind: 'calls',
        line: link.line,
      });
    }
  }

  private extractHandlers(formNode: Node): void {
    const re = /<Event\s+name="([^"]+)">([^<]+)<\/Event>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.source)) !== null) {
      this.addHandler(formNode, m[2]!.trim(), m[1]!.trim(), this.lineAt(m.index));
    }
  }

  private extractCommandHandlers(formNode: Node): void {
    const re = /<Action>([^<]+)<\/Action>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.source)) !== null) {
      this.addHandler(formNode, m[1]!.trim(), 'Command', this.lineAt(m.index));
    }
  }

  private addHandler(formNode: Node, handlerName: string, eventName: string, line: number): void {
    if (!handlerName) return;
    const qualified = `${formNode.qualifiedName}::${handlerName}`;
    const node = this.createNode('function', handlerName, qualified, line, line);
    node.signature = eventName;
    this.edges.push({ source: formNode.id, target: node.id, kind: 'contains' });
    this.unresolvedReferences.push({
      fromNodeId: node.id,
      referenceName: qualified,
      referenceKind: 'calls',
      line,
      column: 0,
      filePath: this.filePath,
      language: 'form',
    });
  }

  private lineCount(): number {
    return this.source.split('\n').length || 1;
  }

  private lineAt(index: number): number {
    return this.source.slice(0, index).split('\n').length;
  }

  private createFileNode(): Node {
    const node: Node = {
      id: `file:${this.filePath}`,
      kind: 'file',
      name: this.filePath.split('/').pop() || this.filePath,
      qualifiedName: this.filePath,
      filePath: this.filePath,
      language: 'form',
      startLine: 1,
      endLine: this.lineCount(),
      startColumn: 0,
      endColumn: 0,
      updatedAt: Date.now(),
    };
    this.nodes.push(node);
    return node;
  }

  private createNode(
    kind: Node['kind'],
    name: string,
    qualifiedName: string,
    startLine: number,
    endLine: number
  ): Node {
    const node: Node = {
      id: generateNodeId(this.filePath, kind, qualifiedName, startLine),
      kind,
      name,
      qualifiedName,
      filePath: this.filePath,
      language: 'form',
      startLine,
      endLine,
      startColumn: 0,
      endColumn: 0,
      updatedAt: Date.now(),
    };
    this.nodes.push(node);
    return node;
  }
}
