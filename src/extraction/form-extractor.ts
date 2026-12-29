/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { Edge, ExtractionResult, Node, UnresolvedReference } from '../types';
import { generateNodeId } from './tree-sitter-helpers';
import { describeForm } from './bsl-path';
import {
  collectEdtFormCommands,
  collectEdtFormItems,
  formCommandActions,
  formItemHandlerLinks,
  formItemQualifiedName,
} from './form-items';

/**
 * EDT form extractor for `Form.form`.
 *
 * Emits the form node, named form items, and event/command handlers, then
 * links each handler name to the procedure in the sibling `Module.bsl`.
 */
export class FormExtractor {
  private filePath: string;
  private source: string;
  private nodes: Node[] = [];
  private edges: Edge[] = [];
  private unresolvedReferences: UnresolvedReference[] = [];

  constructor(filePath: string, source: string) {
    this.filePath = filePath.replace(/\\/g, '/');
    this.source = source;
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

  private extractHandlers(formNode: Node): void {
    const re = /<handlers>\s*<event>([^<]+)<\/event>\s*<name>([^<]+)<\/name>\s*<\/handlers>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.source)) !== null) {
      this.addHandler(formNode, m[2]!.trim(), m[1]!.trim(), this.lineAt(m.index));
    }
  }

  private extractCommandHandlers(formNode: Node): void {
    const re = /<handler>\s*<name>([^<]+)<\/name>\s*<\/handler>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.source)) !== null) {
      this.addHandler(formNode, m[1]!.trim(), 'Command', this.lineAt(m.index));
    }
  }

  private extractItems(formNode: Node): void {
    const items = collectEdtFormItems(this.source);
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
    items: ReturnType<typeof collectEdtFormItems>,
    itemNodes: Map<string, Node>
  ): void {
    const handlers = new Map<string, Node>();
    for (const node of this.nodes) {
      if (node.kind !== 'function') continue;
      if (!node.qualifiedName.startsWith(`${formNode.qualifiedName}::`)) continue;
      if (!handlers.has(node.name)) handlers.set(node.name, node);
    }
    const actions = formCommandActions(collectEdtFormCommands(this.source));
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
}
